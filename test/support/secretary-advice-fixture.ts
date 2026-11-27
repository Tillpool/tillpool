import { applyCommand, createState, type Command } from "../../src/shared/domain.js";

export function secretaryAdviceFixture() {
  let state = createState(
    {
      name: "Synthetic advice household",
      mainBalance: "1000",
      mainCardBalance: "100",
      openingDate: "2026-01-01",
      people: ["Alex"],
      businesses: [{ name: "Synthetic studio", owner: "Alex", balance: "1000", cardBalance: "0" }],
    },
    "advice-fixture",
    "2026-01-01T00:00:00.000Z",
  );
  const apply = (command: { id: string; type: Command["type"]; payload: unknown }) => {
    state = applyCommand(state, { ...command, expectedRevision: state.revision } as Command);
  };
  apply({
    id: "income",
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-10-01",
      payer: "Synthetic client",
      gross: "100.01",
      fees: "2.01",
      destinationAccountId: "business-a.bank",
      category: "Services",
      channel: "Client invoice",
      memo: "",
      reference: "synthetic-invoice",
    },
  });
  apply({
    id: "purchase",
    type: "purchase",
    payload: {
      bookId: "business-a",
      date: "2026-10-02",
      payee: "Synthetic hosting",
      total: "80.01",
      businessPercent: "75",
      category: "Software subscriptions",
      fundingAccountId: "household.bank",
      memo: "Split household and business cost",
    },
  });
  apply({
    id: "repayment",
    type: "repayment",
    payload: {
      purchaseId: "purchase",
      date: "2026-10-03",
      amount: "20",
      destinationAccountId: "household.bank",
    },
  });
  apply({
    id: "personal",
    type: "personal-expense",
    payload: {
      date: "2026-10-04",
      amount: "30",
      payee: "Synthetic grocer",
      memo: "",
      category: "Other personal expense",
      fundingAccountId: "household.card",
    },
  });
  apply({
    id: "card-payment",
    type: "transfer",
    payload: {
      bookId: "household",
      date: "2026-10-05",
      amount: "30",
      type: "card-payment",
      memo: "",
    },
  });
  apply({
    id: "refund",
    type: "finance-change",
    payload: {
      kind: "refund",
      value: {
        id: "refund",
        targetId: "personal",
        date: "2026-10-06",
        amount: "10",
        accountId: "household.card",
        reason: "Synthetic returned goods",
      },
    },
  });
  apply({
    id: "pay",
    type: "household-income",
    payload: {
      date: "2026-10-07",
      amount: "200",
      payer: "Synthetic employer",
      category: "Take-home pay",
      recipient: "person-1",
      reference: "",
      memo: "",
      destinationAccountId: "household.bank",
    },
  });
  apply({
    id: "funding",
    type: "transfer",
    payload: {
      bookId: "business-a",
      date: "2026-10-08",
      amount: "100",
      type: "owner-funding",
      memo: "",
    },
  });
  apply({
    id: "voided",
    type: "personal-expense",
    payload: {
      date: "2026-10-09",
      amount: "7.77",
      payee: "Synthetic mistake",
      memo: "",
      category: "Other personal expense",
      fundingAccountId: "household.bank",
    },
  });
  apply({
    id: "void-mistake",
    type: "void",
    payload: {
      targetId: "voided",
      reason: "Synthetic correction",
      recordedAt: "2026-10-10T00:00:00.000Z",
    },
  });
  apply({
    id: "earlier",
    type: "income",
    payload: {
      bookId: "business-a",
      date: "2026-09-01",
      payer: "Synthetic previous client",
      gross: "9.99",
      fees: "0",
      destinationAccountId: "business-a.bank",
      category: "Services",
      channel: "Client invoice",
      memo: "",
      reference: "",
    },
  });
  apply({
    id: "later",
    type: "personal-expense",
    payload: {
      date: "2026-11-01",
      amount: "9.99",
      payee: "Synthetic later purchase",
      memo: "",
      category: "Other personal expense",
      fundingAccountId: "household.bank",
    },
  });
  return state;
}
