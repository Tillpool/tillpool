# Visual identity and interface conventions

Tillpool uses an aquatic identity: a fish with a prominent fin, ocean and
coastal colors, and restrained vector illustrations. The reference to finances
stays in the product name. Interface wording describes tasks and financial facts;
avoid slogans, marketing copy, nautical metaphors for actions, or reassuring
claims about a user's financial position. Friendliness comes from clear
hierarchy, readable controls, spacing, and predictable behavior.

## Source artwork

- `assets/icon.svg` is the editable application mark. `public/icon.svg` is its
  identical favicon copy; update both together. The mark uses paths and shapes,
  without font dependencies.
- `assets/illustrations/quiet-water.svg` supplies the fish, plants, and water in
  the Overview illustration. `ledger.tsx` composes it with a single small coral
  specimen along the seabed, using an SVG image layer for each source asset.
- `assets/illustrations/honeycomb-coral.svg` is that coral specimen. A rounded,
  irregular colony outline encloses connected corallites with pale shared walls,
  fine radial septa, and small recessed mouths. Muted terracotta, sand highlights,
  and shading give the colony depth. Keep it as a secondary detail in Overview;
  navigation, the tool directory, and empty states have no coral colonies.
- `assets/illustrations/paper-boat.svg` illustrates empty document and activity
  views with a boat and a small fish. Empty-state text still
  identifies the view and next action.
- The mascot uses a coral dorsal fin with a broad base and visible rays, a gold
  body, and blue tail and lower fins. Its silhouette stays consistent between
  the mark and the small empty-state illustration. The Overview scene has three
  distinct fish: a striped blue reef fish, a round gold fish facing left, and a
  small coral minnow. Gulls have paired swept wings meeting at a visible body;
  standalone horizontal marks are omitted from the water. Water layers share
  their side and bottom edges. Plant leaves join the stem at its curve endpoints,
  and stems end within their ground shadows.
- `src/web/ui.tsx` contains the shared 24-unit line icons. Use round caps and
  joins with a consistent 1.7-unit stroke. Financial concepts keep distinct
  symbols; expense, income, transfer, refund, and download are separate icons.
  A folder symbol identifies the Workspace navigation group.

## Visual landmarks

Every destination repeats its navigation symbol in a rounded square marker beside
its page title and in the All tools results. `PageTitle` and `PageLandmark` in
`src/web/ui.tsx` read the destination from the route registry; `landmarks.css`
controls the shared shape and responsive size. The Secretary view uses its own
symbol within the Inbox destination. Arrival markers stay visible on small
screens, even when the larger Overview illustration is hidden.

Planning and account markers use seafoam, business tools use sand, income uses
seafoam, and expenses and the Inbox use coral. Other destinations use ocean
blue. Labels and distinct symbols carry the meaning; color is supplementary.
These colors identify destinations rather than financial status.

Navigation groups pair Money with an account symbol, Planning with a leaf,
Businesses with a briefcase, and Workspace with a folder. Settings
sections and import/export views have their own symbols. Selected headings in
Overview, initial setup, Workspace, and Employment repeat familiar task icons
to break up longer pages. Keep these markers beside headings and controls;
leave input fields, accounting tables, and amounts on quiet surfaces.

All artwork is project-authored SVG. There are no bitmap assets, icon-font or
remote font dependencies. SVG files remain editable in Inkscape and other
vector editors. Vite bundles imported artwork with the browser assets, so both
hosted and offline browser builds include it. Decorative artwork uses empty
alternative text; the brand link and action labels supply accessible names.

## Colors and components

`src/web/tokens.css` defines the shared palette. New screens should reuse its
paired surface and text colors rather than introducing unrelated shades.

| Role | Colors |
| --- | --- |
| Navigation and general actions | Deep ocean blue, blue buttons and links |
| Active navigation | Sand surface, dark blue text, muted sand edge |
| Income summaries | Seafoam surface and dark green text |
| Expense summaries | Pale coral surface and dark terracotta text |
| Net amounts and general summaries | Pale ocean blue and dark blue text |
| Attention and document capture | Sand and restrained sunrise/coral highlights |
| Canvas and records | Warm sand paper and near-white surfaces |

Sunrise/sunset gradients belong in the vector sun. App and tool-directory headers
use quiet solid surfaces, and the financial snapshot has a muted blue-gray rule.
Keep data tables and input fields on quiet solid surfaces.
Coral identifies expense or document areas; it does not itself mean an error.
Existing warnings and errors retain their explicit labels and stronger state
colors. Summary colors identify the metric, not whether its value is favorable.
Do not rely on color alone to identify an action, status, financial sign or
selection. Keep text contrast readable against both ends of a header gradient.

Use rounded panels and controls without turning every fact into a separate
card. Group related facts, keep detailed accounting and automation controls
behind explicit sections, and retain exact amounts and explanatory labels.
Primary controls must have visible focus; narrow layouts retain at least
44-pixel action targets. Respect reduced motion and avoid decorative animation.
Keyboard focus uses a two-pixel outline following the control's shape. Keep base
button styling when a control is selected; selection changes its surface, border,
and text, while focus identifies the current keyboard target. Media views retain
the same rounded button shape and padding in every state, with seafoam selection
and separate count badges. Destructive media controls use the shared button shape
with terracotta text and a pale coral surface.

The Share page dialog uses a single heading, compact link field, and primary copy
action. Optional service access sits in its own disclosure, with a full-access
explanation, key field, and spaced show/copy controls. Copy feedback and manual
fallback fields stay with their action. Its header stays visible above a scrolling
body on short screens. `src/web/share.css` owns this dialog's layout.

## Navigation and Overview

Overview, Inbox, Transactions, and Accounts form the everyday navigation. Other
tools are available in collapsed desktop groups or the All tools dialog, with
optional category and text filtering. Settings remains directly accessible
on desktop and in the tool dialog on smaller screens. Existing URLs, native
link actions, browser history, and scoped links continue to work.

Overview presents its entry actions, financial snapshot, quick inbox capture,
and items needing attention before the book balances and recent activity.
The illustration is a small accent beside the main actions and is omitted on
narrow screens to prioritize the controls. Empty-state illustrations are smaller
than the overview scene and leave the next action and explanation in focus.
Book/date filters and the inclusion explanation stay next to the snapshot.
Filtered totals and exports continue to use the complete underlying records.
