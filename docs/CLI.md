# Command line reference

For people who write an adapter or a script around `bloodspill`. The [README](../README.md) explains what it hides and how to configure it.

## Modes

| Call | Input | Output | Exit code |
|---|---|---|---|
| `bloodspill`, `bloodspill --redact` | stdin | Redacted text on stdout, while it streams | 0 |
| `bloodspill --check` | stdin | One `LABEL count` line for each type, never a value | 0 clean, 1 something to hide |
| `bloodspill --json` | stdin | `{"redacted":string,"changed":boolean,"counts":{LABEL:number}}` and a newline | 0 |
| `bloodspill exec [options] SHELL [ARGS]` | Script on file descriptor 3 | The shell's stdout and stderr, redacted | The shell's |
| `bloodspill --version` | None | `bloodspill 0.2.1` | 0 |
| `bloodspill --help` | None | Usage and categories | 0 |

`bloodspill attach` is internal to the Capy plugin and can change.

When bloodspill itself fails, it prints one `bloodspill: reason` line on stderr. It exits with 2 for a bad option, a missing shell, or a bad `--config` file, and with 125 when the system refuses something that redaction needs. In both cases no script runs and no text passes.

## Options

`--config PATH`, `--enable LIST`, `--disable LIST`, `--categories LIST`, and `--no-model`. Options with a value also accept `--name=value`. In `exec` they come before SHELL. A list uses commas and holds `secrets`, `pii`, `all`, `custom`, or a single category such as `pii.email`.

## Environment

| Variable | Effect |
|---|---|
| `BLOODSPILL_UNHIDE=1`, `CAPY_UNHIDE_SECRETS=1` | Text passes through unchanged in every mode, and `exec` becomes the shell. Only the value `1` counts. |
| `BLOODSPILL_CONFIG` | A config file that replaces the user's and the project's |
| `BLOODSPILL_CATEGORIES`, `BLOODSPILL_DISABLE` | Like `--categories` and `--disable` |
| `BLOODSPILL_MODEL` | Path of a [BSML file](MODEL_SPEC.md) to use in place of the built-in network |
| `BLOODSPILL_NO_MODEL=1` | Turns the network off and keeps the rules. It wins over `BLOODSPILL_MODEL`. |

A mistake in a variable, or in a config file that no option named, prints one warning on stderr. Redaction goes on with the valid part, so do not treat that line as a failure.

## What an adapter can rely on

- `exec` reads file descriptor 3 to its end and closes it before the shell starts. It runs `SHELL ARGS -c SCRIPT`. The shell is a direct child and inherits the environment, the working directory, and stdin.
- Both output streams are complete before `exec` returns.
- Output that holds nothing to hide is byte-identical, binary data included.
- The bytes `0x1e` and `\n` pass through, so strings joined with `\n\x1e\n` stay separate.
- A label matches `[A-Z0-9_]+`.
- A project's `.bloodspill.toml` can add rules and categories but cannot turn any off.
