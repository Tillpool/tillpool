export const MAX_SECRETARY_PREPARATIONS = 12;
const string = { type: "string" };
const payloadSchema = (properties: Record<string, unknown>) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});
const recurring = {
  bookId: string,
  personId: string,
  name: string,
  payee: string,
  amount: string,
  frequency: string,
  nextDate: string,
  category: string,
  accountId: string,
  kind: { type: "string", enum: ["subscription", "insurance", "utilities", "income", "other"] },
  notes: string,
};
export const SECRETARY_PREPARATIONS_SCHEMA = {
  type: "array",
  maxItems: MAX_SECRETARY_PREPARATIONS,
  items: {
    anyOf: [
      payloadSchema({
        kind: { type: "string", enum: ["paycheck"] },
        title: string,
        payload: payloadSchema({
          bookId: string,
          date: string,
          amount: string,
          employmentId: string,
          gross: string,
          withholding: string,
          deductions: string,
          transactionId: string,
          notes: string,
          contributions: {
            type: "array",
            maxItems: 100,
            items: payloadSchema({ benefitId: string, employee: string, employer: string }),
          },
        }),
      }),
      ...["receipt-link", "correction"].map((kind) =>
        payloadSchema({
          kind: { type: "string", enum: [kind] },
          title: string,
          expectedVersion: string,
          expectedSourceVersion: string,
          payload: payloadSchema({
            bookId: string,
            date: string,
            amount: string,
            itemId: string,
            targetId: string,
            ...(kind === "correction"
              ? { payee: string, category: string, memo: string, reason: string }
              : {}),
          }),
        }),
      ),
      payloadSchema({
        kind: { type: "string", enum: ["statement-match"] },
        title: string,
        expectedVersion: string,
        payload: payloadSchema({
          bookId: string,
          date: string,
          amount: string,
          accountId: string,
          batchId: string,
          rowIndex: { type: "integer" },
          entryId: string,
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["statement-skip"] },
        title: string,
        expectedVersion: string,
        payload: payloadSchema({
          bookId: string,
          date: string,
          amount: string,
          accountId: string,
          batchId: string,
          rowIndex: { type: "integer" },
          reason: string,
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["statement-close"] },
        title: string,
        expectedVersion: string,
        payload: payloadSchema({
          bookId: string,
          date: string,
          amount: string,
          accountId: string,
          entryIds: { type: "array", maxItems: 200, items: string },
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["budget"] },
        title: string,
        targetId: string,
        expectedVersion: string,
        payload: payloadSchema({
          bookId: string,
          category: string,
          amount: string,
          startMonth: string,
          rollover: { type: "string", enum: ["none", "positive", "signed"] },
          archived: { type: "boolean" },
          notes: string,
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["transfer"] },
        title: string,
        payload: payloadSchema({
          bookId: string,
          type: {
            type: "string",
            enum: ["bank-transfer", "card-payment", "owner-funding", "owner-withdrawal"],
          },
          date: string,
          amount: string,
          memo: string,
          fromAccountId: string,
          toAccountId: string,
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["recurring"] },
        title: string,
        payload: payloadSchema(recurring),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["recurring-edit"] },
        title: string,
        targetId: string,
        expectedVersion: string,
        payload: payloadSchema({
          ...recurring,
          status: { type: "string", enum: ["active", "paused", "cancelled"] },
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["reimbursement"] },
        title: string,
        expectedVersion: string,
        payload: payloadSchema({
          bookId: string,
          type: { type: "string", enum: ["purchase", "shared", "refund-share"] },
          targetId: string,
          originalId: string,
          date: string,
          amount: string,
          fromAccountId: string,
          toAccountId: string,
          memo: string,
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["invoice-payment"] },
        title: string,
        expectedVersion: string,
        expectedReceiptVersion: string,
        payload: payloadSchema({
          bookId: string,
          invoiceId: string,
          transactionId: string,
          amount: string,
        }),
      }),
      payloadSchema({
        kind: { type: "string", enum: ["refund"] },
        title: string,
        expectedVersion: string,
        payload: payloadSchema({
          bookId: string,
          targetId: string,
          date: string,
          amount: string,
          accountId: string,
          reason: string,
        }),
      }),
    ],
  },
};
