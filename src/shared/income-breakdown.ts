import type { DocumentProposal } from "./document-review.js";
import { parseMoney } from "./money.js";
import { check, text } from "./validation.js";

/** Amount is gross; fee-aware business drafts additionally retain the stated fee and deposit. */
export function validateIncomeBreakdown(
  proposal: Pick<DocumentProposal, "kind" | "bookId" | "amount" | "fees" | "net" | "revision">,
  partial = false,
) {
  if (proposal.fees === undefined && proposal.net === undefined) return;
  check(
    proposal.kind === "income" && proposal.bookId !== "household" && !proposal.revision,
    "A fee breakdown belongs only to new business income.",
  );
  text(proposal.fees, "Processing fees", 30, partial);
  text(proposal.net, "Net deposit", 30, partial);
  if (proposal.fees) parseMoney(proposal.fees);
  if (proposal.net) check(parseMoney(proposal.net) > 0n, "The net deposit must be positive.");
  if (partial) return;
  const gross = parseMoney(proposal.amount),
    fees = parseMoney(proposal.fees!),
    net = parseMoney(proposal.net!);
  check(
    gross > fees && gross - fees === net,
    "Gross receipts minus processing fees must equal the net deposit exactly.",
  );
}
