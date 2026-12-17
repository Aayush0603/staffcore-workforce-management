# StaffCore — Hospital Management System ADMIN User Guide

**Audience:** Hospital Accountant / System Operator (`ADMIN`)
**Timezone:** `Asia/Kolkata` (IST)
**Access Model:** Single role (`ADMIN` only). There is no employee login, no employee self-service portal, and no `SUPER_ADMIN` role.

---

## Quick Reference: Feature & Responsibility Status

| Category | Examples in StaffCore |
|---|---|
| **Implemented Features** | ADMIN login/profile/user management, Dashboard KPIs & 7-day chart, Employees & 6-step Add/Edit, Employee Categories & eligibility timelines, Shift assignment & history, Attendance Log manual override/restore, Monthly Attendance & Excel/PDF exports, Salary Structures & history, Payroll generation/adjustments/exception holds/finalization & Excel/PDF exports, Finalized-only Salary Slips & PDF download, Organization Settings, Audit Logs |
| **Partially Implemented Features** | Legacy **Sync Machine** button in Attendance Log (returns HTTP `503` on cloud; use hospital Windows Agent instead), `Salary Structure` **Overtime Rate** input (stored only; ignored by payroll calculation), ephemeral file uploads on Render Free Tier |
| **Unavailable Features (Not in UI)** | Employee self-service login, `SUPER_ADMIN` role, Department create/edit/delete UI, Shift definition create/edit/delete UI, Daily Duties UI, Roster scheduling UI, Payroll reopening after finalization (permanently locked by policy), CSV exports, Audit Log export, In-app database backup button |
| **Manual Operational Procedures** | Hospital Windows Attendance Agent sync & IT log check, re-uploading logos/signatures/letters after Render restarts (if no Persistent Disk), monthly accounting archive exports, Supabase database backup & restore by technical administrator |
| **Items Requiring Product/UX Decisions** | Whether separate payable vs. actual overtime hours must be shown on UI/slips, `Salary Structure` **Overtime Rate** field disposition, Render upload persistence vs. re-upload |

---

## 1. Introduction to StaffCore

StaffCore manages hospital employee records, employee overtime-eligibility categories, shift assignments, biometric & manual attendance, salary structures, monthly payroll generation, ADMIN-only finalized salary slips, organization branding, ADMIN user accounts, and audit logs.

### Navigation Menu (Left Sidebar)
All menu items are visible only to signed-in `ADMIN` users:
1. **Dashboard** (`/dashboard`)
2. **Employees** (`/employees`)
3. **Employee Categories** (`/employee-categories`)
4. **Shift Management** (`/shift-management`)
5. **Attendance Log** (`/attendance`)
6. **Monthly Attendance** (`/attendance/monthly`)
7. **Salary Structure** (`/salary-structure`)
8. **Payroll** (`/payroll`)
9. **Salary Slips** (`/salary-slips`)
10. **Organization Settings** (`/organization-settings`)
11. **User Management** (`/user-management`)
12. **Audit Logs** (`/audit-logs`)

> `[Screenshot Placeholder: StaffCore ADMIN Login & Dashboard Overview]`

---

## 2. ADMIN Login and Logout

### Signing In
1. Open the StaffCore web address in your browser (Production: `https://staffcore-hospital-frontend.vercel.app`).
2. Enter your **Username** and **Password**. (Click the eye icon to show or hide your password.)
3. Click **Sign In**.
4. You will be taken to the **Dashboard**.

> **Security Note:** Repeated failed login attempts are temporarily rate-limited (`HTTP 429`). If you see a rate-limit message, wait before trying again or contact your designated technical administrator.

### Changing Your Password
1. Click your profile icon in the top-right bar and select **My Profile** (`/profile`).
2. Click **Change Password**, enter your current password and new password, and save.
3. Changing your password invalidates older sessions.

### Logging Out
1. Click **Logout** at the bottom of the left sidebar, or open the top-right profile menu and click **Logout**.
2. Logging out ends your active session and returns you to the login screen.

### Login Recovery (Forgotten Password or Locked Account)
- There is **no** self-service "Forgot Password" email reset flow.
- If another active `ADMIN` account exists, ask that administrator to open **User Management** (`/user-management`) and click **Reset Password** on your account.
- If you are locked out of the only `ADMIN` account, contact your designated technical administrator.

---

## 3. Dashboard Overview

Open **Dashboard** (`/dashboard`) to see today's workforce summary in `Asia/Kolkata` (IST):

- **Primary KPI Cards:**
  - **Active Employees:** Total employees with status `ACTIVE`.
  - **Present Today:** Active employees with an attendance record marked `PRESENT` today.
  - **Absent Today:** Active employees with an actual attendance record marked `ABSENT` today (*Confirmed absent records*).
  - **Missing Checkouts:** Active employees with an open check-in (`MISSING_CHECKOUT`) today, plus overdue checkout alert count.
- **Today's Attendance Breakdown:**
  - **Not Marked Yet:** Active employees who do **not** yet have any attendance record for today. Missing records are **never** treated as `ABSENT`, and **Not Marked Yet** does **not** automatically mean the attendance machine or Windows agent failed (employees may not have punched in yet, or the scheduled sync may not have run yet).
  - **Half Day**, **Paid Leave**, and **Unmarked**.
- **Seven-Day Attendance Overview:** Bar chart showing `Present`, `Half Day`, and `Absent` counts over the last 7 IST days. When no marked attendance records exist in the 7-day window, the chart displays all 7 dates with `"No marked attendance records in the last 7 days."`
- **Department Distribution:** Active employee counts per department.
- **Attention Needed:** Lists overdue missing-checkout alerts; click **View Attendance** to jump to **Attendance Log**.

> `[Screenshot Placeholder: Dashboard KPI Cards, Breakdown & Seven-Day Chart]`

---

## 4. Employee Management

Open **Employees** (`/employees`) to view, filter, add, edit, or delete employee records.

### Filtering & Searching
- Search by employee name, code, department, designation, or email.
- Filter by **Department** or **Status** (`ALL`, `Active`, `Inactive`), or click **Clear Filters**.

### Adding an Employee
1. Click **Add New Employee** (or **Add Employee** from the Dashboard).
2. Complete the 6-step form:
   - **Step 1 — Profile Information:** Employee Code, Full Name, Email, Phone, Designation, Department, Joining Date, Leaving Date (optional), Joining Letter upload (`.pdf`, `.jpg`, `.jpeg`, `.png`), and Status (`ACTIVE` or `INACTIVE`).
   - **Step 2 — Personal Details**
   - **Step 3 — Address Details**
   - **Step 4 — Employment Details**
   - **Step 5 — Bank Details**
   - **Step 6 — Review & Save**
3. Use **Back** and **Save & Continue** to move through steps, then click **Finish** on the final step.
4. **Expected result:** The employee appears in the **Employees** directory.

### Editing or Deactivating / Deleting an Employee
- Click the **Edit Employee** icon on any row to open the 6-step form in edit mode (use **View Letter** to open an uploaded joining letter).
- **Recommended — Deactivate Instead of Delete:** To stop using an employee record (for example, after resignation), edit the employee and change **Status** to `INACTIVE` (with a **Leaving Date**) so historical attendance, salary structures, payrolls, and salary slips remain intact.
- **Warning — Delete Employee:** Clicking **More Actions → Delete Employee** permanently removes the employee record and can affect historical references or fail if linked payroll/attendance records exist. Use **Delete Employee** only for mistaken/unused entries.

### Employee Categories (Overtime Eligibility)
Open **Employee Categories** (`/employee-categories`) to manage overtime eligibility groups:
1. **Create Category:** Click **Create Category**, enter `Category Code`, `Category Name`, `Description`, set the **Overtime Eligible** switch and **Active** switch, and click **Create**.
   - **Important Rule:** Once a category is created, **Overtime Eligible** cannot be changed by editing (`Edit` updates only Name, Description, and Active status). To change overtime eligibility, create a new category version and assign it prospectively.
2. **Deactivate Category:** Click **Deactivate** on an active category to stop future assignments (historical records remain preserved).
3. **Assign Category to Employee:**
   - In **Employee Category Assignments**, select the **Employee**, **Active Category**, **Effective From** date, and optional **Effective To** date, then click **Assign Category** → **Confirm Assignment**.
   - Or click **Assign Category** on a row in **Unassigned Active Employees** to pre-select that employee.
   - **Rules enforced by the system:** Backdated assignments before today's IST date are blocked; overlapping or duplicate `Effective From` dates are blocked; expired historical assignments cannot be modified.

> `[Screenshot Placeholder: Employee Categories & Assignment Timeline]`

---

## 5. Department Management

- Existing departments appear automatically in the **Department** dropdown in **Employees** and **Add Employee**.
- **Unavailable UI Feature:** There is no **Departments** management screen in StaffCore. If a new department is needed or an existing department name needs adjustment, contact your designated technical administrator.

---

## 6. Shift Management

Open **Shift Management** (`/shift-management`) to view employee shift assignments and assign shift timelines.

1. Filter employees using Search or **Assignment Status** (`ALL`, `ASSIGNED`, `UNASSIGNED`), or click **Clear Filters**.
2. Click **Assign Shift** (or **Change Shift**) on an employee row.
3. Choose the **Shift** and **Effective From** date, then click **Save**.
4. Click **History** on any row to view that employee's historical, current, and future shift assignments.

### Important Shift Rules & Unavailable UI Features
- **Overnight Shifts:** Shifts whose end time is earlier than start time (e.g., night duty) are badged as overnight shifts and pair next-morning checkouts with the prior workday.
- **Payroll Finalization Protection:** You cannot assign or change a shift across any month where that employee's payroll is already `FINALIZED` (the system rejects overlapping changes).
- **Unavailable UI Features:**
  - Creating or editing shift definitions is **not** available in the UI (only existing shifts can be assigned).
  - Daily duty overrides and roster scheduling are **not** available in the UI.

> `[Screenshot Placeholder: Shift Management & Assignment History Dialog]`

---

## 7. Attendance Management

StaffCore provides **Attendance Log** (`/attendance`) for daily review and manual corrections, and **Monthly Attendance** (`/attendance/monthly`) for the full-month register.

### Understanding Attendance Statuses

| Status | Meaning |
|---|---|
| `PRESENT` | Employee completed required shift attendance |
| `HALF_DAY` | Employee worked partial shift hours qualifying as half day |
| `ABSENT` | Explicitly marked absent (counts in **Absent Today** and 7-day chart) |
| `MISSING_CHECKOUT` | Employee checked in but has a missing checkout punch; **completed punch-pair hours are preserved** and the record is flagged for HR review |
| `PAID_LEAVE` | Manually marked paid leave |
| `UNMARKED` | Attendance record exists in unmarked state |
| *(No record)* | Appears as **Not Marked Yet** on Dashboard; **never** inferred as `ABSENT` |

### Manual Attendance Corrections (HR Override Protection)
1. Open **Attendance Log** (`/attendance`) and filter by date or employee name.
2. Click the **Edit** icon on a non-future attendance row to open **Attendance Correction**.
3. Update **Status** (`PRESENT`, `ABSENT`, `HALF_DAY`, `PAID_LEAVE`, `UNMARKED`), **Remarks**, or **Overtime Hours**, enter the required **Override Reason**, and click **Save Changes**.
   - **Legacy Fine Minutes Preserved:** Late-minute-based fine deductions have been retired. The **Attendance Correction** dialog no longer accepts fine minutes, and new payroll calculations do not apply fine deductions. Any historical `fine_minutes` values on legacy records are preserved for reference without affecting new payrolls.
4. **Overwrite Protection:** Manually corrected rows are marked `is_manual_override = true`. Future biometric syncs will **never** overwrite your manual correction; instead, conflicting machine punches are flagged as machine conflicts for HR review.
5. **Restoring Machine Attendance:** If a manually overridden row has a complete biometric snapshot, click the **Restore** icon, enter an **Administrative Clear Reason** (5–500 characters), and click **Clear Override & Restore**.

### Biometric Synchronization & Unresolved Exceptions
- **Manual Operational Sync (Hospital Windows Agent):** Biometric punches are synchronized automatically (or manually by IT) from the hospital's Windows PC running the **Windows eSSL Attendance Agent**, which reads punches from the local eSSL SQL Server and sends them securely over HTTPS to StaffCore.
- **Do Not Rely on the Cloud "Sync Machine" Button:** The **Sync Machine** button in **Attendance Log** calls a legacy direct-connection endpoint that is intentionally unavailable on the cloud server and returns **HTTP 503** (`ODBC support is unavailable...`). Always rely on the hospital Windows Attendance Agent for routine production synchronization.
- **Unresolved Exceptions:** Employees with `MISSING_CHECKOUT`, biometric machine conflicts, or pending/failed background queue jobs will **block payroll finalization** for that affected employee until resolved.

> `[Screenshot Placeholder: Attendance Log & Manual Correction Dialog]`

---

## 8. Payroll Management

Open **Payroll** (`/payroll`) to generate, adjust, and finalize monthly payroll.

> **Policy & Implementation Note:** Under the approved hospital payroll policy, PF is based on earned Basic Salary, Professional Tax follows Maharashtra slabs, LIC is a fixed monthly deduction, electricity recovery is capped at net payable salary, salary advance recovery is configurable, and late-minute fine deductions are retired. Currently, StaffCore applies the manual per-employee values entered on **Salary Structure** and **Payroll Adjustments** and does **not** enforce the electricity cap automatically (`ADMIN` must verify that the manually entered electricity deduction does not exceed the employee's net payable salary; no automated statutory slab/cap engine or loan ledger is implemented).

### Step A — Configure Salary Structures (`/salary-structure`)
1. Open **Salary Structure** (`/salary-structure`).
2. Click **Add Salary Structure**, select the **Employee**, enter **Basic Salary**, **HRA**, **Allowance**, **Overtime Rate** *(see note below)*, **PF**, **PT**, **LIC**, **Deduction**, and **Effective From**, then click **Save**.
3. **Important Rules:**
   - **Overtime Rate Field Note:** `salary_structures.overtime_rate` does **not** control the implemented overtime calculation and should **not** be changed to adjust overtime pay. Payable overtime is always calculated using `Monthly Basic Salary / Days in Month / 8`.
   - **Mid-Month Salary Changes:** Mid-month salary changes are prorated according to the approved hospital policy.
   - You cannot create an overlapping salary structure for a month where payroll is already `FINALIZED`.
   - Click **History** on any row to view salary revision history.

### Step B — Generate & Review Payroll (`/payroll`)
1. Select **Month** and **Year** (and **Cutoff Date** if generating for the current month).
2. Click **Generate Payroll** (or **View Payroll** to load an already-generated month).
3. Review each employee row (`GENERATED` or `FINALIZED`).

### Step C — Overtime Calculation Rules
- An employee receives payable system overtime **only if BOTH** are true for the attendance date:
  1. Their assigned **Shift** has `overtime_allowed = true`, **AND**
  2. Their assigned **Employee Category** has `is_overtime_eligible = true`.
- Missing, `NULL`, or ambiguous shift/category data defaults to **not eligible** (zero payable overtime).
- Actual worked overtime hours remain recorded, while ineligible overtime is excluded from system overtime pay.
- **Formula:**
  - `Hourly Rate = Monthly Basic Salary / Days in Month / 8`
  - `System Overtime = Eligible Overtime Hours × Hourly Rate`
  *(Using the salary structure effective for the month in which the overtime was worked.)*

### Step D — Deductions & Payroll Adjustments
1. On a `GENERATED` payroll row, click **Edit** to open **Payroll Adjustment**.
2. Enter **Electricity Bill**, **Advance Amount**, **Bonus**, **Special Allowance**, and **Remarks**, then click **Save**.
   - **Electricity Cap Check:** Under approved policy, electricity recovery is capped at net payable salary; because StaffCore does not enforce this cap automatically, `ADMIN` must verify the entered electricity deduction does not exceed the employee's net payable salary.
3. Saving an adjustment automatically recalculates that employee's payroll.
4. *(Note: Adjustments cannot be edited once a payroll row is `FINALIZED`.)*

### Step E — Pre-Finalization Checklist, Exception Holds & Payroll Finalization
Before clicking **Finalize** on any employee row, verify:
- All attendance punches for the month have synced and settled (`Not Marked Yet` / `MISSING_CHECKOUT` / machine conflicts reviewed).
- Active **Salary Structure** and **Employee Category** / **Shift** assignments are configured for the month.
- All **Payroll Adjustments** (electricity, advances, bonuses, special allowances) and overtime amounts are verified.

1. Click **Finalize** on an individual `GENERATED` employee row and confirm the prompt.
2. **Exception Holds:** If that employee has unresolved `MISSING_CHECKOUT` records, unresolved biometric machine conflicts, or pending/failed background attendance queue jobs for the month, **Payroll Finalization Blocked** appears listing the exact exceptions for that employee. Other employees without exceptions can still be finalized.
3. **Warning — Irreversible Action:** Once an employee's payroll is `FINALIZED`, StaffCore locks that record against regeneration, adjustments, shift timeline overlaps, and salary structure overlaps. **Finalized payroll is permanently locked under hospital policy and cannot be reopened.**

> `[Screenshot Placeholder: Payroll Table & Finalization Blocked Dialog]`

---

## 9. Salary Slips (`ADMIN`-Only, Finalized-Only)

Open **Salary Slips** (`/salary-slips`) — **ADMIN-only**:
1. **Finalized-Only Access:**
   - The **Salary Slips** list displays **only** `FINALIZED` payroll records (`GENERATED` / draft payroll records are excluded).
   - Individual salary-slip PDF downloads are permitted **only** after that employee's payroll status is `FINALIZED`. Attempting to download a non-finalized slip is blocked by the system.
   - Monthly payroll **PDF** and **Excel** exports (both **Generate Report** on **Salary Slips** and **Download → Excel / PDF** on **Payroll**) include **only** `FINALIZED` payroll records. In a mixed month, finalized employees are exported while unfinalized (`GENERATED`) employees are excluded. If no employees are finalized for the selected month/year, the export returns an error (`No finalized payroll records found for the selected month and year.`).
2. Filter by employee name/ID, **Month**, or **Year** (or click **Clear Filters**).
3. Click any row or **Quick View** to inspect attendance, earnings, and deductions in the modal.
4. Click **Download PDF** to download the employee's finalized PDF salary slip.
5. Click **Generate Report** in the header to download the finalized monthly payroll PDF report.

> **Note:** Employees do not have accounts or access to download their own slips, and there is no `SUPER_ADMIN` role; `ADMIN` prints or distributes finalized slips as needed.

---

## 10. Organization Settings

Open **Organization Settings** (`/organization-settings`):
1. Update **Organization & Contact Details** and **Tax & Statutory Details**.
2. Click **Upload Logo** or **Upload Signature** to upload branding images for salary slips.
3. Click **Save Changes** (confirm in **Confirm Organization Changes** if sensitive/branding fields were changed).

> **Operational Precaution (Render Free Tier):** Uploaded logos, signatures, and joining letters are stored on the backend server disk. Without a Persistent Disk attached on Render, server restarts or redeployments will clear uploaded files and they will need to be re-uploaded.

---

## 11. Reports and Exports

| Screen | Available Exports | Format & Scope |
|---|---|---|
| **Monthly Attendance** (`/attendance/monthly`) | **Export → Excel (.xlsx)**, **Export → PDF (.pdf)** | Excel & PDF |
| **Payroll** (`/payroll`) | **Download → Excel**, **Download → PDF** | Excel & PDF (`FINALIZED` records only) |
| **Salary Slips** (`/salary-slips`) | **Quick View → Download PDF**, **Generate Report** | PDF (`FINALIZED` records only) |
| **Audit Logs** (`/audit-logs`) | On-screen filtered table only (Module, Action, Performed By, Date Range) | View only (no export) |

---

## 12. Common Errors and Troubleshooting

| Symptom / Message | Cause | What ADMIN Should Do |
|---|---|---|
| **Sync Machine** shows HTTP `503` (`ODBC support is unavailable...`) | Normal on Render cloud API | Coordinate with IT to run the Windows attendance agent on the hospital PC, not the cloud button |
| **Salary slip download blocked** (`400`) or missing from **Salary Slips** | Payroll is still `GENERATED` (draft) | Finalize that employee's payroll on **Payroll** (`/payroll`) first |
| **Monthly Payroll PDF/Excel export fails** (`404`) | No `FINALIZED` payroll records exist for the selected month/year | Finalize at least one employee's payroll for that month/year before exporting |
| **Payroll Finalization Blocked** (`409`) | Employee has `MISSING_CHECKOUT`, machine conflict, or active/failed queue job | Open **Attendance Log**, resolve missing checkout or conflict, wait for queue, then retry **Finalize** |
| **Cannot assign category / shift (`409`)** | Overlapping/duplicate `Effective From` date, historical immutability, or `FINALIZED` payroll overlap | Use a prospective date (`>= today` IST) not overlapping a finalized month |
| **Too many failed login attempts (`429`)** | Login rate limit triggered | Wait before trying again and sign in with valid `ADMIN` credentials |
| **Uploaded logo/signature missing after deploy** | Render ephemeral disk reset | Re-upload logo/signature in **Organization Settings** (or request Persistent Disk setup) |

---

## 13. Daily, Monthly, and Year-End Operating Checklist

### Daily
1. Verify with IT that the hospital Windows attendance agent ran cleanly and review its logs if needed; review **Dashboard** counts (**Not Marked Yet** does not automatically mean agent failure, as employees may not have punched in yet or the scheduled sync may not have run yet).
2. Review **Attention Needed** / **Missing Checkouts** on **Dashboard** and resolve in **Attendance Log**.
3. Resolve any biometric machine conflicts on manually overridden rows.

### Monthly
1. Verify all new employees, categories, shift assignments, and **Salary Structures** are up to date before month-end.
2. Open **Payroll**, select the month/year, and click **Generate Payroll**.
3. Enter **Payroll Adjustments** (electricity, advances, bonuses, special allowances) and verify overtime calculations.
4. Resolve any remaining attendance exceptions, **Finalize** eligible employees, and download **Salary Slips** & **Payroll** Excel/PDF exports.

### Year-End / Audit
1. Export monthly **Payroll** (Excel/PDF) and **Monthly Attendance** (Excel/PDF) registers for accounting archives.
2. Review **Audit Logs** (`/audit-logs`) and **User Management** (`/user-management`) to confirm active `ADMIN` accounts and deactivate former operators.
3. Coordinate with your technical administrator to verify Supabase database backups before any major changes.

---

## 14. Important Security and Operational Precautions

1. **Individual ADMIN Accounts & Credential Confidentiality:** Each authorized operator/accountant should have their own `ADMIN` account in **User Management** (`/user-management`). Never share passwords, write credentials in shared chat/documents, or leave an unlocked `ADMIN` browser session unattended. Deactivate former operators immediately.
2. **Finalized Payroll Is Permanently Locked:** Double-check attendance, adjustments, and overtime before clicking **Finalize**; finalized payroll is permanently locked under hospital policy and cannot be reopened.
3. **Never Infer Absence:** Only mark `ABSENT` when confirmed; unrecorded employees remain `Not Marked Yet`.
4. **ADMIN vs. Technical Backup Responsibilities:**
   - **ADMIN Responsibility:** Export and archive monthly **Payroll** (Excel/PDF), **Monthly Attendance** (Excel/PDF), and **Salary Slips** (PDF), and review **Audit Logs**.
   - **Technical Administrator Responsibility:** Database-level backups (`pg_dump`), isolated restore verification, Render/Vercel hosting configuration, and Supabase maintenance (no in-app database backup button exists).
