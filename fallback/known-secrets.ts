import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isPath, isPlaceholder, isReadable } from "./judge-value.ts";
import type { KnownSecret } from "./redact.ts";

const SECRET_VARIABLE =
  /(?:KEY|KEYS|TOKEN|TOKENS|SECRET|SECRETS|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIALS|DATABASE_URL|DSN)(?:_[A-Z0-9_]+)?$/;
const PUBLIC_VARIABLE = /^(?:PWD|OLDPWD)$|_(?:ID|FILE|PATH|DIR|NAME|ALIAS|HOST|REGION|ARN)$|PUBLIC|PUBLISHABLE/;

function readIfPresent(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

function isDistinctive(value: string): boolean {
  if (value.length < 8 || isPlaceholder(value) || isPath(value)) return false;
  if (/^[\d.,:-]+$/.test(value) && value.length < 12) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\/[^@]*$/i.test(value)) return false;
  return value.length >= 24 || !isReadable(value);
}

/** Every form in which a command can print the value: raw, JSON, URL-encoded, and base64 at each offset. */
function listEncodings(value: string): string[] {
  const forms = new Set([value, JSON.stringify(value).slice(1, -1)]);
  try {
    forms.add(encodeURIComponent(value));
  } catch {
    forms.delete("");
  }
  const bytes = Buffer.from(value);
  for (const skip of [0, 1, 2]) {
    const length = Math.floor((bytes.length - skip) / 3) * 3;
    if (length < 9) continue;
    const slice = bytes.subarray(skip, skip + length);
    forms.add(slice.toString("base64"));
    forms.add(slice.toString("base64url"));
  }
  return [...forms];
}

function listTokensInFiles(directory: string, environment: NodeJS.ProcessEnv): KnownSecret[] {
  const secrets: KnownSecret[] = [];
  for (const [name, path] of Object.entries(environment)) {
    if (path && /_TOKEN_FILE$/.test(name)) {
      secrets.push({ label: name.replace(/_FILE$/, ""), value: readIfPresent(path).trim() });
    }
  }
  const git = readIfPresent(join(directory, "git-credentials"));
  for (const [, value] of git.matchAll(/:\/\/[^:\s]*:([^@\s]+)@/g)) {
    secrets.push({ label: "GIT_CREDENTIAL", value: value! });
  }
  const headers = readIfPresent(join(directory, "git-dynamic.conf"));
  for (const [, value] of headers.matchAll(/Authorization: \w+ (\S+)/gi)) {
    secrets.push({ label: "GIT_CREDENTIAL", value: value! });
  }
  const gh = readIfPresent(join(directory, "gh", "hosts.yml"));
  for (const [, value] of gh.matchAll(/oauth_token: (\S+)/g)) {
    secrets.push({ label: "GITHUB_TOKEN", value: value! });
  }
  return secrets;
}

/**
 * Collects the values this machine holds. Capy's env file only supplies the
 * variable names; the values come from the environment the shell already loaded.
 */
export function loadKnownSecrets(
  environment: NodeJS.ProcessEnv,
  capyDirectory = "/etc/capy",
): KnownSecret[] {
  const projectNames = new Set(
    [...readIfPresent(join(capyDirectory, "project-env")).matchAll(/^export ([A-Za-z_]\w*)=/gm)].map(
      (match) => match[1]!,
    ),
  );
  const secrets = listTokensInFiles(capyDirectory, environment);
  for (const [name, value] of Object.entries(environment)) {
    if (!value || PUBLIC_VARIABLE.test(name)) continue;
    if (!projectNames.has(name) && !SECRET_VARIABLE.test(name)) continue;
    secrets.push({ label: name, value });
    if (!value.includes("\n")) continue;
    for (const line of value.split("\n")) {
      if (line.length >= 16 && !line.startsWith("-----")) secrets.push({ label: name, value: line });
    }
  }
  const extra = environment.BLOODSPILL_SESSION_KEY;
  if (extra && !secrets.some((s) => s.label === "BLOODSPILL_SESSION_KEY" && s.value === extra)) {
    secrets.push({ label: "BLOODSPILL_SESSION_KEY", value: extra });
  }
  return secrets
    .filter(({ label, value }) => label === "BLOODSPILL_SESSION_KEY" ? value.length > 0 : isDistinctive(value))
    .flatMap(({ label, value }) => {
      const canonical = Buffer.from(value).toString("latin1");
      return listEncodings(value).map((form) => ({ label, value: Buffer.from(form).toString("latin1"), canonical }));
    });
}
