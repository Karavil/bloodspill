import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NOTICE, quote } from "../lib/bloodspill.mjs";
import { guardedSessionFile, unhideMark } from "../lib/session.mjs";

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const event = JSON.parse(readFileSync(0, "utf8"));

function deleteOldSessions(directory) {
  for (const name of readdirSync(directory)) {
    const file = join(directory, name);
    if (Date.now() - statSync(file).mtimeMs > MONTH_MS) rmSync(file, { force: true });
  }
}

if (event.hook_event_name === "SessionStart" && process.env.CLAUDE_ENV_FILE && process.env.CLAUDE_PLUGIN_DATA) {
  const guard = fileURLToPath(new URL("../lib/guard.sh", import.meta.url));
  // guard.sh searches the whole shell script, which includes this line, for the mark, so the mark is split here.
  const [name, id] = unhideMark(event.session_id).split(":");
  const sessionArg = event.session_id ? " " + quote("claude-code:" + event.session_id) : "";
  appendFileSync(
    process.env.CLAUDE_ENV_FILE,
    "BLOODSPILL_UNHIDE_MARK=" + quote(name + ":") + quote(id) + "\n. " + quote(guard) + sessionArg + " || exit 126\n",
  );
  const marker = guardedSessionFile(event.session_id);
  mkdirSync(dirname(marker), { recursive: true });
  writeFileSync(marker, "");
  deleteOldSessions(dirname(marker));
}

console.log(
  JSON.stringify({ hookSpecificOutput: { hookEventName: event.hook_event_name, additionalContext: NOTICE } }),
);
