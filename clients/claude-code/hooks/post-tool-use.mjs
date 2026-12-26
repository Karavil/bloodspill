import { readFileSync } from "node:fs";
import { redactValue } from "../lib/bloodspill.mjs";

const event = JSON.parse(readFileSync(0, "utf8"));
const updatedToolOutput = await redactValue(event.tool_response, event.cwd);

if (JSON.stringify(updatedToolOutput) !== JSON.stringify(event.tool_response)) {
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput } }));
}
