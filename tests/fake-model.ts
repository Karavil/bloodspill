export type Shape = { width: number; wide: number; kernel: number; dilations: readonly number[] };
type Dense = { scale: Float32Array; bias: Float32Array; weights: Int8Array };
export type Network = Shape & {
  thresholds: number[];
  least: number[];
  embedding: { scale: Float32Array; weights: Int8Array };
  blocks: { near: Dense; widen: Dense; narrow: Dense }[];
  head: Dense;
};

export const CLASSES = 11;

export function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** A network with random weights, or with zeros when "random" is not given. */
export function createNetwork(shape: Shape, random?: () => number): Network {
  const floats = (size: number, most: number, fill: number) =>
    Float32Array.from({ length: size }, () => (random ? (random() * 2 - 1) * most : fill));
  const weights = (size: number) => Int8Array.from({ length: size }, () => (random ? Math.round((random() * 2 - 1) * 127) : 0));
  const dense = (outputs: number, inputs: number): Dense => ({
    scale: floats(outputs, 0.004, 1),
    bias: floats(outputs, 0.5, 0),
    weights: weights(outputs * inputs),
  });
  return {
    ...shape,
    thresholds: Array(CLASSES).fill(0),
    least: Array(CLASSES).fill(4),
    embedding: { scale: floats(shape.width, 0.02, 1), weights: weights(256 * shape.width) },
    blocks: shape.dilations.map(() => ({
      near: dense(shape.width, shape.kernel),
      widen: dense(shape.wide, shape.width),
      narrow: dense(shape.width, shape.wide),
    })),
    head: dense(CLASSES, shape.width),
  };
}

export function encodeNetwork(network: Network): Buffer {
  const header = Buffer.alloc(128);
  header.write("BSML");
  [1, network.width, network.wide, network.dilations.length, network.kernel, CLASSES, 0].forEach((value, index) =>
    header.writeUInt32LE(value, 4 + index * 4),
  );
  network.dilations.forEach((value, index) => header.writeUInt32LE(value, 32 + index * 4));
  network.thresholds.forEach((value, index) => header.writeFloatLE(value, 52 + index * 4));
  network.least.forEach((value, index) => header.writeUInt8(value, 96 + index));
  const bytes = (array: Float32Array | Int8Array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  const dense = (layer: Dense) => [bytes(layer.scale), bytes(layer.bias), bytes(layer.weights)];
  return Buffer.concat([
    header,
    bytes(network.embedding.scale),
    bytes(network.embedding.weights),
    ...network.blocks.flatMap((block) => [...dense(block.near), ...dense(block.widen), ...dense(block.narrow)]),
    ...dense(network.head),
  ]);
}

const clamp = (value: number): number => Math.min(6, Math.max(0, value));

function applyDense(layer: Dense, input: number[]): number[] {
  return Array.from(layer.bias, (bias, output) =>
    input.reduce((sum, value, index) => sum + layer.weights[output * input.length + index]! * layer.scale[output]! * value, bias),
  );
}

/** The plain definition of the network: for each byte, how far each class is above class 0. */
export function scoreSlowly(network: Network, text: Uint8Array): number[][] {
  const { width, kernel } = network;
  let state = Array.from(text, (byte) =>
    Array.from({ length: width }, (_, channel) => network.embedding.weights[byte * width + channel]! * network.embedding.scale[channel]!),
  );
  network.blocks.forEach((block, index) => {
    const dilation = network.dilations[index]!;
    state = state.map((input, place) => {
      const near = input.map((_, channel) => {
        let sum = block.near.bias[channel]!;
        for (let k = 0; k < kernel; k++) {
          const other = state[place + (k - (kernel - 1) / 2) * dilation];
          if (other) sum += block.near.weights[channel * kernel + k]! * block.near.scale[channel]! * other[channel]!;
        }
        return clamp(sum);
      });
      const change = applyDense(block.narrow, applyDense(block.widen, near).map(clamp));
      return input.map((value, channel) => value + change[channel]!);
    });
  });
  return state.map((input) => {
    const logits = applyDense(network.head, input);
    return logits.map((value) => value - logits[0]!);
  });
}
