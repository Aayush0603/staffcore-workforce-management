import api from "./api";

export const uploadJoiningLetter =
  async (
    file: File
  ) => {

    const formData =
      new FormData();

    formData.append(
      "file",
      file
    );

    const response =
      await api.post(
        "/upload/joining-letter",
        formData,
        {
          headers: {
            "Content-Type":
              "multipart/form-data",
          },
        }
      );

    return response.data;
  };

function extractProtectedFilename(fileUrl: string, prefix: string): string {
  const cleaned = fileUrl.trim();
  const withoutPrefix = cleaned.startsWith(prefix)
    ? cleaned.slice(prefix.length)
    : cleaned;
  return withoutPrefix.replace(/^\/+/, "");
}

export const fetchJoiningLetterBlob = async (fileUrl: string): Promise<Blob> => {
  const filename = extractProtectedFilename(
    fileUrl,
    "/uploads/joining-letters/"
  );
  const response = await api.get<Blob>(
    `/upload/joining-letter/${encodeURIComponent(filename)}`,
    { responseType: "blob" }
  );
  return response.data;
};

export const fetchOrganizationSignatureBlob = async (
  fileUrl: string
): Promise<Blob> => {
  const filename = extractProtectedFilename(
    fileUrl,
    "/uploads/organization/signature/"
  );
  const response = await api.get<Blob>(
    `/upload/organization/signature/${encodeURIComponent(filename)}`,
    { responseType: "blob" }
  );
  return response.data;
};