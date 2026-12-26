import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fake, fakeJwt, fakePem } from "./fake-secrets.ts";
import { callHook, dataDirectory, runBash, runGuarded, scratch, wrap } from "./hook-harness.ts";

setDefaultTimeout(30_000);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const isAlive = (pattern: string) => Bun.spawnSync(["pgrep", "-f", pattern]).exitCode === 0;

describe("a guarded command behaves like the original", () => {
  test.each([
    ["exit code", "echo a; echo b >&2; exit 7"],
    ["missing command", "echo ok; no_such_command_xyz"],
    ["syntax error", "echo 'unterminated"],
    ["failure under set -e", "set -euo pipefail\nfalse | cat\necho unreachable"],
    ["pipeline", "seq 1 5000 | grep 7 | tail -3 | (cat; exit 3); echo \"${PIPESTATUS[@]}\""],
    ["quotes and expansions", "x=\"a  b\"; printf '%s|' \"$x\" 'it'\"'\"'s' \"$(echo `echo sub`)\" $'t\\tab'; echo \"$((1+2))\""],
    ["nested heredocs", "cat <<'EOF'\n$HOME `literal` \\\\ 'x'\nEOF\ncat <<-EOF\n\t$((40+2))\n\tEOF"],
    ["heredoc into an interpreter", "python3 - <<'PY'\nimport sys\nprint('$x', \"q\")\nsys.stderr.write('e\\n')\nsys.exit(3)\nPY"],
    ["shell identity", "echo \"$0 $# $SHLVL $-\""],
    ["login functions", "type nvm | head -1; type cd | head -1; cd /tmp && pwd"],
    ["empty stdin", "cat; read x; echo \"$?\""],
    ["file descriptors", "ls /proc/self/fd | wc -l; ls /proc/$$/fd | tr '\\n' ' '"],
    ["environment", "env | grep -v -e '^_=' -e '^PS1=' -e KEY= | sort"],
    ["limits and umask", "ulimit -n; umask; echo \"${NODE_OPTIONS-unset}\""],
    ["no trailing newline", "printf abc; printf def >&2"],
    ["carriage returns", "printf 'a\\rb\\r\\nc\\r'"],
    ["empty output", "true"],
    ["exec", "exec sh -c 'echo replaced; exit 4'"],
    ["exit trap", "trap 'echo bye' EXIT; echo hi; exit 2"],
    ["killed by a signal", "echo before; kill -TERM $$"],
    ["killed by SIGKILL", "echo before; kill -KILL $$"],
    ["child killed by a signal", "sh -c 'kill -SEGV $$'; echo \"$?\""],
    ["unicode", "echo 'héllo 🎉 ’…'"],
    ["comment at the end", "echo hi # trailing 'quote"],
    ["backslash at the end", "echo hi \\"],
  ])("%s", async (_name, command) => {
    const [native, guarded] = await Promise.all([runBash(command), runGuarded(command)]);
    const show = (run: typeof native) => ({
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString().replace(/\d+ Segm/, "Segm"),
      code: run.code,
      signal: run.signal,
    });
    expect(show(guarded)).toEqual(show(native));
  });
  test("binary output is byte-identical", async () => {
    const file = join(scratch, "random.bin");
    const bytes = Buffer.from(crypto.getRandomValues(new Uint8Array(65_536)));
    writeFileSync(file, Buffer.concat(Array.from({ length: 48 }, () => bytes)));
    const run = await runGuarded("cat " + file + "; head -c 5000 " + file + " >&2");
    expect(run.stdout.equals(readFileSync(file))).toBe(true);
    expect(run.stderr.equals(readFileSync(file).subarray(0, 5000))).toBe(true);
  });
  test("large text output is complete", async () => {
    const run = await runGuarded("seq 1 2000000");
    expect(Bun.hash(run.stdout)).toBe(Bun.hash((await runBash("seq 1 2000000")).stdout));
  });
  test("a command near the argument limit", async () => {
    const text = "x".repeat(120_000);
    const run = await runGuarded("echo '" + text + "'");
    expect(run.stdout.toString()).toBe(text + "\n");
  });
});

describe("redaction", () => {
  const token = "ghp_" + fake(36);
  const url = "postgres://app:" + fake(24) + "@db.prod.io:5432/main";
  test("environment values stay usable and their output is hidden", async () => {
    const value = "opaque " + fake(40);
    const command =
      "printenv MY_API_TOKEN; echo ${#MY_API_TOKEN}; printf %s \"$MY_API_TOKEN\" | sha256sum; printf %s \"$MY_API_TOKEN\" | base64 -w0; env | grep MY_API >&2";
    const run = await runGuarded(command, { env: { MY_API_TOKEN: value } });
    const digest = new Bun.CryptoHasher("sha256").update(value).digest("hex");
    expect(run.stdout.toString()).toStartWith(
      "[REDACTED:MY_API_TOKEN]\n47\n" + digest + "  -\n[REDACTED:MY_API_TOKEN]",
    );
    expect(run.stderr.toString()).toBe("MY_API_TOKEN=[REDACTED:MY_API_TOKEN]\n");
  });
  test("stdout and stderr stay separate", async () => {
    const run = await runGuarded("echo out " + token + "; echo err " + url + " >&2");
    expect(run.stdout.toString()).toBe("out [REDACTED:GITHUB_TOKEN]\n");
    expect(run.stderr.toString()).toBe("err postgres://app:[REDACTED:DB_URL]@db.prod.io:5432/main\n");
  });
  test("files and pipes inside the command keep raw values", async () => {
    const file = join(scratch, "raw.txt");
    const run = await runGuarded("echo " + token + " | tee " + file + " | wc -c");
    expect(run.stdout.toString()).toBe("41\n");
    expect(readFileSync(file, "utf8")).toBe(token + "\n");
  });
  test("secrets split across writes", async () => {
    const { text, body } = fakePem("OPENSSH PRIVATE KEY");
    const file = join(scratch, "slow.txt");
    writeFileSync(file, "a " + token + " b\nurl " + url + "\n" + text + "\njwt " + fakeJwt());
    const writer =
      "import sys,time\nd=open('" + file + "').read()\nfor i in range(0,len(d),7):\n  sys.stdout.write(d[i:i+7]); sys.stdout.flush(); time.sleep(0.001)";
    const output = (await runGuarded("python3 -c \"" + writer + "\"")).stdout.toString();
    expect(output).toBe(
      "a [REDACTED:GITHUB_TOKEN] b\nurl postgres://app:[REDACTED:DB_URL]@db.prod.io:5432/main\n" +
        "-----BEGIN OPENSSH PRIVATE KEY-----\n[REDACTED:PRIVATE_KEY]\n-----END OPENSSH PRIVATE KEY-----\njwt [REDACTED:JWT]",
    );
    for (const line of body) expect(output).not.toContain(line);
  });
  test("a secret that pauses mid-token", async () => {
    const run = await runGuarded("printf 'key ghp_'; sleep 1.3; echo " + token.slice(4));
    expect(run.stdout.toString()).toBe("key [REDACTED:GITHUB_TOKEN]\n");
  });
  test("this machine's own credentials", async () => {
    const files = "/etc/capy/project-env /etc/capy/git-credentials /etc/capy/gh/hosts.yml /etc/capy/cloud-access/*.jwt";
    const variables = "for name in $(compgen -e | grep -E '_(KEY|TOKEN)$'); do printenv \"$name\"; done";
    const native = await runBash("cat " + files + " 2>/dev/null; " + variables);
    const guarded = await runGuarded(
      "cat " + files + " 2>/dev/null; " + variables + "; git config --file /etc/capy/git-dynamic.conf --list",
    );
    const secrets = native.stdout.toString().match(/[A-Za-z0-9_.-]{30,}/g) ?? [];
    const leaked = secrets.filter((secret) => guarded.stdout.toString().includes(secret)).length;
    expect(leaked).toBe(0);
    if (existsSync("/etc/capy/project-env")) expect(secrets.length).toBeGreaterThan(3);
  });
});

describe("streaming and lifecycle", () => {
  test("lines arrive before the command ends", async () => {
    const seen: number[] = [];
    const command = await wrap("echo first; sleep 1; echo second");
    await runBash(command, { onData: () => seen.push(performance.now()) });
    expect(seen.length).toBe(2);
    expect(seen[1]! - seen[0]!).toBeGreaterThan(800);
  });
  test("an idle prompt is released", async () => {
    const seen: string[] = [];
    await runGuarded("printf 'Continue? '; sleep 1.6; echo done", { onData: (text) => seen.push(text) });
    expect(seen).toEqual(["Continue? ", "done\n"]);
  });
  test("a group signal keeps partial output and ends the whole tree", async () => {
    const token = "ghp_" + fake(36);
    let pid = 0;
    const command = await wrap("echo start; printf 'partial " + token + "'; sleep 98.76 | cat; echo no");
    const run = runBash(command, { onStart: (started) => (pid = started) });
    await Bun.sleep(700);
    process.kill(-pid, "SIGTERM");
    const result = await run;
    expect(result.stdout.toString()).toBe("start\npartial [REDACTED:GITHUB_TOKEN]");
    expect(result.signal).toBe("SIGTERM");
    expect(isAlive("^sleep 98.76")).toBe(false);
  });
  test.each(["SIGTERM", "SIGINT", "SIGHUP"] as const)(
    "%s sent to the leader reaches the command's trap",
    async (signal) => {
      let pid = 0;
      const command = await wrap("trap 'echo caught; exit 9' TERM INT HUP; echo ready; while :; do sleep 0.05; done");
      const run = runBash(command, { onStart: (started) => (pid = started) });
      await Bun.sleep(700);
      process.kill(pid, signal);
      const result = await run;
      expect([result.stdout.toString(), result.code]).toEqual(["ready\ncaught\n", 9]);
    },
  );
  test("a background process that holds the output does not hang the call", async () => {
    const run = await runGuarded("sleep 7.65 & echo started");
    expect(run.stdout.toString()).toBe("started\n");
    expect(run.stderr.toString()).toContain("still held its output open");
    expect(run.code).toBe(0);
    expect(run.ms).toBeLessThan(3_000);
  });
  test("a background process with its own log survives", async () => {
    const log = join(scratch, "server.log");
    const run = await runGuarded("nohup sh -c 'sleep 1; echo up' > " + log + " 2>&1 & echo ok");
    expect([run.stdout.toString(), run.stderr.toString()]).toEqual(["ok\n", ""]);
    await Bun.sleep(1_300);
    expect(readFileSync(log, "utf8")).toContain("up\n");
  });
  test("a terminal session keeps its input and hides secrets", async () => {
    const token = "ghp_" + fake(36);
    const script = join(scratch, "pty.sh");
    writeFileSync(script, await wrap("tty; read -r answer; echo \"got $answer " + token + "\"; exit 5"));
    const run = Bun.spawnSync(["script", "-qec", "/bin/bash -l " + script, "/dev/null"], {
      stdin: Buffer.from("yes\n"),
    });
    expect(run.stdout.toString()).toMatch(/\/dev\/pts\/\d+/);
    expect(run.stdout.toString()).toContain("got yes [REDACTED:GITHUB_TOKEN]");
    expect(run.exitCode).toBe(5);
  });
});

describe("unhide flag", () => {
  test.each([
    "BLOODSPILL_UNHIDE=1 psql \"$DATABASE_URL\"",
    "  BLOODSPILL_UNHIDE=1 env",
    "FOO=bar BLOODSPILL_UNHIDE=1 env",
    "BLOODSPILL_UNHIDE='1' env",
    "env BLOODSPILL_UNHIDE=1 printenv",
    "export BLOODSPILL_UNHIDE=1; env",
    "export BLOODSPILL_UNHIDE=1\nenv",
    "BLOODSPILL_UNHIDE=1; env",
    "# show the token\nset -euo pipefail\nexport A=1 BLOODSPILL_UNHIDE=1\nenv",
    "cd /workspace && BLOODSPILL_UNHIDE=1 env",
  ])("%s runs unchanged", async (command) => {
    expect(await callHook(command)).toBeNull();
  });
  test.each([
    "grep 'BLOODSPILL_UNHIDE=1' file",
    "rg BLOODSPILL_UNHIDE=1 .",
    "echo BLOODSPILL_UNHIDE=1",
    "echo hi # BLOODSPILL_UNHIDE=1",
    "# BLOODSPILL_UNHIDE=1\nenv",
    "'BLOODSPILL_UNHIDE=1 x'",
    "BLOODSPILL_UNHIDE=0 env",
    "BLOODSPILL_UNHIDE= env",
    "BLOODSPILL_UNHIDE=10 env",
    "XBLOODSPILL_UNHIDE=1 env",
    "env; BLOODSPILL_UNHIDE=1 true",
    "env A=1; BLOODSPILL_UNHIDE=1 true",
    "export; BLOODSPILL_UNHIDE=1 true",
    "set; BLOODSPILL_UNHIDE=1 true",
    "X='\nBLOODSPILL_UNHIDE=1' env",
    "cat <<'EOF'\nBLOODSPILL_UNHIDE=1\nEOF",
    "(BLOODSPILL_UNHIDE=1 true); env",
    "cd /tmp | BLOODSPILL_UNHIDE=1 env",
  ])("%s stays redacted", async (command) => {
    expect((await callHook(command))?.input?.command).toContain(command);
  });
});

test("the Capy name of the flag works too", async () => {
  expect(await callHook("CAPY_UNHIDE_SECRETS=1 env")).toBeNull();
});

test("the flag can show one kind of data", async () => {
  const command = "BLOODSPILL_UNHIDE=pii echo ada@lovelace.org " + "ghp_" + fake(36);
  const run = await runGuarded(command, { env: { BLOODSPILL_CATEGORIES: "all" } });
  expect(run.stdout.toString()).toBe("ada@lovelace.org [REDACTED:GITHUB_TOKEN]\n");
});

describe("Setup names", () => {
  test.each([
    "typecheck", "lint", "install", "start dev server", "test ci", "pull test images", "Shared disk", "Startup",
    "acme/acme:install", "acme/acme:start dev server",
  ])("%s passes through", async (command) => {
    expect(await callHook(command)).toBeNull();
  });
  test.each(["env", "git status", "bash --version", "printenv HOME", "nvm ls", "echo hi", "bin/tool x", "lint; env"])(
    "%s is guarded",
    async (command) => {
      expect((await callHook(command))?.input).toBeDefined();
    },
  );
});

describe("what the hook writes", () => {
  test("no secret value reaches the rewritten command or the disk", async () => {
    const value = fake(40);
    process.env.HOOK_API_TOKEN = value;
    const rewritten = await wrap("printenv HOOK_API_TOKEN");
    const run = await runBash(rewritten);
    delete process.env.HOOK_API_TOKEN;
    expect(run.stdout.toString()).toBe("[REDACTED:HOOK_API_TOKEN]\n");
    expect(rewritten).not.toContain(value);
    const files = readdirSync(dataDirectory);
    expect(files.length).toBe(1);
    const inherited = Object.entries(process.env)
      .filter(([name, secret]) => /KEY|TOKEN/.test(name) && secret!.length > 20)
      .map(([, secret]) => secret!);
    for (const file of files) {
      const content = readFileSync(join(dataDirectory, file), "utf8");
      expect([value, ...inherited].some((secret) => content.includes(secret))).toBe(false);
    }
  });
  test("a damaged program is replaced", async () => {
    const runner = readdirSync(dataDirectory).find((file) => file.startsWith("bloodspill-"))!;
    writeFileSync(join(dataDirectory, runner), "process.exit(0)");
    expect((await runGuarded("echo hi")).stdout.toString()).toBe("hi\n");
  });
  test("concurrent first calls agree", async () => {
    const directory = join(scratch, "concurrent");
    const results = await Promise.all(Array.from({ length: 8 }, () => callHook("echo hi", directory)));
    expect(new Set(results.map((result) => result?.input?.command)).size).toBe(1);
    expect(readdirSync(directory).length).toBe(1);
  });
  test("an unusable data directory blocks with the reason and the way around it", async () => {
    const file = join(scratch, "not-a-directory");
    writeFileSync(file, "");
    const result = await callHook("env", file);
    expect(result?.block).toContain("BLOODSPILL_UNHIDE=1");
    expect(await callHook("BLOODSPILL_UNHIDE=1 env", file)).toBeNull();
  });
  test("a missing program fails instead of running unredacted", async () => {
    const directory = join(scratch, "removed");
    mkdirSync(directory);
    const command = (await callHook("echo leaked", directory))!.input!.command;
    rmSync(directory, { recursive: true });
    const run = await runBash(command);
    expect(run.stdout.toString()).toBe("");
    expect(run.code).not.toBe(0);
  });
});

describe("on a machine without a native program", () => {
  const directory = join(scratch, "other machine");
  const run = async (command: string, env?: Record<string, string>) => {
    const result = await callHook(command, directory, "riscv64");
    if (!result?.input) throw new Error("not wrapped: " + JSON.stringify(result));
    expect(result.input.command).toContain("launch-");
    return runBash(result.input.command, { env });
  };
  test.each([
    ["exit code", "echo a; echo b >&2; exit 7"],
    ["heredoc", "cat <<'EOF'\n$HOME 'x'\nEOF"],
    ["failure under set -e", "set -euo pipefail\nfalse | cat\necho unreachable"],
    ["login functions", "type nvm | head -1; cd /tmp && pwd"],
  ])("%s", async (_name, command) => {
    const [native, guarded] = await Promise.all([runBash(command), run(command)]);
    expect([guarded.stdout.toString(), guarded.stderr.toString(), guarded.code]).toEqual([native.stdout.toString(), native.stderr.toString(), native.code]);
  });
  test("hides secrets", async () => {
    const secret = fake(24);
    const result = await run("echo \"$DATABASE_URL\"; echo \"$DATABASE_URL\" >&2", { DATABASE_URL: "postgres://app:" + secret + "@db.internal.io/x" });
    expect(result.stdout.toString() + result.stderr).not.toContain(secret);
    expect(result.stdout.toString()).toContain("[REDACTED:");
  });
});
