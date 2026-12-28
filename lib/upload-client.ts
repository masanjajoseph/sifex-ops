export async function uploadFileToServer(
  file: File,
  folder: string,
  kind?: string,
): Promise<string> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("folder", folder);
  if (kind) formData.append("kind", kind);

  const res = await fetch("/api/upload", {
    method: "POST",
    body: formData,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success || typeof json?.data?.url !== "string") {
    throw new Error(
      json?.error ||
        (res.status === 401
          ? "Sign in again to upload files"
          : res.status === 413
            ? "File is too large for the server"
            : "Upload failed"),
    );
  }
  return json.data.url as string;
}
