// Disposable synthetic records only; no live site or household arguments.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright";
import { SQLiteStore } from "../build/src/server/store.js";
import { appServer } from "../build/src/server/http.js";
import { applyCommand } from "../build/src/shared/domain.js";
import { localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

const directory = await mkdtemp(join(tmpdir(), "tillpool-forecast-check-"));
const evidence = await mkdtemp(join(tmpdir(), "tillpool-forecast-evidence-"));
const store = new SQLiteStore(join(directory, "ledger.sqlite"));
await store.create({
  name: "Synthetic forecast",
  mainBalance: "100",
  mainCardBalance: "0",
  people: [],
  businesses: [],
});
let workspace = await store.load();
const state = applyCommand(workspace.state, {
  id: "last-recurring",
  expectedRevision: workspace.state.revision,
  type: "workspace-change",
  payload: {
    kind: "recurring",
    value: {
      id: "final-payment",
      bookId: "household",
      personId: "",
      name: "Final synthetic payment",
      payee: "Synthetic utility",
      amount: "0.01",
      frequency: "monthly",
      nextDate: "9999-12-15",
      category: "Utilities",
      accountId: "household.bank",
      kind: "utilities",
      status: "active",
      notes: "",
    },
  },
});
await store.restore(state, workspace.slotId, workspace.state.revision);
const server = appServer(
  store,
  "synthetic-forecast-key",
  resolve("dist/web"),
  undefined,
  "tillpool_forecast_check",
);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`Evidence ${evidence}`);
try {
  for (const [engine, browserType] of Object.entries({ chromium, firefox })) {
    const browser = await browserType.launch({ headless: true });
    try {
      for (const mode of ["service", "browser"]) {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        try {
          const page = await context.newPage(),
            errors = [];
          page.on("pageerror", (error) => errors.push(error.message));
          if (mode === "service") {
            const response = await context.request.post(`${base}/api/login`, {
              headers: { Origin: base, "X-Tillpool-Request": "1" },
              data: { key: "synthetic-forecast-key" },
            });
            assert.equal(response.status(), 200);
          }
          const prefix = mode === "browser" ? "/local/" : "/";
          await page.goto(base + prefix);
          if (mode === "browser") await seedBrowser(page, state);
          await page.goto(`${base}${prefix}?page=forecast`);
          const asOf = page.getByLabel("As of", { exact: true }),
            horizon = page.getByLabel("Horizon", { exact: true });
          await horizon.selectOption("30");
          const original = await asOf.inputValue();
          await asOf.fill("9999-12-25");
          await page
            .getByRole("alert")
            .filter({ hasText: "ending by December 31, 9999" })
            .waitFor();
          assert.equal(await asOf.inputValue(), original);
          await asOf.fill("9999-12-01");
          await page.locator(".forecast-period").filter({ hasText: "9999-12-31" }).waitFor();
          assert.equal(await page.getByRole("alert").count(), 0);
          await horizon.selectOption("90");
          await page
            .getByRole("alert")
            .filter({ hasText: "ending by December 31, 9999" })
            .waitFor();
          assert.equal(await horizon.inputValue(), "30");
          for (const width of [1280, 320]) {
            await page.setViewportSize({ width, height: 900 });
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await page.screenshot({
              path: join(evidence, `${engine}-${mode}-${width}.png`),
              fullPage: true,
            });
          }
          await page.reload();
          await page.getByLabel("As of", { exact: true }).waitFor();
          const actual =
            mode === "browser" ? await page.evaluate(localWorkspace) : await store.load();
          assert.deepEqual(actual.state, state);
          assert.deepEqual(errors, []);
          console.log(
            `${engine} ${browser.version()} ${mode}: forecast boundary controls, recovery, reload, unchanged records and 1280/320px passed`,
          );
        } finally {
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((resolve) => server.close(resolve));
  store.close();
  await rm(directory, { recursive: true, force: true });
}
