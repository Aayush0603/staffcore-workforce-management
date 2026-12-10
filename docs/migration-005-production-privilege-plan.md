# Migration 005 — Production Privilege & Deployment Plan

**Date:** 2026-11-27
**Scope:** Source-code inspection and deployment privilege design for `backend/migrations/005_workforce_scheduling_and_foundations.sql`.
**Status:** Documentation only — no live database connections, SQL execution, or role changes were performed.

---

## 1. Current Application Database Identity Findings

### 1.1 Runtime Database Pool (`backend/src/config/db.ts`)
- The Express application and all backend controllers, middleware (`backend/src/middleware/auth.middleware.ts`), and services (`payroll.service.ts`, `audit.service.ts`, `attendanceQueueWorker.service.ts`, etc.) share a single exported `pg.Pool` instance from `backend/src/config/db.ts`.
- Connection parameters are read exclusively from:
  - `DB_HOST`
  - `DB_PORT`
  - `DB_USER`
  - `DB_PASSWORD`
  - `DB_NAME`
- `DATABASE_URL` is not used by `backend/src/config/db.ts`.
- Earlier read-only diagnostics against the production Render/Supabase configuration reported `actual_role = postgres`, `session_role = postgres`, and `can_create = true`. This indicates that `DB_USER` in the production Render environment is currently set to `postgres` (database superuser and object owner).

### 1.2 Migration Runner (`backend/scripts/migrate.ts`)
- `backend/scripts/migrate.ts` (`getDatabaseConfig`, lines 82–210) already enforces credential separation in `test` and `production` modes:
  - In `production` mode (`lines 169–183`), it requires `MIGRATOR_DB_USER` and `MIGRATOR_DB_PASSWORD` (with `MIGRATOR_DB_HOST`, `MIGRATOR_DB_PORT`, `MIGRATOR_DB_NAME` falling back to `DB_HOST`, `DB_PORT`, `DB_NAME` if unset).
  - It explicitly rejects execution if `MIGRATOR_DB_USER === process.env.DB_USER`, `'hospital_web_app'`, or `'hospital_worker'`, requiring a dedicated migrator identity (e.g., `hospital_migrator`).
  - It enforces `ssl: { rejectUnauthorized: true }` and rejects localhost targets in production.
- **Gap Identified:** Although `migrate.ts` enforces separation from `DB_USER`, the runtime `DB_USER` in production is currently `postgres`, which collapses the privilege boundary at the database layer.

---

## 2. Security Risks if the Application Runs as `postgres`

Running the Node.js runtime (`DB_USER`) as `postgres` (superuser and table/function owner) neutralizes Migration 005's database-level authorization controls:

1. **Roster Publication Bypass (`public.rosters`):**
   - `postgres` owns `public.rosters` and bypasses all table/column privilege restrictions. Any SQL query or buggy endpoint using the runtime pool can directly execute `UPDATE public.rosters SET status = 'PUBLISHING'` or tamper with `published_by`, `published_at`, and `superseded_at` outside `public.fn_publish_roster(integer, integer)`.
2. **`SECURITY DEFINER` Isolation Defeated:**
   - `fn_publish_roster` and `fn_retry_resolved_backfill_anomalies` are `SECURITY DEFINER` with `REVOKE ALL ... FROM PUBLIC` specifically so a non-owner runtime role can invoke controlled workflows without holding direct write privileges on protected state columns. Running as `postgres` renders this privilege boundary ineffective.
3. **Unrestricted DDL & Trigger Tampering:**
   - As superuser (`can_create = true`), the runtime connection can `ALTER TABLE ... DISABLE TRIGGER`, drop constraints, or modify audit history (`employee_category_assignments`, `duty_period_backfill_anomalies`, `payroll`).

---

## 3. Proposed Separation Between Application Runtime and Migration Credentials

| Dimension | Migration Runner (`MIGRATOR_DB_*`) | Application Runtime (`DB_*`) |
|---|---|---|
| **Purpose** | Schema DDL, migrations `001`–`005+`, owning schema objects, granting least-privilege permissions | Express API runtime queries, calling controlled `SECURITY DEFINER` procedures |
| **Role Type** | Privileged schema/migration owner (e.g., `postgres` or dedicated `hospital_migrator` owning `public` objects) | Dedicated non-superuser, non-owner login role (e.g., `hospital_app_runtime`, distinct from `MIGRATOR_DB_USER`) |
| **Superuser / BypassRLS** | Permitted for migrations (`postgres` on managed Supabase) | **Prohibited** (`NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOBYPASSRLS`) |
| **Object Ownership** | Owns Migration 005 tables, views, and `SECURITY DEFINER` functions | Must **not** own any tables or functions in `public` |
| **Render Env Vars** | Used only during controlled migration jobs (`MIGRATOR_DB_USER`, `MIGRATOR_DB_PASSWORD`, etc.) | Set in Render web service (`DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`, `DB_NAME`) |

---

## 4. Comparison of Actual Backend Queries vs. Migration 005 Permission Model

### 4.1 Current Codebase Usage (`backend/src/**/*.ts`)
A full search across `backend/src/` confirms that **zero** existing controllers or services currently reference any of the six new Migration 005 tables or two stored procedures:
- `public.rosters` — 0 references
- `public.roster_assignments` — 0 references
- `public.employee_duty_periods` — 0 references
- `public.employee_categories` — 0 references
- `public.employee_category_assignments` — 0 references
- `public.duty_period_backfill_anomalies` — 0 references
- `public.fn_publish_roster` — 0 references
- `public.fn_retry_resolved_backfill_anomalies` — 0 references

Existing controllers continue to use baseline tables (`dailyDuty.controller.ts` uses `employee_daily_duties`, `salaryStructure.controller.ts` uses `salary_structures`, `payroll.controller.ts` uses `payroll`).

### 4.2 Trigger & Compatibility Impact on Existing Endpoints
- **`salaryStructure.controller.ts` (`createSalaryStructure`):** Inserts into `public.salary_structures`. After Migration 005, this fires `trg_enforce_salary_structure_non_overlap`, which executes `SELECT id FROM public.employees ... FOR UPDATE`. In PostgreSQL, `FOR UPDATE` requires `UPDATE` (or `DELETE`) privilege on `public.employees` for the calling role.
- **`payroll.controller.ts`:** Continues to read/write `public.payroll`. Migration 005 adds nullable audit columns (`finalized_at`, `finalized_by`, `reopened_at`, `reopened_by`, `payroll_version`) with `DEFAULT 1`, so existing `INSERT`/`UPDATE`/`SELECT` queries remain compatible provided standard table privileges on `public.payroll` are retained.

---

## 5. Exact Minimum Privileges Required by the Application Role

Assuming a non-superuser, non-owner application runtime role (`<app_role>`), the minimum privileges required for Migration 005 objects (covering both immediate compatibility and upcoming workforce-scheduling endpoints) are:

### 5.1 Tables & Column-Level Restrictions

| Object | Required Privileges | Protected / Prohibited Privileges | Rationale |
|---|---|---|---|
| `public.rosters` | `SELECT`, `INSERT`<br>`UPDATE (department_id, roster_month, version, previous_version_id, cancelled_by, cancelled_at, cancellation_reason, updated_at)` | **NO** `UPDATE` on `status`, `published_by`, `published_at`, `superseded_at`<br>**NO** table-level `UPDATE` or `DELETE` | Prevents direct `DRAFT -> PUBLISHING -> PUBLISHED` bypass; draft metadata and cancellation remain possible; `fn_publish_roster` (`SECURITY DEFINER`) handles publication state transitions. |
| `public.roster_assignments` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` | **NO** `TRUNCATE` | Needed to manage `DRAFT` roster assignments; `trg_prevent_published_roster_assignment_mutation` blocks mutations once `PUBLISHING`/`PUBLISHED`/`SUPERSEDED`/`CANCELLED`. |
| `public.employee_duty_periods` | `SELECT` | **NO** `DELETE`<br>(Grant `INSERT`/`UPDATE` only when manual-override endpoints are introduced; `ROSTER` & `LEGACY_DAILY_DUTY` writes run via `SECURITY DEFINER` procedures) | `fn_publish_roster` and `fn_retry_resolved_backfill_anomalies` write duty periods as owner; runtime only needs `SELECT` today. |
| `public.employee_categories` | `SELECT`, `INSERT`, `UPDATE` | **NO** `DELETE` | Supports category master management (`is_active` deactivation instead of deletion). |
| `public.employee_category_assignments` | `SELECT`, `INSERT`, `UPDATE` | **NO** `DELETE` (or restrict per trigger) | Supports assigning/closing category intervals; `trg_enforce_category_assignment_non_overlap` protects expired historical rows. |
| `public.duty_period_backfill_anomalies` | `SELECT`<br>`UPDATE (status, resolved_by, resolved_at, resolution_note)` | **NO** `INSERT`, **NO** `DELETE`, **NO** `UPDATE` on `legacy_duty_id`, `anomaly_reason`, `migrated_at` | Allows admin UI/API to mark `UNRESOLVED -> RESOLVED` or `IGNORED`; `fn_retry_resolved_backfill_anomalies` (`SECURITY DEFINER`) performs `MIGRATED`/`BLOCKED_MISMATCH` transitions. |
| `public.v_legacy_payroll_reconciliation_queue` | `SELECT` | N/A (Read-only view) | Supports administrative payroll reconciliation queue. |
| `public.v_salary_structure_conflicts` | `SELECT` | N/A (Read-only view) | Supports HR conflict review; also queried by `fn_enforce_salary_structure_non_overlap` trigger. |
| `public.v_unassigned_employee_categories` | `SELECT` | N/A (Read-only view) | Supports administrative unassigned-employee reporting. |
| `public.employees` (existing) | Retain existing `SELECT`, `INSERT`, `UPDATE` | — | `UPDATE` privilege is required by PostgreSQL for `SELECT ... FOR UPDATE` inside `fn_enforce_salary_structure_non_overlap`, `fn_enforce_category_assignment_non_overlap`, and `fn_prevent_duty_period_overlap`. |

### 5.2 Exact Function Signatures Requiring `EXECUTE` Grants
`PUBLIC` execution is revoked on both `SECURITY DEFINER` procedures in Migration 005. Grant `EXECUTE` explicitly to `<app_role>` using the exact PostgreSQL signatures:

```sql
GRANT EXECUTE ON FUNCTION public.fn_publish_roster(integer, integer) TO <app_role>;
GRANT EXECUTE ON FUNCTION public.fn_retry_resolved_backfill_anomalies(integer, text) TO <app_role>;
```

*(Note: `fn_retry_resolved_backfill_anomalies` has two parameters `(p_admin_id integer, p_recovery_note text DEFAULT ...)` — the two-argument signature `(integer, text)` must be used.)*

### 5.3 Schema & Sequence Privileges
- **Schema `public`:** `<app_role>` requires `USAGE` on schema `public` (and must **not** have `CREATE` on schema `public` in production).
- **Identity Sequences:** All six new tables use `GENERATED ALWAYS AS IDENTITY`. Standard `INSERT` statements automatically generate identity values without requiring explicit `nextval()` calls. However, if any ORM/query inspects sequence state (`currval`/`pg_get_serial_sequence`), grant `USAGE, SELECT` on:
  - `public.rosters_id_seq`
  - `public.roster_assignments_id_seq`
  - `public.employee_categories_id_seq`
  - `public.employee_category_assignments_id_seq`
  - `public.employee_duty_periods_id_seq`
  - `public.duty_period_backfill_anomalies_id_seq`

---

## 6. Recommended Production Deployment Order

1. **Create Dedicated Least-Privilege Runtime Role (Out-of-Band / DBA Step):**
   - Create a non-superuser, non-owner login role (e.g., `hospital_app_runtime`) with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`.
   - Grant `USAGE` on schema `public` and minimum privileges on existing baseline tables (`001`–`004`), including `SELECT`/`INSERT`/`UPDATE` as required by existing controllers.
2. **Execute Migration 005 Using Dedicated Migrator Credentials:**
   - Run `backend/scripts/migrate.ts` using `MIGRATOR_DB_USER` (table/function owner, e.g., `postgres` or `hospital_migrator`), **not** `DB_USER`.
   - Verify Migration 005 completes cleanly and `PUBLIC` `EXECUTE` remains revoked on `fn_publish_roster` and `fn_retry_resolved_backfill_anomalies`.
3. **Apply Post-Migration 005 Least-Privilege Grants:**
   - Grant `<app_role>` the exact table, column-level, sequence, view, and function `EXECUTE` permissions listed in Section 5.
   - Verify via `scripts/verify-migration-005-role-access.sql` that `<app_role>` has `can_update = false` on `public.rosters.status`, `published_by`, `published_at`, `superseded_at`, and `can_execute = true` on both `SECURITY DEFINER` functions.
4. **Update Render Runtime Environment Variables:**
   - Switch Render's `DB_USER` and `DB_PASSWORD` to `<app_role>` (keeping `MIGRATOR_DB_USER` / `MIGRATOR_DB_PASSWORD` isolated for migration runs only).
   - Restart the Render backend service and verify application health and `SELECT current_user` diagnostics confirm `<app_role>` is active instead of `postgres`.
