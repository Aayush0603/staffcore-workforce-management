-- ============================================================
-- SQL Server Attendance Raw Punch Storage
-- Database: hospital_management
-- ============================================================

CREATE TABLE attendance_machine_sqlserver_punches (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    device_serial VARCHAR(100) NOT NULL,

    source_table VARCHAR(200) NOT NULL,

    employee_code VARCHAR(100) NOT NULL,

    punch_time TIMESTAMP NOT NULL,

    direction VARCHAR(50),

    source_record_key VARCHAR(300) NOT NULL,

    employee_id INTEGER,

    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT fk_attendance_machine_sqlserver_punch_employee
        FOREIGN KEY (employee_id)
        REFERENCES employees(id),

    CONSTRAINT uq_attendance_machine_sqlserver_punch
        UNIQUE (source_table, source_record_key)
);