-- Up Migration
-- ============================================================================
-- MIGRATION: 004_attendance_processing_jobs.sql
-- Description: Creates the durable employee-day attendance processing queue
--              table (public.attendance_processing_jobs) to decouple raw punch
--              ingestion from session pairing and attendance calculation.
-- Policy:
--   1. Queue is keyed by (employee_id, work_date) for mapped employees.
--   2. Multiple devices/codes resolving to the same employee merge into one job.
--   3. Unmapped punches are quarantined by (device_serial, employee_code, work_date).
--   4. Optimistic concurrency control via version counter.
--   5. Leased claiming via claim_token and lease_expires_at.
--   6. Foreign key to public.employees(id) uses ON DELETE RESTRICT.
--   7. Down migration fails closed if attendance_processing_jobs contains rows.
--   8. DROP TABLE ... CASCADE is strictly prohibited.
-- ============================================================================

CREATE TABLE public.attendance_processing_jobs (
    id integer NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    employee_id integer NULL,
    device_serial character varying(100) NULL,
    employee_code character varying(100) NULL,
    work_date date NOT NULL,
    status character varying(50) NOT NULL DEFAULT 'PENDING',
    version integer NOT NULL DEFAULT 1,
    retry_count integer NOT NULL DEFAULT 0,
    claim_token uuid NULL,
    claimed_at timestamp without time zone NULL,
    lease_expires_at timestamp without time zone NULL,
    last_error text NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT fk_attendance_job_employee
        FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE RESTRICT,
    CONSTRAINT chk_attendance_job_identity
        CHECK ((employee_id IS NOT NULL) OR (device_serial IS NOT NULL AND employee_code IS NOT NULL)),
    CONSTRAINT chk_attendance_job_status
        CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'QUARANTINED', 'FAILED', 'RETRY')),
    CONSTRAINT chk_attendance_job_version
        CHECK (version >= 1),
    CONSTRAINT chk_attendance_job_retry_count
        CHECK (retry_count >= 0)
);

-- Partial unique index for mapped jobs (merges all devices into 1 job per employee-day)
CREATE UNIQUE INDEX uq_attendance_jobs_mapped
    ON public.attendance_processing_jobs (employee_id, work_date)
    WHERE employee_id IS NOT NULL;

-- Partial unique index for unmapped punches awaiting HR mapping configuration
CREATE UNIQUE INDEX uq_attendance_jobs_unmapped
    ON public.attendance_processing_jobs (device_serial, employee_code, work_date)
    WHERE employee_id IS NULL;

-- Worker claiming index (status + lease expiration + work_date)
CREATE INDEX idx_attendance_jobs_claim
    ON public.attendance_processing_jobs (status, lease_expires_at, work_date)
    WHERE status IN ('PENDING', 'RETRY', 'PROCESSING');


-- Down Migration
-- ============================================================================
-- MIGRATION ROLLBACK: 004_attendance_processing_jobs.sql
-- Policy:
--   - Fails closed if public.attendance_processing_jobs contains any rows.
--   - Fails closed if public.attendance_processing_jobs does not exist (schema drift).
--   - Never uses DROP TABLE ... CASCADE.
--   - Explicitly drops indexes and table only when table exists and is completely empty.
-- ============================================================================

DO $$
DECLARE
    v_job_count integer := 0;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'attendance_processing_jobs'
    ) THEN
        RAISE EXCEPTION
            'SAFETY REFUSAL: Cannot roll back migration 004. Table public.attendance_processing_jobs does not exist. Schema drift prevents safe rollback verification. Manual inspection required.';
    END IF;

    SELECT COUNT(*) INTO v_job_count FROM public.attendance_processing_jobs;

    -- Fail closed: refuse rollback if any queued work or audit history exists
    IF v_job_count > 0 THEN
        RAISE EXCEPTION
            'SAFETY REFUSAL: Cannot roll back migration 004. Found % record(s) in public.attendance_processing_jobs. Dropping this table would destroy active or historical queue jobs and processing state. Queue must be manually archived or drained before rollback.',
            v_job_count;
    END IF;

    -- Safe drop only when table exists and is completely empty
    DROP INDEX IF EXISTS public.idx_attendance_jobs_claim;
    DROP INDEX IF EXISTS public.uq_attendance_jobs_mapped;
    DROP INDEX IF EXISTS public.uq_attendance_jobs_unmapped;
    DROP TABLE public.attendance_processing_jobs;

    RAISE NOTICE 'Migration 004_attendance_processing_jobs rolled back successfully.';
END $$;
