import type { Server } from "http";
import dotenv from "dotenv";

dotenv.config();

const PORT = process.env.PORT || 5000;
const SHUTDOWN_TIMEOUT_MS = 10_000;

type AttendanceWorker = ReturnType<
  typeof import("./services/attendanceMachine/attendanceQueueWorker.service").createAttendanceQueueWorker
>;

let activeServer: Server | null = null;
let attendanceWorker: AttendanceWorker | null = null;
let shutdownPromise: Promise<void> | null = null;
let signalsRegistered = false;

export async function shutdownServer(signal: string): Promise<void> {
  if (shutdownPromise) {
    return shutdownPromise;
  }

  shutdownPromise = (async () => {
    console.log(`Received ${signal}. Starting graceful shutdown...`);

    const closeHttpServer = async (): Promise<void> => {
      const server = activeServer;
      if (!server) return;
      await new Promise<void>((resolve, reject) => {
        server.close((err?: Error) => {
          if (err) {
            reject(err);
          } else {
            console.log("HTTP server closed cleanly");
            resolve();
          }
        });
      });
    };

    const stopWorker = async (): Promise<void> => {
      if (!attendanceWorker) return;
      await attendanceWorker.stop();
      console.log("Attendance queue worker stopped");
    };

    const closeDatabasePool = async (): Promise<void> => {
      const { default: pool } = await import("./config/db");
      await pool.end();
      console.log("PostgreSQL pool closed cleanly");
    };

    let forceTimer: NodeJS.Timeout | null = null;
    let timedOut = false;

    const timeoutPromise = new Promise<void>((resolve) => {
      forceTimer = setTimeout(() => {
        timedOut = true;
        console.error(
          `Graceful shutdown timed out after ${SHUTDOWN_TIMEOUT_MS}ms; forcing exit.`
        );
        process.exit(1);
        resolve();
      }, SHUTDOWN_TIMEOUT_MS);

      if (typeof forceTimer.unref === "function") {
        forceTimer.unref();
      }
    });

    try {
      await Promise.race([
        (async () => {
          await Promise.all([closeHttpServer(), stopWorker()]);
          await closeDatabasePool();
        })(),
        timeoutPromise,
      ]);

      if (forceTimer) {
        clearTimeout(forceTimer);
      }

      if (!timedOut) {
        process.exit(0);
      }
    } catch (err) {
      if (forceTimer) {
        clearTimeout(forceTimer);
      }
      console.error("Error during graceful shutdown:", err);
      process.exit(1);
    }
  })();

  return shutdownPromise;
}

export function resetServerStateForTests(): void {
  activeServer = null;
  attendanceWorker = null;
  shutdownPromise = null;
  signalsRegistered = false;
}

export async function startServer(): Promise<{
  server: Server;
  worker: AttendanceWorker;
}> {
  if (activeServer && attendanceWorker) {
    return { server: activeServer, worker: attendanceWorker };
  }

  const [{ default: app }, { createAttendanceQueueWorker }] = await Promise.all([
    import("./app"),
    import("./services/attendanceMachine/attendanceQueueWorker.service"),
  ]);

  const worker = attendanceWorker ?? createAttendanceQueueWorker();
  attendanceWorker = worker;

  const server = await new Promise<Server>((resolve, reject) => {
    const httpServer = app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      if (!worker.isRunning()) {
        worker.start();
        console.log("Attendance queue worker started");
      }
      resolve(httpServer);
    });

    httpServer.once("error", (err) => {
      reject(err);
    });
  });

  activeServer = server;

  if (!signalsRegistered) {
    signalsRegistered = true;
    process.on("SIGINT", () => {
      void shutdownServer("SIGINT");
    });
    process.on("SIGTERM", () => {
      void shutdownServer("SIGTERM");
    });
  }

  return { server, worker };
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error("Failed to start server:", error);
    process.exit(1);
  });
}
