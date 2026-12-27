import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { NOTICE, hasUnhideFlag, redactValue } from "../lib/bloodspill.mjs";

type Hook<Name, Event> = (name: Name, callback: (event: Event) => Promise<void> | void) => Promise<unknown>;
type ShellEvent = { command: string; shell: string; env: Record<string, string | undefined>; sessionID?: string; source?: { sessionID?: string } };
type ToolEvent = { tool: string; input: unknown; sessionID?: string } & (
  | { status: "completed"; result: object }
  | { status: "error"; error: { message: string; metadata?: object; sessionError?: object } }
);
type Context = {
  location: { directory: string };
  session: { hook: Hook<"context", { system: { type: "text"; text: string }[] }> };
  shell: { hook: Hook<"create.before", ShellEvent> };
  tool: { hook: Hook<"execute.after", ToolEvent> };
};

const WRAPPED_SHELLS = new Set(["bash", "sh", "zsh"]);

function isUnhidden({ tool, input }: ToolEvent): boolean {
  if (tool !== "shell") return false;
  const { command } = input as { command?: unknown };
  return typeof command === "string" && hasUnhideFlag(command);
}

export async function setup(ctx: Context): Promise<void> {
  const fallbackSession = "opencode:" + process.pid;
  const sessionOf = (sessionID?: string) => (sessionID ? "opencode:" + sessionID : fallbackSession);

  await ctx.session.hook("context", (event) => {
    event.system.push({ type: "text", text: NOTICE });
  });

  // A stand-in shell leaves the command as written, because OpenCode checks its permission rules after this hook.
  await ctx.shell.hook("create.before", (event) => {
    const name = basename(event.shell);
    if (!WRAPPED_SHELLS.has(name) || hasUnhideFlag(event.command)) return;
    event.env.BLOODSPILL_SHELL = event.shell;
    if (!event.env.BLOODSPILL_SESSION) {
      event.env.BLOODSPILL_SESSION = sessionOf(event.sessionID ?? event.source?.sessionID);
    }
    event.shell = fileURLToPath(new URL("../shells/" + name, import.meta.url));
  });

  await ctx.tool.hook("execute.after", async (event) => {
    // Code Mode ("execute") calls tools that each pass through this hook on their own.
    if (event.tool === "execute" || isUnhidden(event)) return;
    const session = sessionOf(event.sessionID);
    if (event.status === "completed") {
      event.result = await redactValue(event.result, ctx.location.directory, session);
    } else {
      const { message, metadata, sessionError } = event.error;
      const redacted = await redactValue({ message, metadata, sessionError }, ctx.location.directory, session);
      event.error.message = redacted.message;
      if (metadata) event.error.metadata = redacted.metadata;
      if (sessionError) event.error.sessionError = redacted.sessionError;
    }
  });
}
