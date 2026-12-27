import { createHash, createHmac, randomBytes } from "node:crypto";
import { chmodSync, closeSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export type PseudonymConfig = {
  mode: "plain" | "pseudonym";
  keyFile?: string;
};

const HEX_64 = /^[0-9a-fA-F]{64}$/;

export function deriveKeyBytes(raw: Buffer): Buffer | undefined {
  let start = 0;
  let end = raw.length;
  const isSpace = (c: number) => c === 0x20 || (c >= 0x09 && c <= 0x0d);
  while (start < end && isSpace(raw[start]!)) start += 1;
  while (end > start && isSpace(raw[end - 1]!)) end -= 1;
  const trimmed = raw.subarray(start, end);
  if (trimmed.length === 0) return undefined;
  const ascii = trimmed.toString("latin1");
  if (HEX_64.test(ascii)) return Buffer.from(ascii, "hex");
  let hasNonPrintable = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const c = trimmed[i]!;
    if (c < 32 || c > 126) {
      hasNonPrintable = true;
      break;
    }
  }
  if (trimmed.length === 32 && hasNonPrintable) return Buffer.from(trimmed);
  return createHash("sha256").update(trimmed).digest();
}

export function normalizeForPseudonym(label: string, value: string): string {
  const trimmed = value.replace(/^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g, "");
  if (label === "EMAIL" || label === "IP_ADDRESS") {
    return trimmed.replace(/[A-Z]/g, (c) => c.toLowerCase());
  }
  if (label === "SSN" || label === "CREDIT_CARD") {
    return trimmed.replace(/[^0-9]/g, "");
  }
  if (label === "PHONE") {
    const digits = trimmed.replace(/[^0-9]/g, "");
    if (digits.length === 10 && digits[0]! >= "2" && digits[3]! >= "2") return "1" + digits;
    return digits;
  }
  if (label === "PII") {
    return trimmed.replace(/[ \t\n\r\f\v]+/g, " ").replace(/[A-Z]/g, (c) => c.toLowerCase());
  }
  return trimmed;
}

export type TagValue = (label: string, value: string) => string;

export function createPseudonymTagger(key: Buffer): TagValue {
  return (label: string, value: string): string => {
    const normalized = normalizeForPseudonym(label, value);
    const mac = createHmac("sha256", key)
      .update(Buffer.from(label, "latin1"))
      .update(Buffer.from([0]))
      .update(Buffer.from(normalized, "latin1"))
      .digest();
    return "[REDACTED:" + label + "#" + mac.subarray(0, 4).toString("hex") + "]";
  };
}

export function sessionSlug(sessionId: string): string {
  return createHash("sha256").update(sessionId, "utf8").digest("hex").slice(0, 32);
}

export function defaultSessionKeyPath(env: NodeJS.ProcessEnv, sessionId: string): string {
  const base = env.XDG_CACHE_HOME || (env.HOME ? join(env.HOME, ".cache") : "/tmp");
  return join(base, "bloodspill", "sessions", sessionSlug(sessionId) + ".key");
}

function readKeyFileNoFollow(path: string): Buffer | undefined {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  if (!stat.isFile()) throw new Error("session key path is not a regular file: " + path);
  const raw = readFileSync(path);
  const key = deriveKeyBytes(raw);
  if (key === undefined) throw new Error("session key file is empty: " + path);
  return key;
}

export function loadOrCreateSessionKeyFile(path: string): Buffer {
  const existing = readKeyFileNoFollow(path);
  if (existing !== undefined) return existing;
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Ignore if existing parent directory is not owned by us.
  }
  const key = randomBytes(32);
  const content = Buffer.from(key.toString("hex") + "\n", "ascii");
  const temp = path + ".tmp." + process.pid + "." + randomBytes(8).toString("hex");
  const fd = openSync(temp, "wx", 0o600);
  try {
    chmodSync(temp, 0o600);
    writeSync(fd, content);
  } finally {
    closeSync(fd);
  }
  let linked = false;
  try {
    linkSync(temp, path);
    linked = true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
      try { unlinkSync(temp); } catch {}
      throw error;
    }
  }
  try { unlinkSync(temp); } catch {}
  if (linked) return key;
  const winner = readKeyFileNoFollow(path);
  if (winner !== undefined) return winner;
  throw new Error("cannot read session key file: " + path);
}

/** Minimal parser for the trusted user config's [redact] section so the JS fallback honors pseudonym mode. */
export function readUserRedactConfig(env: NodeJS.ProcessEnv): PseudonymConfig {
  const configPath = env.BLOODSPILL_CONFIG || join(env.XDG_CONFIG_HOME || join(env.HOME ?? "", ".config"), "bloodspill", "config.toml");
  let text = "";
  try {
    text = readFileSync(configPath, "utf8");
  } catch {
    return { mode: "plain" };
  }
  const config: PseudonymConfig = { mode: "plain" };
  let inRedact = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("[")) {
      inRedact = line.startsWith("[redact]");
      continue;
    }
    if (!inRedact) continue;
    const match = /^([A-Za-z0-9_-]+)\s*=\s*(["'])(.*?)\2(?:\s*(?:#.*)?)?$/.exec(line);
    if (!match) continue;
    if (match[1] === "mode" && (match[3] === "plain" || match[3] === "pseudonym")) config.mode = match[3];
    if (match[1] === "key_file") config.keyFile = match[3];
  }
  return config;
}

export function resolveFallbackSessionKey(
  env: NodeJS.ProcessEnv,
  options: { session?: string; sessionKeyFile?: string; pseudonym?: boolean } = {},
): Buffer | undefined {
  const cfg = readUserRedactConfig(env);
  let mode: "plain" | "pseudonym" = cfg.mode;
  if (env.BLOODSPILL_PSEUDONYM === "1") mode = "pseudonym";
  else if (env.BLOODSPILL_PSEUDONYM === "0") mode = "plain";
  if (options.pseudonym === true) mode = "pseudonym";
  else if (options.pseudonym === false) mode = "plain";
  if (mode !== "pseudonym") return undefined;
  const rawKeyFile = options.sessionKeyFile || env.BLOODSPILL_SESSION_KEY_FILE || cfg.keyFile;
  if (rawKeyFile) {
    const keyFile = rawKeyFile.startsWith("~/") && env.HOME ? join(env.HOME, rawKeyFile.slice(2)) : rawKeyFile;
    return loadOrCreateSessionKeyFile(keyFile);
  }
  if (env.BLOODSPILL_SESSION_KEY) {
    const parsed = deriveKeyBytes(Buffer.from(env.BLOODSPILL_SESSION_KEY, "utf8"));
    if (!parsed) throw new Error("BLOODSPILL_SESSION_KEY cannot be empty");
    return parsed;
  }
  const session = options.session || env.BLOODSPILL_SESSION;
  if (session) return loadOrCreateSessionKeyFile(defaultSessionKeyPath(env, session));
  return randomBytes(32);
}
