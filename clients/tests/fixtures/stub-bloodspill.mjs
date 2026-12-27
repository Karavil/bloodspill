#!/usr/bin/env node
// Implements the parts of the bloodspill command line that the adapters call.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const { BLOODSPILL_CONFIG = ".bloodspill.toml", BLOODSPILL_CATEGORIES = "" } = process.env;
const settings = BLOODSPILL_CATEGORIES + (existsSync(BLOODSPILL_CONFIG) ? readFileSync(BLOODSPILL_CONFIG, "utf8") : "");
const hidesEmail = settings.includes("pii.email");

const isUnhidden = process.env.BLOODSPILL_UNHIDE === "1" || process.env.CAPY_UNHIDE_SECRETS === "1";
const redact = (text) =>
  isUnhidden
    ? text
    : text
        .replace(/ghp_[A-Za-z0-9]{36}/g, "[REDACTED:GITHUB_TOKEN]")
        .replace(/(password=)[^\s"&]+/g, "$1[REDACTED:PASSWORD]")
        .replace(/[\w.]+@[\w.-]+/g, (email) => (hidesEmail ? "[REDACTED:EMAIL]" : email));

let rest = args.slice(1);
while (rest[0] === "--session" || rest[0] === "--session-key-file") rest = rest.slice(2);
if (args[0] === "exec") {
  const [shell, ...shellArgs] = rest;
  const child = spawn(shell, [...shellArgs, "-c", readFileSync(3, "utf8")], { stdio: ["inherit", "pipe", "pipe"] });
  for (const name of ["stdout", "stderr"]) {
    child[name].on("data", (chunk) => process[name].write(redact(chunk.toString())));
  }
  child.on("close", (code) => (process.exitCode = code ?? 143));
} else if (args[0] === "--redact") {
  process.stdout.write(redact(readFileSync(0, "utf8")));
} else {
  process.exitCode = 2;
}
