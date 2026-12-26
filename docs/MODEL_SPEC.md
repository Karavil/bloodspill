# The network and its file format

bloodspill's network, BloodSpillNet-v1, is a small convolutional network over raw bytes. It gives every byte of a line a score for each of 11 classes. This document has its layers, the decoding, the BSML file format, and the reference vectors. The code is in [`core/model.blood`](../core/model.blood) and [`core/neural.blood`](../core/neural.blood).

## Shape

| | Value |
|---|---|
| Input | Raw bytes, no tokenizer |
| Width `D` | 24 |
| Wide layer `E` | 48 |
| Kernel `K` | 5 |
| Blocks | 4, with dilations 1, 3, 9, 16 |
| Receptive field | 117 bytes: 58 before and 58 after each byte |
| Classes `C` | 11 |
| Parameters | 16,499 |
| Weights file | 19,488 bytes |
| Work | 9,960 multiplications for each byte, before zeros are skipped |

The network is centered, not causal: the score of a byte depends on the bytes after it too. bloodspill therefore scores a line only when the line is complete.

There is no softmax, sigmoid, layer normalization, or attention. Everything is a multiplication, an addition, a comparison, or a clamp to 0..6.

## Layers

`x[t][d]` is the state of byte `t` in channel `d`. `relu6(v)` is `min(max(v, 0), 6)`. Places outside the text count as 0.

1. **Embedding.** `x[t][d] = emb[byte[t]][d]`
2. **Four residual blocks.** Block `b` with dilation `r` computes:
   - Depthwise convolution: `h[t][d] = relu6(dw_bias[d] + Σk dw[d][k] * x[t + (k - 2) * r][d])`
   - Widen: `m[t][e] = relu6(pw1_bias[e] + Σd pw1[e][d] * h[t][d])`
   - Narrow and add: `x'[t][d] = x[t][d] + pw2_bias[d] + Σe pw2[d][e] * m[t][e]`
3. **Head.** `logit[t][c] = head_bias[c] + Σd head[c][d] * x[t][d]`

Batch normalization was used in training and folded into the weights and biases before export.

## Classes

| ID | Class | Category | Label |
|---:|---|---|---|
| 0 | Keep | | |
| 1 | Generic secret | `secrets.generic` | `SECRET` |
| 2 | API key | `secrets.tokens` | `API_KEY` |
| 3 | Password | `secrets.assignments` | `PASSWORD` |
| 4 | Database credential | `secrets.urls` | `DB_CRED` |
| 5 | Private key | `secrets.keys` | `PRIVATE_KEY` |
| 6 | Email | `pii.email` | `EMAIL` |
| 7 | Social Security number | `pii.ssn` | `SSN` |
| 8 | Phone | `pii.phone` | `PHONE` |
| 9 | Card number | `pii.credit_card` | `CREDIT_CARD` |
| 10 | Other personal data | `pii.other` | `PII` |

bloodspill ignores classes 6 and 9, because the rules find email addresses and card numbers better. A category that is off removes its class from the decision, so no retraining is needed.

## From scores to redaction

For each byte, the best class is the enabled class with the largest `logit[c] - logit[0] - threshold[c]`. If that margin is below 0, the byte is class 0. The file holds the thresholds, and `threshold` under `[model]` in the config file replaces them.

The network does not read everything, and it does not choose freely:

1. A search for words such as `password`, `token`, ` -a `, or `address` picks the lines. All other lines never reach the network.
2. For secrets, a scan of the line picks the values that could be secret: random-looking ones near such a word, and chosen passwords after a name or a flag. UUIDs, ULIDs, commit hashes, file names, and code references are left out unless a secret name leads to them.
3. The network scores the line. For lines over 256 bytes it scores 48 bytes of context on each side of the value.
4. A value is hidden as a whole when at least a quarter of its bytes belong to a secret class. The class with the most bytes gives the label.
5. Personal data has no such shape, so there the network marks the span. bloodspill widens the span to whole words, joins pieces, and adds the house number and ZIP code of an address. A span also needs a label such as `ssn`, `phone`, or `born` before it.

The rules run first, and the network never changes what a rule has hidden.

## BSML version 1

All numbers are little-endian. The header has 128 bytes:

| Offset | Type | Field |
|---:|---|---|
| 0 | 4 bytes | `BSML` |
| 4 | u32 | Version, 1 |
| 8 | u32 | `D`, 1 to 64 |
| 12 | u32 | `E`, 1 to 256 |
| 16 | u32 | Number of blocks `B`, 1 to 5 |
| 20 | u32 | `K`, odd, up to 15 |
| 24 | u32 | `C`, 11 |
| 28 | u32 | Flags, 0 |
| 32 | 5 × u32 | Dilation of each block, 0 for unused places |
| 52 | 11 × f32 | Threshold of each class |
| 96 | 11 × u8 | Least length of a span of each class, in bytes |
| 107 | 21 bytes | Reserved, 0 |

The tensors follow without gaps. Weights are int8 in row-major order with one f32 scale for each output: `weight[out][in] = int8[out][in] * scale[out]`.

| Part | Tensors, in order |
|---|---|
| Embedding | `scale: f32[D]`, `weights: i8[256][D]` |
| Each block | `dw_scale: f32[D]`, `dw_bias: f32[D]`, `dw: i8[D][K]` |
| | `pw1_scale: f32[E]`, `pw1_bias: f32[E]`, `pw1: i8[E][D]` |
| | `pw2_scale: f32[D]`, `pw2_bias: f32[D]`, `pw2: i8[D][E]` |
| Head | `scale: f32[C]`, `bias: f32[C]`, `weights: i8[C][D]` |

The length of a valid file is exactly:

```text
128 + 260*D + B*(16*D + K*D + 8*E + 2*D*E) + 8*C + C*D
```

bloodspill refuses a file with another length, a newer version, or a size outside the limits. The embedding scale has one value for each channel, because the channel is the output of that layer.

SHA-256 of [`model/bloodspill_v1.bsml`](../model/bloodspill_v1.bsml):

```text
ceeba3eff625851a75e7a143659b4a223dad4ae27768a87a7e0b7cd69c34c266
```

## In memory

The weights are int8 in the program, 19 KB in all, and become f32 when the first line needs the network. They then take about 66 KB, which fits in a typical L2 cache but not in a 32 KB L1 cache. The state is processed byte by byte with 4-lane SIMD, and inputs that ReLU6 set to 0 are skipped together with their weights.

## Reference vectors

[`model/reference_vectors.bin`](../model/reference_vectors.bin) has 50 lines with the scores that the training code computed for the int8 weights. The tests require every score to be within 0.0001 of them.

| Part | Content |
|---|---|
| Header | `BSRX`, then u32 number of cases |
| Each case | u32 text length `L`, u32 number of secret spans `S`, u32 number of all spans `A` |
| | The text, `L` bytes, each XOR `0x5A` |
| | Scores, `f32[L][11]` |
| | `S + A` spans of u32 start, u32 end, u32 class |

The spans are what the plain decoding gives, first with secrets only and then with personal data too, without the steps under [From scores to redaction](#from-scores-to-redaction). The lines contain made-up credentials. The XOR keeps secret scanners from reporting them and has no other purpose.

## Training

- **Data:** generated lines only. They hold no proprietary code, no real credentials, and no real personal data.
- **Teacher:** a larger network with `D = 128`, `E = 256`, and 5 blocks, whose scores the small network learned to match.
- **Quantization:** training continued with the int8 rounding in the forward pass, so the exported weights are the trained ones.
- **Hard negatives:** generated developer output that an earlier version got wrong, such as hashes, lock files, and SQL, was added to the training data.

The network alone looks near perfect on generated text. On real code it is not: without the steps above it changed about 34,500 of 17.4 million lines. [BENCHMARKS.md](../BENCHMARKS.md) has the numbers for the whole program.
