/** Compares the JavaScript rules with the native rules, the network, and both. Run "bun run build" first. */
import { $ } from "bun";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { corpora } from "./corpora.ts";

type Result = { bytes: number; ns: number; p50: number; p99: number };

const root = join(import.meta.dir, "..");
const directory = mkdtempSync(join(tmpdir(), "bloodspill-compare-"));
const native = join(directory, "bench");
process.env.BLOOD_CPU = "x86-64-v2";
await $`blood build bloodspill_bench.main --target x86_64-unknown-linux-musl --lto full --opt s -o ${native}`.cwd(root).quiet();
const script = join(directory, "time.mjs");
const build = await Bun.build({ entrypoints: [join(import.meta.dir, "time-javascript.ts")], target: "node", format: "esm" });
writeFileSync(script, await build.outputs[0]!.text());

const programs: [name: string, command: string[]][] = [
  ["JavaScript rules, Node", ["node", script]],
  ["JavaScript rules, Bun", ["bun", script]],
  ["Native rules", [native, "rules"]],
  ["Network only", [native, "network"]],
  ["Native rules and network", [native, "both"]],
];
const rounds = Number(process.argv[2] ?? 3);
const middle = (values: number[]): number => values.toSorted((a, b) => a - b)[values.length >> 1]!;

for (const [name, write] of corpora) {
  const file = join(directory, "text");
  const text = write();
  writeFileSync(file, text);
  console.log("\n### " + name + " (" + (text.length / 1e6).toFixed(0) + " MB, " + (text.split("\n").length - 1).toLocaleString("en") + " lines)\n");
  console.log("| | p50 per line | p99 per line | Throughput |\n|---|---:|---:|---:|");
  const results = programs.map((): Result[] => []);
  for (let round = 0; round < rounds; round++) {
    for (const [index, [, command]] of programs.entries()) {
      const run = Bun.spawnSync([...command, file]);
      if (run.exitCode !== 0) throw new Error(run.stderr.toString());
      results[index]!.push(JSON.parse(run.stdout.toString()));
    }
  }
  for (const [index, [label]] of programs.entries()) {
    const of = (read: (result: Result) => number): number => middle(results[index]!.map(read));
    const us = (ns: number): string => (ns / 1000).toFixed(ns < 10_000 ? 2 : 1) + " µs";
    console.log(`| ${label} | ${us(of((r) => r.p50))} | ${us(of((r) => r.p99))} | ${of((r) => (r.bytes * 1000) / r.ns).toFixed(1)} MB/s |`);
  }
}
