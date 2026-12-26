#!/bin/sh
# Installs the bloodspill adapter for the coding agents on this machine.
# Usage: ./install.sh [claude-code] [codex] [opencode] [pi]
# Without arguments, it installs every agent it finds on PATH.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(dirname -- "$here")

copy() {
  rm -rf "$2"
  mkdir -p "$2"
  cp -R "$1/." "$2/"
}

install_claude_code() {
  claude plugin marketplace add "$root"
  claude plugin install bloodspill@bloodspill
  echo "Claude Code: installed. Start a new session to use it."
}

install_codex() {
  codex plugin marketplace add "$root"
  codex plugin add bloodspill@bloodspill
  echo "Codex: installed, but not active yet. Run /hooks in Codex and trust the bloodspill hooks. Until then, Codex skips them and nothing is redacted."
}

install_opencode() {
  plugins=${XDG_CONFIG_HOME:-$HOME/.config}/opencode/plugins
  copy "$here/opencode" "$plugins/bloodspill"
  case "$(opencode --version)" in
    1.*) echo 'export { default } from "./bloodspill/src/index.ts";' >"$plugins/bloodspill.js" ;;
    *) rm -f "$plugins/bloodspill.js" ;;
  esac
  echo "OpenCode: installed. Restart OpenCode to use it."
}

install_pi() {
  copy "$here/pi" "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/extensions/bloodspill"
  echo "Pi: installed. Restart Pi, or run /reload."
}

if [ $# -eq 0 ]; then
  if command -v claude >/dev/null; then set -- "$@" claude-code; fi
  if command -v codex >/dev/null; then set -- "$@" codex; fi
  if command -v opencode >/dev/null; then set -- "$@" opencode; fi
  if command -v pi >/dev/null; then set -- "$@" pi; fi
fi
if [ $# -eq 0 ]; then
  echo "No supported agent is on PATH: claude, codex, opencode, or pi." >&2
  exit 1
fi

for client in "$@"; do
  case "$client" in
    claude-code) install_claude_code ;;
    codex) install_codex ;;
    opencode) install_opencode ;;
    pi) install_pi ;;
    *)
      echo "Unknown agent: $client. Use claude-code, codex, opencode, or pi." >&2
      exit 2
      ;;
  esac
done

if ! command -v "${BLOODSPILL_BIN:-bloodspill}" >/dev/null; then
  echo "bloodspill itself is not on PATH yet. Until it is, the adapters block shell commands and withhold other tool output." >&2
fi
