# Migration 005 — Final Source-Code & Privilege Review

**Date:** 2026-11-27
**Scope:** Second-pass source-code and SQL review of `backend/migrations/005_workforce_scheduling_and_foundations.sql`, `backend/src/**/*.ts`, `backend/scripts/migrate.ts`, and `docs/migration-005-production-privilege-plan.md`.
**Safety Confirmation:** Source-code inspection only. Zero database connections, zero SQL executions, and zero file/role/grant/environment modifications were performed.

---

## 1. Findings from Reviews 1–4

### Review 1 — `public.rosters` `INSERT` Privileges
- **Table & Trigger Inspection (`005_workforce_scheduling_and_foundations.sql`, lines 240–315):**
  - `public.rosters` defines defaults `status = 'DRAFT'`, `version = 1`, `created_at = CURRENT_TIMESTAMP`, `updated_at = CURRENT_TIMESTAMP`, and nullable `published_by`, `published_at`, `superseded_at`, `cancelled_by`, `cancelled_at`, `cancellation_reason`.
  - `fn_enforce_roster_lifecycle_transitions()` (`BEFORE INSERT OR UPDATE OR DELETE`) explicitly rejects any `INSERT` where `NEW.status <> 'DRAFT'` OR any of `published_by`, `published_at`, `superseded_at`, `cancelled_by`, `cancelled_at`, or `cancellation_reason` is `NOT NULL`.
- **Recommendation:**
  - Although the `BEFORE INSERT` trigger blocks invalid `INSERT` payloads, **column-level `INSERT` privileges should still be used as defense-in-depth**:
    ```sql
    GRANT INSERT (department_id, roster_month, version, previous_version_id) ON public.rosters TO <app_role>;
    ```
  - This prevents the runtime role from even supplying `status`, `published_by`, `published_at`, `superseded_at`, `cancelled_by`, `cancelled_at`, `cancellation_reason`, `created_at`, or `updated_at` on `INSERT`, relying on table defaults (`status = 'DRAFT'`) and `fn_publish_roster` for publication.

### Review 2 — Existing Application Privileges (`backend/src/**/*.ts`)
Source-code inspection across all non-test `.ts` files in `backend/src/` confirms the existing application requires privileges on **baseline/002/003/004 tables**, not just Migration 005 tables:

- **Schema & Sequences:**
  - `USAGE` on schema `public` (and **no** `CREATE` on schema `public`).
  - Baseline tables use `SERIAL` (`nextval(...)` via column default); `USAGE, SELECT` on all `public.*_id_seq` sequences used by `INSERT`s (or `USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public`). Explicit `nextval`/`currval`/`setval` calls were not found in `backend/src/`.
- **Existing Tables Used by Controllers, Middleware, Services & Background Workers:**
  - **Authentication & Users (`auth.middleware.ts`, `auth.controller.ts`, `user.controller.ts`):**
    - `public.users`: `SELECT`, `INSERT`, `UPDATE`, `DELETE`
  - **Audit & Organization (`audit.service.ts`, `auditLog.controller.ts`, `organization.controller.ts`):**
    - `public.audit_logs`: `SELECT`, `INSERT`
    - `public.organization_settings`: `SELECT`, `INSERT`/`UPDATE`
    - `public.notifications` (via `notification.controller.ts`): `SELECT`, `UPDATE` (if marked read)
  - **Employees & HR Master (`employee*.ts`, `department.controller.ts`, `shift.controller.ts`):**
    - `public.departments`: `SELECT`, `INSERT`, `UPDATE`
    - `public.employees`: `SELECT`, `INSERT`, `UPDATE`, `DELETE` *(Note: `UPDATE` on `employees` is also required for `SELECT ... FOR UPDATE` inside Migration 005 triggers)*
    - `public.employee_addresses`, `public.employee_bank_details`, `public.employee_employment_details`, `public.employee_personal_details`, `public.employee_weekly_offs`, `public.employee_shift_assignments`: `SELECT`, `INSERT`, `UPDATE`
    - `public.shifts`: `SELECT`, `INSERT`, `UPDATE`
    - `public.employee_daily_duties` (`dailyDuty.controller.ts`): `SELECT`, `INSERT`, `UPDATE`
  - **Attendance, Biometric Sync & Background Queue Worker (`attendance.controller.ts`, `agentRawIngestion.service.ts`, `attendanceQueue.service.ts`, `attendanceQueueWorker.service.ts`, `attendanceSync.service.ts`, `sqlServerAttendanceSync.service.ts`, `machineMapping.service.ts`):**
    - `public.attendance`: `SELECT`, `INSERT`, `UPDATE`, `DELETE`
    - `public.attendance_machine_punches`: `SELECT`, `INSERT`
    - `public.attendance_machine_sqlserver_punches`: `SELECT`, `INSERT`, `UPDATE`
    - `public.attendance_machine_sync_cursors`, `public.attendance_machine_sqlserver_cursors`: `SELECT`, `INSERT`, `UPDATE`
    - `public.employee_attendance_machine_mappings`: `SELECT`, `INSERT`, `UPDATE`
    - `public.attendance_processing_jobs`: `SELECT`, `INSERT`, `UPDATE`
  - **Salary & Payroll (`salaryStructure.controller.ts`, `payroll.controller.ts`, `payrollAdjustment.controller.ts`, `payrollExport.controller.ts`, `salarySlip.controller.ts`, `payroll.service.ts`):**
    - `public.salary_structures`: `SELECT`, `INSERT` (and `UPDATE` if edited)
    - `public.payroll`: `SELECT`, `INSERT`, `UPDATE`
    - `public.payroll_adjustments`: `SELECT`, `INSERT`, `UPDATE`
- **Existing Functions:** Migrations `001`–`004` define **zero** stored functions or views; no existing function `EXECUTE` grants are needed beyond Migration 005.

### Review 3 — Views and Trigger Functions (Migration 005)
1. **Views:**
   - `public.v_legacy_payroll_reconciliation_queue`
   - `public.v_salary_structure_conflicts`
   - `public.v_unassigned_employee_categories`
   - **Execution Model:** None of these views specify PostgreSQL 15+ `security_invoker = true`. In PostgreSQL 12+, views execute under the **view owner's** privileges (the migration/schema owner). Therefore, granting `SELECT` on each view to `<app_role>` is sufficient for querying the views, even without extra privileges on underlying tables (though `<app_role>` already has `SELECT` on `payroll`, `salary_structures`, `employees`, and `departments`).
2. **Trigger Functions:**
   - `fn_enforce_salary_structure_non_overlap()` (`salary_structures`)
   - `fn_enforce_roster_lifecycle_transitions()` (`rosters`)
   - `fn_prevent_published_roster_assignment_mutation()` (`roster_assignments`)
   - `fn_enforce_category_assignment_non_overlap()` (`employee_category_assignments`)
   - `fn_prevent_duty_period_overlap()` (`employee_duty_periods`)
   - **Execution Model:** None of these trigger functions specify `SECURITY DEFINER`; all execute as **`SECURITY INVOKER`** (the calling role).
   - **Required Caller Privileges Inside Triggers:**
     - `fn_enforce_salary_structure_non_overlap()`: `SELECT` on `public.v_salary_structure_conflicts`, `SELECT` on `public.salary_structures`, and `SELECT` + **`UPDATE`** on `public.employees` (for `SELECT ... FOR UPDATE`).
     - `fn_enforce_category_assignment_non_overlap()`: `SELECT` on `public.employee_category_assignments` and `SELECT` + **`UPDATE`** on `public.employees` (`FOR UPDATE`).
     - `fn_prevent_duty_period_overlap()`: `SELECT` on `public.employee_duty_periods` and `SELECT` + **`UPDATE`** on `public.employees` (`FOR UPDATE`).
     - `fn_prevent_published_roster_assignment_mutation()`: `SELECT` on `public.rosters` (`FOR SHARE` only requires `SELECT` in PostgreSQL).
     - `fn_enforce_roster_lifecycle_transitions()`: `SELECT` on `public.roster_assignments` and `public.employee_duty_periods`.

### Review 4 — `SECURITY DEFINER` Function Calls & Identity Trust
- **Exact Signatures & `EXECUTE` Grants:**
  - `public.fn_publish_roster(integer, integer)` (`p_roster_id integer, p_admin_id integer`)
  - `public.fn_retry_resolved_backfill_anomalies(integer, text)` (`p_admin_id integer, p_recovery_note text DEFAULT ...`)
  - Both have `REVOKE ALL ... FROM PUBLIC` and require explicit `GRANT EXECUTE` to `<app_role>`.
- **Database Validation of `p_admin_id`:**
  - Both functions verify `p_admin_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_admin_id AND role = 'ADMIN')`.
  - **Important:** Checking `p_admin_id` against `public.users` validates referential existence and role, **not** caller authentication.
- **Backend Identity Derivation (`auth.middleware.ts` & controllers):**
  - `authenticateToken` (`backend/src/middleware/auth.middleware.ts`, lines 50–145) verifies the signed JWT, loads `users.id`, `role`, `is_active`, and `token_version` from PostgreSQL, and attaches `req.user` (`{ id, username, role, employee_id }`).
  - Existing controllers (`attendance.controller.ts`, `dailyDuty.controller.ts`, `user.controller.ts`, `auth.controller.ts`) consistently derive the acting administrator's ID from `req.user.id`, not from `req.body`.
  - **Mandatory Requirement for Future Endpoints:** Any future controller invoking `fn_publish_roster`, `fn_retry_resolved_backfill_anomalies`, or updating `duty_period_backfill_anomalies` to `RESOLVED`/`IGNORED` **must** pass `req.user.id` (from `authenticateToken` + role authorization middleware) and **must never** accept `p_admin_id` or `resolved_by` from `req.body` or query parameters.

---

## 2. Exact Minimum Permissions for the Runtime Role (`<app_role>`)

1. **Schema & Sequences:**
   - `GRANT USAGE ON SCHEMA public TO <app_role>;`
   - `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO <app_role>;` (and `ALTER DEFAULT PRIVILEGES` for the migrator role if desired).
2. **Existing Baseline / 002 / 003 / 004 Tables:**
   - `SELECT, INSERT, UPDATE, DELETE` on `users`, `employees`, `attendance`.
   - `SELECT, INSERT, UPDATE` on `departments`, `shifts`, `employee_addresses`, `employee_bank_details`, `employee_employment_details`, `employee_personal_details`, `employee_weekly_offs`, `employee_shift_assignments`, `employee_daily_duties`, `salary_structures`, `payroll`, `payroll_adjustments`, `organization_settings`, `attendance_machine_sqlserver_punches`, `attendance_machine_sync_cursors`, `attendance_machine_sqlserver_cursors`, `employee_attendance_machine_mappings`, `attendance_processing_jobs`.
   - `SELECT, INSERT` on `audit_logs`, `attendance_machine_punches`.
   - `SELECT, UPDATE` on `notifications` (minimum `SELECT`; `UPDATE` if read-marking is used).
3. **Migration 005 Tables & Views:**
   - `public.rosters`: `SELECT`, `INSERT (department_id, roster_month, version, previous_version_id)`, `UPDATE (department_id, roster_month, version, previous_version_id, cancelled_by, cancelled_at, cancellation_reason, updated_at)`.
   - `public.roster_assignments`: `SELECT, INSERT, UPDATE, DELETE`.
   - `public.employee_duty_periods`: `SELECT` *(sufficient for initial rollout; `fn_publish_roster` and `fn_retry_resolved_backfill_anomalies` write as owner)*.
   - `public.employee_categories`: `SELECT, INSERT, UPDATE`.
   - `public.employee_category_assignments`: `SELECT, INSERT, UPDATE`.
   - `public.duty_period_backfill_anomalies`: `SELECT`, `UPDATE (status, resolved_by, resolved_at, resolution_note)`.
   - Views: `SELECT` on `v_legacy_payroll_reconciliation_queue`, `v_salary_structure_conflicts`, `v_unassigned_employee_categories`.
4. **Migration 005 Functions:**
   - `GRANT EXECUTE ON FUNCTION public.fn_publish_roster(integer, integer) TO <app_role>;`
   - `GRANT EXECUTE ON FUNCTION public.fn_retry_resolved_backfill_anomalies(integer, text) TO <app_role>;`

---

## 3. Permissions That Must Remain Prohibited for `<app_role>`

- **Role attributes:** `SUPERUSER`, `CREATEDB`, `CREATEROLE`, `BYPASSRLS`, and membership in `postgres` or the migrator role.
- **Schema/DDL:** `CREATE` on schema `public`; ownership of any table, view, sequence, or function.
- **Direct `public.rosters` publication writes:** Table-level `INSERT` (unrestricted), table-level `UPDATE`, `DELETE`, `TRUNCATE`, and column-level `INSERT`/`UPDATE` on `status`, `published_by`, `published_at`, `superseded_at`.
- **Audit & backfill integrity:** `INSERT`, `DELETE`, `TRUNCATE`, or `UPDATE` of `legacy_duty_id` / `anomaly_reason` / `migrated_at` on `public.duty_period_backfill_anomalies`; `DELETE` / `TRUNCATE` on `public.employee_duty_periods`, `public.employee_categories`, `public.employee_category_assignments`.
- **`PUBLIC` role:** `PUBLIC` must retain zero `EXECUTE` privileges on `fn_publish_roster` and `fn_retry_resolved_backfill_anomalies`, and no `CREATE` on schema `public`.

---

## 4. Recommended Role Ownership & Migration/Runtime Separation

- **Object Owner / Migrator (`MIGRATOR_DB_USER`):** Runs `backend/scripts/migrate.ts` (`up`/`down`/`verify`), owns all tables, views, sequences, and `SECURITY DEFINER` functions in `public`, and issues post-migration grants to `<app_role>`.
- **Runtime Application Role (`DB_USER = <app_role>`):** Non-superuser, non-owner login role used exclusively by `backend/src/config/db.ts` on Render.
- **Enforcement:** `backend/scripts/migrate.ts` (`lines 179–183`) already blocks running production migrations when `MIGRATOR_DB_USER === DB_USER`, so separating `DB_USER` from `postgres` aligns the live infrastructure with the migration runner's existing security check.

---

## 5. Baseline Application Compatibility Risks

1. **Duplicate `effective_from` in `salary_structures`:**
   - `createSalaryStructure` (`salaryStructure.controller.ts`) already checks for duplicate `(employee_id, effective_from)`, but any legacy employee flagged in `v_salary_structure_conflicts` will be blocked from new `salary_structures` inserts by `trg_enforce_salary_structure_non_overlap` (`SALARY_STRUCTURE_LOCKED_PENDING_HR_REVIEW`) until HR resolves the legacy duplicate.
2. **`SELECT ... FOR UPDATE` in Triggers:**
   - `fn_enforce_salary_structure_non_overlap` requires `<app_role>` to hold `UPDATE` on `public.employees`; without it, `createSalaryStructure` will fail with `permission denied for table employees`.
3. **Existing `employee_daily_duties` vs. `employee_duty_periods`:**
   - `dailyDuty.controller.ts` still writes to `employee_daily_duties`. Migration 005 backfills existing rows at migration time; ongoing dual-write or cutover is deferred to Migration 006 / application updates.

---

## 6. Safe Deployment & Rollback Considerations

1. **Pre-Migration Backup & Verification:** Take a snapshot before running Migration 005 with `MIGRATOR_DB_USER`.
2. **Run Migration 005 (`up`):** Execute via `migrate.ts` as `MIGRATOR_DB_USER` (not `<app_role>`).
3. **Apply & Verify Least-Privilege Grants:** Apply Section 2 grants to `<app_role>` and verify using `scripts/verify-migration-005-role-access.sql` against the target schema.
4. **Cut Over Render `DB_USER` / `DB_PASSWORD`:** Switch Render runtime credentials to `<app_role>` and verify `SELECT current_user` is `<app_role>` (not `postgres`), plus smoke-test existing endpoints (auth, attendance, payroll, salary structures).
5. **Rollback Consideration:** Migration 005's `Down Migration` fails closed if any `PUBLISHING`/`PUBLISHED`/`SUPERSEDED`/`CANCELLED` rosters, any `roster_assignments`, any non-legacy `employee_duty_periods`, any `employee_category_assignments`, or any `duty_period_backfill_anomalies` (including `UNRESOLVED` quarantine findings) exist. If initial backfill quarantines legacy anomalies, rollback is intentionally blocked until those findings are reviewed and cleared.

---

## 7. Unresolved Questions Requiring Actual Database Verification

These items **cannot** be confirmed from source code alone and must be verified against the target PostgreSQL/Supabase database before cutover:

1. **Production Runtime & Migrator Role Names:** Which exact non-superuser role name will be provisioned in Supabase for `DB_USER` (since Render currently uses `postgres`) and for `MIGRATOR_DB_USER`?
2. **Supabase Default Privileges & `PUBLIC` Schema:** On the live Supabase instance, does `PUBLIC` or `anon`/`authenticated`/`service_role` hold unexpected default grants on `public` schema tables/functions, or `CREATE` on schema `public`?
3. **Session Pooler (`pgbouncer`) Compatibility:** Does the Supabase Session Pooler vs. Transaction Pooler affect `FOR UPDATE` row locks across multi-statement transactions (`BEGIN` ... `COMMIT` used in `attendance.controller.ts`, `dailyDuty.controller.ts`, `attendanceQueueWorker.service.ts`)? (Session Pooler preserves session/transaction semantics; Transaction Pooler requires care with session state.)
4. **Legacy Data Readiness in Production:** How many rows in production `salary_structures` trigger `v_salary_structure_conflicts`, and how many rows in `employee_daily_duties` will be quarantined into `duty_period_backfill_anomalies` (which also affects whether `Down Migration` is blocked immediately after `Up`)?
5. **Existing Baseline Table Grants for `<app_role>`:** Exact verification that `<app_role>` has `USAGE, SELECT` on all baseline `001`–`004` sequences and `UPDATE` on `public.employees` before switching Render's `DB_USER`.
