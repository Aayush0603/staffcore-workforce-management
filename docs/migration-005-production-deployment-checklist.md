# Migration 005 — Production Privilege Review & Deployment Checklist

**Date:** 2026-11-27
**Scope:** Final source-code and privilege review for `backend/migrations/005_workforce_scheduling_and_foundations.sql`.
**Safety Confirmation:** Source-code inspection only. Zero database connections, zero SQL executions, and zero file/role/grant/environment modifications were performed.

---

## Review A — Supabase `postgres` Role Accuracy

### 1. Local Restored Test Database (`hospital_pre_migration005_restore_20261127_test`)
- **Confirmed (via prior local read-only `pg_roles` inspection):**
  - `postgres`: `rolsuper = true`, `rolcreaterole = true`, `rolcreatedb = true`, `rolcanlogin = true`, `rolbypassrls = true`.
  - `darshana_demo_user` / `darshana_test_user`: `rolsuper = false`, `rolcanlogin = true`, `member_of_roles = {}`.

### 2. Production Supabase Connection Identity
- **Confirmed (via prior backend diagnostic against Supabase Session Pooler):**
  - `current_user = postgres` (`actual_role = postgres`), `session_user = postgres`, `can_create = true`.

### 3. Production Supabase `postgres` Role Attributes Already Verified
- **Confirmed (via prior Supabase `pg_roles` inspection):**
  - `rolsuper = false` on Supabase's `postgres` role (consistent with Supabase managed PostgreSQL, where `postgres` is a non-superuser administrative role rather than a true `rolsuper = true` superuser).
  - *Correction to earlier documentation:* Production Supabase `postgres` must **not** be described as a PostgreSQL superuser (`rolsuper = true`).

### 4. Security Impact of Running as Supabase `postgres` (Even with `rolsuper = false`)
- Even though `rolsuper = false`, if `postgres` is the **object owner** of `public.rosters`, `public.employee_duty_periods`, `fn_publish_roster`, and `fn_retry_resolved_backfill_anomalies`, PostgreSQL **object ownership** still allows `postgres` to:
  - Bypass column-level `INSERT`/`UPDATE` restrictions on tables it owns.
  - Directly execute `UPDATE public.rosters SET status = 'PUBLISHING'` outside `fn_publish_roster`.
  - Execute `SECURITY DEFINER` functions even when `PUBLIC` `EXECUTE` is revoked.
  - `ALTER TABLE ... DISABLE TRIGGER` or alter/drop constraints on owned tables.

### 5. Production Attributes Still Requiring Read-Only Verification
- Exact `pg_roles` attributes for production `postgres`: `rolcreaterole`, `rolcreatedb`, `rolbypassrls`, and `member_of_roles`.
- Exact object ownership (`pg_class.relowner`, `pg_proc.proowner`) and `public` schema privileges (`CREATE` vs `USAGE`) on the production Supabase database.

---

## Review B — `public.rosters` `INSERT` Privileges (`version` & `previous_version_id`)

### Source-Code & Trigger Findings (`005_workforce_scheduling_and_foundations.sql`, lines 240–315)
- `public.rosters` defines `version integer NOT NULL DEFAULT 1` and `previous_version_id integer NULL`.
- `fn_enforce_roster_lifecycle_transitions()` (`BEFORE INSERT`) validates `NEW.status = 'DRAFT'` and rejects non-null `published_by`, `published_at`, `superseded_at`, `cancelled_by`, `cancelled_at`, `cancellation_reason`, **but does not auto-compute `version` or `previous_version_id`**.
- Partial unique indexes `uq_rosters_dept_month_version` and `uq_rosters_hospital_month_version` enforce uniqueness on `(department_id, roster_month, version)` / `(roster_month, version)`.

### Recommendation
- **For Migration 005 (no DDL changes):**
  - **Never** grant table-level `INSERT` on `public.rosters`. Retain column-level `INSERT` exclusions for `status`, `published_by`, `published_at`, `superseded_at`, `cancelled_by`, `cancelled_at`, `cancellation_reason`, `created_at`, and `updated_at`.
  - If the backend only creates initial (`version = 1`) drafts initially, grant `INSERT (department_id, roster_month)` only (relying on `DEFAULT 1` and `NULL`).
  - When revised draft creation (`version > 1` with `previous_version_id`) is implemented in the backend under Migration 005, either:
    - Grant `INSERT (department_id, roster_month, version, previous_version_id)` as the minimum column set for revised drafts, **or**
    - *(Stronger future hardening in Migration 006)*: Move `version` and `previous_version_id` assignment into a `SECURITY DEFINER` function (e.g., `fn_create_revised_roster`) or `BEFORE INSERT` trigger, allowing `version` and `previous_version_id` to be removed from `<app_role>`'s `INSERT` column list entirely.

---

## Review C — Production Privilege Plan (Immediate vs. Conditional)

### 1. Immediately Required Upon Migration 005 Cutover
*(Required by existing controllers, middleware, background workers, and Migration 005 triggers on existing tables)*

- **Schema & Sequences:**
  - `GRANT USAGE ON SCHEMA public TO <app_role>;` (prohibit `CREATE ON SCHEMA public`).
  - `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO <app_role>;` (covers baseline `SERIAL` sequences).
- **Existing Application Tables (Confirmed in `backend/src/**/*.ts`):**
  - `SELECT, INSERT, UPDATE, DELETE`: `public.users`, `public.employees`, `public.attendance`. *(Note: `UPDATE` on `public.employees` is also required by `SELECT ... FOR UPDATE` inside Migration 005's `SECURITY INVOKER` triggers.)*
  - `SELECT, INSERT, UPDATE`: `public.departments`, `public.shifts`, `public.employee_addresses`, `public.employee_bank_details`, `public.employee_employment_details`, `public.employee_personal_details`, `public.employee_weekly_offs`, `public.employee_shift_assignments`, `public.employee_daily_duties`, `public.salary_structures`, `public.payroll`, `public.payroll_adjustments`, `public.organization_settings`, `public.attendance_machine_sqlserver_punches`, `public.attendance_machine_sync_cursors`, `public.attendance_machine_sqlserver_cursors`, `public.employee_attendance_machine_mappings`, `public.attendance_processing_jobs`.
  - `SELECT, INSERT`: `public.audit_logs`, `public.attendance_machine_punches`.
  - `SELECT, UPDATE`: `public.notifications` (`SELECT` minimum; `UPDATE` if read-marking is enabled).
- **Migration 005 Objects Required Immediately by `salaryStructure.controller.ts`:**
  - `SELECT` on `public.v_salary_structure_conflicts` (queried by `fn_enforce_salary_structure_non_overlap()` which runs as `SECURITY INVOKER` on `salary_structures` writes).

### 2. Conditional Privileges (Required Only When Workforce-Scheduling / Admin Features Ship)
*(Confirmed 0 references in current `backend/src/**/*.ts`)*

- **Roster Management Endpoints:**
  - `public.rosters`: `SELECT`, `INSERT (department_id, roster_month [, version, previous_version_id])`, `UPDATE (department_id, roster_month, version, previous_version_id, cancelled_by, cancelled_at, cancellation_reason, updated_at)`.
  - `public.roster_assignments`: `SELECT, INSERT, UPDATE, DELETE`.
  - `public.employee_duty_periods`: `SELECT` (`INSERT, UPDATE` only if manual-override endpoints ship; `fn_publish_roster` writes `ROSTER` duties as owner).
  - `GRANT EXECUTE ON FUNCTION public.fn_publish_roster(integer, integer) TO <app_role>;`
- **Employee Category Endpoints:**
  - `public.employee_categories`: `SELECT, INSERT, UPDATE`.
  - `public.employee_category_assignments`: `SELECT, INSERT, UPDATE`.
  - `SELECT` on `public.v_unassigned_employee_categories`.
- **Legacy Payroll Reconciliation & Anomaly Recovery Endpoints:**
  - `SELECT` on `public.v_legacy_payroll_reconciliation_queue`.
  - `public.duty_period_backfill_anomalies`: `SELECT`, `UPDATE (status, resolved_by, resolved_at, resolution_note)`.
  - `GRANT EXECUTE ON FUNCTION public.fn_retry_resolved_backfill_anomalies(integer, text) TO <app_role>;`
- **New Identity Sequences:**
  - `USAGE, SELECT` on the 6 new `*_id_seq` sequences (only needed if future code queries `currval` / `pg_get_serial_sequence`).

### 3. Strictly Prohibited Privileges for `<app_role>`
- `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `BYPASSRLS`, or membership in `postgres` / `MIGRATOR_DB_USER`.
- `CREATE` on schema `public`; ownership of any table, view, sequence, or function.
- Table-level `INSERT`, table-level `UPDATE`, `DELETE`, `TRUNCATE`, or column-level `INSERT`/`UPDATE` on `public.rosters` (`status`, `published_by`, `published_at`, `superseded_at`).
- `INSERT`, `DELETE`, `TRUNCATE`, or `UPDATE` of `legacy_duty_id`/`anomaly_reason`/`migrated_at` on `public.duty_period_backfill_anomalies`; `DELETE`/`TRUNCATE` on `employee_duty_periods`, `employee_categories`, `employee_category_assignments`.
- Any `PUBLIC` `EXECUTE` grant on `fn_publish_roster` or `fn_retry_resolved_backfill_anomalies`.

---

## Review D — Final Production Deployment Checklist

### 1. Pre-Deployment Backup and Verification
- [ ] Take a full logical/physical backup of the production Supabase database before any role or schema changes.
- [ ] Verify the SHA-256 hash of `backend/migrations/005_workforce_scheduling_and_foundations.sql` matches the reviewed artifact (`C2D1B4BD37D460C0E776E824883CCB8A76CD04AE8C7E0D7FA5212F3747B6B18B`).

### 2. Production Read-Only Role and Schema Inspection *(Requires Production Verification)*
- [ ] Run read-only inspection against production to verify `pg_roles` attributes (`rolsuper`, `rolcreaterole`, `rolcreatedb`, `rolbypassrls`, memberships) for `postgres` and existing roles.
- [ ] Verify `public` schema grants (`PUBLIC` must not hold `CREATE` on `public`), object ownership (`relowner`/`proowner`), and Supabase pooler mode (Session Pooler vs. Transaction Pooler).

### 3. Production Legacy Conflict and Quarantine Counts *(Requires Production Verification)*
- [ ] Run read-only `SELECT` checks against production `salary_structures` (for duplicate `(employee_id, effective_from)` pairs) to preview `v_salary_structure_conflicts` count.
- [ ] Run read-only `SELECT` checks against production `employee_daily_duties` + `shifts` (missing employees/shifts, null shift times, or overlapping intervals in `Asia/Kolkata`) to preview how many rows will be quarantined into `duty_period_backfill_anomalies`.

### 4. Dedicated Runtime-Role Provisioning
- [ ] Provision a dedicated non-owner, non-superuser login role `<app_role>` with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`.
- [ ] Grant `<app_role>` `USAGE` on `public`, `USAGE, SELECT` on baseline sequences, and the exact baseline/`002`–`004` table privileges listed in Review C.1.

### 5. Migration Execution Using Dedicated Migrator Credentials
- [ ] Execute Migration 005 (`up`) via `backend/scripts/migrate.ts` using `MIGRATOR_DB_USER` / `MIGRATOR_DB_PASSWORD` (the object owner, distinct from `<app_role>`).
- [ ] Confirm `fn_publish_roster` and `fn_retry_resolved_backfill_anomalies` are owned by the migrator role, have `SECURITY DEFINER`, `search_path=pg_catalog, public`, and `public_can_execute = false`.

### 6. Post-Migration Grants
- [ ] Apply the Review C.1 immediate grants (`v_salary_structure_conflicts`) and any Review C.2 conditional grants required for the release to `<app_role>`.
- [ ] Ensure `PUBLIC` has no `EXECUTE` on either `SECURITY DEFINER` function and no unintended grants on the new tables/views.

### 7. Permission Verification *(Requires Production Verification)*
- [ ] Run `scripts/verify-migration-005-role-access.sql` (adapted for `<app_role>`) in read-only mode.
- [ ] Confirm `<app_role>` has `can_update = false` and `can_insert = false` on `public.rosters` columns `status`, `published_by`, `published_at`, `superseded_at`, and `can_execute = true` on `fn_publish_roster(integer, integer)` / `fn_retry_resolved_backfill_anomalies(integer, text)` (if enabled).

### 8. Render Runtime Credential Cutover
- [ ] Update Render environment variables `DB_USER` and `DB_PASSWORD` to `<app_role>` (keeping `MIGRATOR_DB_*` separate and absent from normal runtime use).
- [ ] Restart the Render backend service and verify `current_user` in runtime diagnostics reports `<app_role>` (not `postgres`).

### 9. Existing Application Smoke Tests
- [ ] Verify login/JWT authentication (`users`, `token_version`), employee CRUD, attendance + biometric queue worker, daily duty management, salary structure creation (`trg_enforce_salary_structure_non_overlap` + `employees FOR UPDATE`), and payroll generation.

### 10. Workforce Scheduling Security Tests *(When Scheduling Endpoints Are Enabled)*
- [ ] Verify `<app_role>` cannot directly `INSERT` a `PUBLISHED` roster or `UPDATE public.rosters SET status = 'PUBLISHING'` / `'PUBLISHED'`.
- [ ] Verify `fn_publish_roster(p_roster_id, req.user.id)` atomically materializes duties and transitions `DRAFT -> PUBLISHING -> PUBLISHED`, while backend controllers derive `p_admin_id` exclusively from verified JWT `req.user.id`.

### 11. Recovery and Rollback Limitations
- [ ] **Confirmed Limitation:** Migration 005's `Down Migration` intentionally fails closed if any `PUBLISHING`/`PUBLISHED`/`SUPERSEDED`/`CANCELLED` rosters, any `roster_assignments`, any non-legacy `employee_duty_periods`, any `employee_category_assignments`, or any `duty_period_backfill_anomalies` (including `UNRESOLVED` initial-backfill quarantine rows) exist.
- [ ] If initial backfill quarantines any legacy rows in production, `Down Migration` cannot be executed without first resolving/clearing those anomaly records or restoring the pre-migration backup (Step 1).
