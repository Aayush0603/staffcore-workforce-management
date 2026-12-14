/**
 * Attendance Agent Entrypoint
 *
 * Can be executed locally via:
 *   npx ts-node src/services/attendanceMachine/agent/index.ts
 */

export * from "./agentConfig";
export * from "./agentTimestamp";
export * from "./agentPayloadBuilder";
export * from "./agentSqlServerReader";
export * from "./agentIngestionClient";
export * from "./attendanceAgent.service";
export * from "./agentRunnerUtils";

/**
 * Default ODBC Connector Factory.
 * Uses lazy require('odbc') so unit tests and dry runs can execute in environments
 * without native ODBC binaries installed.
 */
export async function defaultOdbcConnector(connectionString: string) {
  let odbc: any;
  try {
    odbc = require("odbc");
  } catch (err) {
    throw new Error(
      "The 'odbc' module is not installed or native drivers are missing. " +
        "Ensure node-odbc is built and Microsoft ODBC Driver 17 for SQL Server is installed on Windows."
    );
  }

  const connection = await odbc.connect(connectionString);
  return {
    async query(sql: string, parameters?: unknown[]) {
      return connection.query(sql, parameters);
    },
    async close() {
      return connection.close();
    },
  };
}

/**
 * Standalone CLI runner with signal handling and exit code return.
 * Exit 0: Success (all batches committed or dry-run verified)
 * Exit 1: Configuration, lock, database, or cloud ingestion failure
 */
export async function runAgentCli(
  argv: string[] = process.argv.slice(2),
): Promise<number> {
  const { validateAndLoadConfig } = await import("./agentConfig");
  const { AttendanceAgentService } = await import("./attendanceAgent.service");
  const {
    acquireAgentLock,
    applyCliOverrides,
    loadAgentEnv,
    parseAgentCliArgs,
  } = await import("./agentRunnerUtils");

  loadAgentEnv();

  let cliOptions;
  try {
    cliOptions = parseAgentCliArgs(argv);
  } catch (cliErr) {
    console.error(`[AttendanceAgent] ${(cliErr as Error).message}`);
    return 1;
  }

  let config;
  try {
    config = applyCliOverrides(validateAndLoadConfig(process.env), cliOptions);
  } catch (configErr) {
    console.error(`[AttendanceAgent] Startup configuration error: ${(configErr as Error).message}`);
    return 1;
  }

  let lockHandle;
  try {
    lockHandle = acquireAgentLock();
  } catch (lockErr) {
    console.error(`[AttendanceAgent] ${(lockErr as Error).message}`);
    return 1;
  }

  let shutdownRequested = false;
  const onShutdownSignal = (signal: NodeJS.Signals) => {
    if (!shutdownRequested) {
      shutdownRequested = true;
      console.warn(
        `[AttendanceAgent] Received ${signal}. Finishing active step before shutting down...`,
      );
    }
  };

  process.on("SIGINT", onShutdownSignal);
  process.on("SIGTERM", onShutdownSignal);

  const service = new AttendanceAgentService(config);

  try {
    const summary = await service.runSync(defaultOdbcConnector, undefined, {
      isShuttingDown: () => shutdownRequested,
    });
    if (!summary.success) {
      console.error(`[AttendanceAgent] Run terminated with errors: ${summary.error || "Batch failure"}`);
      return 1;
    }
    console.log("[AttendanceAgent] Run completed successfully.");
    return 0;
  } catch (runErr) {
    console.error(`[AttendanceAgent] Unexpected fatal error: ${(runErr as Error).message}`);
    return 1;
  } finally {
    process.off("SIGINT", onShutdownSignal);
    process.off("SIGTERM", onShutdownSignal);
    lockHandle.release();
  }
}

// Execute when invoked directly from command line (e.g. node dist/.../agent/index.js)
if (require.main === module) {
  runAgentCli().then((code) => {
    process.exitCode = code;
  });
}
