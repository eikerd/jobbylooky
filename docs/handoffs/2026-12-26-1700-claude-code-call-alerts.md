---
date: 2026-12-26 17:00 America/Chicago
tool: claude-code (cloud session, no Mac attached)
model: claude-opus-5-6
repo: eikerd/jobbylooky
branch: feat/call-alerts
pr: none yet
state: written, not built or installed on the Mac
deployed: nothing; no server change is needed
---

# Missed calls from recruiters raise an alert

## What changed, and why

The owner often ignores the phone and wants to be told to answer or call back when someone they
expect calls. `mac/README.md` ("Missed-call alerts", "Phone digest") describes how it works.

## Verified in the cloud

- `npm test` passes, 12 of the tests new. The caller list and digest also ran against a local server with made-up data.
- `CallStore` and `CallRules` compiled with Swift 6.1 on Linux and ran against a synthetic call history.
- `CallWatcher`, `ContactSync` and `main` were only type-checked, against hand-written stubs of Apple's frameworks.

## Not verified: do these on the Mac, in order

1. `run.sh probe`: `probe.json` lists `CallHistoryDB` with a `ZCALLRECORD` table holding the columns `CallStore.swift` selects.
2. `node mac/caller-book.mjs preview`: the names are people, and the owner's own number is absent.
3. `mac/voicemail-helper/build.sh`: it builds, the entitlement signs, and Full Disk Access survives. Then `export` and `audio` still work, since `main.swift` now starts its async work differently.
4. `mac/call-alerts-install.sh --my-number ...`: allow notifications and set the alert style to Persistent. Make a missed test call from a known number and note how long the iPhone's call takes to appear.
5. Click the alert: it should offer to dial.
6. `--contacts` last, after step 2 looks right: check `contacts.json` says `reachesPhone`, then look at the ringing screen.
7. After the merge, change the digest routine's `SKILL.md` on the Mac as `mac/README.md` says.
