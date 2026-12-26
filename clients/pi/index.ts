import { createLocalBashOperations, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { NOTICE, guardCommand, hasUnhideFlag, redactValue } from "./lib/bloodspill.mjs";

const isUnhidden = (toolName: string, input: Record<string, unknown>): boolean =>
  toolName === "bash" && typeof input.command === "string" && hasUnhideFlag(input.command);

export default function bloodspill(pi: ExtensionAPI) {
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.promptGuidelines = [...(event.systemPromptOptions.promptGuidelines ?? []), NOTICE];
  });

  pi.on("tool_call", (event) => {
    if (event.toolName === "bash") event.input.command = guardCommand(event.input.command as string);
  });

  // Pi adds the output of "!command" to the model's context.
  pi.on("user_bash", () => {
    const local = createLocalBashOperations();
    return { operations: { exec: (command, cwd, options) => local.exec(guardCommand(command), cwd, options) } };
  });

  pi.on("tool_result", (event, ctx) => {
    // Codemode scripts call tools that each pass through this event on their own.
    if (event.toolName === "codemode" || isUnhidden(event.toolName, event.input)) return;
    const { content, details, structuredContent } = event;
    return redactValue({ content, details, structuredContent }, ctx.cwd);
  });
}
