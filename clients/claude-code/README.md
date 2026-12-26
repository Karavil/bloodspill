# Bloodspill for Claude Code

Redacts secrets in the output of Bash, Read, Grep, WebFetch, MCP, and other tools before Claude reads it. Tested with Claude Code 2.1.358.

## Install

You need [`bloodspill`](../../README.md#command-line) on your `PATH`, and Node.

```bash
claude plugin marketplace add Karavil/bloodspill
claude plugin install bloodspill@bloodspill
```

Then start a new session. From a clone, use the path of the repository in place of `Karavil/bloodspill`. To try the plugin for one session without installing it, run `claude --plugin-dir ./clients/claude-code` in the repository. To remove it, run `claude plugin uninstall bloodspill@bloodspill`.

## How it works

| Hook | What it does |
|---|---|
| `SessionStart` | Adds a line to the session's environment file (`CLAUDE_ENV_FILE`), which Claude Code runs before every Bash command. The line restarts the shell under `bloodspill exec`. |
| `PreToolUse` for Bash and Monitor | Marks a command that starts with `BLOODSPILL_UNHIDE=1`, so that it runs without redaction. If the plugin was installed in the middle of a session, it adds the guard line to the command instead. |
| `PostToolUse` for all other tools | Replaces the result with a redacted copy (`updatedToolOutput`). |

A `PreToolUse` hook could wrap every command, but Claude Code checks permission rules against the rewritten command. Your allow rules would stop matching, and a command inside a heredoc would escape your deny rules. With the environment file, Claude Code sees your commands as written.

`PostToolUse` alone is not enough for Bash, because Claude Code does not let a hook change the output of a command that failed.

## Limits

- When a tool other than Bash fails, such as an MCP call, Claude Code does not let a hook change the error text.
- If a `PostToolUse` hook cannot start, for example because Node is missing, Claude Code uses the original output.
- Claude Code's telemetry records the original output of tools other than Bash.
- If the plugin was installed in the middle of a session, Claude Code may ask for permission for commands that your rules allow. A new session fixes this.
- PowerShell commands are redacted after they finish, and not when they fail.
