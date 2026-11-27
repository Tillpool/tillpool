import { check, id, object, validDate } from "./validation.js";

export interface SecretaryRecordSelection {
  inbox: string[];
  transactions: string[];
  media: string[];
}
export interface SecretaryRecordScope {
  from: string;
  to: string;
  selection?: SecretaryRecordSelection;
}
export function validateSecretaryRecordScope(value: unknown): SecretaryRecordScope {
  const v = object(value);
  const from = v.from === "" || v.from === undefined ? "" : validDate(v.from);
  const to = v.to === "" || v.to === undefined ? "" : validDate(v.to);
  check(!from || !to || from <= to, "The scope start date must be on or before its end date.");
  let selection: SecretaryRecordSelection | undefined;
  if (v.selection !== undefined) {
    const selected = object(v.selection);
    selection = { inbox: [], transactions: [], media: [] };
    for (const key of ["inbox", "transactions", "media"] as const) {
      const list = selected[key];
      check(Array.isArray(list) && list.length <= 200, "Select at most 200 records of each kind.");
      selection[key] = list.map(id);
      check(
        new Set(selection[key]).size === selection[key].length,
        "Select each record only once.",
      );
    }
  }
  return { from, to, ...(selection ? { selection } : {}) };
}
export function secretaryRecordInScope(
  scope: SecretaryRecordScope | undefined,
  kind: keyof SecretaryRecordSelection,
  recordId: string,
  date: string,
) {
  return (
    !scope ||
    ((!scope.from || date >= scope.from) &&
      (!scope.to || date <= scope.to) &&
      (!scope.selection || scope.selection[kind].includes(recordId)))
  );
}
