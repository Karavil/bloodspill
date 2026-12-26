import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scoreText } from "./engine.ts";
import { fake } from "./fake-secrets.ts";
import { CLASSES, createNetwork, createRandom, encodeNetwork, scoreSlowly } from "./fake-model.ts";

const program = join(import.meta.dir, "../build/bloodspill");
const directory = mkdtempSync(join(tmpdir(), "bloodspill-model-"));

describe("the network", () => {
  test.each([
    { width: 16, wide: 32, kernel: 5, dilations: [1, 2, 4] },
    { width: 24, wide: 48, kernel: 5, dilations: [1, 3, 9, 16] },
    { width: 20, wide: 36, kernel: 7, dilations: [1, 2] },
    { width: 32, wide: 64, kernel: 5, dilations: [1, 2, 4, 8] },
    { width: 64, wide: 128, kernel: 5, dilations: [1, 2, 4, 8, 16] },
  ])("scores as its definition does: %o", (shape) => {
    const random = createRandom(shape.width);
    const network = createNetwork(shape, random);
    const file = encodeNetwork(network);
    for (const length of [1, 7, 130]) {
      const text = Uint8Array.from({ length }, () => random() * 256);
      const expected = scoreSlowly(network, text).flat();
      const actual = scoreText(file, text);
      expect(actual.length).toBe(length * CLASSES);
      expect(Math.max(...expected.map(Math.abs))).toBeGreaterThan(0.1);
      expect(Math.max(...expected.map((value, index) => Math.abs(value - actual[index]!)))).toBeLessThan(1e-4);
    }
  });
});

/** Scores class 1 for "Q" and class 10 for "7", so that a test decides what the network finds. */
function writeLetterModel(name: string, change: (file: Buffer) => Buffer = (file) => file): string {
  const network = createNetwork({ width: 16, wide: 16, kernel: 5, dilations: [1] });
  network.embedding.weights[81 * 16] = 1;
  network.embedding.weights[55 * 16 + 1] = 1;
  network.head.bias.fill(-0.5, 1);
  network.head.weights[16] = 1;
  network.head.weights[10 * 16 + 1] = 1;
  const path = join(directory, name);
  writeFileSync(path, change(encodeNetwork(network)));
  return path;
}

function redact(text: string, env: Record<string, string>, ...options: string[]) {
  const run = Bun.spawnSync([program, ...options], { stdin: Buffer.from(text), env: { HOME: directory, ...env }, cwd: directory });
  return { stdout: run.stdout.toString(), stderr: run.stderr.toString() };
}

describe("what the network finds", () => {
  const BLOODSPILL_MODEL = writeLetterModel("letters.bsml");
  const cases: [name: string, input: string, output: string, options?: string[]][] = [
    ["a value after a name", "passphrase xQQ-4QQx next", "passphrase [REDACTED:SECRET] next"],
    ["a value with little that the network marks", "password: Qxyz4xyz next", "password: Qxyz4xyz next"],
    ["a quoted value to its closing quote", '{"token": "QQ#4,QQ", "a": 1}', '{"token": "[REDACTED:SECRET]", "a": 1}'],
    ["a value after a password flag", "db -p QQQQ-44 -h x", "db -p [REDACTED:SECRET] -h x"],
    ["another flag after a password flag", "mkdir -p --QQQQ4 QQQQ4", "mkdir -p --QQQQ4 QQQQ4"],
    ["a made value further on in the line", "the secret is now set to Qa8Qb3Qc5Qd1Qe6Q", "the secret is now set to [REDACTED:SECRET]"],
    ["no name in the line", "Qa8Qb3Qc5Qd1Qe6Q QQQQ4", "Qa8Qb3Qc5Qd1Qe6Q QQQQ4"],
    ["the line after the name", "secret\nQa8Qb3Qc5Qd1Qe6Q", "secret\nQa8Qb3Qc5Qd1Qe6Q"],
    ["a call after a name", "let key = QQQQ4(QQQQ4)", "let key = QQQQ4(QQQQ4)"],
    ["the result of a test", "PASS QQQQ-44", "PASS QQQQ-44"],
    ["a name that ends with pass", "DB_PASS QQQQ-44", "DB_PASS [REDACTED:SECRET]"],
    ["a public key", "public_key: QQQQ-44", "public_key: QQQQ-44"],
    ["a class that is off", "address: 7777", "address: 7777"],
    ["a class that is on", "address: 7777 x", "address: [REDACTED:PII] x", ["--enable", "pii.other"]],
    ["personal data without a word that names it", "count: 7777", "count: 7777", ["--enable", "pii.other"]],
    ["a category that is off", "password: QQQQ-44", "password: QQQQ-44", ["--disable", "secrets.generic"]],
    ["a rule wins", "token postgres://QQQQ4:zR8kQ2vN5xT1QQQQ@db.lab.io token: QQQQ-44", "token postgres://QQQQ4:[REDACTED:DB_URL]@db.lab.io token: [REDACTED:SECRET]"],
    ["a window in a long line", "x ".repeat(400) + "QQQQ4 " + "x ".repeat(100) + "token QQQQ-44" + " x".repeat(400), "x ".repeat(400) + "QQQQ4 " + "x ".repeat(100) + "token [REDACTED:SECRET]" + " x".repeat(400)],
  ];
  test.each(cases)("%s", (_name, input, output, options = []) => {
    expect(redact(input, { BLOODSPILL_MODEL }, ...options)).toEqual({ stdout: output, stderr: "" });
  });
  test("the flag shows everything", () => {
    expect(redact("password: QQQQ-44", { BLOODSPILL_MODEL, BLOODSPILL_UNHIDE: "1" }).stdout).toBe("password: QQQQ-44");
  });
  test.each(Array.from({ length: 40 }, (_, index) => index))("a name after %i bytes", (index) => {
    const start = ".".repeat(index);
    expect(redact(start + "TOKEN QQQQ-44", { BLOODSPILL_MODEL }).stdout).toBe(start + "TOKEN [REDACTED:SECRET]");
  });
  test("a threshold in the config", () => {
    writeFileSync(join(directory, "strict.toml"), "[model]\nenabled = true\npath = '" + BLOODSPILL_MODEL + "'\nthreshold = 0.9\n");
    expect(redact("password: QQQQ-44", { BLOODSPILL_CONFIG: "strict.toml" }).stdout).toBe("password: QQQQ-44");
  });
  test.each([
    ["not a model", () => Buffer.from("hello"), "it is not a BSML file"],
    ["cut short", (file: Buffer) => file.subarray(0, -1), "its length does not match its header"],
    ["a width of 4 billion", (file: Buffer) => (file.writeUInt32LE(2 ** 32 - 1, 8), file), "its header has a size that is not supported"],
    ["a later version", (file: Buffer) => (file.writeUInt32LE(2, 4), file), "it needs a newer version of bloodspill"],
  ] as const)("%s is reported and the rules still work", (name, change, reason) => {
    const path = writeLetterModel(name + ".bsml", change);
    const run = redact("postgres://app:zR8kQ2vN5xT1@db.lab.io", { BLOODSPILL_MODEL: path });
    expect(run.stdout).toBe("postgres://app:[REDACTED:DB_URL]@db.lab.io");
    expect(run.stderr).toBe("bloodspill: the model " + path + " is not used: " + reason + "\n");
  });
});

describe("the built-in network", () => {
  const secret = fake(32);
  const chosen = "Timber-2026-Prod!9";
  const found: [input: string, output: string][] = [
    ["ValueError: verification failed for relay_hmac_key=" + secret + " in worker", "ValueError: verification failed for relay_hmac_key=[REDACTED:SECRET] in worker"],
    ["[ingest-api] using signing secret " + secret + " (attempt=2)", "[ingest-api] using signing secret [REDACTED:SECRET] (attempt=2)"],
    ["redis-cli -h cache.example.org -p 6379 -a " + chosen + " PING", "redis-cli -h cache.example.org -p 6379 -a [REDACTED:PASSWORD] PING"],
    ['{"phone": "4158923471", "ssn": "412856391", "epoch_sec": 1766700000}', '{"phone": "[REDACTED:PHONE]", "ssn": "[REDACTED:SSN]", "epoch_sec": 1766700000}'],
    [
      '{"customer": "Maya", "shippingAddress": "742 Evergreen Terrace, Apt 4B, Springfield, IL 62704", "dob": "1994-03-17"}',
      '{"customer": "Maya", "shippingAddress": "[REDACTED:PII]", "dob": "[REDACTED:PII]"}',
    ],
  ];
  const address = "742 Evergreen Terrace, Springfield, OR 97477";
  const addresses: [input: string, output: string][] = [
    ["ship to " + address, "ship to [REDACTED:PII]"],
    ["Ship to " + address + ".", "Ship to [REDACTED:PII]."],
    ["Deliver to 1200 North Maple Avenue Apt 4B, Portland, OR 97201 by Friday", "Deliver to [REDACTED:PII] by Friday"],
    ["Ship to 8553 N Lake Street Suite 210, Reno, NV 89501", "Ship to [REDACTED:PII]"],
    ["dob:   1992-04-17, ship to " + address, "dob:   [REDACTED:PII], ship to [REDACTED:PII]"],
  ];
  test.each([...found, ...addresses])("%s", (input, output) => {
    expect(redact(input, {}, "--enable", "pii")).toEqual({ stdout: output, stderr: "" });
  });
  test.each([
    "UPDATE rate_limits SET tokens=tokens+?, updated_at=NOW() WHERE id=$1",
    "commit 9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e fix the token key order",
    "example.org/aws/credentials v1.19.16 h1:" + fake(43),
    "let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(bytes))",
    "key 01M9KDA4MZDQV6N1TQKBVXQD74 has status 200",
    'fetch("https://files.example.org/token/chart_' + fake(20) + '.png")',
    "started at 2026-12-28, 1766700000 rows, order 412856391",
    "const auth = new CanvasRenderingContext2DFactory()",
  ])("keeps %s", (input) => {
    expect(redact(input, {}, "--enable", "pii.ssn,pii.phone,pii.other").stdout).toBe(input);
  });
  test.each([
    ["the option", {}, ["--no-model"]],
    ["the variable", { BLOODSPILL_NO_MODEL: "1" }, []],
    ["the config", { BLOODSPILL_CONFIG: "off.toml" }, []],
  ] as const)("%s turns it off", (_name, env, options) => {
    writeFileSync(join(directory, "off.toml"), "[model]\nenabled = false\n");
    expect(redact(found[2]![0], env, ...options)).toEqual({ stdout: found[2]![0], stderr: "" });
  });
});
