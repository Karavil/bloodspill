import assert from "node:assert/strict";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { guardCommand } from "../shared/bloodspill.mjs";
import { EMAIL, REDACTED, TOKEN, hasProgram, makeEmailSettings, makeTemporaryDirectory, run } from "./support.mjs";

for (const shell of ["bash", "zsh"]) {
  describe(shell, { skip: !hasProgram(shell) && shell + " is not installed" }, () => {
    const start = (command, options, args = ["-c"]) => run(shell, [...args, guardCommand(command)], options);

    test("redacts stdout and stderr and keeps the exit code", () => {
      const result = start("echo out " + TOKEN + "; echo err " + TOKEN + " >&2; exit 7");
      assert.equal(result.status, 7);
      assert.match(result.stdout, /^out \[REDACTED:[^\]]+\]\n$/);
      assert.match(result.stderr, /^err \[REDACTED:[^\]]+\]\n$/);
    });

    test("runs the command once, in the same kind of shell", () => {
      const directory = makeTemporaryDirectory();
      const { stdout } = start("echo x >> runs; wc -l < runs; echo ${BASH_VERSION:+bash}${ZSH_VERSION:+zsh}", { cwd: directory });
      assert.deepEqual(stdout.trim().split(/\s+/), ["1", shell]);
    });

    test("the command gets the real value, its stdin, and its working directory", () => {
      const cwd = realpathSync(makeTemporaryDirectory());
      const command = "read -r line; echo \"$line\"; pwd; [ \"$SECRET\" = " + TOKEN + " ] && echo real";
      const { stdout } = start(command, { cwd, input: "typed\n", env: { SECRET: TOKEN } });
      assert.equal(stdout, "typed\n" + cwd + "\nreal\n");
    });

    test("quotes, heredocs, and backslashes arrive unchanged", () => {
      const { stdout } = start("printf '%s|' \"it's\" 'a\\b' '$HOME'\ncat <<'END'\n$x \x60y\x60 \\z\nEND");
      assert.equal(stdout, "it's|a\\b|$HOME|$x \x60y\x60 \\z\n");
    });

    test("a second guard line does not restart the shell again", () => {
      const twice = guardCommand(guardCommand("echo " + TOKEN + "; exit 4"));
      const { status, stdout } = run("timeout", ["10", shell, "-c", twice]);
      assert.equal(status, 4);
      assert.match(stdout, /^\[REDACTED:[^\]]+\]\n$/);
    });

    test("does not leak its own variables into the command", () => {
      assert.equal(start("env | grep -c BLOODSPILL_GUARDED; echo \"[$bloodspill_script]\"").stdout, "0\n[]\n");
    });

    test("a guarded command inside a guarded command is redacted too", () => {
      const inner = guardCommand("echo " + TOKEN);
      const { stdout } = start(shell + " -c \"$INNER\" > inner; grep -c REDACTED inner", {
        cwd: makeTemporaryDirectory(),
        env: { INNER: inner },
      });
      assert.equal(stdout, "1\n");
    });

    test("functions from the login profile stay available", () => {
      const home = makeTemporaryDirectory();
      for (const file of [".bash_profile", ".zprofile"]) writeFileSync(join(home, file), "greet() { echo hello " + TOKEN + "; }\n");
      const { stdout } = start("greet", { env: { HOME: home, ZDOTDIR: home } }, ["-l", "-c"]);
      assert.match(stdout, /hello \[REDACTED:/);
    });

    test("the unhide flag shows raw output, and a decoy does not", () => {
      assert.equal(start("BLOODSPILL_UNHIDE=1 echo " + TOKEN).stdout, TOKEN + "\n");
      assert.equal(start("export CAPY_UNHIDE_SECRETS=1; echo " + TOKEN).stdout, TOKEN + "\n");
      assert.match(start("grep BLOODSPILL_UNHIDE=1 /dev/null; echo " + TOKEN).stdout, REDACTED);
    });

    test("without bloodspill, the command does not run", () => {
      const cwd = makeTemporaryDirectory();
      const missing = { BLOODSPILL_BIN: "/missing/bloodspill" };
      const { status, stdout, stderr } = start("echo ran", { cwd, env: missing });
      assert.deepEqual([status, stdout], [127, ""]);
      assert.match(stderr, /^bloodspill: not found on PATH or at BLOODSPILL_BIN, so this command did not run\./);
      assert.equal(start("echo ran", { env: { ...missing, BLOODSPILL_FAIL_OPEN: "1" } }).stdout, "ran\n");
      assert.equal(start("echo ran", { env: { ...missing, BLOODSPILL_UNHIDE: "1" } }).stdout, "ran\n");
    });

    test("a bloodspill that cannot start does not let the command run", () => {
      const binary = join(makeTemporaryDirectory(), "bloodspill");
      writeFileSync(binary, "#!/missing/interpreter\n", { mode: 0o755 });
      const { status, stdout } = start("echo ran", { env: { BLOODSPILL_BIN: binary } });
      assert.notEqual(status, 0);
      assert.equal(stdout, "");
    });

    test("needs no temporary file, which a read-only sandbox would refuse", () => {
      const env = { TMPDIR: "/missing", TMPPREFIX: "/missing/zsh" };
      const { status, stdout, stderr } = start("echo " + TOKEN + "; : " + "x".repeat(100_000), { env });
      assert.deepEqual([status, stderr], [0, ""]);
      assert.match(stdout, REDACTED);
    });

    test("an email address stays without a setting for it", () => {
      assert.equal(start("echo " + EMAIL, { cwd: makeTemporaryDirectory() }).stdout, EMAIL + "\n");
    });

    for (const [name, options] of Object.entries(makeEmailSettings())) {
      test(name + " reaches bloodspill exec", () => {
        assert.equal(start("echo " + EMAIL, options).stdout, "[REDACTED:EMAIL]\n");
      });
    }
  });
}

test("another shell stops with an explanation", { skip: !hasProgram("dash") && "dash is not installed" }, () => {
  const { status, stdout, stderr } = run("dash", ["-c", guardCommand("echo ran")]);
  assert.deepEqual([status, stdout], [126, ""]);
  assert.match(stderr, /Use bash or zsh/);
});
