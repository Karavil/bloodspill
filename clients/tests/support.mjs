import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

export const CLIENTS = fileURLToPath(new URL("..", import.meta.url));
export const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Set BLOODSPILL_TEST_BIN to run every test against a real bloodspill binary. */
export const BINARY =
  process.env.BLOODSPILL_TEST_BIN ?? fileURLToPath(new URL("fixtures/stub-bloodspill.mjs", import.meta.url));

/** Built at run time, so no file holds a token-shaped literal. */
export const TOKEN = "ghp_" + "a1Bx9Zk3Qw7Lm2Rt8Vn4".repeat(2).slice(0, 36);
export const REDACTED = /\[REDACTED:[^\]]+\]/;

export function makeTemporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "bloodspill-clients-"));
  after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

for (const name of Object.keys(process.env)) {
  if (/^(?:BLOODSPILL_(?!TEST_BIN)|CAPY_UNHIDE_SECRETS)/.test(name)) delete process.env[name];
}
process.env.BLOODSPILL_BIN = BINARY;

export function run(command, args, { input, env, cwd } = {}) {
  const result = spawnSync(command, args, { input, cwd, env: { ...process.env, ...env }, encoding: "utf8" });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export const hasProgram = (name) => run("sh", ["-c", 'command -v "$1"', "sh", name]).status === 0;

/** Every hook that hooks.json declares for a tool, as the client would start it. */
export function runHooks(plugin, eventName, event, env = {}) {
  const { hooks } = JSON.parse(readFileSync(join(plugin, "hooks/hooks.json"), "utf8"));
  const name = event.tool_name ?? "";
  return (hooks[eventName] ?? [])
    .filter(({ matcher }) => matcher === undefined || new RegExp(matcher).test(name))
    .flatMap((group) => group.hooks)
    .map(({ command, args }) => {
      const fill = (text) => text.replaceAll("${CLAUDE_PLUGIN_ROOT}", plugin);
      const [program, programArgs] = args ? [fill(command), args.map(fill)] : ["sh", ["-c", command]];
      const input = JSON.stringify({ hook_event_name: eventName, ...event });
      const result = run(program, programArgs, { input, env: { PLUGIN_ROOT: plugin, ...env } });
      return { ...result, output: result.stdout.trim() === "" ? undefined : JSON.parse(result.stdout) };
    });
}

/** Redacted only when a setting turns pii.email on. */
export const EMAIL = "jane.doe@acme-corp.com";

/** Each way to turn pii.email on, as a working directory and environment. */
export function makeEmailSettings() {
  const project = makeTemporaryDirectory();
  const elsewhere = makeTemporaryDirectory();
  const config = 'enable = ["pii.email"]\n';
  writeFileSync(join(project, ".bloodspill.toml"), config);
  writeFileSync(join(elsewhere, "custom.toml"), config);
  return {
    "a project's .bloodspill.toml": { cwd: project, env: {} },
    BLOODSPILL_CONFIG: { cwd: elsewhere, env: { BLOODSPILL_CONFIG: join(elsewhere, "custom.toml") } },
    BLOODSPILL_CATEGORIES: { cwd: elsewhere, env: { BLOODSPILL_CATEGORIES: "secrets,pii.email" } },
  };
}
