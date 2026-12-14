import { loadOdbcModule } from "./odbcLoader";

const MDB_PATH =
  "C:\\Users\\aayus\\Downloads\\eTimeTrackLite1_backup.mdb";

const connectionString =
  `Driver={Microsoft Access Driver (*.mdb, *.accdb)};` +
  `Dbq=${MDB_PATH};`;

async function main(): Promise<void> {
  console.log("========================================");
  console.log("NODE ODBC DIAGNOSTIC TEST");
  console.log("========================================");
  console.log("");

  console.log(`MDB: ${MDB_PATH}`);
  console.log("");

  console.log("Connection string:");
  console.log(connectionString);
  console.log("");

  try {
    const odbc = loadOdbcModule();
    const connection = await odbc.connect(connectionString);

    console.log("CONNECTION: SUCCESS");

    await connection.close();
  } catch (error: unknown) {
    console.log("CONNECTION: FAILED");
    console.log("");

    console.log("Error object:");
    console.dir(error, {
      depth: null,
    });

    console.log("");

    if (error instanceof Error) {
      console.log("Error name:");
      console.log(error.name);

      console.log("");
      console.log("Error message:");
      console.log(error.message);

      console.log("");
      console.log("Error stack:");
      console.log(error.stack);
    }
  }
}

main().catch((error: unknown) => {
  console.error("Unexpected error:");
  console.dir(error, {
    depth: null,
  });
});