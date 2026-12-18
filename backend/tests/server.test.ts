import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { EventEmitter } from "events";

const {
  mockListen,
  mockClose,
  mockWorkerStart,
  mockWorkerStop,
  mockWorkerIsRunning,
  mockCreateAttendanceQueueWorker,
  mockPoolEnd,
  resetMockWorker,
} = vi.hoisted(() => {
  const mockClose = vi.fn((cb?: (err?: Error) => void) => {
    if (cb) cb();
  });

  const mockListen = vi.fn((_port: unknown, cb?: () => void) => {
    const fakeServer = new EventEmitter() as EventEmitter & {
      close: typeof mockClose;
    };
    fakeServer.close = mockClose;
    if (cb) {
      queueMicrotask(cb);
    }
    return fakeServer;
  });

  let running = false;
  const mockWorkerStart = vi.fn(() => {
    running = true;
  });
  const mockWorkerStop = vi.fn(() => {
    running = false;
  });
  const mockWorkerIsRunning = vi.fn(() => running);

  const mockCreateAttendanceQueueWorker = vi.fn(() => ({
    start: mockWorkerStart,
    stop: mockWorkerStop,
    isRunning: mockWorkerIsRunning,
    processOnce: vi.fn(),
  }));

  const mockPoolEnd = vi.fn(async () => {});

  const resetMockWorker = () => {
    running = false;
  };

  return {
    mockListen,
    mockClose,
    mockWorkerStart,
    mockWorkerStop,
    mockWorkerIsRunning,
    mockCreateAttendanceQueueWorker,
    mockPoolEnd,
    resetMockWorker,
  };
});

vi.mock("../src/app", () => ({
  default: {
    listen: mockListen,
  },
}));

vi.mock("../src/config/db", () => ({
  default: {
    end: mockPoolEnd,
  },
}));

vi.mock("../src/services/attendanceMachine/attendanceQueueWorker.service", () => ({
  createAttendanceQueueWorker: mockCreateAttendanceQueueWorker,
}));

describe("Server startup and graceful shutdown lifecycle", () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;
  const registeredSignalHandlers: Array<{
    signal: string;
    handler: (...args: unknown[]) => void;
  }> = [];

  beforeEach(async () => {
    vi.clearAllMocks();
    resetMockWorker();
    const { resetServerStateForTests } = await import("../src/server");
    resetServerStateForTests();

    exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never);

    vi.spyOn(process, "on").mockImplementation(((
      event: string,
      handler: (...args: unknown[]) => void
    ) => {
      if (event === "SIGINT" || event === "SIGTERM") {
        registeredSignalHandlers.push({ signal: event, handler });
      }
      return process;
    }) as never);
  });

  afterEach(() => {
    registeredSignalHandlers.length = 0;
    vi.restoreAllMocks();
  });

  it("starts the attendance queue worker after HTTP server listens", async () => {
    const { startServer } = await import("../src/server");
    await startServer();

    expect(mockListen).toHaveBeenCalledTimes(1);
    expect(mockCreateAttendanceQueueWorker).toHaveBeenCalledTimes(1);
    expect(mockWorkerStart).toHaveBeenCalledTimes(1);
    expect(mockPoolEnd).not.toHaveBeenCalled();
  });

  it("starts the worker only once even if startServer is called repeatedly", async () => {
    const { startServer } = await import("../src/server");
    await startServer();
    await startServer();

    expect(mockListen).toHaveBeenCalledTimes(1);
    expect(mockCreateAttendanceQueueWorker).toHaveBeenCalledTimes(1);
    expect(mockWorkerStart).toHaveBeenCalledTimes(1);
    expect(mockPoolEnd).not.toHaveBeenCalled();
  });

  it("stops the worker and closes the HTTP server on SIGINT", async () => {
    const { startServer } = await import("../src/server");
    await startServer();

    const sigintEntry = registeredSignalHandlers.find(
      (entry) => entry.signal === "SIGINT"
    );
    expect(sigintEntry).toBeDefined();

    sigintEntry!.handler();
    await vi.waitFor(() => {
      expect(exitSpy).toHaveBeenCalledWith(0);
    });

    expect(mockWorkerStop).toHaveBeenCalledTimes(1);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("stops the worker and closes the HTTP server on SIGTERM", async () => {
    const { startServer } = await import("../src/server");
    await startServer();

    const sigtermEntry = registeredSignalHandlers.find(
      (entry) => entry.signal === "SIGTERM"
    );
    expect(sigtermEntry).toBeDefined();

    sigtermEntry!.handler();
    await vi.waitFor(() => {
      expect(exitSpy).toHaveBeenCalledWith(0);
    });

    expect(mockWorkerStop).toHaveBeenCalledTimes(1);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("ignores repeated shutdown signals without duplicate cleanup", async () => {
    const { startServer, shutdownServer } = await import("../src/server");
    await startServer();

    await Promise.all([
      shutdownServer("SIGINT"),
      shutdownServer("SIGTERM"),
      shutdownServer("SIGINT"),
    ]);

    expect(mockWorkerStop).toHaveBeenCalledTimes(1);
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(mockPoolEnd).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("waits for asynchronous worker stop to finish before clean exit", async () => {
    let resolveStop!: () => void;
    mockWorkerStop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve;
        })
    );

    const { startServer, shutdownServer } = await import("../src/server");
    await startServer();

    const shutdownPromise = shutdownServer("SIGTERM");
    await Promise.resolve();
    await Promise.resolve();

    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(mockWorkerStop).toHaveBeenCalledTimes(1);
    expect(mockPoolEnd).not.toHaveBeenCalled();
    expect(exitSpy).not.toHaveBeenCalled();

    resolveStop();
    await shutdownPromise;

    expect(mockPoolEnd).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("closes the pool only after both HTTP server and worker finish shutting down", async () => {
    let resolveClose!: () => void;
    let resolveStop!: () => void;
    mockClose.mockImplementationOnce((cb?: (err?: Error) => void) => {
      resolveClose = () => {
        if (cb) cb();
      };
    });
    mockWorkerStop.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve;
        })
    );

    const { startServer, shutdownServer } = await import("../src/server");
    await startServer();

    const shutdownPromise = shutdownServer("SIGTERM");
    await Promise.resolve();

    expect(mockPoolEnd).not.toHaveBeenCalled();

    resolveClose();
    await Promise.resolve();
    expect(mockPoolEnd).not.toHaveBeenCalled();

    resolveStop();
    await shutdownPromise;

    expect(mockPoolEnd).toHaveBeenCalledTimes(1);
    expect(exitSpy).toHaveBeenCalledWith(0);
  });

  it("logs pool shutdown error and exits with nonzero code without calling exit(0)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockPoolEnd.mockRejectedValueOnce(new Error("Pool close failed"));

    const { startServer, shutdownServer } = await import("../src/server");
    await startServer();

    await shutdownServer("SIGTERM");

    expect(errorSpy).toHaveBeenCalledWith(
      "Error during graceful shutdown:",
      expect.any(Error)
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(exitSpy).not.toHaveBeenCalledWith(0);
  });

  it("logs worker shutdown error and exits with nonzero code", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockWorkerStop.mockRejectedValueOnce(new Error("Worker stop failed"));

    const { startServer, shutdownServer } = await import("../src/server");
    await startServer();

    await shutdownServer("SIGTERM");

    expect(errorSpy).toHaveBeenCalledWith(
      "Error during graceful shutdown:",
      expect.any(Error)
    );
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
