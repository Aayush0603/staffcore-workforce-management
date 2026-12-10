import type { ReactNode } from "react";
import { Paper, Box, Typography } from "@mui/material";

interface StatCardProps {
  label: string;
  value: string | number;
  icon?: ReactNode;
  accentColor?: string;
  helperText?: string;
}

export const StatCard = ({
  label,
  value,
  icon,
  accentColor = "#087F75",
  helperText,
}: StatCardProps) => {
  return (
    <Paper
      sx={{
        p: 2.5,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 2,
        boxShadow: 1,
      }}
    >
      <Box>
        <Typography variant="body2" sx={{ fontWeight: 500, color: "text.secondary" }}>
          {label}
        </Typography>
        <Typography variant="h5" sx={{ fontWeight: 700, color: "text.primary", mt: 0.5 }}>
          {value}
        </Typography>
        {helperText && (
          <Typography variant="caption" sx={{ color: "text.secondary", mt: 0.25, display: "block" }}>
            {helperText}
          </Typography>
        )}
      </Box>
      {icon && (
        <Box
          sx={{
            width: 44,
            height: 44,
            borderRadius: 2,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: `${accentColor}14`,
            color: accentColor,
            flexShrink: 0,
          }}
        >
          {icon}
        </Box>
      )}
    </Paper>
  );
};
