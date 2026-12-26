/** Text for the benchmark. It is deterministic, so two runs measure the same bytes. */
import { fake, fakeJwt } from "../tests/fake-secrets.ts";

let state = 7;
const next = (below: number): number => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return Math.floor((state / 2 ** 32) * below);
};
const pick = <T>(items: readonly T[]): T => items[next(items.length)]!;
const hex = (length: number): string => Array.from({ length }, () => "0123456789abcdef"[next(16)]).join("");
const time = (): string => `2026-12-26T${String(next(24)).padStart(2, "0")}:${String(next(60)).padStart(2, "0")}:${String(next(60)).padStart(2, "0")}.${String(next(1000)).padStart(3, "0")}Z`;
const uuid = (): string => [8, 4, 4, 4, 12].map(hex).join("-");

const services = ["ingest", "billing", "search", "gateway", "mailer"];
const files = ["src/server.ts", "src/lib/session-store.ts", "crates/core/src/lib.rs", "packages/web/app/root.tsx", "test/cache.test.ts"];
const messages = ["connection reset by peer", "retrying after 250ms", "cache miss", "slow query took 812ms", "flushed 128 rows"];

function writeLogLine(): string {
  switch (next(8)) {
    case 0:
      return `${time()} INFO ${pick(services)} request id=${uuid()} path=/api/v1/items/${next(99999)} status=200 durationMs=${next(900)}`;
    case 1:
      return `${time()} WARN ${pick(services)}-${next(40)} ${pick(messages)}`;
    case 2:
      return `   Compiling ${pick(services)}-core v0.${next(40)}.${next(20)} (/work/crates/${pick(services)})`;
    case 3:
      return `commit ${hex(40)}`;
    case 4:
      return ` PASS  ${pick(files)} (${next(90)} tests) ${next(900)}ms`;
    case 5:
      return `10.0.${next(255)}.${next(255)} - - [26/Dec/2026:03:${next(60)}:11 +0000] "GET /static/app.${hex(8)}.js HTTP/1.1" 200 ${next(99999)}`;
    case 6:
      return `+    const ${pick(["total", "items", "result"])} = await load(${next(99)}, { cache: true });`;
    default:
      return `${pick(files)}:${next(900)}:${next(80)} - ${pick(["warning", "info"])}: ${pick(messages)}`;
  }
}

function writeJsonLine(): string {
  const items: string[] = [];
  let size = 0;
  while (size < 1950) {
    const item = JSON.stringify({ id: uuid(), sku: hex(12).toUpperCase(), name: pick(services), price: next(99999) / 100, tags: [pick(files), "a=b"], sort_key: next(999), updatedAt: time() });
    items.push(item);
    size += item.length + 1;
  }
  return '{"items":[' + items.join(",") + "]}";
}

function writeWebLine(): string {
  switch (next(6)) {
    case 0:
      return `GET https://api.example.org/v2/items?cursor=${hex(24)}&limit=50&sort=name&fields=id,name,price HTTP/2`;
    case 1:
      return `< x-request-id: ${uuid()}; x-cache: HIT; etag: W/"${hex(32)}"; cache-control: public, max-age=31536000`;
    case 2:
      return `    at Object.<anonymous> (/work/node_modules/@scope/${pick(services)}/dist/index-${hex(8)}.js:${next(9999)}:${next(99)})`;
    case 3:
      return `> authorization: Bearer ${fake(40)}`;
    case 4:
      return `  "resolved": "https://registry.example.org/${pick(services)}/-/${pick(services)}-${next(9)}.${next(9)}.${next(9)}.tgz#${hex(40)}",`;
    default:
      return `Error: request to https://${pick(services)}.example.org:8443/v1/token failed, reason: ${pick(messages)}`;
  }
}

const hard: (() => string)[] = [
  () => Array.from({ length: 120 }, () => "key=val").join("&"),
  () => "Bearer ".repeat(150),
  () => "'\"`".repeat(300) + "password=",
  () => "https://" + "user:".repeat(200) + "x",
  () => "-----BEGIN PRIVATE KEY-----" + "A".repeat(900),
  () => "token".repeat(200) + "=",
  () => "a".repeat(1000) + "@",
  () => "eyJ" + "a".repeat(300) + "." + "eyJ" + "a".repeat(300) + ".",
  () => "secret: ".repeat(60) + fake(32),
  () => Array.from({ length: 30 }, () => "api_key=" + fake(24)).join(" "),
  () => "://".repeat(300),
  () => "Cookie: " + "a=b; ".repeat(200),
  () => fakeJwt() + " " + "sk_".repeat(200),
];

const fill = (size: number, write: () => string): string => {
  const lines: string[] = [];
  for (let length = 0; length < size; ) {
    const line = write();
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join("\n") + "\n";
};

export const corpora: [name: string, text: () => string][] = [
  ["Clean developer logs", () => fill(60e6, writeLogLine)],
  ["Minified JSON, 2 KB lines", () => fill(20e6, writeJsonLine)],
  ["URLs, headers, stack traces", () => fill(20e6, writeWebLine)],
  ["Regex stress", () => fill(4e6, () => pick(hard)())],
];
