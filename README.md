![bloodspill hides secrets before AI agents see shell output](assets/bloodspill-1-what.png)

# bloodspill

bloodspill replaces secrets and personal data in command output with `[REDACTED:TYPE]` before a coding agent reads it. It is one 418 KB static program that combines exact rules with a 19 KB neural network, needs nothing else at run time, and adds about 2 ms to a command.

```console
$ cat deploy.log | bloodspill
DATABASE_URL=postgres://app:[REDACTED:DB_URL]@db.example.org:5432/orders
redis-cli -p 6379 -a [REDACTED:PASSWORD] PING
using signing secret [REDACTED:SECRET]
commit 9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e
```

The commands themselves still work with the real values. Only what the agent reads changes.

[Install](#install) | [How it works](#how-it-works) | [What it detects](#what-it-detects) | [Benchmarks](#benchmarks) | [Agents](#supported-agents) | [Configure](#configure) | [Build](#build-from-source) | [Security model](#security-model-and-limits)

## Install

### Capy

Open [this link](https://capy.ai/settings/mcp?github=https://github.com/Karavil/bloodspill), or go to Settings → MCP & plugins → Add your own → GitHub repository and paste `https://github.com/Karavil/bloodspill`. The program is inside the plugin, so there is nothing else to install. To update it later, click Sync on the plugin's page.

### Command line

The adapters for the other agents call the `bloodspill` on your `PATH`, so install it first. It runs on x86-64 Linux.

```bash
base=https://github.com/Karavil/bloodspill/releases/download/v0.2.0
curl -fsSLO "$base/bloodspill-0.2.0-linux-x86_64"
curl -fsSLO "$base/bloodspill-0.2.0-linux-x86_64.sha256"
sha256sum -c bloodspill-0.2.0-linux-x86_64.sha256
install -Dm755 bloodspill-0.2.0-linux-x86_64 ~/.local/bin/bloodspill
bloodspill --version
```

You can also [build it from source](#build-from-source).

### Claude Code

```bash
claude plugin marketplace add Karavil/bloodspill
claude plugin install bloodspill@bloodspill
```

Then start a new session.

### Codex

```bash
codex plugin marketplace add Karavil/bloodspill
codex plugin add bloodspill@bloodspill
```

**Then open `/hooks` in Codex and trust the bloodspill hooks.** Until you do, Codex skips them and nothing is redacted.

### OpenCode 1, OpenCode 2, and Pi

```bash
git clone https://github.com/Karavil/bloodspill
bloodspill/clients/install.sh opencode    # or: pi
```

Without arguments, `install.sh` sets up every supported agent on your `PATH`, Claude Code and Codex included.

## How it works

Three parts: bloodspill gets between the shell and the agent, rules and a small network decide what to hide, and the output streams on.

### 1. Between the shell and the agent

```mermaid
flowchart LR
  A[Agent runs a command] --> H[Hook adds one line]
  H --> S[Shell runs the command<br/>with the real values]
  S -->|stdout, stderr| B[bloodspill]
  B -->|redacted, while it streams| M[Agent reads the output]
  S -->|files, pipes, network| R[Real values, unchanged]
```

A hook changes the command just before it runs. In Capy, it puts a prefix like this on the first line:

```bash
{ eval "$(bloodspill attach $$ || echo exit 125)"; } 3>&1; your command
```

`attach` starts a redactor in the background, opens a pipe for stdout and one for stderr, and prints an `exec` that points the shell at them. The shell stays the same process and no second one starts. That is why these still work as before:

- **Exit codes and signals.** The agent sees the exit code of your command, not of bloodspill.
- **`cd`, functions, and `set -e`.** They act on the shell that runs your command.
- **Line numbers in errors.** The prefix is on the same line as your command.
- **stdin, files, and pipes.** Only the shell's own stdout and stderr go through bloodspill. In `printenv TOKEN | wc -c` or `mysqldump > backup.sql`, the raw bytes flow.
- **Clean output.** If there is nothing to hide, the bytes are identical, binary data included.

The adapters for the other agents do the same with `bloodspill exec bash`, which starts the shell as its child, passes signals on, and ends with its exit code.

**It fails closed.** If the redactor cannot start, the shell exits with 125 and your command never runs. If the `bloodspill` program is missing, the adapters stop the command and say why.

**You can see a raw value** when a task needs it. Start the command with the flag:

```bash
BLOODSPILL_UNHIDE=1 printenv DATABASE_URL
```

The flag covers that one call. Only comments, assignments, `export`, `set`, and `cd` may come before it. `echo hi && BLOODSPILL_UNHIDE=1 printenv DATABASE_URL` stays redacted, and so does text that happens to contain the flag.

### 2. Rules first, then a network that only judges

```mermaid
flowchart TD
  T[Complete lines] --> G{Fast search:<br/>can a secret start here?}
  G -->|no| W
  G -->|yes| R[Rules hide known forms]
  R --> W{Fast search:<br/>a word such as password,<br/>token, or -a?}
  W -->|no, most lines| O[Output]
  W -->|yes| C[A scan picks the values<br/>that could be secret]
  C --> N[Network judges each value<br/>from the text around it]
  N --> O
```

**The rules** know what a secret looks like: the prefix of a provider's token, a password in a URL, a private key block, a random value assigned to `API_KEY`. They also know the values that this machine holds in secret environment variables and credential files, and find them in base64 and URL encoding too.

**The network** reads what the rules cannot. In `redis-cli -p 6379 -a brass-otter-19 PING`, nothing about `brass-otter-19` looks secret. The text before it gives it away.

It is a convolutional network over raw bytes with 16,499 parameters. Its 4 residual blocks have dilations 1, 3, 9, and 16, so it sees 58 bytes on each side of a byte. It has no tokenizer, no attention, and no operation beyond add, multiply, and clamp. The weights are 19 KB of int8 in the program. When the first line needs them, they become about 66 KB of f32, so the loop can skip every input that ReLU6 set to 0. That fits in a typical L2 cache, not in a 32 KB L1 cache. [docs/MODEL_SPEC.md](docs/MODEL_SPEC.md) has the layers and the file format.

**The network never searches on its own, and that matters.** We ran both ways over 155,961 real files with 17.4 million lines:

| | Lines changed beyond the rules |
|---|---:|
| The network marks whatever it finds | about 34,500 |
| A scan picks the values, and the network judges them | 145 |

Of the 145, about 12 are plain mistakes. Most of the rest are test keys, test passwords, form tokens, and content hashes named "key". The network still earns its place: on generated lines with passwords that a person chose, the rules alone hide 41% and both together hide 99.9%.

### 3. While it streams

bloodspill reads what the shell has written, keeps an unfinished line back, and sends complete lines on. An unfinished line, such as a prompt, goes out when nothing has followed for a second. A secret that is split across two writes is still found.

### Why Blood

bloodspill is written in [Blood](https://github.com/anomalyco/blood), a systems language that compiles to native code. For a filter in front of every command, that gives three things:

- **It starts in about 1 ms.** An agent runs hundreds of short commands, and starting Node alone takes about 30 ms.
- **It is one static file.** The core has no external packages: the rules, the pattern matcher, the config parser, and the network with its SIMD loops are all in [`core/`](core/). There is no ONNX, no Python, and no shared library.
- **It has no backtracking.** The work for each pattern is bounded, so no text can hang a command.

Blood is young and changes often, so the repository pins version 0.0.22.

## What it detects

![What bloodspill detects](assets/bloodspill-2-detects.png)

Secrets are on by default. Personal data is off until you [turn it on](#configure).

| Category | What it covers | Default |
|---|---|---|
| `secrets.env` | Values of secret environment variables and credential files on this machine, also JSON-escaped, URL-encoded, and in base64 | on |
| `secrets.urls` | Passwords and tokens in connection URLs | on |
| `secrets.keys` | PEM, OpenSSH, and PGP private keys | on |
| `secrets.tokens` | Provider API keys, JWTs, and age identities | on |
| `secrets.headers` | Auth headers, cookies, signed URLs, webhook URLs, netrc, `curl -u`, `mysql -pVALUE`, and `sshpass -pVALUE` | on |
| `secrets.assignments` | Random values assigned to names such as `API_KEY`, `clientSecret`, or `--token`, passphrases such as "the password is ...", and pairs such as "login: admin / ..." | on |
| `secrets.generic` | Other secrets, found by the network | on |
| `pii.email` | Email addresses | off |
| `pii.ssn` | US Social Security numbers | off |
| `pii.phone` | US and international phone numbers | off |
| `pii.credit_card` | Card numbers that pass the Luhn check | off |
| `pii.ip` | Public IPv4 and IPv6 addresses | off |
| `pii.other` | Dates of birth, street addresses, and other personal data, the last two found by the network | off |
| `custom` | Your own rules | on |

`secrets`, `pii`, and `all` stand for whole groups.

Examples from version 0.2.0 with `pii` on:

| Text | Result |
|---|---|
| `mysql -u root -pCopperLantern42 orders` | `mysql -u root -p[REDACTED:PASSWORD] orders` |
| `The staging password is correct-horse-battery` | `The staging password is [REDACTED:PASSWORD]` |
| `login: admin / Copper-Lantern-42` | `login: admin / [REDACTED:PASSWORD]` |
| `Patient born 1994-03-17, SSN 412-85-6391` | `Patient born [REDACTED:PII], SSN [REDACTED:SSN]` |
| `Ship to: 742 Evergreen Terrace, Springfield, IL 62704` | `Ship to: [REDACTED:PII]` |
| `UPDATE rate_limits SET tokens=tokens+1 WHERE id=$1` | unchanged |
| `request_id=550e8400-e29b-41d4-a716-446655440000` | unchanged |

A throwaway password such as `postgres:postgres` stays readable on localhost, a single-label host, or an example domain. Four-part numbers with one digit each, such as `8.2.4.9`, are treated as versions and not as IP addresses.

## Benchmarks

![Speed of bloodspill](assets/bloodspill-3-speed.png)

Measured on version 0.2.0:

| Text | Node | Bun | bloodspill | Against Node |
|---|---:|---:|---:|---:|
| Developer logs | 21.4 MB/s | 45.1 MB/s | **139.1 MB/s** | 6.5× |
| Minified JSON, 2 KB lines | 20.8 MB/s | 39.1 MB/s | **77.2 MB/s** | 3.7× |
| URLs, headers, stack traces | 15.5 MB/s | 25.5 MB/s | **39.6 MB/s** | 2.6× |
| Text made to stress regular expressions | 14.5 MB/s | 17.1 MB/s | **29.0 MB/s** | 2.0× |

One thread on a shared 4-core AMD EPYC cloud machine. Node and Bun run the same rules as JavaScript regular expressions. bloodspill runs the rules and the network.

| Latency | Time |
|---|---:|
| Added to a bash command by the Capy plugin, median of 12 measurements | 2.4 ms (1.8 to 4.1) |
| One line of a developer log, median | 0.71 µs |
| One line of a developer log, slowest 1% | 1.86 µs or more |
| Slowest 1% of the regex stress lines | 82 µs or more (Node: 313 µs, Bun: 269 µs) |

[BENCHMARKS.md](BENCHMARKS.md) has every number, the accuracy tests, and the commands to repeat them.

### Where it wins

- **Short commands.** Starting and attaching costs about 2 ms, so you can put it in front of everything.
- **Hostile text.** On lines made to slow down regular expressions, the slowest 1% take a quarter of the time that they take in Node.
- **Secrets without a known form.** Chosen passwords, internal tokens, and flags such as `-a`, which lists of patterns miss.
- **Ordinary developer output.** Hashes, UUIDs, lock files, and SQL stay readable.

### Where it trades off

- **Lines that the network reads are slow.** They take about 0.1 ms each, against 1 µs for other lines. Text with a possible secret on every line runs at about 8 MB/s.
- **It is a filter, not an auditor.** To search a repository's history for leaked keys, use a scanner that also checks whether a key is live.
- **The network learned from generated text.** On your own text, expect it to find less than the recall table in BENCHMARKS.md says.
- **Native speed needs x86-64 Linux.** On other machines the Capy plugin uses a slower JavaScript version that hides secrets only, and the other adapters have no program to call yet.

## Supported agents

| | Capy | Claude Code | Codex | OpenCode 2 | OpenCode 1 | Pi |
|---|---|---|---|---|---|---|
| Shell output, while it streams | Yes | Yes | Yes | Yes | Yes | Yes |
| Shell output of a failed command | Yes | Yes | Yes | Yes | Yes | Yes |
| File reads and other built-in tools | No | Yes | Reads go through the shell | Yes | Yes | Yes |
| MCP tool results | No | Yes | Yes | Yes | Yes | Yes |
| Error text of failed MCP and built-in tools | No | No | No | Yes | No | Yes |
| `BLOODSPILL_UNHIDE=1` | Yes | Yes | Yes | Yes | Yes | Yes |
| Needs `bloodspill` on `PATH` | No | Yes | Yes | Yes | Yes | Yes |
| Tested version | Current | 2.1.358 | 0.180.0 | 2.6.7 | 1.19.6 | 1.12.0 |
| Details | [plugin](plugin/README.md) | [claude-code](clients/claude-code/README.md) | [codex](clients/codex/README.md) | [opencode](clients/opencode/README.md) | [opencode](clients/opencode/README.md) | [pi](clients/pi/README.md) |

[clients/README.md](clients/README.md) explains how each adapter attaches. To support another agent, run its shell commands through `bloodspill exec` and its other results through `bloodspill`. [docs/CLI.md](docs/CLI.md) lists what you can rely on.

## Configure

bloodspill reads `~/.config/bloodspill/config.toml` (or `$XDG_CONFIG_HOME/bloodspill/config.toml`) and then `.bloodspill.toml` from the current directory or a parent, up to the root of the git repository. One configuration covers every agent.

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

[model]
enabled = true
threshold = 0.5
```

- `[allow]` keeps text readable. `values` and `patterns` must match the whole value. `domains` covers email addresses and URL passwords at that domain and below it.
- `[ip] private = true` also hides private, loopback, and version-like addresses.
- Each `[[rule]]` needs a label from `A-Z`, `0-9`, and `_`, and a pattern or a list of values with at least 4 characters each.
- Patterns are a subset of regular expressions: classes, `\d \w \s \b`, `(?:groups)`, `|`, `? * + {n,m}`, `(?!c)` for one character or class, and `(?i)` at the start. There are no captures, lazy counts, or anchors.
- `[model]` turns the network off with `enabled = false`, or uses other weights with `path = "/path/to/model.bsml"`. Leave `threshold` out to use the thresholds in the weights file.

Later steps win: defaults, your file, the project's file, `BLOODSPILL_CATEGORIES` and `BLOODSPILL_DISABLE`, then the options of the command.

**A project's file cannot weaken redaction.** You may not have read a file that came with a repository, so it can only set `enable`, `[ip]`, and `[[rule]]`. To trust all of it, set `BLOODSPILL_CONFIG` to its path.

A mistake in a file prints one line to stderr that names the file and line. The settings above that line stay in effect.

### On the command line

| Command | Result |
|---|---|
| `bloodspill` | Writes stdin to stdout with redaction while it streams |
| `bloodspill --check` | Exits 1 if stdin holds something to hide, and prints a count for each type. Never prints a value. |
| `bloodspill --json` | Writes `{"redacted": "...", "changed": true, "counts": {"DB_URL": 1}}` |
| `bloodspill exec bash -l 3< script.sh` | Runs a script with its stdout and stderr redacted |

`--config PATH`, `--enable LIST`, `--disable LIST`, `--categories LIST`, and `--no-model` work with each of them. [docs/CLI.md](docs/CLI.md) has the rest.

## Build from source

You need x86-64 Linux, [Blood](https://github.com/anomalyco/blood) 0.0.22, Clang 19, LLD 19, the musl headers, and [Bun](https://bun.sh). The adapter tests also need Node 22.18 or later. On Ubuntu 24.04:

```bash
sudo apt-get install -y clang-19 lld-19 musl-dev
curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh
sh install.sh --version 0.0.22
export PATH="$HOME/.blood/bin:$PATH"

git clone https://github.com/Karavil/bloodspill && cd bloodspill
bun install
bun run build    # build/bloodspill, and every file with ".generated." in its name
bun run test
```

With these versions, the build is byte-identical to the released program. `git status` stays clean after it.

| Folder | Content |
|---|---|
| [`core/`](core/) | The rules, the network, the streaming, and the command line, in Blood |
| [`model/`](model/) | The weights of the network and 50 reference results |
| [`plugin/`](plugin/) | The Capy plugin with the program embedded |
| [`clients/`](clients/) | The adapters for Claude Code, Codex, OpenCode, and Pi |
| [`fallback/`](fallback/) | The JavaScript version for other machines |
| [`ffi/`](ffi/) | C exports that let the tests call the rules in process |
| [`tests/`](tests/) | Tests that compare guarded and plain commands |
| [`bench/`](bench/) | The benchmarks of speed and recall |
| [`docs/`](docs/) | The network and its file format, and the command line reference |

## Security model and limits

bloodspill prevents accidents: an agent prints an environment, reads a config file, or hits an error that quotes a connection string, and the secret would end up in a model's context and in logs. It is not a sandbox.

- **It does not stop a command that tries to get a secret out.** A secret that was changed first, for example with `rev`, `xxd`, or `cut`, is not recognized, and the agent can use the unhide flag.
- **It covers output, not input.** A secret in the text of a command, or in a file that the agent writes, stays.
- **It misses some values.** The network needs a word such as `password` or `token` in the same line, before the value. A random value alone, a table with the word only in its header, a passphrase without a digit after `password:`, and some street addresses stay readable.
- **It hides some harmless ones.** A hash after the word "key" is a typical mistake.
- **An agent can write a placeholder back.** If it reads a redacted file and saves all of it, `[REDACTED:TYPE]` replaces the secret. The adapters tell the model not to.
- **Shell output is a pipe, not a terminal,** so some programs turn off colors.
- **A process left in the background** that still holds the output is cut off from it one to two seconds after the command ends. Send its output to a file.

Each agent also has cases in which it skips hooks. The [adapter READMEs](clients/README.md) list them.

To report a leak that the rules or the network should have caught, open an issue with a made-up value of the same form. Never post the real one.

## License

[MIT](LICENSE). Copyright (c) 2026 Alp Karavil.
