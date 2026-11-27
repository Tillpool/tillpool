import type { BookId, DateRange } from "../shared/domain.js";

export type BusinessId = BookId;
export type Preferences = {
  version: 1;
  defaultBusiness: BusinessId;
  defaultBook: BookId | "all";
  defaultPeriod: "all" | "this-year";
  tableSpacing: "standard" | "roomy";
};
export const DEFAULT_PREFERENCES: Readonly<Preferences> = {
  version: 1,
  defaultBusiness: "business-a",
  defaultBook: "all",
  defaultPeriod: "all",
  tableSpacing: "standard",
};
export type PreferenceStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type PreferenceResult = { preferences: Preferences; warning: string };
export const preferenceKey = (local: boolean) =>
  `tillpool-preferences-v1-${local ? "browser" : "service"}`;

export function parsePreferences(text: string | null): Preferences {
  const defaults = { ...DEFAULT_PREFERENCES };
  if (text === null) return defaults;
  const value: unknown = JSON.parse(text);
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Invalid preferences.");
  const prefs = value as Record<string, unknown>;
  if (prefs.version !== 1) throw new Error("Unsupported preferences version.");
  return {
    version: 1,
    defaultBusiness:
      typeof prefs.defaultBusiness === "string" &&
      /^business-[a-zA-Z0-9-]{1,45}$/.test(prefs.defaultBusiness)
        ? prefs.defaultBusiness
        : defaults.defaultBusiness,
    defaultBook:
      typeof prefs.defaultBook === "string" &&
      /^(all|household|business-[a-zA-Z0-9-]{1,45})$/.test(prefs.defaultBook)
        ? (prefs.defaultBook as Preferences["defaultBook"])
        : defaults.defaultBook,
    defaultPeriod: prefs.defaultPeriod === "this-year" ? "this-year" : defaults.defaultPeriod,
    tableSpacing: prefs.tableSpacing === "roomy" ? "roomy" : defaults.tableSpacing,
  };
}

export function loadPreferences(store: () => PreferenceStore, key: string): PreferenceResult {
  try {
    return { preferences: parsePreferences(store().getItem(key)), warning: "" };
  } catch {
    return {
      preferences: { ...DEFAULT_PREFERENCES },
      warning: "Saved preferences could not be read. Default preferences are in use.",
    };
  }
}
export function savePreferences(
  store: () => PreferenceStore,
  key: string,
  preferences: Preferences,
): string {
  try {
    store().setItem(key, JSON.stringify(parsePreferences(JSON.stringify(preferences))));
    return "";
  } catch {
    return "Preferences apply in this tab, but could not be saved for your next visit. Financial records are saved separately.";
  }
}
export function resetPreferences(store: () => PreferenceStore, key: string): string {
  try {
    store().removeItem(key);
    return "";
  } catch {
    return "Defaults apply in this tab, but saved preferences could not be reset for your next visit. Financial records are saved separately.";
  }
}
export function defaultRange(preferences: Preferences, date: string): DateRange {
  if (preferences.defaultPeriod === "all") return {};
  const year = date.slice(0, 4);
  return { from: `${year}-01-01`, through: `${year}-12-31` };
}

export const PERIOD_PRESETS = [
  "This month",
  "Last month",
  "Year to date",
  "This year",
  "Last year",
  "All dates",
] as const;
export function presetRange(preset: (typeof PERIOD_PRESETS)[number], date: string): DateRange {
  if (preset === "All dates") return {};
  if (preset === "Year to date") return { from: `${date.slice(0, 4)}-01-01`, through: date };
  const [year, month] = date.split("-").map(Number) as [number, number];
  if (preset === "This year" || preset === "Last year") {
    const y = year - (preset === "Last year" ? 1 : 0);
    return { from: `${y}-01-01`, through: `${y}-12-31` };
  }
  const start = new Date(Date.UTC(year, month - (preset === "Last month" ? 2 : 1), 1));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  return { from: start.toISOString().slice(0, 10), through: end.toISOString().slice(0, 10) };
}
