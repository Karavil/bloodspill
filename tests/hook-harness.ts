import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const plugin = join(import.meta.dir, "..", "plugin");
export const scratch = mkdtempSync(join(tmpdir(), "bloodspill-e2e-"));
export const dataDirectory = join(scratch, "plugin data's dir");
mkdirSync(dataDirectory);
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));

/** Some tests need a shell function, and a machine without nvm has none. */
process.env["BASH_FUNC_nvm%%"] ??= "() { echo nvm; }";

const SDK = "export const definePlugin = (plugin) => plugin;";
const DRIVER = `
import plugin from "./hooks.mjs";
import { execFile } from "node:child_process";
const exec = (command, args = [], options = {}) => new Promise((resolve) =>
  execFile(command, args, { timeout: options.timeoutMs }, (error, stdout, stderr) =>
    resolve({ exitCode: error ? error.code : 0, stdout, stderr, timedOut: false })));
const input = JSON.parse(await new Response(process.stdin).text());
if (input.arch) Object.defineProperty(process, "arch", { value: input.arch });
const event = { tool: "bash", input: { command: input.command } };
const result = await plugin.hooks.beforeTool.run(event, { pluginDataDir: input.dataDirectory, exec, threadId: input.threadId, rootThreadId: input.rootThreadId });
console.log(JSON.stringify(result ?? null));
`;

let built: Promise<void> | undefined;
async function buildHook(): Promise<void> {
  const build = await Bun.build({
    entrypoints: [join(plugin, "hooks.ts")],
    target: "node",
    format: "esm",
    plugins: [
      {
        name: "capy-sdk",
        setup(builder) {
          builder.onResolve({ filter: /^@capy\/plugin-sdk$/ }, () => ({ path: "sdk", namespace: "sdk" }));
          builder.onLoad({ filter: /.*/, namespace: "sdk" }, () => ({ contents: SDK, loader: "js" }));
        },
      },
    ],
  });
  mkdirSync(scratch, { recursive: true });
  mkdirSync(dataDirectory, { recursive: true });
  writeFileSync(join(scratch, "hooks.mjs"), await build.outputs[0]!.text());
  writeFileSync(join(scratch, "driver.mjs"), DRIVER);
}

export type Run = { stdout: Buffer; stderr: Buffer; code: number | null; signal: string | null; ms: number };

export function runBash(
  command: string,
  options: { env?: Record<string, string>; onStart?: (pid: number) => void; onData?: (text: string) => void } = {},
): Promise<Run> {
  const started = performance.now();
  const child = spawn("/bin/bash", ["-lc", command], {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...options.env },
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => {
    stdout.push(chunk);
    options.onData?.(chunk.toString());
  });
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  options.onStart?.(child.pid!);
  return new Promise((resolve) =>
    child.on("close", (code, signal) =>
      resolve({ stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr), code, signal, ms: performance.now() - started }),
    ),
  );
}

export type HookResult = { input?: { command: string }; block?: string; context?: string } | null;

export async function callHook(
  command: string,
  directory = dataDirectory,
  arch?: string,
  session?: { threadId?: string; rootThreadId?: string },
): Promise<HookResult> {
  if (!existsSync(join(scratch, "driver.mjs"))) built = undefined;
  await (built ??= buildHook());
  const child = Bun.spawn(["node", join(scratch, "driver.mjs")], {
    stdin: Buffer.from(JSON.stringify({ command, dataDirectory: directory, arch, ...session })),
    stderr: "inherit",
    env: process.env,
  });
  return JSON.parse(await new Response(child.stdout).text());
}

export async function wrap(command: string, session?: { threadId?: string; rootThreadId?: string }): Promise<string> {
  const result = await callHook(command, dataDirectory, undefined, session);
  if (!result?.input) throw new Error("not wrapped: " + JSON.stringify(result));
  return result.input.command;
}

export const runGuarded = async (command: string, options?: Parameters<typeof runBash>[1]): Promise<Run> =>
  runBash(await wrap(command), options);
