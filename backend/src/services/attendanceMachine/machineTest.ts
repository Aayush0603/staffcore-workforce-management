import Zklib from "zklib-ts";

const DEVICE_IP = "192.168.1.201";
const DEVICE_PORT = 4370;
const CONNECTION_TIMEOUT = 10000;
const COMMUNICATION_KEY = 0;

async function testMachineConnection(): Promise<void> {
  const zk = new Zklib(
    DEVICE_IP,
    DEVICE_PORT,
    CONNECTION_TIMEOUT,
    10000,
    COMMUNICATION_KEY,
    true
  );

  try {
    console.log("========================================");
    console.log("X2008 ATTENDANCE MACHINE CONNECTION TEST");
    console.log("========================================");

    console.log(`Device IP: ${DEVICE_IP}`);
    console.log(`Device Port: ${DEVICE_PORT}`);
    console.log(`Communication Key: ${COMMUNICATION_KEY}`);
    console.log("");

    console.log("Connecting to attendance machine...");

    await zk.createSocket();

    console.log("TCP socket connected.");

    console.log("Reading device information...");

    const info = await zk.getInfo();

    console.log("");
    console.log("Device information:");
    console.table(info);

    console.log("");
    console.log("Reading device name...");

    const deviceName = await zk.getDeviceName();

    console.log(`Device Name: ${deviceName}`);

    console.log("");
    console.log("Reading serial number...");

    const serialNumber = await zk.getSerialNumber();

    console.log(`Serial Number: ${serialNumber}`);

    console.log("");
    console.log("Reading platform...");

    const platform = await zk.getPlatform();

    console.log(`Platform: ${platform}`);

    console.log("");
    console.log("Reading firmware...");

    const firmware = await zk.getFirmware();

    console.log(`Firmware: ${firmware}`);

    console.log("");
    console.log("Connection test successful.");
  } catch (error) {
    console.error("");
    console.error("========================================");
    console.error("MACHINE CONNECTION TEST FAILED");
    console.error("========================================");

    if (error instanceof Error) {
      console.error("Error:", error.message);
    } else {
      console.error("Error:", error);
    }
  } finally {
    try {
      await zk.disconnect();
      console.log("");
      console.log("Disconnected from attendance machine.");
    } catch {
      console.log("");
      console.log("No active connection to disconnect.");
    }
  }
}

testMachineConnection();