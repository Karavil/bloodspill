import { readFileSync } from "node:fs";
import { guardCommand } from "../lib/bloodspill.mjs";

const event = JSON.parse(readFileSync(0, "utf8"));
const input = event.tool_input;
const session = event.session_id ? "codex:" + event.session_id : undefined;
const command = guardCommand(input.command, session);

if (command !== input.command) {
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        updatedInput: { ...input, command },
      },
    }),
  );
}
