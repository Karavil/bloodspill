![bloodspill hides secrets before AI agents see shell output](assets/bloodspill-1-what.png)

# bloodspill

Replaces secrets and personal data in shell and tool output with `[REDACTED:TYPE]` (or session-keyed `[REDACTED:TYPE#a3f9c210]` pseudonyms) before a coding agent sees them. One 446 KB static binary combining deterministic rules with a 19 KB int8 neural network, no runtime dependencies, adding ~2 ms to a command.

```console
$ cat deploy.log | bloodspill
DATABASE_URL=postgres://app:[REDACTED:DB_URL]@db.example.org:5432/orders
redis-cli -p 6379 -a [REDACTED:PASSWORD] PING
using signing secret [REDACTED:SECRET]
commit 9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e
```

Commands still run with the real values. Files, pipes, stdin, and exit codes do not change.

[Install](#install) | [How it works](#how-it-works) | [Detection](#what-it-detects) | [Benchmarks](#benchmarks) | [Agents](#supported-agents) | [Configure](#configure) | [Docs](#docs)

## Install

### Capy

Open [this link](https://capy.ai/settings/mcp?github=https://github.com/Karavil/bloodspill), or paste `https://github.com/Karavil/bloodspill` under Settings -> MCP & plugins -> Add your own -> GitHub repository. The binary ships inside the plugin (x86-64 Linux native; JS fallback for secrets only on other machines).

### Command line

Required on `PATH` for Claude Code, Codex, OpenCode, and Pi. Runs on x86-64 Linux.

```bash
base=https://github.com/Karavil/bloodspill/releases/download/v0.3.0
curl -fsSLO "$base/bloodspill-0.3.0-linux-x86_64"
curl -fsSLO "$base/bloodspill-0.3.0-linux-x86_64.sha256"
sha256sum -c bloodspill-0.3.0-linux-x86_64.sha256
install -Dm755 bloodspill-0.3.0-linux-x86_64 ~/.local/bin/bloodspill
bloodspill --version
```

### Claude Code, Codex, OpenCode, and Pi

```bash
# Claude Code (start a new session after installing)
claude plugin marketplace add Karavil/bloodspill
claude plugin install bloodspill@bloodspill

# Codex
codex plugin marketplace add Karavil/bloodspill
codex plugin add bloodspill@bloodspill

# OpenCode 1 & 2, Pi (no args installs every supported agent on PATH)
git clone https://github.com/Karavil/bloodspill
bloodspill/clients/install.sh opencode   # or: pi
```

**Codex users: open `/hooks` and trust the bloodspill hooks.** Until you do, Codex skips them and nothing is redacted.

## How it works

Agent hooks wrap commands before execution (`bloodspill attach` in Capy, `bloodspill exec` elsewhere) and stream stdout and stderr through the filter. If the redactor cannot start, it fails closed and the command never runs.

Non-backtracking rules catch known token prefixes, URL passwords, private keys, auth headers, secret assignments, and live env/credential values on the machine (including base64 and URL-encoded forms). When a line contains a cue word like `password`, `token`, or `-a`, a candidate scan picks plausible values for a 16,499-parameter byte CNN (19 KB int8 weights, unpacking to ~66 KB f32 in L2 cache) to judge from context.

Gating the model behind the scan cuts extra lines touched across 155,961 real files (17.4M lines) from ~34,500 down to 145, while lifting recall on generated human-chosen passwords from 41% to 99.9%. Need raw output for one command? Prefix it with `BLOODSPILL_UNHIDE=1` (e.g., `BLOODSPILL_UNHIDE=1 printenv DATABASE_URL`). Details: [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md) and [docs/MODEL_SPEC.md](docs/MODEL_SPEC.md).

## What it detects

![What bloodspill detects](assets/bloodspill-2-detects.png)

- **Secrets (on by default):** machine env vars and credential files, connection URLs, private keys, provider API keys, JWTs, age identities, auth headers/cookies/`curl -u`/`mysql -p`, secret assignments, prose passwords, and context-only secrets.
- **Personal data (off by default):** emails, US SSNs, phone numbers, Luhn-valid cards, public IPs, dates of birth, and street addresses.
- **Low noise:** UUIDs, commit hashes, SQL, localhost throwaway passwords (`postgres:postgres`), dotted versions (`8.2.4.9`), and Blood replay tokens (`bt1_...`) stay readable.

Full category table and examples: [docs/CONFIGURE.md](docs/CONFIGURE.md#categories).

## Benchmarks

![Speed of bloodspill](assets/bloodspill-3-speed.png)

Single thread on a shared 4-core AMD EPYC cloud VM (v0.2.0). Node and Bun run the same rules as JS regexes; bloodspill runs native rules plus the neural network.

| Workload | Node | Bun | bloodspill | vs Node |
|---|---:|---:|---:|---:|
| Developer logs | 21.4 MB/s | 45.1 MB/s | **139.1 MB/s** | 6.5× |
| Minified JSON (2 KB lines) | 20.8 MB/s | 39.1 MB/s | **77.2 MB/s** | 3.7× |
| URLs, headers, stack traces | 15.5 MB/s | 25.5 MB/s | **39.6 MB/s** | 2.6× |
| Regex stress text | 14.5 MB/s | 17.1 MB/s | **29.0 MB/s** | 2.0× |

Median latency: **2.4 ms** added per bash command in Capy (1.8 to 4.1 ms), **0.71 µs** per log line (p99: 1.86 µs). Full numbers and repro commands: [BENCHMARKS.md](BENCHMARKS.md).

## Supported agents

| Agent | Shell streaming | Failed shell | Built-in & MCP | Details |
|---|---|---|---|---|
| Capy | Yes | Yes | No | [plugin/README.md](plugin/README.md) |
| Claude Code | Yes | Yes | Yes | [clients/claude-code/README.md](clients/claude-code/README.md) |
| Codex | Yes | Yes | Yes | [clients/codex/README.md](clients/codex/README.md) |
| OpenCode 1 & 2 | Yes | Yes | Yes | [clients/opencode/README.md](clients/opencode/README.md) |
| Pi | Yes | Yes | Yes | [clients/pi/README.md](clients/pi/README.md) |

Hook quirks, failed-tool caveats, and custom agent integration: [clients/README.md](clients/README.md) and [docs/CLI.md](docs/CLI.md).

## Configure

One config covers every agent: `~/.config/bloodspill/config.toml`, layered with `.bloodspill.toml` up to the git root. Project files can only tighten redaction (`enable`, `[ip]`, `[[rule]]`), never weaken it.

```toml
enable = ["pii.email", "pii.phone"]

[redact]
mode = "pseudonym"   # emits [REDACTED:EMAIL#a3f9c210] across commands in the same session

[allow]
domains = ["example.org"]

[[rule]]
label = "ORDER"
pattern = 'ORD-\d{6}'
```

With `[redact] mode = "pseudonym"` (or `--pseudonym`), identical values receive the same session-keyed HMAC-SHA256 tag across separate commands and tool calls in one session, and fresh tags in every new session. Default mode stays `[REDACTED:TYPE]` with no session key files written. Full TOML schema, pseudonym normalization, precedence, and CLI flags: [docs/CONFIGURE.md](docs/CONFIGURE.md) and [docs/CLI.md](docs/CLI.md).

## Docs

- [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md): Hook lifecycle, streaming, Blood 0.0.22 build steps, and repo layout
- [docs/CONFIGURE.md](docs/CONFIGURE.md): Categories, TOML schema, custom rules, allowlists, and precedence
- [docs/SECURITY.md](docs/SECURITY.md): Threat model, known gaps, and how to report missed secrets
- [docs/CLI.md](docs/CLI.md): CLI modes, flags, environment variables, and adapter contract
- [docs/MODEL_SPEC.md](docs/MODEL_SPEC.md): BloodSpillNet-v1 architecture, BSML v1 binary format, and training
- [BENCHMARKS.md](BENCHMARKS.md): Throughput, latency, recall, and reproduction steps

## Security and license

bloodspill stops accidental leaks into model context and logs; it is not a sandbox against deliberate exfiltration (e.g., `rev`, `xxd`, or `BLOODSPILL_UNHIDE=1`). See [docs/SECURITY.md](docs/SECURITY.md). Build from source on x86-64 Linux with [Blood](https://github.com/anomalyco/blood) 0.0.22: [docs/HOW_IT_WORKS.md#build-from-source](docs/HOW_IT_WORKS.md#build-from-source).

[MIT](LICENSE). Copyright (c) 2026 Alp Karavil.
