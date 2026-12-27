import { definePlugin } from "@capy/plugin-sdk";
import { guardCommand } from "./src/guard-command.ts";

export default definePlugin({
  name: "bloodspill",
  hooks: {
    sessionStart: {
      id: "explain-redaction",
      description: "Tell the agent how redacted output looks and how to see a raw value",
      run() {
        return {
          context:
            "Secrets in bash output are replaced with [REDACTED:TYPE] (or [REDACTED:TYPE#hash] when pseudonym mode is enabled, where matching hashes denote the same underlying value within this session). Only when a task needs the raw value, start that bash command with BLOODSPILL_UNHIDE=1.",
        };
      },
    },
    beforeTool: {
      id: "redact-bash-output",
      description:
        "Connect the output of bash commands to a local redactor that hides secrets, unless the command starts with BLOODSPILL_UNHIDE=1",
      match: ["bash"],
      onFailure: "block",
      async run(event, ctx) {
        if (event.tool !== "bash") return;
        return guardCommand(event.input.command, ctx);
      },
    },
  },
});
