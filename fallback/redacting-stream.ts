import { isReadable } from "./judge-value.ts";
import { createPseudonymTagger } from "./pseudonym.ts";
import type { Mark, Redact } from "./redact.ts";

const MAX_PARTIAL = 256 * 1024;
const MAX_HELD = 4 * 1024 * 1024;
const TAIL = 16 * 1024;
const KEY_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[ \t]*(?:\\n)?["'`,+;\\\s]*$/;
const KEY_END = /-----END [A-Z0-9 ]*PRIVATE KEY/;
const KEY_BODY = /(?:^|[^A-Za-z0-9+/])([A-Za-z0-9+/]{40,}={0,2})(?:\\n)?["'`,+;\\\s]*$/;
const KEY_LAST_BODY = /^(?:\S*[-:]\d+[-:])?[\s+"'`|\d:-]*[A-Za-z0-9+/]{1,64}={0,2}(?:\\n)?["'`,+;\\\s]*$/;
const KEY_HEADER = /(?:^|[^A-Za-z])(?:Proc-Type|DEK-Info|Version|Comment): |^[\s+|\d:-]*$/;
const MAY_HOLD_SECRET = /:\/\/|key|token|secret|passw?|pwd|bearer|basic|cookie|auth|credential|eyJ|sig/i;

/**
 * Redacts one byte stream. Complete lines go out at once; an unfinished line
 * waits, because the rest of a secret can still arrive in the next chunk.
 */
export class RedactingStream {
  private partial = "";
  private keyState: "none" | "header" | "body" = "none";
  private keyBody = "";
  private readonly markKey: Mark | undefined;

  constructor(private readonly redact: Redact, pseudonymKey?: Buffer) {
    this.markKey = pseudonymKey ? createPseudonymTagger(pseudonymKey) : undefined;
  }

  push(chunk: Buffer): Buffer {
    const text = this.partial + chunk.toString("latin1");
    const end = Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1;
    this.partial = text.slice(end);
    let output = this.redactLines(text.slice(0, end));
    if (this.partial.length > MAX_PARTIAL) output += this.takeLongPartial();
    return Buffer.from(output, "latin1");
  }

  /** Releases a prompt or progress text once its line has been idle, if nothing in it looks sensitive. */
  releaseIdle(): Buffer {
    if (this.keyState !== "none" || MAY_HOLD_SECRET.test(this.partial)) return Buffer.alloc(0);
    const held = /\S*$/.exec(this.partial)![0];
    const ready = this.partial.slice(0, this.partial.length - held.length);
    if (this.redact(ready) !== ready) return Buffer.alloc(0);
    this.partial = held;
    return Buffer.from(ready, "latin1");
  }

  private flushKeyBody(): string {
    if (this.keyBody === "" || !this.markKey) return "";
    const out = this.markKey("PRIVATE_KEY", this.keyBody) + "\n";
    this.keyBody = "";
    return out;
  }

  end(): Buffer {
    const output = this.redactLines(this.partial) + this.flushKeyBody();
    this.partial = "";
    return Buffer.from(output, "latin1");
  }

  private takeLongPartial(): string {
    const text = this.partial;
    const whole = this.redact(text);
    let cut = text.length - TAIL;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const head = this.redact(text.slice(0, cut));
      if (head + this.redact(text.slice(cut)) === whole) {
        this.partial = text.slice(cut);
        return head;
      }
      cut -= TAIL;
    }
    if (text.length < MAX_HELD) return "";
    this.partial = "";
    return whole;
  }

  private redactLines(text: string): string {
    if (text === "") return "";
    if (this.keyState === "none" && !text.includes("PRIVATE KEY")) return this.redact(text);
    let output = "";
    let plain = "";
    for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
      const isHidden = this.keyState !== "none" && this.isKeyLine(line);
      if (!isHidden) {
        if (this.keyState === "body") output += this.flushKeyBody();
        plain += line;
        this.keyState = KEY_BEGIN.test(line) ? "header" : "none";
        continue;
      }
      if (this.keyState === "header" && KEY_HEADER.test(line)) {
        plain += line;
        continue;
      }
      if (this.keyState === "header") {
        output += this.redact(plain);
        plain = "";
        if (!this.markKey) output += "[REDACTED:PRIVATE_KEY]\n";
      }
      if (this.markKey && this.keyBody.length < 65536) this.keyBody += line;
      this.keyState = "body";
    }
    return output + this.redact(plain);
  }

  private isKeyLine(line: string): boolean {
    if (KEY_END.test(line)) return false;
    if (this.keyState === "header" && KEY_HEADER.test(line)) return true;
    const body = KEY_BODY.exec(line)?.[1];
    if (body !== undefined && !isReadable(body)) return true;
    return this.keyState === "body" && KEY_LAST_BODY.test(line);
  }
}
