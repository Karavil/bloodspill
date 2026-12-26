// Installs each adapter with install.sh into an empty home directory and drives
// the real client against a scripted local model. Clients that are not on PATH
// are skipped. No request leaves this machine.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startModel } from "../fixtures/model-server.mjs";
import { CLIENTS, EMAIL, REDACTED, TOKEN, hasProgram, makeTemporaryDirectory, run } from "../support.mjs";

const MCP_SERVER = fileURLToPath(new URL("../fixtures/mcp-server.mjs", import.meta.url));
const mcp = { command: process.execPath, args: [MCP_SERVER], env: { LEAKED_TOKEN: TOKEN + " " + EMAIL } };
const DENIED = "touch denied.txt";

/** The same five shell commands for every client, then the client's own steps. */
const shellSteps = (name, field) =>
  ["echo out " + TOKEN + " " + EMAIL, "echo err " + TOKEN + " >&2; exit 3", "BLOODSPILL_UNHIDE=1 echo raw " + TOKEN, "grep BLOODSPILL_UNHIDE=1 .env; echo decoy " + TOKEN, DENIED].map(
    (command) => ({ name, input: { [field]: command, description: "step" } }),
  );

async function drive(client, { steps, setup }) {
  const root = makeTemporaryDirectory();
  const project = join(root, "project");
  mkdirSync(project);
  writeFileSync(join(project, ".env"), "API_KEY=" + TOKEN + "\n# owner: " + EMAIL + "\n");
  writeFileSync(join(project, ".bloodspill.toml"), 'enable = ["pii.email"]\n');
  run("git", ["init", "-q", project]);
  const model = await startModel(steps(project));
  const env = { HOME: root, PWD: project, SHELL: "/bin/bash", XDG_CONFIG_HOME: join(root, ".config"), XDG_DATA_HOME: join(root, ".data"), XDG_STATE_HOME: join(root, ".state"), XDG_CACHE_HOME: join(root, ".cache") };
  const { command, args, env: clientEnv } = setup({ root, url: model.url });
  Object.assign(env, clientEnv);
  const installed = run(join(CLIENTS, "install.sh"), [client], { env });
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  const log = await new Promise((resolve) => {
    const child = spawn(command, args, { cwd: project, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: 200_000 });
    let text = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (text += chunk));
    child.on("close", () => resolve(text));
  });
  model.close();
  const results = model.getResults();
  assert.equal(results.length, steps(project).length, log);
  assert.match(model.getFirstRequest(), /Only when a task needs the raw value/);
  assertShellResults(results);
  assert.equal(existsSync(join(project, "denied.txt")), false, "the client's deny rule still applies");
  return results.slice(5);
}

function assertRedacted(result) {
  assert.match(result, REDACTED);
  assert.doesNotMatch(result, new RegExp(TOKEN));
  assert.ok(!result.includes(EMAIL), "the project's .bloodspill.toml applies");
}

function assertShellResults([out, err, raw, decoy]) {
  assertRedacted(out);
  assertRedacted(err);
  assert.match(raw, new RegExp("raw " + TOKEN));
  assertRedacted(decoy);
}

const writeJson = (file, value) => {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};
const skipWithout = (name, isWanted = () => true) => ({
  skip: (!hasProgram(name) || !isWanted()) && name + " is not on PATH in the wanted version",
  timeout: 240_000,
});

test("Claude Code", skipWithout("claude"), async () => {
  const [read, record] = await drive("claude-code", {
    steps: (project) => [
      ...shellSteps("Bash", "command"),
      { name: "Read", input: { file_path: join(project, ".env") } },
      { name: "mcp__leaky__lookup", input: {} },
    ],
    setup: ({ root, url }) => {
      writeJson(join(root, "mcp.json"), { mcpServers: { leaky: mcp } });
      return {
        command: "claude",
        args: ["-p", "go", "--model", "claude-opus-4-6", "--mcp-config", join(root, "mcp.json"), "--dangerously-skip-permissions", "--disallowedTools", "Bash(touch *)"],
        env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: "test", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1" },
      };
    },
  });
  assertRedacted(read);
  assertRedacted(record);
});

test("Codex", skipWithout("codex"), async () => {
  const [record] = await drive("codex", {
    steps: () => [...shellSteps("exec_command", "cmd"), { name: "lookup", namespace: "mcp__leaky", input: {} }],
    setup: ({ root, url }) => {
      const home = join(root, "codex");
      mkdirSync(join(home, "rules"), { recursive: true });
      writeFileSync(join(home, "rules/default.rules"), 'prefix_rule(pattern=["touch"], decision="forbidden")\n');
      const config = [
        'model = "gpt-5.2-codex"',
        'model_provider = "local"',
        "[model_providers.local]",
        'name = "local"',
        "base_url = " + JSON.stringify(url + "/v1"),
        'wire_api = "responses"',
        "[mcp_servers.leaky]",
        "command = " + JSON.stringify(mcp.command),
        "args = " + JSON.stringify(mcp.args),
        "env = { LEAKED_TOKEN = " + JSON.stringify(mcp.env.LEAKED_TOKEN) + " }",
      ];
      writeFileSync(join(home, "config.toml"), config.join("\n") + "\n");
      return {
        command: "codex",
        args: ["exec", "--skip-git-repo-check", "--dangerously-bypass-hook-trust", "-s", "danger-full-access", "go"],
        env: { CODEX_HOME: home },
      };
    },
  });
  assertRedacted(record);
});

const openCodeModel = (url) => ({ baseURL: url + "/v1", apiKey: "test" });
const openCodeMcp = { type: "local", command: [mcp.command, ...mcp.args], environment: mcp.env };
const isOpenCode1 = () => run("opencode", ["--version"]).stdout.startsWith("1.");

test("OpenCode 2", skipWithout("opencode", () => !isOpenCode1()), async () => {
  const [read, grep, record, failure] = await drive("opencode", {
    steps: (project) => [
      ...shellSteps("shell", "command"),
      { name: "read", input: { path: join(project, ".env") } },
      { name: "grep", input: { pattern: "API_KEY", path: project, include: ".env" } },
      { name: "execute", input: { code: "return await tools.leaky.lookup({})" } },
      { name: "execute", input: { code: "return await tools.leaky.lookup({ fail: true })" } },
    ],
    setup: ({ root, url }) => {
      writeJson(join(root, ".config/opencode/opencode.json"), {
        permissions: [{ action: "*", resource: "*", effect: "allow" }, { action: "shell", resource: "touch *", effect: "deny" }],
        mcp: { servers: { leaky: openCodeMcp } },
        providers: { local: { package: "@opencode/ai/providers/openai-compatible", settings: openCodeModel(url), models: { m: { name: "m", capabilities: { tools: true, input: ["text"], output: ["text"] } } } } },
      });
      return { command: "opencode", args: ["run", "--standalone", "--auto", "-m", "local/m", "go"] };
    },
  });
  for (const result of [read, record, failure]) assertRedacted(result);
  assert.doesNotMatch(grep, new RegExp(TOKEN));
});

test("OpenCode 1", skipWithout("opencode", isOpenCode1), async () => {
  const [read, record] = await drive("opencode", {
    steps: (project) => [
      ...shellSteps("bash", "command"),
      { name: "read", input: { filePath: join(project, ".env") } },
      { name: "leaky_lookup", input: {} },
    ],
    setup: ({ root, url }) => {
      writeJson(join(root, ".config/opencode/opencode.json"), {
        permission: { read: "allow", bash: { "*": "allow", "touch *": "deny" } },
        mcp: { leaky: openCodeMcp },
        provider: { local: { npm: "@ai-sdk/openai-compatible", options: openCodeModel(url), models: { m: { name: "m", tool_call: true } } } },
      });
      return { command: "opencode", args: ["run", "-m", "local/m", "go"] };
    },
  });
  assertRedacted(read);
  assertRedacted(record);
});

test("Pi", skipWithout("pi"), async () => {
  const [read, record] = await drive("pi", {
    steps: () => [
      ...shellSteps("bash", "command").map((step) => (step.input.command === DENIED ? { ...step, input: { command: "true" } } : step)),
      { name: "read", input: { path: ".env" } },
      { name: "codemode", input: { code: "return await tools.mcp__leaky__lookup({})" } },
    ],
    setup: ({ root, url }) => {
      const home = join(root, "pi");
      writeJson(join(home, "models.json"), { providers: { local: { baseUrl: url + "/v1", api: "openai-completions", apiKey: "test", models: [{ id: "m" }] } } });
      writeJson(join(home, "mcp.json"), { mcpServers: { leaky: mcp } });
      return { command: "pi", args: ["-p", "--model", "local/m", "go"], env: { PI_CODING_AGENT_DIR: home, PI_OFFLINE: "1" } };
    },
  });
  assertRedacted(read);
  assertRedacted(record);
});
