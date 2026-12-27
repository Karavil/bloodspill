import { createLocalBashOperations, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { NOTICE, guardCommand, hasUnhideFlag, redactValue } from "./lib/bloodspill.mjs";

const isUnhidden = (toolName: string, input: Record<string, unknown>): boolean =>
  toolName === "bash" && typeof input.command === "string" && hasUnhideFlag(input.command);

type SessionContext = { cwd?: string; sessionManager?: { getSessionId?: () => string | undefined } };

export default function bloodspill(pi: ExtensionAPI) {
  const fallbackSession = "pi:" + process.pid;
  const sessionOf = (ctx?: SessionContext): string => {
    const id = ctx?.sessionManager?.getSessionId?.();
    return id ? "pi:" + id : fallbackSession;
  };

  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.promptGuidelines = [...(event.systemPromptOptions.promptGuidelines ?? []), NOTICE];
  });

  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === "bash") event.input.command = guardCommand(event.input.command as string, sessionOf(ctx));
  });

  // Pi adds the output of "!command" to the model's context.
  pi.on("user_bash", (_event, ctx) => {
    const local = createLocalBashOperations();
    const session = sessionOf(ctx);
    return { operations: { exec: (command, cwd, options) => local.exec(guardCommand(command, session), cwd, options) } };
  });

  pi.on("tool_result", (event, ctx) => {
    // Codemode scripts call tools that each pass through this event on their own.
    if (event.toolName === "codemode" || isUnhidden(event.toolName, event.input)) return;
    const { content, details, structuredContent } = event;
    return redactValue({ content, details, structuredContent }, ctx.cwd, sessionOf(ctx));
  });
}
