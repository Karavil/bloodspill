import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratch, wrap } from "./hook-harness.ts";

const rounds = Number(process.argv[2] ?? 150);
const directory = mkdtempSync(join(tmpdir(), "bloodspill-bench-"));
const program = join(import.meta.dir, "../build/bloodspill");

function time(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

function summarize(times: number[]): { median: number; p95: number } {
  const sorted = times.toSorted((a, b) => a - b);
  return { median: sorted[sorted.length >> 1]!, p95: sorted[Math.floor(sorted.length * 0.95)]! };
}

const ms = (value: number): string => value.toFixed(2).padStart(7);

console.log("bash -lc, ms          native   guarded   added    p95 native  p95 guarded");
for (const command of ["true", "git --version", "cd /tmp && true", "nvm --version"]) {
  const guarded = await wrap(command);
  const run = (text: string) => time(() => spawnSync("/bin/bash", ["-lc", text], { stdio: ["ignore", "pipe", "pipe"] }));
  run(command);
  run(guarded);
  const native: number[] = [];
  const wrapped: number[] = [];
  for (let round = 0; round < (command.startsWith("nvm") ? rounds / 5 : rounds); round++) {
    native.push(run(command));
    wrapped.push(run(guarded));
  }
  const a = summarize(native);
  const b = summarize(wrapped);
  console.log(command.padEnd(18), ms(a.median), " ", ms(b.median), " ", ms(b.median - a.median), " ", ms(a.p95), "   ", ms(b.p95));
}

const callDriver = (dataDirectory: string) =>
  spawnSync("node", [join(scratch, "driver.mjs")], { input: JSON.stringify({ command: "git status", dataDirectory }) });
const measure = (label: string, run: () => void, count = 30) =>
  console.log(label.padEnd(34), ms(summarize(Array.from({ length: count }, () => time(run))).median), "ms");
let round = 0;
measure("Node start", () => spawnSync("node", ["-e", "0"]));
measure("Node start + hook, first call", () => callDriver(join(directory, "first-" + round++)));
measure("Node start + hook, later calls", () => callDriver(join(directory, "first-0")));
measure("bloodspill, one line on stdin", () => spawnSync(program, { input: "hello\n" }), 100);

const line = (index: number) =>
  "2026-12-26T00:45:07Z INFO request id=" + index + " path=/api/v1/threads status=200 durationMs=12\n";
const log = Buffer.from(Array.from({ length: 700_000 }, (_, index) => line(index)).join(""));
const elapsed = summarize(Array.from({ length: 5 }, () => time(() => spawnSync(program, { input: log, maxBuffer: 1 << 28 })))).median;
console.log("throughput on a log", (log.length / 1e3 / elapsed).toFixed(0), "MB/s");
