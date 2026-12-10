import { useState } from "react";
import { Box } from "@mui/material";

import Navbar from "../../components/Navbar/Navbar";
import Sidebar, { DRAWER_WIDTH } from "../../components/Sidebar/Sidebar";

const AdminLayout = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <Box
      sx={{
        display: "flex",
        width: "100%",
        minHeight: "100vh",
        backgroundColor: "#F4F7F9",
      }}
    >
      {/* Top Navbar */}
      <Navbar onMenuClick={() => setMobileOpen((prev) => !prev)} />

      {/* Left Sidebar */}
      <Sidebar
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
      />

      {/* Main Content */}
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          minWidth: 0,
          width: {
            xs: "100%",
            md: `calc(100% - ${DRAWER_WIDTH}px)`,
          },
          minHeight: "100vh",
          backgroundColor: "#F4F7F9",
          boxSizing: "border-box",

          // Space for the fixed navbar
          pt: "84px",
          pb: 3,
          px: {
            xs: 2,
            sm: 3,
            md: 4,
          },

          // Allow long pages to scroll without horizontal overflow
          overflowY: "auto",
          overflowX: "hidden",
          scrollBehavior: "smooth",
        }}
      >
        <Box
          sx={{
            width: "100%",
            maxWidth: "100%",
            minHeight: "calc(100vh - 108px)",
            boxSizing: "border-box",
          }}
        >
          {children}
        </Box>
      </Box>
    </Box>
  );
};

export default AdminLayout;
