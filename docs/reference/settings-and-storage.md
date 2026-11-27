# Settings and browser storage

[Settings](../../src/web/settings.tsx) is available before workspace setup and service unlock. Preferences choose the default business for new income/expense/transfer forms, ledger book/date defaults, and standard or larger table spacing. Changes save automatically; resetting preferences leaves financial records untouched. Overview defaults apply on reopening Overview; existing drafts and active filters are not rewritten by another tab's preference changes.

Settings has three linkable sections: **General** (preferences and browser app
updates), **Storage & backups** (record protection, document location and media
management), and **AI & Secretary** (the global Secretary toggle, OCR information
and host-agent/model configuration). General opens by default. Switching
sections, including Back/Forward, retains unfinished configuration fields while
Settings stays open; leaving Settings or reloading discards unsaved fields.
Document directories still change only after the explicit copy-and-verify action.
When enabled, **Open Secretary** leads to its dedicated session/schedule/task view;
those processing controls are no longer duplicated in Settings. A pending browser
app update is indicated on General even when another section is selected.

[Preferences](../../src/web/preferences.ts) use separate, versioned localStorage keys for service and browser modes. They stay with this browser/profile/origin, outside the financial schema and encrypted backups. Other tabs receive preference changes through storage events. Malformed/unsupported preferences fall back to defaults; blocked writes apply to the current tab with a visible warning. No dependencies or record migration were added.

[Deletion protection](../../src/web/browser-protection.ts) wraps `persisted()`/`persist()` with distinct granted, declined, unsupported, and unavailable states. A declined request is neutral: normal IndexedDB saves still work. Protection reduces automatic eviction; manual clearing and temporary/private profiles remain separate concerns. [Local primary-source references](../research/2026-10-12-browser-storage.md).

[Offline status and updates](../../src/web/offline.ts) follow the service worker lifecycle, including unavailable caching, installation, and waiting updates. Settings can check for updates and explicitly activate a waiting worker. A failed network check does not switch storage modes. Service mode explains server storage and omits browser protection/update controls.

Verified on October 13, 2026: 61 automated tests, including malformed/blocked preference storage, mode isolation, reset, dynamic calendar-year defaults, and all protection outcomes. T3 collaborative preview on a synthetic isolated service tested declined protection, all preferences and form defaults, reloads, service unlock/settings, backup navigation, 375px mobile layout, and manual update activation to changed asset hashes. With the staging upstream stopped (gateway 502), local settings still saved/reloaded and made no financial API requests; this is cached offline coverage, not a disconnected network or a Brave compatibility claim. Preference reset and app update left revision 2 and the financial snapshot SHA-256 unchanged (`f1093b3b17901f5d1abee9319cc06c7df3e99f58afabda2f180d53c75489c7bf`).

## Document analysis

Under **AI & Secretary**, Document analysis describes built-in English OCR, PDF reading and their limits.
The unlocked server allows selecting one installed Codex/OpenCode runner, an
optional model override from the selected client's model catalog and a Codex
profile. **Host default** follows the host configuration. **Refresh models**
reloads the catalog; missing saved IDs are preserved, with a custom-ID fallback.
Discovery does not save settings or start inference. **Save & check runner** probes the
executable/version without calling a model; provider authentication remains
host-owned. These installation settings persist server-side, separately from
per-browser preferences and financial backups. Executable overrides are
administrator-file settings only. [Setup and restrictions](host-agent-setup.md).

The browser edition explains local OCR and cached offline assets, and offers no
CLI controls. A dedicated document worker supports cancellation independently of
OCR engine promises. Synthetic checks verified cancellation/retry and actual
image/mixed-PDF reading after the staging service was stopped; no network OCR
provider or financial API was required.

Page links preserve the selected overview book and applied dates. Use **Share page**
to copy a bookmarkable view, or include service access using a fragment key.
[Link formats, access behavior and browser history](links-and-navigation.md).
