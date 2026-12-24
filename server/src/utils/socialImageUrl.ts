// A signed GCS share link can refer to an already public object. Only try
// anonymous access. Leave unrelated query parameters for normal URL validation.
export function anonymousImageUrl(raw: string, base?: string | URL): URL {
  const url = new URL(raw, base);
  if (url.protocol === "https:" && url.hostname === "storage.googleapis.com" &&
      url.searchParams.has("X-Goog-Signature") && url.searchParams.has("X-Goog-Credential")) {
    for (const name of ["Algorithm", "Credential", "Date", "Expires", "SignedHeaders", "Signature"]) {
      url.searchParams.delete("X-Goog-" + name);
    }
  }
  return url;
}
