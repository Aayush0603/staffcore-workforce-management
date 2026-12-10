# eSSL Attendance Machine Agent (Node.js Foundation)

Lightweight Node.js agent module designed to run on the hospital local Windows PC (hosting eTimeTrackLite and SQL Server `.\SQLEXPRESS`). The agent extracts raw attendance punches from `TimeTrack.dbo.Atten` and securely forwards them to the cloud backend endpoint `POST /api/attendance-machine/agent-sync`.

---

## 1. Environment Variables Configuration

The agent requires the following environment variables configured on the host machine. **Never hardcode credentials.**

| Variable Name | Required | Default | Description | Example (No Real Secrets) |
|---|---|---|---|---|
| `AGENT_SQLSERVER_CONNECTION_STRING` | **Yes** | - | Local SQL Server connection string | `Server=.\\SQLEXPRESS;Database=TimeTrack;Trusted_Connection=Yes;Driver={ODBC Driver 17 for SQL Server};` |
| `AGENT_DEVICE_SERIAL` | **Yes** | - | Physical machine serial number | `UDR3261000320` |
| `AGENT_BACKEND_URL` | **Yes** | - | Base URL of cloud hospital backend | `https://hospital.example.com` |
| `ATTENDANCE_AGENT_SECRET` | **Yes** | - | M2M authentication secret (sent in `X-Agent-Key`) | `your-32-char-random-secret-key-here` |
| `AGENT_DRY_RUN` | No | `false` | Dry-run mode: reads & validates without sending HTTP | `true` |
| `AGENT_EXTRACTION_MODE` | No | `routine` | Extraction window strategy: `routine`, `backfill`, or `full` | `routine` |
| `AGENT_SOURCE_TABLE` | No | `dbo.Atten` | Table name in `TimeTrack` database | `dbo.Atten` |
| `AGENT_BACKFILL_BOUNDARY_DATE`| No | `2026-10-01T00:00:00+05:30` | Historical backfill boundary date | `2026-10-01T00:00:00+05:30` |
| `AGENT_ROUTINE_OVERLAP_DAYS` | No | `14` | Routine rolling window lookback in days | `14` |
| `AGENT_BATCH_SIZE` | No | `1000` | Max punches per HTTP POST batch (capped at 1000) | `1000` |
| `AGENT_MAX_RETRIES` | No | `3` | Max HTTP retry attempts per batch on network/5xx error | `3` |
| `AGENT_RETRY_DELAY_MS` | No | `1000` | Wait time between retries in milliseconds | `1000` |
| `AGENT_REQUEST_TIMEOUT_MS` | No | `15000` | HTTP request timeout in milliseconds | `15000` |

---

## 2. Extraction Modes & Safe Progress

Because `dbo.Atten` lacks a primary key, identity column, or rowversion, a strictly monotonic cursor cannot be used alone. Staff manually trigger "Start Download" in eTimeTrackLite, causing older punches to appear retroactively.

1. **`routine` Mode (Default):**
   - Queries `WHERE LogDateTime >= @CutoffTime` where cutoff is `CURRENT_TIMESTAMP - 14 days`.
   - Repeated delivery of overlapping punches is safely absorbed by the cloud database constraint:
     `UNIQUE (source_table, source_record_key)` via `ON CONFLICT DO UPDATE`.
2. **`backfill` Mode:**
   - Queries `WHERE LogDateTime >= '2026-10-01 00:00:00'`.
   - Used for initial onboarding or rebuilding cloud staging records without missing punches.
3. **`full` Mode:**
   - Reads all records from `dbo.Atten` with `ORDER BY LogDateTime ASC, EmployeeCode ASC`.
   - Used only for manual one-off reconciliation of older late downloads.

---

## 3. Timestamp Semantics & Wire Contract

- `dbo.Atten.LogDateTime` stores naive wall-clock time (`YYYY-MM-DD HH:mm:ss`) representing hospital local time.
- The agent explicitly formats this value as `YYYY-MM-DDTHH:mm:ss+05:30` (or with `.sss`).
- The agent does **not** parse the timestamp through the Windows system timezone or append `Z`.
- The cloud endpoint parses `+05:30`, converts to UTC instant in PostgreSQL `TIMESTAMP WITHOUT TIME ZONE`, preserving local time semantics for downstream queries (`+ INTERVAL '5 hours 30 minutes'`).

---

## 4. Delivery & Acknowledgement Guarantees

- **Batch Size Limit:** Capped at 1,000 punches per batch to conform to backend limits.
- **Strict Acknowledgement:** A batch is only treated as transferred if the cloud server returns HTTP 200 with `acknowledged === true`.
- **Fail-Fast on Batch Failure:** If batch $N$ fails after retries, subsequent batches are halted immediately. The next agent invocation safely retries the window.
- **Limitation:** The source SQL Server table has no unique row identifier. Sub-second multi-punches for the same employee share the same composite key (`EmployeeCode|punchTime`) and will be deduplicated. Exactly-once capture from source is not claimed.

---

## 5. Manual CLI Execution & Dry-Run Mode

The agent is designed to run locally on the hospital Windows machine using Node.js (v18+, v20+, or v24+).

### A. Pre-Flight Verification on Hospital PC
Before executing any agent command, confirm host identity:
1. Confirm eTimeTrackLite is installed on this PC (e.g. check desktop shortcut or `C:\Program Files (x86)\eTimeTrackLite`).
2. Confirm the `TimeTrack` database exists on local SQL Server `.\SQLEXPRESS`:
   ```powershell
   node -e "const odbc = require('odbc'); odbc.connect('Driver={SQL Server};Server=.\\SQLEXPRESS;Database=master;Trusted_Connection=Yes;').then(c => c.query('SELECT name FROM sys.databases WHERE name = ?', ['TimeTrack'])).then(r => console.log('TIMETRACK_EXISTS:', r.length > 0));"
   ```
   **STOP** if `TIMETRACK_EXISTS` is `false`.

### B. Safe Dry-Run (Verification Only)
To verify local SQL Server connectivity, validate schema extraction, and display sanitized batch counts without transmitting any data over the network:

Using `ts-node` (transpile-only mode):
```powershell
$env:TS_NODE_TRANSPILE_ONLY = 'true'
$env:AGENT_SQLSERVER_CONNECTION_STRING = 'Server=.\SQLEXPRESS;Database=TimeTrack;Trusted_Connection=Yes;Driver={ODBC Driver 17 for SQL Server};'
$env:AGENT_DEVICE_SERIAL = 'UDR3261000320'
$env:AGENT_BACKEND_URL = 'https://hospital.example.com'
$env:ATTENDANCE_AGENT_SECRET = 'placeholder-secret'
$env:AGENT_DRY_RUN = 'true'
$env:AGENT_EXTRACTION_MODE = 'routine'

npx ts-node --transpile-only src/services/attendanceMachine/agent/index.ts
```

Or using compiled JavaScript (recommended, zero TypeScript/ts-node runtime dependencies):
```powershell
$env:AGENT_SQLSERVER_CONNECTION_STRING = 'Server=.\SQLEXPRESS;Database=TimeTrack;Trusted_Connection=Yes;Driver={ODBC Driver 17 for SQL Server};'
$env:AGENT_DEVICE_SERIAL = 'UDR3261000320'
$env:AGENT_BACKEND_URL = 'https://hospital.example.com'
$env:ATTENDANCE_AGENT_SECRET = 'placeholder-secret'
$env:AGENT_DRY_RUN = 'true'
$env:AGENT_EXTRACTION_MODE = 'routine'

node dist/services/attendanceMachine/agent/index.js
```

### C. Controlled Manual Run
Once dry-run verifies cleanly and explicit supervisor authorization is granted, execute with `AGENT_DRY_RUN="false"`:
```powershell
$env:AGENT_DRY_RUN="false"
node dist/services/attendanceMachine/agent/index.js
```

> **IMPORTANT:** Scheduled Task and Windows Service installation are **NOT** authorized in this step. The agent must be operated manually under supervisor control until end-to-end integration is validated.
