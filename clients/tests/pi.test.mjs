import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { BINARY, REDACTED, TOKEN, run } from "./support.mjs";

registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "@earendil-works/pi-coding-agent"
      ? { url: new URL("fixtures/pi-coding-agent.mjs", import.meta.url).href, shortCircuit: true }
      : next(specifier, context),
});
const { default: extension } = await import("../pi/index.ts");

const handlers = {};
extension({ on: (name, handler) => (handlers[name] = handler) });

const RAW = "BLOODSPILL_UNHIDE=1 echo " + TOKEN;
const call = async (toolName, input) => {
  const event = { toolName, input };
  assert.equal(await handlers.tool_call(event), undefined);
  return event.input;
};
const settle = (toolName, input, result) => handlers.tool_result({ toolName, input, ...result }, { cwd: "/tmp" });

test("the system prompt explains the flag and keeps other guidelines", () => {
  const event = { systemPromptOptions: { promptGuidelines: ["Be brief."] } };
  handlers.before_agent_start(event);
  assert.equal(event.systemPromptOptions.promptGuidelines[0], "Be brief.");
  assert.match(event.systemPromptOptions.promptGuidelines[1], /BLOODSPILL_UNHIDE=1/);
});

test("a bash call gets the guard line, unless the flag is set", async () => {
  const { command, timeout } = await call("bash", { command: "echo " + TOKEN + "; exit 3", timeout: 5 });
  const result = run("bash", ["-c", command]);
  assert.equal(timeout, 5);
  assert.equal(result.status, 3);
  assert.match(result.stdout, REDACTED);
  assert.equal((await call("bash", { command: RAW })).command, RAW);
  assert.match((await call("bash", { command: "grep BLOODSPILL_UNHIDE=1 x" })).command, /guard\.sh/);
  assert.deepEqual(await call("read", { path: "x" }), { path: "x" });
});

test("a tool result is redacted in content, details, and structured content", async () => {
  const result = { content: [{ type: "text", text: "1: " + TOKEN }], details: { preview: TOKEN }, structuredContent: { row: TOKEN } };
  const patch = await settle("read", { path: ".env" }, result);
  assert.doesNotMatch(JSON.stringify(patch), new RegExp(TOKEN));
  assert.deepEqual(Object.keys(patch), ["content", "details", "structuredContent"]);
  assert.equal(patch.content[0].type, "text");
});

test("a failed result is redacted too", async () => {
  const patch = await settle("read", {}, { content: [{ type: "text", text: "no file " + TOKEN }], isError: true });
  assert.match(patch.content[0].text, REDACTED);
  assert.equal("isError" in patch, false);
});

test("raw output that the flag asked for stays raw", async () => {
  const result = { content: [{ type: "text", text: TOKEN }] };
  assert.equal(await settle("bash", { command: RAW }, result), undefined);
  assert.equal(await settle("codemode", { code: "" }, result), undefined);
});

test("a command the person types with ! is redacted, unless the flag is set", async () => {
  const { operations } = handlers.user_bash();
  const type = async (command) => {
    let output = "";
    const { exitCode } = await operations.exec(command, "/tmp", { onData: (data) => (output += data) });
    return { exitCode, output };
  };
  assert.match((await type("echo " + TOKEN)).output, REDACTED);
  assert.deepEqual(await type(RAW), { exitCode: 0, output: TOKEN + "\n" });
});

test("without bloodspill, output is withheld", async () => {
  process.env.BLOODSPILL_BIN = "/missing/bloodspill";
  const patch = await settle("read", {}, { content: [{ type: "text", text: TOKEN }] });
  process.env.BLOODSPILL_BIN = BINARY;
  assert.match(patch.content[0].text, /^\[bloodspill withheld this output/);
});
