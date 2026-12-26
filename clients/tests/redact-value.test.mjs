import assert from "node:assert/strict";
import { test } from "node:test";
import { redactValue } from "../shared/bloodspill.mjs";
import { BINARY, EMAIL, REDACTED, TOKEN, makeEmailSettings, makeTemporaryDirectory } from "./support.mjs";

function withEnvironment(values, body) {
  Object.assign(process.env, values);
  return body().finally(() => {
    for (const name of Object.keys(values)) delete process.env[name];
    process.env.BLOODSPILL_BIN = BINARY;
  });
}

test("redacts strings at every depth and keeps the shape", async () => {
  const value = { type: "text", list: [TOKEN, 1, null, true], nested: { text: "a " + TOKEN + "\nb" }, empty: "" };
  const redacted = await redactValue(value);
  assert.doesNotMatch(JSON.stringify(redacted), new RegExp(TOKEN));
  assert.match(redacted.list[0], REDACTED);
  assert.match(redacted.nested.text, /^a \[REDACTED:[^\]]+\]\nb$/);
  assert.deepEqual({ ...redacted, list: redacted.list.slice(1), nested: 0 }, { ...value, list: [1, null, true], nested: 0 });
});

test("a clean value comes back equal", async () => {
  const value = { content: [{ type: "text", text: "line 1\n\nline 3\n" }], isError: false };
  assert.deepEqual(await redactValue(value), value);
});

test("a field name counts as context for its value", async () => {
  const { password, name } = await redactValue({ password: "hT7#kQ9zLp2vXw4", name: "readable" });
  assert.match(password, REDACTED);
  assert.equal(name, "readable");
});

test("image data stays as it is", async () => {
  const image = { type: "image", mimeType: "image/png", data: TOKEN };
  const uri = "data:image/png;base64," + TOKEN;
  assert.deepEqual(await redactValue([image, { uri }]), [image, { uri }]);
});

test("text that holds the separator is still redacted", async () => {
  const [first, second] = await redactValue(["x\u001ey " + TOKEN, TOKEN]);
  assert.match(first, /^x\u001ey \[REDACTED:/);
  assert.match(second, REDACTED);
});

test("without bloodspill, the text is withheld and the shape stays", () =>
  withEnvironment({ BLOODSPILL_BIN: "/missing/bloodspill" }, async () => {
    const redacted = await redactValue({ type: "text", file: { content: TOKEN } });
    assert.equal(redacted.type, "text");
    assert.match(redacted.file.content, /^\[bloodspill withheld this output: .*BLOODSPILL_BIN\]$/);
  }));

test("BLOODSPILL_FAIL_OPEN=1 passes the text through instead", () =>
  withEnvironment({ BLOODSPILL_BIN: "/missing/bloodspill", BLOODSPILL_FAIL_OPEN: "1" }, async () => {
    assert.equal(await redactValue(TOKEN), TOKEN);
  }));

for (const name of ["BLOODSPILL_UNHIDE", "CAPY_UNHIDE_SECRETS"]) {
  test(name + "=1 in the client's environment turns redaction off", () =>
    withEnvironment({ [name]: "1" }, async () => assert.equal(await redactValue(TOKEN), TOKEN)));
}

test("an email address stays without a setting for it", async () => {
  assert.equal(await redactValue(EMAIL, makeTemporaryDirectory()), EMAIL);
});

for (const [name, { cwd, env }] of Object.entries(makeEmailSettings())) {
  test(name + " reaches bloodspill --redact", () =>
    withEnvironment(env, async () => assert.equal(await redactValue(EMAIL, cwd), "[REDACTED:EMAIL]")));
}
