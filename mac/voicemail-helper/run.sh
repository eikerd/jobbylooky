#!/bin/zsh
# Runs JobbyVoicemail through Launch Services and waits for it, so macOS
# checks the helper's own Full Disk Access instead of the caller's.
# Usage: run.sh probe | export --days 183 | audio ID... | calls --days 8 | contacts
set -euo pipefail

app=${JOBBY_VOICEMAIL_APP:-$HOME/Applications/JobbyVoicemail.app}
out="$HOME/Library/Application Support/JobbyVoicemail"
[[ $# -gt 0 ]] || set -- probe

case $1 in
  calls|contacts) error=$out/error-$1.json ;;
  *) error=$out/error.json ;;
esac
rm -f "$error"
open -W -n -g "$app" --args "$@"

if [[ -f "$error" ]]; then
  cat "$error" >&2
  exit 1
fi
echo "$out"
