import assert from "node:assert/strict";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLIENTS, REDACTED, TOKEN, makeTemporaryDirectory, run, runHooks } from "./support.mjs";

const PLUGIN = join(CLIENTS, "codex");
const before = (command, plugin = PLUGIN) => runHooks(plugin, "PreToolUse", { tool_name: "Bash", tool_input: { command } })[0];
const after = (tool_name, tool_response, env) => runHooks(PLUGIN, "PostToolUse", { tool_name, tool_response, cwd: "/tmp" }, env);

test("a session and a subagent start with a note about the flag", () => {
  for (const name of ["SessionStart", "SubagentStart"]) {
    const { hookEventName, additionalContext } = runHooks(PLUGIN, name, {})[0].output.hookSpecificOutput;
    assert.equal(hookEventName, name);
    assert.match(additionalContext, /BLOODSPILL_UNHIDE=1/);
  }
});

test("PreToolUse adds the guard line and keeps the command as written", () => {
  const { output } = before("echo " + TOKEN + "; exit 3");
  const { permissionDecision, updatedInput } = output.hookSpecificOutput;
  assert.equal(permissionDecision, "allow");
  assert.match(updatedInput.command, /^\. '.*\/guard\.sh'\necho .*; exit 3$/);
  const result = run("bash", ["-lc", updatedInput.command]);
  assert.equal(result.status, 3);
  assert.match(result.stdout, REDACTED);
});

test("the unhide flag leaves the command alone, and a decoy does not", () => {
  assert.equal(before("BLOODSPILL_UNHIDE=1 printenv").output, undefined);
  assert.equal(before("CAPY_UNHIDE_SECRETS=1 printenv").output, undefined);
  assert.match(before("grep BLOODSPILL_UNHIDE=1 notes").output.hookSpecificOutput.updatedInput.command, /guard\.sh/);
});

test("a broken hook blocks the command with exit code 2", () => {
  const plugin = join(makeTemporaryDirectory(), "codex");
  cpSync(PLUGIN, plugin, { recursive: true });
  rmSync(join(plugin, "lib"), { recursive: true });
  const { status, stderr } = before("ls", plugin);
  assert.equal(status, 2);
  assert.match(stderr, /this command did not run/);
});

test("PostToolUse replaces MCP and function tool output with redacted text", () => {
  const mcp = after("mcp__db__query", { content: [{ type: "text", text: "row " + TOKEN }, { type: "text", text: "end" }] });
  assert.equal(mcp[0].output.continue, false);
  assert.match(mcp[0].output.stopReason, /^row \[REDACTED:[^\]]+\]\nend$/);
  assert.match(after("read_mcp_resource", "text " + TOKEN)[0].output.stopReason, /^text \[REDACTED:/);
});

test("PostToolUse keeps structured MCP output as JSON", () => {
  const response = { content: [{ type: "text", text: "x" }], structuredContent: { key: TOKEN } };
  const parsed = JSON.parse(after("mcp__db__query", response)[0].output.stopReason);
  assert.match(parsed.structuredContent.key, REDACTED);
});

test("PostToolUse leaves clean output alone and does not run for Bash", () => {
  assert.equal(after("mcp__db__query", { content: [{ type: "text", text: "clean" }] })[0].output, undefined);
  assert.deepEqual(after("Bash", TOKEN), []);
});

test("PostToolUse withholds output when bloodspill is missing", () => {
  const [{ output }] = after("mcp__db__query", "x " + TOKEN, { BLOODSPILL_BIN: "/missing/bloodspill" });
  assert.match(output.stopReason, /^\[bloodspill withheld this output/);
});
