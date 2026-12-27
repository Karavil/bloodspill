import { NOTICE, guardCommand, hasUnhideFlag, redactValue } from "../lib/bloodspill.mjs";

type Call = { tool: string; sessionID?: string; args?: { command?: unknown } };

export async function server({ directory }: { directory: string }) {
  const fallbackSession = "opencode:" + process.pid;
  const sessionOf = (sessionID?: string) => (sessionID ? "opencode:" + sessionID : fallbackSession);
  return {
    "experimental.chat.system.transform": async (_input: unknown, output: { system: string[] }) => {
      output.system.push(NOTICE);
    },
    "tool.execute.before": async ({ tool, sessionID }: Call, output: { args: { command?: unknown } }) => {
      if (tool === "bash" && typeof output.args.command === "string") {
        output.args.command = guardCommand(output.args.command, sessionOf(sessionID));
      }
    },
    "tool.execute.after": async ({ tool, sessionID, args }: Call, output: object) => {
      if (tool === "bash" && typeof args?.command === "string" && hasUnhideFlag(args.command)) return;
      Object.assign(output, await redactValue(output, directory, sessionOf(sessionID)));
    },
  };
}
