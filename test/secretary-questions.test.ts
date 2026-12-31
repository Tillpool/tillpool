import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validateSecretaryQuestions,
  parseSecretaryAnswers,
  secretaryQuestionReply,
  type SecretaryQuestion,
} from "../src/shared/secretary-questions.js";
import {
  validateSecretaryMessageDraft,
  readSecretaryMessage,
} from "../src/shared/secretary-messages.js";

const questions: SecretaryQuestion[] = [
  { id: "date", label: "Payment date", type: "date", hint: "Use the actual date.", options: [] },
  { id: "amount", label: "Payment amount", type: "amount", hint: "Exact USD amount.", options: [] },
  {
    id: "account",
    label: "Payment account",
    type: "choice",
    hint: "Choose the confirmed account.",
    options: ["Household bank", "Household card"],
  },
];
const message = {
  title: "Payment details needed",
  body: "Confirm the date, amount and account.",
  needsReply: true,
  links: [],
};

test("structured questions keep bounded, distinct facts and preserve exact partial answers", () => {
  assert.deepEqual(validateSecretaryQuestions(questions), questions);
  const answers = parseSecretaryAnswers({ date: "2026-11-03", amount: " 25.01 ", account: "" });
  assert.equal(
    secretaryQuestionReply(questions, answers, "Keep the original memo."),
    "My answers to your questions:\nPayment date: 2026-11-03\nPayment amount:  25.01 \n\nKeep the original memo.",
  );
  assert.equal(
    secretaryQuestionReply(questions, {}, "Only a clarification."),
    "Only a clarification.",
  );
  assert.throws(() => parseSecretaryAnswers({ amount: 25.01 }), /Answer/);
  assert.throws(() => parseSecretaryAnswers({ amount: "x".repeat(2001) }), /Answer/);
  for (const invalid of [
    [...questions, questions[0]],
    [{ ...questions[0], options: ["Guess"] }],
    [{ ...questions[0], type: "execute" }],
    [{ ...questions[0], type: ["date"] }],
    [{ ...questions[2], options: ["Bank", "Bank"] }],
    [{ ...questions[2], options: ["Bank"] }],
    [{ ...questions[0], permission: true }],
    [{ ...questions[0], id: "constructor" }],
    [{ ...questions[0], id: "__proto__" }],
  ])
    assert.throws(() => validateSecretaryQuestions(invalid));
  assert.throws(
    () => validateSecretaryMessageDraft({ ...message, needsReply: false, questions }),
    /require a message/,
  );
});

test("malformed optional questions retain valid prepared forms and malformed forms retain valid questions", () => {
  const preparation = {
    kind: "transfer",
    title: "Payment",
    payload: {
      bookId: "household",
      type: "card-payment",
      date: "2026-11-03",
      amount: "25.01",
      memo: "",
      fromAccountId: "household.bank",
      toAccountId: "household.card",
    },
  };
  const invalidQuestions = readSecretaryMessage({
    ...message,
    preparations: [preparation],
    questions: [{ ...questions[0], type: "unsupported" }],
  });
  assert.deepEqual(invalidQuestions.message?.preparations, [preparation]);
  assert.equal(invalidQuestions.message?.questions, undefined);
  assert.match(invalidQuestions.feedbackWarning!, /answer fields were omitted/);
  const invalidForms = readSecretaryMessage({
    ...message,
    preparations: [{ kind: "unknown" }],
    questions,
  });
  assert.deepEqual(invalidForms.message?.questions, questions);
  assert.equal(invalidForms.message?.preparations, undefined);
  assert.match(invalidForms.feedbackWarning!, /prepared forms were omitted/);
  assert.deepEqual(
    readSecretaryMessage({ ...message, preparations: [preparation], questions }).message,
    { ...message, preparations: [preparation], questions },
  );
});

test("bad references cannot discard valid questions, or relax saved message validation", () => {
  const tool = { kind: "tool", targetId: "accounts" };
  const source = { kind: "inbox", targetId: "receipt" };
  const scope = { inbox: [{ id: "receipt" }], transactions: [] };
  for (const bad of [
    null,
    { kind: ["inbox"], targetId: "receipt" },
    { kind: "tool", targetId: "unknown" },
    { kind: "tool", targetId: "https://example.test" },
    { kind: "transaction", targetId: "receipt" },
    tool,
  ]) {
    const raw = { ...message, questions, links: [tool, bad, source] };
    const result = readSecretaryMessage(raw, scope);
    assert.deepEqual(result.message, { ...message, questions, links: [tool, source] });
    assert.match(result.feedbackWarning!, /links were omitted/);
  }
  for (const links of [null, "invalid", [tool, tool, tool, tool]]) {
    const raw = { ...message, questions, links };
    assert.throws(() => validateSecretaryMessageDraft(raw));
    const result = readSecretaryMessage(raw, scope);
    assert.deepEqual(result.message, { ...message, questions });
    assert.match(result.feedbackWarning!, /links were omitted/);
  }
});
