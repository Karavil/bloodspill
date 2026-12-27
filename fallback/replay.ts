import { isRandom } from "./judge-value.ts";
import { START } from "./token-rules.ts";

const MAX_NAME = 256;
const LEAST_RANDOM_RUN = 20;
const HEAD = new RegExp(START + String.raw`bt1_(\d+)_`, "y");
const NUMBERS = /(?:_\d+)+(?:[.:](?![A-Za-z0-9]))?/y;

const isTestName = (name: string): boolean =>
  !name.includes("\n") && !name.split(/[^A-Za-z0-9]+/).some((run) => run.length >= LEAST_RANDOM_RUN && isRandom(run));

/** The end of the Blood test replay token at `at`, as in "bt1_10_water_fall_505_0_1_3884", or -1. */
function matchReplayToken(text: string, at: number): number {
  HEAD.lastIndex = at;
  const head = HEAD.exec(text);
  if (!head || Number(head[1]) > MAX_NAME) return -1;
  const end = HEAD.lastIndex + Number(head[1]);
  if (!isTestName(text.slice(HEAD.lastIndex, end))) return -1;
  NUMBERS.lastIndex = end;
  return NUMBERS.test(text) ? NUMBERS.lastIndex : -1;
}

/** Whether text[from..to] is part of a replay token. */
export function isInReplayToken(text: string, from: number, to: number): boolean {
  for (let at = from; at >= 0 && from - at <= MAX_NAME + 16; at -= 1) {
    if (text.startsWith("bt1_", at) && matchReplayToken(text, at) >= to) return true;
  }
  return false;
}
