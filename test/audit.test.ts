import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  validateState,
  createState,
  applyCommand,
  accountBalance,
  MAX_RECEIPT_BYTES,
  type Command,
} from "../src/shared/domain.js";
import { makeReceipt, encryptBackup, decryptBackup } from "../src/shared/backup.js";
const fixture = async () =>
  validateState(JSON.parse(await readFile("test/fixtures/current-state.json", "utf8")));

test("opening balances reject extra expense/debt postings, reversed sides and changed dates", async () => {
  const state = await fixture();
  const extra = structuredClone(state),
    opening = extra.entries.find((e) => e.id === "opening.bank")!;
  opening.postings[1]!.cents = "30100";
  opening.postings.push({ accountId: "household.expense", side: "debit", cents: "100" });
  assert.throws(() => validateState(extra), /opening balance/);
  const reversed = structuredClone(state);
  for (const p of reversed.entries.find((e) => e.id === "opening.bank")!.postings)
    p.side = p.side === "debit" ? "credit" : "debit";
  assert.throws(() => validateState(reversed), /opening balance/);
  const dated = structuredClone(state);
  dated.entries.find((e) => e.id === "opening.bank")!.date = "2026-10-11";
  assert.throws(() => validateState(dated), /opening balance/);
  const withCard = createState(
    {
      people: ["A", "B"],
      businesses: [
        { name: "Studio", owner: "A", balance: "0", cardBalance: "0" },
        { name: "Shop", owner: "B", balance: "0", cardBalance: "0" },
      ],

      name: "Audit",

      mainBalance: "10",
      mainCardBalance: "20",
    },
    "audit",
    "2026-10-13T12:00:00Z",
  );
  assert.equal(accountBalance(withCard, "household.card"), 2000n);
  const altered = structuredClone(withCard),
    card = altered.entries.find((e) => e.id === "opening.card")!;
  card.postings.find((p) => p.side === "debit")!.cents = "2100";
  card.postings.push({ accountId: "household.expense", side: "credit", cents: "100" });
  assert.throws(() => validateState(altered), /opening balance/);
});
test("new repayment dates cannot precede a purchase; same-day repayment remains valid", async () => {
  const state = await fixture();
  const repayment: Command = {
    id: "new-repayment",
    expectedRevision: state.revision,
    type: "repayment",
    payload: {
      purchaseId: state.purchases[0]!.id,
      date: "2026-10-11",
      amount: "1",
      destinationAccountId: "household.bank",
    },
  };
  assert.throws(() => applyCommand(state, repayment), /before its purchase/);
  repayment.payload.date = "2026-10-12";
  assert.equal(applyCommand(state, repayment).purchases[0]?.repaidCents, "1100");
});
test("evidence size is rejected before reading, with byte-length defense for adapters without metadata", async () => {
  let reads = 0;
  for (const size of [0, MAX_RECEIPT_BYTES + 1, -1, NaN])
    await assert.rejects(
      makeReceipt(
        {
          name: "invalid.bin",
          type: "application/octet-stream",
          size,
          arrayBuffer: async () => {
            reads++;
            return new ArrayBuffer(1);
          },
        },
        "invalid",
      ),
      /nonempty.*2 MB/,
    );
  assert.equal(reads, 0);
  await assert.rejects(
    makeReceipt(
      {
        name: "large.bin",
        type: "application/octet-stream",
        arrayBuffer: async () => new ArrayBuffer(MAX_RECEIPT_BYTES + 1),
      },
      "large",
    ),
    /2 MB/,
  );
  const receipt = await makeReceipt(
    {
      name: "valid.txt",
      type: "text/plain",
      size: 2,
      arrayBuffer: async () => new Uint8Array([65, 66]).buffer,
    },
    "valid",
  );
  assert.equal(receipt.size, 2);
  assert.equal(receipt.data, "QUI=");
});

test("restored repayment dates cannot precede their purchases even with consistent postings", async () => {
  const original = await fixture();
  const repayment = original.repayments[0]!;
  repayment.date = "2026-10-01";
  for (const entry of original.entries)
    if (entry.linkId === repayment.id) entry.date = repayment.date;
  assert.throws(() => validateState(original), /before its purchase/);
  await assert.rejects(
    encryptBackup(original, "audit encryption passphrase"),
    /before its purchase/,
  );
});

test("current exports and persisted backups use the current passphrase work factor", async () => {
  const state = await fixture();
  const encrypted = await encryptBackup(state, "audit encryption passphrase");
  const envelope = JSON.parse(encrypted);
  assert.equal(envelope.iterations, 600000);
  assert.deepEqual(await decryptBackup(encrypted, "audit encryption passphrase"), state);
  const persisted = await readFile("test/fixtures/current-backup.tillpool", "utf8");
  assert.equal(JSON.parse(persisted).iterations, 600000);
  assert.deepEqual(await decryptBackup(persisted, "current fixture passphrase"), state);
  for (const iterations of [1, 310001, 599999, 1000000000, "600000"])
    await assert.rejects(
      decryptBackup(JSON.stringify({ ...envelope, iterations }), "audit encryption passphrase"),
      /Unsupported backup format/,
    );
});

test("new-workspace opening dates follow the browser's calendar while preserving the actual creation instant", () => {
  const setup = {
    people: ["A", "B"],
    businesses: [
      { name: "Studio", owner: "A", balance: "0", cardBalance: "0" },
      { name: "Shop", owner: "B", balance: "0", cardBalance: "0" },
    ],

    name: "Timezone test",

    mainBalance: "10",
    mainCardBalance: "20",
  };
  const instant = "2026-10-13T02:30:00.000Z";
  const missouri = createState({ ...setup, utcOffsetMinutes: 300 }, "missouri-test", instant);
  assert.equal(missouri.createdAt, "2026-10-12T21:30:00.000-05:00");
  assert.equal(Date.parse(missouri.createdAt), Date.parse(instant));
  assert.ok(missouri.entries.every((entry) => entry.date === "2026-10-12"));
  assert.equal(accountBalance(missouri, "household.bank", { through: "2026-10-12" }), 1000n);
  assert.equal(accountBalance(missouri, "household.card", { through: "2026-10-12" }), 2000n);
  const east = createState(
    { ...setup, utcOffsetMinutes: -330 },
    "east-test",
    "2026-10-12T21:30:00.000Z",
  );
  assert.equal(east.createdAt, "2026-10-13T03:00:00.000+05:30");
  assert.ok(east.entries.every((entry) => entry.date === "2026-10-13"));
  assert.equal(createState(setup, "default-client", instant).createdAt, instant);
  for (const utcOffsetMinutes of [-841, 841, NaN, 1.5])
    assert.throws(() => createState({ ...setup, utcOffsetMinutes }, "bad-offset", instant));
});
