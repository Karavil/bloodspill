import { existsSync, readFileSync } from "node:fs";
import { guardCommand, hasUnhideFlag } from "../lib/bloodspill.mjs";
import { guardedSessionFile, unhideMark } from "../lib/session.mjs";

const event = JSON.parse(readFileSync(0, "utf8"));
const { command } = event.tool_input;

if (typeof command === "string") {
  let updated = command;
  const session = event.session_id ? "claude-code:" + event.session_id : undefined;
  if (!existsSync(guardedSessionFile(event.session_id))) updated = guardCommand(command, session);
  else if (hasUnhideFlag(command)) updated = "# " + unhideMark(event.session_id) + "\n" + command;
  if (updated !== command) {
    const updatedInput = { ...event.tool_input, command: updated };
    console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput } }));
  }
}
