-- ============================================================
-- eSSL SQL Server Attendance Integration
-- Database: hospital_management
-- ============================================================

-- 1. SQL Server synchronization cursor
--
-- SQL Server dbo.Atten does not have DeviceLogId.
-- Its deterministic cursor is:
--
--     LogDateTime + EmployeeCode
--
-- One cursor is maintained per physical attendance device.

CREATE TABLE attendance_machine_sqlserver_cursors (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    device_serial VARCHAR(100) NOT NULL,

    source_table VARCHAR(200) NOT NULL,

    last_log_date_time TIMESTAMP NOT NULL,

    last_employee_code VARCHAR(100) NOT NULL,

    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT uq_attendance_machine_sqlserver_cursor_device
        UNIQUE (device_serial)
);


-- 2. Source record identity for raw machine punches
--
-- For SQL Server:
--
--     EmployeeCode|LogDateTime
--
-- Example:
--
--     41|2026-08-27 17:02:18.000
--
-- This prevents the same SQL Server punch from being
-- inserted more than once.

ALTER TABLE attendance_machine_punches
ADD COLUMN source_record_key VARCHAR(300);


-- 3. SQL Server punches must have a unique source identity.
--
-- The existing MDB uniqueness constraint remains untouched.
--
-- This new constraint applies to SQL Server records through
-- source_record_key.

CREATE UNIQUE INDEX uq_attendance_machine_punch_sqlserver
ON attendance_machine_punches
(
    source_table,
    source_record_key
)
WHERE source_record_key IS NOT NULL;


-- ============================================================
-- END
-- ============================================================