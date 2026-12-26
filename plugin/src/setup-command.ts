import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Exec } from "./native.ts";

const PLAIN_WORDS = /^[A-Za-z0-9][\w .@/:+-]*$/;
const QUALIFIED_SETUP_NAME = /^[\w.-]+\/[\w.-]+:[\w .@/+-]+$/;
const SILENT_SHELL_COMMANDS = new Set(["test", "install"]);
const COMMON_BUILTINS = new Set(
  (
    "alias bg break builtin caller case cd command compgen complete continue coproc declare dirs disown echo enable " +
    "eval exec exit export false fc fg for function getopts hash help history if jobs kill let local logout mapfile " +
    "popd printf pushd pwd read readarray readonly return select set shift shopt source suspend test time times trap " +
    "true type typeset ulimit umask unalias unset until wait while"
  ).split(" "),
);

function isOnPath(name: string): boolean {
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (directory === "") continue;
    const file = join(directory, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * Capy launches a Setup entry when the bash command is exactly its name, and a
 * hook receives neither the names nor whether one matched. Capy prefers a real
 * shell command over a Setup entry of the same name, so plain words that no
 * shell can run are treated as a Setup name and must reach Capy unchanged.
 * "test" and "install" print no secrets when they do run in the shell.
 */
export async function isSetupCommandName(command: string, exec: Exec): Promise<boolean> {
  const name = command.trim();
  if (QUALIFIED_SETUP_NAME.test(name)) return true;
  if (!PLAIN_WORDS.test(name)) return false;
  const first = name.split(" ", 1)[0]!;
  if (SILENT_SHELL_COMMANDS.has(first)) return /^[\w ]+$/.test(name);
  if (first.includes("/") || COMMON_BUILTINS.has(first) || isOnPath(first)) return false;
  const lookup = await exec("/bin/bash", ["-lc", 'type -t -- "$1"', "bash", first], {
    timeoutMs: 10_000,
  });
  return lookup.exitCode === 1;
}
