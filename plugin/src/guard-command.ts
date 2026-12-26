import { chmodSync, mkdirSync } from "node:fs";
import { wrapWithFallback } from "./fallback.ts";
import { installNative, type Exec } from "./native.ts";
import { isSetupCommandName } from "./setup-command.ts";
import { readUnhideFlag } from "./unhide-flag.ts";

type Context = { pluginDataDir: string; exec: Exec };
type Result = { input: { command: string } } | { block: string } | { context: string };

const quote = (text: string): string => "'" + text.replaceAll("'", "'\\''") + "'";

/**
 * Connects the shell to the redactor before the command starts. The command stays on the same
 * line, because the line numbers in the shell's error messages would change otherwise. If the
 * redactor does not start, the shell exits before it runs the command.
 */
function attachRedactor(command: string, program: string, visible: string | undefined): string {
  const options = visible === undefined ? "" : "--disable " + quote(visible) + " ";
  return '{ eval "$(' + quote(program) + " attach " + options + '$$ || echo exit 125)"; } 3>&1; ' + command;
}

export async function guardCommand(command: string, ctx: Context): Promise<Result | undefined> {
  const visible = readUnhideFlag(command);
  if (visible === "1") return;
  if (process.platform === "win32") {
    return { context: "bloodspill does not support Windows, so this output is not redacted." };
  }
  try {
    if (await isSetupCommandName(command, ctx.exec)) return;
    const directory = ctx.pluginDataDir;
    const program = await installNative(directory, ctx.exec);
    if (program !== undefined) return { input: { command: attachRedactor(command, program, visible) } };
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o700);
    return { input: { command: await wrapWithFallback(command, directory) } };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      block:
        "bloodspill could not start its redactor: " +
        reason +
        ". Fix that, or start the command with BLOODSPILL_UNHIDE=1 to run it without redaction.",
    };
  }
}
