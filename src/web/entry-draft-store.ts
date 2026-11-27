import { check, id, object } from "../shared/validation.js";

export interface EntryDraft {
  fields: Record<string, string>;
  requestId: string;
  attempted: boolean;
  attachment: boolean;
}
export const emptyEntryDraft = () => null;
export function entryDraftScope(edition: "service" | "browser" | "desktop", slotId: string) {
  return `${edition}:${id(slotId)}`;
}
export function parseEntryDraft(raw: unknown): EntryDraft | null {
  if (raw === null) return null;
  const v = object(raw),
    fields = object(v.fields);
  const allowed = new Set([
    "bookId",
    "date",
    "payee",
    "payer",
    "total",
    "gross",
    "fees",
    "category",
    "fundingAccountId",
    "destinationAccountId",
    "businessPercent",
    "memo",
    "channel",
    "recipient",
    "reference",
  ]);
  check(Object.keys(fields).length <= allowed.size, "Invalid saved entry fields.");
  for (const [key, value] of Object.entries(fields))
    check(
      allowed.has(key) && typeof value === "string" && value.length <= 500,
      "Invalid saved entry field.",
    );
  check(
    typeof v.attempted === "boolean" && typeof v.attachment === "boolean",
    "Invalid saved entry status.",
  );
  return {
    fields: { ...fields } as Record<string, string>,
    requestId: id(v.requestId),
    attempted: v.attempted,
    attachment: v.attachment,
  };
}
