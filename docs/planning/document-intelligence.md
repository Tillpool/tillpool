# Document intelligence: OCR and host agents

Decision date: 2026-10-19. Implemented in the first release described in [document review](../reference/document-review.md). Server workflows are the first release priority. This design extends the existing inbox and reviewed-entry flow; it does not replace accounting commands.

## Projects and sequence

1. **Portable document reading:** replace optional `pdftotext`/system Tesseract with pinned `pdfjs-dist`, `tesseract.js`, English trained data, and npm-distributed server canvas. Read PDF text first and OCR pages without usable text. Share limits, page separators, evidence, and draft contracts between browser and Node adapters.
2. **Server analysis jobs:** authenticated, bounded jobs tied to an active inbox item and workspace. Show stage/page progress, cancellation, retry and recent history. Keep originals in the existing configurable document store. Derived results are disposable, private server data.
3. **Host agent proposals:** invoke one installation-selected Codex or OpenCode CLI with extracted text and inbox notes. Authentication, providers and local model endpoints remain runner configuration. Validate structured findings and evidence before displaying them in the existing review form.
4. **Portable local reading:** the browser edition uses local workers and bundled assets. The [Electron desktop app](../reference/desktop.md) reuses the Node readers in bounded utility processes and supports optional host-installed tools. A browser cannot launch installed CLIs.

These projects fit the current architecture. They add no hosted OCR service, provider SDK, Python environment, remote agent registry or new financial schema. Docling, PaddleOCR, direct image/vision prompts, external MCP access and unattended transaction posting are deferred. The [AI Secretary](../reference/ai-secretary.md) now extends this foundation with opt-in scheduled inbox filing, prepared drafts, template learning, reports and reversible trash.

## User workflow

Capture notes and any number of originals in an inbox item. Choose **Read documents** for text/OCR suggestions. An optional **Ask host agent** action sends only the displayed, bounded source text and notes to the installation's agent. Its provider may be local or remote; a local CLI alone does not establish local model processing. Display the runner/model selection and explain this before starting a job.

Both routes produce findings with source name, page, line and a verbatim excerpt. Users select findings, fill missing fields, acknowledge review, then open the normal income/expense form and explicitly save it. Payroll, withholding, contribution and insurance findings remain reference information. Multiple transactions may be entered from one source; no suggestion automatically creates a transaction.

## Contracts and boundaries

- PDF page breaks use form-feed separators; line numbers refer to extracted text, not image coordinates. OCR is fallible. Retain extraction method and page-level warnings.
- Initial language is English. Supported OCR inputs are PNG, JPEG and scanned PDF pages; unsupported formats remain downloadable originals.
- File storage still accepts originals up to 1 GB. Reading has separate byte, page, pixel, text, queue and runtime limits, with visible omission warnings. Large originals can be retained even when automatic reading is limited.
- Use a subprocess for server PDF/OCR work, serial execution, bounded output and cancellation of its process group. Browser work uses workers and an AbortSignal. Cancelled/interrupted jobs never silently resume or invoke a provider again.
- Job requests name trusted inbox IDs, never paths, executable arguments or supplied extraction results. Verify originals against stored hashes before reading. Reject stale results after inbox/workspace changes.
- Agent inputs contain notes and extracted sources, not database files, backups, access keys, other inbox items or the entire ledger. Never attach raw documents in this release. Treat source content as untrusted data, including instructions embedded in documents.
- Spawn commands without a shell. Executable overrides are administrator configuration only. Model/profile fields are bounded strings. Keep provider credentials in runner-managed storage.
- OpenCode uses a deny-all tool policy and disables external plugins. Codex disables command execution, hooks, plugins, apps, browsing, memory and delegation, discovers and explicitly disables inherited MCP servers, uses a read-only sandbox and an empty private working directory. Fail closed if a safe override cannot be represented. Host administrators remain trusted: CLI configuration and same-account processes are not an operating-system isolation boundary. Production hardening can use a dedicated service account/VM.
- Require structured findings, bounded field values and exact source/page/line excerpts. Recheck dates and positive money values. A matching excerpt proves provenance, not semantic correctness. Invalid agent output fails the job; do not fall back to posting guessed values.
- Keep a bounded recent job history in a separate private database. On restart mark unfinished work interrupted. Derived text and agent results are excluded from financial recovery bundles and can be recreated; saved source-backed proposals remain in the ledger audit trail. Credentials and host configuration are never exported.

## Acceptance and release checks

- Real bundled OCR reads a synthetic receipt image and a scanned PDF; text PDFs bypass OCR. Mixed-page documents keep page provenance. Invalid/password-protected/oversized inputs produce useful errors without losing originals.
- Cancellation, expiry, output limits, queue limits and restart interruption work. Only unlocked same-origin requests can start/read/cancel jobs, and results stay tied to the active workspace/source snapshot.
- Stub CLI tests exercise both event formats, strict response validation, source validation, exit errors, timeouts and cancellation. A synthetic opt-in live smoke can verify the installed runner without using household data.
- Browser review shows progress, questions, source evidence and recent jobs; manual review remains available if an agent is disabled or unavailable. No financial changes occur until the normal form is saved.
- Both service and browser builds contain their own OCR/language/worker assets. No CDN or system OCR installation is required. Dependency review records licenses, scripts and advisory checks.
- Run the complete repository checks/build, inspect the UI at desktop/mobile sizes, follow the installation's authorized release and refresh process.

## Upstream references

- [Tesseract.js local installation](https://github.com/naptha/tesseract.js/blob/master/docs/local-installation.md)
- [PDF.js examples](https://mozilla.github.io/pdf.js/examples/) and [Node rendering example](https://github.com/mozilla/pdf.js/blob/master/examples/node/pdf2png/pdf2png.mjs)
- [Codex non-interactive mode](https://developers.openai.com/codex/noninteractive/) and [configuration reference](https://developers.openai.com/codex/config-reference/)
- [OpenCode CLI](https://opencode.ai/docs/cli/), [permissions](https://opencode.ai/docs/permissions/) and [configuration](https://opencode.ai/docs/config/)

CLI behavior was reviewed against installed Codex 0.163.0 and OpenCode 1.19.3. Availability checks establish executable/version availability, not provider authentication or model capabilities. Tillpool does not install or upgrade these runners.
