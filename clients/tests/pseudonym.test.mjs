import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerHooks } from "node:module";
import { test } from "node:test";
import opencodePlugin from "../opencode/src/index.ts";
import { CLIENTS, EMAIL, TOKEN, makeTemporaryDirectory, run, runHooks } from "./support.mjs";

const isRealBinary = Boolean(process.env.BLOODSPILL_TEST_BIN);

function makePseudonymEnv() {
  const home = makeTemporaryDirectory();
  const cfgDir = join(home, ".config", "bloodspill");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, "config.toml"), 'enable = ["pii.email"]\n[redact]\nmode = "pseudonym"\n');
  return {
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
  };
}

const TAG = /\[REDACTED:(?:EMAIL|GITHUB_TOKEN)#[0-9a-f]{8}\]/;

test("Claude Code correlates pseudonyms across Bash commands and Read/PostToolUse in one session and isolates across sessions", { skip: !isRealBinary }, () => {
  const envBase = makePseudonymEnv();
  const plugin = join(CLIENTS, "claude-code");
  const start = (id) => {
    const dir = makeTemporaryDirectory();
    const envFile = join(dir, "env.sh");
    const env = { ...envBase, CLAUDE_PLUGIN_DATA: join(dir, "data"), CLAUDE_CODE_SESSION_ID: id, CLAUDE_PLUGIN_ROOT: plugin };
    runHooks(plugin, "SessionStart", { session_id: id, source: "startup" }, { ...env, CLAUDE_ENV_FILE: envFile });
    const bash = (cmd) => run("bash", ["-c", "cat " + JSON.stringify(envFile) + " >/dev/null; . " + JSON.stringify(envFile) + "\n" + cmd], { env });
    const post = (text) => runHooks(plugin, "PostToolUse", { session_id: id, tool_name: "Read", tool_response: { type: "text", file: { content: text } }, cwd: dir }, env)[0].output.hookSpecificOutput.updatedToolOutput.file.content;
    return { bash, post };
  };
  const s1 = start("cc-session-1");
  const s2 = start("cc-session-2");
  const b1 = s1.bash("echo " + EMAIL).stdout.trim();
  const b2 = s1.bash("echo " + EMAIL.toUpperCase()).stdout.trim();
  const p1 = s1.post(EMAIL).trim();
  const bOther = s2.bash("echo " + EMAIL).stdout.trim();
  assert.match(b1, TAG);
  assert.equal(b1, b2);
  assert.equal(b1, p1);
  assert.notEqual(b1, bOther);
});

test("Codex correlates pseudonyms across PreToolUse Bash and PostToolUse MCP in one session and isolates across sessions", { skip: !isRealBinary }, () => {
  const env = makePseudonymEnv();
  const plugin = join(CLIENTS, "codex");
  const runBashHook = (session_id, cmd) => {
    const { command } = runHooks(plugin, "PreToolUse", { session_id, tool_name: "Bash", tool_input: { command: cmd } }, env)[0].output.hookSpecificOutput.updatedInput;
    return run("bash", ["-c", command], { env }).stdout.trim();
  };
  const runPostHook = (session_id, text) =>
    runHooks(plugin, "PostToolUse", { session_id, tool_name: "mcp__db__query", tool_response: text, cwd: env.HOME }, env)[0].output.stopReason.trim();

  const a1 = runBashHook("cx-1", "echo " + EMAIL);
  const a2 = runPostHook("cx-1", EMAIL);
  const b1 = runBashHook("cx-2", "echo " + EMAIL);
  assert.match(a1, TAG);
  assert.equal(a1, a2);
  assert.notEqual(a1, b1);
});

test("OpenCode 1 & 2 correlate pseudonyms across shell and tool results in one session", { skip: !isRealBinary }, async () => {
  const env = makePseudonymEnv();
  const prev = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME };
  Object.assign(process.env, env);
  try {
    // OpenCode 1
    const v1 = await opencodePlugin.server({ directory: env.HOME });
    const args1 = { command: "echo " + EMAIL };
    await v1["tool.execute.before"]({ tool: "bash", sessionID: "oc1-a" }, { args: args1 });
    const v1Bash = run("bash", ["-c", args1.command], { env }).stdout.trim();
    const v1Out = { output: EMAIL };
    await v1["tool.execute.after"]({ tool: "read", sessionID: "oc1-a" }, v1Out);
    const v1Other = { output: EMAIL };
    await v1["tool.execute.after"]({ tool: "read", sessionID: "oc1-b" }, v1Other);
    assert.match(v1Bash, TAG);
    assert.equal(v1Bash, v1Out.output);
    assert.notEqual(v1Bash, v1Other.output);

    // OpenCode 2
    const hooks = {};
    const domain = (name) => ({ hook: async (ev, cb) => void (hooks[name + "." + ev] = cb) });
    await opencodePlugin.setup({ location: { directory: env.HOME }, session: domain("session"), shell: domain("shell"), tool: domain("tool") });
    const sh1 = { command: "echo " + EMAIL, shell: "/bin/bash", cwd: env.HOME, timeout: 0, env: { ...env }, sessionID: "oc2-a" };
    await hooks["shell.create.before"](sh1);
    const sh1Out = run(sh1.shell, ["-c", sh1.command], { env: sh1.env }).stdout.trim();
    const toolEv = { tool: "read", sessionID: "oc2-a", input: {}, status: "completed", result: { content: [{ type: "text", text: EMAIL }] } };
    await hooks["tool.execute.after"](toolEv);
    const sh2 = { command: "echo " + EMAIL, shell: "/bin/bash", cwd: env.HOME, timeout: 0, env: { ...env }, sessionID: "oc2-b" };
    await hooks["shell.create.before"](sh2);
    const sh2Out = run(sh2.shell, ["-c", sh2.command], { env: sh2.env }).stdout.trim();
    assert.match(sh1Out, TAG);
    assert.equal(sh1Out, toolEv.result.content[0].text);
    assert.notEqual(sh1Out, sh2Out);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("Pi correlates pseudonyms across bash and tool_result in one session and isolates across sessions", { skip: !isRealBinary }, async () => {
  const env = makePseudonymEnv();
  const prev = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, XDG_CACHE_HOME: process.env.XDG_CACHE_HOME };
  Object.assign(process.env, env);
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier === "@earendil-works/pi-coding-agent"
        ? { url: new URL("fixtures/pi-coding-agent.mjs", import.meta.url).href, shortCircuit: true }
        : next(specifier, context),
  });
  try {
    const { default: extension } = await import("../pi/index.ts");
    const handlers = {};
    extension({ on: (name, handler) => (handlers[name] = handler) });
    const ctxA = { cwd: env.HOME, sessionManager: { getSessionId: () => "pi-a" } };
    const ctxB = { cwd: env.HOME, sessionManager: { getSessionId: () => "pi-b" } };
    const evA = { toolName: "bash", input: { command: "echo " + TOKEN } };
    await handlers.tool_call(evA, ctxA);
    const bashA = run("bash", ["-c", evA.input.command], { env }).stdout.trim();
    const resA = await handlers.tool_result({ toolName: "read", input: {}, content: [{ type: "text", text: TOKEN }] }, ctxA);
    const resB = await handlers.tool_result({ toolName: "read", input: {}, content: [{ type: "text", text: TOKEN }] }, ctxB);
    assert.match(bashA, TAG);
    assert.equal(bashA, resA.content[0].text);
    assert.notEqual(bashA, resB.content[0].text);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
