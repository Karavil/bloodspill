const PLACEHOLDER =
  /^(?:\$|<|\{|%[A-Z_]+%|\*{3}|\.{3}|\[|(?:x{4,}|0{6,}|1234567890?)$)|\[REDACTED|\$\{|\*{4,}|\.\.\.$|\u00e2\u0080\u00a6/i;
const PLACEHOLDER_WORD =
  /^(?:your|my|example|dummy|fake|placeholder|changeme|change|insert|todo|replace|mock|stub|sample|redacted|test|not[-_ ]?a)(?:[-_ .]|$)/i;
const LITERAL =
  /^(?:true|false|null|undefined|none|nil|string|number|boolean|unknown|required|optional|async|await|yield\*?|function|return|process\.env.*|import\.meta.*)$/i;

export function measureEntropy(value: string): number {
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const share = count / value.length;
    entropy -= share * Math.log2(share);
  }
  return entropy;
}

export function isReadable(value: string): boolean {
  const segments = value
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .split(/[-_./:,\s@]+/)
    .filter((segment) => segment !== "");
  if (segments.length === 0) return true;
  let letters = 0;
  let words = 0;
  for (const segment of segments) {
    if (/^\d{1,4}$/.test(segment)) continue;
    if (!/^(?:v\d{1,3}|[A-Z]?[a-z]{1,20}\d{0,3}|[A-Z]{1,20}\d{0,3})$/.test(segment)) return false;
    letters += segment.length;
    words += 1;
  }
  return words === 0 ? value.length < 12 : letters / words >= 3;
}

export function isRandom(value: string): boolean {
  if (value.length < 8 || isPlaceholder(value) || isReadable(value)) return false;
  const hasDigit = /\d/.test(value);
  const hasLetter = /[A-Za-z]/.test(value);
  const hasBothCases = /[a-z]/.test(value) && /[A-Z]/.test(value);
  if (!hasLetter || !(hasDigit || (hasBothCases && value.length >= 20))) return false;
  return measureEntropy(value) >= (value.length >= 16 ? 2.9 : 2.5);
}

export function isPlaceholder(value: string): boolean {
  if (PLACEHOLDER.test(value) || LITERAL.test(value)) return true;
  return PLACEHOLDER_WORD.test(value) && (value.length < 24 || isReadable(value));
}

export function isPath(value: string): boolean {
  if (!/^(?:~|\.{1,2})?\/[\w.@/-]*$/.test(value)) return false;
  return !value.split("/").some((segment) => segment.length >= 16 && isRandom(segment));
}

export function isCodeReference(value: string): boolean {
  if (value.includes("::")) return true;
  if (/^[A-Za-z_$][\w$]*$/.test(value) && value.length < 24) return value.replace(/\D/g, "").length < 2;
  if (!/^[A-Za-z_$][\w$]*(?:(?:\?|!)?\.[A-Za-z_$][\w$]*)+$/.test(value)) return false;
  return !value.split(".").some((segment) => segment.length >= 16 && isRandom(segment));
}

/** Whether the value can be a password that a person chose. */
export function isChosenValue(value: string): boolean {
  if (value.length < 7 || value.length > 64 || isPlaceholder(value) || isCodeReference(value)) return false;
  if (/[([{$/\\ <=:\x7f-\uffff]|^[-.]/.test(value) || !/\d/.test(value)) return false;
  return value.replace(/[^A-Za-z]/g, "").length >= 3 && (value.match(/[a-z][A-Z]/g) ?? []).length <= 2;
}
