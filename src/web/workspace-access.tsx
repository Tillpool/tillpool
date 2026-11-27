import { useEffect, useRef, useState } from "react";
import type { Setup } from "../shared/domain.js";
import { Field, Icon, PageTitle, today } from "./ui.js";
import finMark from "../../assets/icon.svg";

export function Login({ busy, submit }: { busy: boolean; submit: (key: string) => Promise<void> }) {
  const [key, setKey] = useState("");
  return (
    <>
      <div className="page-heading auth-welcome">
        <img className="brand-mark" src={finMark} width="64" height="64" alt="" />
        <div>
          <h1>Unlock workspace</h1>
          <p className="page-subtitle">Enter the service access key to open your records.</p>
        </div>
      </div>
      <form
        className="panel narrow"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(key);
        }}
      >
        <Field
          label="Service access key"
          hint="Find service-key.txt in the server's private data directory."
        >
          <input
            type="password"
            autoComplete="current-password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            required
          />
        </Field>
        <button className="primary" disabled={busy}>
          Unlock workspace <Icon kind="arrow" />
        </button>
      </form>
    </>
  );
}
export function UnlockDialog({
  busy,
  error,
  submit,
  cancel,
}: {
  busy: boolean;
  error: string;
  submit: (key: string) => Promise<void>;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="panel modal auth-dialog"
      aria-label="Unlock service"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
    >
      <p>Your session ended. Your draft is still open in this tab.</p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <Login busy={busy} submit={submit} />
      <button className="text-button" disabled={busy} onClick={cancel}>
        Back to draft
      </button>
    </dialog>
  );
}
export function SetupForm({
  busy,
  submit,
}: {
  busy: boolean;
  submit: (s: Setup) => Promise<void>;
}) {
  const [name, setName] = useState("Our household"),
    [people, setPeople] = useState([""]),
    [businesses, setBusinesses] = useState<
      { name: string; owner: string; balance: string; cardBalance: string }[]
    >([]);
  const [date, setDate] = useState(`${today().slice(0, 4)}-01-01`),
    [bank, setBank] = useState("0.00"),
    [card, setCard] = useState("0.00");
  return (
    <>
      <div className="page-heading">
        <PageTitle page="configuration">Create workspace</PageTitle>
        <p>Start with your household. Add as many business books as you need.</p>
        {import.meta.env.MODE === "pages" && (
          <p>
            Financial records stay in this browser profile. Use a dedicated site address for real
            records. Other apps on the same origin can access its storage. Keep an encrypted backup.
          </p>
        )}
      </div>
      <form
        className="panel setup"
        onSubmit={(e) => {
          e.preventDefault();
          void submit({
            name,
            mainBalance: bank,
            mainCardBalance: card,
            openingDate: date,
            people: people.map((p) => p.trim()).filter(Boolean),
            businesses,
            utcOffsetMinutes: new Date().getTimezoneOffset(),
          });
        }}
      >
        <fieldset disabled={busy}>
          <Field label="Household name">
            <input
              required
              value={name}
              maxLength={140}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <h2 className="setup-subheading section-title">
            <Icon kind="accounts" size={19} />
            Opening balances
          </h2>
          <p className="quiet">
            Use balances at the start of the date below. Enter card debt as a positive amount; leave
            unused accounts at zero.
          </p>
          <div className="two-col">
            <div>
              <Field
                label="Opening balance date"
                hint="Use balances at the start of this date, not today’s balance for an earlier date."
              >
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </Field>
              <div className="opening-date-choices" role="group" aria-label="Choose opening date">
                <button
                  type="button"
                  className="text-button"
                  aria-pressed={date === today()}
                  onClick={() => setDate(today())}
                >
                  Start today
                </button>
                <button
                  type="button"
                  className="text-button"
                  aria-pressed={date === `${today().slice(0, 4)}-01-01`}
                  onClick={() => setDate(`${today().slice(0, 4)}-01-01`)}
                >
                  Start of year
                </button>
              </div>
            </div>
            <Field label="Household checking balance (USD)">
              <input
                inputMode="decimal"
                required
                value={bank}
                onChange={(e) => setBank(e.target.value)}
              />
            </Field>
            <Field label="Household credit card owed (USD)">
              <input
                inputMode="decimal"
                required
                value={card}
                onChange={(e) => setCard(e.target.value)}
              />
            </Field>
          </div>
          <h2 className="section-title">
            <Icon kind="people" size={19} />
            Household members
          </h2>
          <p className="quiet">
            Optional now. Members can receive pay and have jobs or benefits without owning a
            business.
          </p>
          {people.map((p, index) => (
            <div className="setup-list-row" key={index}>
              <Field label={`Person ${index + 1}`}>
                <input
                  value={p}
                  maxLength={140}
                  onChange={(e) =>
                    setPeople(people.map((v, i) => (i === index ? e.target.value : v)))
                  }
                />
              </Field>
              <button
                type="button"
                className="text-button"
                onClick={() => setPeople(people.filter((_, i) => i !== index))}
              >
                Remove
              </button>
            </div>
          ))}
          <button type="button" className="secondary" onClick={() => setPeople([...people, ""])}>
            Add household member
          </button>
          <h2 className="setup-subheading section-title">
            <Icon kind="briefcase" size={19} />
            Business books
          </h2>
          <p className="quiet">
            Skip this for a household-only workspace. More businesses can be added later in
            Workspace.
          </p>
          {businesses.map((b, index) => (
            <section className="setup-business" key={index}>
              <div className="heading-row">
                <h3>Business {index + 1}</h3>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setBusinesses(businesses.filter((_, i) => i !== index))}
                >
                  Remove business
                </button>
              </div>
              <div className="two-col">
                {(
                  [
                    ["name", "Business name"],
                    ["owner", "Owner"],
                    ["balance", "Checking opening balance (USD)"],
                    ["cardBalance", "Credit card opening debt (USD)"],
                  ] as const
                ).map(([key, label]) => (
                  <Field label={label} key={key}>
                    <input
                      required
                      value={b[key]}
                      inputMode={key === "balance" || key === "cardBalance" ? "decimal" : undefined}
                      maxLength={140}
                      onChange={(e) =>
                        setBusinesses(
                          businesses.map((v, i) =>
                            i === index ? { ...v, [key]: e.target.value } : v,
                          ),
                        )
                      }
                    />
                  </Field>
                ))}
              </div>
            </section>
          ))}
          <button
            type="button"
            className="secondary"
            onClick={() =>
              setBusinesses([
                ...businesses,
                {
                  name: "",
                  owner: people.find(Boolean) ?? "",
                  balance: "0.00",
                  cardBalance: "0.00",
                },
              ])
            }
          >
            Add business
          </button>
          <div className="form-footer">
            <button className="primary" disabled={busy}>
              Create workspace
              <Icon kind="arrow" />
            </button>
          </div>
        </fieldset>
      </form>
      <p className="quiet intro-note">To use existing records, open Backup & restore.</p>
    </>
  );
}
