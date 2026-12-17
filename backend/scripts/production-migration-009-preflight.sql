-- ============================================================================
-- StaffCore — Production Data Preflight for Migration 009
-- File: backend/scripts/production-migration-009-preflight.sql
-- Migration: backend/migrations/009_daily_duty_and_shift_hardening.sql
--
-- STRICTLY READ-ONLY (SELECT statements only; no DML, DDL, DO blocks, or
-- extension installation). Safe to run manually against production Supabase
-- in a read-only SQL session before authorizing Migration 009.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Session & Database Context (Diagnostic)
-- ----------------------------------------------------------------------------
SELECT
  current_database() AS current_database,
  current_user AS current_user,
  version() AS postgres_version;

-- ----------------------------------------------------------------------------
-- 1. Consolidated Preflight Summary
--    - Zero BLOCKER counts are required for migration readiness.
--    - WARNING counts must be reviewed but do not automatically fail readiness.
--    - All predicates are kept strictly consistent with Queries 2 through 7.
-- ----------------------------------------------------------------------------
WITH checks AS (
  SELECT
    1 AS sort_order,
    '1a_shifts_null_or_empty_name' AS check_name,
    'BLOCKER' AS severity,
    COUNT(*)::bigint AS issue_count,
    'Blocks chk_shifts_shift_name_not_empty' AS impact
  FROM public.shifts
  WHERE shift_name IS NULL OR BTRIM(shift_name) = ''

  UNION ALL
  SELECT
    2,
    '1b_shifts_non_empty_with_outer_whitespace',
    'WARNING',
    COUNT(*)::bigint,
    'Hygiene warning; review for potential normalized duplicates'
  FROM public.shifts
  WHERE shift_name IS NOT NULL
    AND BTRIM(shift_name) <> ''
    AND shift_name <> BTRIM(shift_name)

  UNION ALL
  SELECT
    3,
    '1c_shifts_duplicate_normalized_names',
    'BLOCKER',
    COUNT(*)::bigint,
    'Blocks uq_shifts_shift_name_normalized'
  FROM (
    SELECT LOWER(BTRIM(shift_name))
    FROM public.shifts
    WHERE shift_name IS NOT NULL
    GROUP BY LOWER(BTRIM(shift_name))
    HAVING COUNT(*) > 1
  ) dup_shifts

  UNION ALL
  SELECT
    4,
    '2a_shifts_null_or_non_positive_required_hours',
    'BLOCKER',
    COUNT(*)::bigint,
    'Blocks required_hours NOT NULL / chk_shifts_required_hours_positive'
  FROM public.shifts
  WHERE required_hours IS NULL OR required_hours <= 0

  UNION ALL
  SELECT
    5,
    '2b_shifts_negative_grace_minutes',
    'BLOCKER',
    COUNT(*)::bigint,
    'Blocks chk_shifts_grace_minutes_non_negative'
  FROM public.shifts
  WHERE grace_minutes < 0

  UNION ALL
  SELECT
    6,
    '2c_shifts_null_grace_minutes',
    'BLOCKER',
    COUNT(*)::bigint,
    'Blocks grace_minutes NOT NULL'
  FROM public.shifts
  WHERE grace_minutes IS NULL

  UNION ALL
  SELECT
    7,
    '3a_shift_assign_invalid_effective_dates',
    'BLOCKER',
    COUNT(*)::bigint,
    'Blocks chk_emp_shift_assign_valid_dates'
  FROM public.employee_shift_assignments
  WHERE effective_from IS NULL
     OR (effective_to IS NOT NULL AND effective_to < effective_from)

  UNION ALL
  SELECT
    8,
    '3b_shift_assign_duplicate_employee_effective_from',
    'BLOCKER',
    COUNT(*)::bigint,
    'Blocks uq_emp_shift_assign_employee_effective_from'
  FROM (
    SELECT employee_id, effective_from
    FROM public.employee_shift_assignments
    GROUP BY employee_id, effective_from
    HAVING COUNT(*) > 1
  ) dup_assign

  UNION ALL
  SELECT
    9,
    '3c_shift_assign_overlapping_ranges',
    'BLOCKER',
    COUNT(*)::bigint,
    'Blocks GiST excl_emp_shift_assign_no_overlap (and poses data-integrity risk if trigger fallback runs)'
  FROM public.employee_shift_assignments a
  JOIN public.employee_shift_assignments b
    ON a.employee_id = b.employee_id
   AND (
     (a.effective_from < b.effective_from AND b.effective_from <= COALESCE(a.effective_to, 'infinity'::date))
     OR (a.effective_from = b.effective_from AND a.id < b.id)
   )
  WHERE a.effective_from <= COALESCE(b.effective_to, 'infinity'::date)
    AND b.effective_from <= COALESCE(a.effective_to, 'infinity'::date)
)
SELECT
  check_name,
  severity,
  issue_count,
  CASE
    WHEN severity = 'BLOCKER' AND issue_count > 0 THEN 'FAIL (BLOCKER: must be 0 for migration readiness)'
    WHEN severity = 'WARNING' AND issue_count > 0 THEN 'REVIEW (WARNING: review recommended, does not block readiness)'
    ELSE 'PASS'
  END AS readiness_status,
  impact
FROM checks
ORDER BY sort_order;

-- ----------------------------------------------------------------------------
-- 2. Detailed Check 1a & 1b: Shift Names (NULL, Empty, or Outer Whitespace)
-- ----------------------------------------------------------------------------
SELECT
  id,
  shift_name,
  LENGTH(shift_name) AS raw_length,
  LENGTH(BTRIM(shift_name)) AS trimmed_length,
  CASE
    WHEN shift_name IS NULL OR BTRIM(shift_name) = '' THEN 'BLOCKER: NULL or empty'
    ELSE 'WARNING: leading/trailing whitespace'
  END AS finding
FROM public.shifts
WHERE shift_name IS NULL
   OR BTRIM(shift_name) = ''
   OR shift_name <> BTRIM(shift_name)
ORDER BY id;

-- ----------------------------------------------------------------------------
-- 3. Detailed Check 1c: Duplicate Shift Names After LOWER(BTRIM(shift_name))
-- ----------------------------------------------------------------------------
SELECT
  LOWER(BTRIM(shift_name)) AS normalized_shift_name,
  COUNT(*)::bigint AS occurrence_count,
  ARRAY_AGG(id ORDER BY id) AS shift_ids,
  ARRAY_AGG(shift_name ORDER BY id) AS raw_shift_names
FROM public.shifts
WHERE shift_name IS NOT NULL
GROUP BY LOWER(BTRIM(shift_name))
HAVING COUNT(*) > 1
ORDER BY normalized_shift_name;

-- ----------------------------------------------------------------------------
-- 4. Detailed Check 2: Shift Hours & Grace Minutes
-- ----------------------------------------------------------------------------
SELECT
  id,
  shift_name,
  required_hours,
  grace_minutes,
  CASE
    WHEN required_hours IS NULL THEN 'BLOCKER: required_hours IS NULL'
    WHEN required_hours <= 0 THEN 'BLOCKER: required_hours <= 0'
    ELSE 'OK'
  END AS required_hours_status,
  CASE
    WHEN grace_minutes < 0 THEN 'BLOCKER: grace_minutes < 0'
    WHEN grace_minutes IS NULL THEN 'BLOCKER: grace_minutes IS NULL'
    ELSE 'OK'
  END AS grace_minutes_status
FROM public.shifts
WHERE required_hours IS NULL
   OR required_hours <= 0
   OR grace_minutes IS NULL
   OR grace_minutes < 0
ORDER BY id;

-- ----------------------------------------------------------------------------
-- 5. Detailed Check 3a: Invalid Employee Shift Assignment Dates
--    (Note: effective_to IS NULL is valid for ongoing assignments)
-- ----------------------------------------------------------------------------
SELECT
  id,
  employee_id,
  shift_id,
  effective_from,
  effective_to,
  CASE
    WHEN effective_from IS NULL THEN 'BLOCKER: effective_from IS NULL'
    WHEN effective_to IS NOT NULL AND effective_to < effective_from THEN 'BLOCKER: effective_to < effective_from'
    ELSE 'OK'
  END AS date_status
FROM public.employee_shift_assignments
WHERE effective_from IS NULL
   OR (effective_to IS NOT NULL AND effective_to < effective_from)
ORDER BY employee_id, effective_from, id;

-- ----------------------------------------------------------------------------
-- 6. Detailed Check 3b: Duplicate (employee_id, effective_from) Rows
-- ----------------------------------------------------------------------------
SELECT
  employee_id,
  effective_from,
  COUNT(*)::bigint AS occurrence_count,
  ARRAY_AGG(id ORDER BY id) AS assignment_ids,
  ARRAY_AGG(shift_id ORDER BY id) AS shift_ids,
  ARRAY_AGG(effective_to ORDER BY id) AS effective_to_values
FROM public.employee_shift_assignments
GROUP BY employee_id, effective_from
HAVING COUNT(*) > 1
ORDER BY employee_id, effective_from;

-- ----------------------------------------------------------------------------
-- 7. Detailed Check 3c: Overlapping Shift Assignment Date Ranges per Employee
--    Preserves exact inclusive daterange '[ ]' overlap semantics while bounding
--    range comparisons by effective_from ordering for better scalability.
-- ----------------------------------------------------------------------------
SELECT
  a.employee_id,
  a.id AS assignment_a_id,
  a.shift_id AS shift_a_id,
  a.effective_from AS a_from,
  a.effective_to AS a_to,
  b.id AS assignment_b_id,
  b.shift_id AS shift_b_id,
  b.effective_from AS b_from,
  b.effective_to AS b_to
FROM public.employee_shift_assignments a
JOIN public.employee_shift_assignments b
  ON a.employee_id = b.employee_id
 AND (
   (a.effective_from < b.effective_from AND b.effective_from <= COALESCE(a.effective_to, 'infinity'::date))
   OR (a.effective_from = b.effective_from AND a.id < b.id)
 )
WHERE a.effective_from <= COALESCE(b.effective_to, 'infinity'::date)
  AND b.effective_from <= COALESCE(a.effective_to, 'infinity'::date)
ORDER BY a.employee_id, a.effective_from, a.id, b.id;

-- ----------------------------------------------------------------------------
-- 8. Check 4: PostgreSQL btree_gist Extension Facts & Estimated Migration Branch
--    Clearly distinguishes superuser status, extension trust, database CREATE
--    privilege, and public schema CREATE privilege. SELECT-only checks do NOT
--    guarantee CREATE EXTENSION will succeed (managed DB policies/event
--    triggers or a different MIGRATOR_DB_USER role can still alter the outcome).
-- ----------------------------------------------------------------------------
SELECT
  (e.extname IS NOT NULL) AS is_installed,
  n.nspname AS installed_schema,
  e.extversion AS installed_version,
  (ae.name IS NOT NULL) AS is_available,
  ae.default_version AS available_default_version,
  aev.trusted AS is_trusted_extension,
  has_database_privilege(current_user, current_database(), 'CREATE') AS has_database_create_privilege,
  has_schema_privilege(current_user, 'public', 'CREATE') AS has_public_create_privilege,
  r.rolsuper AS current_user_is_superuser,
  CASE
    WHEN e.extname IS NOT NULL THEN
      'CONFIRMED FACT: btree_gist is already installed in schema ' || n.nspname ||
      ' (v' || e.extversion || '). ESTIMATED BRANCH: GiST exclusion constraint.'
    WHEN ae.name IS NULL THEN
      'CONFIRMED FACT: btree_gist is not in pg_available_extensions. ' ||
      'ESTIMATED BRANCH: Trigger fallback.'
    WHEN r.rolsuper THEN
      'CONFIRMED FACT: btree_gist is available and current_user is superuser. ' ||
      'ESTIMATED BRANCH: GiST likely if MIGRATOR_DB_USER is also superuser and managed DB policies permit CREATE EXTENSION; not guaranteed by SELECT checks.'
    WHEN aev.trusted IS TRUE
      AND has_database_privilege(current_user, current_database(), 'CREATE')
      AND has_schema_privilege(current_user, 'public', 'CREATE') THEN
      'CONFIRMED FACT: btree_gist is trusted and current_user holds both database CREATE and public schema CREATE privileges. ' ||
      'ESTIMATED BRANCH: GiST possible if MIGRATOR_DB_USER holds equivalent privileges and managed DB policies permit CREATE EXTENSION; not guaranteed by SELECT checks.'
    ELSE
      'CONFIRMED FACT: btree_gist is available but not installed (trusted=' || COALESCE(aev.trusted::text, 'unknown') ||
      ', db_create=' || has_database_privilege(current_user, current_database(), 'CREATE')::text ||
      ', public_create=' || has_schema_privilege(current_user, 'public', 'CREATE')::text ||
      ', superuser=' || COALESCE(r.rolsuper::text, 'false') || '). ' ||
      'ESTIMATED BRANCH: Trigger fallback (unless MIGRATOR_DB_USER has superuser or trusted+DB+public CREATE privileges).'
  END AS migration_009_branch_assessment
FROM (SELECT 'btree_gist'::name AS target_ext) t
LEFT JOIN pg_catalog.pg_extension e
  ON e.extname = t.target_ext
LEFT JOIN pg_catalog.pg_namespace n
  ON n.oid = e.extnamespace
LEFT JOIN pg_catalog.pg_available_extensions ae
  ON ae.name = t.target_ext
LEFT JOIN pg_catalog.pg_available_extension_versions aev
  ON aev.name = t.target_ext
 AND aev.version = ae.default_version
LEFT JOIN pg_catalog.pg_roles r
  ON r.rolname = current_user;
