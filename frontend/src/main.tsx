import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";

import App from "./App";
import staffCoreTheme from "./theme/theme";

import {
  AuthProvider,
} from "./context/AuthContext";

createRoot(
  document.getElementById("root")!
).render(
  <ThemeProvider theme={staffCoreTheme}>
    <CssBaseline />
    <AuthProvider>
      <App />
    </AuthProvider>
  </ThemeProvider>
);