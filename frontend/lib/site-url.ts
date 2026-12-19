export function getSiteBaseUrl(requestHeaders: Headers): string {
  const configuredBaseUrl = process.env.NEXT_PUBLIC_BASE_URL?.trim();

  if (configuredBaseUrl) {
    let url: URL;
    try {
      url = new URL(configuredBaseUrl);
    } catch {
      throw new Error("NEXT_PUBLIC_BASE_URL must be a valid absolute URL.");
    }

    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error("NEXT_PUBLIC_BASE_URL must be an HTTP(S) URL without credentials, query, or fragment.");
    }

    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  }

  const hostHeader =
    requestHeaders.get("host") || requestHeaders.get("x-forwarded-host");
  const host = hostHeader?.split(",")[0]?.trim();
  if (!host) {
    throw new Error("Cannot determine the site URL: set NEXT_PUBLIC_BASE_URL or provide a host header.");
  }

  const forwardedProtocol = requestHeaders
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const protocol =
    forwardedProtocol === "http" || forwardedProtocol === "https"
      ? forwardedProtocol
      : /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
        ? "http"
        : "https";

  let url: URL;
  try {
    url = new URL(`${protocol}://${host}`);
  } catch {
    throw new Error("Cannot determine the site URL from the request host.");
  }

  if (
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error("Cannot determine the site URL from the request host.");
  }

  return url.origin;
}
