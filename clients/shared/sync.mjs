// Each client is installed on its own, so each one carries a copy of these files.
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const FILES = ["bloodspill.mjs", "guard.sh", "unhide-flag.mjs"];
export const CLIENTS = ["claude-code", "codex", "opencode", "pi"];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const client of CLIENTS) {
    const target = new URL("../" + client + "/lib/", import.meta.url);
    mkdirSync(target, { recursive: true });
    for (const file of FILES) copyFileSync(new URL(file, import.meta.url), new URL(file, target));
  }
}
