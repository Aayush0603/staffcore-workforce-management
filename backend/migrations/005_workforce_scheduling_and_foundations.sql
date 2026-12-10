-- Up Migration
-- ============================================================================
-- MIGRATION: 005_workforce_scheduling_and_foundations.sql
-- Description: Establishes workforce scheduling foundations, employee categories,
--              roster lifecycle management, deterministic duty period materialization,
--              idempotent legacy backfill with anomaly recovery, salary structure history,
--              and composite attendance identity.
--
-- Architecture Reference: Stage 3B.17 Final Blocker Corrections Specification
--
-- Approved Scope:
--   1. User Role Foundations: Preserve baseline users.role check constraint
--      ('ADMIN', 'EMPLOYEE') without adding SUPER_ADMIN.
--   2. Payroll Foundations: Add nullable audit columns (finalized_at, finalized_by,
--      reopened_at, reopened_by, payroll_version) and legacy reconciliation queue view.
--      (Zero status mutation; zero data fabrication; immutability deferred to Migration 007).
--   3. Salary Structure History: Add effective_to DATE NULL, date order check, create
--      v_salary_structure_conflicts, backfill clean distinct timelines, and enforce
--      dual-employee locking trigger freezing writes for conflicted employees.
--   4. Roster Foundations: Create public.rosters and public.roster_assignments with
--      strict ON DELETE RESTRICT, universal PG12+ partial unique indexes, lifecycle
--      transition enforcement trigger (INSERT/UPDATE/DELETE), controlled publication
--      state machine with strict assignment verification, and assignment immutability.
--   5. Employee Categories: Create public.employee_categories and public.employee_category_assignments
--      with temporal non-overlap and historical immutability triggers, plus v_unassigned_employee_categories view.
--      (Zero auto-seeding; zero auto-assignment).
--   6. Attendance Foundation: Add composite identity UNIQUE (id, employee_id, attendance_date).
--   7. Duty Periods: Create public.employee_duty_periods with legacy_duty_id provenance,
--      multi-duty chronological sequence calculation, and engine-level row-locking trigger.
--   8. Backfill & Recovery: Create public.duty_period_backfill_anomalies with audited
--      lifecycle (UNRESOLVED, RESOLVED, BLOCKED_MISMATCH, MIGRATED, IGNORED) and
--      recovery procedure fn_retry_resolved_backfill_anomalies.
--      Execute idempotent initial legacy backfill from employee_daily_duties + shifts with
--      two-sided timestamp interval overlap quarantine.
--
-- PostgreSQL Version Compatibility: Evaluated against PostgreSQL 12.0+ specifications
-- via static syntax review (Not verified via live database execution).
-- (No PG15+ NULLS NOT DISTINCT syntax, no extensions, universal partial indexes).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION 1: USER ROLE COMPATIBILITY FOUNDATION
-- ----------------------------------------------------------------------------

-- Baseline 001 defines: CONSTRAINT users_role_check CHECK (role IN ('ADMIN', 'EMPLOYEE'))
-- Approved role policy permits ADMIN and EMPLOYEE only; no alteration is applied.

-- ----------------------------------------------------------------------------
-- SECTION 2: PAYROLL FOUNDATIONS (Audited Columns & Reconciliation Queue)
-- ----------------------------------------------------------------------------

ALTER TABLE public.payroll
    ADD COLUMN IF NOT EXISTS finalized_at timestamp with time zone NULL,
    ADD COLUMN IF NOT EXISTS finalized_by integer NULL,
    ADD COLUMN IF NOT EXISTS reopened_at timestamp with time zone NULL,
    ADD COLUMN IF NOT EXISTS reopened_by integer NULL,
    ADD COLUMN IF NOT EXISTS payroll_version integer NOT NULL DEFAULT 1;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payroll'::regclass AND conname = 'fk_payroll_finalized_by'
    ) THEN
        ALTER TABLE public.payroll
            ADD CONSTRAINT fk_payroll_finalized_by
            FOREIGN KEY (finalized_by) REFERENCES public.users(id) ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payroll'::regclass AND conname = 'fk_payroll_reopened_by'
    ) THEN
        ALTER TABLE public.payroll
            ADD CONSTRAINT fk_payroll_reopened_by
            FOREIGN KEY (reopened_by) REFERENCES public.users(id) ON DELETE RESTRICT;
    END IF;
END $$;

-- Administrative reconciliation queue for historical unfinalized payroll runs
CREATE OR REPLACE VIEW public.v_legacy_payroll_reconciliation_queue AS
SELECT
    p.payroll_year,
    p.payroll_month,
    COUNT(*) AS total_records,
    SUM(p.net_pay_amount) AS total_disbursed,
    MIN(p.created_at) AS earliest_generation,
    MAX(p.created_at) AS latest_generation
FROM public.payroll p
WHERE p.status = 'GENERATED'
  AND p.finalized_at IS NULL
GROUP BY p.payroll_year, p.payroll_month
ORDER BY p.payroll_year ASC, p.payroll_month ASC;

-- ----------------------------------------------------------------------------
-- SECTION 3: SALARY STRUCTURE HISTORY & CONCURRENCY PROTECTION
-- ----------------------------------------------------------------------------

ALTER TABLE public.salary_structures
    ADD COLUMN IF NOT EXISTS effective_to date NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.salary_structures'::regclass AND conname = 'chk_salary_structures_effective_range'
    ) THEN
        ALTER TABLE public.salary_structures
            ADD CONSTRAINT chk_salary_structures_effective_range
            CHECK (effective_to IS NULL OR effective_to >= effective_from);
    END IF;
END $$;

-- Conflict view identifying employees with duplicate effective_from dates in legacy data
CREATE OR REPLACE VIEW public.v_salary_structure_conflicts AS
SELECT
    s1.employee_id,
    e.employee_code,
    e.full_name,
    s1.id AS structure_id_1,
    s2.id AS structure_id_2,
    s1.effective_from,
    s1.basic_salary AS basic_salary_1,
    s2.basic_salary AS basic_salary_2,
    'Duplicate effective_from date on same employee'::text AS conflict_reason
FROM public.salary_structures s1
JOIN public.salary_structures s2
    ON s1.employee_id = s2.employee_id
   AND s1.effective_from = s2.effective_from
   AND s1.id < s2.id
JOIN public.employees e ON s1.employee_id = e.id;

-- Backfill effective_to ONLY for clean employees with distinct chronological dates
-- Conflicted employees retain effective_to = NULL and are flagged in v_salary_structure_conflicts
WITH clean_timeline AS (
    SELECT
        ss.id,
        ss.employee_id,
        ss.effective_from,
        LEAD(ss.effective_from) OVER (
            PARTITION BY ss.employee_id
            ORDER BY ss.effective_from ASC, ss.id ASC
        ) AS next_effective_from
    FROM public.salary_structures ss
    WHERE NOT EXISTS (
        SELECT 1
        FROM public.v_salary_structure_conflicts vssc
        WHERE vssc.employee_id = ss.employee_id
    )
)
UPDATE public.salary_structures target
SET effective_to = (ct.next_effective_from - INTERVAL '1 day')::date
FROM clean_timeline ct
WHERE target.id = ct.id
  AND ct.next_effective_from IS NOT NULL
  AND target.effective_to IS NULL;

-- Trigger enforcing employee row locking and non-overlap for clean employees
CREATE OR REPLACE FUNCTION public.fn_enforce_salary_structure_non_overlap()
RETURNS TRIGGER AS $$
DECLARE
    v_emp_ids integer[];
    v_conflicted_count integer;
BEGIN
    -- 1. Validate date range
    IF NEW.effective_to IS NOT NULL AND NEW.effective_to < NEW.effective_from THEN
        RAISE EXCEPTION 'SALARY_STRUCTURE_INVALID_RANGE: effective_to (%) cannot be earlier than effective_from (%)',
            NEW.effective_to, NEW.effective_from USING ERRCODE = 'check_violation';
    END IF;

    -- 2. Determine affected employee IDs (Dual-locking on reassignment)
    IF TG_OP = 'UPDATE' AND OLD.employee_id IS DISTINCT FROM NEW.employee_id THEN
        v_emp_ids := ARRAY[LEAST(OLD.employee_id, NEW.employee_id), GREATEST(OLD.employee_id, NEW.employee_id)];
    ELSE
        v_emp_ids := ARRAY[NEW.employee_id];
    END IF;

    -- 3. Acquire employee row lock(s) in deterministic ascending order
    PERFORM id
    FROM public.employees
    WHERE id = ANY(v_emp_ids)
    ORDER BY id ASC
    FOR UPDATE;

    -- 4. Check for unresolved legacy conflicts on any involved employee
    SELECT COUNT(*) INTO v_conflicted_count
    FROM public.v_salary_structure_conflicts
    WHERE employee_id = ANY(v_emp_ids);

    IF v_conflicted_count > 0 THEN
        RAISE EXCEPTION 'SALARY_STRUCTURE_LOCKED_PENDING_HR_REVIEW: Employee in % has unresolved duplicate historical salary structures; HR must resolve conflicts before structures can be added or modified',
            v_emp_ids USING ERRCODE = 'check_violation';
    END IF;

    -- 5. Enforce non-overlap for clean employees (Explicit self-exclusion without magic numbers)
    IF EXISTS (
        SELECT 1
        FROM public.salary_structures ss
        WHERE ss.employee_id = NEW.employee_id
          AND (TG_OP = 'INSERT' OR ss.id <> NEW.id)
          AND (
            (NEW.effective_to IS NULL AND (ss.effective_to IS NULL OR ss.effective_to >= NEW.effective_from))
            OR
            (NEW.effective_to IS NOT NULL AND ss.effective_from <= NEW.effective_to AND (ss.effective_to IS NULL OR ss.effective_to >= NEW.effective_from))
          )
    ) THEN
        RAISE EXCEPTION 'SALARY_STRUCTURE_OVERLAP: Proposed structure [%, %] overlaps an existing structure for employee %',
            NEW.effective_from, COALESCE(NEW.effective_to::text, 'infinity'), NEW.employee_id
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_enforce_salary_structure_non_overlap ON public.salary_structures;
CREATE TRIGGER trg_enforce_salary_structure_non_overlap
BEFORE INSERT OR UPDATE OF employee_id, effective_from, effective_to
ON public.salary_structures
FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_salary_structure_non_overlap();

-- ----------------------------------------------------------------------------
-- SECTION 4: ROSTER FOUNDATIONS (Master Roster, Assignments & Controlled Publication)
-- ----------------------------------------------------------------------------

CREATE TABLE public.rosters (
    id integer NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    department_id integer NULL,
    roster_month date NOT NULL,
    version integer NOT NULL DEFAULT 1,
    status character varying(20) NOT NULL DEFAULT 'DRAFT',
    previous_version_id integer NULL,
    published_by integer NULL,
    published_at timestamp with time zone NULL,
    superseded_at timestamp with time zone NULL,
    cancelled_by integer NULL,
    cancelled_at timestamp with time zone NULL,
    cancellation_reason text NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,

    CONSTRAINT fk_roster_department
        FOREIGN KEY (department_id) REFERENCES public.departments(id) ON DELETE RESTRICT,
    CONSTRAINT fk_roster_previous_version
        FOREIGN KEY (previous_version_id) REFERENCES public.rosters(id) ON DELETE RESTRICT,
    CONSTRAINT fk_roster_published_by
        FOREIGN KEY (published_by) REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_roster_cancelled_by
        FOREIGN KEY (cancelled_by) REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT chk_rosters_month_start
        CHECK (roster_month = DATE_TRUNC('month', roster_month)::date),
    CONSTRAINT chk_rosters_status
        CHECK (status IN ('DRAFT', 'PUBLISHING', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED')),
    CONSTRAINT chk_rosters_cancellation
        CHECK (
            (status <> 'CANCELLED' AND cancelled_by IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL) OR
            (status = 'CANCELLED' AND cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL AND TRIM(cancellation_reason) <> '')
        )
);

-- PostgreSQL 12+ compatible universal partial unique indexes (No PG15 syntax, no magic numbers)
CREATE UNIQUE INDEX uq_rosters_dept_month_version
    ON public.rosters (department_id, roster_month, version)
    WHERE department_id IS NOT NULL;

CREATE UNIQUE INDEX uq_rosters_hospital_month_version
    ON public.rosters (roster_month, version)
    WHERE department_id IS NULL;

CREATE UNIQUE INDEX uq_single_published_roster_dept
    ON public.rosters (department_id, roster_month)
    WHERE status = 'PUBLISHED' AND department_id IS NOT NULL;

CREATE UNIQUE INDEX uq_single_published_roster_hospital
    ON public.rosters (roster_month)
    WHERE status = 'PUBLISHED' AND department_id IS NULL;

-- Trigger enforcing master roster lifecycle transitions, cancellation audit, and immutability
CREATE OR REPLACE FUNCTION public.fn_enforce_roster_lifecycle_transitions()
RETURNS TRIGGER AS $$
DECLARE
    v_total_assignments integer;
    v_matching_duties integer;
    v_mismatched_duties integer;
BEGIN
    -- 1. PREVENT DIRECT INSERTION IN TERMINAL / INTERMEDIATE / PUBLISHED STATES
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'DRAFT' THEN
            RAISE EXCEPTION 'ROSTER_INSERT_INVALID: New rosters must be created in DRAFT status (Attempted: %)',
                NEW.status USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.published_by IS NOT NULL OR NEW.published_at IS NOT NULL OR NEW.superseded_at IS NOT NULL OR
           NEW.cancelled_by IS NOT NULL OR NEW.cancelled_at IS NOT NULL OR NEW.cancellation_reason IS NOT NULL THEN
            RAISE EXCEPTION 'ROSTER_INSERT_INVALID: New DRAFT roster cannot have publication, superseded, or cancellation audit fields populated'
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;

    -- 2. PREVENT DELETION OF PUBLISHED, SUPERSEDED, CANCELLED, OR IN-FLIGHT ROSTERS
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('PUBLISHING', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED') THEN
            RAISE EXCEPTION 'ROSTER_DELETE_PROHIBITED: Cannot delete roster % with status %; historical audit records must be preserved',
                OLD.id, OLD.status USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
    END IF;

    -- 3. ENFORCE TERMINAL IMMUTABILITY (SUPERSEDED and CANCELLED cannot be updated)
    IF OLD.status IN ('SUPERSEDED', 'CANCELLED') THEN
        RAISE EXCEPTION 'ROSTER_IMMUTABLE: Roster % is in terminal status % and cannot be modified',
            OLD.id, OLD.status USING ERRCODE = 'check_violation';
    END IF;

    -- 4. PREVENT REVERSION TO DRAFT OR RE-ENTRANT TRANSITIONS
    IF OLD.status IN ('PUBLISHED', 'PUBLISHING') AND NEW.status = 'DRAFT' THEN
        RAISE EXCEPTION 'ROSTER_REVERSION_PROHIBITED: Roster % in % status cannot be reverted to DRAFT',
            OLD.id, OLD.status USING ERRCODE = 'check_violation';
    END IF;

    -- 5. VALIDATE TRANSITION: DRAFT -> PUBLISHING (Controlled transition stage)
    -- NOTE: Privilege separation (SECURITY DEFINER on fn_publish_roster + revoking direct
    -- UPDATE on rosters.status from non-owner application roles) is required so that
    -- direct callers cannot initiate DRAFT -> PUBLISHING outside fn_publish_roster.
    IF OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHING' THEN
        NEW.updated_at := CURRENT_TIMESTAMP;
        RETURN NEW;
    END IF;

    -- 6. PREVENT DIRECT DRAFT -> PUBLISHED BYPASS
    IF OLD.status = 'DRAFT' AND NEW.status = 'PUBLISHED' THEN
        RAISE EXCEPTION 'ROSTER_PUBLICATION_UNAUTHORIZED: Direct status transition from DRAFT to PUBLISHED is prohibited. Rosters must be published through public.fn_publish_roster()'
            USING ERRCODE = 'check_violation';
    END IF;

    -- 7. VALIDATE TRANSITION: PUBLISHING -> PUBLISHED (Strict materialization verification)
    IF OLD.status = 'PUBLISHING' AND NEW.status = 'PUBLISHED' THEN
        IF NEW.published_by IS NULL OR NEW.published_at IS NULL THEN
            RAISE EXCEPTION 'ROSTER_PUBLICATION_INVALID: Publication requires published_by and published_at timestamps'
                USING ERRCODE = 'check_violation';
        END IF;

        -- Count total assignments for this roster
        SELECT COUNT(*) INTO v_total_assignments
        FROM public.roster_assignments
        WHERE roster_id = NEW.id;

        IF v_total_assignments = 0 THEN
            RAISE EXCEPTION 'ROSTER_PUBLICATION_INVALID: Roster % has zero assignments; cannot publish empty roster',
                NEW.id USING ERRCODE = 'check_violation';
        END IF;

        -- Count exact matches between roster_assignments and employee_duty_periods
        SELECT COUNT(*) INTO v_matching_duties
        FROM public.roster_assignments ra
        JOIN public.shifts s ON ra.shift_id = s.id
        JOIN public.employee_duty_periods edp
          ON edp.roster_id = ra.roster_id
         AND edp.employee_id = ra.employee_id
         AND edp.shift_id = ra.shift_id
         AND edp.duty_date = ra.duty_date
         AND edp.duty_sequence = ra.duty_sequence
         AND edp.source_type = 'ROSTER'
         AND edp.status = 'SCHEDULED'
         AND edp.planned_start_timestamp = ((ra.duty_date + s.start_time) AT TIME ZONE 'Asia/Kolkata')
         AND edp.planned_end_timestamp = (
             CASE
                 WHEN s.end_time <= s.start_time THEN (ra.duty_date + INTERVAL '1 day' + s.end_time) AT TIME ZONE 'Asia/Kolkata'
                 ELSE (ra.duty_date + s.end_time) AT TIME ZONE 'Asia/Kolkata'
             END
         )
        WHERE ra.roster_id = NEW.id;

        IF v_matching_duties <> v_total_assignments THEN
            RAISE EXCEPTION 'ROSTER_MATERIALIZATION_INCOMPLETE: Roster % has % assignments, but only % exactly matching realized duty periods were verified',
                NEW.id, v_total_assignments, v_matching_duties USING ERRCODE = 'check_violation';
        END IF;

        -- Verify no extraneous duty periods exist for this roster_id
        SELECT COUNT(*) INTO v_mismatched_duties
        FROM public.employee_duty_periods
        WHERE roster_id = NEW.id;

        IF v_mismatched_duties <> v_total_assignments THEN
            RAISE EXCEPTION 'ROSTER_MATERIALIZATION_CORRUPT: Roster % has % assignments, but found % duty periods linked to this roster',
                NEW.id, v_total_assignments, v_mismatched_duties USING ERRCODE = 'check_violation';
        END IF;

        NEW.updated_at := CURRENT_TIMESTAMP;
        RETURN NEW;
    END IF;

    -- 8. VALIDATE TRANSITION: PUBLISHED -> SUPERSEDED
    IF OLD.status = 'PUBLISHED' AND NEW.status = 'SUPERSEDED' THEN
        IF NEW.superseded_at IS NULL THEN
            RAISE EXCEPTION 'ROSTER_SUPERSEDED_INVALID: Transition to SUPERSEDED requires superseded_at timestamp'
                USING ERRCODE = 'check_violation';
        END IF;
        -- Freeze publication metadata from mutation
        IF NEW.department_id IS DISTINCT FROM OLD.department_id OR
           NEW.roster_month IS DISTINCT FROM OLD.roster_month OR
           NEW.version IS DISTINCT FROM OLD.version OR
           NEW.published_by IS DISTINCT FROM OLD.published_by OR
           NEW.published_at IS DISTINCT FROM OLD.published_at THEN
            RAISE EXCEPTION 'ROSTER_DATA_FROZEN: Published roster metadata cannot be altered when marking SUPERSEDED'
                USING ERRCODE = 'check_violation';
        END IF;
        NEW.updated_at := CURRENT_TIMESTAMP;
        RETURN NEW;
    END IF;

    -- 9. VALIDATE TRANSITION: (DRAFT, PUBLISHING, or PUBLISHED) -> CANCELLED
    IF NEW.status = 'CANCELLED' THEN
        IF NEW.cancelled_by IS NULL OR NEW.cancelled_at IS NULL OR TRIM(COALESCE(NEW.cancellation_reason, '')) = '' THEN
            RAISE EXCEPTION 'ROSTER_CANCELLATION_INVALID: Cancellation requires non-blank cancellation_reason, cancelled_by, and cancelled_at'
                USING ERRCODE = 'check_violation';
        END IF;
        IF OLD.status = 'PUBLISHED' THEN
            -- Freeze publication metadata
            IF NEW.department_id IS DISTINCT FROM OLD.department_id OR
               NEW.roster_month IS DISTINCT FROM OLD.roster_month OR
               NEW.version IS DISTINCT FROM OLD.version OR
               NEW.published_by IS DISTINCT FROM OLD.published_by OR
               NEW.published_at IS DISTINCT FROM OLD.published_at THEN
                RAISE EXCEPTION 'ROSTER_DATA_FROZEN: Published roster metadata cannot be altered when cancelling'
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
        NEW.updated_at := CURRENT_TIMESTAMP;
        RETURN NEW;
    END IF;

    -- 10. PERMIT DRAFT METADATA UPDATES
    IF OLD.status = 'DRAFT' AND NEW.status = 'DRAFT' THEN
        NEW.updated_at := CURRENT_TIMESTAMP;
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'ROSTER_INVALID_TRANSITION: Invalid status transition from % to % on roster %',
        OLD.status, NEW.status, OLD.id USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

-- Registered on INSERT, UPDATE, and DELETE for complete lifecycle coverage
DROP TRIGGER IF EXISTS trg_enforce_roster_lifecycle ON public.rosters;
CREATE TRIGGER trg_enforce_roster_lifecycle
BEFORE INSERT OR UPDATE OR DELETE ON public.rosters
FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_roster_lifecycle_transitions();

-- Roster Assignments Table
CREATE TABLE public.roster_assignments (
    id integer NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    roster_id integer NOT NULL,
    employee_id integer NOT NULL,
    duty_date date NOT NULL,
    duty_sequence integer NOT NULL DEFAULT 1,
    shift_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,

    -- ON DELETE RESTRICT guarantees rosters with assignments cannot be purged
    CONSTRAINT fk_roster_assignments_roster
        FOREIGN KEY (roster_id) REFERENCES public.rosters(id) ON DELETE RESTRICT,
    CONSTRAINT fk_roster_assignments_employee
        FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE RESTRICT,
    CONSTRAINT fk_roster_assignments_shift
        FOREIGN KEY (shift_id) REFERENCES public.shifts(id) ON DELETE RESTRICT,
    CONSTRAINT uq_roster_assignment
        UNIQUE (roster_id, employee_id, duty_date, duty_sequence)
);

CREATE INDEX idx_roster_assignments_emp_date
    ON public.roster_assignments (employee_id, duty_date);

-- Trigger locking parent roster(s) and preventing mutation of published assignments
CREATE OR REPLACE FUNCTION public.fn_prevent_published_roster_assignment_mutation()
RETURNS TRIGGER AS $$
DECLARE
    v_roster_ids integer[];
    v_invalid_count integer;
BEGIN
    -- 1. Identify all parent roster IDs involved in this operation
    IF TG_OP = 'INSERT' THEN
        v_roster_ids := ARRAY[NEW.roster_id];
    ELSIF TG_OP = 'DELETE' THEN
        v_roster_ids := ARRAY[OLD.roster_id];
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.roster_id = NEW.roster_id THEN
            v_roster_ids := ARRAY[NEW.roster_id];
        ELSE
            -- Reassignment between rosters: must validate BOTH old and new parents
            v_roster_ids := ARRAY[LEAST(OLD.roster_id, NEW.roster_id), GREATEST(OLD.roster_id, NEW.roster_id)];
        END IF;
    END IF;

    -- 2. Lock parent roster(s) in deterministic ascending order FOR SHARE
    -- Serializes against concurrent fn_publish_roster which requests FOR UPDATE
    PERFORM id
    FROM public.rosters
    WHERE id = ANY(v_roster_ids)
    ORDER BY id ASC
    FOR SHARE;

    -- 3. Verify status of all locked parents
    SELECT COUNT(*) INTO v_invalid_count
    FROM public.rosters
    WHERE id = ANY(v_roster_ids)
      AND status IN ('PUBLISHING', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED');

    IF v_invalid_count > 0 THEN
        RAISE EXCEPTION 'ROSTER_ASSIGNMENT_MUTATION_PROHIBITED: Cannot insert, update, or delete assignments for roster(s) % because one or more are in PUBLISHING, PUBLISHED, SUPERSEDED, or CANCELLED status',
            v_roster_ids USING ERRCODE = 'check_violation';
    END IF;

    -- Explicit operation handling: DELETE returns OLD, INSERT/UPDATE returns NEW
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    ELSE
        RETURN NEW;
    END IF;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_published_roster_assignment_mutation ON public.roster_assignments;
CREATE TRIGGER trg_prevent_published_roster_assignment_mutation
BEFORE INSERT OR UPDATE OR DELETE ON public.roster_assignments
FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_published_roster_assignment_mutation();

-- Atomic Controlled Roster Publication Procedure
-- Runs as SECURITY DEFINER with fixed search_path.
--
-- Required Deployment Privilege Model (not configured by this migration because the
-- production application role name is environment-specific):
--   1. The application database role must NOT be a superuser or owner of public.rosters
--      or public.employee_duty_periods.
--   2. The application database role must NOT retain table-level UPDATE privileges on
--      public.rosters that permit direct changes to status, published_by, published_at,
--      or superseded_at.
--   3. The application database role must receive only the necessary column-level
--      permissions (e.g., SELECT/INSERT and non-publication column UPDATEs).
--   4. The application database role must be granted EXECUTE on fn_publish_roster(integer, integer).
--   5. PUBLIC must NOT retain EXECUTE permission on SECURITY DEFINER procedures (enforced below).
CREATE OR REPLACE FUNCTION public.fn_publish_roster(
    p_roster_id integer,
    p_admin_id integer
)
RETURNS TABLE (
    roster_id integer,
    duties_materialized integer,
    future_duties_superseded integer,
    published_status character varying(20)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_roster RECORD;
    v_prev_roster RECORD;
    v_asgn RECORD;
    v_prev_id integer;
    v_start_ts timestamp with time zone;
    v_end_ts timestamp with time zone;
    v_materialized_count integer := 0;
    v_superseded_count integer := 0;
    v_roster_ids integer[];
BEGIN
    -- 1. Validate administrator authority (permits ADMIN only)
    -- NOTE: p_admin_id referential/role check relies on the Node.js/Express JWT
    -- authentication layer to establish the human caller's identity.
    IF p_admin_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.users WHERE id = p_admin_id AND role = 'ADMIN'
    ) THEN
        RAISE EXCEPTION 'ROSTER_PUBLISH_UNAUTHORIZED: Action requires a valid active ADMIN user ID'
            USING ERRCODE = 'check_violation';
    END IF;

    -- 2. Determine roster locks
    SELECT previous_version_id INTO v_prev_id FROM public.rosters WHERE id = p_roster_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'ROSTER_NOT_FOUND: Roster % does not exist', p_roster_id
            USING ERRCODE = 'check_violation';
    END IF;

    IF v_prev_id IS NOT NULL THEN
        v_roster_ids := ARRAY[LEAST(p_roster_id, v_prev_id), GREATEST(p_roster_id, v_prev_id)];
    ELSE
        v_roster_ids := ARRAY[p_roster_id];
    END IF;

    -- Acquire roster locks in deterministic ascending order
    PERFORM id FROM public.rosters WHERE id = ANY(v_roster_ids) ORDER BY id ASC FOR UPDATE;

    -- 3. Re-read and re-validate target roster status under row lock
    SELECT * INTO v_roster FROM public.rosters WHERE id = p_roster_id;
    IF v_roster.status <> 'DRAFT' THEN
        RAISE EXCEPTION 'ROSTER_PUBLISH_INVALID_STATUS: Roster % must be in DRAFT status to publish (Current: %)',
            p_roster_id, v_roster.status USING ERRCODE = 'check_violation';
    END IF;

    -- 4. Check for at least one assignment
    IF NOT EXISTS (SELECT 1 FROM public.roster_assignments WHERE roster_id = p_roster_id) THEN
        RAISE EXCEPTION 'ROSTER_PUBLISH_EMPTY: Roster % contains zero assignments; cannot publish empty roster',
            p_roster_id USING ERRCODE = 'check_violation';
    END IF;

    -- 5. Pre-lock distinct affected employees from BOTH the new roster and its previous
    -- published version in deterministic ascending order FOR UPDATE before any duty
    -- superseding or materialization occurs (protects employees omitted from new roster).
    PERFORM id
    FROM public.employees
    WHERE id IN (
        SELECT ra.employee_id
        FROM public.roster_assignments ra
        WHERE ra.roster_id = p_roster_id
        UNION
        SELECT ra_prev.employee_id
        FROM public.roster_assignments ra_prev
        WHERE v_roster.previous_version_id IS NOT NULL
          AND ra_prev.roster_id = v_roster.previous_version_id
        UNION
        SELECT edp_prev.employee_id
        FROM public.employee_duty_periods edp_prev
        WHERE v_roster.previous_version_id IS NOT NULL
          AND edp_prev.roster_id = v_roster.previous_version_id
          AND edp_prev.status = 'SCHEDULED'
          AND edp_prev.planned_start_timestamp > CURRENT_TIMESTAMP
    )
    ORDER BY id ASC
    FOR UPDATE;

    -- 6. Transition target roster status to intermediate 'PUBLISHING'
    UPDATE public.rosters
    SET status = 'PUBLISHING',
        updated_at = CURRENT_TIMESTAMP
    WHERE id = p_roster_id;

    -- 7. If superseding a previous roster version, supersede its future unworked duties
    IF v_roster.previous_version_id IS NOT NULL THEN
        SELECT * INTO v_prev_roster FROM public.rosters WHERE id = v_roster.previous_version_id;
        IF v_prev_roster.status = 'PUBLISHED' THEN
            -- Supersede future scheduled duties of previous version
            WITH superseded_duties AS (
                UPDATE public.employee_duty_periods
                SET status = 'SUPERSEDED', updated_at = CURRENT_TIMESTAMP
                WHERE roster_id = v_roster.previous_version_id
                  AND status = 'SCHEDULED'
                  AND planned_start_timestamp > CURRENT_TIMESTAMP
                RETURNING id
            )
            SELECT COUNT(*) INTO v_superseded_count FROM superseded_duties;

            -- Mark previous roster SUPERSEDED
            UPDATE public.rosters
            SET status = 'SUPERSEDED',
                superseded_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = v_roster.previous_version_id;
        END IF;
    END IF;

    -- 8. Materialize realized duty periods from roster_assignments
    -- (This triggers public.fn_prevent_duty_period_overlap for full validation against
    -- active duties across all rosters and legacy sources)
    FOR v_asgn IN
        SELECT ra.employee_id, ra.shift_id, ra.duty_date, ra.duty_sequence,
               s.start_time, s.end_time
        FROM public.roster_assignments ra
        JOIN public.shifts s ON ra.shift_id = s.id
        WHERE ra.roster_id = p_roster_id
        ORDER BY ra.employee_id ASC, ra.duty_date ASC, ra.duty_sequence ASC
    LOOP
        v_start_ts := (v_asgn.duty_date + v_asgn.start_time) AT TIME ZONE 'Asia/Kolkata';
        IF v_asgn.end_time <= v_asgn.start_time THEN
            v_end_ts := (v_asgn.duty_date + INTERVAL '1 day' + v_asgn.end_time) AT TIME ZONE 'Asia/Kolkata';
        ELSE
            v_end_ts := (v_asgn.duty_date + v_asgn.end_time) AT TIME ZONE 'Asia/Kolkata';
        END IF;

        INSERT INTO public.employee_duty_periods (
            legacy_duty_id, employee_id, shift_id, roster_id, duty_date, duty_sequence,
            planned_start_timestamp, planned_end_timestamp, source_type, status,
            created_at, updated_at
        ) VALUES (
            NULL, v_asgn.employee_id, v_asgn.shift_id, p_roster_id, v_asgn.duty_date, v_asgn.duty_sequence,
            v_start_ts, v_end_ts, 'ROSTER', 'SCHEDULED',
            CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        );

        v_materialized_count := v_materialized_count + 1;
    END LOOP;

    -- 9. Transition target roster status to PUBLISHED with audit fields
    -- (Trigger trg_enforce_roster_lifecycle strictly verifies exact 1:1 match of all assignments)
    UPDATE public.rosters
    SET status = 'PUBLISHED',
        published_by = p_admin_id,
        published_at = CURRENT_TIMESTAMP,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = p_roster_id;

    RETURN QUERY SELECT p_roster_id, v_materialized_count, v_superseded_count, 'PUBLISHED'::varchar(20);
END;
$$;

-- Revoke default PUBLIC execution privileges
REVOKE ALL ON FUNCTION public.fn_publish_roster(integer, integer) FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- SECTION 5: EMPLOYEE CATEGORIES, ASSIGNMENTS & HISTORICAL IMMUTABILITY
-- ----------------------------------------------------------------------------

CREATE TABLE public.employee_categories (
    id integer NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code character varying(50) NOT NULL UNIQUE,
    name character varying(100) NOT NULL,
    description text NULL,
    is_overtime_eligible boolean NOT NULL DEFAULT false,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.employee_category_assignments (
    id integer NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    employee_id integer NOT NULL,
    category_id integer NOT NULL,
    effective_from date NOT NULL,
    effective_to date NULL,
    assigned_by integer NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,

    CONSTRAINT fk_emp_cat_assignment_employee
        FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE RESTRICT,
    CONSTRAINT fk_emp_cat_assignment_category
        FOREIGN KEY (category_id) REFERENCES public.employee_categories(id) ON DELETE RESTRICT,
    CONSTRAINT fk_emp_cat_assignment_assigned_by
        FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT chk_emp_category_dates
        CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE INDEX idx_emp_cat_assignment_lookup
    ON public.employee_category_assignments (employee_id, effective_from, effective_to);

-- Trigger enforcing non-overlapping effective dates and historical immutability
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

DROP TRIGGER IF EXISTS trg_enforce_category_assignment_non_overlap ON public.employee_category_assignments;
CREATE TRIGGER trg_enforce_category_assignment_non_overlap
BEFORE INSERT OR UPDATE OR DELETE ON public.employee_category_assignments
FOR EACH ROW EXECUTE FUNCTION public.fn_enforce_category_assignment_non_overlap();

-- Administrative view for unassigned active employees (Using exact baseline column names)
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

-- ----------------------------------------------------------------------------
-- SECTION 6: ATTENDANCE FOUNDATION (Composite Relational Identity)
-- ----------------------------------------------------------------------------

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.attendance'::regclass AND conname = 'uq_attendance_composite_identity'
    ) THEN
        ALTER TABLE public.attendance
            ADD CONSTRAINT uq_attendance_composite_identity
            UNIQUE (id, employee_id, attendance_date);
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- SECTION 7: EMPLOYEE DUTY PERIODS (Multi-Duty & Overnight Materialization)
-- ----------------------------------------------------------------------------

CREATE TABLE public.employee_duty_periods (
    id integer NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    legacy_duty_id integer NULL,
    employee_id integer NOT NULL,
    shift_id integer NOT NULL,
    roster_id integer NULL,
    duty_date date NOT NULL,
    duty_sequence integer NOT NULL DEFAULT 1,
    planned_start_timestamp timestamp with time zone NOT NULL,
    planned_end_timestamp timestamp with time zone NOT NULL,
    source_type character varying(32) NOT NULL DEFAULT 'ROSTER',
    status character varying(32) NOT NULL DEFAULT 'SCHEDULED',
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,

    CONSTRAINT fk_duty_period_legacy
        FOREIGN KEY (legacy_duty_id) REFERENCES public.employee_daily_duties(id) ON DELETE RESTRICT,
    CONSTRAINT fk_duty_period_employee
        FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE RESTRICT,
    CONSTRAINT fk_duty_period_shift
        FOREIGN KEY (shift_id) REFERENCES public.shifts(id) ON DELETE RESTRICT,
    CONSTRAINT fk_duty_period_roster
        FOREIGN KEY (roster_id) REFERENCES public.rosters(id) ON DELETE SET NULL,
    CONSTRAINT chk_duty_period_times
        CHECK (planned_end_timestamp > planned_start_timestamp),
    CONSTRAINT chk_duty_period_source_type
        CHECK (source_type IN ('ROSTER', 'LEGACY_DAILY_DUTY', 'MANUAL_OVERRIDE')),
    CONSTRAINT chk_duty_period_status
        CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'SUPERSEDED', 'CANCELLED')),
    CONSTRAINT uq_duty_period_legacy_duty
        UNIQUE (legacy_duty_id),
    CONSTRAINT uq_duty_period_composite_identity
        UNIQUE (id, employee_id, duty_date)
);

CREATE INDEX idx_duty_periods_emp_date
    ON public.employee_duty_periods (employee_id, duty_date);

-- Enforce unique active sequence per employee and duty_date (allows superseded/cancelled history)
CREATE UNIQUE INDEX uq_duty_period_active_emp_date_seq
    ON public.employee_duty_periods (employee_id, duty_date, duty_sequence)
    WHERE status NOT IN ('CANCELLED', 'SUPERSEDED');

-- Trigger acquiring employee row lock and checking true timestamp interval overlap
CREATE OR REPLACE FUNCTION public.fn_prevent_duty_period_overlap()
RETURNS TRIGGER AS $$
DECLARE
    v_emp_ids integer[];
BEGIN
    -- 1. Ignore cancelled or superseded duty periods
    IF NEW.status IN ('CANCELLED', 'SUPERSEDED') THEN
        RETURN NEW;
    END IF;

    -- 2. Validate timestamp ordering
    IF NEW.planned_end_timestamp <= NEW.planned_start_timestamp THEN
        RAISE EXCEPTION 'DUTY_PERIOD_INVALID_TIMESTAMPS: planned_end_timestamp (%) must be greater than planned_start_timestamp (%)',
            NEW.planned_end_timestamp, NEW.planned_start_timestamp USING ERRCODE = 'check_violation';
    END IF;

    -- 3. Determine affected employee IDs (Dual-locking on reassignment)
    IF TG_OP = 'UPDATE' AND OLD.employee_id IS DISTINCT FROM NEW.employee_id THEN
        v_emp_ids := ARRAY[LEAST(OLD.employee_id, NEW.employee_id), GREATEST(OLD.employee_id, NEW.employee_id)];
    ELSE
        v_emp_ids := ARRAY[NEW.employee_id];
    END IF;

    -- 4. Acquire employee row lock(s) in ascending order FOR UPDATE
    PERFORM id
    FROM public.employees
    WHERE id = ANY(v_emp_ids)
    ORDER BY id ASC
    FOR UPDATE;

    -- 5. Execute True Timestamp Interval Overlap Check (Explicit self-exclusion)
    IF EXISTS (
        SELECT 1
        FROM public.employee_duty_periods edp
        WHERE edp.employee_id = NEW.employee_id
          AND (TG_OP = 'INSERT' OR edp.id <> NEW.id)
          AND edp.status NOT IN ('CANCELLED', 'SUPERSEDED')
          AND (edp.planned_start_timestamp < NEW.planned_end_timestamp)
          AND (edp.planned_end_timestamp > NEW.planned_start_timestamp)
    ) THEN
        RAISE EXCEPTION 'DUTY_PERIOD_TIMESTAMP_OVERLAP: Employee % already has an active duty period overlapping interval [%, %]',
            NEW.employee_id, NEW.planned_start_timestamp, NEW.planned_end_timestamp
            USING ERRCODE = 'check_violation';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_duty_period_overlap ON public.employee_duty_periods;
CREATE TRIGGER trg_prevent_duty_period_overlap
BEFORE INSERT OR UPDATE OF planned_start_timestamp, planned_end_timestamp, status, employee_id, duty_sequence, duty_date
ON public.employee_duty_periods
FOR EACH ROW EXECUTE FUNCTION public.fn_prevent_duty_period_overlap();

-- ----------------------------------------------------------------------------
-- SECTION 8: BACKFILL ANOMALIES & RECOVERY WORKFLOW
-- ----------------------------------------------------------------------------

CREATE TABLE public.duty_period_backfill_anomalies (
    id integer NOT NULL GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    legacy_duty_id integer NOT NULL,
    employee_id integer NOT NULL,
    shift_id integer NULL,
    duty_date date NOT NULL,
    anomaly_reason character varying(100) NOT NULL,
    status character varying(20) NOT NULL DEFAULT 'UNRESOLVED',
    detected_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    resolved_by integer NULL,
    resolved_at timestamp with time zone NULL,
    resolution_note text NULL,
    migrated_at timestamp with time zone NULL,

    CONSTRAINT fk_anomaly_legacy_duty
        FOREIGN KEY (legacy_duty_id) REFERENCES public.employee_daily_duties(id) ON DELETE RESTRICT,
    CONSTRAINT fk_anomaly_resolved_by
        FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE RESTRICT,
    CONSTRAINT uq_backfill_anomaly_legacy_duty
        UNIQUE (legacy_duty_id),
    CONSTRAINT chk_anomaly_status
        CHECK (status IN ('UNRESOLVED', 'RESOLVED', 'BLOCKED_MISMATCH', 'MIGRATED', 'IGNORED')),
    CONSTRAINT chk_anomaly_resolution_fields
        CHECK (
            (resolved_by IS NULL AND resolved_at IS NULL AND resolution_note IS NULL) OR
            (resolved_by IS NOT NULL AND resolved_at IS NOT NULL)
        ),
    CONSTRAINT chk_anomaly_status_resolution
        CHECK (
            (status IN ('RESOLVED', 'BLOCKED_MISMATCH', 'MIGRATED', 'IGNORED') AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL) OR
            (status = 'UNRESOLVED')
        )
);

-- Anomaly Recovery and Repeatable Migration Procedure
-- NOTE: Administrative identity (p_admin_id) is established and authenticated at the
-- Node.js/Express API trust boundary before invoking this procedure.
CREATE OR REPLACE FUNCTION public.fn_retry_resolved_backfill_anomalies(
    p_admin_id integer,
    p_recovery_note text DEFAULT 'Automated retry after master data resolution'
)
RETURNS TABLE (
    legacy_duty_id integer,
    migration_status character varying(50),
    details text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_rec RECORD;
    v_shift RECORD;
    v_existing RECORD;
    v_shift_row RECORD;
    v_current_status character varying(20);
    v_start_ts timestamp with time zone;
    v_end_ts timestamp with time zone;
    v_calculated_seq integer;
    v_non_legacy_conflict integer;
BEGIN
    -- 1. Validate administrator identity and role authority (permits ADMIN only)
    IF p_admin_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.users WHERE id = p_admin_id AND role = 'ADMIN'
    ) THEN
        RAISE EXCEPTION 'RECOVERY_ADMIN_UNAUTHORIZED: Action requires a valid active ADMIN user ID'
            USING ERRCODE = 'check_violation';
    END IF;

    FOR v_rec IN
        SELECT a.id AS anomaly_id, a.legacy_duty_id, edd.employee_id, edd.shift_id, edd.duty_date
        FROM public.duty_period_backfill_anomalies a
        JOIN public.employee_daily_duties edd ON a.legacy_duty_id = edd.id
        WHERE a.status = 'RESOLVED'
        ORDER BY a.legacy_duty_id ASC
    LOOP
        -- 2. Concurrency Protection: Lock anomaly row and re-verify status under lock
        PERFORM id FROM public.duty_period_backfill_anomalies WHERE id = v_rec.anomaly_id FOR UPDATE;

        SELECT status INTO v_current_status
        FROM public.duty_period_backfill_anomalies
        WHERE id = v_rec.anomaly_id;

        IF v_current_status <> 'RESOLVED' THEN
            CONTINUE;
        END IF;

        -- Lock employee row
        PERFORM id FROM public.employees WHERE id = v_rec.employee_id FOR UPDATE;

        -- 3. Re-validate Employee master record exists
        IF NOT EXISTS (SELECT 1 FROM public.employees WHERE id = v_rec.employee_id) THEN
            UPDATE public.duty_period_backfill_anomalies
            SET status = 'UNRESOLVED',
                anomaly_reason = 'REFERENCED_EMPLOYEE_STILL_MISSING',
                resolved_by = p_admin_id,
                resolved_at = CURRENT_TIMESTAMP,
                resolution_note = p_recovery_note || ' - Reverted: Employee missing'
            WHERE id = v_rec.anomaly_id;

            RETURN QUERY SELECT v_rec.legacy_duty_id, 'REVERTED_UNRESOLVED'::varchar(50), 'Employee ID still not found'::text;
            CONTINUE;
        END IF;

        -- 4. Re-validate Shift master record exists and has non-null times
        SELECT * INTO v_shift FROM public.shifts WHERE id = v_rec.shift_id;
        IF NOT FOUND OR v_shift.start_time IS NULL OR v_shift.end_time IS NULL THEN
            UPDATE public.duty_period_backfill_anomalies
            SET status = 'UNRESOLVED',
                anomaly_reason = 'REFERENCED_SHIFT_STILL_INVALID',
                resolved_by = p_admin_id,
                resolved_at = CURRENT_TIMESTAMP,
                resolution_note = p_recovery_note || ' - Reverted: Shift invalid'
            WHERE id = v_rec.anomaly_id;

            RETURN QUERY SELECT v_rec.legacy_duty_id, 'REVERTED_UNRESOLVED'::varchar(50), 'Shift still not found or times NULL'::text;
            CONTINUE;
        END IF;

        -- 5. Calculate timestamps anchored to Asia/Kolkata
        v_start_ts := (v_rec.duty_date + v_shift.start_time) AT TIME ZONE 'Asia/Kolkata';
        IF v_shift.end_time <= v_shift.start_time THEN
            v_end_ts := (v_rec.duty_date + INTERVAL '1 day' + v_shift.end_time) AT TIME ZONE 'Asia/Kolkata';
        ELSE
            v_end_ts := (v_rec.duty_date + v_shift.end_time) AT TIME ZONE 'Asia/Kolkata';
        END IF;

        -- 6. Equivalence Verification: Check if target duty period already exists
        SELECT * INTO v_existing FROM public.employee_duty_periods WHERE legacy_duty_id = v_rec.legacy_duty_id;
        IF FOUND THEN
            -- Calculate expected sequence rank among all active duties for this employee and date
            WITH ordered_day_duties AS (
                SELECT id,
                       ROW_NUMBER() OVER (
                           ORDER BY planned_start_timestamp ASC,
                                    CASE WHEN legacy_duty_id IS NOT NULL THEN 0 ELSE 1 END ASC,
                                    COALESCE(legacy_duty_id, 0) ASC,
                                    id ASC
                       ) as expected_seq
                FROM public.employee_duty_periods
                WHERE employee_id = v_rec.employee_id
                  AND duty_date = v_rec.duty_date
                  AND status NOT IN ('CANCELLED', 'SUPERSEDED')
            )
            SELECT expected_seq INTO v_calculated_seq
            FROM ordered_day_duties
            WHERE id = v_existing.id;

            -- Verify all migration-critical fields match before marking MIGRATED
            IF v_existing.status NOT IN ('CANCELLED', 'SUPERSEDED')
               AND v_existing.employee_id = v_rec.employee_id
               AND v_existing.shift_id = v_rec.shift_id
               AND v_existing.duty_date = v_rec.duty_date
               AND v_existing.duty_sequence = v_calculated_seq
               AND v_existing.planned_start_timestamp = v_start_ts
               AND v_existing.planned_end_timestamp = v_end_ts THEN
                UPDATE public.duty_period_backfill_anomalies
                SET status = 'MIGRATED',
                    migrated_at = CURRENT_TIMESTAMP,
                    resolved_by = p_admin_id,
                    resolved_at = CURRENT_TIMESTAMP,
                    resolution_note = p_recovery_note || ' - Verified equivalent target record with matching sequence'
                WHERE id = v_rec.anomaly_id;

                RETURN QUERY SELECT v_rec.legacy_duty_id, 'ALREADY_MIGRATED'::varchar(50), 'Verified existing duty period matches source and sequence exactly'::text;
                CONTINUE;
            ELSE
                -- Conflicting data or sequence mismatch: transition to BLOCKED_MISMATCH
                UPDATE public.duty_period_backfill_anomalies
                SET status = 'BLOCKED_MISMATCH',
                    anomaly_reason = 'TARGET_DUTY_PERIOD_MISMATCH',
                    resolved_by = p_admin_id,
                    resolved_at = CURRENT_TIMESTAMP,
                    resolution_note = p_recovery_note || ' - Blocked: Existing target has conflicting shift/date/times, status, or sequence (Expected: ' || COALESCE(v_calculated_seq::text, 'unknown') || ', Found: ' || v_existing.duty_sequence || ')'
                WHERE id = v_rec.anomaly_id;

                RETURN QUERY SELECT v_rec.legacy_duty_id, 'BLOCKED_MISMATCH'::varchar(50), 'Existing duty period has conflicting data or sequence; manual review required'::text;
                CONTINUE;
            END IF;
        END IF;

        -- 7. Check for timestamp overlap against active duties
        IF EXISTS (
            SELECT 1 FROM public.employee_duty_periods
            WHERE employee_id = v_rec.employee_id
              AND status NOT IN ('CANCELLED', 'SUPERSEDED')
              AND (planned_start_timestamp < v_end_ts)
              AND (planned_end_timestamp > v_start_ts)
        ) THEN
            UPDATE public.duty_period_backfill_anomalies
            SET status = 'UNRESOLVED',
                anomaly_reason = 'RESOLVED_DUTY_TIMESTAMP_OVERLAP',
                resolved_by = p_admin_id,
                resolved_at = CURRENT_TIMESTAMP,
                resolution_note = p_recovery_note || ' - Reverted: Overlaps with existing active duty'
            WHERE id = v_rec.anomaly_id;

            RETURN QUERY SELECT v_rec.legacy_duty_id, 'REVERTED_UNRESOLVED'::varchar(50), 'Resolved record overlaps with active duty period'::text;
            CONTINUE;
        END IF;

        -- 8. Protect published roster and manual duty sequences from silent mutation
        SELECT COUNT(*) INTO v_non_legacy_conflict
        FROM public.employee_duty_periods edp
        WHERE edp.employee_id = v_rec.employee_id
          AND edp.duty_date = v_rec.duty_date
          AND edp.status NOT IN ('CANCELLED', 'SUPERSEDED')
          AND (edp.source_type <> 'LEGACY_DAILY_DUTY' OR edp.roster_id IS NOT NULL)
          AND (
            edp.planned_start_timestamp > v_start_ts
            OR (
                edp.planned_start_timestamp = v_start_ts
                AND (edp.legacy_duty_id IS NULL OR edp.legacy_duty_id > v_rec.legacy_duty_id)
            )
          );

        IF v_non_legacy_conflict > 0 THEN
            UPDATE public.duty_period_backfill_anomalies
            SET status = 'BLOCKED_MISMATCH',
                anomaly_reason = 'SEQUENCE_CONFLICT_WITH_ROSTER_OR_MANUAL_DUTY',
                resolved_by = p_admin_id,
                resolved_at = CURRENT_TIMESTAMP,
                resolution_note = p_recovery_note || ' - Blocked: Cannot shift sequence of published roster or manual duty periods; administrative review required'
            WHERE id = v_rec.anomaly_id;

            RETURN QUERY SELECT v_rec.legacy_duty_id, 'BLOCKED_MISMATCH'::varchar(50), 'Cannot shift published roster or manual duty sequence; manual review required'::text;
            CONTINUE;
        END IF;

        -- 9. Deterministic chronological sequence calculation for insertion
        -- Calculates position among active duties: planned_start_timestamp ASC, legacy_duty_id ASC (tie-breaker)
        SELECT COUNT(*) + 1 INTO v_calculated_seq
        FROM public.employee_duty_periods edp
        WHERE edp.employee_id = v_rec.employee_id
          AND edp.duty_date = v_rec.duty_date
          AND edp.status NOT IN ('CANCELLED', 'SUPERSEDED')
          AND (
            edp.planned_start_timestamp < v_start_ts
            OR (
                edp.planned_start_timestamp = v_start_ts
                AND (edp.legacy_duty_id IS NOT NULL AND edp.legacy_duty_id < v_rec.legacy_duty_id)
            )
          );

        -- 10. Pre-validate target sequence slot and all shifted sequence destinations
        -- BEFORE modifying any existing duty period row.
        IF EXISTS (
            WITH shiftable_duties AS (
                SELECT id, duty_sequence
                FROM public.employee_duty_periods
                WHERE employee_id = v_rec.employee_id
                  AND duty_date = v_rec.duty_date
                  AND status NOT IN ('CANCELLED', 'SUPERSEDED')
                  AND source_type = 'LEGACY_DAILY_DUTY'
                  AND roster_id IS NULL
                  AND (
                    planned_start_timestamp > v_start_ts
                    OR (
                        planned_start_timestamp = v_start_ts
                        AND legacy_duty_id IS NOT NULL
                        AND legacy_duty_id > v_rec.legacy_duty_id
                    )
                  )
            ),
            non_shiftable_active_duties AS (
                SELECT duty_sequence
                FROM public.employee_duty_periods
                WHERE employee_id = v_rec.employee_id
                  AND duty_date = v_rec.duty_date
                  AND status NOT IN ('CANCELLED', 'SUPERSEDED')
                  AND id NOT IN (SELECT id FROM shiftable_duties)
            )
            SELECT 1
            FROM non_shiftable_active_duties ns
            WHERE ns.duty_sequence = v_calculated_seq
               OR EXISTS (
                   SELECT 1
                   FROM shiftable_duties sd
                   WHERE sd.duty_sequence + 1 = ns.duty_sequence
               )
            UNION ALL
            SELECT 1
            FROM shiftable_duties sd
            WHERE sd.duty_sequence + 1 = v_calculated_seq
        ) THEN
            UPDATE public.duty_period_backfill_anomalies
            SET status = 'BLOCKED_MISMATCH',
                anomaly_reason = 'TARGET_SEQUENCE_OCCUPIED',
                resolved_by = p_admin_id,
                resolved_at = CURRENT_TIMESTAMP,
                resolution_note = p_recovery_note || ' - Blocked: Target or shifted duty_sequence collides with existing active duty (Target: ' || v_calculated_seq::text || ')'
            WHERE id = v_rec.anomaly_id;

            RETURN QUERY SELECT v_rec.legacy_duty_id, 'BLOCKED_MISMATCH'::varchar(50), 'Target or shifted sequence slot collides with existing active duty; no rows modified'::text;
            CONTINUE;
        END IF;

        -- 11. Adjust later legacy-only duties on the same date in descending sequence order
        -- All sequence validations have already passed; descending order prevents mid-loop
        -- unique index collisions on uq_duty_period_active_emp_date_seq.
        FOR v_shift_row IN
            SELECT id
            FROM public.employee_duty_periods
            WHERE employee_id = v_rec.employee_id
              AND duty_date = v_rec.duty_date
              AND status NOT IN ('CANCELLED', 'SUPERSEDED')
              AND source_type = 'LEGACY_DAILY_DUTY'
              AND roster_id IS NULL
              AND (
                planned_start_timestamp > v_start_ts
                OR (
                    planned_start_timestamp = v_start_ts
                    AND legacy_duty_id IS NOT NULL
                    AND legacy_duty_id > v_rec.legacy_duty_id
                )
              )
            ORDER BY duty_sequence DESC
        LOOP
            UPDATE public.employee_duty_periods
            SET duty_sequence = duty_sequence + 1,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = v_shift_row.id;
        END LOOP;

        -- 12. Insert new realized duty period
        INSERT INTO public.employee_duty_periods (
            legacy_duty_id, employee_id, shift_id, roster_id, duty_date, duty_sequence,
            planned_start_timestamp, planned_end_timestamp, source_type, status,
            created_at, updated_at
        ) VALUES (
            v_rec.legacy_duty_id, v_rec.employee_id, v_rec.shift_id, NULL, v_rec.duty_date, v_calculated_seq,
            v_start_ts, v_end_ts, 'LEGACY_DAILY_DUTY', 'SCHEDULED', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        );

        UPDATE public.duty_period_backfill_anomalies
        SET status = 'MIGRATED',
            migrated_at = CURRENT_TIMESTAMP,
            resolved_by = p_admin_id,
            resolved_at = CURRENT_TIMESTAMP,
            resolution_note = p_recovery_note || ' - Successfully migrated with sequence ' || v_calculated_seq::text
        WHERE id = v_rec.anomaly_id;

        RETURN QUERY SELECT v_rec.legacy_duty_id, 'SUCCESSFULLY_MIGRATED'::varchar(50), 'Inserted duty period with sequence ' || v_calculated_seq::text;
    END LOOP;
END;
$$;

-- Revoke default PUBLIC execution privileges
REVOKE ALL ON FUNCTION public.fn_retry_resolved_backfill_anomalies(integer, text) FROM PUBLIC;

-- ----------------------------------------------------------------------------
-- SECTION 9: IDEMPOTENT INITIAL LEGACY DUTY BACKFILL EXECUTION
-- ----------------------------------------------------------------------------

-- Step 9A: Identify and Quarantine Anomalies Idempotently
-- Pre-calculates timestamps in Asia/Kolkata and flags true interval overlaps.
-- Flags BOTH/ALL members of any overlapping pair or group on the same employee,
-- preventing trigger aborts during backfill.
WITH legacy_duty_intervals AS (
    SELECT
        edd.id AS legacy_duty_id,
        edd.employee_id,
        edd.shift_id,
        edd.duty_date,
        e.id AS matched_emp_id,
        s.id AS matched_shift_id,
        s.start_time,
        s.end_time,
        (edd.duty_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' AS planned_start,
        CASE
            WHEN s.end_time <= s.start_time THEN (edd.duty_date + INTERVAL '1 day' + s.end_time) AT TIME ZONE 'Asia/Kolkata'
            ELSE (edd.duty_date + s.end_time) AT TIME ZONE 'Asia/Kolkata'
        END AS planned_end
    FROM public.employee_daily_duties edd
    LEFT JOIN public.employees e ON edd.employee_id = e.id
    LEFT JOIN public.shifts s ON edd.shift_id = s.id
),
flagged_anomalies AS (
    SELECT
        ldi.legacy_duty_id,
        ldi.employee_id,
        ldi.shift_id,
        ldi.duty_date,
        CASE
            WHEN ldi.matched_emp_id IS NULL THEN 'REFERENCED_EMPLOYEE_NOT_FOUND'
            WHEN ldi.matched_shift_id IS NULL THEN 'REFERENCED_SHIFT_NOT_FOUND'
            WHEN ldi.start_time IS NULL OR ldi.end_time IS NULL THEN 'SHIFT_TIMES_NULL'
            -- Two-sided overlap check: flags BOTH sides of every conflicting pair (other.id <> ldi.id)
            WHEN EXISTS (
                SELECT 1 FROM legacy_duty_intervals other
                WHERE other.employee_id = ldi.employee_id
                  AND other.legacy_duty_id <> ldi.legacy_duty_id
                  AND other.matched_shift_id IS NOT NULL
                  AND other.start_time IS NOT NULL
                  AND other.end_time IS NOT NULL
                  AND other.planned_start < ldi.planned_end
                  AND other.planned_end > ldi.planned_start
            ) THEN 'LEGACY_DUTY_TIMESTAMP_OVERLAP'
            ELSE NULL
        END AS anomaly_reason
    FROM legacy_duty_intervals ldi
)
INSERT INTO public.duty_period_backfill_anomalies (
    legacy_duty_id, employee_id, shift_id, duty_date, anomaly_reason, status, detected_at
)
SELECT
    fa.legacy_duty_id,
    fa.employee_id,
    fa.shift_id,
    fa.duty_date,
    fa.anomaly_reason,
    'UNRESOLVED' AS status,
    CURRENT_TIMESTAMP AS detected_at
FROM flagged_anomalies fa
WHERE fa.anomaly_reason IS NOT NULL
ON CONFLICT (legacy_duty_id) DO NOTHING;

-- Step 9B: Migrate Valid Legacy Duties into public.employee_duty_periods
-- Deterministic duty_sequence based on planned_start_timestamp ASC, legacy_duty_id ASC (tie-breaker)
WITH valid_legacy_duties AS (
    SELECT
        edd.id AS legacy_duty_id,
        edd.employee_id,
        edd.shift_id,
        edd.duty_date,
        (edd.duty_date + s.start_time) AT TIME ZONE 'Asia/Kolkata' AS planned_start,
        CASE
            WHEN s.end_time <= s.start_time THEN
                (edd.duty_date + INTERVAL '1 day' + s.end_time) AT TIME ZONE 'Asia/Kolkata'
            ELSE
                (edd.duty_date + s.end_time) AT TIME ZONE 'Asia/Kolkata'
        END AS planned_end,
        ROW_NUMBER() OVER (
            PARTITION BY edd.employee_id, edd.duty_date
            ORDER BY ((edd.duty_date + s.start_time) AT TIME ZONE 'Asia/Kolkata') ASC, edd.id ASC
        ) AS duty_seq
    FROM public.employee_daily_duties edd
    JOIN public.employees e ON edd.employee_id = e.id
    JOIN public.shifts s ON edd.shift_id = s.id
    WHERE NOT EXISTS (
        SELECT 1
        FROM public.duty_period_backfill_anomalies a
        WHERE a.legacy_duty_id = edd.id
    )
)
INSERT INTO public.employee_duty_periods (
    legacy_duty_id,
    employee_id,
    shift_id,
    roster_id,
    duty_date,
    duty_sequence,
    planned_start_timestamp,
    planned_end_timestamp,
    source_type,
    status,
    created_at,
    updated_at
)
SELECT
    vld.legacy_duty_id,
    vld.employee_id,
    vld.shift_id,
    NULL AS roster_id,
    vld.duty_date,
    vld.duty_seq AS duty_sequence,
    vld.planned_start AS planned_start_timestamp,
    vld.planned_end AS planned_end_timestamp,
    'LEGACY_DAILY_DUTY' AS source_type,
    'SCHEDULED' AS status,
    CURRENT_TIMESTAMP AS created_at,
    CURRENT_TIMESTAMP AS updated_at
FROM valid_legacy_duties vld
ON CONFLICT (legacy_duty_id) DO NOTHING;


-- Down Migration
-- ============================================================================
-- MIGRATION ROLLBACK: 005_workforce_scheduling_and_foundations.sql
-- Policy:
--   - Fails closed if realized workforce rosters, published or draft assignments,
--     historical category assignments, non-legacy duty periods, or ANY anomaly records
--     (including UNRESOLVED quarantine findings) exist.
--   - Drops objects in strict reverse dependency order.
--   - Never uses DROP TABLE ... CASCADE.
-- ============================================================================

DO $$
DECLARE
    v_active_rosters integer := 0;
    v_roster_assignments integer := 0;
    v_active_categories integer := 0;
    v_non_legacy_duties integer := 0;
    v_total_anomalies integer := 0;
BEGIN
    -- 1. Safety verification: Refuse rollback if non-draft rosters exist
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'rosters'
    ) THEN
        SELECT COUNT(*) INTO v_active_rosters
        FROM public.rosters
        WHERE status IN ('PUBLISHING', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED');

        IF v_active_rosters > 0 THEN
            RAISE EXCEPTION 'SAFETY REFUSAL: Cannot roll back migration 005. % published, publishing, superseded, or cancelled rosters exist. Manual operational inspection required.',
                v_active_rosters;
        END IF;
    END IF;

    -- 2. Safety verification: Refuse rollback if ANY roster assignments exist (including draft)
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'roster_assignments'
    ) THEN
        SELECT COUNT(*) INTO v_roster_assignments
        FROM public.roster_assignments;

        IF v_roster_assignments > 0 THEN
            RAISE EXCEPTION 'SAFETY REFUSAL: Cannot roll back migration 005. % roster assignments exist. Rolling back would lose configured shift rosters.',
                v_roster_assignments;
        END IF;
    END IF;

    -- 3. Safety verification: Refuse rollback if realized non-legacy duty periods exist
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'employee_duty_periods'
    ) THEN
        SELECT COUNT(*) INTO v_non_legacy_duties
        FROM public.employee_duty_periods
        WHERE source_type <> 'LEGACY_DAILY_DUTY';

        IF v_non_legacy_duties > 0 THEN
            RAISE EXCEPTION 'SAFETY REFUSAL: Cannot roll back migration 005. % non-legacy duty periods exist. Rolling back would lose active workforce scheduling.',
                v_non_legacy_duties;
        END IF;
    END IF;

    -- 4. Safety verification: Refuse rollback if category assignments have been made
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'employee_category_assignments'
    ) THEN
        SELECT COUNT(*) INTO v_active_categories
        FROM public.employee_category_assignments;

        IF v_active_categories > 0 THEN
            RAISE EXCEPTION 'SAFETY REFUSAL: Cannot roll back migration 005. % employee category assignments exist. Rollback blocked to prevent administrative data loss.',
                v_active_categories;
        END IF;
    END IF;

    -- 5. Safety verification: Refuse rollback if ANY backfill anomaly records exist
    -- Preserves quarantine findings from being discarded without review
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'duty_period_backfill_anomalies'
    ) THEN
        SELECT COUNT(*) INTO v_total_anomalies
        FROM public.duty_period_backfill_anomalies;

        IF v_total_anomalies > 0 THEN
            RAISE EXCEPTION 'SAFETY REFUSAL: Cannot roll back migration 005. % backfill anomaly records exist (including quarantine findings). Rollback blocked to prevent loss of anomaly records.',
                v_total_anomalies;
        END IF;
    END IF;

    -- Drop recovery and publication procedures
    DROP FUNCTION IF EXISTS public.fn_retry_resolved_backfill_anomalies(integer, text);
    DROP FUNCTION IF EXISTS public.fn_publish_roster(integer, integer);

    -- Drop duty periods and anomalies
    DROP TRIGGER IF EXISTS trg_prevent_duty_period_overlap ON public.employee_duty_periods;
    DROP FUNCTION IF EXISTS public.fn_prevent_duty_period_overlap();
    DROP TABLE IF EXISTS public.duty_period_backfill_anomalies;
    DROP TABLE IF EXISTS public.employee_duty_periods;

    -- Drop attendance composite identity
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.attendance'::regclass AND conname = 'uq_attendance_composite_identity'
    ) THEN
        ALTER TABLE public.attendance DROP CONSTRAINT uq_attendance_composite_identity;
    END IF;

    -- Drop employee categories and assignments
    DROP VIEW IF EXISTS public.v_unassigned_employee_categories;
    DROP TRIGGER IF EXISTS trg_enforce_category_assignment_non_overlap ON public.employee_category_assignments;
    DROP FUNCTION IF EXISTS public.fn_enforce_category_assignment_non_overlap();
    DROP TABLE IF EXISTS public.employee_category_assignments;
    DROP TABLE IF EXISTS public.employee_categories;

    -- Drop roster assignments and rosters
    DROP TRIGGER IF EXISTS trg_prevent_published_roster_assignment_mutation ON public.roster_assignments;
    DROP FUNCTION IF EXISTS public.fn_prevent_published_roster_assignment_mutation();
    DROP TABLE IF EXISTS public.roster_assignments;

    DROP TRIGGER IF EXISTS trg_enforce_roster_lifecycle ON public.rosters;
    DROP FUNCTION IF EXISTS public.fn_enforce_roster_lifecycle_transitions();
    DROP TABLE IF EXISTS public.rosters;

    -- Drop salary structure triggers, constraints, views, and column
    DROP TRIGGER IF EXISTS trg_enforce_salary_structure_non_overlap ON public.salary_structures;
    DROP FUNCTION IF EXISTS public.fn_enforce_salary_structure_non_overlap();
    DROP VIEW IF EXISTS public.v_salary_structure_conflicts;

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.salary_structures'::regclass AND conname = 'chk_salary_structures_effective_range'
    ) THEN
        ALTER TABLE public.salary_structures DROP CONSTRAINT chk_salary_structures_effective_range;
    END IF;

    ALTER TABLE public.salary_structures DROP COLUMN IF EXISTS effective_to;

    -- Drop payroll views, constraints, and audit columns
    DROP VIEW IF EXISTS public.v_legacy_payroll_reconciliation_queue;

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payroll'::regclass AND conname = 'fk_payroll_finalized_by'
    ) THEN
        ALTER TABLE public.payroll DROP CONSTRAINT fk_payroll_finalized_by;
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.payroll'::regclass AND conname = 'fk_payroll_reopened_by'
    ) THEN
        ALTER TABLE public.payroll DROP CONSTRAINT fk_payroll_reopened_by;
    END IF;

    ALTER TABLE public.payroll
        DROP COLUMN IF EXISTS finalized_at,
        DROP COLUMN IF EXISTS finalized_by,
        DROP COLUMN IF EXISTS reopened_at,
        DROP COLUMN IF EXISTS reopened_by,
        DROP COLUMN IF EXISTS payroll_version;

    RAISE NOTICE 'Migration 005_workforce_scheduling_and_foundations rolled back successfully.';
END $$;
