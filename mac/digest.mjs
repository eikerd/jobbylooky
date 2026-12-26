// What the daily phone digest reports. Pure; phone-digest.mjs does the reading and writing.

import { callerDigits, phoneText } from './callers.mjs';
import { soundsLikeJob } from './phone-words.mjs';

const DAY = 86400000;
/** Handled ids are kept well past the one-day overlap below. */
const KEEP_HANDLED = 2000;

/**
 * Everything new since the last digest.
 *
 * The state's clock is the voicemail export's, not the digest's: a voicemail that landed between
 * the two used to fall behind lastRunAt without ever being read. Each run also looks a day further
 * back, for calls iCloud delivered late, and `reported` (every id already handled) stops repeats.
 */
export function planDigest({ exportedAt, voicemails, calls = [], callers, state = {} }) {
  const end = Date.parse(exportedAt);
  if (Number.isNaN(end)) throw new Error('voicemails.json has no exportedAt.');
  const start = (Date.parse(state.lastRunAt) || end) - DAY;
  const handled = new Set(state.reported ?? []);
  const fresh = (id, at) => Date.parse(at) > start && Date.parse(at) <= end && !handled.has(id);

  const newVoicemails = voicemails.filter((row) => fresh(row.id, row.receivedAt));
  const newMissed = calls.filter((row) => !row.outgoing && !row.answered && fresh(row.id, row.at));

  const groups = new Map();
  const add = (from, at, kind, item) => {
    const number = callerDigits(from);
    if (!callers[number]) return;
    const group = groups.get(number) ?? { number, last: at, missedCalls: 0, voicemails: [] };
    if (Date.parse(at) > Date.parse(group.last)) group.last = at;
    if (kind === 'call') group.missedCalls++;
    else group.voicemails.push(item);
    groups.set(number, group);
  };
  for (const row of newMissed) add(row.from, row.at, 'call');
  for (const row of newVoicemails)
    add(row.from, row.receivedAt, 'voicemail', { receivedAt: row.receivedAt, durationSeconds: row.durationSeconds, transcript: row.transcript || null });

  // Spoken to since: the owner called them, or picked up a later call.
  const spokenTo = (group) => calls.some((row) => (row.outgoing || row.answered) && callerDigits(row.from) === group.number && Date.parse(row.at) > Date.parse(group.last));
  const callBack = [...groups.values()]
    .filter((group) => !spokenTo(group))
    .sort((a, b) => Date.parse(b.last) - Date.parse(a.last))
    .map((group) => {
      const { who, detail, pitchId, status } = callers[group.number];
      return { who, detail, phone: phoneText(group.number), pitchId, status, ...group };
    });

  const unmatched = newVoicemails.filter((row) => !callers[callerDigits(row.from)]);
  const ids = [...newVoicemails, ...newMissed].map((row) => row.id);
  return {
    since: state.lastRunAt ?? null,
    until: exportedAt,
    callBack,
    // Callers with no open pitch whose voicemail is about a job: still to be checked against Gmail.
    jobCalls: unmatched.filter((row) => soundsLikeJob(row.transcript)).map(({ id, from, receivedAt, durationSeconds, transcript }) => ({ id, from, receivedAt, durationSeconds, transcript })),
    unmatchedWithoutTranscript: unmatched.filter((row) => !row.transcript).length,
    checked: { voicemails: newVoicemails.length, missedCalls: newMissed.length },
    nextState: { lastRunAt: exportedAt, reported: [...handled, ...ids].slice(-KEEP_HANDLED) },
  };
}
