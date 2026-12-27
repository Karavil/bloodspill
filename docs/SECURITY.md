# Security model and limits

bloodspill is an accident preventer, not a sandbox. It stops secrets and personal data from landing in model context and logs when an agent prints environment variables, reads a config file, or hits an error quoting a connection string.

## Known limits

- **Not resistant to deliberate exfiltration.** A command that transforms a secret before printing it (for example via `rev`, `xxd`, or `cut`) will not be recognized, and an agent can invoke `BLOODSPILL_UNHIDE=1`.
- **Covers output, not input.** Secrets embedded in command arguments or written directly by the agent into files stay as written.
- **False negatives.** The neural network requires a cue word (like `password` or `token`) on the same line before the value. Bare random strings with no context, tables where the label is only in a header row, passphrases without digits after `password:`, and some street address formats can pass through.
- **False positives.** Content hashes immediately following a word like "key" are the most common harmless match. Use `[allow]` in [CONFIGURE.md](CONFIGURE.md) to exempt known benign strings.
- **Placeholder write-back.** If an agent reads a redacted file and writes the entire buffer back to disk, `[REDACTED:TYPE]` (or `[REDACTED:TYPE#xxxxxxxx]`) can overwrite the real value. The adapters instruct the model not to do this.
- **Pseudonym linkage scope.** Opt-in pseudonym mode uses a per-session random 256-bit HMAC-SHA256 key (`0600` file, symlink-refused, never exposed to child shells or command output) rather than an unkeyed hash, so an observer with only the transcript cannot mount an offline dictionary attack against low-entropy domains like emails, phones, or SSNs. However, pseudonym mode intentionally reveals equality within the same session (and across sessions if you explicitly share `key_file`). If a transcript must not even reveal whether two redacted occurrences matched, keep the default `mode = "plain"`.
- **Non-TTY pipes.** Command output runs through pipes rather than a pty, so some CLI tools disable ANSI colors or interactive prompts.
- **Detached background processes.** A background child that keeps stdout or stderr open is cut off 1 to 2 seconds after the parent command exits. Redirect background job output to a file.
- **Agent hook gaps.** Every coding agent has edge cases where it skips hooks (for example, Setup commands run by name in Capy, or failed non-Bash tool errors in Claude Code and Codex). See [plugin/README.md](../plugin/README.md) and [clients/README.md](../clients/README.md) for per-agent details.

## Reporting missed leaks

To report a secret format that rules or the network missed, open a GitHub issue with a synthetic value matching the exact shape. Never post a real credential.
