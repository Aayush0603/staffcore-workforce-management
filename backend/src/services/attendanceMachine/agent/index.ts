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
 * Standalone CLI runner with signal handling and proper exit codes:
 * Exit 0: Success (all batches committed or dry-run verified)
 * Exit 1: Configuration, database, or cloud ingestion failure
 */
export async function runAgentCli(): Promise<void> {
  const { validateAndLoadConfig } = await import("./agentConfig");
  const { AttendanceAgentService } = await import("./attendanceAgent.service");

  let config;
  try {
    config = validateAndLoadConfig(process.env);
  } catch (configErr) {
    console.error(`[AttendanceAgent] Startup configuration error: ${(configErr as Error).message}`);
    process.exit(1);
  }

  const service = new AttendanceAgentService(config);

  try {
    const summary = await service.runSync(defaultOdbcConnector);
    if (!summary.success) {
      console.error(`[AttendanceAgent] Run terminated with errors: ${summary.error || "Batch failure"}`);
      process.exit(1);
    }
    console.log("[AttendanceAgent] Run completed successfully.");
    process.exit(0);
  } catch (runErr) {
    console.error(`[AttendanceAgent] Unexpected fatal error: ${(runErr as Error).message}`);
    process.exit(1);
  }
}

// Execute when invoked directly from command line (e.g. node dist/.../agent/index.js)
if (require.main === module) {
  runAgentCli();
}
