import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FALLBACK_SOURCE } from "./fallback-source.generated.ts";

const quote = (text: string): string => "'" + text.replaceAll("'", "'\\''") + "'";

function writeOnce(path: string, content: string): string {
  try {
    if (readFileSync(path, "utf8") === content) return path;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const temporary = path + "." + process.pid + "-" + Math.random().toString(36).slice(2);
  writeFileSync(temporary, content, { mode: 0o600 });
  renameSync(temporary, path);
  return path;
}

function buildLauncher(runner: string, session: string | undefined): string {
  const asNode = process.versions.electron === undefined ? "" : "ELECTRON_RUN_AS_NODE=1 ";
  const node = asNode + "exec " + quote(process.execPath) + " " + quote(runner);
  const sessionArg = session === undefined ? "" : " " + quote(session);
  return `NODE_OPTIONS= ${node} "\${BASH:-/bin/bash}" "\${NODE_OPTIONS+set}" "\${NODE_OPTIONS-}" "$(compgen -A function 2>/dev/null)"${sessionArg}\n`;
}

/** Runs the command under a JavaScript redactor, for a machine that has no native one yet. It hides secrets only. */
export async function wrapWithFallback(command: string, directory: string, session?: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  const hash = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 12);
  const runner = writeOnce(join(directory, "runner-" + hash(FALLBACK_SOURCE) + ".cjs"), FALLBACK_SOURCE);
  const start = buildLauncher(runner, session);
  const launcher = writeOnce(join(directory, "launch-" + hash(start) + ".sh"), start);
  const end = "BLOODSPILL_" + hash(command);
  return ". " + quote(launcher) + " 3<<'" + end + "'\n" + command + "\n" + end;
}
