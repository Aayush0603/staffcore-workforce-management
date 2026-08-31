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
            path="/dashboard"
            element={
              <ProtectedRoute>
                <Dashboard />
              </ProtectedRoute>
            }
          />

          <Route
            path="/employees"
            element={
              <ProtectedRoute>
                <Employees />
              </ProtectedRoute>
            }
          />

          <Route
            path="/shift-management"
            element={
              <ProtectedRoute>
                <ShiftManagement />
              </ProtectedRoute>
            }
          />

          <Route
            path="/attendance"
            element={
              <ProtectedRoute>
                <Attendance />
              </ProtectedRoute>
            }
          />

          <Route
            path="/attendance/monthly"
            element={
              <ProtectedRoute>
                <MonthlyAttendance />
              </ProtectedRoute>
            }
          />

          <Route
            path="/salary-structure"
            element={<SalaryStructure />}
          />

          <Route
            path="/payroll"
            element={
              <ProtectedRoute>
                <Payroll />
              </ProtectedRoute>
            }
          />

          <Route
            path="/salary-slips"
            element={
              <ProtectedRoute>
                <SalarySlips />
              </ProtectedRoute>
            }
          />

          <Route
            path="/organization-settings"
            element={
              <ProtectedRoute>
                <OrganizationSettings />
              </ProtectedRoute>
            }
          />

          <Route
            path="/employees/add"
            element={<AddEmployee />}
          />

          <Route
            path="/employees/edit/:id"
            element={<AddEmployee />}
          />

          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <Profile />
              </ProtectedRoute>
            }
          />

        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;