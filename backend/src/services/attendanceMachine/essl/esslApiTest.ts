import dotenv from "dotenv";

dotenv.config();

const FROM_DATE_TIME = "2026-08-01 00:01";
const TO_DATE_TIME = "2026-08-14 23:59";

const ESSL_API_URL = process.env.ESSL_API_URL;
const SERIAL_NUMBER = process.env.ESSL_SERIAL_NUMBER;
const USERNAME = process.env.ESSL_USERNAME;
const PASSWORD = process.env.ESSL_PASSWORD;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function requireEnvironmentVariable(
  name: string,
  value: string | undefined
): string {
  if (!value) {
    throw new Error(
      `Missing required environment variable: ${name}`
    );
  }

  return value;
}

function buildGetTransactionsLogRequest(): string {
  const serialNumber = requireEnvironmentVariable(
    "ESSL_SERIAL_NUMBER",
    SERIAL_NUMBER
  );

  const username = requireEnvironmentVariable(
    "ESSL_USERNAME",
    USERNAME
  );

  const password = requireEnvironmentVariable(
    "ESSL_PASSWORD",
    PASSWORD
  );

  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:xsd="http://www.w3.org/2001/XMLSchema"
  xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">

  <soap:Body>
    <GetTransactionsLog xmlns="http://tempuri.org/">
      <FromDateTime>${escapeXml(FROM_DATE_TIME)}</FromDateTime>
      <ToDateTime>${escapeXml(TO_DATE_TIME)}</ToDateTime>
      <SerialNumber>${escapeXml(serialNumber)}</SerialNumber>
      <UserName>${escapeXml(username)}</UserName>
      <UserPassword>${escapeXml(password)}</UserPassword>
      <strDataList></strDataList>
    </GetTransactionsLog>
  </soap:Body>

</soap:Envelope>`;
}

console.log("========================================");
console.log("eSSL GetTransactionsLog CONFIG TEST");
console.log("========================================");

try {
  requireEnvironmentVariable("ESSL_API_URL", ESSL_API_URL);

  const request = buildGetTransactionsLogRequest();

  console.log("");
  console.log("Configuration detected successfully.");
  console.log(`API URL: ${ESSL_API_URL}`);
  console.log(`From: ${FROM_DATE_TIME}`);
  console.log(`To: ${TO_DATE_TIME}`);
  console.log(`Serial: ${SERIAL_NUMBER}`);

  console.log("");
  console.log("SOAP REQUEST:");
  console.log("----------------------------------------");
  console.log(request);
  console.log("----------------------------------------");

  console.log("");
  console.log("No network request has been made.");
} catch (error) {
  console.error("");
  console.error("Configuration test failed.");

  if (error instanceof Error) {
    console.error(error.message);
  } else {
    console.error(error);
  }

  process.exitCode = 1;
}