import { isChosenValue, isCodeReference, isPath, isPlaceholder, isRandom, isReadable } from "./judge-value.ts";
import { createPseudonymTagger } from "./pseudonym.ts";
import { isInReplayToken } from "./replay.ts";
import { TOKEN_RULES } from "./token-rules.ts";

export type KnownSecret = { label: string; value: string; canonical?: string };
export type Redact = (text: string) => string;
export type Mark = (label: string, value: string) => string;

export const plainMark: Mark = (label: string): string => "[REDACTED:" + label + "]";

function buildKnownSecretRule(secrets: readonly KnownSecret[], mark: Mark): Redact {
  const entries = new Map<string, { label: string; canonical: string }>();
  for (const { label, value, canonical } of secrets) {
    if (!entries.has(value)) entries.set(value, { label, canonical: canonical ?? value });
  }
  const needles = [...entries.keys()].sort((a, b) => b.length - a.length);
  if (needles.length === 0) return (text) => text;
  const pattern = new RegExp(
    needles.map((needle) => needle.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&")).join("|"),
    "g",
  );
  return (text) =>
    text.replace(pattern, (needle) => {
      const entry = entries.get(needle)!;
      return mark(entry.label, entry.canonical);
    });
}

const WRAPPED_BASE64 = /(?<![A-Za-z0-9+/])(?:[A-Za-z0-9+/]{60,76}\r?\n)+[A-Za-z0-9+/]*={0,2}/g;

function buildWrappedBase64Rule(secrets: readonly KnownSecret[], mark: Mark): Redact {
  return (text) =>
    text.replace(WRAPPED_BASE64, (run) => {
      const decoded = Buffer.from(run, "base64").toString("latin1");
      const secret = secrets.find(({ value }) => decoded.includes(value));
      const body = run.endsWith("\n") ? run.slice(0, -1) : run;
      if (secret) return mark(secret.label, secret.canonical ?? secret.value) + (run.endsWith("\n") ? "\n" : "");
      return decoded.includes("PRIVATE KEY-----") ? mark("PRIVATE_KEY", body) + (run.endsWith("\n") ? "\n" : "") : run;
    });
}

const BASE64_PEM = /LS0tLS1CRUdJTi[A-Za-z0-9+/=]{40,}/g;
const INLINE_PEM =
  /(-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----)((?:[A-Za-z0-9+/=:,. \t]|\\+[nrt]|-(?!-)){32,})/g;

function buildPrivateKeysRule(mark: Mark): Redact {
  return (text) => {
    let result = text;
    if (result.includes("PRIVATE KEY")) {
      result = result.replace(INLINE_PEM, (_match, begin: string, body: string) => begin + mark("PRIVATE_KEY", body));
    }
    if (result.includes("LS0tLS1CRUdJTi")) {
      result = result.replace(BASE64_PEM, (run) =>
        Buffer.from(run, "base64").toString("latin1").includes("PRIVATE KEY")
          ? mark("PRIVATE_KEY", run)
          : run,
      );
    }
    return result;
  };
}

const DATABASE_SCHEME =
  /(?:postgres(?:ql)?|pg|mysql2?|mariadb|mongodb(?:\+srv)?|rediss?|valkeys?|amqps?|mssql|sqlserver|clickhouses?|cockroachdb|libsql|neo4j(?:\+s)?|bolt|nats|sqlalchemy|\+\w+)$/i;
const URL_CREDENTIALS =
  /:\/\/([^\s:/@"'`<>\\]*):([^\s/"'`<>\\]+)@(\[[0-9a-fA-F:]+\]|[^\s/"'`<>\\?#,:]*)/g;
const URL_TOKEN = /:\/\/([^\s:/@"'`<>\\]{20,})(:?)@/g;
const LOCAL_HOST = /^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1?\]|host\.docker\.internal)$/i;
const EXAMPLE_HOST = /(?:^|\.)(?:example(?:\.(?:com|org|net))?|test|invalid|localhost)$/i;
const DUMMY_PASSWORD =
  /^(?:postgres|mysql|redis|root|admin|user|guest|test|dev|local|minioadmin|p|pw|pwd|pass|passwd|password|secret)$/i;

/**
 * A throwaway password on a local or single-label host stays readable, because
 * local test output prints it all the time. A real password on localhost is
 * redacted: a tunnel to a production database also listens there.
 */
function isLocalDefault(user: string, password: string, host: string): boolean {
  const isThrowaway = password === user || DUMMY_PASSWORD.test(password);
  return isThrowaway && (LOCAL_HOST.test(host) || EXAMPLE_HOST.test(host) || /^[a-z_]*$/i.test(host));
}

function buildUrlsRule(mark: Mark): Redact {
  return (text) => {
    if (!text.includes("://") || !text.includes("@")) return text;
    return text
      .replace(URL_CREDENTIALS, (match, user: string, password: string, host: string, at: number) => {
        const scheme = /[a-z][a-z0-9+.-]*$/i.exec(text.slice(Math.max(0, at - 24), at))?.[0] ?? "";
        const isDatabase = DATABASE_SCHEME.test(scheme);
        if (!isDatabase && /[?#]/.test(password)) return match;
        if (isPlaceholder(password) && !/^(?:my|test|dev)/i.test(password)) return match;
        if (isLocalDefault(user, password, host)) return match;
        const name = isRandom(user) && user.length >= 32 ? mark("URL_USER", user) : user;
        return "://" + name + ":" + mark(isDatabase ? "DB_URL" : "URL_PASSWORD", password) + "@" + host;
      })
      .replace(URL_TOKEN, (match, user: string, colon: string) =>
        isRandom(user) ? "://" + mark("URL_TOKEN", user) + colon + "@" : match,
      );
  };
}

function buildTokensRule(mark: Mark): Redact {
  return (text) => {
    let result = text;
    for (const { label, hints, pattern, accepts } of TOKEN_RULES) {
      if (!hints.some((hint) => result.includes(hint))) continue;
      result = result.replace(pattern, (value) => (!accepts || accepts(value) ? mark(label, value) : value));
    }
    return result;
  };
}

const AWS_SECRET_AFTER_ID =
  /(\[REDACTED:AWS_ACCESS_KEY_ID(?:#[0-9a-f]{8})?\][^\n]{0,60}?[\s"',:=])([A-Za-z0-9/+]{40})(?![A-Za-z0-9/+=])/g;
const AUTH_SCHEME = /\b(Bearer|Basic)(\s+)([A-Za-z0-9._~+/-]{8,}={0,2})/gi;
const COOKIE_HEADER = /(\b(?:set-)?cookie["']?\s{0,4}:[ \t]*["']?)([^\n"']+)/gi;
const COOKIE_PAIR = /([\w.-]+)=([^;\s"',]{8,})/g;
const COOKIE_ATTRIBUTE = /^(?:path|domain|expires|max-age|samesite|priority)$/i;
const PRESIGNED = /([?&](?:X-Amz-Signature|X-Amz-Security-Token|X-Goog-Signature|sig|signature)=)([\w%+/=-]{16,})/gi;
const WEBHOOK =
  /(WEBHOOK[A-Z0-9_]{0,48}["']?\s{0,4}[:=]\s{0,4}["']?https?:\/\/[^\s/"']+\/)([^\s"']{12,})/g;
const NETRC = /(\blogin\s+\S+\s+password\s+)(\S+)/g;
const CURL_USER = /(\bcurl\b[^\n]{0,2000}?\s(?:-u|--user)[ =]?["']?[^\s:"']*:)([^\s"']+)/g;
const PASSWORD_CLIENT =
  /(?<![\w.-])((?:mysql(?:dump|admin|import|check|show|slap|pump|binlog|sh)?|mariadb(?:-(?:dump|admin|import|check|show|binlog))?|sshpass)(?![\w-])[^\n|;]{0,2000}?[ \t"'`]-p)(?!\d{1,5}(?!\S)|\d+[:.]\d)(["']?)((?<=")[^"\n]{4,}|(?<=')[^'\n]{4,}|(?<!["'])[^\s"'`|;&<>)\\]{4,})/g;

function isBasicCredential(value: string): boolean {
  const decoded = Buffer.from(value, "base64").toString("latin1");
  return /^[\x20-\x7e]*:[\x20-\x7e]*$/.test(decoded);
}

function buildHeadersRule(mark: Mark): Redact {
  return (text) =>
    text
      .replace(AWS_SECRET_AFTER_ID, (match, before: string, value: string) =>
        isRandom(value) ? before + mark("AWS_SECRET_KEY", value) : match,
      )
      .replace(AUTH_SCHEME, (match, scheme: string, space: string, value: string) => {
        const isBasic = scheme.toLowerCase() === "basic";
        const isSecret = isRandom(value) || (isBasic && isBasicCredential(value));
        return isSecret ? scheme + space + mark(isBasic ? "BASIC_AUTH" : "BEARER_TOKEN", value) : match;
      })
      .replace(
        COOKIE_HEADER,
        (_match, before: string, pairs: string) =>
          before +
          pairs.replace(COOKIE_PAIR, (pair, name: string, value: string) =>
            COOKIE_ATTRIBUTE.test(name) || !isRandom(value) ? pair : name + "=" + mark("COOKIE", value),
          ),
      )
      .replace(PRESIGNED, (match, before: string, value: string) =>
        isRandom(value) ? before + mark("URL_SIGNATURE", value) : match,
      )
      .replace(WEBHOOK, (match, before: string, path: string) =>
        path.split(/[/?&=]/).some(isRandom) ? before + mark("WEBHOOK_URL", path) : match,
      )
      .replace(NETRC, (match, before: string, value: string) =>
        isPlaceholder(value) ? match : before + mark("PASSWORD", value),
      )
      .replace(CURL_USER, (match, before: string, value: string) =>
        isPlaceholder(value) ? match : before + mark("PASSWORD", value),
      )
      .replace(PASSWORD_CLIENT, (match, before: string, quote: string, value: string) =>
        isPlaceholder(value) ? match : before + quote + mark("PASSWORD", value),
      );
}

const TOLD_PASSPHRASE =
  /(?<![A-Za-z])((?:password|passphrase|passcode|passwd|pwd)[ \t]+(?:is|was):?[ \t]+["'`]?)([A-Za-z]{3,12}(?:-[A-Za-z]{3,12}){2,})(?![\w/(=-]|[.:]\w)/gi;
const PLAIN_WORD = /(?:^|-)(?:and|for|from|into|never|not|only|required|the|via|with)(?:-|$)/i;
const PAIRED_PASSWORD =
  /((?:(?<![A-Za-z])(?:logins?|credentials?|creds)|\/[ \t]*(?:password|passphrase|passcode|passwd|pwd))["'`*]*[:=][ \t"'`*]*[^\s"'`/]{1,64}(?:[ \t]+\/[ \t]+|\/(?![ \t])))([^\s"'`,;)<&]+)/gi;

/** Passwords that a sentence or a note gives, without a sign that assigns them. */
function buildSentencesRule(mark: Mark): Redact {
  return (text) =>
    text
      .replace(TOLD_PASSPHRASE, (match, before: string, value: string) =>
        PLAIN_WORD.test(value) || isPlaceholder(value) ? match : before + mark("PASSWORD", value),
      )
      .replace(PAIRED_PASSWORD, (match, before: string, rest: string) => {
        const value = rest.replace(/[.*]+$/, "");
        return isChosenValue(value) ? before + mark("PASSWORD", value) + rest.slice(value.length) : match;
      });
}

const SECRET_NAME =
  /(?:(?:api|access|secret|private|signing|encryption|decryption|master|auth|deploy|service|role|age|license|admin|account|shared|session|management)[_-]?keys?|tokens?|secrets?|password|passwd|passphrase|passcode|pwd|credentials?|authorization|(?<=[A-Z0-9]_)KEYS?(?![a-z]))/gi;
const NAME_END =
  /([A-Za-z0-9_-]{0,48})(?:\\?["'`])?\]?(?:\x1b\[[0-9;]*m)*(?:[ \t]*:[ \t]*(?:string|String)(?=[ \t]*=))?([ \t]*(?:=>|:=|===?|!==?|:(?!:)|=|>(?=[^\s<>]{6,}<\/))[ \t]*|[ \t]+)(?:\x1b\[[0-9;]*m)*/y;
const PUBLIC_NAME =
  /(?:max|min|num|total|input|output|prompt|completion|cached?|reasoning|next|previous|prev|page|continuation|cursor|sync|design|theme|color|cancel|cancellation|syntax|eof|stop|pad|bos|eos)[_-]?tokens?$|(?:public|publishable|primary|foreign|sort|partition|idempotency|cache|object|s3|row|group|query|storage|project|issue|registry|ssh_host|routing|dedupe|lookup|translation)[_-]?keys?$/i;
const PUBLIC_SUFFIX =
  /_(?:ID|IDS|UUID|ADDRESS|ENCODING|OVERRIDE|FILE|PATH|DIR|NAME|ALIAS|URL|URI|HOST|COUNT|TTL|PREFIX|SUFFIX|LENGTH|SIZE|LIMIT|TYPE|HEADER|ISSUER|AUDIENCE|VERSION|EXPIRY|EXPIRES|EXPIRATION|AT|SECONDS|MS|SOURCE|FORMAT|ALGORITHM|REGION|SCOPE|SCOPES|ENABLED|REQUIRED|PATTERN|REGEX|ENV|VAR)$/;
const VALUE_SUFFIX = /^(?:[_-]?(?:base64|b64|p8|pem|plain|plaintext|value|prod|production|dev|staging|\d+))?$/i;

const MAX_QUOTED = 32_768;

type Value = { start: number; end: number; text: string; isQuoted: boolean };

function readValue(text: string, start: number, isEnvironmentLine: boolean): Value | null {
  const open = /^\\?["'`]/.exec(text.slice(start, start + 2))?.[0];
  if (open !== undefined) {
    const from = start + open.length;
    const limit = Math.min(text.length, from + MAX_QUOTED);
    let end = from;
    while (end < limit && text[end] !== "\n" && !text.startsWith(open, end)) {
      end += text[end] === "\\" && open.length === 1 ? 2 : 1;
    }
    if (text.startsWith(open, end)) return { start: from, end, text: text.slice(from, end), isQuoted: true };
  }
  const bare = isEnvironmentLine ? /[^\s]{1,2048}/y : /[^\s"'`,;&|<>(){}[\]\\]{1,2048}/y;
  bare.lastIndex = start;
  const match = bare.exec(text);
  return match && { start, end: bare.lastIndex, text: match[0], isQuoted: false };
}

function isSecretValue(value: Value, isPassword: boolean, isEnvironment: boolean): boolean {
  const { text, isQuoted } = value;
  if (text.length < (isPassword ? 6 : 8)) return false;
  if (isPlaceholder(text) || isPath(text) || /^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return false;
  if (!isQuoted && !isEnvironment && isCodeReference(text)) return false;
  if (/^\d+$/.test(text)) return isPassword;
  if (/\s/.test(text) && isReadable(text.replace(/['’!?;()"]/g, ""))) return false;
  if (isRandom(text)) return isQuoted || isEnvironment || /\d/.test(text) || text.length >= 24;
  if (isEnvironment) return isPassword || text.length >= 12;
  if (!isPassword || isReadable(text)) return false;
  return /[A-Za-z]/.test(text) && (isQuoted ? /[^A-Za-z_$.\s-]/ : /\d/).test(text) && !/^\W/.test(text);
}

/** True when the value updates the name itself, as in "SET tokens=tokens+?3". */
const isUpdateExpression = (name: string, value: string): boolean =>
  value.startsWith(name) && /^[-+*/%](?:[?$:]\w*|\d+)$/.test(value.slice(name.length));

function buildAssignmentsRule(mark: Mark): Redact {
  return (text) => {
    let result = "";
    let copied = 0;
    SECRET_NAME.lastIndex = 0;
    for (let match = SECRET_NAME.exec(text); match; match = SECRET_NAME.exec(text)) {
      const afterKeyword = SECRET_NAME.lastIndex;
      NAME_END.lastIndex = afterKeyword;
      const end = NAME_END.exec(text);
      if (!end) continue;
      const suffix = end[1]!;
      const separator = end[2]!;
      const before = /[A-Za-z0-9_-]*$/.exec(text.slice(Math.max(0, match.index - 80), match.index))![0];
      const name = before + match[0] + suffix;
      const isGenericKey = /^keys?$/i.test(match[0]);
      if (isGenericKey && match[0] !== match[0].toUpperCase()) continue;
      const isUpperName = /^[A-Z][A-Z0-9_]*$/.test(name);
      const isKnownSuffix = VALUE_SUFFIX.test(suffix) || (isUpperName && /^_/.test(suffix));
      if (!isKnownSuffix || PUBLIC_NAME.test(name) || (isUpperName && PUBLIC_SUFFIX.test(name))) continue;
      if (/^[ \t]+$/.test(separator) && !/^--[a-z][a-z-]*[^s]$/i.test(name)) continue;
      if (isGenericKey && /^[ \t]*[=>]*[ \t]+/.test(separator)) continue;
      const isEnvironment = isUpperName && separator === "=";
      const nameStart = match.index - before.length;
      const lead = "\n".repeat(nameStart < 40 ? 1 : 0) + text.slice(Math.max(0, nameStart - 40), nameStart);
      const isEnvironmentLine = isEnvironment && /[\r\n][+\- \t]*(?:export |declare -x )?$/.test(lead);
      const value = readValue(text, NAME_END.lastIndex, isEnvironmentLine);
      if (!value || (!value.isQuoted && isUpdateExpression(name, value.text))) continue;
      const isPassword = /pass|pwd/i.test(match[0]);
      if (!isSecretValue(value, isPassword, isEnvironment) || isInReplayToken(text, value.start, value.end)) continue;
      const label = name.replace(/^-+/, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/-/g, "_").toUpperCase();
      let stop = value.end;
      if (!value.isQuoted) {
        const rest = isEnvironmentLine ? /\S*/y : /[A-Za-z0-9+/=._~-]*/y;
        rest.lastIndex = value.end;
        rest.exec(text);
        stop = rest.lastIndex;
      }
      result += text.slice(copied, value.start) + mark(label.slice(0, 48), text.slice(value.start, stop));
      copied = stop;
      SECRET_NAME.lastIndex = copied;
    }
    return copied === 0 ? text : result + text.slice(copied);
  };
}

export type RedactorOptions = { pseudonymKey?: Buffer };

/** Builds the redactor. Text is latin1 so that every output byte survives the round trip. */
export function createRedactor(secrets: readonly KnownSecret[], options?: RedactorOptions): Redact {
  const mark: Mark = options?.pseudonymKey ? createPseudonymTagger(options.pseudonymKey) : plainMark;
  const rules: readonly Redact[] = [
    buildWrappedBase64Rule(secrets, mark),
    buildKnownSecretRule(secrets, mark),
    buildPrivateKeysRule(mark),
    buildUrlsRule(mark),
    buildTokensRule(mark),
    buildHeadersRule(mark),
    buildSentencesRule(mark),
    buildAssignmentsRule(mark),
  ];
  return (text) => rules.reduce((current, rule) => rule(current), text);
}
