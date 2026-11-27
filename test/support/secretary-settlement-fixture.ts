import { applyCommand, createState, type State, type Command } from "../../src/shared/domain.js";
function post(s: State, id: string, type: Command["type"], payload: unknown) {
  return applyCommand(s, { id, expectedRevision: s.revision, type, payload } as Command);
}
export function secretarySettlementFixture({
  receiptId = "receipt",
  invoiceId = "invoice",
}: { receiptId?: string; invoiceId?: string } = {}) {
  let s = createState(
    {
      name: "Synthetic obligations",
      mainBalance: "1000",
      mainCardBalance: "0",
      openingDate: "2026-01-01",
      people: ["Alex"],
      businesses: [
        { name: "Studio", owner: "Alex", balance: "1000", cardBalance: "0" },
        { name: "Workshop", owner: "Alex", balance: "1000", cardBalance: "0" },
      ],
    },
    "synthetic-obligations",
    "2026-11-03T00:00:00.000Z",
  );
  for (const [id, total, percent] of [
    ["purchase", "100.01", "60"],
    ["returned-purchase", "40.02", "100"],
  ])
    s = post(s, id!, "purchase", {
      bookId: "business-a",
      date: "2026-11-01",
      total,
      businessPercent: percent,
      payee: "Synthetic supplier",
      category: "Supplies",
      memo: "",
      fundingAccountId: "household.bank",
    });
  s = post(s, "fully-repaid", "repayment", {
    purchaseId: "returned-purchase",
    date: "2026-11-02",
    amount: "40.02",
    sourceAccountId: "business-a.bank",
    destinationAccountId: "household.bank",
  });
  s = post(s, "refund", "finance-change", {
    kind: "refund",
    value: {
      id: "refund",
      targetId: "returned-purchase",
      date: "2026-11-03",
      amount: "20.01",
      accountId: "household.bank",
      reason: "Returned items",
    },
  });
  s = post(s, "shared", "portfolio-change", {
    kind: "shared-expense",
    value: {
      id: "shared",
      date: "2026-11-01",
      payee: "Synthetic shared supplier",
      fundingAccountId: "business-a.bank",
      total: "100.01",
      memo: "",
      allocations: [
        { bookId: "household", amount: "20.00", category: "Other personal expense" },
        { bookId: "business-a", amount: "30.00", category: "Supplies" },
        { bookId: "business-b", amount: "50.01", category: "Supplies" },
      ],
    },
  });
  s = post(s, receiptId, "income", {
    bookId: "business-a",
    date: "2026-11-02",
    gross: "150.03",
    fees: "0",
    channel: "Client invoice",
    payer: "Synthetic customer",
    category: "Services",
    reference: "Synthetic invoice",
    memo: "",
    destinationAccountId: "business-a.bank",
  });
  s = post(s, "invoice-v1", "portfolio-change", {
    kind: "invoice",
    value: {
      id: invoiceId,
      bookId: "business-a",
      payer: "Synthetic customer",
      reference: "SYN-01",
      issuedDate: "2026-11-01",
      dueDate: "2026-11-30",
      amount: "120.02",
      status: "open",
      notes: "Synthetic invoice",
    },
  });
  return s;
}
