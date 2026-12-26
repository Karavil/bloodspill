import { NOTICE, guardCommand, hasUnhideFlag, redactValue } from "../lib/bloodspill.mjs";

type Call = { tool: string; args?: { command?: unknown } };

export async function server({ directory }: { directory: string }) {
  return {
    "experimental.chat.system.transform": async (_input: unknown, output: { system: string[] }) => {
      output.system.push(NOTICE);
    },
    "tool.execute.before": async ({ tool }: Call, output: { args: { command?: unknown } }) => {
      if (tool === "bash" && typeof output.args.command === "string") {
        output.args.command = guardCommand(output.args.command);
      }
    },
    "tool.execute.after": async ({ tool, args }: Call, output: object) => {
      if (tool === "bash" && typeof args?.command === "string" && hasUnhideFlag(args.command)) return;
      Object.assign(output, await redactValue(output, directory));
    },
  };
}
