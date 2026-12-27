import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hasUnhideFlag } from "./unhide-flag.mjs";

export { hasUnhideFlag };

export const NOTICE =
  "Secrets in tool output are replaced with [REDACTED:TYPE] (or [REDACTED:TYPE#hash] when pseudonym mode is enabled, where matching hashes denote the same underlying value within this session). Never write such a placeholder into a file in place of the real value. Only when a task needs the raw value, start that shell command with BLOODSPILL_UNHIDE=1.";

const GUARD = fileURLToPath(new URL("./guard.sh", import.meta.url));
const TIMEOUT_MS = 20_000;
const SEPARATOR = "\u001e";
const JOINER = "\n" + SEPARATOR + "\n";

/** @param {string} text */
export const quote = (text) => "'" + text.replaceAll("'", "'\\''") + "'";

export const isUnhiddenByEnvironment = () =>
  process.env.BLOODSPILL_UNHIDE === "1" || process.env.CAPY_UNHIDE_SECRETS === "1";

/**
 * Adds a first line that restarts the command under "bloodspill exec". The
 * command itself stays as written, so a client's own permission rules still
 * match it.
 *
 * @param {string} command
 * @param {string} [session]
 */
export function guardCommand(command, session) {
  if (hasUnhideFlag(command)) return command;
  const arg = session ? " " + quote(session) : "";
  return ". " + quote(GUARD) + arg + "\n" + command;
}

/**
 * @param {string} text
 * @param {string | undefined} cwd
 * @param {string | undefined} session
 * @returns {Promise<string>}
 */
function redactText(text, cwd, session) {
  const binary = process.env.BLOODSPILL_BIN || "bloodspill";
  const args = session ? ["--redact", "--session", session] : ["--redact"];
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd, stdio: ["pipe", "pipe", "ignore"], timeout: TIMEOUT_MS });
    /** @type {Buffer[]} */
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stdin.on("error", () => {});
    child.on("error", (error) =>
      reject(
        /** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT"
          ? new Error("bloodspill is not on PATH or at BLOODSPILL_BIN")
          : error,
      ),
    );
    child.on("close", (code, signal) => {
      if (code === 0) resolve(Buffer.concat(chunks).toString("utf8"));
      else reject(new Error("bloodspill --redact ended with " + (signal ?? "exit code " + code)));
    });
    child.stdin.end(text);
  });
}

/**
 * One process handles all texts. If a redaction covers a separator, the texts
 * no longer line up, so each one gets its own process.
 *
 * @param {string[]} texts
 * @param {string | undefined} cwd
 * @param {string | undefined} session
 */
async function redactTexts(texts, cwd, session) {
  if (!texts.some((text) => text.includes(SEPARATOR))) {
    const redacted = (await redactText(texts.join(JOINER), cwd, session)).split(JOINER);
    if (redacted.length === texts.length) return redacted;
  }
  const redacted = [];
  for (const text of texts) redacted.push(await redactText(text, cwd, session));
  return redacted;
}

/**
 * Fields that name a shape, such as {"type": "text"}, and image, audio, and
 * video data. A client can reject a result in which these changed, and then use
 * the original.
 *
 * @param {Record<string, unknown>} object
 * @param {string} key
 */
function isFixedField(object, key) {
  if (/^(?:type|mode|kind|status)$/.test(key)) return true;
  if (key === "base64" || key === "blob") return true;
  if (key !== "data") return false;
  const kind = String(object.mimeType ?? object.media_type ?? object.mime ?? object.type ?? "");
  return /^(?:image|audio|video)\b/.test(kind);
}

/**
 * Copies a JSON value with every string replaced, except in fixed fields.
 *
 * @param {unknown} value
 * @param {(text: string, key: string) => string} change
 * @param {string} [key]
 * @returns {unknown}
 */
function mapStrings(value, change, key = "") {
  if (typeof value === "string") return /^data:[^,]*;base64,/.test(value) ? value : change(value, key);
  if (Array.isArray(value)) return value.map((item) => mapStrings(item, change, key));
  if (value === null || typeof value !== "object") return value;
  const object = /** @type {Record<string, unknown>} */ (value);
  return Object.fromEntries(
    Object.entries(object).map(([name, item]) => [name, isFixedField(object, name) ? item : mapStrings(item, change, name)]),
  );
}

/**
 * Redacts every string in a tool result and keeps its shape. When redaction
 * fails, the strings are withheld, unless BLOODSPILL_FAIL_OPEN=1.
 *
 * @template T
 * @param {T} value
 * @param {string} [cwd] where bloodspill looks for .bloodspill.toml
 * @param {string} [session] stable session id for pseudonym mode correlation
 * @returns {Promise<T>}
 */
export async function redactValue(value, cwd, session) {
  if (isUnhiddenByEnvironment()) return value;
  /** @type {{ text: string, prefix: string }[]} */
  const fields = [];
  mapStrings(value, (text, key) => {
    // {"password": "x"} is only recognizable as a secret together with its name.
    fields.push({ text, prefix: key !== "" && /^\S+$/.test(text) ? key + "=" : "" });
    return text;
  });
  if (fields.every(({ text }) => text.trim() === "")) return value;
  let replacements;
  try {
    const redacted = await redactTexts(fields.map(({ text, prefix }) => prefix + text), cwd, session);
    replacements = redacted.map((text, index) => {
      const { prefix } = fields[index];
      return text.startsWith(prefix) ? text.slice(prefix.length) : text;
    });
  } catch (error) {
    if (process.env.BLOODSPILL_FAIL_OPEN === "1") return value;
    const reason = error instanceof Error ? error.message : String(error);
    replacements = fields.map(({ text }) => (text === "" ? "" : "[bloodspill withheld this output: " + reason + "]"));
  }
  let index = 0;
  return /** @type {T} */ (mapStrings(value, () => replacements[index++]));
}
