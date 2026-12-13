import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { transformWithOxc } from "vite";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { applyCommand, createState } from "../src/shared/domain.js";
import { readRoute, type Route } from "../src/web/routes.js";

type Element = { type: unknown; props: Record<string, any> };
function nodes(value: any): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== "object" || !value.props) return [];
  return [value, ...nodes(value.props.children)];
}

// Render the actual finder with a small hook harness, without a browser or live data.
test("finder escapes records and preserves native links, keyboard submission and optional props", async () => {
  const slot = {
    values: [] as unknown[],
    index: 0,
    effects: [] as (() => void)[],
    changes: [] as [number, unknown][],
  };
  Object.assign(globalThis, { __tillpoolFinderHooks: slot });
  const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
  const hooks = moduleUrl(`
    const slot = globalThis.__tillpoolFinderHooks;
    export const useState = (initial) => {
      const index = slot.index++;
      return [slot.values[index] ?? initial, (value) => slot.changes.push([index, value])];
    };
    export const useMemo = (create) => create();
    export const useRef = () => ({ current: null });
    export const useEffect = (effect) => slot.effects.push(effect);
  `);
  const controls = moduleUrl(
    "export const Icon = () => null; export const PageLandmark = () => null;",
  );
  const filename = "src/web/navigation.tsx";
  let { code } = await transformWithOxc(await readFile(filename, "utf8"), filename, {
    jsx: { runtime: "automatic" },
  });
  code = code
    .replace(/import "[^"\n]+\.css";/g, "")
    .replace(/from "([^"\n]+)"/g, (_, specifier: string) => {
      const target =
        specifier === "react"
          ? hooks
          : specifier === "./ui.js"
            ? controls
            : specifier.endsWith(".svg")
              ? moduleUrl('export default "synthetic-icon.svg";')
              : specifier === "./routes.js"
                ? import.meta.resolve("../src/web/routes.js")
                : specifier === "../shared/record-search.js"
                  ? import.meta.resolve("../src/shared/record-search.js")
                  : import.meta.resolve(specifier);
      return `from ${JSON.stringify(target)}`;
    });
  const { Navigation } = await import(moduleUrl(code));
  let state = createState(
    {
      name: "Synthetic finder",
      mainBalance: "0",
      mainCardBalance: "0",
      people: ["Alex"],
      businesses: [],
    },
    "finder-ui",
    "2026-01-01T00:00:00.000Z",
  );
  state = applyCommand(state, {
    id: "intake",
    expectedRevision: state.revision,
    type: "workspace-change",
    payload: {
      kind: "intake",
      value: {
        id: "doc-1",
        title: "Needle <script>alert(1)</script>",
        text: "Needle & saved text income",
        kind: "other",
        bookId: "",
        personId: "",
        documents: [],
        status: "archived",
        recordedAt: "2026-10-01T00:00:00.000Z",
        transactionIds: [],
      },
    },
  });
  const browsed: Route[] = [],
    pages: string[] = [];
  const props = {
    page: "overview",
    busy: false,
    state,
    browse: (route: Route) => browsed.push(route),
    navigate: (page: string) => pages.push(page),
  };
  let shortcut: ((event: unknown) => void) | undefined;
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: { href: "https://example.invalid/app/?page=overview&book=household" },
      addEventListener: (_name: string, listener: (event: unknown) => void) => {
        shortcut = listener;
      },
      removeEventListener: () => {},
    },
  });
  function render(query: string, overrides = {}) {
    slot.index = 0;
    slot.effects = [];
    slot.changes = [];
    slot.values = [true, query, ""];
    return Navigation({ ...props, ...overrides });
  }
  const event = (extra = {}) => {
    let prevented = false;
    return {
      button: 0,
      preventDefault() {
        prevented = true;
      },
      get prevented() {
        return prevented;
      },
      ...extra,
    };
  };
  try {
    const tree = render("needle");
    slot.effects[0]!();
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      slot.changes = [];
      const key = event({ key: "K", ...modifier });
      shortcut!(key);
      assert.equal(key.prevented, true);
      assert.deepEqual(slot.changes, [
        [1, ""],
        [3, 0],
        [2, ""],
        [0, true],
      ]);
    }
    const html = renderToStaticMarkup(tree as ReactNode);
    assert.match(html, /Needle &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /1 matching record · 0 tools/);
    const link = nodes(tree).find((node) => node.props.className === "record-search-result")!;
    assert.deepEqual(readRoute(new URL(link.props.href, "https://example.invalid")), {
      page: "inbox",
      item: "doc-1",
      status: "archived",
      inboxDetail: "source",
    });
    for (const extra of [
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
    ]) {
      const modified = event(extra);
      link.props.onClick(modified);
      assert.equal(modified.prevented, false);
    }
    assert.deepEqual(browsed, []);
    link.props.onClick(event());
    assert.deepEqual(browsed[0], {
      page: "inbox",
      item: "doc-1",
      status: "archived",
      inboxDetail: "source",
    });
    assert.deepEqual(slot.changes.at(-1), [0, false]);
    nodes(tree)
      .find((node) => node.type === "form")!
      .props.onSubmit(event());
    assert.equal(browsed.length, 2);
    const mixed = render("income");
    assert(nodes(mixed).some((node) => node.props.className === "record-search-result"));
    assert(
      nodes(mixed).some(
        (node) => node.type === "strong" && node.props.children === "Record income",
      ),
    );
    nodes(mixed)
      .find((node) => node.type === "form")!
      .props.onSubmit(event());
    assert.equal(browsed.length, 3, "Enter opens the first visible saved record before tools");
    assert.equal(pages.length, 0);
    const busy = render("needle", { busy: true });
    slot.effects[0]!();
    const blockedKey = event({ key: "k", ctrlKey: true });
    shortcut!(blockedKey);
    assert.equal(blockedKey.prevented, false);
    const blocked = event();
    nodes(busy)
      .find((node) => node.props.className === "record-search-result")!
      .props.onClick(blocked);
    nodes(busy)
      .find((node) => node.type === "form")!
      .props.onSubmit(event());
    assert.equal(blocked.prevented, true);
    assert.equal(browsed.length, 3);
    const tools = render("");
    assert.equal(
      nodes(tools).some((node) => node.props.className === "record-search-result"),
      false,
    );
    nodes(tools)
      .find((node) => node.type === "form")!
      .props.onSubmit(event());
    assert.equal(pages[0], "attention");
    const oldCaller = render("needle", { state: undefined, browse: undefined });
    assert.doesNotMatch(renderToStaticMarkup(oldCaller), /Saved records|matching records/);
    assert.match(renderToStaticMarkup(render("unknown-words")), /No matching saved records/);
  } finally {
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "__tillpoolFinderHooks");
  }
});
