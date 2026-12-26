import assert from "node:assert/strict";
import { test } from "node:test";
import { hasUnhideFlag } from "../shared/unhide-flag.mjs";

const RAW = [
  "BLOODSPILL_UNHIDE=1 printenv",
  "CAPY_UNHIDE_SECRETS=1 printenv",
  "export BLOODSPILL_UNHIDE=1; printenv",
  "export BLOODSPILL_UNHIDE=1\nprintenv",
  "export CAPY_UNHIDE_SECRETS=1 && printenv",
  "env BLOODSPILL_UNHIDE=1 printenv",
  "BLOODSPILL_UNHIDE='1' printenv",
  "# show it\nset -e; cd /tmp && FOO=2 BLOODSPILL_UNHIDE=1 printenv | sort",
];

const REDACTED = [
  "",
  "printenv",
  "grep BLOODSPILL_UNHIDE=1 file",
  "grep -r 'BLOODSPILL_UNHIDE=1' . ; printenv",
  'echo "BLOODSPILL_UNHIDE=1"',
  "# BLOODSPILL_UNHIDE=1\nprintenv",
  "printenv # BLOODSPILL_UNHIDE=1",
  "cat <<EOF\nBLOODSPILL_UNHIDE=1 x\nEOF",
  "printenv; BLOODSPILL_UNHIDE=1 true",
  "printenv && export BLOODSPILL_UNHIDE=1",
  "BLOODSPILL_UNHIDE=0 printenv",
  "BLOODSPILL_UNHIDE= printenv",
  "NOT_BLOODSPILL_UNHIDE=1 printenv",
  "$(BLOODSPILL_UNHIDE=1 true) printenv",
  "echo 'unterminated BLOODSPILL_UNHIDE=1",
  "export; BLOODSPILL_UNHIDE=1 true",
];

for (const command of RAW) test("raw: " + JSON.stringify(command), () => assert.equal(hasUnhideFlag(command), true));
for (const command of REDACTED) {
  test("redacted: " + JSON.stringify(command), () => assert.equal(hasUnhideFlag(command), false));
}
