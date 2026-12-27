# Bloodspill for coding agents

These adapters connect the bloodspill command to Claude Code, OpenAI Codex, OpenCode, and Pi. Secrets in tool output become `[REDACTED:TYPE]` (or `[REDACTED:TYPE#xxxxxxxx]` when pseudonym mode is enabled) before the model reads them. Commands still run with the real values, and each adapter passes its session identifier automatically so shell commands and other tool results share one pseudonym key per session.

The adapters hold no detection rules. They call the `bloodspill` on your `PATH`, so one configuration file covers every agent. They have no npm dependencies.

## Install

1. [Install `bloodspill`](../README.md#command-line) and check that `bloodspill --version` works.
2. Run the installer from this folder. Without arguments, it installs the adapter for every supported agent on your `PATH`.

   ```bash
   ./install.sh                      # every agent it finds
   ./install.sh claude-code codex    # only these
   ```

3. For Codex, also open `/hooks` and trust the bloodspill hooks. Until you do, Codex skips them and nothing is redacted.

## What each agent supports

| | Capy | [Claude Code](claude-code/README.md) | [Codex](codex/README.md) | [OpenCode 2](opencode/README.md) | [OpenCode 1](opencode/README.md) | [Pi](pi/README.md) |
|---|---|---|---|---|---|---|
| Shell output, redacted while it streams | Yes | Yes | Yes | Yes | Yes | Yes |
| Shell output of a failed command | Yes | Yes | Yes | Yes | Yes | Yes |
| How the shell command is wrapped | `beforeTool` hook | Session environment file | `PreToolUse` hook | Shell hook | `tool.execute.before` | `tool_call` event |
| File reads and other built-in tools | No | Yes | Reads go through the shell | Yes | Yes | Yes |
| MCP tool results | No | Yes | Yes | Yes | Yes | Yes |
| Error text of failed MCP and built-in tools | No | **No** | **No** | Yes | **No** | Yes |
| `BLOODSPILL_UNHIDE=1` on a command | Yes | Yes | Yes | Yes | Yes | Yes |
| The agent's own allow rules still match | – | Yes | Needs a rule for the guard | Yes | Needs a rule for the guard | – |
| The agent's own deny rules still match | – | Yes | Yes | Yes | Yes | – |
| Install | [Plugin link](../README.md#capy) | `./install.sh claude-code` | `./install.sh codex`, then `/hooks` | `./install.sh opencode` | `./install.sh opencode` | `./install.sh pi` |

The Capy plugin is in [`plugin/`](../plugin/README.md), not in this folder. "–" means that we did not test that case, or that the agent has no such rules.

## See a raw value

Start the command with the flag:

```bash
BLOODSPILL_UNHIDE=1 printenv DATABASE_URL
```

`export BLOODSPILL_UNHIDE=1` at the start of the command works too, and so does `CAPY_UNHIDE_SECRETS=1`. The flag applies to that whole shell call. Only comments, assignments, `export`, `set`, and `cd` may come before it, so `grep BLOODSPILL_UNHIDE=1 notes.txt` is still redacted.

The flag exists only for shell commands. To see a raw file, use `BLOODSPILL_UNHIDE=1 cat file`. To turn redaction off for a whole session, start the agent itself with `BLOODSPILL_UNHIDE=1`.

## Configure

Secrets are hidden by default. To hide personal data too, add `enable = ["pii"]` to `~/.config/bloodspill/config.toml`, or to `.bloodspill.toml` in a project. A project's file can add categories and rules, but it cannot turn any off. The adapters also pass on these variables from the environment that the agent starts in:

| Variable | Effect |
|---|---|
| `BLOODSPILL_BIN` | Path of the `bloodspill` binary, if it is not on `PATH` |
| `BLOODSPILL_CONFIG` | Path of a configuration file |
| `BLOODSPILL_FAIL_OPEN=1` | When `bloodspill` is missing, let commands and output through without redaction. Output of tools other than the shell also passes when `bloodspill` fails. |

Any other `BLOODSPILL_*` variable that the binary reads also reaches it.

## When bloodspill is missing or fails

By default, nothing gets through unredacted. A shell command does not run. The output of any other tool becomes `[bloodspill withheld this output: reason]`. In OpenCode and Pi, you see that same message for shell commands. The sections on limits in each agent's README list the cases in which an agent itself skips a hook.

## Limits

- This prevents accidental leaks. It does not stop a command that tries to get a secret out, for example by encoding it.
- A secret in the text of a command, or in a file that the agent writes, is not redacted.
- An agent that reads a redacted file and writes all of it back would save the placeholder in place of the secret. The adapters tell the model not to.
- Output of a shell command is a pipe, not a terminal, so a program can turn off colors or prompts.
- bash and zsh are supported. OpenCode 2 also supports sh. Windows is not supported.
- The released `bloodspill` runs on x86-64 Linux. The adapters are written for macOS too, but there is no program for it yet.

## Test

The tests need Node 22.18 or later and nothing else.

```bash
node --test tests/*.test.mjs                                     # against a stub
BLOODSPILL_TEST_BIN=/path/to/bloodspill node --test tests/*.test.mjs   # against the real binary
node --test tests/live/*.test.mjs                                # drives the real agents on PATH
```

The live tests install each adapter into an empty home directory and run the real agent against a scripted model on localhost. They need no account.

`shared/` holds the code that all adapters use. Each adapter is installed on its own, so it carries a copy in `lib/`. After a change in `shared/`, run `node shared/sync.mjs`.
