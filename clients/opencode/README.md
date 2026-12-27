# Bloodspill for OpenCode

Redacts secrets in the output of the shell, file, search, and MCP tools before the model reads it. One package supports OpenCode 2 and OpenCode 1.18.29 or later. Tested with 2.6.7 and 1.19.6.

## Install

You need [`bloodspill`](../../README.md#command-line) on your `PATH`. In a clone of the repository:

```bash
clients/install.sh opencode
```

This copies the plugin to `~/.config/opencode/plugins/bloodspill`, where OpenCode finds it. Restart OpenCode afterwards. For OpenCode 1, the installer also adds `plugins/bloodspill.js`, because that version does not load folders on its own. The first start of OpenCode 1 with any local plugin can take more than a minute, while it installs its own plugin packages.

You can also name the folder in `opencode.json`:

```jsonc
{ "plugins": ["/path/to/clients/opencode"] }        // OpenCode 2
{ "plugin": ["file:///path/to/clients/opencode"] }  // OpenCode 1
```

To remove the plugin, delete `~/.config/opencode/plugins/bloodspill` and `bloodspill.js` next to it.

## How it works

| OpenCode 2 | OpenCode 1 | What it does |
|---|---|---|
| `shell` hook `create.before` | `tool.execute.before` | Runs the command under `bloodspill exec`. |
| `tool` hook `execute.after` | `tool.execute.after` | Redacts the text, structured output, and metadata of a result. |
| `session` hook `context` | `experimental.chat.system.transform` | Tells the model about placeholders and the flag. |

In OpenCode 2, the plugin replaces the shell with a stand-in from `shells/` that has the same name. The command itself does not change, so your permission rules see it as written. This also covers background commands and commands that you type with `!`.

OpenCode 1 has no such hook, so the plugin adds a first line, `. '<plugin>/lib/guard.sh'`. Deny rules still match. If your default for `bash` is `ask`, allow that line:

```json
{ "permission": { "bash": { "*": "ask", ". *bloodspill/lib/guard.sh*": "allow" } } }
```

## Limits

- OpenCode 1 runs no hook after a tool that fails, so the error text of a failed MCP call is not redacted.
- OpenCode 1 does not redact commands that you type with `!`.
- In OpenCode 2, shell commands on a paired remote machine do not run, because the stand-in shell does not exist there. Start those commands with `BLOODSPILL_UNHIDE=1`, or remove the plugin.
- PowerShell and cmd output is redacted after the command finishes.
- In OpenCode 2, if a build omits `sessionID` from `shell.create.before`, the adapter falls back to one pseudonym session ID per OpenCode server process (`opencode:<pid>`).
