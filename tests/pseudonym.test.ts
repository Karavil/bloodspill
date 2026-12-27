import { afterAll, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadKnownSecrets as loadFallbackKnown } from "../fallback/known-secrets.ts";
import { deriveKeyBytes, normalizeForPseudonym, resolveFallbackSessionKey } from "../fallback/pseudonym.ts";
import { createRedactor as createFallbackRedactor } from "../fallback/redact.ts";
import { RedactingStream as FallbackStream } from "../fallback/redacting-stream.ts";
import { fake, fakeJwt, fakePem } from "./fake-secrets.ts";
import { callHook, runBash, wrap } from "./hook-harness.ts";

const program = join(import.meta.dir, "../build/bloodspill");
const work = mkdtempSync(join(tmpdir(), "bloodspill-pseudonym-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const TEST_HEX_A = "0123456789abcdef".repeat(4);
const TEST_HEX_B = "fedcba9876543210".repeat(4);

function expectedTag(keyHex: string, label: string, rawValue: string): string {
  const key = Buffer.from(keyHex, "hex");
  const norm = normalizeForPseudonym(label, rawValue);
  const hex = createHmac("sha256", key)
    .update(Buffer.from(label, "latin1"))
    .update(Buffer.from([0]))
    .update(Buffer.from(norm, "latin1"))
    .digest("hex")
    .slice(0, 8);
  return `[REDACTED:${label}#${hex}]`;
}

function makeHome(files: Record<string, string> = {}): string {
  const home = mkdtempSync(join(work, "home-"));
  for (const [name, content] of Object.entries({ "project/.git/HEAD": "", ...files })) {
    mkdirSync(dirname(join(home, name)), { recursive: true });
    writeFileSync(join(home, name), content);
  }
  return home;
}

function runCli(args: string[], opts: { home?: string; env?: Record<string, string>; input?: string } = {}) {
  const home = opts.home ?? makeHome();
  const res = Bun.spawnSync([program, ...args], {
    stdin: Buffer.from(opts.input ?? ""),
    env: { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"), PATH: process.env.PATH!, ...opts.env },
    cwd: join(home, "project"),
  });
  return { code: res.exitCode, stdout: res.stdout.toString(), stderr: res.stderr.toString(), home };
}

describe("pseudonym mode CLI, TOML, and env", () => {
  test("default mode stays plain [REDACTED:TYPE] and creates no session files", () => {
    const home = makeHome();
    const res = runCli(["--enable", "pii.email", "--session", "s-plain"], { home, input: "alice@school.edu" });
    expect(res.code).toBe(0);
    expect(res.stdout).toBe("[REDACTED:EMAIL]");
    expect(existsSync(join(home, ".cache/bloodspill/sessions"))).toBe(false);
  });

  test("--pseudonym emits deterministic 8-hex tags within one run and fresh keys across runs", () => {
    const input = "Alice@School.EDU -> alice@school.edu -> bob@school.edu";
    const r1 = runCli(["--enable", "pii.email", "--pseudonym"], { input });
    const r2 = runCli(["--enable", "pii.email", "--pseudonym"], { input });
    expect(r1.code).toBe(0);
    const m1 = [...r1.stdout.matchAll(/\[REDACTED:EMAIL#([0-9a-f]{8})\]/g)].map((m) => m[1]);
    const m2 = [...r2.stdout.matchAll(/\[REDACTED:EMAIL#([0-9a-f]{8})\]/g)].map((m) => m[1]);
    expect(m1).toHaveLength(3);
    expect(m1[0]).toBe(m1[1]);
    expect(m1[0]).not.toBe(m1[2]);
    expect(m1[0]).not.toBe(m2[0]);
  });

  test("user config [redact] mode = pseudonym works, --no-pseudonym overrides it, and project config is rejected", () => {
    const home = makeHome({
      ".config/bloodspill/config.toml": 'enable = ["pii.email"]\n[redact]\nmode = "pseudonym"\n',
    });
    const on = runCli([], { home, env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A }, input: "ada@school.edu" });
    expect(on.stdout).toBe(expectedTag(TEST_HEX_A, "EMAIL", "ada@school.edu"));
    const otherKey = runCli([], { home, env: { BLOODSPILL_SESSION_KEY: TEST_HEX_B }, input: "ada@school.edu" });
    expect(otherKey.stdout).toBe(expectedTag(TEST_HEX_B, "EMAIL", "ada@school.edu"));
    expect(otherKey.stdout).not.toBe(on.stdout);
    const offFlag = runCli(["--no-pseudonym"], { home, env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A }, input: "ada@school.edu" });
    expect(offFlag.stdout).toBe("[REDACTED:EMAIL]");
    const offEnv = runCli([], { home, env: { BLOODSPILL_PSEUDONYM: "0", BLOODSPILL_SESSION_KEY: TEST_HEX_A }, input: "ada@school.edu" });
    expect(offEnv.stdout).toBe("[REDACTED:EMAIL]");

    const untrusted = makeHome({
      "project/.bloodspill.toml": 'enable = ["pii.email"]\n[redact]\nmode = "pseudonym"\n',
    });
    const proj = runCli([], { home: untrusted, input: "ada@school.edu" });
    expect(proj.stdout).toBe("[REDACTED:EMAIL]");
    expect(proj.stderr).toContain(".bloodspill.toml line 3: a project file can only set");
  });

  test("--check and --json keep counts keyed by base LABEL, never per hash", () => {
    const input = "alice@school.edu bob@school.edu alice@school.edu";
    const check = runCli(["--check", "--enable", "pii.email", "--pseudonym"], {
      env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A },
      input,
    });
    expect(check.code).toBe(1);
    expect(check.stdout).toBe("EMAIL 3\n");

    const json = runCli(["--json", "--enable", "pii.email", "--pseudonym"], {
      env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A },
      input,
    });
    const parsed = JSON.parse(json.stdout);
    const alice = expectedTag(TEST_HEX_A, "EMAIL", "alice@school.edu");
    const bob = expectedTag(TEST_HEX_A, "EMAIL", "bob@school.edu");
    expect(parsed).toEqual({
      redacted: `${alice} ${bob} ${alice}`,
      changed: true,
      counts: { EMAIL: 3 },
    });
  });

  test("normalization across PII formats, domain separation, and AWS key chaining", () => {
    const awsId = "AKIA" + fake(16, "upper");
    const awsSecret = fake(40, "base64");
    const input = [
      "email1=Alice@School.edu email2=alice@school.edu",
      "p1=(415) 555-2671 p2=415-555-2671 p3=+1 415 555 2671 p4=+44 20 7946 0958",
      "ssn=123-45-6789 card1=4111-1111-1111-1111 card2=4111 1111 1111 1111",
      "ip1=2606:4700:4700::1111 ip2=2606:4700:4700::1111",
      "CREDENTIALS\t" + awsId + "\t2027-01-01T00:00:00+00:00\t" + awsSecret,
    ].join("\n");
    const res = runCli(["--enable", "pii", "--pseudonym"], { env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A }, input });
    const lines = res.stdout.split("\n");
    expect(lines[0]).toBe(`email1=${expectedTag(TEST_HEX_A, "EMAIL", "alice@school.edu")} email2=${expectedTag(TEST_HEX_A, "EMAIL", "alice@school.edu")}`);
    const phoneUs = expectedTag(TEST_HEX_A, "PHONE", "415-555-2671");
    const phoneUk = expectedTag(TEST_HEX_A, "PHONE", "+44 20 7946 0958");
    expect(lines[1]).toBe(`p1=${phoneUs} p2=${phoneUs} p3=${phoneUs} p4=${phoneUk}`);
    const card = expectedTag(TEST_HEX_A, "CREDIT_CARD", "4111111111111111");
    expect(lines[2]).toBe(`ssn=${expectedTag(TEST_HEX_A, "SSN", "123456789")} card1=${card} card2=${card}`);
    expect(lines[4]).toContain(expectedTag(TEST_HEX_A, "AWS_ACCESS_KEY_ID", awsId));
    expect(lines[4]).toContain(expectedTag(TEST_HEX_A, "AWS_SECRET_KEY", awsSecret));
    expect(lines[4]).not.toContain(awsSecret);
  });

  test("multiline PEM private key gets consistent pseudonym tag across repeated blocks", () => {
    const { text } = fakePem("EC PRIVATE KEY");
    const input = text + "\n---\n" + text + "\n";
    const res = runCli(["--pseudonym"], { env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A }, input });
    const tags = [...res.stdout.matchAll(/\[REDACTED:PRIVATE_KEY#([0-9a-f]{8})\]/g)].map((m) => m[1]);
    expect(tags).toHaveLength(2);
    expect(tags[0]).toBe(tags[1]);
  });
});

describe("session key lifecycle and security invariants", () => {
  test("--session shares one 0600 key file across commands and isolates different sessions", () => {
    const home = makeHome({
      ".config/bloodspill/config.toml": 'enable = ["pii.email"]\n[redact]\nmode = "pseudonym"\n',
    });
    const a1 = runCli(["--session", "session-alpha"], { home, input: "alice@school.edu" });
    const a2 = runCli(["--session", "session-alpha"], { home, input: "ALICE@SCHOOL.EDU" });
    const b1 = runCli(["--session", "session-beta"], { home, input: "alice@school.edu" });
    expect(a1.stdout).toMatch(/^\[REDACTED:EMAIL#[0-9a-f]{8}\]$/);
    expect(a1.stdout).toBe(a2.stdout);
    expect(b1.stdout).not.toBe(a1.stdout);

    const dir = join(home, ".cache/bloodspill/sessions");
    const files = readdirSync(dir);
    expect(files).toHaveLength(2);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    for (const file of files) {
      expect(statSync(join(dir, file)).mode & 0o777).toBe(0o600);
    }
  });

  test("concurrent processes creating the same session key file converge on one key", async () => {
    const home = makeHome();
    const keyFile = join(home, "shared/team.key");
    const runs = await Promise.all(
      Array.from({ length: 8 }, () =>
        new Promise<string>((resolve, reject) => {
          const p = Bun.spawn([program, "--enable", "pii.email", "--pseudonym", "--session-key-file", keyFile], {
            stdin: Buffer.from("student@school.edu"),
            env: { HOME: home, PATH: process.env.PATH! },
          });
          new Response(p.stdout).text().then((out) => p.exited.then((code) => (code === 0 ? resolve(out) : reject(new Error("exit " + code)))));
        }),
      ),
    );
    expect(new Set(runs).size).toBe(1);
    expect(runs[0]).toMatch(/^\[REDACTED:EMAIL#[0-9a-f]{8}\]$/);
    expect(statSync(keyFile).mode & 0o777).toBe(0o600);
  });

  test("config [redact] key_file supports ~/ expansion and shares one key across sessions", () => {
    const home = makeHome({
      ".config/bloodspill/config.toml": 'enable = ["pii.email"]\n[redact]\nmode = "pseudonym"\nkey_file = "~/shared-team.key"\n',
    });
    const s1 = runCli(["--session", "s-1"], { home, input: "ada@school.edu" });
    const s2 = runCli(["--session", "s-2"], { home, input: "ADA@SCHOOL.EDU" });
    expect(s1.code).toBe(0);
    expect(s1.stdout).toMatch(/^\[REDACTED:EMAIL#[0-9a-f]{8}\]$/);
    expect(s1.stdout).toBe(s2.stdout);
    expect(statSync(join(home, "shared-team.key")).mode & 0o777).toBe(0o600);
  });

  test("symlink at --session-key-file is refused", () => {
    const home = makeHome({ "target.key": TEST_HEX_A + "\n" });
    const link = join(home, "evil.key");
    symlinkSync(join(home, "target.key"), link);
    const res = runCli(["--pseudonym", "--session-key-file", link], { home, input: "hello" });
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("cannot read session key file");
  });

  test("BLOODSPILL_SESSION_KEY is stripped from exec child environment and redacted in filter output", async () => {
    const child = spawn(program, ["exec", "--pseudonym", "/bin/bash"], {
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      env: { ...process.env, BLOODSPILL_SESSION_KEY: TEST_HEX_A },
    });
    const chunks: Buffer[] = [];
    child.stdout!.on("data", (d: Buffer) => chunks.push(d));
    (child.stdio[3] as import("node:stream").Writable).end('printf "in_env=[%s]\n" "${BLOODSPILL_SESSION_KEY-unset}"');
    const code = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    const out = Buffer.concat(chunks).toString();
    expect(code).toBe(0);
    expect(out).toBe("in_env=[unset]\n");

    const filtered = runCli(["--pseudonym"], {
      env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A },
      input: "leaked=" + TEST_HEX_A,
    });
    expect(filtered.stdout).not.toContain(TEST_HEX_A);
    expect(filtered.stdout).toMatch(/^leaked=\[REDACTED:BLOODSPILL_SESSION_KEY#[0-9a-f]{8}\]$/);
  });
});

describe("JS fallback parity with native Blood binary", () => {
  test("native binary and JS fallback emit byte-identical pseudonym tags for the same key", () => {
    const token = "ghp_" + fake(36);
    const dbPass = fake(24);
    const bearer = fake(36);
    const envSecret = "opaque-" + fake(32);
    const awsId = "AKIA" + fake(16, "upper");
    const awsSecret = fake(40, "base64");
    const { text: pem } = fakePem("PRIVATE KEY");
    const jwt = fakeJwt();
    const input = [
      `token1=${token} token2=${token}`,
      `postgres://app:${dbPass}@db.prod.io:5432/main`,
      `Authorization: Bearer ${bearer}`,
      `MY_APP_SECRET=${envSecret} encoded=${encodeURIComponent(envSecret)}`,
      `CREDENTIALS\t${awsId}\t2027-01-01T00:00:00+00:00\t${awsSecret}`,
      `jwt=${jwt}`,
      `mysql -u root -pMaple-River-88! orders`,
      `password is correct-horse-battery`,
      pem,
    ].join("\n") + "\n";

    const native = runCli(["--pseudonym", "--no-model"], {
      env: { BLOODSPILL_SESSION_KEY: TEST_HEX_A, MY_APP_SECRET: envSecret },
      input,
    });
    expect(native.code).toBe(0);

    const key = deriveKeyBytes(Buffer.from(TEST_HEX_A, "utf8"))!;
    const known = loadFallbackKnown({ MY_APP_SECRET: envSecret }, "/nonexistent");
    const fbRedact = createFallbackRedactor(known, { pseudonymKey: key });
    const fbStream = new FallbackStream(fbRedact, key);
    const fbOut = Buffer.concat([fbStream.push(Buffer.from(input, "latin1")), fbStream.end()]).toString("latin1");

    expect(fbOut).toBe(native.stdout);
    expect(fbOut).toContain(expectedTag(TEST_HEX_A, "GITHUB_TOKEN", token));
    expect(fbOut).toContain(expectedTag(TEST_HEX_A, "DB_URL", dbPass));
    expect(fbOut).toContain(expectedTag(TEST_HEX_A, "MY_APP_SECRET", envSecret));
    expect(fbOut).toContain(expectedTag(TEST_HEX_A, "AWS_SECRET_KEY", awsSecret));
  });

  test("fallback key resolver honors user config [redact] and session key file", () => {
    const home = makeHome({
      ".config/bloodspill/config.toml": '[redact]\nmode = "pseudonym"\n',
    });
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache") };
    const k1 = resolveFallbackSessionKey(env, { session: "capy:thread-1" })!;
    const k2 = resolveFallbackSessionKey(env, { session: "capy:thread-1" })!;
    const k3 = resolveFallbackSessionKey(env, { session: "capy:thread-2" })!;
    expect(k1.equals(k2)).toBe(true);
    expect(k1.equals(k3)).toBe(false);
  });
});

describe("Capy plugin session correlation", () => {
  test("two bash commands in the same Capy thread get identical pseudonym tags; a different thread gets a fresh key", async () => {
    const home = makeHome({
      ".config/bloodspill/config.toml": 'enable = ["pii.email", "pii.phone"]\n[redact]\nmode = "pseudonym"\n',
    });
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache") };
    const cmd1 = await wrap("echo 'login Alice@School.edu (415) 555-2671'", { rootThreadId: "jam_thread_A", threadId: "jam_thread_A" });
    const cmd2 = await wrap("echo 'retry alice@school.edu +1-415-555-2671'", { rootThreadId: "jam_thread_A", threadId: "jam_sub_A1" });
    const cmd3 = await wrap("echo 'other alice@school.edu 415.555.2671'", { rootThreadId: "jam_thread_B", threadId: "jam_thread_B" });

    const [r1, r2, r3] = await Promise.all([runBash(cmd1, { env }), runBash(cmd2, { env }), runBash(cmd3, { env })]);
    const tags = (s: string) => [...s.matchAll(/\[REDACTED:(?:EMAIL|PHONE)#[0-9a-f]{8}\]/g)].map((m) => m[0]);
    expect(tags(r1.stdout.toString())).toHaveLength(2);
    expect(tags(r1.stdout.toString())).toEqual(tags(r2.stdout.toString()));
    expect(tags(r3.stdout.toString())[0]).not.toBe(tags(r1.stdout.toString())[0]);
    expect(tags(r3.stdout.toString())[1]).not.toBe(tags(r1.stdout.toString())[1]);
  });

  test("Capy JS fallback also correlates across commands in the same thread", async () => {
    const home = makeHome({
      ".config/bloodspill/config.toml": '[redact]\nmode = "pseudonym"\n',
    });
    const env = { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache") };
    const dir = join(work, "fallback-session-test");
    const token = "ghp_" + fake(36);
    const h1 = await callHook("echo " + token, dir, "riscv64", { rootThreadId: "jam_fb_1" });
    const h2 = await callHook("echo " + token, dir, "riscv64", { rootThreadId: "jam_fb_1" });
    const h3 = await callHook("echo " + token, dir, "riscv64", { rootThreadId: "jam_fb_2" });
    const [r1, r2, r3] = await Promise.all([
      runBash(h1!.input!.command, { env }),
      runBash(h2!.input!.command, { env }),
      runBash(h3!.input!.command, { env }),
    ]);
    expect(r1.stdout.toString()).toMatch(/^\[REDACTED:GITHUB_TOKEN#[0-9a-f]{8}\]\n$/);
    expect(r1.stdout.toString()).toBe(r2.stdout.toString());
    expect(r3.stdout.toString()).not.toBe(r1.stdout.toString());
  });
});
