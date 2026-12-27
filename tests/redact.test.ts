import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadKnownSecrets } from "./engine.ts";
import { createRedactor } from "./engine.ts";
import { createRedactor as createFallbackRedactor } from "../fallback/redact.ts";
import { fake, fakeJwt, fakePem, fakeUuid } from "./fake-secrets.ts";

const redact = createRedactor([]);
const both = (text: string): string[] => [redact(text), createFallbackRedactor([])(text)];

describe("provider tokens", () => {
  const cases: [label: string, create: () => string][] = [
    ["AGE_SECRET_KEY", () => "AGE-SECRET-KEY-" + "1" + fake(58, "bech32")],
    ["AGE_SECRET_KEY", () => "AGE-SECRET-KEY-PQ-" + "1" + fake(58, "bech32")],
    ["JWT", () => fakeJwt()],
    ["GITHUB_TOKEN", () => "ghp_" + fake(36)],
    ["GITHUB_TOKEN", () => "gho_" + fake(36)],
    ["GITHUB_TOKEN", () => "ghs_" + fake(36)],
    ["GITHUB_TOKEN", () => "github_pat_" + fake(22) + "_" + fake(59)],
    ["GITLAB_TOKEN", () => "glpat-" + fake(20)],
    ["ANTHROPIC_KEY", () => "sk-ant-api03-" + fake(93)],
    ["OPENROUTER_KEY", () => "sk-or-v1-" + fake(64, "hex")],
    ["OPENAI_KEY", () => "sk-proj-" + fake(120)],
    ["OPENAI_KEY", () => "sk-svcacct-" + fake(60)],
    ["OPENAI_KEY", () => "sk-admin-" + fake(60)],
    ["OPENAI_KEY", () => "sk-" + fake(48)],
    ["STRIPE_KEY", () => "sk_live_" + fake(24)],
    ["STRIPE_KEY", () => "rk_live_" + fake(24)],
    ["STRIPE_KEY", () => "sk_test_" + fake(24)],
    ["WEBHOOK_SECRET", () => "whsec_" + fake(32)],
    ["SLACK_TOKEN", () => "xoxb-" + "123456789012-" + "1234567890123-" + fake(24)],
    ["SLACK_TOKEN", () => "xoxp-" + "123456789012-" + fake(32)],
    ["SLACK_TOKEN", () => "xapp-1-A01-" + fake(40)],
    ["AWS_ACCESS_KEY_ID", () => "AKIA" + fake(16, "upper")],
    ["AWS_ACCESS_KEY_ID", () => "ASIA" + fake(16, "upper")],
    ["AWS_SESSION_TOKEN", () => "IQoJb3JpZ2lu" + fake(200, "base64")],
    ["GOOGLE_API_KEY", () => "AIza" + fake(35)],
    ["GOOGLE_OAUTH_TOKEN", () => "ya29." + fake(80)],
    ["GOOGLE_OAUTH_TOKEN", () => "GOCSPX-" + fake(28)],
    ["PLANETSCALE_TOKEN", () => "pscale_tkn_" + fake(43)],
    ["PLANETSCALE_TOKEN", () => "pscale_pw_" + fake(43)],
    ["PLANETSCALE_TOKEN", () => "pscale_oauth_" + fake(43)],
    ["RENDER_KEY", () => "rnd_" + fake(28)],
    ["LINEAR_KEY", () => "lin_api_" + fake(40)],
    ["LINEAR_KEY", () => "lin_oauth_" + fake(40)],
    ["CAPY_KEY", () => "capy_" + fake(43)],
    ["VERCEL_TOKEN", () => "vcp_" + fake(56)],
    ["VERCEL_TOKEN", () => "vck_" + fake(56)],
    ["SENTRY_TOKEN", () => "sntrys_" + fake(80)],
    ["SENTRY_TOKEN", () => "sntryu_" + fake(64, "hex")],
    ["NPM_TOKEN", () => "npm_" + fake(36)],
    ["PYPI_TOKEN", () => "pypi-" + "AgEIcHlwaS5vcmc" + fake(80)],
    ["HUGGINGFACE_TOKEN", () => "hf_" + fake(34)],
    ["RESEND_KEY", () => "re_" + fake(8) + "_" + fake(24)],
    ["TAILSCALE_KEY", () => "tskey-auth-" + fake(12) + "CNTRL-" + fake(32)],
    ["INFISICAL_TOKEN", () => "st." + fake(24, "hex") + "." + fake(32) + "." + fake(32)],
    ["DOPPLER_TOKEN", () => "dp.st.dev." + fake(40)],
    ["ONEPASSWORD_TOKEN", () => "ops_" + "eyJ" + fake(200)],
    ["HASHICORP_VAULT_TOKEN", () => "hvs." + fake(90)],
    ["POSTHOG_KEY", () => "phx_" + fake(44)],
    ["SENDGRID_KEY", () => "SG." + fake(22) + "." + fake(43)],
    ["TWILIO_KEY", () => "SK" + fake(32, "hex")],
    ["DISCORD_TOKEN", () => "M" + fake(23) + "." + fake(6) + "." + fake(38)],
    ["TELEGRAM_TOKEN", () => "1234567890:AA" + fake(33)],
    ["FAL_KEY", () => fakeUuid() + ":" + fake(32, "hex")],
    ["VALTOWN_TOKEN", () => "vtwn_" + fake(28)],
    ["NOTION_TOKEN", () => "ntn_" + fake(46)],
    ["NOTION_TOKEN", () => "secret_" + fake(43)],
    ["CLOSE_KEY", () => "api_" + fake(22) + "." + fake(22)],
    ["INTERCOM_TOKEN", () => "dG9rO" + fake(55, "base64") + "="],
    ["AIRTABLE_TOKEN", () => "pat" + fake(14) + "." + fake(64, "hex")],
    ["SUPABASE_KEY", () => "sbp_" + fake(40, "hex")],
    ["CLOUDFLARE_TOKEN", () => "cfut_" + fake(48)],
    ["GRAFANA_TOKEN", () => "glsa_" + fake(32) + "_" + fake(8, "hex")],
    ["ELEVENLABS_KEY", () => "sk_" + fake(48, "hex")],
    ["GROQ_KEY", () => "gsk_" + fake(52)],
    ["XAI_KEY", () => "xai-" + fake(80)],
    ["PERPLEXITY_KEY", () => "pplx-" + fake(48)],
    ["REPLICATE_TOKEN", () => "r8_" + fake(37)],
    ["DIGITALOCEAN_TOKEN", () => "dop_v1_" + fake(64, "hex")],
    ["SHOPIFY_TOKEN", () => "shpat_" + fake(32, "hex")],
    ["DATABRICKS_TOKEN", () => "dapi" + fake(32, "hex")],
    ["FIGMA_TOKEN", () => "figd_" + fake(40)],
    ["ATLASSIAN_TOKEN", () => "ATATT3" + fake(180)],
    ["AXIOM_TOKEN", () => "xaat-" + fakeUuid()],
  ];
  test.each(cases)("%s", (label, create) => {
    const token = create();
    const marked = "[REDACTED:" + label + "]";
    expect(redact("found " + token + " here\n")).toBe("found " + marked + " here\n");
    expect(redact('{"x":"' + token + '"}')).toBe('{"x":"' + marked + '"}');
    expect(redact("\x1b[31m" + token + "\x1b[0m")).toBe("\x1b[31m" + marked + "\x1b[0m");
    expect(redact("line\\n" + token + "\\nline")).not.toContain(token.slice(-12));
  });
  test("no random value slips past the randomness check", () => {
    const missed = cases.flatMap(([label, create]) =>
      Array.from({ length: 2_000 }, create)
        .filter((token) => redact(token) !== "[REDACTED:" + label + "]")
        .map((token) => label + " " + token),
    );
    expect(missed).toEqual([]);
  });
  test("webhook URLs keep the host", () => {
    const slack = "https://hooks.slack.com/services/T01ABCDEF/B01ABCDEF/" + fake(24);
    expect(redact(slack)).toBe("https://hooks.slack.com/services/[REDACTED:SLACK_WEBHOOK]");
    expect(redact("https://discord.com/api/webhooks/123456789/" + fake(68))).toBe(
      "https://discord.com/api/webhooks/[REDACTED:DISCORD_WEBHOOK]",
    );
    expect(redact("DEPLOY_WEBHOOK_URL=https://api.example.com/hooks/" + fake(32))).toBe(
      "DEPLOY_WEBHOOK_URL=https://api.example.com/[REDACTED:WEBHOOK_URL]",
    );
  });
});

describe("Blood test replay tokens", () => {
  const tokens = [
    "bt1_10_water_fall_505_0_1_3884",
    "bt1_8_property_6402547591711310993_8510840093973378773",
    "bt1_32_p.tests.random furnaces light up_0",
    "bt1_25_p.tests.seeded tape fails_0_0_30",
  ];
  test.each(tokens)("%s stays readable", (token) => {
    const texts = [
      "  replay token: " + token,
      "token=" + token,
      "TOKEN=" + token,
      "api_key: " + token,
      "password: " + token + ".",
      '{"replay_token":"' + token + '"}',
      "rerun: blood test --replay '" + token + "' --engine vm",
    ];
    for (const text of texts) expect(both(text)).toEqual([text, text]);
  });
  test("a secret dressed as one stays hidden", () => {
    const secret = fake(32);
    for (const value of ["bt1_" + secret, tokens[0] + secret, "bt1_32_" + secret + "_505_0"]) {
      expect(both("token: " + value)).toEqual(["token: [REDACTED:TOKEN]", "token: [REDACTED:TOKEN]"]);
    }
  });
});

describe("connection URLs", () => {
  const password = fake(24);
  test.each([
    "postgres", "postgresql", "mysql", "mysql2", "mariadb", "mongodb", "mongodb+srv", "redis",
    "rediss", "amqp", "amqps", "mssql", "sqlserver", "clickhouse", "postgresql+asyncpg",
  ])("%s keeps user, host, and database", (scheme) => {
    expect(redact(scheme + "://app:" + password + "@db.prod.example.com:5432/main?ssl=true")).toBe(
      scheme + "://app:[REDACTED:DB_URL]@db.prod.example.com:5432/main?ssl=true",
    );
  });
  test("http credentials, tokens, and Sentry DSNs", () => {
    expect(redact("https://bot:" + password + "@git.corp.io/x.git")).toBe("https://bot:[REDACTED:URL_PASSWORD]@git.corp.io/x.git");
    expect(redact("https://" + fake(32, "hex") + "@o123.ingest.sentry.io/456")).toBe("https://[REDACTED:URL_TOKEN]@o123.ingest.sentry.io/456");
  });
  test.each([
    ["empty user", "redis://:" + password + "@red-abc123:6379", "redis://:[REDACTED:DB_URL]@red-abc123:6379"],
    ["raw @ in password", "postgres://app:ab" + password + "@x@db.io/main", "postgres://app:[REDACTED:DB_URL]@db.io/main"],
    ["raw ? in password", "postgres://app:ab?" + password + "@db.io/main", "postgres://app:[REDACTED:DB_URL]@db.io/main"],
    ["short password", "postgres://app:hunter2@db.io/main", "postgres://app:[REDACTED:DB_URL]@db.io/main"],
    ["throwaway password on a real host", "postgres://postgres:postgres@db.prod.io/main", "postgres://postgres:[REDACTED:DB_URL]@db.prod.io/main"],
    ["real password on localhost", "postgres://app:" + password + "@localhost:5432/main", "postgres://app:[REDACTED:DB_URL]@localhost:5432/main"],
    ["variable value", "DATABASE_URL='postgres://app:" + password + "@db.io/main'", "DATABASE_URL='postgres://app:[REDACTED:DB_URL]@db.io/main'"],
    ["IPv6 host", "postgres://app:" + password + "@[2001:db8::1]:5432/main", "postgres://app:[REDACTED:DB_URL]@[2001:db8::1]:5432/main"],
  ])("%s", (_name, input, output) => {
    expect(redact(input)).toBe(output);
  });
});

describe("headers", () => {
  const secret = fake(40);
  test.each([
    ["Authorization: Bearer " + secret, "Authorization: Bearer [REDACTED:BEARER_TOKEN]"],
    ["> authorization: bearer " + secret, "> authorization: bearer [REDACTED:BEARER_TOKEN]"],
    ["Authorization: Basic " + btoa("bot:hunter2"), "Authorization: Basic [REDACTED:BASIC_AUTH]"],
    ["Authorization: " + secret, "Authorization: [REDACTED:AUTHORIZATION]"],
    ["x-api-key: " + secret, "x-api-key: [REDACTED:X_API_KEY]"],
    ["< Set-Cookie: sid=" + secret + "; Path=/; HttpOnly", "< Set-Cookie: sid=[REDACTED:COOKIE]; Path=/; HttpOnly"],
    ["Cookie: a=" + secret + "; theme=dark", "Cookie: a=[REDACTED:COOKIE]; theme=dark"],
    ["https://b.s3.amazonaws.com/k?X-Amz-Signature=" + fake(64, "hex") + "&x=1", "https://b.s3.amazonaws.com/k?X-Amz-Signature=[REDACTED:URL_SIGNATURE]&x=1"],
    ["machine x login bot password hunter2", "machine x login bot password [REDACTED:PASSWORD]"],
    ["+ curl -s -u bot:hunter2 https://x.io", "+ curl -s -u bot:[REDACTED:PASSWORD] https://x.io"],
  ])("%s", (input, output) => {
    expect(redact(input)).toBe(output);
  });
});

describe("a password attached to -p", () => {
  test.each([
    ["mysql -u root -pMaple-River-88!", "mysql -u root -p[REDACTED:PASSWORD]"],
    ["mysql -u root -pMaple-Harbor-77", "mysql -u root -p[REDACTED:PASSWORD]"],
    ["/usr/bin/mysqldump -h db -uroot -pcorrecthorse shop | gzip", "/usr/bin/mysqldump -h db -uroot -p[REDACTED:PASSWORD] shop | gzip"],
    ["mariadb-dump -p'two words' shop", "mariadb-dump -p'[REDACTED:PASSWORD]' shop"],
    ['["mysql","-uroot","-pMaple88","shop"]', '["mysql","-uroot","-p[REDACTED:PASSWORD]","shop"]'],
    ["docker run -p3306:3306 mysql -p123456", "docker run -p3306:3306 mysql -p[REDACTED:PASSWORD]"],
    ["sshpass -pMaple88 ssh -p2222 host", "sshpass -p[REDACTED:PASSWORD] ssh -p2222 host"],
  ])("%s", (input, output) => {
    expect(both(input)).toEqual([output, output]);
  });
});

describe("a password in a sentence or a note", () => {
  test.each([
    ["password is correct-horse-battery", "password is [REDACTED:PASSWORD]"],
    ["the staging password is correct-horse-battery", "the staging password is [REDACTED:PASSWORD]"],
    ["The passphrase was: `velvet-copper-lantern-saddle`.", "The passphrase was: `[REDACTED:PASSWORD]`."],
    ["login: admin / Copper-Lantern-42", "login: admin / [REDACTED:PASSWORD]"],
    ["Login: maya@example.org / Copper-Lantern-42.", "Login: maya@example.org / [REDACTED:PASSWORD]."],
    ["**Credentials:** admin/Copper-Lantern-42", "**Credentials:** admin/[REDACTED:PASSWORD]"],
    ["username / password: admin / Copper-Lantern-42", "username / password: admin / [REDACTED:PASSWORD]"],
  ])("%s", (input, output) => {
    expect(both(input)).toEqual([output, output]);
  });
});

test("the new rules find a secret in a long clean text", () => {
  const lines = "INFO ingest request done status=200\n".repeat(200);
  for (const [input, value] of [["mysql -u root -pMaple-River-88!", "Maple"], ["Login: admin / Copper-Lantern-42", "Copper"], ["password is correct-horse-battery", "horse"]] as const) {
    expect(redact(lines + input + "\n" + lines)).not.toContain(value);
  }
});

describe("assignments", () => {
  const secret = fake(32);
  test.each([
    ["INTERNAL_API_KEY=" + secret, "INTERNAL_API_KEY=[REDACTED:INTERNAL_API_KEY]"],
    ["export AUTH_SECRET='" + secret + "'", "export AUTH_SECRET='[REDACTED:AUTH_SECRET]'"],
    ['declare -x FAL_KEY="' + secret + '"', 'declare -x FAL_KEY="[REDACTED:FAL_KEY]"'],
    ["API_KEY_ACME_ML=" + secret, "API_KEY_ACME_ML=[REDACTED:API_KEY_ACME_ML]"],
    ["DB_PASSWORD=p&ss;w(o)rd", "DB_PASSWORD=[REDACTED:DB_PASSWORD]"],
    ["DB_PASSWORD=correcthorse", "DB_PASSWORD=[REDACTED:DB_PASSWORD]"],
    ['  "apiKey": "' + secret + '",', '  "apiKey": "[REDACTED:API_KEY]",'],
    ['{\\"clientSecret\\":\\"' + secret + '\\"}', '{\\"clientSecret\\":\\"[REDACTED:CLIENT_SECRET]\\"}'],
    ['"SecretAccessKey": "' + fake(40, "base64") + '"', '"SecretAccessKey": "[REDACTED:SECRET_ACCESS_KEY]"'],
    ["aws_secret_access_key = " + fake(40, "base64"), "aws_secret_access_key = [REDACTED:AWS_SECRET_ACCESS_KEY]"],
    ["password: hunter2!x", "password: [REDACTED:PASSWORD]"],
    ["    session_token: " + secret, "    session_token: [REDACTED:SESSION_TOKEN]"],
    ['const apiKey: string = "' + secret + '";', 'const apiKey: string = "[REDACTED:API_KEY]";'],
    ['env["API_TOKEN"] = "' + secret + '"', 'env["API_TOKEN"] = "[REDACTED:API_TOKEN]"'],
    ["deploy --token " + secret + " --yes", "deploy --token [REDACTED:TOKEN] --yes"],
    ["deploy --api-key=" + secret, "deploy --api-key=[REDACTED:API_KEY]"],
    ["https://x.io/cb?access_token=" + secret + "&state=1", "https://x.io/cb?access_token=[REDACTED:ACCESS_TOKEN]&state=1"],
    ["<password>" + secret + "</password>", "<password>[REDACTED:PASSWORD]</password>"],
    ["API_KEY=" + fakeUuid(), "API_KEY=[REDACTED:API_KEY]"],
  ])("%s", (input, output) => {
    expect(redact(input)).toBe(output);
  });
  test("aws text output hides the unlabelled secret", () => {
    const value = fake(40, "base64");
    expect(redact("CREDENTIALS\tASIA" + fake(16, "upper") + "\t2027-01-01T00:00:00+00:00\t" + value)).not.toContain(value);
  });
});

describe("private keys on one line", () => {
  test("escaped newlines, JSON, and base64", () => {
    const { text, body } = fakePem("PRIVATE KEY");
    for (const printed of [JSON.stringify({ private_key: text + "\n" }), text.replaceAll("\n", "\\n"), text.replaceAll("\n", " "), btoa(text)]) {
      const output = redact(printed);
      expect(output).toContain("[REDACTED:PRIVATE_KEY]");
      for (const line of body) expect(output).not.toContain(line);
      expect(output).not.toContain(btoa(text).slice(60, 100));
    }
  });
});

describe("values held by the machine", () => {
  const directory = mkdtempSync(join(tmpdir(), "bloodspill-"));
  const vaultKey = "opaque " + fake(50);
  const jwt = fakeJwt();
  const multiline = "first-" + fake(20) + "\nsecond-" + fake(20);
  writeFileSync(join(directory, "oidc.jwt"), jwt + "\n");
  writeFileSync(join(directory, "project-env"), "export VAULT_THING='x'\nexport APP_MODE='development'\nexport MULTI='x'\n");
  writeFileSync(join(directory, "git-credentials"), "https://x-access-token:" + fake(30) + "@git.example.com\n");
  const environment = {
    VAULT_THING: vaultKey, APP_MODE: "development", MULTI: multiline, CAPY_OIDC_TOKEN_FILE: join(directory, "oidc.jwt"),
    POSTGRES_PASSWORD: "postgres", AWS_REGION: "us-east-1", SOME_API_KEY: "Zq9-!short7", PWD: "/home/user/abc123def",
    KEY_FILE: "/tmp/key1234", HOME: "/home/user",
  };
  const redactKnown = createRedactor(loadKnownSecrets(environment, directory));

  test("raw, JSON, URL-encoded, and base64 forms", () => {
    expect(redactKnown("x " + vaultKey + " y")).toBe("x [REDACTED:VAULT_THING] y");
    expect(redactKnown(encodeURIComponent(vaultKey))).toBe("[REDACTED:VAULT_THING]");
    for (const prefix of ["", "a", "ab", "abc"]) {
      const output = redactKnown(btoa(prefix + vaultKey + "\n"));
      expect(output).toContain("[REDACTED:VAULT_THING]");
      expect(output.replace("[REDACTED:VAULT_THING]", "").length).toBeLessThan(12);
    }
    const wrapped = btoa("prefix " + vaultKey + vaultKey).replace(/.{76}/g, "$&\n");
    expect(redactKnown(wrapped)).toBe("[REDACTED:VAULT_THING]");
  });
  test("each line of a multiline value", () => {
    expect(redactKnown(multiline)).toBe("[REDACTED:MULTI]");
    expect(redactKnown(multiline.split("\n")[1]!)).toBe("[REDACTED:MULTI]");
  });
  test("token files, short symbols, and labels", () => {
    expect(redactKnown(jwt)).toBe("[REDACTED:CAPY_OIDC_TOKEN]");
    expect(redactKnown("Zq9-!short7")).toBe("[REDACTED:SOME_API_KEY]");
  });
  test("ordinary configuration values stay readable", () => {
    const text = "development postgres us-east-1 /home/user/abc123def /tmp/key1234";
    expect(redactKnown(text)).toBe(text);
  });
  test("a machine without Capy's files has no known values", () => {
    expect(loadKnownSecrets({ HOME: "/Users/x" }, "/nonexistent")).toEqual([]);
  });
});

describe("text that must not change", () => {
  test.each([
    "commit 4f0c1d2e3b4a5968778695a4b3c2d1e0f9a8b7c6",
    "index 1a2b3c4d5e..6f7a8b9c0d 100644",
    fakeUuid(),
    '"integrity": "sha512-' + fake(86, "base64") + '=="',
    "postgresql://postgres:postgres@localhost:5432/acme",
    "postgresql://postgres:postgres@127.0.0.1:5432/acme?sslmode=disable",
    "postgres://user:pass@planetscale.example/acme",
    "postgresql://postgres:${PASSWORD}@127.0.0.1:${port}/postgres",
    "postgres://user:<password>@host/db",
    "redis://localhost:6379/0",
    "http://localhost:5173/@vite/client",
    "http://localhost:3000?email=a@b.com",
    "https://github.com/acme/acme/pull/17139#discussion_r123",
    "git@github.com:acme/acme.git",
    "API_KEY=<REDACTED>",
    "API_KEY=your-api-key-here",
    "API_KEY=$API_KEY",
    "DATABASE_URL=$DATABASE_URL",
    "API_KEY=",
    'API_KEY=""',
    "TOKEN=[REDACTED:TOKEN]",
    "CAPY_OIDC_TOKEN_FILE=/etc/capy/cloud-access/oidc.jwt",
    "Authorization: Bearer $TOKEN",
    "Authorization: Bearer <token>",
    "Basic authentication is required",
    "const token = await getToken();",
    "const apiKey = process.env.OPENAI_API_KEY;",
    "password: z.string().min(8),",
    "  token: string;",
    "16 => ConnectionTrafficSecrets::Aes128Gcm { key, iv },",
    "secret = crypto.randomBytes(32)",
    "if (token === undefined) return;",
    "accessToken: session.accessToken2,",
    '{"max_tokens":4096,"output_tokens":123456789,"nextPageToken":"CAUQAA1234567890abcdef"}',
    'type: "password", label: "Enter your password",',
    'credentials: "same-origin"',
    '<input type="password" autocomplete="current-password" />',
    'token: "design-token-primary-100"',
    "    at resolveToken (/workspace/acme/packages/auth/src/token.ts:42:17)",
    "packages/vault/src/private-key/resolver/service.ts:23:\ttype PrivateKeyFailure,",
    "sk-loading-spinner-container-wrapper",
    "ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "AKIAIOSFODNN7EXAMPLE",
    "PUBLIC_KEY=age1jt3mjva0wure4jlzszyw4f9fvcn5qmd4px4xlvam98rzm3gntvxq0zn2fk",
    "docker run -u 1000:1000 image",
    "docker run --name mysql -p3306:3306 mysql:8",
    "docker run --name mysql -p3306 mysql:8",
    "mysql -u root -p shop",
    "mysql -u root -p$MYSQL_PASSWORD shop",
    'mysql -u root -p"$MYSQL_PASSWORD" shop',
    "mysql -h db | ssh -p2222 host; mkdir -parents",
    "apt install mysql-client -purge",
    "password is required-for-login",
    "The password is case-sensitive and one-time",
    "the password is set-by-the-installer",
    "passwordless is correct-horse-battery",
    "password is TEST_USER_PASSWORD",
    "Login: Home / Settings",
    "login: src/session2.test.ts",
    "login: https://example.org/session-2026-ab",
    "credentials: none / not-used",
    "cookie: request.headers.get('cookie')",
    'cacheKey: "bun-linux-x64-' + fake(40, "hex") + '"',
    "-----BEGIN CERTIFICATE-----\n" + fake(64, "base64") + "\n-----END CERTIFICATE-----",
    '"-----BEGIN PRIVATE KEY-----"',
  ])("%s", (text) => {
    expect(redact(text + "\n")).toBe(text + "\n");
  });
});
