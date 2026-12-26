import { chmodSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HASH, readProgram, SIZE } from "./program.generated.ts";

export type Exec = (
  command: string,
  args?: string[],
  options?: { timeoutMs?: number },
) => Promise<{ exitCode: number | null }>;

function isInstalled(path: string): boolean {
  const file = statSync(path, { throwIfNoEntry: false });
  return file !== undefined && file.isFile() && file.size === SIZE && (file.mode & 0o100) !== 0;
}

/**
 * node:crypto and node:zlib take 6 ms to load, so only the calls that need them do that.
 *
 * Returns the path of the native redactor and unpacks it on the first call. Returns undefined on a
 * machine that cannot run it.
 */
export async function installNative(directory: string, exec: Exec): Promise<string | undefined> {
  if (process.platform !== "linux" || process.arch !== "x64") return;
  const path = join(directory, "bloodspill-" + HASH);
  if (isInstalled(path)) return path;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodSync(directory, 0o700);
  const temporary = path + "." + process.pid + "-" + Math.random().toString(36).slice(2);
  const { brotliDecompressSync } = await import("node:zlib");
  writeFileSync(temporary, brotliDecompressSync(Buffer.from(readProgram(), "base64")), { mode: 0o700 });
  const check = await exec(temporary, ["--version"], { timeoutMs: 10_000 });
  if (check.exitCode === 0) {
    renameSync(temporary, path);
    return path;
  }
  rmSync(temporary);
}
