import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentModelId, type AgentModelCatalog, type AgentModel } from "../shared/analysis.js";
import { probeRunner, runnerExecutable, type RunnerConfig } from "./agent-runner.js";
import { runProcess } from "./analysis-process.js";

const invalidCatalog = () =>
  new Error(
    "The runner returned an unrecognized model list. Check its version and try refreshing.",
  );
const MAX_MODELS = 1000;

/** Query host-owned catalogs only. No thread, inference request or document is sent. */
export async function listRunnerModels(
  config: RunnerConfig,
  signal?: AbortSignal,
): Promise<AgentModelCatalog> {
  const { runner, profile } = config.settings;
  const catalog: AgentModelCatalog = { runner, profile, models: [] };
  if (runner === "disabled") return catalog;
  const directory = await mkdtemp(join(tmpdir(), "tillpool-models-"));
  try {
    await probeRunner(config, signal);
    const executable = runnerExecutable(config);
    const models = new Map<string, AgentModel>();
    const add = (id: unknown, name?: unknown, efforts?: unknown) => {
      if (!isAgentModelId(id)) return;
      const label =
        typeof name === "string" &&
        name.trim() &&
        name.length <= 200 &&
        ![...name].some(
          (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        )
          ? name.trim()
          : id;
      const reasoningEfforts = Array.isArray(efforts)
        ? [
            ...new Set(
              efforts.filter(
                (v): v is string =>
                  typeof v === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(v),
              ),
            ),
          ].slice(0, 30)
        : undefined;
      models.set(id, { id, name: label, ...(reasoningEfforts ? { reasoningEfforts } : {}) });
      if (models.size > MAX_MODELS) throw invalidCatalog();
    };
    if (runner === "opencode") {
      const output = await runProcess(executable, ["models", "--pure", "--verbose"], {
        cwd: directory,
        env: {
          ...process.env,
          OPENCODE_DISABLE_AUTOUPDATE: "true",
          OPENCODE_DISABLE_EXTERNAL_PLUGINS: "true",
          NO_COLOR: "1",
        },
        signal,
        timeoutMs: 20000,
        maxBytes: 8000000,
      });
      let current = "",
        metadata = "";
      for (const line of output.split(/\r?\n/)) {
        if (metadata || line === "{") {
          metadata += line + "\n";
          if (line === "}") {
            let model;
            try {
              model = JSON.parse(metadata);
            } catch {
              throw invalidCatalog();
            }
            if (!model || typeof model !== "object" || Array.isArray(model) || !current)
              throw invalidCatalog();
            if (
              model.capabilities?.input?.text !== false &&
              model.capabilities?.output?.text !== false
            )
              add(current, model.name, model.variants ? Object.keys(model.variants) : []);
            else models.delete(current);
            metadata = "";
          }
        } else if (line.includes("/") && isAgentModelId(line.trim())) {
          current = line.trim();
          add(current);
        }
      }
      if (metadata) throw invalidCatalog();
    } else {
      let pending = "",
        requestId = 1,
        initialized = false,
        done = false;
      const cursors = new Set<string>();
      const message = (value: unknown) => JSON.stringify(value) + "\n";
      await runProcess(
        executable,
        [
          "app-server",
          "--listen",
          "stdio://",
          ...(profile ? ["--profile", profile] : []),
          "--disable",
          "plugins",
          "--disable",
          "hooks",
        ],
        {
          cwd: directory,
          signal,
          timeoutMs: 20000,
          maxBytes: 1024000,
          input: message({
            id: 1,
            method: "initialize",
            params: { clientInfo: { name: "tillpool", version: "0.1.0" } },
          }),
          onStdout(chunk, send) {
            pending += chunk;
            while (pending.includes("\n")) {
              const end = pending.indexOf("\n"),
                line = pending.slice(0, end).trim();
              pending = pending.slice(end + 1);
              if (!line) continue;
              let response: {
                id?: number;
                method?: string;
                error?: unknown;
                result?: { data?: unknown; nextCursor?: unknown };
              };
              try {
                response = JSON.parse(line);
              } catch {
                throw invalidCatalog();
              }
              if (!response || typeof response !== "object") throw invalidCatalog();
              if (response.method) {
                if (response.id !== undefined) throw invalidCatalog();
                continue;
              }
              if (
                response.id !== requestId ||
                response.error ||
                !response.result ||
                typeof response.result !== "object" ||
                Array.isArray(response.result)
              )
                throw invalidCatalog();
              if (!initialized) {
                initialized = true;
                send(message({ method: "initialized", params: {} }));
              } else {
                if (!Array.isArray(response.result.data)) throw invalidCatalog();
                for (const model of response.result.data) {
                  if (!model || typeof model !== "object") throw invalidCatalog();
                  if (
                    !model.hidden &&
                    (!Array.isArray(model.inputModalities) ||
                      model.inputModalities.includes("text"))
                  )
                    add(
                      model.model,
                      model.displayName,
                      Array.isArray(model.supportedReasoningEfforts)
                        ? model.supportedReasoningEfforts.map(
                            (effort: { reasoningEffort?: unknown }) => effort?.reasoningEffort,
                          )
                        : undefined,
                    );
                }
                const cursor = response.result.nextCursor;
                if (cursor === null || cursor === undefined) {
                  done = true;
                  return true;
                }
                if (
                  typeof cursor !== "string" ||
                  !cursor ||
                  cursor.length > 2000 ||
                  cursors.has(cursor) ||
                  cursors.size >= 9
                )
                  throw invalidCatalog();
                cursors.add(cursor);
              }
              send(
                message({
                  id: ++requestId,
                  method: "model/list",
                  params: {
                    limit: 100,
                    includeHidden: false,
                    ...(response.result.nextCursor ? { cursor: response.result.nextCursor } : {}),
                  },
                }),
              );
            }
            return false;
          },
        },
      );
      if (!done) throw invalidCatalog();
    }
    catalog.models = [...models.values()];
    return catalog;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
