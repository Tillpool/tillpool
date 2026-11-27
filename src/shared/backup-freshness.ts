/** A successful local copy is not evidence of an independent copy or a restore drill. */
export function backupFreshness(
  lastSuccessfulAt: string | null,
  intervalHours: number,
  now = Date.now(),
): string {
  if (!lastSuccessfulAt) return "No successful scheduled backup recorded.";
  const saved = Date.parse(lastSuccessfulAt);
  if (!Number.isFinite(saved) || saved > now)
    return "Backup time needs verification; check the system clock.";
  const hours = Math.floor((now - saved) / 3_600_000);
  return `${hours >= intervalHours ? "Backup overdue" : "Within the saved backup interval"}: last successful copy ${hours} hour(s) ago. This describes time only; newer edits may still need a backup.`;
}
