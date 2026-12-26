import { describe, expect, test } from "bun:test";
import { createRedactor } from "./engine.ts";
import { RedactingStream } from "./engine.ts";
import { fake, fakeJwt, fakePem } from "./fake-secrets.ts";

const redact = createRedactor([]);

function stream(text: string, chunkSize: () => number): string {
  const redacting = new RedactingStream(redact);
  const bytes = Buffer.from(text);
  const output: Buffer[] = [];
  for (let at = 0; at < bytes.length; ) {
    const size = chunkSize();
    output.push(redacting.push(bytes.subarray(at, at + size)));
    at += size;
  }
  output.push(redacting.end());
  return Buffer.concat(output).toString();
}

describe("chunk boundaries", () => {
  test("every split gives the same output as one chunk", () => {
    const { text, body } = fakePem();
    const secrets = ["ghp_" + fake(36), fake(32), fake(24), fakeJwt(), ...body];
    const input = [
      "héllo 🎉 " + secrets[0], "API_KEY=" + secrets[1], "x postgres://app:" + secrets[2] + "@h.io/db", text,
      '{"token":"' + secrets[3] + '"}', "plain line", "done",
    ].join("\n");
    const whole = stream(input, () => 1e9);
    for (const secret of secrets) expect(whole).not.toContain(secret);
    for (let size = 1; size < 90; size += 1) expect(stream(input, () => size)).toBe(whole);
  });
  test("one line longer than the buffer", () => {
    const secrets = Array.from({ length: 60 }, () => "ghp_" + fake(36));
    const input = secrets.map((secret) => '{"n":"' + fake(20_000).replace(/\d/g, "x") + '","v":"' + secret + '"}').join(",");
    const output = stream(input, () => 65_536);
    for (const secret of secrets) expect(output).not.toContain(secret);
    expect(output.length).toBe(input.length - 60 * (40 - "[REDACTED:GITHUB_TOKEN]".length));
  });
  test("one unbroken token longer than the buffer", () => {
    const input = fake(3_000_000, "base64");
    expect(stream(input, () => 65_536)).toBe(input);
  });
  test("a long line goes out before it ends", () => {
    const redacting = new RedactingStream(redact);
    expect(redacting.push(Buffer.from("word ".repeat(100_000))).length).toBeGreaterThan(400_000);
  });
});

test("repeated openings of a pattern stay fast", () => {
  const units = [
    "token=", "TOKEN_", "WEBHOOK_", "password: ", "://a:b@", "curl -u a:", "cookie: a=", "eyJaaaaaaaa.", "https://",
    "-----BEGIN PRIVATE KEY-----", "LS0tLS1CRUdJTi", "Bearer ", "AKIA", '\\"', "a", " ",
  ];
  for (const unit of units) {
    const started = performance.now();
    stream(unit.repeat(Math.ceil(262_144 / unit.length)), () => 65_536);
    expect([unit, performance.now() - started < 3_000]).toEqual([unit, true]);
  }
});

describe("private keys", () => {
  const { text, body } = fakePem("EC PRIVATE KEY");
  const lines = text.split("\n");
  test.each([
    ["plain", lines],
    ["CRLF", lines.map((line) => line + "\r")],
    ["indented YAML", lines.map((line) => "    " + line)],
    ["added in a diff", lines.map((line) => "+" + line)],
    ["cat -n", lines.map((line, index) => "     " + (index + 1) + "\t" + line)],
    ["grep -n", lines.map((line, index) => "certs/key.pem-" + (index + 1) + "-" + line)],
    ["string literals", lines.map((line) => '  "' + line + '\\n" +')],
    ["encrypted", [lines[0]!, "Proc-Type: 4,ENCRYPTED", "DEK-Info: AES-256-CBC,0123456789ABCDEF", "", ...lines.slice(1)]],
    ["PGP", ["-----BEGIN PGP PRIVATE KEY BLOCK-----", "Version: GnuPG v2", "", ...body, "-----END PGP PRIVATE KEY BLOCK-----"]],
    ["cut short", lines.slice(0, 6)],
  ])("%s", (_name, printed) => {
    const output = stream(["before", ...printed, "after the key"].join("\n"), () => 1e9);
    for (const line of body) expect(output).not.toContain(line);
    expect(output).toStartWith("before\n");
    expect(output).toEndWith("\nafter the key");
    expect(output.match(/\[REDACTED:PRIVATE_KEY\]/g)).toHaveLength(1);
  });
  test("code that names the marker keeps the lines after it", () => {
    const code = 'const BEGIN = "-----BEGIN PRIVATE KEY-----";\nimport x from "./packages/vault/src/private/resolver/service";\n\nexport const a = 1;\n';
    expect(stream(code, () => 1e9)).toBe(code);
    const marker = "-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n";
    expect(stream(marker, () => 1e9)).toBe(marker);
  });
});

describe("idle release", () => {
  test("holds a line that may contain a secret and the word still being written", () => {
    const redacting = new RedactingStream(redact);
    redacting.push(Buffer.from("password: abc"));
    expect(redacting.releaseIdle().toString()).toBe("");
    redacting.end();
    redacting.push(Buffer.from("building 12% gh"));
    expect(redacting.releaseIdle().toString()).toBe("building 12% ");
    expect(redacting.end().toString()).toBe("gh");
  });
});
