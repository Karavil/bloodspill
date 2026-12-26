const ALPHABETS = {
  mixed: "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz0123456789",
  hex: "0123456789abcdef",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
  bech32: "QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L",
  base64: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",
};

let state = 0x2f6e2b1;
const next = (): number => {
  state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
  return state >>> 8;
};

/** Deterministic, so a failure reproduces; built at run time, so no file holds a token-shaped literal. */
export function fake(length: number, alphabet: keyof typeof ALPHABETS = "mixed"): string {
  const chars = ALPHABETS[alphabet];
  return "a1B".slice(0, alphabet === "mixed" ? 3 : 0) + Array.from({ length: length - (alphabet === "mixed" ? 3 : 0) }, () => chars[next() % chars.length]).join("");
}

export const fakeUuid = (): string =>
  [8, 4, 4, 4, 12].map((length) => fake(length, "hex")).join("-");

const segment = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url");
export const fakeJwt = (): string =>
  segment({ alg: "RS256", typ: "JWT" }) + "." + segment({ sub: "user_1", exp: 1893456000 }) + "." + fake(86);

export function fakePem(kind = "RSA PRIVATE KEY"): { text: string; body: string[] } {
  const body = [...Array.from({ length: 12 }, () => fake(64, "base64")), fake(22, "base64") + "=="];
  return { text: ["-----BEGIN " + kind + "-----", ...body, "-----END " + kind + "-----"].join("\n"), body };
}
