import { readFileSync } from "node:fs";
import { guardCommand } from "../lib/bloodspill.mjs";

const { tool_input: input } = JSON.parse(readFileSync(0, "utf8"));
const command = guardCommand(input.command);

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
