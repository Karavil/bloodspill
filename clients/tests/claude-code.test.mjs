import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CLIENTS, REDACTED, TOKEN, makeTemporaryDirectory, run, runHooks } from "./support.mjs";

const PLUGIN = join(CLIENTS, "claude-code");

function startSession(id = "session-1") {
  const directory = makeTemporaryDirectory();
  const envFile = join(directory, "env.sh");
  const env = { CLAUDE_PLUGIN_DATA: join(directory, "data"), CLAUDE_CODE_SESSION_ID: id, CLAUDE_PLUGIN_ROOT: PLUGIN };
  const [start] = runHooks(PLUGIN, "SessionStart", { session_id: id, source: "startup" }, { ...env, CLAUDE_ENV_FILE: envFile });
  /** Claude Code puts the environment file and the command in one script. */
  const bash = (command, options) =>
    run("bash", ["-c", readFileSync(envFile, "utf8") + "\n: && eval '" + command.replaceAll("'", "'\"'\"'") + "' && pwd -P >| " + directory + "/cwd"], options);
  const before = (command, tool = "Bash") => {
    const event = { session_id: id, tool_name: tool, tool_input: { command, description: "d" } };
    return runHooks(PLUGIN, "PreToolUse", event, env)[0];
  };
  return { id, directory, env, start, bash, before };
}

const after = (tool_name, tool_response, env) => runHooks(PLUGIN, "PostToolUse", { tool_name, tool_response, cwd: "/tmp" }, env);

test("the session start hook tells Claude about the flag and installs the guard", () => {
  const { start, env, id } = startSession();
  assert.equal(start.output.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(start.output.hookSpecificOutput.additionalContext, /BLOODSPILL_UNHIDE=1/);
  assert.ok(existsSync(join(env.CLAUDE_PLUGIN_DATA, "guarded", id)));
});

test("a subagent gets the same note", () => {
  const [{ output }] = runHooks(PLUGIN, "SubagentStart", { session_id: "s", agent_type: "Explore" });
  assert.equal(output.hookSpecificOutput.hookEventName, "SubagentStart");
});

test("an ordinary command is not rewritten, so permission rules see it as written", () => {
  const { status, output } = startSession().before("git status");
  assert.deepEqual([status, output], [0, undefined]);
});

test("the guard redacts a failed command and keeps its exit code and directory", () => {
  const { bash, directory } = startSession();
  const failed = bash("echo " + TOKEN + "; exit 3");
  assert.equal(failed.status, 3);
  assert.match(failed.stdout, /^\[REDACTED:[^\]]+\]\n$/);
  assert.equal(bash("cd /usr").status, 0);
  assert.equal(readFileSync(join(directory, "cwd"), "utf8"), "/usr\n");
});

test("the unhide flag adds a mark that the guard accepts", () => {
  const { before, bash } = startSession();
  const command = "BLOODSPILL_UNHIDE=1 echo " + TOKEN;
  const { updatedInput } = before(command).output.hookSpecificOutput;
  assert.deepEqual(updatedInput, { command: "# bloodspill-unhide:session-1\n" + command, description: "d" });
  assert.equal(bash(updatedInput.command).stdout, TOKEN + "\n");
});

test("a command does not run when the plugin was removed during the session", () => {
  const { directory } = startSession();
  const script = readFileSync(join(directory, "env.sh"), "utf8").replace("/lib/guard.sh", "/removed/guard.sh");
  const { status, stdout } = run("bash", ["-c", script + "echo ran"]);
  assert.deepEqual([status, stdout], [126, ""]);
});

test("a decoy flag or a mark from another session changes nothing", () => {
  const { before, bash } = startSession();
  assert.equal(before("grep BLOODSPILL_UNHIDE=1 notes").output, undefined);
  assert.match(bash("# bloodspill-unhide:session-2\necho " + TOKEN).stdout, REDACTED);
});

test("without a session start hook, the command carries the guard itself", () => {
  const event = { session_id: "late", tool_name: "Bash", tool_input: { command: "echo " + TOKEN } };
  const env = { CLAUDE_PLUGIN_DATA: makeTemporaryDirectory(), CLAUDE_CODE_SESSION_ID: "late" };
  const { command } = runHooks(PLUGIN, "PreToolUse", event, env)[0].output.hookSpecificOutput.updatedInput;
  assert.match(command, /^\. '.*\/guard\.sh' 'claude-code:late'\necho /);
  assert.match(run("bash", ["-c", command]).stdout, REDACTED);
});

test("a hook failure blocks the command", () => {
  const { hooks } = JSON.parse(readFileSync(join(PLUGIN, "hooks/hooks.json"), "utf8"));
  assert.deepEqual(hooks.PreToolUse.map((group) => group.hooks.map((hook) => hook.onFailure)), [["block"]]);
});

const RESULTS = {
  Read: { type: "text", file: { filePath: "/tmp/.env", content: "KEY=" + TOKEN + "\n", numLines: 1, startLine: 1, totalLines: 1 } },
  Grep: { mode: "content", numFiles: 0, filenames: [], content: ".env:1:" + TOKEN, numLines: 1 },
  mcp__db__query: [{ type: "text", text: "row " + TOKEN }],
};

for (const [tool, response] of Object.entries(RESULTS)) {
  test("PostToolUse replaces the output of " + tool + " in the same shape", () => {
    const [{ output }] = after(tool, response);
    const { hookEventName, updatedToolOutput } = output.hookSpecificOutput;
    assert.equal(hookEventName, "PostToolUse");
    assert.doesNotMatch(JSON.stringify(updatedToolOutput), new RegExp(TOKEN));
    const restored = JSON.parse(JSON.stringify(updatedToolOutput).replace(REDACTED, TOKEN));
    assert.deepEqual(restored, response);
  });
}

test("PostToolUse leaves clean output alone and does not run for Bash", () => {
  assert.equal(after("Read", { type: "text", file: { content: "clean" } })[0].output, undefined);
  assert.deepEqual(after("Bash", { stdout: TOKEN }), []);
});

test("PostToolUse withholds output when bloodspill is missing", () => {
  const [{ output }] = after("Read", RESULTS.Read, { BLOODSPILL_BIN: "/missing/bloodspill" });
  assert.equal(output.hookSpecificOutput.updatedToolOutput.type, "text");
  assert.match(output.hookSpecificOutput.updatedToolOutput.file.content, /^\[bloodspill withheld this output/);
});
