-- Up Migration
-- ============================================================================
-- MIGRATION: 007_employee_category_ist_date_semantics.sql
-- Description: Aligns employee category assignment immutability and unassigned
--              employee view date checks to Asia/Kolkata (IST) instead of
--              PostgreSQL session CURRENT_DATE.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_enforce_category_assignment_non_overlap()
RETURNS TRIGGER AS $$
DECLARE
    v_emp_ids integer[];
BEGIN
    -- 1. Enforce immutability of expired historical category records (Asia/Kolkata date)
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        IF OLD.effective_to IS NOT NULL AND OLD.effective_to < (NOW() AT TIME ZONE 'Asia/Kolkata')::date THEN
            RAISE EXCEPTION 'CATEGORY_ASSIGNMENT_IMMUTABLE: Historical category assignment % ended on % and cannot be modified or deleted',
                OLD.id, OLD.effective_to USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    -- 2. Validate date range
    IF NEW.effective_to IS NOT NULL AND NEW.effective_to < NEW.effective_from THEN
        RAISE EXCEPTION 'CATEGORY_ASSIGNMENT_INVALID_DATES: effective_to (%) cannot be earlier than effective_from (%)',
            NEW.effective_to, NEW.effective_from USING ERRCODE = 'check_violation';
    END IF;

    -- 3. Determine affected employee IDs (Dual-locking on reassignment)
    IF TG_OP = 'UPDATE' AND OLD.employee_id IS DISTINCT FROM NEW.employee_id THEN
        v_emp_ids := ARRAY[LEAST(OLD.employee_id, NEW.employee_id), GREATEST(OLD.employee_id, NEW.employee_id)];
    ELSE
        v_emp_ids := ARRAY[NEW.employee_id];
    END IF;

    -- 4. Lock employee row(s) in ascending order FOR UPDATE
    PERFORM id
    FROM public.employees
    WHERE id = ANY(v_emp_ids)
    ORDER BY id ASC
    FOR UPDATE;

    -- 5. Check for overlapping effective intervals (Explicit self-exclusion)
    IF EXISTS (
        SELECT 1
        FROM public.employee_category_assignments eca
        WHERE eca.employee_id = NEW.employee_id
          AND (TG_OP = 'INSERT' OR eca.id <> NEW.id)
          AND (
            (NEW.effective_to IS NULL AND (eca.effective_to IS NULL OR eca.effective_to >= NEW.effective_from))
            OR
            (NEW.effective_to IS NOT NULL AND eca.effective_from <= NEW.effective_to AND (eca.effective_to IS NULL OR eca.effective_to >= NEW.effective_from))
          )
    ) THEN
        RAISE EXCEPTION 'CATEGORY_ASSIGNMENT_OVERLAP: Employee % already has an active category assignment overlapping [%, %]',
            NEW.employee_id, NEW.effective_from, COALESCE(NEW.effective_to::text, 'infinity')
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE VIEW public.v_unassigned_employee_categories AS
SELECT
    e.id AS employee_id,
    e.employee_code,
    e.full_name,
    e.department_id,
    d.name AS department_name,
    e.designation,
    e.status AS employee_status,
    e.joining_date
FROM public.employees e
LEFT JOIN public.departments d ON e.department_id = d.id
WHERE e.status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1 FROM public.employee_category_assignments eca
    WHERE eca.employee_id = e.id
      AND (NOW() AT TIME ZONE 'Asia/Kolkata')::date >= eca.effective_from
      AND (eca.effective_to IS NULL OR (NOW() AT TIME ZONE 'Asia/Kolkata')::date <= eca.effective_to)
  );


-- Down Migration
-- ============================================================================
-- Restores Migration 005 CURRENT_DATE expressions on fn_enforce_category_assignment_non_overlap
-- and v_unassigned_employee_categories.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_enforce_category_assignment_non_overlap()
RETURNS TRIGGER AS $$
DECLARE
    v_emp_ids integer[];
BEGIN
    -- 1. Enforce immutability of expired historical category records
    IF TG_OP IN ('UPDATE', 'DELETE') THEN
        IF OLD.effective_to IS NOT NULL AND OLD.effective_to < CURRENT_DATE THEN
            RAISE EXCEPTION 'CATEGORY_ASSIGNMENT_IMMUTABLE: Historical category assignment % ended on % and cannot be modified or deleted',
                OLD.id, OLD.effective_to USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    -- 2. Validate date range
    IF NEW.effective_to IS NOT NULL AND NEW.effective_to < NEW.effective_from THEN
        RAISE EXCEPTION 'CATEGORY_ASSIGNMENT_INVALID_DATES: effective_to (%) cannot be earlier than effective_from (%)',
            NEW.effective_to, NEW.effective_from USING ERRCODE = 'check_violation';
    END IF;

    -- 3. Determine affected employee IDs (Dual-locking on reassignment)
    IF TG_OP = 'UPDATE' AND OLD.employee_id IS DISTINCT FROM NEW.employee_id THEN
        v_emp_ids := ARRAY[LEAST(OLD.employee_id, NEW.employee_id), GREATEST(OLD.employee_id, NEW.employee_id)];
    ELSE
        v_emp_ids := ARRAY[NEW.employee_id];
    END IF;

    -- 4. Lock employee row(s) in ascending order FOR UPDATE
    PERFORM id
    FROM public.employees
    WHERE id = ANY(v_emp_ids)
    ORDER BY id ASC
    FOR UPDATE;

    -- 5. Check for overlapping effective intervals (Explicit self-exclusion)
    IF EXISTS (
        SELECT 1
        FROM public.employee_category_assignments eca
        WHERE eca.employee_id = NEW.employee_id
          AND (TG_OP = 'INSERT' OR eca.id <> NEW.id)
          AND (
            (NEW.effective_to IS NULL AND (eca.effective_to IS NULL OR eca.effective_to >= NEW.effective_from))
            OR
            (NEW.effective_to IS NOT NULL AND eca.effective_from <= NEW.effective_to AND (eca.effective_to IS NULL OR eca.effective_to >= NEW.effective_from))
          )
    ) THEN
        RAISE EXCEPTION 'CATEGORY_ASSIGNMENT_OVERLAP: Employee % already has an active category assignment overlapping [%, %]',
            NEW.employee_id, NEW.effective_from, COALESCE(NEW.effective_to::text, 'infinity')
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE VIEW public.v_unassigned_employee_categories AS
SELECT
    e.id AS employee_id,
    e.employee_code,
    e.full_name,
    e.department_id,
    d.name AS department_name,
    e.designation,
    e.status AS employee_status,
    e.joining_date
FROM public.employees e
LEFT JOIN public.departments d ON e.department_id = d.id
WHERE e.status = 'ACTIVE'
  AND NOT EXISTS (
    SELECT 1 FROM public.employee_category_assignments eca
    WHERE eca.employee_id = e.id
      AND CURRENT_DATE >= eca.effective_from
      AND (eca.effective_to IS NULL OR CURRENT_DATE <= eca.effective_to)
  );
