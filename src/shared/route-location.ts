// Vite sets this only for the public static edition. Server-side exports use query links.
declare const __TILLPOOL_PAGES__: boolean;
export const fragmentRoutes = typeof __TILLPOOL_PAGES__ !== "undefined" && __TILLPOOL_PAGES__;

export function routeLocation(search: string): string {
  return fragmentRoutes && search.startsWith("?") ? "#" + search : search;
}
