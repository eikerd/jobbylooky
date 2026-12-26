#!/usr/bin/env node
// Keeps callers.json, the local list of recruiters' numbers that JobbyVoicemail.app matches calls
// against, so an alert never waits on the network. launchd runs it every 10 minutes; see README.md.
//
//   node mac/caller-book.mjs refresh     fetch the pitches, rewrite callers.json (and contacts, if on)
//   node mac/caller-book.mjs preview     print who would be in it; writes nothing
//
// JOBBY_URL overrides the server.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildCallers } from './callers.mjs';

export const OUT = join(homedir(), 'Library/Application Support/JobbyVoicemail');
const BASE = (process.env.JOBBY_URL || 'https://chungus.tail1d505c.ts.net/jobby').replace(/\/$/, '');
const RUN = fileURLToPath(new URL('./voicemail-helper/run.sh', import.meta.url));

export const readJson = (name, fallback) => (existsSync(join(OUT, name)) ? JSON.parse(readFileSync(join(OUT, name), 'utf8')) : fallback);
/** Whole or not at all: the watcher may read callers.json at any moment. */
export function writeJson(name, value) {
  mkdirSync(OUT, { recursive: true, mode: 0o700 });
  writeFileSync(join(OUT, `${name}.tmp`), JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(join(OUT, `${name}.tmp`), join(OUT, name));
}
export const helper = (...args) => execFileSync(RUN, args, { stdio: ['ignore', 'ignore', 'inherit'] });

/** { ownNumbers: [], contacts: false }, written by call-alerts-install.sh. */
const config = () => readJson('call-alerts.json', {});

export async function fetchCallers() {
  const response = await fetch(`${BASE}/api/opportunities`, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`GET opportunities: HTTP ${response.status}`);
  const rows = await response.json();
  return buildCallers(Array.isArray(rows) ? rows : rows.opportunities, { ownNumbers: config().ownNumbers });
}

export async function refresh() {
  const callers = await fetchCallers();
  const before = readJson('callers.json', {});
  const refreshedAt = new Date().toISOString();
  const same = JSON.stringify(before.callers) === JSON.stringify(callers);
  const changedAt = same ? before.changedAt ?? refreshedAt : refreshedAt;
  writeJson('callers.json', { refreshedAt, changedAt, callers });
  if (config().contacts && !(Date.parse(readJson('contacts.json', {}).syncedAt) >= Date.parse(changedAt))) {
    // Alerts and the digest do not depend on Contacts; a failure is logged and retried next time.
    try {
      helper('contacts');
    } catch (error) {
      console.error(`${refreshedAt} Contacts not updated: ${error.message}`);
    }
  }
  return callers;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2] ?? 'refresh';
  try {
    if (command === 'refresh') console.log(`${new Date().toISOString()} ${Object.keys(await refresh()).length} callers`);
    else if (command === 'preview') {
      const callers = Object.values(await fetchCallers());
      for (const { number, who, detail } of callers) console.log(`${number}  ${who}  |  ${detail}`);
      console.log(`${callers.length} callers`);
    } else throw new Error(`Unknown command ${command}.`);
  } catch (error) {
    // The last good callers.json stays, so alerts keep working while the server is away.
    console.error(`${new Date().toISOString()} ${error.message}`);
    process.exit(1);
  }
}
