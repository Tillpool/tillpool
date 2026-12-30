export const TRANSFER_TYPES = [
  "owner-funding",
  "owner-withdrawal",
  "card-payment",
  "bank-transfer",
] as const;
export type TransferType = (typeof TRANSFER_TYPES)[number];
export const TRANSFER_LABELS: Record<TransferType, string> = {
  "owner-funding": "Owner funding",
  "owner-withdrawal": "Owner withdrawal",
  "card-payment": "Credit card payment",
  "bank-transfer": "Between bank accounts",
};

export const FREQUENCIES = [
  "weekly",
  "biweekly",
  "semimonthly",
  "monthly",
  "quarterly",
  "yearly",
] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const TRANSACTION_TYPES = [
  "expense",
  "income",
  "transfer",
  "repayment",
  "owner",
  "settlement",
] as const;
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

export const TRANSACTION_SORTS = [
  "date-desc",
  "date-asc",
  "amount-desc",
  "amount-asc",
  "description",
  "saved-desc",
] as const;
export type TransactionSort = (typeof TRANSACTION_SORTS)[number];
