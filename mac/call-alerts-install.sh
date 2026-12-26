#!/bin/bash
# Installs the missed-call alerts: rebuilds JobbyVoicemail.app and adds two launchd agents, one
# keeping callers.json fresh and one running the app's `watch` mode. The scripts run from a copy,
# so whatever branch the repo checkout is on later cannot break them. Re-run after a merge.
#
#   mac/call-alerts-install.sh --my-number 214-555-0199   leave the owner's own number out
#   mac/call-alerts-install.sh --contacts | --no-contacts turn the "Jobby" contacts group on or off
#   mac/call-alerts-install.sh --uninstall                stop and remove both agents
#
# Options are remembered in call-alerts.json, so a later run needs none.
set -euo pipefail
repo="$(cd "$(dirname "$0")/.." && pwd)"
data="$HOME/Library/Application Support/JobbyVoicemail"
dest="$HOME/Library/Application Support/JobbyCallAlerts"
app="$HOME/Applications/JobbyVoicemail.app"
agents="$HOME/Library/LaunchAgents"
logs="$HOME/Library/Logs"
book=com.jobbylooky.caller-book
watch=com.jobbylooky.call-watch
domain="gui/$(id -u)"

stop() { launchctl bootout "$domain/$1" 2>/dev/null || true; }
start() {
  # The old service can still be tearing down ("Input/output error: 5"); give it a few seconds.
  for attempt in 1 2 3 4 5; do
    launchctl bootstrap "$domain" "$agents/$1.plist" 2>/dev/null && return
    [ "$attempt" = 5 ] || sleep 1
  done
  launchctl bootstrap "$domain" "$agents/$1.plist"
}

number=; contacts=
while [ $# -gt 0 ]; do
  case $1 in
    --my-number) number=${2:?--my-number needs a number}; shift ;;
    --contacts) contacts=true ;;
    --no-contacts) contacts=false ;;
    --uninstall)
      stop $watch; stop $book
      rm -f "$agents/$watch.plist" "$agents/$book.plist"
      echo "Removed $watch and $book. JobbyVoicemail.app and the contacts stay."
      exit 0 ;;
    *) echo "Unknown option $1" >&2; exit 1 ;;
  esac
  shift
done

# shellcheck disable=SC1091
node="$(source "$HOME/.nvm/nvm.sh" >/dev/null && nvm which "$(cat "$repo/.nvmrc")")"

mkdir -p "$data" "$agents" "$logs" "$dest/mac/voicemail-helper" "$dest/server"
chmod 700 "$data"
"$node" - "$data/call-alerts.json" "$number" "$contacts" <<'JS'
const [path, number, contacts] = process.argv.slice(2);
const fs = require('node:fs');
const config = fs.existsSync(path) ? JSON.parse(fs.readFileSync(path, 'utf8')) : { ownNumbers: [], contacts: false };
if (number) config.ownNumbers = [...new Set([...config.ownNumbers, number])];
if (contacts) config.contacts = contacts === 'true';
fs.writeFileSync(path, JSON.stringify(config, null, 2), { mode: 0o600 });
if (!config.ownNumbers.length) console.log('Tip: --my-number keeps your own number, quoted in replies, out of the list.');
JS

cp "$repo"/mac/{callers,caller-book,digest,phone-digest,phone-words}.mjs "$dest/mac/"
cp "$repo/mac/voicemail-helper/run.sh" "$dest/mac/voicemail-helper/"
cp "$repo/server/voicemails.mjs" "$dest/server/"

stop $watch; stop $book
"$repo/mac/voicemail-helper/build.sh"

plist() { # label, extra keys, program arguments...
  local label=$1 extra=$2 argument; shift 2
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo "<plist version=\"1.0\"><dict><key>Label</key><string>$label</string><key>ProgramArguments</key><array>"
    for argument in "$@"; do echo "<string>$argument</string>"; done
    echo "</array>$extra<key>RunAtLoad</key><true/><key>LimitLoadToSessionType</key><string>Aqua</string>"
    echo "<key>StandardOutPath</key><string>$logs/$label.log</string><key>StandardErrorPath</key><string>$logs/$label.log</string>"
    echo '</dict></plist>'
  } > "$agents/$label.plist"
}
plist $book '<key>StartInterval</key><integer>600</integer>' "$node" "$dest/mac/caller-book.mjs" refresh
# The app's own binary, not `open`: launchd then owns it, and the app answers for its own Full Disk Access.
plist $watch '<key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>' "$app/Contents/MacOS/JobbyVoicemail" watch

start $book
start $watch
echo "Installed. Allow notifications for JobbyVoicemail when macOS asks, then set its alert style to"
echo "Persistent in System Settings > Notifications, so an alert stays until you act on it."
echo "State: $data/watch-status.json"
