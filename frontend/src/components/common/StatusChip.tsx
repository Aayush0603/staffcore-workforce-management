import { Chip, type ChipProps } from "@mui/material";

export type StatusTone = "success" | "warning" | "error" | "info" | "neutral";

interface StatusChipProps {
  label: string;
  tone?: StatusTone;
  size?: ChipProps["size"];
}

const TONE_STYLES: Record<StatusTone, { bg: string; color: string; border: string }> = {
  success: { bg: "#ECFDF5", color: "#047857", border: "#A7F3D0" },
  warning: { bg: "#FFFBEB", color: "#B45309", border: "#FDE68A" },
  error: { bg: "#FEF2F2", color: "#B91C1C", border: "#FECACA" },
  info: { bg: "#EFF6FF", color: "#1D4ED8", border: "#BFDBFE" },
  neutral: { bg: "#F1F5F9", color: "#475569", border: "#CBD5E1" },
};

export const StatusChip = ({ label, tone = "neutral", size = "small" }: StatusChipProps) => {
  const palette = TONE_STYLES[tone];
  return (
    <Chip
      size={size}
      label={label}
      sx={{
        backgroundColor: palette.bg,
        color: palette.color,
        border: `1px solid ${palette.border}`,
        fontWeight: 600,
      }}
    />
  );
};
