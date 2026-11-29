# Host agent setup

Tillpool uses the agent installed on the machine running its backend. The server
uses its host's agent; the [desktop app](desktop.md) uses these Node adapters
with an agent installed for its operating-system account. The browser-only edition supports offline OCR
but cannot spawn a CLI.

## Configure one runner

1. Provision Codex **0.163.0+** or OpenCode **1.19.0+** for the same operating-system
   account that runs Tillpool, using the runner's installer.
   Tillpool does not install or upgrade agents.
2. Authenticate and configure the provider/model under that account using the
   runner's own workflow. Local LLM endpoints and remote providers belong here,
   not in the ledger. A local executable can still call a remote provider.
3. Unlock Tillpool and open **Settings → AI & Secretary → Document analysis**.
   Select one runner and optionally enter an existing Codex profile, then
   **Save & check runner**. After selecting a runner, defaults are ready to use. Expand **Models by task &
   advanced settings** to choose default or per-task models and reasoning.
   The check verifies the executable/version without sending source text to a
   model. A document job also checks policy and provider compatibility.
4. Open an inbox item, **Read documents**, inspect **Source text**, then optionally
   **Ask host agent**. An item containing only notes needs no extraction job.
   Select findings and explicitly save the normal entry form after reviewing it.

Runner processes require a resolved absolute executable path.
Runner discovery searches the service's absolute PATH directories and common
per-user locations (`~/.local/bin`, `~/.opencode/bin`, `~/.cargo/bin`). systemd
services may have a different PATH/configuration from a terminal. For another
location, stop the service and add administrator-only overrides to the private
`<data>/analysis-settings.json`, preserving the saved settings:

```json
{
  "settings": {
    "runner": "codex",
    "model": "",
    "profile": "",
    "reasoning": "",
    "tasks": {
      "review": { "mode": "default", "model": "", "reasoning": "" },
      "secretary": { "mode": "economy", "model": "", "reasoning": "" },
      "long-document": { "mode": "economy", "model": "", "reasoning": "" },
      "permission-generation": { "mode": "recommended", "model": "", "reasoning": "" },
      "approval": { "mode": "recommended", "model": "", "reasoning": "" }
    }
  },
  "executables": {
    "codex": "/absolute/path/to/codex",
    "opencode": "/absolute/path/to/opencode"
  }
}
```

Restart Tillpool after editing this file. Protect it as mode 0600 and its data
directory as 0700. Invalid configuration fails startup visibly. The HTTP settings
API cannot change executable paths or add command arguments. No provider key is
accepted or exported by Tillpool; keep credentials in the agent's own storage.
The default runner is Disabled until explicitly selected.

## Models and reasoning by task

**Settings → AI & Secretary → Document analysis → Models by task & advanced settings** provides a default model plus
five policies:

| Use case | Initial policy | When it applies |
| --- | --- | --- |
| Manual document review | Use default model | An ordinary **Ask host agent** request |
| AI Secretary | Automatic economy | Unattended classification and draft/template preparation |
| Long documents | Automatic economy | At least 16,000 source characters across notes and extracted documents, for either workflow |
| Permission suggestions | Recommended GPT-6.1 Sol | Deriving starting access from standalone task instructions |
| Action approvals | Recommended GPT-6.1 Sol | Independently reviewing exact actions and follow-up access |

Long-document routing takes precedence for document reading/classification; permission
suggestions and action approvals retain their own policies regardless of context size. This character
threshold is a simple size estimate, not a token count or billable usage meter.
OCR and literal template matches do not invoke a model. You can change each task
to **Use default model** or **Choose a specific model**, including a local model.
A task can also override the default reasoning setting.

Automatic economy selects the exact GPT-6 Luna ID advertised by the installed
client. For OpenCode it favors the provider of an explicit default model, then
a unique matching ID or the canonical `openai/gpt-6-luna` entry. It does not guess
IDs, choose between other ambiguous providers, or rank the catalog by live price.
Luna is the initial recommendation for cost-sensitive, high-volume processing;
see the [official model documentation](https://developers.openai.com/api/docs/models/gpt-6-luna).
Provider availability and actual charges depend on the host account.

Recommended GPT-6.1 Sol resolves the exact `gpt-6.1-sol` ID advertised by the
installed client, using the same provider disambiguation as economy routing. Each
permission stage is a fresh restricted JSON call, with no shell, posting tools or
separate provider integration. It shares the installation-selected runner with
the task worker. See [Secretary permission modes](ai-secretary.md#standalone-instruction-tasks).

Recommended reasoning for **AI Secretary**, **Permission suggestions** and
**Action approvals** prefers **high**, then **medium**,
then **very high (`xhigh`)** among the model's advertised settings. Manual review
and the separate long-document policy prefer medium, then high, then xhigh.
Explicit task/global overrides keep their configured effect. When metadata is
unavailable, Codex and recognized Luna IDs use high for Secretary work and medium
otherwise; other clients/models retain their runner default. Models advertising
none of these preferred levels retain their
runner default. Low, max and other advertised levels remain explicit choices.
Codex receives `model_reasoning_effort`; OpenCode receives its `--variant` option.
Custom OpenCode variants are supported. See the
[Codex configuration reference](https://developers.openai.com/codex/config-reference/)
and [OpenCode CLI](https://opencode.ai/docs/cli/).

The Secretary prompt defines separate outcomes and distinguishes household notes
from attachment instructions. Clear task/constraint/output definitions are the
primary quality control; effort is an additional tuning setting, consistent with
[OpenAI reasoning guidance](https://developers.openai.com/api/docs/guides/reasoning#advice-on-prompting).

If automatic economy cannot resolve Luna, or recommended routing cannot resolve
GPT-6.1 Sol, the job stops **before inference** and
asks you to configure that task. A failed provider call never retries with a more
expensive model. Choose an available provider/local model or explicitly select
**Use default model**, save, then queue the item again. An executable/version check
does not establish provider authentication or model access.

The selectors load model IDs, names and supported reasoning levels from the
installed client, including host-configured models. Codex uses the app-server
`initialize` / `initialized` handshake and paginated `model/list` under the chosen
profile. Hidden and non-text models are excluded. OpenCode uses
`models --pure --verbose` and preserves `provider/model` IDs. Raw provider options,
headers, credentials and runner output are never returned by the catalog API.
See the [Codex app-server protocol](https://learn.chatgpt.com/docs/app-server#list-models-modellist).

Changing the runner/profile reloads the list; profile typing is debounced.
**Refresh models** asks the client again. These authenticated requests do not save
settings, invoke a model or attach household documents. Discovery uses the same
service account and administrator executable override as analysis. Automatic
routing reuses a successful catalog for up to five minutes; settings changes clear
that cache. Discovery is limited to 1,000 models, bounded output and subprocess
deadlines. Duplicate requests share one operation; at most two distinct catalogs
load concurrently, and shutdown cancels them.

**Host default** saves an empty model override and follows the runner configuration.
An override absent from the list remains selectable. **Use a custom model ID**
supports unlisted host models when discovery fails. Switching runners resets model,
profile, reasoning and task drafts to their initial policies. Settings require
explicit `reasoning` and all five task policies, each with `mode`, `model` and
`reasoning`; empty strings select the documented automatic/host behavior. Missing
policies are rejected. The shared default factory initializes new settings;
runtime loading does not convert settings from earlier releases.

Settings cannot change while jobs are running or queued. Each admitted job keeps
its own settings snapshot. Job details and Secretary reports record the requested
model, reasoning, routing policy and source size; they do not claim that the
provider confirmed billing or its internal model identity.

Verified October 19, 2026: live installed Codex 0.163.0 and OpenCode 1.19.3 catalogs
advertise Luna and reasoning levels without inference. Synthetic tests cover both
adapters, routing, explicit local-model overrides, CLI effort arguments, failed
selection without inference, and persistence across restart. Browser verification
uses an isolated household and stub runner; live records/settings are untouched.
The rendered checks confirmed a saved local-model/medium Secretary policy after
reload, model/effort provenance in its report, template processing with no model
call, and a 21,098-character manual review selecting Luna/medium. Settings fit
320 px and 390 px viewports without horizontal overflow. Locked settings now
recover after unlocking through a fragment access link.

## Analysis restrictions

The app spawns fixed argument arrays without a shell, in an empty private
working directory. It sends only the selected item's bounded notes and extracted
text. Originals, other inbox items, the ledger, backups and service access key
are not attached. Sources are described as untrusted data. All findings undergo
strict application validation with exact evidence checks and remain suggestions.

Codex uses non-interactive `exec`, a schema-constrained final response, ephemeral
sessions and a read-only sandbox. App overrides disable command tools, hooks,
plugins, apps, browser/computer tools, image tools, memory, skill discovery and
delegation. It enumerates inherited MCP servers, explicitly disables each and
checks the resulting list before sending source text. An MCP name that cannot
be safely represented as a config override causes a visible failure. Provider,
model and authentication defaults remain host-owned; a dedicated Codex profile
can select another provider. No dangerous approval/sandbox bypass is used.

OpenCode uses `run --format json --pure` with a dedicated no-tools agent. It
inspects resolved host config privately, disables inherited MCP servers, denies
every known permission and the wildcard, and verifies the resulting policy before
sending source text. External plugins and autoupdate are disabled for the run.
Its JSON events contain text, not a schema guarantee: Tillpool parses and validates
the returned JSON. The adapter does not use `--auto`, resume a session or attach to
a remote agent server. OpenCode may retain its own local session history.

These are application/runner restrictions, not isolation from a malicious host
administrator, modified CLI, same-account process or future incompatible runner.
The installed configuration and credentials are trusted. Use a dedicated service
account or VM and operating-system memory/CPU controls for a stronger boundary.
Managed runner policies that conflict with these restrictions should be resolved
by the administrator; the app fails rather than bypassing them. CLI upgrades
should rerun the synthetic compatibility smoke.

## Limits, persistence and troubleshooting

Jobs run serially, with four running/queued jobs maximum. Each OCR file has a
two-minute deadline, each model invocation three minutes, and each complete job
five minutes including setup. POSIX cancellation kills the process group;
it cannot guarantee cancellation of a provider request already accepted remotely.
The app never retries provider calls automatically. Interrupted jobs stay
interrupted after a restart; start another job to retry.

`analysis.sqlite` holds private derived text/results, at most 30 jobs for seven
days. Results require the active workspace and exact inbox snapshot. Unfinished
jobs for an edited item remain visible as progress metadata and can be cancelled
after reopening or reloading the item. Cancel them before starting replacement
analysis; cancellation never returns findings. Another workspace cannot inspect
or cancel them. Expired results can be recreated. It and `analysis-settings.json`
are excluded from recovery bundles; original documents and saved reviewed proposals
remain recoverable.
Runner logs/session history and provider retention have their own policies.

- **Could not start:** check the executable override, service account and execute
  permission. Avoid shell aliases; select a real executable.
- **Policy/configuration rejected:** use a compatible CLI and a dedicated host
  profile without conflicting integrations. Do not relax app restrictions.
- **Runner/API error:** verify authentication, available model/provider and endpoint
  access from the service account. An executable/version check is not a provider
  authentication check. Raw CLI output is not exposed in job errors because it
  can contain credentials or source text.
- **Invalid JSON/evidence:** try a compatible structured-output model or review
  manually. No invalid fields are accepted as accounting entries.
- **Earlier source/workspace:** reopen the current inbox item and read it again.
- **Reading limit/unreadable source:** keep the full original, upload a smaller or
  clearer copy for reading, or paste relevant text into notes.

Both adapters have stub tests for their protocols and restrictions. A passing
version/policy check does not verify provider access. After configuring a runner,
use synthetic receipt text to verify provider authentication and structured output
under the same operating-system account and service restrictions as Tillpool.
A provider API error requires checking that runner's provider/model configuration;
do not use household documents to troubleshoot it.

## Scheduled Secretary work

The [AI Secretary](ai-secretary.md) reuses this installation-selected runner and the Secretary/long-document model policies. It is disabled by default and has separate scheduling controls in the inbox. Secretary requests add current book/category/member metadata and a partial draft to the selected source text. The runner returns validated filing/skip/trash decisions and optional literal templates; the app applies inbox changes and prepared drafts, while financial transactions retain their normal review-and-save flow. The CLI keeps the same tool restrictions.
