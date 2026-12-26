import { dlopen, FFIType } from "bun:ffi";
import { join } from "node:path";

/** Calls the Blood redactor in process. Build the library first with "bun scripts/build.ts". */
const library = dlopen(process.env.BLOODSPILL_LIBRARY ?? join(import.meta.dir, "..", "build", "libbloodspill_ffi.so"), {
  bs_judge: { args: [FFIType.ptr, FFIType.u64], returns: FFIType.i32 },
  bs_redact: { args: [FFIType.ptr, FFIType.u64, FFIType.u32, FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
  bs_stream: { args: [FFIType.ptr, FFIType.u64, FFIType.u32, FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
  bs_score: { args: [FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
  bs_load: { args: [FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64], returns: FFIType.i64 },
}).symbols;

export type KnownSecret = { label: string; value: string };
export type Redact = (text: string) => string;

export const SECRETS = 127;
let output = Buffer.alloc(1 << 20);

const arg = (bytes: Buffer): [Buffer, number] => [bytes.length > 0 ? bytes : Buffer.alloc(1), bytes.length];

function call(run: (out: Buffer, size: number) => number | bigint): Buffer {
  let size = Number(run(output, output.length));
  if (size < 0) {
    output = Buffer.alloc(-size * 2);
    size = Number(run(output, output.length));
  }
  return Buffer.from(output.subarray(0, size));
}

function pack(fields: Iterable<Buffer>): Buffer {
  const parts: Buffer[] = [];
  for (const field of fields) {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(field.length);
    parts.push(size, field);
  }
  return Buffer.concat(parts);
}

function* unpack(bytes: Buffer): Generator<Buffer> {
  for (let at = 0; at < bytes.length; ) {
    const size = bytes.readUInt32LE(at);
    yield bytes.subarray(at + 4, at + 4 + size);
    at += 4 + size;
  }
}

const packSecrets = (secrets: readonly KnownSecret[]) =>
  pack(secrets.flatMap(({ label, value }) => [Buffer.from(label), Buffer.from(value, "latin1")]));

export function judge(value: string): { readable: boolean; random: boolean; placeholder: boolean; path: boolean; code: boolean } {
  const bits = library.bs_judge(...arg(Buffer.from(value, "latin1")));
  return { readable: !!(bits & 1), random: !!(bits & 2), placeholder: !!(bits & 4), path: !!(bits & 8), code: !!(bits & 16) };
}

export type Redactor = Redact & { packed: Buffer; categories: number };

/** Text is latin1, one character per byte. */
export function createRedactor(secrets: readonly KnownSecret[], categories = SECRETS): Redactor {
  const packed = packSecrets(secrets);
  const redact = (text: string) =>
    call((out, size) => library.bs_redact(...arg(packed), categories, ...arg(Buffer.from(text, "latin1")), out, size)).toString("latin1");
  return Object.assign(redact, { packed, categories });
}

export class RedactingStream {
  private script: Buffer[] = [];
  constructor(private readonly redactor: Redactor) {}
  push = (chunk: Buffer): Buffer => this.run("p", chunk);
  releaseIdle = (): Buffer => this.run("i", Buffer.alloc(0));
  end = (): Buffer => this.run("e", Buffer.alloc(0));
  private run(kind: string, chunk: Buffer): Buffer {
    this.script = [Buffer.concat([...this.script, Buffer.from(kind), pack([chunk])])];
    const [script] = this.script as [Buffer];
    const { packed, categories } = this.redactor;
    return call((out, size) => library.bs_stream(...arg(packed), categories, ...arg(script), out, size));
  }
}

export function loadKnownSecrets(environment: Record<string, string | undefined>, directory: string): KnownSecret[] {
  const packed = pack(Object.entries(environment).map(([name, value]) => Buffer.from(name + "=" + value)));
  const fields = [...unpack(call((out, size) => library.bs_load(...arg(packed), ...arg(Buffer.from(directory)), out, size)))];
  return Array.from({ length: fields.length / 2 }, (_, at) => ({
    label: fields[at * 2]!.toString(),
    value: fields[at * 2 + 1]!.toString("latin1"),
  }));
}

/** The margin of each class over class 0, for each byte of the text. */
export function scoreText(model: Buffer, text: Uint8Array): Float32Array {
  const scores = call((out, size) => library.bs_score(...arg(model), ...arg(Buffer.from(text)), out, size));
  return new Float32Array(scores.buffer.slice(scores.byteOffset, scores.byteOffset + scores.byteLength));
}
