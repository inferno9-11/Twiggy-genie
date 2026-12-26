export function buildUpstreamCommerceUrl(
  commerceApiUrl: string,
  pathSegments: string[],
  searchParams?: URLSearchParams
): URL {
  const normalizedBase = commerceApiUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/api$/i, "");

  const cleanSegments =
    pathSegments[0]?.toLowerCase() === "api" ? pathSegments.slice(1) : pathSegments;

  const targetUrl = new URL(`${normalizedBase}/api/${cleanSegments.join("/")}`);
  if (searchParams) {
    searchParams.forEach((value, key) => {
      targetUrl.searchParams.set(key, value);
    });
  }
  return targetUrl;
}
