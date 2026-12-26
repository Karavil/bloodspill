import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { CLIENTS as CLIENT_NAMES, FILES } from "../shared/sync.mjs";
import { CLIENTS, ROOT } from "./support.mjs";

const read = (path) => readFileSync(join(CLIENTS, path), "utf8");
const files = readdirSync(CLIENTS, { recursive: true, encoding: "utf8" }).filter((file) => statSync(join(CLIENTS, file)).isFile());
const shipped = files.filter((file) => CLIENT_NAMES.some((client) => file.startsWith(client + "/")));

test("every client carries current copies of the shared files (run shared/sync.mjs)", () => {
  for (const client of CLIENT_NAMES) {
    for (const file of FILES) assert.equal(read(client + "/lib/" + file), read("shared/" + file), client + "/" + file);
  }
});

test("adapters import only Node built-ins, their own files, and the host", () => {
  for (const file of shipped.filter((name) => /\.(?:mjs|ts)$/.test(name))) {
    for (const [, name] of read(file).matchAll(/^(?:import|export) .*?from "([^"]+)"/gms)) {
      const isOwn = name.startsWith(".") && existsSync(join(CLIENTS, file, "..", name));
      assert.ok(name.startsWith("node:") || isOwn || name === "@earendil-works/pi-coding-agent", file + " imports " + name);
    }
  }
});

test("no package has a dependency to install", () => {
  for (const file of files.filter((name) => name.endsWith("package.json"))) {
    assert.equal(JSON.parse(read(file)).dependencies, undefined, file);
  }
});

test("adapters hold no detection patterns", () => {
  for (const file of shipped) assert.doesNotMatch(read(file), /ghp_|AKIA|BEGIN .*PRIVATE KEY|sk-[a-z]/, file);
});

test("all manifests carry the same version", () => {
  const manifests = ["claude-code/.claude-plugin/plugin.json", "codex/plugin.json", "opencode/package.json", "pi/package.json"];
  const { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  assert.deepEqual([...new Set(manifests.map((file) => JSON.parse(read(file)).version))], [version]);
});

test("marketplace entries point at the plugins", () => {
  const readRoot = (path) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
  const claude = readRoot(".claude-plugin/marketplace.json").plugins[0].source;
  const codex = readRoot(".agents/plugins/marketplace.json").plugins[0].source.path;
  assert.ok(existsSync(join(ROOT, claude, ".claude-plugin/plugin.json")));
  assert.ok(existsSync(join(ROOT, codex, "plugin.json")));
});

test("stand-in shells and the installer are executable", () => {
  for (const file of files.filter((name) => name.startsWith("opencode/shells/") || name === "install.sh")) {
    assert.equal(statSync(join(CLIENTS, file)).mode & 0o111, 0o111, relative(CLIENTS, file));
  }
});
