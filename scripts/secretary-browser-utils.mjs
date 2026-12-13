import assert from "node:assert/strict";
import { workspaceData } from "../build/src/shared/workspace.js";
import { localWorkspace, seedBrowser } from "./browser-test-utils.mjs";

// A portable workspace may retain hosted messages. A legacy link must open the
// ordinary tool without displaying those messages, invoking the service or writing.
export async function checkBrowserFallback({
  browser,
  engine,
  base,
  state,
  shot,
  messageId,
  drafts = [],
}) {
  const messages = workspaceData(state).secretaryMessages;
  const message = messageId ? messages.find((m) => m.id === messageId) : messages[0];
  assert(message, "Expected a retained message in the synthetic workspace");
  const context = await browser.newContext({ serviceWorkers: "block" });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await context.route("**/api/**", (route) => {
      errors.push("Unexpected service request: " + new URL(route.request().url()).pathname);
      return route.abort();
    });
    const url = base + "/local/";
    await page.goto(url);
    await page.getByLabel("Household name", { exact: true }).waitFor();
    await seedBrowser(page, state);
    async function verify(title) {
      await page.getByRole("heading", { name: title, exact: true, level: 1 }).waitFor();
      assert.equal(
        await page
          .locator(".secretary-message-detail, .secretary-prepared-form, .secretary-task-composer")
          .count(),
        0,
      );
      assert.equal(
        await page.getByRole("heading", { name: message.title, exact: true }).count(),
        0,
      );
      assert.equal(
        await page.getByRole("navigation", { name: "Inbox workspace", exact: true }).count(),
        0,
      );
      assert.deepEqual((await page.evaluate(localWorkspace)).state, state);
      assert.deepEqual(errors, []);
    }
    const inbox = "Document inbox";
    await page.goto(
      url +
        "?" +
        new URLSearchParams({ page: "inbox", inboxTab: "messages", secretaryMessage: message.id }),
    );
    await verify(inbox);
    await shot(page, engine + "-browser-inbox");
    for (const [tool, index, title] of drafts) {
      await page.goto(
        url +
          "?" +
          new URLSearchParams({
            page: tool,
            secretaryMessage: message.id,
            secretaryDraft: String(index),
          }),
      );
      await verify(title);
      await shot(page, engine + "-browser-" + tool);
      await page.goBack();
      await verify(inbox);
      await page.goForward();
      await verify(title);
      await page.goBack();
      await verify(inbox);
    }
    await page.reload();
    await verify(inbox);
    console.log(
      `${engine} browser-only: legacy links, reload and unchanged workspace passed with service requests blocked`,
    );
  } finally {
    await context.close();
  }
}
