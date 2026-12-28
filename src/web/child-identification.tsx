import { childIdChoice, childIdChoices, type ClaimRow } from "../shared/dependent-credits.js";
import { Field } from "./ui.js";

export function ChildIdentification({
  row,
  checks,
  change,
}: {
  row: ClaimRow;
  checks: string[];
  change: (checks: string[]) => void;
}) {
  return (
    <Field label={"Credit ID check · " + row.person.name}>
      <select
        value={childIdChoice(checks, row.position)}
        onChange={(e) => {
          const next = checks.filter(
            (c) => c !== "ctc-" + row.position && c !== "odc-" + row.position,
          );
          if (e.target.value) next.push(e.target.value + "-" + row.position);
          change(next);
        }}
      >
        {Object.entries(childIdChoices).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </Field>
  );
}
