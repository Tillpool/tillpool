import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PREFERENCES,
  preferenceKey,
  parsePreferences,
  loadPreferences,
  savePreferences,
  resetPreferences,
  defaultRange,
  presetRange,
  type PreferenceStore,
} from "../src/web/preferences.js";
import { inspectProtection, requestProtection } from "../src/web/browser-protection.js";

test("year-to-date presets stop on the supplied day, including calendar boundaries", () => {
  for (const date of ["2026-01-01", "2024-02-29", "2026-10-25", "2026-12-31"])
    assert.deepEqual(presetRange("Year to date", date), {
      from: `${date.slice(0, 4)}-01-01`,
      through: date,
    });
});

test("date shortcuts include complete calendar months, leap days and previous years", () => {
  assert.deepEqual(presetRange("Last month", "2026-01-15"), {
    from: "2025-12-01",
    through: "2025-12-31",
  });
  assert.deepEqual(presetRange("Last month", "2024-03-01"), {
    from: "2024-02-01",
    through: "2024-02-29",
  });
  assert.deepEqual(presetRange("This month", "2026-02-28"), {
    from: "2026-02-01",
    through: "2026-02-28",
  });
  assert.deepEqual(presetRange("This month", "2026-12-20"), {
    from: "2026-12-01",
    through: "2026-12-31",
  });
  assert.deepEqual(presetRange("This year", "2026-10-20"), {
    from: "2026-01-01",
    through: "2026-12-31",
  });
  assert.deepEqual(presetRange("Last year", "2026-01-01"), {
    from: "2025-01-01",
    through: "2025-12-31",
  });
  assert.deepEqual(presetRange("All dates", "2026-10-20"), {});
});

function memory() {
  const records = new Map<string, string>();
  const store: PreferenceStore = {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => {
      records.set(key, value);
    },
    removeItem: (key) => {
      records.delete(key);
    },
  };
  return { records, store: () => store };
}

test("preferences survive reload, separate storage modes, and reset only their own key", () => {
  const { records, store } = memory();
  records.set("unrelated", "leave alone");
  const custom = {
    ...DEFAULT_PREFERENCES,
    defaultBusiness: "business-b",
    defaultBook: "household",
    defaultPeriod: "this-year",
    tableSpacing: "roomy",
  } as const;
  assert.equal(savePreferences(store, preferenceKey(true), custom), "");
  assert.deepEqual(loadPreferences(store, preferenceKey(true)), {
    preferences: custom,
    warning: "",
  });
  assert.deepEqual(loadPreferences(store, preferenceKey(false)).preferences, DEFAULT_PREFERENCES);
  assert.equal(savePreferences(store, preferenceKey(false), custom), "");
  assert.equal(resetPreferences(store, preferenceKey(true)), "");
  assert.deepEqual(loadPreferences(store, preferenceKey(true)).preferences, DEFAULT_PREFERENCES);
  assert.deepEqual(loadPreferences(store, preferenceKey(false)).preferences, custom);
  assert.equal(records.get("unrelated"), "leave alone");
});

test("malformed preferences and blocked storage fall back without blocking financial storage", () => {
  const { records, store } = memory();
  for (const text of ["{", "null", "[]", '"string"', '{"version":2}']) {
    records.set("prefs", text);
    const result = loadPreferences(store, "prefs");
    assert.deepEqual(result.preferences, DEFAULT_PREFERENCES);
    assert.ok(result.warning);
  }
  const blocked = () => {
    throw new Error("Storage is blocked.");
  };
  assert.deepEqual(loadPreferences(blocked, "prefs").preferences, DEFAULT_PREFERENCES);
  assert.match(savePreferences(blocked, "prefs", { ...DEFAULT_PREFERENCES }), /apply in this tab/);
  assert.match(resetPreferences(blocked, "prefs"), /could not be reset/);
  const failing: PreferenceStore = {
    ...store(),
    setItem: () => {
      throw new Error("Quota");
    },
    removeItem: () => {
      throw new Error("Denied");
    },
  };
  assert.match(
    savePreferences(() => failing, "prefs", { ...DEFAULT_PREFERENCES }),
    /Financial records are saved separately/,
  );
  assert.match(
    resetPreferences(() => failing, "prefs"),
    /Financial records are saved separately/,
  );
});

test("unknown values fall back, only allowed preferences are retained, and current year is dynamic", () => {
  assert.deepEqual(
    parsePreferences(
      JSON.stringify({
        version: 1,
        defaultBusiness: "household",
        defaultBook: ["all"],
        defaultPeriod: "2026",
        tableSpacing: "giant",
        secret: "omit",
      }),
    ),
    DEFAULT_PREFERENCES,
  );
  assert.deepEqual(
    parsePreferences(JSON.stringify({ version: 1, defaultBusiness: "business-b" })),
    { ...DEFAULT_PREFERENCES, defaultBusiness: "business-b" },
  );
  assert.deepEqual(defaultRange({ ...DEFAULT_PREFERENCES }, "2026-10-13"), {});
  assert.deepEqual(
    defaultRange({ ...DEFAULT_PREFERENCES, defaultPeriod: "this-year" }, "2027-01-01"),
    { from: "2027-01-01", through: "2027-12-31" },
  );
});

test("deletion protection distinguishes denial, granted, unsupported, and errors", async () => {
  assert.equal(await inspectProtection({ persisted: async () => false }), "best-effort");
  assert.equal(await requestProtection({ persist: async () => false }), "best-effort");
  assert.equal(await inspectProtection({ persisted: async () => true }), "protected");
  assert.equal(await requestProtection({ persist: async () => true }), "protected");
  assert.equal(await inspectProtection(undefined), "unsupported");
  assert.equal(await requestProtection({}), "unsupported");
  assert.equal(
    await inspectProtection({
      persisted: async () => {
        throw new Error("Denied");
      },
    }),
    "unavailable",
  );
  assert.equal(
    await requestProtection({
      persist: async () => {
        throw new Error("Denied");
      },
    }),
    "unavailable",
  );
  // Browser methods require their original receiver.
  const manager = {
    allowed: true,
    async persisted() {
      return this.allowed;
    },
    async persist() {
      return this.allowed;
    },
  };
  assert.equal(await inspectProtection(manager), "protected");
  assert.equal(await requestProtection(manager), "protected");
});
