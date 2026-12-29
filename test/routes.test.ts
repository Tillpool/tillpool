import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PAGES,
  readRoute,
  routeHref,
  pageLink,
  accessLink,
  consumeAccessKey,
  type Route,
} from "../src/web/routes.js";

test("statement-file links retain the exact import only in the bank view", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://fin.example${path}`);
    const route: Route = {
      page: "imports",
      view: "bank",
      account: "household.bank",
      record: "statement-review",
    };
    assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
    assert.deepEqual(readRoute(new URL(pageLink(new URL(routeHref(route, base), base)))), route);
    for (const extra of ["", "&view=export"])
      assert.equal(
        readRoute(new URL(`${base}?page=imports&record=statement-review${extra}`)).record,
        undefined,
      );
    assert.equal(
      readRoute(new URL(`${base}?page=imports&view=bank&record=../bad`)).record,
      undefined,
    );
  }
});

test("wealth links retain the view and as-of date without carrying other page filters", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://fin.example${path}?page=transactions&book=business-4&record=old`);
    for (const wealthSection of [undefined, "debts", "assets"] as const) {
      const route: Route = {
        page: "wealth",
        through: "2026-10-25",
        ...(wealthSection ? { wealthSection } : {}),
        ...(wealthSection === "debts" ? { record: "loan" } : {}),
      };
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.deepEqual(readRoute(new URL(pageLink(url))), route);
      assert.equal(routeHref({ page: "overview" }, url), `${path}?page=overview`);
      url.searchParams.set("record", "other");
      assert.equal(readRoute(url).record, wealthSection === "debts" ? "other" : undefined);
    }
    assert.deepEqual(
      readRoute(new URL(`${base.origin}${path}?page=wealth&wealthSection=bad&through=2026-02-30`)),
      { page: "wealth" },
    );
    assert.deepEqual(
      readRoute(
        new URL(`${base.origin}${path}?page=settings&wealthSection=assets&through=2026-10-25`),
      ),
      { page: "settings" },
    );
  }
});

test("business report links preserve sections, book and period in both modes", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://fin.example${path}`);
    for (const businessSection of [undefined, "owners", "loans"] as const) {
      const route: Route = {
        page: "business-reports",
        book: "business-4",
        from: "2026-01-01",
        through: "2026-10-25",
        ...(businessSection ? { businessSection } : {}),
      };
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.deepEqual(readRoute(new URL(pageLink(url))), route);
      assert.equal(routeHref({ page: "overview" }, url), `${path}?page=overview`);
    }
    assert.deepEqual(
      readRoute(
        new URL(`${base}?page=business-reports&book=all&from=&through=&businessSection=loans`),
      ),
      { page: "business-reports", book: "all", from: "", through: "", businessSection: "loans" },
    );
    assert.deepEqual(
      readRoute(new URL(`${base}?page=settings&book=business-4&businessSection=loans`)),
      { page: "settings" },
    );
    assert.deepEqual(
      readRoute(
        new URL(
          `${base}?page=business-reports&book=../bad&businessSection=bad&from=2026-10-25&through=2026-01-01`,
        ),
      ),
      { page: "business-reports" },
    );
  }
});

test("employment links retain person, year and section without leaking context", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://example.test${path}`);
    for (const employmentSection of [undefined, "benefits", "jobs"] as const) {
      const route: Route = {
        page: "employment",
        person: "person-4",
        year: "2025",
        ...(employmentSection ? { employmentSection } : {}),
      };
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.equal(routeHref({ page: "overview" }, url), `${path}?page=overview`);
    }
    assert.deepEqual(
      readRoute(
        new URL(`${base}?page=settings&person=person-4&year=2025&employmentSection=benefits`),
      ),
      { page: "settings" },
    );
    assert.deepEqual(
      readRoute(
        new URL(`${base}?page=employment&person=../bad&year=1899&employmentSection=unknown`),
      ),
      { page: "employment" },
    );
    assert.deepEqual(readRoute(new URL(`${base}?page=employment&year=9999`)), {
      page: "employment",
      year: "9999",
    });
    assert.deepEqual(readRoute(new URL(`${base}?page=employment&year=10000`)), {
      page: "employment",
    });
  }
});

test("settings sections survive sharing in both modes and stay scoped to Settings", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://example.test${path}`);
    for (const settingsSection of [undefined, "storage", "automation"] as const) {
      const route: Route = { page: "settings", ...(settingsSection ? { settingsSection } : {}) };
      assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
      assert.equal(
        routeHref({ page: "configuration" }, new URL(routeHref(route, base), base)),
        `${path}?page=configuration`,
      );
    }
    assert.deepEqual(readRoute(new URL(`${base}?page=overview&settingsSection=automation`)), {
      page: "overview",
    });
    assert.deepEqual(readRoute(new URL(`${base}?page=settings&settingsSection=unknown`)), {
      page: "settings",
    });
  }
});

test("inbox and Secretary views preserve context and do not leak into other pages", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://example.test${path}`);
    const route: Route = {
      page: "inbox",
      inboxTab: "secretary",
      status: "reviewed",
      book: "unassigned",
      item: "document-1",
    };
    assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
    assert.equal(
      routeHref({ page: "transactions" }, new URL(routeHref(route, base), base)),
      `${path}?page=transactions`,
    );
    assert.deepEqual(readRoute(new URL(`${base}?page=settings&inboxTab=secretary`)), {
      page: "settings",
    });
    assert.deepEqual(readRoute(new URL(`${base}?page=inbox&inboxTab=unknown`)), { page: "inbox" });
  }
});

test("browser-only links retain ordinary tools and omit unavailable Secretary routes", () => {
  const base = "https://example.test/local/";
  const cases = [
    ["page=settings&settingsSection=automation", { page: "settings" }],
    ["page=settings&settingsSection=storage", { page: "settings", settingsSection: "storage" }],
    [
      "page=inbox&item=document-1&inboxDetail=instructions&inboxTab=messages&secretaryMessage=msg",
      { page: "inbox", item: "document-1" },
    ],
    ["page=transfer&secretaryMessage=msg&secretaryDraft=0", { page: "transfer" }],
  ] as const;
  for (const [query, route] of cases) {
    const url = new URL(`${base}?${query}`);
    assert.deepEqual(readRoute(url, false), route);
    assert.deepEqual(readRoute(new URL(pageLink(url, false))), route);
  }
});

test("tax-year, section and activity URLs survive sharing without leaking into other pages", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://example.test${path}`);
    const route: Route = {
      page: "taxes",
      year: "2026",
      taxSection: "workpapers",
      item: "rental-4",
    };
    const url = new URL(routeHref(route, base), base);
    assert.deepEqual(readRoute(url), route);
    assert.deepEqual(readRoute(new URL(accessLink(url, "synthetic-key"))), route);
    assert.equal(routeHref({ page: "settings" }, url), `${path}?page=settings`);
    assert.deepEqual(
      readRoute(new URL(`${base}?page=settings&year=2026&taxSection=payments&item=rental-4`)),
      { page: "settings" },
    );
    assert.deepEqual(
      readRoute(new URL(`${base}?page=taxes&year=9999&taxSection=bad&item=../bad`)),
      { page: "taxes" },
    );
  }
});

test("all pages have portable URLs on service, local and independently hosted builds", () => {
  for (const path of ["/", "/local/", "/finance/index.html"]) {
    for (const page of PAGES) {
      const base = new URL(`https://example.test${path}?campaign=household#main-content`);
      const href = routeHref({ page: page.id }, base);
      assert.equal(href, `${path}?campaign=household&page=${page.id}`);
      assert.deepEqual(readRoute(new URL(href, base)), { page: page.id });
    }
  }
});

test("overview links round-trip book and applied dates, including explicit all dates", () => {
  const base = new URL("https://example.test/");
  const routes: Route[] = [
    { page: "overview", book: "business-4", from: "2026-01-01", through: "2026-12-31" },
    { page: "overview", book: "household", from: "", through: "" },
    { page: "overview", book: "all", through: "2026-09-30" },
    { page: "income", book: "business-4" },
    { page: "expense", book: "household" },
    { page: "inbox", item: "7aba0247-7c9d-4de1-9bf0-13e94b797f94" },
  ];
  for (const route of routes)
    assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
});

test("transaction links retain filters, sorting and record details across deployments and navigation", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://example.test${path}`);
    const route: Route = {
      page: "transactions",
      book: "business-4",
      account: "household.bank",
      from: "2026-01-01",
      through: "2026-10-20",
      type: "expense",
      activity: "all",
      sort: "amount-desc",
      category: "Software & subscriptions",
      record: "receipt-1",
    };
    const url = new URL(routeHref(route, base), base);
    assert.deepEqual(readRoute(url), route);
    assert.deepEqual(readRoute(new URL(pageLink(url))), route);
    assert.equal(
      new URL(accessLink(url, "synthetic-key")).searchParams.get("account"),
      "household.bank",
    );
    assert.equal(routeHref({ page: "accounts" }, url), `${path}?page=accounts`);
  }
  assert.deepEqual(
    readRoute(
      new URL(
        "https://example.test/?page=transactions&account=../bad&sort=bad&type=bad&activity=bad&from=2026-02-30",
      ),
    ),
    { page: "transactions" },
  );
  assert.deepEqual(
    readRoute(
      new URL(
        "https://example.test/?page=settings&account=household.bank&sort=amount-desc&record=receipt-1&category=Private",
      ),
    ),
    { page: "settings" },
  );
});

test("malformed, stale and irrelevant route parameters cannot select a page or inject form values", () => {
  assert.deepEqual(readRoute(new URL("https://example.test/?page=missing")), { page: "overview" });
  assert.deepEqual(
    readRoute(
      new URL("https://example.test/?page=settings&book=household&item=abc&from=2026-01-01"),
    ),
    { page: "settings" },
  );
  assert.deepEqual(
    readRoute(
      new URL(
        "https://example.test/?page=expense&book=../../etc&amount=100&payee=Someone&key=secret",
      ),
    ),
    { page: "expense" },
  );
  assert.deepEqual(readRoute(new URL(`https://example.test/?page=inbox&item=${"x".repeat(101)}`)), {
    page: "inbox",
  });
});

test("planning status filters and books survive portable page and access links", () => {
  for (const path of ["/", "/local/", "/finance/index.html"]) {
    for (const route of [
      { page: "recurring", book: "household", filter: "due" },
      { page: "recurring", book: "household", filter: "advance", record: "bill" },
      { page: "recurring", book: "business-4", filter: "paused" },
      { page: "receivables", book: "business-4", filter: "overdue" },
      { page: "receivables", filter: "due-soon" },
      { page: "receivables", filter: "part-paid" },
    ] satisfies Route[]) {
      const base = new URL(`https://example.test${path}`);
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.deepEqual(readRoute(new URL(pageLink(url))), route);
      const shared = new URL(accessLink(url, "synthetic-key"));
      assert.deepEqual(readRoute(shared), route);
      assert.equal(shared.searchParams.has("search"), false);
      assert.equal(routeHref({ page: "accounts" }, url), `${path}?page=accounts`);
    }
  }
  for (const [page, filter] of [
    ["recurring", "overdue"],
    ["receivables", "due"],
    ["overview", "due"],
    ["recurring", "missing"],
  ]) {
    assert.deepEqual(readRoute(new URL(`https://example.test/?page=${page}&filter=${filter}`)), {
      page,
    });
  }
});

test("calendar dates and date order are validated before they become overview filters", () => {
  assert.deepEqual(readRoute(new URL("https://example.test/?from=2026-02-30&through=garbage")), {
    page: "overview",
  });
  assert.deepEqual(readRoute(new URL("https://example.test/?from=2024-02-29&through=2026-01-01")), {
    page: "overview",
    from: "2024-02-29",
    through: "2026-01-01",
  });
  assert.deepEqual(readRoute(new URL("https://example.test/?from=2026-12-31&through=2026-01-01")), {
    page: "overview",
  });
});

test("import and export links preserve supported views across deployment paths", () => {
  for (const path of ["/", "/local/"]) {
    for (const view of ["bank", "etsy", "export"] as const) {
      const base = new URL(`https://example.test${path}`);
      const route: Route = { page: "imports", view };
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.equal(pageLink(url), `https://example.test${path}?page=imports&view=${view}`);
      assert.equal(routeHref({ page: "accounts" }, url), `${path}?page=accounts`);
    }
  }
});

test("unknown or irrelevant import views are ignored", () => {
  assert.deepEqual(readRoute(new URL("https://example.test/?page=imports&view=missing")), {
    page: "imports",
  });
  assert.deepEqual(readRoute(new URL("https://example.test/?page=overview&view=bank")), {
    page: "overview",
  });
  assert.equal(
    pageLink(new URL("https://example.test/?page=imports&view=missing")),
    "https://example.test/?page=imports",
  );
});

test("reconciliation and bank imports retain account context across links and deployment paths", () => {
  for (const path of ["/", "/local/", "/finance/index.html"]) {
    const base = new URL(`https://example.test${path}`);
    for (const route of [
      { page: "reconcile", account: "business-4.bank" },
      { page: "reconcile", account: "business-4.bank", through: "2026-09-30" },
      { page: "imports", view: "bank", account: "business-4.bank" },
      {
        page: "imports",
        view: "bank",
        book: "business-4",
        account: "business-4.bank",
        from: "2026-09-01",
        through: "2026-09-30",
        record: "saved-statement",
      },
    ] satisfies Route[]) {
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.deepEqual(readRoute(new URL(pageLink(url))), route);
      assert.deepEqual(readRoute(new URL(accessLink(url, "synthetic-key"))), route);
      assert.equal(routeHref({ page: "accounts" }, url), `${path}?page=accounts`);
    }
  }
  for (const query of [
    "page=reconcile&account=../bad",
    "page=imports&view=bank&account=../bad",
    "page=imports&view=export&account=business-4.bank",
    "page=imports&account=business-4.bank",
  ]) {
    assert.equal(readRoute(new URL(`https://example.test/?${query}`)).account, undefined);
  }
  assert.deepEqual(
    readRoute(
      new URL(
        "https://example.test/?page=imports&view=export&book=household&from=2026-09-01&through=2026-09-30",
      ),
    ),
    { page: "imports", view: "export" },
  );
  assert.deepEqual(
    readRoute(
      new URL("https://example.test/?page=reconcile&account=business-4.bank&through=2026-02-30"),
    ),
    { page: "reconcile", account: "business-4.bank" },
  );
});

test("transfer links retain book, movement and named account without financial draft values", () => {
  for (const path of ["/", "/local/", "/finance/index.html"]) {
    const base = new URL(`https://example.test${path}`);
    for (const route of [
      {
        page: "transfer",
        book: "household",
        movement: "card-payment",
        account: "household.account.travel-card",
      },
      {
        page: "transfer",
        book: "business-4",
        movement: "bank-transfer",
        account: "business-4.account.reserve",
      },
      { page: "transfer", book: "business-4", movement: "owner-withdrawal" },
    ] satisfies Route[]) {
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.deepEqual(readRoute(new URL(pageLink(url))), route);
      assert.deepEqual(readRoute(new URL(accessLink(url, "synthetic-key"))), route);
      assert.equal(routeHref({ page: "accounts" }, url), `${path}?page=accounts`);
    }
  }
  assert.deepEqual(
    readRoute(
      new URL(
        "https://example.test/?page=transfer&book=household&movement=card-payment&account=household.card&amount=42&memo=Private",
      ),
    ),
    {
      page: "transfer",
      book: "household",
      movement: "card-payment",
      account: "household.card",
    },
  );
  assert.deepEqual(
    readRoute(new URL("https://example.test/?page=transfer&movement=loan&account=../bad")),
    { page: "transfer" },
  );
  assert.deepEqual(
    readRoute(
      new URL("https://example.test/?page=accounts&movement=card-payment&account=household.card"),
    ),
    { page: "accounts" },
  );
});

test("access links keep credentials only in the fragment and preserve the intended view", () => {
  const base = new URL("https://example.test/?page=inbox&item=receipt-1#main-content");
  const key = "synthetic +/%&=é key";
  const url = new URL(accessLink(base, key));
  assert.equal(url.pathname + url.search, "/?page=inbox&item=receipt-1");
  assert.equal(new URLSearchParams(url.hash.slice(1)).get("key"), key);
  assert.equal(pageLink(url), "https://example.test/?page=inbox&item=receipt-1");
  assert.equal(url.searchParams.has("key"), false);
  assert.equal(
    pageLink(new URL("https://example.test/?page=settings&key=synthetic-query-key")),
    "https://example.test/?page=settings",
  );
});

test("consuming an access key replaces its history entry without recording the key in state", () => {
  const url = new URL(
    accessLink(new URL("https://example.test/?page=recurring"), "synthetic + key"),
  );
  const state = { existing: "metadata" };
  const replacements: unknown[][] = [];
  const history = {
    state,
    replaceState: (...args: unknown[]) => {
      replacements.push(args);
    },
  };
  assert.equal(consumeAccessKey(url, history), "synthetic + key");
  assert.deepEqual(replacements, [[state, "", "/?page=recurring"]]);
  assert.equal(consumeAccessKey(url, history), null);
  assert.equal(replacements.length, 1);
});

test("ordinary anchors survive, while every duplicate access-key fragment is removed", () => {
  const replacements: unknown[][] = [];
  const history = {
    state: null,
    replaceState: (...args: unknown[]) => {
      replacements.push(args);
    },
  };
  assert.equal(
    consumeAccessKey(new URL("https://example.test/local/#main-content"), history),
    null,
  );
  assert.equal(replacements.length, 0);
  assert.equal(
    consumeAccessKey(
      new URL("https://example.test/?page=accounts#key=first&key=second&anchor=balance"),
      history,
    ),
    "first",
  );
  assert.deepEqual(replacements, [[null, "", "/?page=accounts#anchor=balance"]]);
});

test("inbox status, book and open item round-trip while private search text stays out of links", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(
      `https://example.test${path}?page=inbox&status=trashed&book=business-4&item=receipt-1`,
    );
    assert.deepEqual(readRoute(base), {
      page: "inbox",
      status: "trashed",
      book: "business-4",
      item: "receipt-1",
    });
    assert.deepEqual(readRoute(new URL(pageLink(base))), readRoute(base));
    assert.equal(routeHref({ page: "settings" }, base), `${path}?page=settings`);
    assert.equal(new URL(accessLink(base, "synthetic")).searchParams.get("status"), "trashed");
  }
  assert.deepEqual(
    readRoute(
      new URL("https://example.test/?page=inbox&status=unknown&book=../bad&search=private"),
    ),
    { page: "inbox" },
  );
  assert.deepEqual(readRoute(new URL("https://example.test/?page=settings&status=trashed")), {
    page: "settings",
  });
});

test("monthly review and refund links preserve their review context on reload", () => {
  const review = { page: "monthly-review", book: "business-4", from: "2026-10-01" } as const;
  const refund = { page: "refunds", record: "shared-expense-42" } as const;
  for (const route of [review, refund])
    assert.deepEqual(
      readRoute(new URL(routeHref(route, new URL("https://fin.example/")), "https://fin.example/")),
      route,
    );
});

test("expanded financial pages retain book and date context without unrelated URL state", () => {
  const routes = [
    { page: "budgets", book: "business-4", from: "2026-08-01" },
    { page: "recurring-tracking", book: "business-4", from: "2026-09-01" },
    { page: "business-reports", from: "2025-01-01", through: "2025-12-31" },
    { page: "wealth", through: "2025-12-31" },
    { page: "year-end", book: "business-4", from: "2025-01-01" },
  ] as const;
  for (const path of ["/", "/local/"])
    for (const route of routes) {
      const base = new URL(`https://fin.example${path}?page=transactions&account=old&item=old`);
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.equal(url.searchParams.has("item"), false);
      assert.equal(url.searchParams.has("account"), false);
      assert.deepEqual(readRoute(new URL(pageLink(url))), route);
    }
  for (const page of ["budgets", "recurring-tracking"])
    for (const from of ["", "0000-01-01", "1899-12-31", "2026-02-30"])
      assert.deepEqual(readRoute(new URL(`https://fin.example/?page=${page}&from=${from}`)), {
        page,
      });
});

test("budget sections retain book and month on portable links and reject irrelevant sections", () => {
  for (const path of ["/", "/local/", "/finance/index.html"]) {
    const base = new URL(`https://example.test${path}?page=transactions&account=old`);
    for (const budgetSection of [undefined, "annual", "income"] as const) {
      const route: Route = {
        page: "budgets",
        book: "business-4",
        from: "2026-12-01",
        ...(budgetSection ? { budgetSection } : {}),
      };
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.deepEqual(readRoute(new URL(pageLink(url))), route);
      assert.deepEqual(readRoute(new URL(accessLink(url, "synthetic-key"))), route);
      assert.equal(
        routeHref({ page: "recurring-tracking" }, url),
        `${path}?page=recurring-tracking`,
      );
    }
    for (const query of [
      "page=budgets&budgetSection=bad",
      "page=recurring-tracking&budgetSection=income",
      "page=settings&budgetSection=annual",
    ])
      assert.equal(readRoute(new URL(`${base.origin}${path}?${query}`)).budgetSection, undefined);
    for (const [from, valid] of [
      ["1900-01-01", true],
      ["9999-12-01", true],
      ["2024-02-29", true],
      ["1899-12-31", false],
      ["2026-02-30", false],
    ] as const)
      assert.equal(
        readRoute(new URL(`${base.origin}${path}?page=budgets&from=${from}`)).from,
        valid ? from : undefined,
      );
  }
});

test("inbox item sections survive reloadable URLs and are scoped to an inbox item", () => {
  for (const inboxDetail of ["source", "instructions", "history", "prepare"] as const) {
    const route: Route = {
      page: "inbox",
      item: "purchase-list",
      inboxDetail,
      status: "all",
      book: "household",
    };
    assert.deepEqual(
      readRoute(
        new URL(routeHref(route, new URL("https://example.test/local/")), "https://example.test"),
      ),
      route,
    );
  }
  for (const query of [
    "page=inbox&inboxDetail=history",
    "page=settings&item=abc&inboxDetail=source",
    "page=inbox&item=abc&inboxDetail=unknown",
  ]) {
    assert.equal(readRoute(new URL(`https://example.test/?${query}`)).inboxDetail, undefined);
  }
});

test("saved Secretary message links round-trip in service and browser-only mode", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://fin.example${path}?page=transactions&record=old`);
    const route: Route = { page: "inbox", inboxTab: "messages" };
    assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
    assert.deepEqual(readRoute(new URL(`${base.origin}${path}?page=settings&inboxTab=messages`)), {
      page: "settings",
    });
  }
});

test("Secretary message and prepared-form links retain exact targets in both editions", () => {
  for (const path of ["/", "/local/"]) {
    const base = new URL(`https://fin.example${path}`);
    for (const route of [
      { page: "inbox", inboxTab: "messages", secretaryMessage: "message-1" },
      { page: "transfer", secretaryMessage: "message-1", secretaryDraft: "0" },
      { page: "recurring", secretaryMessage: "message-1", secretaryDraft: "2" },
      { page: "refunds", secretaryMessage: "message-1", secretaryDraft: "11" },
      { page: "shared", secretaryMessage: "message-1", secretaryDraft: "3" },
      { page: "receivables", secretaryMessage: "message-1", secretaryDraft: "4" },
      { page: "receivables", book: "business-a", record: "invoice-1" },
    ] as Route[]) {
      const url = new URL(routeHref(route, base), base);
      assert.deepEqual(readRoute(url), route);
      assert.equal(routeHref({ page: "overview" }, url), `${path}?page=overview`);
    }
    assert.deepEqual(
      readRoute(new URL(`${base}?page=transfer&secretaryMessage=../bad&secretaryDraft=0`)),
      { page: "transfer" },
    );
    assert.deepEqual(
      readRoute(new URL(`${base}?page=transfer&secretaryMessage=m&secretaryDraft=999`)),
      { page: "transfer", secretaryMessage: "m" },
    );
    assert.deepEqual(
      readRoute(new URL(`${base}?page=settings&secretaryMessage=m&secretaryDraft=0`)),
      { page: "settings" },
    );
  }
});
test("planner tabs carry only a year and well-known section in either edition", () => {
  for (const root of ["https://fin.example/", "https://fin.example/local/"]) {
    const route: Route = { page: "household-plan", year: "2027", planSection: "people" };
    const base = new URL(root);
    assert.deepEqual(readRoute(new URL(routeHref(route, base), base)), route);
    assert.equal(
      readRoute(new URL(root + "?page=household-plan&planSection=other")).planSection,
      undefined,
    );
  }
});
