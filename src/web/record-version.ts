/** Find the audited version of one record without invalidating unrelated drafts. */
export function recordVersion(
  history: readonly { id: string; type: string; value: { id: string } }[],
  kind: string,
  recordId: string,
): string | null {
  for (let index = history.length - 1; index >= 0; index--) {
    const change = history[index]!;
    if (change.type === kind && change.value.id === recordId) return change.id;
  }
  return null;
}
