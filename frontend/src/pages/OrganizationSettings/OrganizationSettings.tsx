import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Snackbar,
  TextField,
  Typography,
} from "@mui/material";
import FileUploadOutlinedIcon from "@mui/icons-material/FileUploadOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";

import AdminLayout from "../../layouts/AdminLayout/AdminLayout";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionCard } from "../../components/common/SectionCard";
import api from "../../services/api";
import {
  getOrganization,
  updateOrganization,
} from "../../services/organizationService";
import { fetchOrganizationSignatureBlob } from "../../services/uploadService";

interface OrganizationFormData {
  organization_name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  website: string;
  gst_number: string;
  pan_number: string;
  authorized_signatory: string;
  authorized_designation: string;
  logo_url: string;
  signature_url: string;
}

type FieldErrors = Partial<Record<"organization_name" | "email", string>>;

const EMPTY_FORM_DATA: OrganizationFormData = {
  organization_name: "",
  address: "",
  city: "",
  state: "",
  pincode: "",
  phone: "",
  email: "",
  website: "",
  gst_number: "",
  pan_number: "",
  authorized_signatory: "",
  authorized_designation: "",
  logo_url: "",
  signature_url: "",
};

const SENSITIVE_FIELDS: Array<keyof OrganizationFormData> = [
  "organization_name",
  "gst_number",
  "pan_number",
  "authorized_signatory",
  "logo_url",
  "signature_url",
];

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";

const mapResponseToFormData = (
  data: Partial<OrganizationFormData> | null | undefined
): OrganizationFormData => ({
  organization_name: data?.organization_name || "",
  address: data?.address || "",
  city: data?.city || "",
  state: data?.state || "",
  pincode: data?.pincode || "",
  phone: data?.phone || "",
  email: data?.email || "",
  website: data?.website || "",
  gst_number: data?.gst_number || "",
  pan_number: data?.pan_number || "",
  authorized_signatory: data?.authorized_signatory || "",
  authorized_designation: data?.authorized_designation || "",
  logo_url: data?.logo_url || "",
  signature_url: data?.signature_url || "",
});

const getErrorMessage = (error: unknown, fallback: string): string => {
  const err = error as {
    response?: {
      data?: {
        message?: string;
      };
    };
  };
  return err?.response?.data?.message || fallback;
};

const OrganizationSettings = () => {
  const [formData, setFormData] =
    useState<OrganizationFormData>(EMPTY_FORM_DATA);
  const [savedSnapshot, setSavedSnapshot] =
    useState<OrganizationFormData | null>(null);

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const [uploadingType, setUploadingType] = useState<
    "logo" | "signature" | null
  >(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [logoError, setLogoError] = useState("");
  const [signatureError, setSignatureError] = useState("");
  const [signaturePreviewUrl, setSignaturePreviewUrl] = useState<string>("");

  const [snackbarMessage, setSnackbarMessage] = useState("");

  const fetchOrganizationData = useCallback(async () => {
    try {
      setLoading(true);
      setFetchError("");

      const response = await getOrganization();
      const mapped = mapResponseToFormData(response?.data);
      setFormData(mapped);
      setSavedSnapshot(mapped);
      setFieldErrors({});
      setSaveError("");
    } catch (error) {
      console.error("Failed to fetch organization settings:", error);
      setFetchError(
        getErrorMessage(
          error,
          "Failed to load organization settings. Please try again."
        )
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!formData.signature_url) {
      return;
    }

    let cancelled = false;
    let objectUrl = "";

    const loadSignature = async () => {
      try {
        const blob = await fetchOrganizationSignatureBlob(formData.signature_url);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSignaturePreviewUrl(objectUrl);
      } catch (error) {
        console.error("Failed to load signature preview:", error);
        if (!cancelled) {
          setSignaturePreviewUrl("");
        }
      }
    };

    void loadSignature();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [formData.signature_url]);

  useEffect(() => {
    let cancelled = false;

    const loadInitialData = async () => {
      try {
        const response = await getOrganization();
        if (!cancelled) {
          const mapped = mapResponseToFormData(response?.data);
          setFormData(mapped);
          setSavedSnapshot(mapped);
          setFetchError("");
        }
      } catch (error) {
        console.error("Failed to fetch organization settings:", error);
        if (!cancelled) {
          setFetchError(
            getErrorMessage(
              error,
              "Failed to load organization settings. Please try again."
            )
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadInitialData();

    return () => {
      cancelled = true;
    };
  }, []);

  const hasUnsavedChanges = useMemo(() => {
    if (!savedSnapshot) return false;
    return (Object.keys(EMPTY_FORM_DATA) as Array<keyof OrganizationFormData>).some(
      (key) => formData[key] !== savedSnapshot[key]
    );
  }, [formData, savedSnapshot]);

  const hasSensitiveChanges = useMemo(() => {
    if (!savedSnapshot) return false;
    return SENSITIVE_FIELDS.some(
      (field) => formData[field] !== savedSnapshot[field]
    );
  }, [formData, savedSnapshot]);

  const initialLoadFailed = Boolean(fetchError) || savedSnapshot === null;

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));

    if (name === "organization_name" || name === "email") {
      setFieldErrors((prev) => ({
        ...prev,
        [name]: undefined,
      }));
    }
    if (saveError) {
      setSaveError("");
    }
  };

  const validateForm = (): boolean => {
    const errors: FieldErrors = {};

    if (!formData.organization_name.trim()) {
      errors.organization_name = "Organization name is required.";
    }

    const trimmedEmail = formData.email.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = "Please enter a valid email address.";
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const uploadFile = async (file: File, type: "logo" | "signature") => {
    const setAssetError = type === "logo" ? setLogoError : setSignatureError;
    setAssetError("");

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setAssetError("Unsupported file type. Please upload a JPEG, PNG, or WebP image.");
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      setAssetError("File size exceeds the 5 MB maximum limit.");
      return;
    }

    try {
      setUploadingType(type);
      setUploadProgress(0);

      const data = new FormData();
      data.append("file", file);

      const response = await api.post(`/upload/organization/${type}`, data, {
        onUploadProgress: (progressEvent) => {
          if (progressEvent.total) {
            const percent = Math.round(
              (progressEvent.loaded * 100) / progressEvent.total
            );
            setUploadProgress(percent);
          }
        },
      });

      const result = response.data;
      if (!result?.success || !result?.fileUrl) {
        setAssetError(
          result?.message || `Failed to upload ${type}. Please try again.`
        );
        return;
      }

      setFormData((prev) => ({
        ...prev,
        [type === "logo" ? "logo_url" : "signature_url"]: result.fileUrl,
      }));
      setSnackbarMessage(
        `${type === "logo" ? "Organization logo" : "Authorized signature"} uploaded. Click Save Changes to apply.`
      );
    } catch (error) {
      console.error(`Failed to upload ${type}:`, error);
      setAssetError(
        getErrorMessage(error, `Failed to upload ${type}. Please try again.`)
      );
    } finally {
      setUploadingType(null);
      setUploadProgress(0);
    }
  };

  const performSave = async () => {
    if (saving || initialLoadFailed) return;

    try {
      setSaving(true);
      setSaveError("");
      setConfirmOpen(false);

      const response = await updateOrganization(formData);
      const updatedSnapshot = response?.data
        ? mapResponseToFormData(response.data)
        : { ...formData };

      setFormData(updatedSnapshot);
      setSavedSnapshot(updatedSnapshot);
      setSnackbarMessage("Organization settings saved successfully.");
    } catch (error) {
      console.error("Failed to save organization settings:", error);
      setSaveError(
        getErrorMessage(
          error,
          "Failed to save organization settings. Please try again."
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (saving || initialLoadFailed || !hasUnsavedChanges) return;
    if (!validateForm()) return;

    if (hasSensitiveChanges) {
      setConfirmOpen(true);
      return;
    }

    void performSave();
  };

  const handleCancel = () => {
    if (!savedSnapshot || saving) return;
    setFormData(savedSnapshot);
    setFieldErrors({});
    setSaveError("");
    setLogoError("");
    setSignatureError("");
  };

  return (
    <AdminLayout>
      <PageHeader
        title="Organization Settings"
        subtitle="Manage hospital profile, contact information, statutory details, and branding for salary slips and payroll exports."
      />

      {loading ? (
        <SectionCard>
          <Box
            sx={{
              py: 6,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 1.5,
            }}
          >
            <CircularProgress size={28} />
            <Typography variant="body2" color="text.secondary">
              Loading organization settings...
            </Typography>
          </Box>
        </SectionCard>
      ) : fetchError ? (
        <Alert
          severity="error"
          sx={{ mb: 3 }}
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => void fetchOrganizationData()}
            >
              Retry
            </Button>
          }
        >
          {fetchError}
        </Alert>
      ) : (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 3, pb: 4 }}>
          {saveError && (
            <Alert severity="error" onClose={() => setSaveError("")}>
              {saveError}
            </Alert>
          )}

          {/* Organization and Contact Details */}
          <SectionCard
            title="Organization & Contact Details"
            subtitle="Hospital identity, communication details, and registered address."
          >
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: {
                  xs: "1fr",
                  sm: "repeat(2, 1fr)",
                },
                gap: 2.5,
              }}
            >
              <TextField
                fullWidth
                required
                label="Organization Name"
                name="organization_name"
                value={formData.organization_name}
                onChange={handleChange}
                error={Boolean(fieldErrors.organization_name)}
                helperText={fieldErrors.organization_name}
              />

              <TextField
                fullWidth
                label="Website"
                name="website"
                value={formData.website}
                onChange={handleChange}
                placeholder="https://example.org"
              />

              <TextField
                fullWidth
                label="Phone"
                name="phone"
                value={formData.phone}
                onChange={handleChange}
              />

              <TextField
                fullWidth
                label="Email"
                name="email"
                type="email"
                value={formData.email}
                onChange={handleChange}
                error={Boolean(fieldErrors.email)}
                helperText={fieldErrors.email}
              />

              <TextField
                fullWidth
                label="Address"
                name="address"
                value={formData.address}
                onChange={handleChange}
                sx={{ gridColumn: { xs: "1", sm: "1 / -1" } }}
              />

              <Box
                sx={{
                  gridColumn: { xs: "1", sm: "1 / -1" },
                  display: "grid",
                  gridTemplateColumns: {
                    xs: "1fr",
                    md: "repeat(3, 1fr)",
                  },
                  gap: 2.5,
                }}
              >
                <TextField
                  fullWidth
                  label="City"
                  name="city"
                  value={formData.city}
                  onChange={handleChange}
                />

                <TextField
                  fullWidth
                  label="State"
                  name="state"
                  value={formData.state}
                  onChange={handleChange}
                />

                <TextField
                  fullWidth
                  label="Pincode"
                  name="pincode"
                  value={formData.pincode}
                  onChange={handleChange}
                />
              </Box>
            </Box>
          </SectionCard>

          {/* Tax and Statutory Details */}
          <SectionCard
            title="Tax & Statutory Details"
            subtitle="Registration numbers and signatory details printed on official payroll documents."
          >
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: {
                  xs: "1fr",
                  sm: "repeat(2, 1fr)",
                },
                gap: 2.5,
              }}
            >
              <TextField
                fullWidth
                label="GST Number"
                name="gst_number"
                value={formData.gst_number}
                onChange={handleChange}
              />

              <TextField
                fullWidth
                label="PAN Number"
                name="pan_number"
                value={formData.pan_number}
                onChange={handleChange}
              />

              <TextField
                fullWidth
                label="Authorized Signatory"
                name="authorized_signatory"
                value={formData.authorized_signatory}
                onChange={handleChange}
              />

              <TextField
                fullWidth
                label="Authorized Designation"
                name="authorized_designation"
                value={formData.authorized_designation}
                onChange={handleChange}
              />
            </Box>
          </SectionCard>

          {/* Branding and Signatory Assets */}
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" },
              gap: 3,
            }}
          >
            {/* Organization Logo */}
            <SectionCard
              title="Organization Logo"
              subtitle="Displayed on salary slips and exported payroll reports."
            >
              {logoError && (
                <Alert
                  severity="error"
                  onClose={() => setLogoError("")}
                  sx={{ mb: 2 }}
                >
                  {logoError}
                </Alert>
              )}

              <Box
                sx={{
                  display: "flex",
                  alignItems: { xs: "flex-start", sm: "center" },
                  flexDirection: { xs: "column", sm: "row" },
                  gap: 3,
                }}
              >
                <Box
                  sx={{
                    width: 120,
                    height: 120,
                    borderRadius: 2,
                    border: "1px dashed #CBD5E1",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "#F4F7F9",
                    overflow: "hidden",
                    flexShrink: 0,
                  }}
                >
                  {formData.logo_url ? (
                    <img
                      src={`${API_URL}${formData.logo_url}`}
                      alt="Organization Logo"
                      style={{
                        maxWidth: "100%",
                        maxHeight: "100%",
                        objectFit: "contain",
                      }}
                    />
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      No Logo
                    </Typography>
                  )}
                </Box>

                <Box sx={{ flex: 1, width: "100%" }}>
                  <Button
                    variant="outlined"
                    component="label"
                    disabled={uploadingType !== null || saving}
                    startIcon={<FileUploadOutlinedIcon />}
                    sx={{
                      borderColor: "#123B50",
                      color: "#123B50",
                      "&:hover": {
                        borderColor: "#087F75",
                        backgroundColor: "rgba(8, 127, 117, 0.06)",
                      },
                    }}
                  >
                    {uploadingType === "logo" ? "Uploading..." : "Upload Logo"}
                    <input
                      hidden
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void uploadFile(file, "logo");
                      }}
                    />
                  </Button>

                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", mt: 1 }}
                  >
                    Accepted formats: JPEG, PNG, WebP (max 5 MB).
                  </Typography>

                  {uploadingType === "logo" && (
                    <Box sx={{ mt: 1.5 }}>
                      <LinearProgress
                        variant="determinate"
                        value={uploadProgress}
                      />
                    </Box>
                  )}
                </Box>
              </Box>
            </SectionCard>

            {/* Authorized Signature */}
            <SectionCard
              title="Authorized Signature"
              subtitle="Printed on finalized employee salary slips."
            >
              {signatureError && (
                <Alert
                  severity="error"
                  onClose={() => setSignatureError("")}
                  sx={{ mb: 2 }}
                >
                  {signatureError}
                </Alert>
              )}

              <Box
                sx={{
                  display: "flex",
                  alignItems: { xs: "flex-start", sm: "center" },
                  flexDirection: { xs: "column", sm: "row" },
                  gap: 3,
                }}
              >
                <Box
                  sx={{
                    width: 120,
                    height: 120,
                    borderRadius: 2,
                    border: "1px dashed #CBD5E1",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "#F4F7F9",
                    overflow: "hidden",
                    flexShrink: 0,
                  }}
                >
                  {formData.signature_url && signaturePreviewUrl ? (
                    <img
                      src={signaturePreviewUrl}
                      alt="Authorized Signature"
                      style={{
                        maxWidth: "100%",
                        maxHeight: "100%",
                        objectFit: "contain",
                      }}
                    />
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      No Signature
                    </Typography>
                  )}
                </Box>

                <Box sx={{ flex: 1, width: "100%" }}>
                  <Button
                    variant="outlined"
                    component="label"
                    disabled={uploadingType !== null || saving}
                    startIcon={<FileUploadOutlinedIcon />}
                    sx={{
                      borderColor: "#123B50",
                      color: "#123B50",
                      "&:hover": {
                        borderColor: "#087F75",
                        backgroundColor: "rgba(8, 127, 117, 0.06)",
                      },
                    }}
                  >
                    {uploadingType === "signature"
                      ? "Uploading..."
                      : "Upload Signature"}
                    <input
                      hidden
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) void uploadFile(file, "signature");
                      }}
                    />
                  </Button>

                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", mt: 1 }}
                  >
                    Accepted formats: JPEG, PNG, WebP (max 5 MB).
                  </Typography>

                  {uploadingType === "signature" && (
                    <Box sx={{ mt: 1.5 }}>
                      <LinearProgress
                        variant="determinate"
                        value={uploadProgress}
                      />
                    </Box>
                  )}
                </Box>
              </Box>
            </SectionCard>
          </Box>

          {/* Action Bar */}
          <Box
            sx={{
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: 1.5,
              pt: 2,
              borderTop: "1px solid #E2E8F0",
              flexWrap: "wrap",
            }}
          >
            <Button
              variant="outlined"
              onClick={handleCancel}
              disabled={!hasUnsavedChanges || saving || initialLoadFailed}
            >
              Cancel
            </Button>

            <Button
              variant="contained"
              onClick={handleSaveClick}
              disabled={
                !hasUnsavedChanges ||
                saving ||
                initialLoadFailed ||
                uploadingType !== null
              }
              startIcon={
                saving ? (
                  <CircularProgress size={16} color="inherit" />
                ) : (
                  <SaveOutlinedIcon />
                )
              }
              sx={{
                backgroundColor: "#123B50",
                "&:hover": {
                  backgroundColor: "#087F75",
                },
              }}
            >
              {saving ? "Saving..." : "Save Changes"}
            </Button>
          </Box>
        </Box>
      )}

      {/* Confirmation Dialog for Statutory/Branding Changes */}
      <Dialog
        open={confirmOpen}
        onClose={() => !saving && setConfirmOpen(false)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle sx={{ fontWeight: 700, color: "#123B50" }}>
          Confirm Organization Changes
        </DialogTitle>

        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary">
            You have modified organization identity, statutory, or branding
            fields. These changes will apply to future salary slips and payroll
            exports. Do you want to save these updates?
          </Typography>
        </DialogContent>

        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setConfirmOpen(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={() => void performSave()}
            disabled={saving}
            startIcon={
              saving ? <CircularProgress size={16} color="inherit" /> : undefined
            }
            sx={{
              backgroundColor: "#123B50",
              "&:hover": {
                backgroundColor: "#087F75",
              },
            }}
          >
            {saving ? "Saving..." : "Confirm & Save"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Success Snackbar */}
      <Snackbar
        open={Boolean(snackbarMessage)}
        autoHideDuration={4000}
        onClose={() => setSnackbarMessage("")}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <Alert
          onClose={() => setSnackbarMessage("")}
          severity="success"
          variant="filled"
          sx={{ width: "100%" }}
        >
          {snackbarMessage}
        </Alert>
      </Snackbar>
    </AdminLayout>
  );
};

export default OrganizationSettings;
