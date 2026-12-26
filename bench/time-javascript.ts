/** Times the JavaScript rules in process, as main.blood does for the native ones. */
import { readFileSync } from "node:fs";
import { createRedactor } from "../fallback/redact.ts";

const redact = createRedactor([]);
const text = readFileSync(process.argv[2]!, "latin1");
const now = process.hrtime.bigint;
const chunks: string[] = [];
for (let at = 0; at < text.length; ) {
  let end = text.indexOf("\n", Math.min(at + 65_535, text.length));
  end = end < 0 ? text.length : end + 1;
  chunks.push(text.slice(at, end));
  at = end;
}
const started = now();
for (const chunk of chunks) redact(chunk);
const ns = Number(now() - started);
const lines = text.split("\n", 200_000);
if (lines.at(-1) === "") lines.pop();
const times = lines.map((line) => {
  const from = now();
  redact(line);
  return Number(now() - from);
});
times.sort((a, b) => a - b);
console.log(JSON.stringify({ bytes: text.length, ns, p50: times[times.length >> 1], p99: times[Math.floor((times.length * 99) / 100)] }));
