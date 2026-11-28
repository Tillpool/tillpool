# Public repository preparation

Repository cleanup and changing repository visibility are separate steps. Keep
publication an explicit maintainer decision.

## Content and local state

Tracked documentation should describe product behavior, supported limits and
portable setup. Keep actual household facts, exports, documents, credentials,
machine addresses and operational logs in private storage. `.local/` is ignored
for optional operator instructions; `.basaltwater/` is ignored for local agent
configuration and run records. Neither belongs in release archives.

Use synthetic fixtures with fictional identifiers. The committed
`test/fixtures/current-backup.tillpool` is intentional synthetic test data;
ordinary `.tillpool` and `.tillrec` exports, default plaintext export filenames and
Git bundles are ignored. Production builds copy only the icon and robots file
from `public/`. Review the staged file list and contents before every push,
including tracked files and any uploaded JSON, CSV or PDF files.

## History and licensing

Removing content in a new commit leaves it in earlier commits. Before publishing,
review the history reachable from every branch and tag to be published, including
commit messages and author/committer names and email addresses. Historical
documentation and operational records need the same privacy review as the current
tree. A credential-pattern scan alone cannot identify every private fact.

For the first public release, start a new repository with a single root commit
made from the reviewed Tillpool source tree. Verify that the root commit contains
the intended files and that it is the only commit reachable from `main`. Keep
private development repositories, refs, prerelease binaries, Actions records
and backup bundles in private storage. Record new release evidence against the
public repository's own commits and runs.

Tillpool is licensed under [Apache-2.0](../../LICENSE). Third-party components and archived source documents retain their respective terms. See [dependency review](dependency-policy.md) and the [primary-source manifest](../research/primary/manifest.json).

## Release verification

Use the [testing matrix](testing-matrix.md) to record candidate-specific results
and outstanding acceptance; historical passes alone do not establish readiness.

Run [contributor checks](../../CONTRIBUTING.md), build both modes and run relevant
[synthetic browser checks](browser-support.md) for changed app behavior. Check
the final staged tree for private artifacts. For a configured installation,
follow [hosting verification](local-hosting.md) and its private operator notes.
Publishing source does not update a running service or authorize a new deployment.

## GitHub Pages

The [Pages workflow](../../.github/workflows/pages.yml) builds the browser-only edition into
`dist/pages/` and tests that directory at a project subpath on pull requests and pushes to
`main`. A manual run on `main` also uploads the tested directory as a Pages artifact.
While the repository is private, this provides a release rehearsal without enabling Pages.

After the maintainer approves the source and history for publication:

1. Use a dedicated origin for financial data. Other Pages projects at the same
   `<owner>.github.io` share its browser storage boundary. Use a verified dedicated
   custom domain or [a GitHub organization reserved for Tillpool](#dedicated-github-pages-address).
   Choose the final address before entering records. Moving to another origin
   requires an encrypted export/restore.
2. In the publishing repository, select **Settings → Pages → Build and deployment → Source → GitHub Actions**.
   Set the custom domain and enforce HTTPS if applicable.
3. In **Actions → Publish GitHub Pages → Run workflow**, choose **main** and select **Deploy the tested artifact to the public Pages site**. Leave it unchecked for an artifact-only rehearsal.
   The deployment job receives Pages and OIDC permissions only after the artifact check passes.
   Its environment URL is the published address. Repeat a manual run to release updates.
4. Open that URL with a disposable browser profile, create a synthetic workspace,
   and check Settings for **App files cached for offline use**. Disconnect, close the
   tab and reopen the bookmarked URL. Verify a previously unopened tool and the saved
   workspace. For an update, reconnect, close other Tillpool tabs and use **Check for app updates** and **Update app**.

For a local rehearsal with the pinned Node version:

```sh
npm ci
npm run build:pages
npx --no-install playwright install chromium firefox
npm run test:pages
```

The first visit downloads the UI, document workers, fonts and English OCR data.
Updates reuse identical cached files and verify every new download against the
build. An incomplete update leaves the active offline version usable.
The browser rehearsal checks that requests stay on the static origin and carry
no cookies. A browser request for the service worker script can include a
referrer containing only a known static URL on that origin. The rehearsal also
downloads an encrypted recovery bundle while offline, restores it in a separate
profile and compares the ledger and original attachment with the source. Both
profiles must cache the app while online first.

Pages serves static files and logs visitor IP addresses. Tillpool stores records
in the browser, generates fragment links for record selections and sets a
no-referrer policy on the app page. An explicitly shared link can disclose its
fragment to the recipient. Keep the browser profile and independent encrypted
backups. Clearing site data removes the local workspace and its offline cache.
See [GitHub's Pages data collection](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection)
and [custom workflow setup](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

### Dedicated GitHub Pages address

A [free GitHub organization](https://docs.github.com/en/organizations/collaborating-with-groups-in-organizations/creating-a-new-organization-from-scratch)
reserved for Tillpool can host the browser edition without a custom domain.
Fork the source repository into that organization and name the public fork
`<organization>.github.io` to publish at `https://<organization>.github.io/`.
Keep other Pages sites off that origin. Issues and source development can stay
in the upstream repository. [GitHub's organization site setup](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)
describes the repository naming and visibility requirements.

Enable Actions on the fork and select GitHub Actions as its Pages source.
Sync the fork's `main` from upstream for each release. Confirm that the two
`main` branches point to the reviewed release commit, then dispatch the Pages
workflow in the fork with deployment selected. It tests and deploys the build
from that commit using the fork's Actions permissions. Use the upstream workflow
for artifact-only rehearsals. Verify the HTTPS address and offline behavior at
the organization site's root before sharing it.
