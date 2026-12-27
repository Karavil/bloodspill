declare module "@capy/plugin-sdk" {
  type Exec = (command: string, args?: string[], options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number; input?: string }) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>;
  type Tool = { tool: "bash"; input: { command: string; timeoutSeconds?: number } } | { tool: "read"; input: { filePath: string } };
  type Context = { pluginDataDir: string; exec: Exec; threadId?: string; rootThreadId?: string };
  export function definePlugin(plugin: { name: string; hooks: {
    sessionStart?: { id: string; description: string; run(): { context?: string } };
    beforeTool?: { id: string; description: string; match: string[]; onFailure?: "open" | "block"; run(event: Tool, ctx: Context): Promise<{ block?: string; input?: { command?: string }; context?: string } | undefined | void> };
  } }): unknown;
}
