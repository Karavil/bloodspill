# Restarts the shell command that sources this file under "bloodspill exec", which
# redacts stdout and stderr as they stream. The restarted shell reaches this file
# again and carries on, so the command runs once, in one shell, with its own
# working directory, functions, and exit code. Works in bash and zsh. A script can
# source this file more than once: only the first time has an effect.

case "$BLOODSPILL_GUARDED" in
  "$$" | "$PPID") unset BLOODSPILL_GUARDED bloodspill_session && bloodspill_active=$$ ;;
  *)
    if [ -n "$1" ]; then bloodspill_session=$1; fi
    bloodspill_script=$BASH_EXECUTION_STRING$ZSH_EXECUTION_STRING
    if [ "$bloodspill_active" = "$$" ] || [ "$BLOODSPILL_UNHIDE" = 1 ] || [ "$CAPY_UNHIDE_SECRETS" = 1 ]; then
      :
    elif [ -n "$BLOODSPILL_UNHIDE_MARK" ] && [ "$bloodspill_script" != "${bloodspill_script#*"$BLOODSPILL_UNHIDE_MARK"}" ]; then
      :
    elif ! command -v "${BLOODSPILL_BIN:-bloodspill}" >/dev/null 2>&1; then
      if [ "$BLOODSPILL_FAIL_OPEN" != 1 ]; then
        echo "bloodspill: not found on PATH or at BLOODSPILL_BIN, so this command did not run. Install bloodspill, or start the command with BLOODSPILL_UNHIDE=1 to run it without redaction." >&2
        exit 127
      fi
    elif [ -z "$bloodspill_script" ]; then
      echo "bloodspill: this shell is not supported, so the command did not run. Use bash or zsh, or start the command with BLOODSPILL_UNHIDE=1 to run it without redaction." >&2
      exit 126
    else
      if [ -n "$ZSH_VERSION" ]; then
        set -- "$(command -v zsh)"
        if [[ -o login ]] && [ -n "$(functions)" ]; then set -- "$@" -l; fi
      else
        set -- "$BASH"
        if shopt -q login_shell && [ -n "$(compgen -A function)" ]; then set -- "$@" -l; fi
      fi
      if [ -n "$bloodspill_session" ]; then
        set -- --session "$bloodspill_session" "$@"
      fi
      unset bloodspill_session
      # Not a here-string, which needs a writable temporary directory. In eval,
      # because dash would refuse to read a file that holds this syntax.
      eval 'BLOODSPILL_GUARDED=$$ exec "${BLOODSPILL_BIN:-bloodspill}" exec "$@" 3< <(printf %s "$bloodspill_script")'
      echo "bloodspill: could not start, so this command did not run." >&2
      exit 126
    fi
    unset bloodspill_script bloodspill_session
    ;;
esac
