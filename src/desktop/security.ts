export const DESKTOP_ORIGIN = "tillpool://app";
export const DESKTOP_URL = `${DESKTOP_ORIGIN}/`;
export function isDesktopUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "tillpool:" &&
      url.hostname === "app" &&
      !url.port &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export function externalUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Fixed backend origin; URL paths beginning with // can never select another host. */
export function desktopProxyTarget(value: string, backend: string): URL {
  if (!isDesktopUrl(value)) throw new Error("Blocked desktop origin.");
  const incoming = new URL(value),
    target = new URL(backend);
  if (
    target.protocol !== "http:" ||
    target.hostname !== "127.0.0.1" ||
    !target.port ||
    target.username ||
    target.password
  )
    throw new Error("Invalid private desktop backend.");
  target.pathname = incoming.pathname;
  target.search = incoming.search;
  return target;
}
