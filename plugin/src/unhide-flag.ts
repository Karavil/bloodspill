const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;
const FLAGS = new Set(["BLOODSPILL_UNHIDE", "CAPY_UNHIDE_SECRETS"]);

type Statement = { words: string[]; next: number };

/**
 * Reads one simple command from the start of a script. Returns null for any
 * syntax it does not model (expansions, subshells, heredocs, redirections), so
 * an unusual command stays redacted.
 */
function readStatement(script: string, from: number): Statement | null {
  const words: string[] = [];
  let word: string | null = null;
  let index = from;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  while (index < script.length) {
    const char = script[index]!;
    if (char === "\\") {
      const escaped = script[index + 1];
      if (escaped === undefined) return null;
      if (escaped !== "\n") word = (word ?? "") + escaped;
      index += 2;
    } else if (char === "'") {
      const close = script.indexOf("'", index + 1);
      if (close === -1) return null;
      word = (word ?? "") + script.slice(index + 1, close);
      index = close + 1;
    } else if (char === '"') {
      const quoted = /"((?:[^"\\]|\\[\s\S])*)"/y;
      quoted.lastIndex = index;
      const match = quoted.exec(script);
      if (!match) return null;
      word = (word ?? "") + match[1]!;
      index = quoted.lastIndex;
    } else if (char === " " || char === "\t") {
      endWord();
      index += 1;
    } else if (char === "#" && word === null) {
      while (index < script.length && script[index] !== "\n") index += 1;
    } else if (char === "\n" || char === ";") {
      endWord();
      return { words, next: index + 1 };
    } else if (char === "&" && script[index + 1] === "&") {
      endWord();
      return { words, next: index + 2 };
    } else if (/[&|<>(){}]/.test(char) || char.charCodeAt(0) === 96) {
      return words.length > 0 ? { words, next: script.length } : null;
    } else {
      word = (word ?? "") + char;
      index += 1;
    }
  }
  endWord();
  return { words, next: script.length };
}

/**
 * The value of the unhide flag that the script sets before it runs anything: "1" for everything,
 * or the categories to leave readable, such as "pii".
 * Only comments, assignments, export, set, and cd may come first, so the text
 * inside a search pattern, an argument, or a later command does not count.
 */
export function readUnhideFlag(script: string): string | undefined {
  let index = 0;
  while (index < script.length) {
    const statement = readStatement(script, index);
    if (!statement) return;
    const [first, ...rest] = statement.words;
    const words = first === "export" || first === "env" ? rest : statement.words;
    const printsVariables = rest.length === 0 && /^(?:export|env|set)$/.test(first ?? "");
    let isPrelude = first !== "env" && !printsVariables;
    for (const word of words) {
      const assignment = ASSIGNMENT.exec(word);
      if (!assignment) {
        isPrelude &&= first === "set" || first === "cd";
        break;
      }
      if (FLAGS.has(assignment[1]!)) return /^(?:1|[a-z][a-z_.,]*)$/.test(assignment[2]!) ? assignment[2] : undefined;
    }
    if (!isPrelude) return;
    index = statement.next;
  }
}
