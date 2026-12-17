-- Up Migration
-- ============================================================================
-- MIGRATION: 009_daily_duty_and_shift_hardening.sql
-- Description: Enforces shift-name normalization uniqueness, non-empty shift
--              names, positive required_hours, non-negative grace_minutes,
--              and temporal non-overlap integrity on employee_shift_assignments.
-- ============================================================================

-- 1. public.shifts integrity constraints
ALTER TABLE public.shifts
    ADD CONSTRAINT chk_shifts_shift_name_not_empty
    CHECK (BTRIM(shift_name) <> '');

CREATE UNIQUE INDEX IF NOT EXISTS uq_shifts_shift_name_normalized
    ON public.shifts (LOWER(BTRIM(shift_name)));

ALTER TABLE public.shifts
    ALTER COLUMN required_hours SET NOT NULL;

ALTER TABLE public.shifts
    ADD CONSTRAINT chk_shifts_required_hours_positive
    CHECK (required_hours > 0);

ALTER TABLE public.shifts
    ALTER COLUMN grace_minutes SET NOT NULL;

ALTER TABLE public.shifts
    ADD CONSTRAINT chk_shifts_grace_minutes_non_negative
    CHECK (grace_minutes >= 0);

-- 2. public.employee_shift_assignments temporal integrity
ALTER TABLE public.employee_shift_assignments
    ADD CONSTRAINT chk_emp_shift_assign_valid_dates
    CHECK (effective_to IS NULL OR effective_to >= effective_from);

ALTER TABLE public.employee_shift_assignments
    ADD CONSTRAINT uq_emp_shift_assign_employee_effective_from
    UNIQUE (employee_id, effective_from);

CREATE INDEX IF NOT EXISTS idx_emp_shift_assign_emp_dates
    ON public.employee_shift_assignments (employee_id, effective_from, effective_to);

-- 3. Overlap prevention: prefer btree_gist EXCLUDE constraint if extension is available;
--    otherwise fall back to a concurrency-safe employee-row-locking trigger.
DO $$
DECLARE
    v_has_btree_gist BOOLEAN := FALSE;
    v_ext_schema TEXT;
BEGIN
    SELECT n.nspname
    INTO v_ext_schema
    FROM pg_catalog.pg_extension e
    JOIN pg_catalog.pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'btree_gist';

    IF v_ext_schema IS NOT NULL THEN
        v_has_btree_gist := TRUE;
    ELSIF EXISTS (SELECT 1 FROM pg_catalog.pg_available_extensions WHERE name = 'btree_gist') THEN
        BEGIN
            CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
            v_ext_schema := 'public';
            v_has_btree_gist := TRUE;
        EXCEPTION
            WHEN insufficient_privilege OR undefined_file THEN
                v_has_btree_gist := FALSE;
        END;
    END IF;

    IF v_has_btree_gist THEN
        EXECUTE format(
            'ALTER TABLE public.employee_shift_assignments
                ADD CONSTRAINT excl_emp_shift_assign_no_overlap
                EXCLUDE USING gist (
                    employee_id %I.gist_int4_ops WITH =,
                    pg_catalog.daterange(effective_from, COALESCE(effective_to, ''infinity''::date), ''[]'') WITH &&
                )',
            v_ext_schema
        );
    ELSE
        CREATE OR REPLACE FUNCTION public.fn_prevent_shift_assignment_overlap()
        RETURNS TRIGGER
        LANGUAGE plpgsql
        AS $fn$
        BEGIN
            -- Serialize concurrent writes per employee under READ COMMITTED isolation
            PERFORM 1
            FROM public.employees
            WHERE id = NEW.employee_id
            FOR UPDATE;

            IF EXISTS (
                SELECT 1
                FROM public.employee_shift_assignments esa
                WHERE esa.employee_id = NEW.employee_id
                  AND esa.id IS DISTINCT FROM NEW.id
                  AND esa.effective_from <= COALESCE(NEW.effective_to, 'infinity'::date)
                  AND NEW.effective_from <= COALESCE(esa.effective_to, 'infinity'::date)
            ) THEN
                RAISE EXCEPTION 'Overlapping shift assignment for employee % (% to %)',
                    NEW.employee_id,
                    NEW.effective_from,
                    COALESCE(NEW.effective_to::text, 'infinity')
                    USING ERRCODE = '23P01';
            END IF;

            RETURN NEW;
        END;
        $fn$;

        CREATE TRIGGER trg_prevent_shift_assignment_overlap
            BEFORE INSERT OR UPDATE ON public.employee_shift_assignments
            FOR EACH ROW
            EXECUTE FUNCTION public.fn_prevent_shift_assignment_overlap();
    END IF;
END
$$;


-- Down Migration
-- ============================================================================
-- Reverts constraints, indexes, and trigger/function added by migration 009.
-- ============================================================================

DROP TRIGGER IF EXISTS trg_prevent_shift_assignment_overlap
    ON public.employee_shift_assignments;
DROP FUNCTION IF EXISTS public.fn_prevent_shift_assignment_overlap();

ALTER TABLE public.employee_shift_assignments
    DROP CONSTRAINT IF EXISTS excl_emp_shift_assign_no_overlap;
DROP INDEX IF EXISTS public.idx_emp_shift_assign_emp_dates;
ALTER TABLE public.employee_shift_assignments
    DROP CONSTRAINT IF EXISTS uq_emp_shift_assign_employee_effective_from;
ALTER TABLE public.employee_shift_assignments
    DROP CONSTRAINT IF EXISTS chk_emp_shift_assign_valid_dates;

ALTER TABLE public.shifts
    DROP CONSTRAINT IF EXISTS chk_shifts_grace_minutes_non_negative;
ALTER TABLE public.shifts
    ALTER COLUMN grace_minutes DROP NOT NULL;
ALTER TABLE public.shifts
    DROP CONSTRAINT IF EXISTS chk_shifts_required_hours_positive;
ALTER TABLE public.shifts
    ALTER COLUMN required_hours DROP NOT NULL;
DROP INDEX IF EXISTS public.uq_shifts_shift_name_normalized;
ALTER TABLE public.shifts
    DROP CONSTRAINT IF EXISTS chk_shifts_shift_name_not_empty;
