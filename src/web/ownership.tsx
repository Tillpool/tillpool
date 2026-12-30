import { useMemo, useState } from "react";
import { accountBalance, money } from "../shared/domain.js";
import { parseMoney } from "../shared/money.js";
import { ownershipAt, portfolioData, type PortfolioValues } from "../shared/portfolio.js";
import { workspaceData } from "../shared/workspace.js";
import { useToday } from "./use-today.js";
import { today } from "./ui.js";
import {
  PortfolioForm as Form,
  PortfolioInput as Input,
  PortfolioScalar as Scalar,
  usePortfolioSubmit,
} from "./portfolio-forms.js";
import {
  Details,
  Filter,
  Frame,
  History,
  Section,
  accountOptions,
  bookOptions,
  movementLabels,
  uid,
  type PortfolioPageProps,
} from "./portfolio-ui.js";

export function OwnershipPage(props: PortfolioPageProps) {
  const { state, busy, correct } = props,
    data = useMemo(() => portfolioData(state), [state]),
    workspace = useMemo(() => workspaceData(state), [state]),
    w = usePortfolioSubmit(props);
  const [book, setBook] = useState(state.books.find((b) => b.kind === "business")?.id ?? "");
  const [ownerEdit, setOwnerEdit] = useState<PortfolioValues["owner"] | null>(null);
  const [ownerKey, setOwnerKey] = useState(uid());
  const [movementKey, setMovementKey] = useState(uid()),
    [snapshotKey, setSnapshotKey] = useState(uid());
  const asOf = useToday();
  const snapshot = useMemo(() => ownershipAt(state, book, asOf, data), [state, book, asOf, data]);
  return (
    <Frame page="ownership" title="Ownership" writer={w}>
      <p className="quiet">
        Household access only. Outside co-owners are name records and receive no login or access.
        Ownership and tax labels are supplied by you.
      </p>
      <Filter state={state} value={book} set={setBook} business />
      <Section title="Owners">
        <Details title="Add owner">
          <Form
            key={ownerKey}
            kind="owner"
            initial={{ id: ownerKey, name: "", personId: "", archived: false }}
            writer={w}
            busy={busy}
            done={() => setOwnerKey(uid())}
          >
            {(v, set) => (
              <>
                <Scalar value={v} set={set} field="name" label="Owner name" />
                <Scalar
                  value={v}
                  set={set}
                  field="personId"
                  label="Household person (optional)"
                  optional
                  options={workspace.people.map((p) => [p.id, p.name])}
                />
              </>
            )}
          </Form>
        </Details>
        <ul className="planning-list">
          {data.owners.map((o) => (
            <li key={o.id}>
              <span>
                {o.name}
                <small>
                  {o.personId
                    ? workspace.people.find((p) => p.id === o.personId)?.name
                    : "Outside co-owner · name only"}
                  {o.archived ? " · Archived" : ""}
                </small>
              </span>
              <button
                className="text-button"
                disabled={busy || w.saving}
                onClick={() => setOwnerEdit(o)}
              >
                Edit
              </button>
              <button
                className="text-button"
                disabled={busy || w.saving}
                onClick={() => void w.save("owner", { ...o, archived: !o.archived })}
              >
                {o.archived ? "Restore" : "Archive"}
              </button>
            </li>
          ))}
        </ul>
        {ownerEdit && (
          <Form
            key={ownerEdit.id}
            kind="owner"
            initial={ownerEdit}
            writer={w}
            busy={busy}
            done={() => setOwnerEdit(null)}
            cancel={() => setOwnerEdit(null)}
          >
            {(v, set) => (
              <>
                <Scalar value={v} set={set} field="name" label="Owner name" />
                <Scalar
                  value={v}
                  set={set}
                  field="personId"
                  label="Household person"
                  optional
                  options={workspace.people.map((p) => [p.id, p.name])}
                />
              </>
            )}
          </Form>
        )}
        {!data.owners.length && (
          <p>Add household members or outside co-owner names before recording shares.</p>
        )}
      </Section>
      <Section title="Dated ownership">
        <p>
          {snapshot
            ? `Effective ${snapshot.effectiveDate}`
            : "No ownership snapshot for the selected book today."}
        </p>
        <Details title="Add ownership snapshot">
          <Form
            key={snapshotKey}
            kind="ownership"
            initial={{
              id: snapshotKey,
              bookId: book,
              effectiveDate: today(),
              shares: [],
              taxClassification: "",
              notes: "",
            }}
            writer={w}
            busy={busy}
            done={() => setSnapshotKey(uid())}
          >
            {(v, set) => (
              <>
                <Scalar
                  value={v}
                  set={set}
                  field="bookId"
                  label="Business"
                  options={bookOptions(state, true)}
                />
                <Scalar
                  value={v}
                  set={set}
                  field="effectiveDate"
                  label="Effective date"
                  type="date"
                />
                {data.owners
                  .filter((o) => !o.archived || v.shares.some((s) => s.ownerId === o.id))
                  .map((o) => (
                    <div key={o.id}>
                      <Input
                        label={`${o.name}${o.archived ? " (archived)" : ""} · percent (total 100%)`}
                        value={v.shares.find((s) => s.ownerId === o.id)?.percent ?? ""}
                        optional
                        change={(percent) =>
                          set({
                            ...v,
                            shares: [
                              ...v.shares.filter((s) => s.ownerId !== o.id),
                              ...(percent ? [{ ownerId: o.id, percent }] : []),
                            ],
                          })
                        }
                      />
                      {o.archived && (
                        <button
                          className="secondary small"
                          type="button"
                          onClick={() =>
                            set({ ...v, shares: v.shares.filter((s) => s.ownerId !== o.id) })
                          }
                        >
                          Remove {o.name} from this snapshot
                        </button>
                      )}
                    </div>
                  ))}
                <Scalar
                  value={v}
                  set={set}
                  field="taxClassification"
                  label="Your tax classification label (optional)"
                  optional
                />
                <Scalar value={v} set={set} field="notes" label="Notes" optional />
              </>
            )}
          </Form>
        </Details>
        {data.ownership
          .filter((o) => !book || o.bookId === book)
          .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))
          .map((o) => (
            <p key={o.id}>
              {state.books.find((b) => b.id === o.bookId)?.name} · {o.effectiveDate} ·{" "}
              {o.shares
                .map((s) => `${data.owners.find((x) => x.id === s.ownerId)?.name}: ${s.percent}%`)
                .join(", ")}
              <small>
                {o.taxClassification} {o.notes}
              </small>
            </p>
          ))}
      </Section>
      <Section title="Owner movements">
        <p className="quiet">
          Contributions, distributions and loans affect capital or owner debt, not sales.
          Outside-account expenses create an amount owed to the owner.
        </p>
        <Details title="Record owner movement">
          <Form
            key={movementKey}
            kind="owner-movement"
            initial={{
              id: movementKey,
              bookId: book,
              ownerId: "",
              date: today(),
              kind: "contribution",
              amount: "",
              accountId: "",
              householdAccountId: "",
              memo: "",
            }}
            writer={w}
            busy={busy}
            done={() => setMovementKey(uid())}
          >
            {(v, set) => (
              <>
                <Scalar
                  value={v}
                  set={(next) => set({ ...next, accountId: "" })}
                  field="bookId"
                  label="Business"
                  options={bookOptions(state, true)}
                />
                <Scalar
                  value={v}
                  set={(next) =>
                    set({
                      ...next,
                      householdAccountId: data.owners.find((o) => o.id === next.ownerId)?.personId
                        ? next.householdAccountId
                        : "",
                    })
                  }
                  field="ownerId"
                  label="Owner"
                  options={data.owners.filter((o) => !o.archived).map((o) => [o.id, o.name])}
                />
                <Input
                  label="What happened?"
                  value={v.kind}
                  options={[
                    "contribution",
                    "distribution",
                    "loan-in",
                    "loan-out",
                    "reimbursement",
                    "expense-paid",
                  ].map((k) => [k, movementLabels[k as keyof typeof movementLabels]])}
                  change={(kind) =>
                    set({
                      ...v,
                      kind: kind as typeof v.kind,
                      accountId: "",
                      householdAccountId: "",
                    })
                  }
                />
                <Scalar value={v} set={set} field="date" label="Date" type="date" />
                <Scalar value={v} set={set} field="amount" label="Amount (USD)" type="money" />
                {v.kind !== "expense-paid" && (
                  <>
                    <Scalar
                      value={v}
                      set={set}
                      field="accountId"
                      label="Business bank"
                      options={accountOptions(state, v.bookId)}
                    />
                    {data.owners.find((o) => o.id === v.ownerId)?.personId && (
                      <Scalar
                        value={v}
                        set={set}
                        field="householdAccountId"
                        label="Paired household bank (optional)"
                        optional
                        options={accountOptions(state, "household")}
                      />
                    )}
                  </>
                )}
                <Scalar value={v} set={set} field="memo" label="Memo" optional />
                {v.kind === "expense-paid" && (
                  <p className="quiet">
                    Use this when an owner paid outside the accounts you track here. For a payment
                    from a tracked household account, use Shared expenses.
                  </p>
                )}
              </>
            )}
          </Form>
        </Details>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <caption>Owner balances · actual ledger through today</caption>
            <thead>
              <tr>
                <th>Book / owner</th>
                <th>Capital</th>
                <th>Loan owed</th>
                <th>Reimbursement owed</th>
              </tr>
            </thead>
            <tbody>
              {state.books
                .filter((b) => b.kind === "business" && (!book || b.id === book))
                .flatMap((b) =>
                  data.owners.map((o) => (
                    <tr key={`${b.id}:${o.id}`}>
                      <th>
                        {b.name} / {o.name}
                      </th>
                      {["equity", "loan", "due"].map((k) => {
                        const id = `${b.id}.o.${o.id}.${k}`;
                        return (
                          <td key={k}>
                            {money(
                              state.accounts.some((a) => a.id === id)
                                ? accountBalance(state, id, { through: asOf })
                                : 0n,
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  )),
                )}
            </tbody>
          </table>
        </div>
        {data.movements
          .filter((m) => !book || m.bookId === book)
          .map((m) => (
            <p key={m.id}>
              {m.date} · {state.books.find((b) => b.id === m.bookId)?.name} ·{" "}
              {data.owners.find((o) => o.id === m.ownerId)?.name} · {movementLabels[m.kind]} ·{" "}
              {money(parseMoney(m.amount))}{" "}
              <History state={state} id={m.id} correct={correct} busy={busy || w.saving} />
            </p>
          ))}
      </Section>
    </Frame>
  );
}
