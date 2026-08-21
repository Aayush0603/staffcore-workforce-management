import * as net from "net";

const DEVICE_IP = "192.168.1.201";
const DEVICE_PORT = 4370;

function createUDPHeader(
  command: number,
  sessionId: number,
  replyId: number,
  data: Buffer
): Buffer {
  const dataBuffer = Buffer.from(data);

  const buf = Buffer.alloc(8 + dataBuffer.length);

  buf.writeUInt16LE(command, 0);
  buf.writeUInt16LE(0, 2);
  buf.writeUInt16LE(sessionId, 4);
  buf.writeUInt16LE(replyId, 6);

  dataBuffer.copy(buf, 8);

  let checksum = 0;

  for (let i = 0; i < buf.length; i += 2) {
    if (i === buf.length - 1) {
      checksum += buf[i];
    } else {
      checksum += buf.readUInt16LE(i);
    }

    checksum %= 65535;
  }

  checksum = 65535 - checksum - 1;

  buf.writeUInt16LE(checksum, 2);

  replyId = (replyId + 1) % 65535;

  buf.writeUInt16LE(replyId, 6);

  return buf;
}

function createTCPHeader(
  command: number,
  sessionId: number,
  replyId: number,
  data: Buffer
): Buffer {
  const payload = createUDPHeader(
    command,
    sessionId,
    replyId,
    data
  );

  const prefix = Buffer.from([
    0x50,
    0x50,
    0x82,
    0x7d,
    0x13,
    0x00,
    0x00,
    0x00,
  ]);

  prefix.writeUInt16LE(payload.length, 4);

  return Buffer.concat([prefix, payload]);
}

const CMD_CONNECT = 1000;

const packet = createTCPHeader(
  CMD_CONNECT,
  0,
  0,
  Buffer.alloc(0)
);

console.log("========================================");
console.log("RAW X2008 CMD_CONNECT TEST");
console.log("========================================");

console.log(`Device: ${DEVICE_IP}:${DEVICE_PORT}`);
console.log(`Command: ${CMD_CONNECT}`);
console.log(`Packet length: ${packet.length}`);

console.log("");
console.log("Packet HEX:");
console.log(
  packet
    .toString("hex")
    .match(/.{1,2}/g)
    ?.join(" ")
);

const socket = new net.Socket();

socket.setTimeout(5000);

socket.connect(DEVICE_PORT, DEVICE_IP, () => {
  console.log("");
  console.log("TCP connected.");

  console.log("");
  console.log("Sending CMD_CONNECT...");

  socket.write(packet, (error?: Error | null) => {
    if (error) {
      console.log("Write error:", error.message);
      socket.destroy();
      return;
    }

    console.log("CMD_CONNECT packet sent.");
  });
});

socket.on("data", (data: Buffer) => {
  console.log("");
  console.log("========================================");
  console.log("RAW RESPONSE RECEIVED");
  console.log("========================================");

  console.log(`Bytes: ${data.length}`);

  console.log("");
  console.log("HEX:");

  console.log(
    data
      .toString("hex")
      .match(/.{1,2}/g)
      ?.join(" ")
  );

  console.log("");
  console.log("HEX (continuous):");
  console.log(data.toString("hex"));

  if (data.length >= 16) {
    console.log("");
    console.log("Possible TCP header:");

    console.log("Command ID:", data.readUInt16LE(8));
    console.log("Checksum:", data.readUInt16LE(10));
    console.log("Session ID:", data.readUInt16LE(12));
    console.log("Reply ID:", data.readUInt16LE(14));
  } else {
    console.log("");
    console.log(
      "Response is shorter than a normal 16-byte ZK TCP header."
    );
  }

  socket.destroy();
});

socket.on("timeout", () => {
  console.log("");
  console.log("TIMEOUT: No response received within 5 seconds.");

  socket.destroy();
});

socket.on("error", (error: Error) => {
  console.log("");
  console.log("SOCKET ERROR:");
  console.log(error.message);
});

socket.on("close", () => {
  console.log("");
  console.log("Socket closed.");
});