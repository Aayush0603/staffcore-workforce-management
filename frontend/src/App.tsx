import {
  BrowserRouter,
  Routes,
  Route,
} from "react-router-dom";
import { lazy, Suspense } from "react";

import ProtectedRoute from "./components/ProtectedRoute/ProtectedRoute";

const Login = lazy(() => import("./pages/Login/Login"));
const Dashboard = lazy(() => import("./pages/Dashboard/Dashboard"));
const Employees = lazy(() => import("./pages/Employees/Employees"));
const Attendance = lazy(() => import("./pages/Attendance/Attendance"));
const Payroll = lazy(() => import("./pages/Payroll/Payroll"));
const AddEmployee = lazy(() => import("./pages/Employees/AddEmployee"));
const SalarySlips = lazy(() => import("./pages/SalarySlips/SalarySlips"));
const ShiftManagement = lazy(
  () => import("./pages/ShiftManagement/ShiftManagement")
);
const MonthlyAttendance = lazy(
  () => import("./pages/Attendance/MonthlyAttendance")
);
const SalaryStructure = lazy(
  () => import("./pages/SalaryStructure/SalaryStructure")
);
const OrganizationSettings = lazy(
  () => import("./pages/OrganizationSettings/OrganizationSettings")
);
const Profile = lazy(() => import("./pages/Profile/Profile"));

const UserManagement = lazy(
  () => import("./pages/UserManagement/UserManagement")
);

const AuditLogs = lazy(
  () => import("./pages/AuditLogs/AuditLogs")
);

const EmployeeCategories = lazy(
  () => import("./pages/EmployeeCategories/EmployeeCategories")
);

function App() {
  return (
    <BrowserRouter>
      <Suspense
        fallback={
          <div
            style={{
              minHeight: "100vh",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "18px",
            }}
          >
            Loading...
          </div>
        }
      >
        <Routes>

          <Route
            path="/"
            element={<Login />}
          />
          <Route
            path="/login"
            element={<Login />}
          />

          <Route
            path="/dashboard"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <Dashboard />
              </ProtectedRoute>
            }
          />

          <Route
            path="/employees"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <Employees />
              </ProtectedRoute>
            }
          />

          <Route
            path="/shift-management"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <ShiftManagement />
              </ProtectedRoute>
            }
          />

          <Route
            path="/attendance"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <Attendance />
              </ProtectedRoute>
            }
          />

          <Route
            path="/attendance/monthly"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <MonthlyAttendance />
              </ProtectedRoute>
            }
          />

          <Route
  path="/salary-structure"
  element={
    <ProtectedRoute allowedRoles={["ADMIN"]}>
      <SalaryStructure />
    </ProtectedRoute>
  }
/>

          <Route
            path="/payroll"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <Payroll />
              </ProtectedRoute>
            }
          />

          <Route
            path="/salary-slips"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <SalarySlips />
              </ProtectedRoute>
            }
          />

          <Route
            path="/organization-settings"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <OrganizationSettings />
              </ProtectedRoute>
            }
          />

          <Route
  path="/employees/add"
  element={
    <ProtectedRoute allowedRoles={["ADMIN"]}>
      <AddEmployee />
    </ProtectedRoute>
  }
/>

          <Route
  path="/employees/edit/:id"
  element={
    <ProtectedRoute allowedRoles={["ADMIN"]}>
      <AddEmployee />
    </ProtectedRoute>
  }
/>

          <Route
            path="/profile"
            element={
              <ProtectedRoute allowedRoles={["ADMIN"]}>
                <Profile />
              </ProtectedRoute>
            }
          />

          <Route
  path="/user-management"
  element={
    <ProtectedRoute allowedRoles={["ADMIN"]}>
      <UserManagement />
    </ProtectedRoute>
  }
/>

<Route
  path="/audit-logs"
  element={
    <ProtectedRoute allowedRoles={["ADMIN"]}>
      <AuditLogs />
    </ProtectedRoute>
  }
/>

<Route
  path="/employee-categories"
  element={
    <ProtectedRoute allowedRoles={["ADMIN"]}>
      <EmployeeCategories />
    </ProtectedRoute>
  }
/>

        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;