# Benchmarks

bloodspill 0.2.0 with its built-in network, on a shared 4-core AMD EPYC cloud machine, one thread. The machine is not quiet, so numbers move by 10 to 20% between runs.

- **Native rules with the network handle a line of a log in 0.7 µs.** The same rules as JavaScript regular expressions need 3 to 4 µs.
- **Throughput is 1.6 to 6.5 times that of JavaScript** on every kind of text here, although JavaScript runs the rules only.
- **No text makes the native rules blow up.** On text made to slow down regular expressions, the slowest 1% of lines take 82 µs or more, and JavaScript takes 270 µs or more.
- **The network costs little on most text,** because a fast search for words such as "token" decides which lines it reads. A line that it does read takes about 0.1 ms.

## Text in memory

"JavaScript rules" is the regular expression version in `fallback/`. "Network only" runs the network without the rules, so it also reads the lines that the rules would have handled. Throughput is for chunks of 64 KB. Each number is the median of 9 runs, and p50 and p99 cover up to 200,000 lines.

### Clean developer logs (60 MB, 876,464 lines)

| | p50 per line | p99 per line | Throughput |
|---|---:|---:|---:|
| JavaScript rules, Node | 4.05 µs | 11.0 µs | 21.4 MB/s |
| JavaScript rules, Bun | 3.29 µs | 9.69 µs | 45.1 MB/s |
| Native rules | 0.33 µs | 0.99 µs | 164.9 MB/s |
| Network only | 0.36 µs | 0.86 µs | 874.4 MB/s |
| Native rules and network | 0.71 µs | 1.86 µs | 139.1 MB/s |

### Minified JSON, 2 KB lines (20 MB, 9,493 lines)

| | p50 per line | p99 per line | Throughput |
|---|---:|---:|---:|
| JavaScript rules, Node | 93.7 µs | 173.1 µs | 20.8 MB/s |
| JavaScript rules, Bun | 40.5 µs | 81.6 µs | 39.1 MB/s |
| Native rules | 11.6 µs | 22.5 µs | 166.3 MB/s |
| Network only | 7.94 µs | 16.7 µs | 200.5 MB/s |
| Native rules and network | 19.8 µs | 40.6 µs | 77.2 MB/s |

### URLs, headers, stack traces (20 MB, 189,470 lines)

| | p50 per line | p99 per line | Throughput |
|---|---:|---:|---:|
| JavaScript rules, Node | 7.36 µs | 18.7 µs | 15.5 MB/s |
| JavaScript rules, Bun | 4.68 µs | 17.6 µs | 25.5 MB/s |
| Native rules | 0.68 µs | 4.89 µs | 43.7 MB/s |
| Network only | 0.56 µs | 111.2 µs | 8.2 MB/s |
| Native rules and network | 1.67 µs | 6.65 µs | 39.6 MB/s |

### Regex stress (4 MB, 4,467 lines)

| | p50 per line | p99 per line | Throughput |
|---|---:|---:|---:|
| JavaScript rules, Node | 29.8 µs | 312.6 µs | 14.5 MB/s |
| JavaScript rules, Bun | 17.8 µs | 269.2 µs | 17.1 MB/s |
| Native rules | 6.92 µs | 61.4 µs | 32.5 MB/s |
| Network only | 1.40 µs | 1036.3 µs | 7.9 MB/s |
| Native rules and network | 13.8 µs | 81.6 µs | 29.0 MB/s |

Version 0.2.0 finds more than 0.1.0 at almost the same speed. In 9 interleaved runs of both versions, rules and network together ran at 137 and 139 MB/s on developer logs, 96 and 100 MB/s on JSON, 34 and 38 MB/s on URLs and headers, and 25 and 30 MB/s on the regex stress text, with 0.2.0 first. The median time per line was within 3% on all four.

## Bash commands

The time that the Capy plugin adds to `bash -lc`, as the difference of the medians of 250 interleaved runs (50 for `nvm`), measured three times:

| Command | Without the plugin | Added |
|---|---:|---:|
| `true` | 25 to 27 ms | 3.2, 3.8, 2.4 ms |
| `git --version` | 32 to 35 ms | 2.1, 2.1, 1.8 ms |
| `cd /tmp && true` | 25 to 26 ms | 2.6, 2.3, 2.0 ms |
| `nvm --version` | 28 to 29 ms | 4.1, 2.4, 1.9 ms |

The median of the 12 is 2.4 ms. This is the time in the shell. The agent also needs its own time to run a hook, which for some agents, such as Codex, includes the start of Node, about 30 ms.

`bloodspill` itself starts, reads one line, and exits in about 1 ms.

## Accuracy

### On real files

The network with its scan was run over a real codebase of 155,961 files, 787 MB, and 17.4 million lines, and compared with the rules alone:

| | Lines changed beyond the rules |
|---|---:|
| The network marks whatever it finds | about 34,500 |
| A scan picks the values, and the network judges them | 145 |

Of the 145 lines, 63 are keys in test data and 16 are web form tokens, which are right by their form. About 36 are content hashes with "key" in their name. About 12 are plain mistakes, such as a class name after "SigningKey for". The rest are test passwords and public keys.

That audit ran on version 0.1.0. Version 0.2.0 was compared with it on 1.47 GB of source code, npm packages, and system documentation, 28.1 million lines. With the default categories, the output was identical. With `pii` on, it hides 3,590 more pieces of text, 1.5% more, and the ones we sampled were street addresses.

### On generated lines

1,500 generated lines for each kind, with a mix of sentences, JSON, command lines, and settings. We wrote these lines ourselves, so expect lower numbers on your own text:

| | Rules | Rules and network |
|---|---:|---:|
| Random secrets in unusual places | 50% | 95% |
| Passwords that a person chose | 41% | 99.9% |
| Social Security numbers without separators | 0% | 99.7% |
| Phone numbers without separators | 0% | 100% |
| Street addresses | 0% | 100% |
| Dates of birth | 100% | 100% |

A line counts only if no 8-character piece of the value is left. A second test with other address formats was harder: about 10 to 15% of lines such as "ship to" with an address were missed.

## Repeat it

```bash
bun install && bun run build
bun bench/run.ts 9          # text in memory
bun tests/benchmark.ts 250  # bash commands
bun bench/recall.ts         # what the network adds
```
