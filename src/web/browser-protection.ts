export type Protection = "checking" | "protected" | "best-effort" | "unsupported" | "unavailable";
export type ProtectionManager = Partial<Pick<StorageManager, "persisted" | "persist">>;
export async function inspectProtection(
  manager: ProtectionManager | undefined,
): Promise<Protection> {
  if (typeof manager?.persisted !== "function") return "unsupported";
  try {
    return (await manager.persisted()) ? "protected" : "best-effort";
  } catch {
    return "unavailable";
  }
}
export async function requestProtection(
  manager: ProtectionManager | undefined,
): Promise<Protection> {
  if (typeof manager?.persist !== "function") return "unsupported";
  try {
    return (await manager.persist()) ? "protected" : "best-effort";
  } catch {
    return "unavailable";
  }
}
export const protectionLabels: Record<Protection, string> = {
  checking: "Checking…",
  protected: "Enabled",
  "best-effort": "Not enabled",
  unsupported: "Not supported by this browser",
  unavailable: "Could not check or request protection",
};
export const protectionMessages: Record<Protection, string> = {
  checking: "Checking deletion protection…",
  protected: "Automatic deletion protection is enabled. You can still manually clear site data.",
  "best-effort":
    "The browser did not grant deletion protection. Records still save locally and normally survive browser restarts.",
  unsupported:
    "This browser does not support requesting deletion protection. Records still use local browser storage.",
  unavailable:
    "The browser could not check or request deletion protection. This does not change where records are saved.",
};
