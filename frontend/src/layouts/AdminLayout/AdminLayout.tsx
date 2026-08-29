import { Box } from "@mui/material";

import Navbar from "../../components/Navbar/Navbar";
import Sidebar from "../../components/Sidebar/Sidebar";

const AdminLayout = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  return (
    <Box
      sx={{
        display: "flex",
        width: "100%",
        minHeight: "100vh",
        background:
          "linear-gradient(135deg, #f0fdf4 0%, #e0f2fe 50%, #f1f5f9 100%)",
      }}
    >
      {/* Top Navbar */}
      <Navbar />

      {/* Left Sidebar */}
      <Sidebar />

      {/* Main Content */}
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          minWidth: 0,
          minHeight: "100vh",
          backgroundColor: "#F8FAFC",
          boxSizing: "border-box",

          // Space for the fixed navbar
          pt: "80px",

          pb: 3,

          px: {
            xs: 2,
            sm: 3,
            md: 4,
          },

          // Allow long pages to scroll
          overflowY: "auto",
          overflowX: "hidden",

          scrollBehavior: "smooth",
        }}
      >
        <Box
          sx={{
            width: "100%",
            maxWidth: "100%",
            minHeight: "calc(100vh - 104px)",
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