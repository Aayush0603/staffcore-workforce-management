-- Up Migration
-- ============================================================================
-- MIGRATION: 008_payroll_payable_overtime_hours.sql
-- Description: Adds nullable payable_overtime_hours to public.payroll so
--              actual worked overtime_hours and eligible payable overtime
--              hours are stored separately while preserving legacy NULL rows.
-- ============================================================================

ALTER TABLE public.payroll
    ADD COLUMN IF NOT EXISTS payable_overtime_hours numeric(10,2) NULL;


-- Down Migration
-- ============================================================================
-- Removes payable_overtime_hours added by migration 008.
-- ============================================================================

ALTER TABLE public.payroll
    DROP COLUMN IF EXISTS payable_overtime_hours;
