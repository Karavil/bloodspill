import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fake } from "./fake-secrets.ts";

const program = join(import.meta.dir, "../build/bloodspill");
const URL = "postgres://app:" + fake(24) + "@db.lab.io/x";
const HIDDEN = "postgres://app:[REDACTED:DB_URL]@db.lab.io/x";
const TEXT = URL + " ada@lovelace.org ORD-123456";

function createHome(files: Record<string, string> = {}): string {
  const home = mkdtempSync(join(tmpdir(), "bloodspill-cli-"));
  for (const [name, content] of Object.entries({ "project/.git/HEAD": "", "project/src/deep/x": "", ...files })) {
    mkdirSync(dirname(join(home, name)), { recursive: true });
    writeFileSync(join(home, name), content);
  }
  return home;
}

type Options = { home?: string; env?: Record<string, string>; input?: string | Buffer };

function run(args: string[], { home = createHome(), env = {}, input = TEXT }: Options = {}) {
  const result = Bun.spawnSync([program, ...args], {
    stdin: Buffer.from(input),
    env: { HOME: home, PATH: process.env.PATH!, ...env },
    cwd: join(home, "project/src/deep"),
  });
  return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

describe("modes", () => {
  test.each([[[]], [["--redact"]]])("filter with %p", (args) => {
    expect(run(args)).toEqual({ code: 0, stdout: HIDDEN + " ada@lovelace.org ORD-123456", stderr: "" });
  });
  test("Blood replay tokens pass the rules and the network", () => {
    const input = [
      "  replay token: bt1_10_water_fall_505_0_1_3884",
      "api_key: bt1_10_water_fall_505_0_1_3884",
      "session token bt1_8_property_6402547591711310993_8510840093973378773",
      "token=bt1_10_water_fall_505_0_4_4_1_0_3_3_3_3_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0_0",
    ].join("\n");
    expect(run([], { input }).stdout).toBe(input);
    expect(run([], { input: "  password: correct-horse-battery-99" }).stdout).toBe("  password: [REDACTED:PASSWORD]");
    expect(run([], { input: "  api token: sk_live_" + fake(24) }).stdout).toBe("  api token: [REDACTED:STRIPE_KEY]");
  });
  test("--check counts and never prints a value", () => {
    expect(run(["--check", "--enable=pii"])).toEqual({ code: 1, stdout: "DB_URL 1\nEMAIL 1\n", stderr: "" });
    expect(run(["--check"], { input: "hello\n" })).toEqual({ code: 0, stdout: "", stderr: "" });
  });
  test("--json", () => {
    const result = run(["--json"], { input: URL + "\n" + URL + ' "\\ \u0001 é' });
    expect(JSON.parse(result.stdout)).toEqual({ redacted: HIDDEN + "\n" + HIDDEN + ' "\\ \u0001 é', changed: true, counts: { DB_URL: 2 } });
    expect(JSON.parse(run(["--json"], { input: Buffer.from([255, 65]) }).stdout)).toEqual({ redacted: "\ufffdA", changed: false, counts: {} });
  });
  test("a record separator passes through and splits rules", () => {
    const input = "password:\n\x1e\n" + fake(20) + "\n\x1e\n" + URL;
    expect(run([], { input }).stdout).toBe(input.replace(URL, HIDDEN));
  });
  test.each(["BLOODSPILL_UNHIDE", "CAPY_UNHIDE_SECRETS"])("%s=1 shows everything", (name) => {
    expect(run([], { env: { [name]: "1" } }).stdout).toBe(TEXT);
    expect(run(["--check"], { env: { [name]: "1" } }).code).toBe(0);
    expect(JSON.parse(run(["--json"], { env: { [name]: "1" } }).stdout)).toEqual({ redacted: TEXT, changed: false, counts: {} });
    expect(run([], { env: { [name]: "0" } }).stdout).not.toBe(TEXT);
  });
  test.each([
    [["--nope"], "--nope is not an option"],
    [["--enable"], "--enable needs a value"],
    [["--enable", "secrets,nope"], '--enable: "nope" is not a category'],
    [["--config", "/nope.toml"], "cannot read /nope.toml"],
    [["exec"], "exec needs a shell"],
    [["attach", "x"], "attach needs the process ID"],
  ])("%p fails with a reason", (args, reason) => {
    const result = run(args);
    expect([result.code, result.stdout]).toEqual([2, ""]);
    expect(result.stderr).toStartWith("bloodspill: " + reason);
  });
});

describe("categories", () => {
  const MAIL = "[REDACTED:EMAIL]";
  test.each([
    [["--enable", "pii"], {}, [HIDDEN, MAIL]],
    [["--enable", "pii", "--disable", "pii.email"], {}, [HIDDEN, "ada@lovelace.org"]],
    [["--categories", "pii.email"], {}, [URL, MAIL]],
    [["--disable", "secrets"], {}, [URL, "ada@lovelace.org"]],
    [[], { BLOODSPILL_CATEGORIES: "pii" }, [URL, MAIL]],
    [[], { BLOODSPILL_CATEGORIES: "secrets,pii", BLOODSPILL_DISABLE: "secrets.urls" }, [URL, MAIL]],
    [["--enable", "secrets"], { BLOODSPILL_DISABLE: "all" }, [HIDDEN, "ada@lovelace.org"]],
  ])("%p with %p", (args, env, [url, mail]) => {
    expect(run(args, { env: env as Record<string, string> }).stdout).toBe(url + " " + mail + " ORD-123456");
  });
});

describe("config files", () => {
  const rule = "[[rule]]\nlabel = 'ORDER'\npattern = 'ORD-\\d+'\n";
  const user = ".config/bloodspill/config.toml";
  test("the user's file and the project's file add up", () => {
    const home = createHome({ [user]: "enable = ['pii.email']\n", "project/.bloodspill.toml": rule });
    expect(run([], { home }).stdout).toBe(HIDDEN + " [REDACTED:EMAIL] [REDACTED:ORDER]");
  });
  test("the search stops at the project", () => {
    const home = createHome({ ".bloodspill.toml": rule });
    expect(run([], { home }).stdout).toEndWith("ORD-123456");
  });
  test.each([["--config"], ["BLOODSPILL_CONFIG"]])("%s replaces both files", (way) => {
    const home = createHome({ [user]: "enable = ['pii']\n", "project/.bloodspill.toml": rule, "other.toml": "disable = ['secrets']\n" });
    const path = join(home, "other.toml");
    expect((way === "--config" ? run(["--config", path], { home }) : run([], { home, env: { BLOODSPILL_CONFIG: path } })).stdout).toBe(TEXT);
  });
  test("a project cannot turn redaction off", () => {
    const home = createHome({ "project/.bloodspill.toml": "disable = ['secrets']\n" });
    const result = run([], { home });
    expect(result.stdout).toStartWith(HIDDEN);
    expect(result.stderr).toContain(".bloodspill.toml line 1: a project file can only set");
  });
  test("a mistake keeps the rest", () => {
    const home = createHome({ [user]: "enable = ['pii']\nfoo = 1\n" });
    const result = run([], { home });
    expect(result.stdout).toBe(HIDDEN + " [REDACTED:EMAIL] ORD-123456");
    expect(result.stderr).toBe("bloodspill: " + join(home, user) + " line 2: foo is not a setting of this section\n");
  });
});

describe("exec", () => {
  type Result = { code: number | null; signal: string | null; stdout: string; stderr: string };
  function start(command: string, shell = ["/bin/bash"], env: Record<string, string> = {}, onStart?: (pid: number) => void): Promise<Result> {
    const child = spawn(program, ["exec", ...shell], { stdio: ["ignore", "pipe", "pipe", "pipe"], env: { ...process.env, ...env } });
    (child.stdio[3] as import("node:stream").Writable).end(command);
    const result: Result = { code: null, signal: null, stdout: "", stderr: "" };
    child.stdout!.on("data", (chunk) => (result.stdout += chunk));
    child.stderr!.on("data", (chunk) => (result.stderr += chunk));
    onStart?.(child.pid!);
    return new Promise((resolve) => child.on("close", (code, signal) => resolve({ ...result, code, signal })));
  }
  test("hides both streams and keeps the exit code", async () => {
    expect(await start("echo " + URL + "; echo " + URL + " >&2; exit 7")).toEqual({
      code: 7, signal: null, stdout: HIDDEN + "\n", stderr: HIDDEN + "\n",
    });
  });
  test("passes arguments and variables, and leaves no file open", async () => {
    const result = await start("echo $0 $FOO $-; ls /proc/$$/fd | tr '\\n' ' '; echo $PPID", ["/bin/bash", "-u"], { FOO: "bar" }, () => {});
    expect(result.stdout).toMatch(/^\/bin\/bash bar \w*u\w*\n0 1 2 (?:255 )?\d+\n$/);
  });
  test("the shell is a direct child", async () => {
    let parent = 0;
    const result = await start("echo $PPID", undefined, {}, (pid) => (parent = pid));
    expect(result.stdout).toBe(parent + "\n");
  });
  test("ends with the signal that ended the shell", async () => {
    expect((await start("kill -KILL $$")).signal).toBe("SIGKILL");
    expect((await start("kill -INT $$")).signal).toBe("SIGINT");
  });
  test("passes a signal on", async () => {
    const result = await start("trap 'echo bye; exit 4' TERM; echo on; while :; do sleep 0.05; done", undefined, {}, (pid) =>
      setTimeout(() => process.kill(pid, "SIGTERM"), 400),
    );
    expect([result.code, result.stdout]).toEqual([4, "on\nbye\n"]);
  });
  test("a shell that does not exist", async () => {
    expect(await start("true", ["nosuchshell"])).toMatchObject({ code: 127, stderr: "bloodspill could not start nosuchshell: there is no such program\n" });
  });
  test("a background process that holds the output", async () => {
    const started = performance.now();
    const result = await start("sleep 6.54 & echo started");
    expect([result.code, result.stdout]).toEqual([0, "started\n"]);
    expect(result.stderr).toContain("still held its output open");
    expect(performance.now() - started).toBeLessThan(2_500);
  });
  test("BLOODSPILL_UNHIDE=1 runs the shell in place", async () => {
    expect((await start("echo " + URL, undefined, { BLOODSPILL_UNHIDE: "1" })).stdout).toBe(URL + "\n");
  });
});
