const FLAGS = new Set(["BLOODSPILL_UNHIDE", "CAPY_UNHIDE_SECRETS"]);
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;

/**
 * Reads one simple command from the start of a script. Returns null for any
 * syntax it does not model (expansions, subshells, heredocs, redirections), so
 * an unusual command stays redacted.
 *
 * @param {string} script
 * @param {number} from
 * @returns {{ words: string[], next: number } | null}
 */
function readStatement(script, from) {
  /** @type {string[]} */
  const words = [];
  /** @type {string | null} */
  let word = null;
  let index = from;
  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  while (index < script.length) {
    const char = script[index];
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
      word = (word ?? "") + match[1];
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
    } else if (/[&|<>(){}\x60]/.test(char)) {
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
 * True when the script sets BLOODSPILL_UNHIDE=1 (or CAPY_UNHIDE_SECRETS=1)
 * before it runs anything. Only comments, assignments, export, set, and cd may
 * come first, so the text inside a search pattern, an argument, a heredoc, or a
 * later command does not count.
 *
 * @param {string} script
 */
export function hasUnhideFlag(script) {
  let index = 0;
  while (index < script.length) {
    const statement = readStatement(script, index);
    if (!statement) return false;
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
      if (FLAGS.has(assignment[1])) return assignment[2] === "1";
    }
    if (!isPrelude) return false;
    index = statement.next;
  }
  return false;
}
