# Bloodspill for OpenAI Codex

Redacts secrets in the output of shell commands, MCP tools, and local function tools before the model reads it. Tested with Codex CLI 0.180.0.

## Install

You need [`bloodspill`](../../README.md#command-line) on your `PATH`, and Node.

```bash
codex plugin marketplace add Karavil/bloodspill
codex plugin add bloodspill@bloodspill
```

From a clone, use the path of the repository in place of `Karavil/bloodspill`.

**Then open `/hooks` in Codex and trust the bloodspill hooks.** In the desktop app, use Settings > Hooks. Until you trust them, Codex skips them and nothing is redacted. Codex asks again after an update of the plugin.

To check that it works, ask Codex to run `echo mysql -pCopperLantern42`. The value should come back redacted.

To remove the plugin, run `codex plugin remove bloodspill@bloodspill`.

## How it works

| Hook | What it does |
|---|---|
| `PreToolUse` for shell commands | Adds a first line, `. '<plugin>/lib/guard.sh' '<session>'`, which restarts the shell under `bloodspill exec --session <session>`. The command below it stays as written. |
| `PostToolUse` for MCP and local function tools | Replaces a result that holds a secret with redacted text (`continue: false` and `stopReason`). |

## Rules

Your `forbidden` and `prompt` rules still match, because the command stays as written. An `allow` rule matches only if every part of the script is allowed, and the guard line is a new part. To keep such rules working, allow the line in `~/.codex/rules/default.rules`:

```python
prefix_rule(pattern=[".", "/home/you/.codex/plugins/cache/bloodspill/bloodspill/0.3.0/lib/guard.sh"], decision="allow")
```

The path contains the version, so update the rule after an update of the plugin.

## Limits

- Codex runs no hook when an MCP call fails, so its error text is not redacted.
- Codex cuts a replaced result to about 2,500 tokens and saves the rest, redacted, in a file that it names to the model.
- Codex does not run hooks for hosted tools, such as web search.
- A command that asks for a terminal (`tty`) gets a pipe for its output.
- A command that names a shell other than bash or zsh does not run.
