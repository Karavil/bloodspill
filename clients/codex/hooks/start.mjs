import { readFileSync } from "node:fs";
import { NOTICE } from "../lib/bloodspill.mjs";

const { hook_event_name: hookEventName } = JSON.parse(readFileSync(0, "utf8"));
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: NOTICE } }));
