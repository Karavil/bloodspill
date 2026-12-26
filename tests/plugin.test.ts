import { expect, test } from "bun:test";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import ts from "typescript";
import { buildFallbackModule, buildProgramModule, buildWeights } from "../scripts/build.ts";

const plugin = join(import.meta.dir, "..", "plugin");
const files = readdirSync(plugin, { recursive: true, encoding: "utf8" }).map((file) => join(plugin, file));
const sources = files.filter((file) => file.endsWith(".ts"));
const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);

test("the manifest points at the hooks file", () => {
  const manifest = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"));
  expect(manifest.name).toBe("bloodspill");
  expect(manifest.extensions).toEqual({ "ai.capy": { hooks: "./hooks.ts" } });
});

test("the repository root works as the plugin too, with the same version everywhere", () => {
  const read = (file: string) => JSON.parse(readFileSync(join(plugin, "..", file), "utf8"));
  const root = read("plugin.json");
  expect(readFileSync(join(plugin, "..", root.extensions["ai.capy"].hooks), "utf8")).toBe(readFileSync(join(plugin, "hooks.ts"), "utf8"));
  expect(root).toEqual({ ...read("plugin/plugin.json"), extensions: root.extensions });
  const { version } = read("package.json");
  expect(root.version).toBe(version);
  expect(Bun.spawnSync([join(plugin, "../build/bloodspill"), "--version"]).stdout.toString()).toBe("bloodspill " + version + "\n");
});

test("the folder holds only small regular files", () => {
  const stats = files.map((file) => ({ file: relative(plugin, file), stat: lstatSync(file) }));
  expect(stats.filter(({ stat }) => !stat.isFile() && !stat.isDirectory())).toEqual([]);
  expect(stats.filter(({ file }) => /test|node_modules|package\.json/.test(file))).toEqual([]);
  expect(stats.reduce((sum, { stat }) => sum + (stat.isFile() ? stat.size : 0), 0)).toBeLessThan(500_000);
});

test("imports are the SDK, Node built-ins, or files in the plugin", () => {
  for (const file of sources) {
    for (const statement of parse(file).statements.filter(ts.isImportDeclaration)) {
      const name = (statement.moduleSpecifier as ts.StringLiteral).text;
      if (name === "@capy/plugin-sdk" || name.startsWith("node:")) continue;
      expect(name).toStartWith(".");
      expect(sources).toContain(join(dirname(file), name));
    }
  }
});

test("hook declarations are literals within Capy's limits", () => {
  const exported = parse(join(plugin, "hooks.ts")).statements.find(ts.isExportAssignment)!;
  const options = (exported.expression as ts.CallExpression).arguments[0] as ts.ObjectLiteralExpression;
  const read = (object: ts.ObjectLiteralExpression) =>
    Object.fromEntries(
      object.properties.map((property) => {
        expect(ts.isSpreadAssignment(property)).toBe(false);
        return [(property.name as ts.Identifier).text, ts.isPropertyAssignment(property) ? property.initializer : property];
      }),
    );
  const hooks = read(read(options).hooks as ts.ObjectLiteralExpression);
  expect(Object.keys(hooks)).toEqual(["sessionStart", "beforeTool"]);
  const literals = Object.values(hooks).map((hook) =>
    Object.entries(read(hook as ts.ObjectLiteralExpression))
      .filter(([name]) => name !== "run")
      .map(([name, value]) => [name, JSON.parse(value.getText())]),
  );
  expect(literals.map((entries) => entries.map(([name]) => name))).toEqual([
    ["id", "description"],
    ["id", "description", "match", "onFailure"],
  ]);
  expect(Object.fromEntries(literals[1]!)).toMatchObject({ match: ["bash"], onFailure: "block" });
});

test("the generated files match their sources", async () => {
  const program = readFileSync(join(plugin, "../build/bloodspill"));
  expect(readFileSync(join(plugin, "src/program.generated.ts"), "utf8")).toBe(await buildProgramModule(program));
  expect(readFileSync(join(plugin, "src/fallback-source.generated.ts"), "utf8")).toBe(await buildFallbackModule());
  expect(readFileSync(join(plugin, "../core/weights.generated.blood"), "utf8")).toBe(buildWeights());
});
