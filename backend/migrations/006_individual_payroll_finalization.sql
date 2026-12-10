-- Up Migration
-- ============================================================================
-- MIGRATION: 006_individual_payroll_finalization.sql
-- Description: Adds individual payroll finalization lifecycle status constraint
--              and composite index.
-- Schema Ownership Note:
--   Columns (finalized_at, finalized_by, reopened_at, reopened_by, payroll_version)
--   and foreign keys (fk_payroll_finalized_by, fk_payroll_reopened_by) are owned
--   and managed by migration 005 (005_workforce_scheduling_and_foundations.sql).
--   Migration 006 strictly introduces:
--     1. CHECK constraint chk_payroll_status enforcing ('GENERATED', 'FINALIZED')
--     2. Composite index idx_payroll_employee_status for employee status lookups
-- Data Validation Policy:
--   Does NOT silently update or rewrite existing records. If any records have
--   invalid status values, migration fails with a clear diagnostic error.
-- ============================================================================

DO $$
DECLARE
    v_invalid_count integer;
BEGIN
    -- 1. Check whether any existing payroll records violate the proposed status constraint
    SELECT COUNT(*) INTO v_invalid_count
    FROM public.payroll
    WHERE status IS NULL OR status NOT IN ('GENERATED', 'FINALIZED');

    IF v_invalid_count > 0 THEN
        RAISE EXCEPTION 'Migration 006 aborted: Found % payroll record(s) with invalid or NULL status (must be GENERATED or FINALIZED). Manual remediation required.', v_invalid_count;
    END IF;

    -- 2. Enforce status constraint: status IN ('GENERATED', 'FINALIZED')
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payroll'::regclass AND conname = 'chk_payroll_status'
    ) THEN
        ALTER TABLE public.payroll
            ADD CONSTRAINT chk_payroll_status
            CHECK (status IN ('GENERATED', 'FINALIZED'));
    END IF;

    -- 3. Create index for fast status and employee payroll period lookups
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'payroll' AND indexname = 'idx_payroll_employee_status'
    ) THEN
        CREATE INDEX idx_payroll_employee_status
            ON public.payroll (employee_id, payroll_year, payroll_month, status);
    END IF;
END $$;


-- Down Migration
-- ============================================================================
-- SAFEGUARD: Refuse rollback if any FINALIZED payroll records exist to protect
-- finalized financial records and audit integrity.
-- Reversal Scope:
--   Only drops objects introduced by migration 006 (chk_payroll_status, idx_payroll_employee_status).
--   Never drops columns or foreign keys owned by migration 005.
-- ============================================================================

DO $$
DECLARE
    v_finalized_count integer;
BEGIN
    SELECT COUNT(*) INTO v_finalized_count
    FROM public.payroll
    WHERE status = 'FINALIZED';

    IF v_finalized_count > 0 THEN
        RAISE EXCEPTION 'Rollback of 006_individual_payroll_finalization rejected: Found % finalized payroll record(s). Cannot revert finalized state.', v_finalized_count;
    END IF;

    -- Drop index introduced by migration 006
    DROP INDEX IF EXISTS public.idx_payroll_employee_status;

    -- Drop status constraint introduced by migration 006
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payroll'::regclass AND conname = 'chk_payroll_status'
    ) THEN
        ALTER TABLE public.payroll DROP CONSTRAINT chk_payroll_status;
    END IF;
END $$;
