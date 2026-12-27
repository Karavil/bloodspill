# bloodspill for Capy

Install it from [this link](https://capy.ai/settings/mcp?github=https://github.com/Karavil/bloodspill). The [main README](../README.md) explains the program, its configuration, and the other agents.

Replaces secrets in the output of Capy's `bash` tool with `[REDACTED:TYPE]` (or session-keyed `[REDACTED:TYPE#xxxxxxxx]` when pseudonym mode is enabled in `~/.config/bloodspill/config.toml`). Commands still receive the real values, and files, pipes, and exit codes do not change. It adds about 2 to 3 ms to a command.

To see raw output, start the command with the flag:

```bash
BLOODSPILL_UNHIDE=1 printenv DATABASE_URL
```

`BLOODSPILL_UNHIDE=pii` shows personal data and still hides secrets. `CAPY_UNHIDE_SECRETS=1` works like `BLOODSPILL_UNHIDE=1`. The flag applies to the whole bash call. Only comments, assignments, `export`, `set`, and `cd` may come before it.

## What it hides

- The values this machine holds: Capy project variables, secret-named environment variables, and the OIDC, AWS, git, and gh token files. It finds them raw, JSON-escaped, URL-encoded, and in base64.
- Passwords in connection URLs. The scheme, user, host, and database stay readable.
- Private keys, age identities, JWTs, auth headers, cookies, and provider tokens.
- Random-looking values assigned to names such as `API_KEY`, `clientSecret`, or `--token`, and passwords attached to `mysql -p`.
- Passwords in prose, such as a passphrase after "the password is" or the second half of "login: admin / ...".
- Secrets that only the context gives away, such as `redis-cli -a Timber-2026-Prod!9`. A small built-in neural network finds them. To turn it off, put `enabled = false` under `[model]` in the config file.

It can also hide email addresses, street addresses, dates of birth, phone numbers, Social Security numbers, card numbers, IP addresses, and your own patterns. Turn them on in `~/.config/bloodspill/config.toml` or in `.bloodspill.toml` in the repository:

```toml
enable = ["pii"]

[[rule]]
label = "ORDER"
pattern = 'ORD-\d{6}'
```

A throwaway password such as `postgres:postgres` stays readable on localhost, a single-label host, or an example domain. Any other password on localhost is hidden, because a tunnel to production also listens there.

## How it works

Before a command runs, the hook puts one short prefix on its first line. The prefix starts a native redactor beside the shell and moves the shell's output to it. The shell itself stays the same process, so functions, `cd`, and line numbers work as before. If the redactor cannot start, the command does not run.

When pseudonym mode is enabled in user config, the plugin automatically passes `--session capy:<rootThreadId>` so commands in the same thread (and its subagents) correlate with one random session key, while separate threads get separate keys.

The program is embedded in the plugin and unpacked once. It runs on x86-64 Linux. Other machines use a JavaScript version, which adds more time, hides secrets only, and reads only `[redact]` from `~/.config/bloodspill/config.toml`.

## What it does not hide

- Output of Setup commands started by name, the `read` tool, and the text of the command itself.
- A secret that the command changed first, for example with `rev`, `xxd`, or `cut`.
- Anything on Windows.

It prevents accidental leaks. It does not stop a command that tries to get a secret out.

A syntax error on the first line of a command shows the prefix in bash's message.
