# Starts Node only for a command that may carry the unhide flag, or when the
# session start hook did not install the guard.
event=$(cat)
if [ -n "$CLAUDE_CODE_SESSION_ID" ] && [ -e "$CLAUDE_PLUGIN_DATA/guarded/$CLAUDE_CODE_SESSION_ID" ]; then
  case "$event" in
    *BLOODSPILL_UNHIDE* | *CAPY_UNHIDE_SECRETS*) ;;
    *) exit 0 ;;
  esac
fi
printf '%s' "$event" | exec node "$(dirname "$0")/pre-tool-use.mjs"
