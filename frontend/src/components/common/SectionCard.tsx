import type { ReactNode } from "react";
import { Paper, Box, Typography, type SxProps, type Theme } from "@mui/material";

interface SectionCardProps {
  title?: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  sx?: SxProps<Theme>;
  noPadding?: boolean;
}

export const SectionCard = ({
  title,
  subtitle,
  actions,
  children,
  sx,
  noPadding = false,
}: SectionCardProps) => {
  return (
    <Paper
      sx={{
        p: noPadding ? 0 : 2.5,
        overflow: noPadding ? "hidden" : undefined,
        boxShadow: 1,
        ...sx,
      }}
    >
      {(title || actions) && (
        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 2,
            mb: noPadding ? 0 : 2,
            px: noPadding ? 2.5 : 0,
            pt: noPadding ? 2 : 0,
            pb: noPadding ? 1.5 : 0,
          }}
        >
          <Box>
            {title && (
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                {title}
              </Typography>
            )}
            {subtitle && (
              <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.25 }}>
                {subtitle}
              </Typography>
            )}
          </Box>
          {actions && <Box sx={{ display: "flex", gap: 1 }}>{actions}</Box>}
        </Box>
      )}
      {children}
    </Paper>
  );
};
