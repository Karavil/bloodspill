import { spawn } from "node:child_process";
import { closeSync, readFileSync } from "node:fs";
import { constants } from "node:os";
import type { Readable, Writable } from "node:stream";
import { loadKnownSecrets } from "./known-secrets.ts";
import { resolveFallbackSessionKey } from "./pseudonym.ts";
import { createRedactor, type Redact } from "./redact.ts";
import { RedactingStream } from "./redacting-stream.ts";

const COMMAND_FD = 3;
const IDLE_MS = 1_000;
const HELD_OUTPUT_MS = 1_000;
const TERMINAL_FORWARD_MS = 2_000;
const FORWARDED = ["SIGHUP", "SIGINT", "SIGQUIT", "SIGTERM", "SIGUSR1", "SIGUSR2", "SIGWINCH"] as const;

function readCommand(): string {
  const command = readFileSync(COMMAND_FD, "utf8");
  closeSync(COMMAND_FD);
  return command.replace(/\n$/, "");
}

function restoreEnvironment(hadNodeOptions: boolean, nodeOptions: string): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  delete environment.NODE_OPTIONS;
  if (process.versions.electron !== undefined) delete environment.ELECTRON_RUN_AS_NODE;
  if (hadNodeOptions) environment.NODE_OPTIONS = nodeOptions;
  if (process.stdout.isTTY) environment.PYTHONUNBUFFERED ??= "1";
  return environment;
}

/** The profile's functions exist only in a login shell, which costs a second profile load. */
function usesProfileFunction(command: string, functions: string): boolean {
  const names = new Set(functions.split("\n").filter(Boolean));
  return (command.match(/[A-Za-z_][\w-]*/g) ?? []).some((word) => names.has(word));
}

function pipeRedacted(source: Readable, target: Writable, redact: Redact, pseudonymKey?: Buffer) {
  const stream = new RedactingStream(redact, pseudonymKey);
  let idle: NodeJS.Timeout | undefined;
  let isDone = false;
  let reportDone: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    reportDone = resolve;
  });
  const finish = () => {
    if (isDone) return;
    isDone = true;
    clearTimeout(idle);
    source.destroy();
    const rest = stream.end();
    if (target.destroyed || target.errored) reportDone();
    else target.write(rest, () => reportDone());
  };
  source.on("data", (chunk: Buffer) => {
    clearTimeout(idle);
    const output = stream.push(chunk);
    if (output.length > 0 && !target.write(output)) {
      source.pause();
      target.once("drain", () => source.resume());
    }
    idle = setTimeout(() => {
      const ready = stream.releaseIdle();
      if (ready.length > 0) target.write(ready);
    }, IDLE_MS);
  });
  source.on("end", finish);
  source.on("error", finish);
  target.on("error", finish);
  return { done, finish, isDone: () => isDone };
}

function exitLike(code: number | null, signal: NodeJS.Signals | null): void {
  if (signal === null) process.exit(code ?? 1);
  process.removeAllListeners(signal);
  process.kill(process.pid, signal);
  setTimeout(() => process.exit(128 + constants.signals[signal]), 100);
}

function run(): void {
  const [shell = "/bin/bash", hadNodeOptions = "", nodeOptions = "", functions = "", session = ""] =
    process.argv.slice(2);
  const command = readCommand();
  const environment = restoreEnvironment(hadNodeOptions === "set", nodeOptions);
  const pseudonymKey = resolveFallbackSessionKey(environment, { session: session || undefined });
  const redact = createRedactor(loadKnownSecrets(environment), { pseudonymKey });
  const childEnv = { ...environment };
  delete childEnv.BLOODSPILL_SESSION_KEY;
  const child = spawn(shell, [usesProfileFunction(command, functions) ? "-lc" : "-c", command], {
    env: childEnv,
    stdio: ["inherit", "pipe", "pipe"],
  });
  const output = pipeRedacted(child.stdout, process.stdout, redact, pseudonymKey);
  const errors = pipeRedacted(child.stderr, process.stderr, redact, pseudonymKey);

  for (const signal of FORWARDED) {
    process.on(signal, () => {
      if (!process.stdin.isTTY) child.kill(signal);
      else setTimeout(() => child.kill(signal), TERMINAL_FORWARD_MS).unref();
    });
  }
  child.on("error", (error) => {
    process.stderr.write("bloodspill could not start " + shell + ": " + error.message + "\n");
    process.exitCode = 127;
  });
  child.on("exit", async (code, signal) => {
    const heldOutput = setTimeout(() => {
      errors.finish();
      output.finish();
      process.stderr.write(
        "\nThe command exited, but a process it started still held its output open, so its later output was not captured. Send the output of a long-running process to a file.\n",
      );
    }, HELD_OUTPUT_MS);
    await Promise.all([output.done, errors.done]);
    clearTimeout(heldOutput);
    exitLike(code, signal);
  });
}

run();
