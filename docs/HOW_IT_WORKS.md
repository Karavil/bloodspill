# How bloodspill works

bloodspill sits between the shell and the coding agent, combines deterministic rules with a small byte-level neural network, and redacts output while it streams.

## 1. Between the shell and the agent

```mermaid
flowchart LR
  A[Agent runs a command] --> H[Hook adds one line]
  H --> S[Shell runs the command<br/>with the real values]
  S -->|stdout, stderr| B[bloodspill]
  B -->|redacted, while it streams| M[Agent reads the output]
  S -->|files, pipes, network| R[Real values, unchanged]
```

A hook rewrites the command just before execution. In Capy, it adds a prefix on the first line:

```bash
{ eval "$(bloodspill attach $$ || echo exit 125)"; } 3>&1; your command
```

`attach` starts a background redactor, opens separate pipes for stdout and stderr, and prints an `exec` that points the shell's file descriptors at them. The shell stays the same process and no extra subshell starts, so:

- **Exit codes and signals** belong to your command, not bloodspill.
- **`cd`, functions, and `set -e`** act on the shell running your command.
- **Line numbers in errors** stay accurate because the prefix sits on line 1.
- **stdin, files, and pipes** carry the raw bytes untouched (e.g., `printenv TOKEN | wc -c` or `mysqldump > backup.sql`). Only the shell's own stdout and stderr pass through bloodspill.
- **Clean output** is byte-identical, including binary data.

Adapters for Claude Code, Codex, OpenCode, and Pi use `bloodspill exec bash`, which runs the shell as a direct child, forwards signals, and returns its exit code. See [clients/README.md](../clients/README.md) for how each adapter hooks in.

### Fail-closed behavior

If the redactor cannot start, `attach` exits 125 and your command never runs. If the `bloodspill` binary is missing, the adapters block the command and explain why.

### Escape hatch

Prefix a command with `BLOODSPILL_UNHIDE=1` when a task genuinely needs a raw value:

```bash
BLOODSPILL_UNHIDE=1 printenv DATABASE_URL
```

The flag applies to that single command. Only comments, assignments, `export`, `set`, and `cd` may precede it. `echo hi && BLOODSPILL_UNHIDE=1 printenv DATABASE_URL` stays redacted, and text that happens to contain the flag stays redacted.

## 2. Rules first, then a network that only judges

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

**Deterministic rules** catch secrets with recognizable structure: provider token prefixes, URL passwords, PEM/OpenSSH/PGP private key blocks, auth headers, and random values assigned to names like `API_KEY`. They also load live values from secret environment variables and credential files on the machine, catching them raw, JSON-escaped, URL-encoded, and base64-encoded.

**The neural network** catches context-dependent secrets that rules miss. In `redis-cli -p 6379 -a brass-otter-19 PING`, nothing about `brass-otter-19` looks random; the text before it gives it away.

It is a 16,499-parameter byte-level CNN with 4 dilated residual blocks (dilations 1, 3, 9, 16; receptive field of 58 bytes on each side). No tokenizer, no attention, and no operations beyond add, multiply, and ReLU6 clamp. The 19 KB int8 weights are compiled into the binary and unpack lazily on first use into ~66 KB of f32 (fitting in L2 cache, not a 32 KB L1 cache) so the inner loop skips zeroed ReLU6 activations. See [MODEL_SPEC.md](MODEL_SPEC.md) for layers and the BSML v1 file format.

**The network never searches freely.** Across 155,961 real files (17.4 million lines):

| Strategy | Lines changed beyond rules |
|---|---:|
| Model marks everything it finds | ~34,500 |
| Candidate scan + model judgment | 145 |

Of those 145 lines, about 12 are plain false positives; the rest are test keys, test passwords, web form tokens, and content hashes named "key". Meanwhile, on generated human-chosen passwords, combining rules with the network lifts recall from 41% to 99.9%.

## 3. Streaming

bloodspill buffers incomplete lines until a newline arrives, then flushes the redacted line immediately. Unterminated output (such as an interactive prompt) flushes after 1 second of idle time. Secrets split across `write()` calls are still caught.

## Why Blood

bloodspill is written in [Blood](https://github.com/anomalyco/blood), a systems language compiling to native code (pinned to version 0.0.22):

- **~1 ms startup.** Agents run hundreds of short shell commands; starting Node alone adds ~30 ms.
- **One 446 KB static binary.** Zero external packages: rules, pattern matcher, TOML parser, HMAC-SHA256 pseudonymizer, and SIMD neural inference live in [`core/`](../core/). No ONNX, no Python, no shared libraries.
- **No backtracking.** Pattern matching work is strictly bounded, so adversarial output cannot hang a command.

## Where it wins and where it trades off

**Wins:**
- **Short commands:** ~2.4 ms median overhead in Capy, cheap enough to guard every shell call.
- **Hostile text:** On regex-stress inputs, p99 line latency is 82 µs vs 313 µs in Node and 269 µs in Bun.
- **Context-only secrets:** Chosen passwords, internal tokens, and CLI flags like `-a` that static regex lists miss.
- **Clean dev output:** Commit hashes, UUIDs, lock files, and SQL stay readable.

**Tradeoffs:**
- **Network-scored lines are slower:** ~0.1 ms per line vs ~1 µs for ordinary lines. Output with a cue word on every line drops to ~8 MB/s.
- **Filter, not an auditor:** For scanning git history and checking if leaked keys are live, use a dedicated secret scanner.
- **Trained on synthetic data:** Real-world recall will be lower than the synthetic recall table in [BENCHMARKS.md](../BENCHMARKS.md).
- **Native binary is x86-64 Linux only:** On other platforms, the Capy plugin falls back to a slower JS implementation in [`fallback/`](../fallback/) that redacts secrets only (and reads `[redact]` from `~/.config/bloodspill/config.toml` for pseudonym parity, while ignoring other config sections); other agent adapters require the native binary.

## Build from source

Requires x86-64 Linux, [Blood](https://github.com/anomalyco/blood) 0.0.22, Clang 19, LLD 19, musl headers, and [Bun](https://bun.sh). Adapter tests also need Node 22.18+.

On Ubuntu 24.04:

```bash
sudo apt-get install -y clang-19 lld-19 musl-dev
curl -fsSLO https://github.com/anomalyco/blood/raw/HEAD/tools/install/install.sh
sh install.sh --version 0.0.22
export PATH="$HOME/.blood/bin:$PATH"

git clone https://github.com/Karavil/bloodspill && cd bloodspill
bun install
bun run build    # builds build/bloodspill and all *.generated.* files
bun run test
```

With these exact toolchain versions, the output binary is byte-identical to the release asset and `git status` stays clean.

## Repository layout

| Folder | Contents |
|---|---|
| [`core/`](../core/) | Rules, neural network, streaming engine, config parser, and CLI in Blood |
| [`model/`](../model/) | Trained BSML weights and 50 reference test vectors |
| [`plugin/`](../plugin/) | Capy plugin with the compressed native binary embedded |
| [`clients/`](../clients/) | Adapters for Claude Code, Codex, OpenCode, and Pi |
| [`fallback/`](../fallback/) | JavaScript fallback for non-Linux/non-x86-64 machines |
| [`ffi/`](../ffi/) | C exports used by the test suite to invoke rules in-process |
| [`tests/`](../tests/) | End-to-end and unit tests comparing guarded vs plain commands |
| [`bench/`](../bench/) | Throughput, latency, and recall benchmarks |
| [`docs/`](../docs/) | Architecture, configuration, security, CLI, and model specs |
