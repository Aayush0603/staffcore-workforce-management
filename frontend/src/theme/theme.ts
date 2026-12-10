import { createTheme } from "@mui/material/styles";

const staffCoreTheme = createTheme({
  palette: {
    mode: "light",
    primary: {
      main: "#123B50",
      dark: "#0C2A3A",
      light: "#1E5673",
      contrastText: "#FFFFFF",
    },
    secondary: {
      main: "#087F75",
      dark: "#06635B",
      light: "#0D9488",
      contrastText: "#FFFFFF",
    },
    background: {
      default: "#F4F7F9",
      paper: "#FFFFFF",
    },
    text: {
      primary: "#263746",
      secondary: "#5A6B7B",
    },
    divider: "#E2E8F0",
    success: {
      main: "#15803D",
      light: "#DCFCE7",
    },
    warning: {
      main: "#B45309",
      light: "#FEF3C7",
    },
    error: {
      main: "#B91C1C",
      light: "#FEE2E2",
    },
    info: {
      main: "#0369A1",
      light: "#E0F2FE",
    },
  },
  typography: {
    fontFamily:
      '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
    h4: {
      fontWeight: 700,
      letterSpacing: "-0.02em",
      color: "#123B50",
    },
    h5: {
      fontWeight: 700,
      letterSpacing: "-0.015em",
      color: "#123B50",
    },
    h6: {
      fontWeight: 600,
      letterSpacing: "-0.01em",
      color: "#263746",
    },
    subtitle1: {
      fontWeight: 600,
      color: "#263746",
    },
    body2: {
      color: "#5A6B7B",
    },
    button: {
      textTransform: "none",
      fontWeight: 600,
    },
  },
  shape: {
    borderRadius: 8,
  },
  spacing: 8,
  shadows: [
    "none",
    "0 1px 2px rgba(18, 59, 80, 0.05)",
    "0 1px 3px rgba(18, 59, 80, 0.08), 0 1px 2px rgba(18, 59, 80, 0.04)",
    "0 4px 6px -1px rgba(18, 59, 80, 0.07), 0 2px 4px -2px rgba(18, 59, 80, 0.05)",
    "0 8px 15px -3px rgba(18, 59, 80, 0.08), 0 4px 6px -4px rgba(18, 59, 80, 0.04)",
    "0 10px 25px -5px rgba(18, 59, 80, 0.08), 0 8px 10px -6px rgba(18, 59, 80, 0.04)",
    ...Array(19).fill("0 10px 25px -5px rgba(18, 59, 80, 0.08)"),
  ] as ReturnType<typeof createTheme>["shadows"],
  components: {
    MuiButton: {
      defaultProps: {
        disableElevation: true,
      },
      styleOverrides: {
        root: {
          borderRadius: 8,
          fontWeight: 600,
          textTransform: "none",
          paddingLeft: 16,
          paddingRight: 16,
        },
        sizeSmall: {
          paddingLeft: 12,
          paddingRight: 12,
        },
      },
    },
    MuiPaper: {
      defaultProps: {
        elevation: 0,
      },
      styleOverrides: {
        root: {
          backgroundImage: "none",
          borderRadius: 10,
          border: "1px solid #E2E8F0",
        },
      },
    },
    MuiCard: {
      defaultProps: {
        elevation: 0,
      },
      styleOverrides: {
        root: {
          borderRadius: 10,
          border: "1px solid #E2E8F0",
          boxShadow: "0 1px 3px rgba(18, 59, 80, 0.05)",
        },
      },
    },
    MuiTableHead: {
      styleOverrides: {
        root: {
          backgroundColor: "#F8FAFC",
          "& .MuiTableCell-head": {
            fontWeight: 600,
            color: "#475569",
            fontSize: "0.8125rem",
            borderBottom: "1px solid #E2E8F0",
          },
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: {
          borderBottom: "1px solid #EEF2F6",
          color: "#263746",
          paddingTop: 12,
          paddingBottom: 12,
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          borderRadius: 6,
          fontWeight: 600,
        },
      },
    },
    MuiTextField: {
      defaultProps: {
        size: "small",
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          backgroundColor: "#FFFFFF",
          "& .MuiOutlinedInput-notchedOutline": {
            borderColor: "#CBD5E1",
          },
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: "#94A3B8",
          },
          "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
            borderColor: "#123B50",
          },
        },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          borderRadius: 12,
          border: "1px solid #E2E8F0",
          boxShadow: "0 12px 32px rgba(18, 59, 80, 0.14)",
        },
      },
    },
  },
});

export default staffCoreTheme;
