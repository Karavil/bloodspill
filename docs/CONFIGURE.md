# Configuration and categories

bloodspill reads `~/.config/bloodspill/config.toml` (or `$XDG_CONFIG_HOME/bloodspill/config.toml`) followed by `.bloodspill.toml` in the current directory or any parent up to the git repository root. One configuration covers every agent.

## Categories

Secrets and custom rules are enabled by default. Personal data (`pii.*`) is off until explicitly enabled.

| Category | What it covers | Default |
|---|---|---|
| `secrets.env` | Values of secret environment variables and credential files on this machine (raw, JSON-escaped, URL-encoded, and base64) | on |
| `secrets.urls` | Passwords and tokens in connection URLs | on |
| `secrets.keys` | PEM, OpenSSH, and PGP private keys | on |
| `secrets.tokens` | Provider API keys, JWTs, and age identities | on |
| `secrets.headers` | Auth headers, cookies, signed URLs, webhook URLs, netrc, `curl -u`, `mysql -pVALUE`, and `sshpass -pVALUE` | on |
| `secrets.assignments` | Random values assigned to names like `API_KEY`, `clientSecret`, or `--token`; prose passphrases ("the password is ..."); and pairs ("login: admin / ...") | on |
| `secrets.generic` | Other context-dependent secrets detected by the neural network | on |
| `pii.email` | Email addresses | off |
| `pii.ssn` | US Social Security numbers | off |
| `pii.phone` | US and international phone numbers | off |
| `pii.credit_card` | Payment card numbers passing the Luhn check | off |
| `pii.ip` | Public IPv4 and IPv6 addresses | off |
| `pii.other` | Dates of birth, street addresses, and other personal data (last two found by the network) | off |
| `custom` | User-defined `[[rule]]` entries | on |

Group shorthands: `secrets`, `pii`, and `all`.

### Detection examples

Examples from v0.2.0 with `pii` enabled:

| Input | Output |
|---|---|
| `mysql -u root -pCopperLantern42 orders` | `mysql -u root -p[REDACTED:PASSWORD] orders` |
| `The staging password is correct-horse-battery` | `The staging password is [REDACTED:PASSWORD]` |
| `login: admin / Copper-Lantern-42` | `login: admin / [REDACTED:PASSWORD]` |
| `Patient born 1994-03-17, SSN 412-85-6391` | `Patient born [REDACTED:PII], SSN [REDACTED:SSN]` |
| `Ship to: 742 Evergreen Terrace, Springfield, IL 62704` | `Ship to: [REDACTED:PII]` |
| `UPDATE rate_limits SET tokens=tokens+1 WHERE id=$1` | unchanged |
| `request_id=550e8400-e29b-41d4-a716-446655440000` | unchanged |

Built-in noise exceptions:
- Throwaway passwords like `postgres:postgres` stay readable on localhost, single-label hosts, or example domains (other passwords on localhost are still hidden because production tunnels often listen there).
- Four-part single-digit numbers like `8.2.4.9` are treated as versions, not IP addresses.
- Blood test replay tokens like `bt1_10_water_fall_505_0_1_3884` stay readable so failing tests can be re-run.

## TOML schema

```toml
enable = ["pii.email", "pii.phone"]
disable = ["secrets.headers"]

[allow]
values = ["demo-key-1234"]
domains = ["example.org"]
patterns = ['test_\w+']

[ip]
private = true

[[rule]]
label = "ORDER"
pattern = 'ORD-\d{6}'

[[rule]]
label = "PROJECT"
values = ["Falcon", "Osprey"]

[redact]
mode = "pseudonym"                  # "plain" (default) or "pseudonym"
# key_file = "~/.cache/bloodspill/team.key"  # optional shared key file

[model]
enabled = true
threshold = 0.5
```

### Fields

- **`enable` / `disable`:** Lists of categories or group shorthands (`secrets`, `pii`, `all`, `custom`).
- **`[redact]`:** Trusted user config only. `mode = "plain"` (default) emits `[REDACTED:TYPE]` with zero disk I/O. `mode = "pseudonym"` emits `[REDACTED:TYPE#xxxxxxxx]` using a 32-bit truncated HMAC-SHA256 keyed per session. Optional `key_file` points to a `0600` key file (auto-created if missing, supports `~/`) when you want separate sessions or subagents to share one pseudonym namespace.
- **`[allow]`:** Keeps matching text readable. `values` and `patterns` must match the entire candidate value. `domains` covers email addresses and URL passwords at that domain and its subdomains.
- **`[ip]`:** Setting `private = true` also hides private, loopback, and version-like addresses (when `pii.ip` is enabled).
- **`[[rule]]`:** Requires a `label` made of `A-Z`, `0-9`, and `_`, plus either a `pattern` or a `values` list (each value at least 4 characters).
- **`[model]`:** Disable the neural network with `enabled = false`, load custom weights with `path = "/path/to/model.bsml"`, or override per-class thresholds with `threshold`. Omit `threshold` to use the thresholds embedded in the BSML file.

### Pseudonym mode

When `mode = "pseudonym"` is enabled in `~/.config/bloodspill/config.toml` (or via `BLOODSPILL_PSEUDONYM=1` or `--pseudonym`), every redacted span is tagged with the first 8 lowercase hex characters of `HMAC-SHA256(session_key, LABEL || 0x00 || normalized_value)`:

- **Per-category normalization** so equivalent spellings correlate: `EMAIL` and `IP_ADDRESS` trim and lowercase ASCII; `SSN` and `CREDIT_CARD` strip non-digits; `PHONE` strips non-digits and prefixes 10-digit North American numbers (`[2-9]XX[2-9]XXXXXX`) with `1` so `(415) 555-2671`, `415-555-2671`, and `+1 415 555 2671` match; `PII` trims, collapses ASCII whitespace, and lowercases ASCII; secrets and custom rules trim whitespace and stay case-sensitive.
- **Canonical known-secret tagging:** a secret from the environment or credential files produces the same hash whether it appears raw, JSON-escaped, URL-encoded, or base64-encoded.
- **Key resolution order:** `--session-key-file` > `BLOODSPILL_SESSION_KEY_FILE` > `[redact] key_file` > `BLOODSPILL_SESSION_KEY` > `--session` > `BLOODSPILL_SESSION` > ephemeral per-process CSPRNG key. All official agent adapters (Capy, Claude Code, Codex, OpenCode, and Pi) pass `--session` automatically so separate commands and tool calls inside one session correlate with zero manual flags, while a new session generates a fresh random key.
- **Counts stay grouped:** `--check` and `--json` counts remain keyed by base `LABEL`, not per hash.

### Pattern syntax

Custom `pattern` values use a guaranteed linear-time regex subset: character classes, `\d`, `\w`, `\s`, `\b`, non-capturing `(?:groups)`, alternation `|`, quantifiers `?`, `*`, `+`, `{n,m}`, single-char/class negative lookahead `(?!c)`, and leading `(?i)`. Capturing groups, lazy quantifiers, and anchors are not supported.

## Precedence and trust

Later sources override earlier ones:

1. Built-in defaults
2. User config (`~/.config/bloodspill/config.toml`)
3. Project config (`.bloodspill.toml`)
4. Environment variables (`BLOODSPILL_CATEGORIES`, `BLOODSPILL_DISABLE`, `BLOODSPILL_MODEL`, `BLOODSPILL_NO_MODEL`, `BLOODSPILL_PSEUDONYM`, `BLOODSPILL_SESSION`, `BLOODSPILL_SESSION_KEY`, `BLOODSPILL_SESSION_KEY_FILE`)
5. Command-line flags (`--categories`, `--enable`, `--disable`, `--no-model`, `--pseudonym`, `--no-pseudonym`, `--session`, `--session-key-file`)

**Project configs cannot weaken redaction or configure pseudonym keys.** Because a cloned repository may be untrusted, `.bloodspill.toml` may only set `enable`, `[ip]`, and `[[rule]]`. `[redact]` (`mode` and `key_file`) is rejected in `.bloodspill.toml` so a repo cannot point bloodspill at an attacker-chosen key file or alter correlation policy. To trust a file completely (including `disable`, `[allow]`, `[redact]`, and `[model]`), pass it via `BLOODSPILL_CONFIG` or `--config`.

A syntax or validation error in an auto-loaded config file prints one warning line to stderr naming the file and line number. Settings parsed above that line remain active. For full CLI flags and environment variables, see [CLI.md](CLI.md).
