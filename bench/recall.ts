/** Counts the hidden values in generated lines, with the rules alone and with the network. Run "bun run build" first. */
import { join } from "node:path";

const program = join(import.meta.dir, "../build/bloodspill");
const COUNT = 1500;
let state = 11;
const next = (below: number): number => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return Math.floor((state / 2 ** 32) * below);
};
const between = (from: number, to: number): string => String(from + next(to - from + 1));
const pick = <T>(items: readonly T[]): T => items[next(items.length)]!;
const from = (letters: string, length: number): string => Array.from({ length }, () => letters[next(letters.length)]).join("");
const title = (word: string): string => word[0]!.toUpperCase() + word.slice(1);

const LOWER = "abcdefghijklmnopqrstuvwxyz0123456789";
const MIXED = LOWER + "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const words = "amber cobalt timber harbor maple copper lantern river falcon winter summer granite velvet orchid comet pepper saddle marble".split(" ");
const services = ["ingest-api", "billing-worker", "relay", "ledger", "search"];
const names = ["relay_hmac_key", "ledgerSigningKey", "X-Relay-Hmac-Key", "partner_secret", "NOVA_SHARED_SECRET", "ingestToken", "vault-token", "master_key", "WEBHOOK_SIGNING_KEY", "sharedKey"];

type Line = [text: string, value: string];

function writeSecret(): Line {
  const value = pick([() => from(MIXED, pick([20, 24, 32, 40])), () => from("0123456789abcdef", 32), () => from(LOWER, pick([24, 32, 36])), () => from(MIXED + "-_", 32)])();
  const name = pick(names);
  const service = pick(services);
  const text = pick([
    `ValueError: verification failed for ${name}=${value} in worker`,
    `[${service}] using signing secret ${value} (attempt=2)`,
    `{"service":"${service}","${name}":"${value}","ttl":3600}`,
    `${name}: ${value}`,
    `export ${name.toUpperCase().replaceAll("-", "_")}=${value}`,
    `${service}-cli push --region us-east-1 --${name.toLowerCase().replaceAll("_", "-")} ${value} --timeout 30`,
    `panic: bad token ${value} at line 40`,
    `DEBUG rotated the shared secret, new value is ${value}`,
    `thread main panicked: invalid api key "${value}"`,
    `  ${name} => '${value}',`,
  ]);
  return [text, value];
}

function writePassword(): Line {
  const [a, b] = [pick(words), pick(words)];
  const [number, sign] = [between(10, 9999), pick([..."!@#%*?"])];
  const value = pick([`${title(a)}-${number}-Prod${sign}${between(1, 9)}`, `${a}-${b}-${number}`, `${a}_${b}_${number}${sign}`, `${title(a)}${title(b)}${number}${sign}`, `${title(a)}${number}${sign}`, `${from(MIXED, 4)}${sign}${number}${b.slice(0, 3)}`]);
  const text = pick([
    `redis-cli -h cache.example.org -p 6379 -a ${value} PING`,
    `mongosh -u admin -p ${value} --host db1`,
    `mysql -u root --password ${value} app`,
    `login as maya with password ${value}`,
    `password: ${value}`,
    `{"username": "maya", "password": "${value}"}`,
    `DB_PASSWORD=${value}`,
    `the temporary password is ${value}`,
    `sshpass -p '${value}' ssh deploy@build-7`,
    `user=maya passwd=${value} host=db1`,
  ]);
  return [text, value];
}

function writeSocialSecurityNumber(): Line {
  const value = between(100, 665) + between(10, 99) + between(1000, 9999);
  return [pick([`{"ssn": "${value}", "id": 4}`, `social_security_number=${value} verified=true`, `applicant SSN ${value} on file`, `{"phone": "4158923471", "ssn": "${value}", "epoch_sec": 1766700000}`]), value];
}

function writePhone(): Line {
  const value = between(201, 989) + between(201, 989) + between(1000, 9999);
  return [pick([`{"phone": "${value}", "ok": true}`, `mobile=${value} carrier=x`, `Call the customer at phone ${value} today`, `{"phone": "${value}", "epoch_sec": 1766700000}`]), value];
}

function writeAddress(): Line {
  const street = pick(["Street", "Ave", "Road", "Terrace", "Blvd", "Lane"]);
  const value = `${between(10, 9999)} ${title(pick(words))} ${street}, ${pick(["Apt 4B", "Suite 210", "Unit 9"])}, ${pick(["Springfield, IL", "Dayton, OH", "Salem, OR"])} ${between(10_000, 99_999)}`;
  return [pick([`{"shippingAddress": "${value}"}`, `address: ${value}`, `Ship to ${value}`, `{"customer": "Maya", "address": "${value}", "id": 7}`]), value];
}

function writeBirthDate(): Line {
  const [year, month, day] = [between(1940, 2008), between(1, 12).padStart(2, "0"), between(1, 28).padStart(2, "0")];
  const value = pick([`${year}-${month}-${day}`, `${month}/${day}/${year}`]);
  return [pick([`{"dob": "${value}"}`, `date_of_birth=${value} verified=true`, `born ${value} in Ohio`, `{"name":"Maya","birthDate":"${value}"}`]), value];
}

function measure(lines: Line[], options: string[]): string {
  const run = Bun.spawnSync([program, "--enable", "pii", ...options], { stdin: Buffer.from(lines.map(([text]) => text + "\n").join("")), env: { HOME: "/nonexistent" } });
  const output = run.stdout.toString().split("\n");
  const hidden = lines.filter(([, value], index) => {
    const pieces = Array.from({ length: Math.max(1, value.length - 7) }, (_, at) => value.slice(at, at + 8));
    return !pieces.some((piece) => output[index]!.includes(piece));
  });
  return ((hidden.length / lines.length) * 100).toFixed(1) + "%";
}

console.log("| | Rules | Rules and network |\n|---|---:|---:|");
for (const [name, write] of [
  ["Random secrets in unusual places", writeSecret],
  ["Passwords that a person chose", writePassword],
  ["Social Security numbers without separators", writeSocialSecurityNumber],
  ["Phone numbers without separators", writePhone],
  ["Street addresses", writeAddress],
  ["Dates of birth", writeBirthDate],
] as const) {
  const lines = Array.from({ length: COUNT }, write);
  console.log(`| ${name} | ${measure(lines, ["--no-model"])} | ${measure(lines, [])} |`);
}
