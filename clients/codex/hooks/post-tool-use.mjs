import { readFileSync } from "node:fs";
import { redactValue } from "../lib/bloodspill.mjs";

/** Codex takes the replacement as text. An MCP result usually is a list of text blocks. */
function toText(response) {
  if (typeof response === "string") return response;
  const blocks = response?.content;
  if (Array.isArray(blocks) && blocks.every((block) => block.type === "text") && !response.structuredContent) {
    return blocks.map((block) => block.text).join("\n");
  }
  return JSON.stringify(response);
}

const event = JSON.parse(readFileSync(0, "utf8"));
const session = event.session_id ? "codex:" + event.session_id : undefined;
const redacted = await redactValue(event.tool_response, event.cwd, session);

if (JSON.stringify(redacted) !== JSON.stringify(event.tool_response)) {
  console.log(JSON.stringify({ continue: false, stopReason: toText(redacted) }));
}
