# Bloodspill for Pi

Redacts secrets in the output of bash, read, MCP, and other tools before the model reads it. Tested with `@earendil-works/pi-coding-agent` 1.12.0. The older `@mariozechner/pi-coding-agent` package is not supported.

## Install

You need [`bloodspill`](../../README.md#command-line) on your `PATH`. In a clone of the repository:

```bash
clients/install.sh pi
```

This copies the extension to `~/.pi/agent/extensions/bloodspill`. Restart Pi, or run `/reload`. To load it from the clone without copying it, run `pi install ./clients/pi`. To remove it, delete the copied folder, or run `pi remove ./clients/pi`.

## How it works

| Event | What it does |
|---|---|
| `tool_call` | Adds a first line to a bash command that restarts the shell under `bloodspill exec`. The model's own record of the command does not change. |
| `user_bash` | Does the same for commands that you type with `!`, because Pi shows their output to the model. |
| `tool_result` | Redacts the text, details, and structured content of every tool result, including errors. |
| `before_agent_start` | Tells the model about placeholders and the flag. |

## Limits

- Another extension that runs after this one sees the added first line in `event.input.command`.
- Output of a custom tool that streams progress is redacted only when the tool finishes.
