#!/usr/bin/env node
// Reads for the daily phone digest routine; Claude writes and sends the email. See README.md.
//
//   node mac/phone-digest.mjs prepare   JSON: who to call back, and job voicemails from strangers
//   node mac/phone-digest.mjs done      after the email is sent: remember what it covered
//
// Two steps, so a digest that failed to send is not marked as sent.

import { helper, readJson, refresh, writeJson } from './caller-book.mjs';
import { planDigest } from './digest.mjs';

const STATE = 'phone-digest-state.json';
const PENDING = 'phone-digest-pending.json';

async function prepare() {
  const problems = [];
  const { exportedAt, voicemails } = readJson('voicemails.json', { voicemails: [] });
  const state = readJson(STATE, {});
  let callers;
  try {
    callers = await refresh();
  } catch (error) {
    callers = readJson('callers.json', null)?.callers;
    if (!callers) throw error;
    problems.push(`Recruiter numbers not refreshed: ${error.message}`);
  }
  let calls = [];
  try {
    helper('calls', '--days', '8');
    calls = readJson('calls.json', { calls: [] }).calls;
  } catch {
    problems.push('Missed calls could not be read; voicemails only.');
  }
  const { nextState, ...plan } = planDigest({ exportedAt, voicemails, calls, callers, state });
  writeJson(PENDING, nextState);
  return { ...plan, problems };
}

function done() {
  const pending = readJson(PENDING, null);
  if (!pending) throw new Error('Nothing prepared; run prepare first.');
  writeJson(STATE, pending);
  return { lastRunAt: pending.lastRunAt };
}

try {
  const command = process.argv[2];
  if (command !== 'prepare' && command !== 'done') throw new Error('Usage: phone-digest.mjs prepare | done');
  console.log(JSON.stringify(command === 'prepare' ? await prepare() : done(), null, 2));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
