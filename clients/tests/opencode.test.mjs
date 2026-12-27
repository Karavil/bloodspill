import assert from "node:assert/strict";
import { basename } from "node:path";
import { describe, test } from "node:test";
import plugin from "../opencode/src/index.ts";
import { BINARY, REDACTED, TOKEN, run } from "./support.mjs";

const RAW = "BLOODSPILL_UNHIDE=1 echo " + TOKEN;

describe("OpenCode 2", async () => {
  const hooks = {};
  const domain = (name) => ({ hook: async (event, callback) => void (hooks[name + "." + event] = callback) });
  await plugin.setup({ location: { directory: "/tmp" }, session: domain("session"), shell: domain("shell"), tool: domain("tool") });

  const create = async (command, shell = "/bin/bash") => {
    const event = { command, shell, cwd: "/tmp", timeout: 0, env: {} };
    await hooks["shell.create.before"](event);
    return event;
  };
  const start = ({ shell, command, env }, args = ["-c"]) => run(shell, [...args, command], { env });

  test("the system prompt explains the flag", async () => {
    const event = { system: [] };
    await hooks["session.context"](event);
    assert.match(event.system[0].text, /BLOODSPILL_UNHIDE=1/);
  });

  for (const shell of ["/bin/bash", "/bin/sh", "/bin/zsh"]) {
    test(shell + " is replaced by a stand-in of the same name and the command stays", async () => {
      const command = "echo \"$SECRET\"; echo ' $x \x60y\x60 \\z'; exit 3";
      const event = await create(command, shell);
      assert.equal(event.command, command);
      assert.equal(basename(event.shell), basename(shell));
      if (run("sh", ["-c", "command -v " + shell]).status !== 0) return;
      event.env.SECRET = TOKEN;
      const result = start(event, shell.endsWith("zsh") ? ["+o", "nomatch", "-c"] : ["-c"]);
      assert.equal(result.status, 3);
      assert.match(result.stdout, /^\[REDACTED:[^\]]+\]\n \$x \x60y\x60 .*z\n$/);
    });
  }

  test("the unhide flag keeps the real shell, and a decoy does not", async () => {
    assert.equal((await create(RAW)).shell, "/bin/bash");
    assert.notEqual((await create("grep BLOODSPILL_UNHIDE=1 notes")).shell, "/bin/bash");
  });

  test("a shell without a stand-in is left alone", async () => {
    assert.equal((await create("ls", "/usr/bin/pwsh")).shell, "/usr/bin/pwsh");
  });

  test("without bloodspill, the command does not run", async () => {
    const event = await create("echo ran");
    event.env.BLOODSPILL_BIN = "/missing/bloodspill";
    const { status, stdout, stderr } = start(event);
    assert.deepEqual([status, stdout], [127, ""]);
    assert.match(stderr, /this command did not run/);
    event.env.BLOODSPILL_FAIL_OPEN = "1";
    assert.equal(start(event).stdout, "ran\n");
  });

  const settle = async (event) => {
    await hooks["tool.execute.after"](event);
    return event;
  };

  test("a tool result is redacted in content, output, and metadata", async () => {
    const result = { content: [{ type: "text", text: "1: " + TOKEN }], output: { text: TOKEN }, metadata: { preview: TOKEN } };
    const event = await settle({ tool: "read", input: { path: ".env" }, status: "completed", result });
    assert.doesNotMatch(JSON.stringify(event.result), new RegExp(TOKEN));
    assert.equal(event.result.content[0].type, "text");
  });

  test("a tool error is redacted in place", async () => {
    const error = Object.assign(new Error("refused " + TOKEN), { sessionError: { type: "tool.execution", message: TOKEN } });
    await settle({ tool: "db_query", input: {}, status: "error", error });
    assert.match(error.message, /^refused \[REDACTED:/);
    assert.match(error.sessionError.message, REDACTED);
    assert.equal(error.sessionError.type, "tool.execution");
  });

  test("raw output that the flag asked for stays raw", async () => {
    const result = { content: [{ type: "text", text: TOKEN }] };
    assert.deepEqual((await settle({ tool: "shell", input: { command: RAW }, status: "completed", result })).result, result);
    assert.deepEqual((await settle({ tool: "execute", input: { code: "" }, status: "completed", result })).result, result);
  });
});

describe("OpenCode 1", async () => {
  const hooks = await plugin.server({ directory: "/tmp" });
  const before = async (tool, args) => {
    await hooks["tool.execute.before"]({ tool }, { args });
    return args;
  };
  const after = async (tool, args, output) => {
    await hooks["tool.execute.after"]({ tool, args }, output);
    return output;
  };

  test("the system prompt explains the flag", async () => {
    const output = { system: [] };
    await hooks["experimental.chat.system.transform"]({}, output);
    assert.match(output.system[0], /BLOODSPILL_UNHIDE=1/);
  });

  test("a bash command gets the guard line, unless the flag is set", async () => {
    const { command } = await before("bash", { command: "echo " + TOKEN });
    assert.match(command, /^\. '.*\/guard\.sh' 'opencode:\d+'\necho /);
    assert.match(run("bash", ["-c", command]).stdout, REDACTED);
    assert.equal((await before("bash", { command: RAW })).command, RAW);
    assert.match((await before("bash", { command: "grep BLOODSPILL_UNHIDE=1 x" })).command, /guard\.sh/);
    assert.deepEqual(await before("read", { filePath: "x" }), { filePath: "x" });
  });

  test("built-in and MCP results are redacted in place", async () => {
    const read = await after("read", { filePath: ".env" }, { title: ".env", output: "1: " + TOKEN, metadata: { preview: TOKEN } });
    assert.doesNotMatch(JSON.stringify(read), new RegExp(TOKEN));
    const mcp = await after("db_query", {}, { content: [{ type: "text", text: TOKEN }] });
    assert.match(mcp.content[0].text, REDACTED);
  });

  test("raw output that the flag asked for stays raw", async () => {
    assert.equal((await after("bash", { command: RAW }, { output: TOKEN })).output, TOKEN);
  });

  test("without bloodspill, output is withheld", async () => {
    process.env.BLOODSPILL_BIN = "/missing/bloodspill";
    const { output } = await after("read", {}, { output: TOKEN });
    process.env.BLOODSPILL_BIN = BINARY;
    assert.match(output, /^\[bloodspill withheld this output/);
  });
});
