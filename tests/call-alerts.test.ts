import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCallers, callerDigits, firmName, roleName, signatureName } from '../mac/callers.mjs';
import { planDigest } from '../mac/digest.mjs';

const signature = `Hello,
This is *Jane* from *Acme Global*.
*Thanks and Regards*
*Jane Mary Roe*
*Sr Technical Recruiter*
*Acme Global Services*
Direct- 972 555 0125
Desk – (972) 555-0100 Ext. 260
jroe@acmeglobal.com
www.acmeglobal.com`;
const pitch = (over: Record<string, unknown> = {}) => ({
  id: 'mail-worker:a', from: 'jroe@acmeglobal.com', subject: 'Angular Developer - Dallas, TX', title: 'Angular Developer',
  company: 'Not stated', location: 'Dallas, TX', status: 'New', receivedAt: '2026-12-21T18:30:23.000Z', body: signature, ...over,
});

test('a caller is named from the signature their number sits in, with firm and role', () => {
  const callers = buildCallers([pitch()]);
  assert.equal(callers['9725550125'].who, 'Jane Mary Roe');
  assert.equal(callers['9725550125'].detail, 'Acme Global Services · Angular Developer, Dallas, TX');
  assert.equal(callers['9725550100'].who, 'Jane Mary Roe');
});

test('a name is never guessed from a title or firm line', () => {
  assert.equal(signatureName('Thanks\nTechnical Recruiter\nAcme Global\n972-555-0125', '9725550125'), '');
  assert.equal(buildCallers([pitch({ body: 'Technical Recruiter\nAcme Global Services\n972-555-0125' })])['9725550125'].who, 'Acme Global Services');
  assert.equal(signatureName('John Doe | Recruiter\n(972) 555-0125', '9725550125', 'x@y.com'), '');
  assert.equal(signatureName('Priya\nRecruiter\n(972) 555-0125', '9725550125', 'priya.k@y.com'), 'Priya');
});

test('the role is the job, not the whole subject line', () => {
  const subject = 'Excellent Opportunity - Angular Developer - Dallas, TX - Contract- W2';
  assert.equal(roleName({ title: subject, body: '*Job Title: Angular UI Developer *' }), 'Angular UI Developer');
  assert.equal(roleName({ title: subject, body: '' }), 'Angular Developer');
  assert.equal(roleName({ title: 'Front-End Engineer', body: '' }), 'Front-End Engineer');
  assert.equal(roleName({ title: 'Quick question', body: '' }), 'Quick question');
});

test('job boards and personal mailboxes are not a firm', () => {
  assert.equal(firmName('', 'a@gmail.com'), '');
  assert.equal(firmName('', 'x@user.dice.com'), '');
  assert.equal(firmName('', 'a@acmeglobal.com'), 'acmeglobal.com');
});

test('the newest open pitch wins, and a caller whose pitches were all passed is silent', () => {
  const newer = pitch({ id: 'b', title: 'React Lead', receivedAt: '2026-12-23T00:00:00.000Z' });
  assert.equal(buildCallers([pitch(), newer])['9725550125'].pitchId, 'b');
  assert.equal(buildCallers([pitch(), { ...newer, status: 'Passed' }])['9725550125'].pitchId, 'mail-worker:a');
  assert.deepEqual(buildCallers([pitch({ status: 'Passed' })]), {});
});

test('two senders on one number are a switchboard: the firm is named, not a person', () => {
  const other = pitch({ id: 'b', from: 'bob@acmeglobal.com', receivedAt: '2026-12-22T00:00:00.000Z' });
  assert.equal(buildCallers([pitch(), other])['9725550100'].who, 'Acme Global Services');
});

test("the owner's own number is left out: configured, quoted in an answer, or seen across firms", () => {
  const own = `${signature}\nOwner 214-555-0199`;
  assert.equal(buildCallers([pitch({ body: own })], { ownNumbers: ['+1 214 555 0199'] })['2145550199'], undefined);
  const answer = pitch({ subject: 'RE: Angular', body: `${signature}\nFrom: owner\nSent: today\nCall me 214-555-0199` });
  assert.deepEqual(Object.keys(buildCallers([answer])), ['9725550100', '9725550125']);
  const firms = ['a.com', 'b.com', 'c.com'].map((domain, at) => pitch({ id: domain, from: `x@${domain}`, body: 'Ring 214-555-0199', status: at ? 'Passed' : 'New' }));
  assert.deepEqual(buildCallers(firms), {});
});

test('a foreign number is never read as a US one', () => {
  assert.equal(callerDigits('+4520123456'), '');
  assert.equal(callerDigits('+19725550125'), '9725550125');
  assert.equal(callerDigits('Unknown'), '');
});

test('a job id in a link, a foreign number and a filler number are not callers', () => {
  const body = 'Angular Developer\nView\nhttps://www.linkedin.com/comm/jobs/view/4449796752/?x=1\nOnly WhatsApp: +91 7668704797\nmobile: +1 9999999999';
  assert.deepEqual(buildCallers([pitch({ body })]), {});
  // Some write a US number with a bare plus; the link beside a number does not hide it.
  assert.deepEqual(Object.keys(buildCallers([pitch({ body: '+972-555-0125 <https://acme.com/4449796752>' })])), ['9725550125']);
});

test('headings and text above the sign-off are never a name', () => {
  assert.equal(signatureName('Soft Skills\nClear writing.\nThanks and Regards,\nJaneRoe | Recruiter\nP: (972) 555-0125', '9725550125'), '');
  assert.equal(signatureName('Green Field\nClear writing.\nRegards,\nRecruiter\n972-555-0125', '9725550125'), '');
  assert.equal(signatureName('Required Qualifications\nContact No : 972-555-0125', '9725550125'), '');
  assert.equal(signatureName('Regards\nKavita ,\nNumber: 9725550125', '9725550125', 'kavita@y.com'), 'Kavita');
});

const callers = buildCallers([pitch()]);
const voicemail = (id: string, receivedAt: string, over = {}) => ({ id, from: '+19725550125', receivedAt, durationSeconds: 4, transcript: null, ...over });
const call = (id: string, at: string, over = {}) => ({ id, from: '+19725550125', at, answered: false, outgoing: false, ...over });
const exportedAt = '2026-12-22T18:05:00Z';
const state = { lastRunAt: '2026-12-21T18:57:00Z', reported: [] };

test('voicemails with no transcript from a known recruiter are reported, with their missed calls', () => {
  const plan = planDigest({ exportedAt, callers, state, voicemails: [voicemail('v1', '2026-12-22T15:00:00Z'), voicemail('v2', '2026-12-22T16:00:00Z')], calls: [call('c1', '2026-12-22T15:00:00Z')] });
  assert.equal(plan.callBack.length, 1);
  assert.equal(plan.callBack[0].who, 'Jane Mary Roe');
  assert.equal(plan.callBack[0].voicemails.length, 2);
  assert.equal(plan.callBack[0].missedCalls, 1);
  assert.deepEqual(plan.jobCalls, []);
});

test('nobody is listed whom the owner has since spoken to', () => {
  const missed = call('c1', '2026-12-22T15:00:00Z');
  const run = (later: object) => planDigest({ exportedAt, callers, state, voicemails: [], calls: [missed, later as never] }).callBack.length;
  assert.equal(run(call('c2', '2026-12-22T16:00:00Z', { outgoing: true })), 0);
  assert.equal(run(call('c2', '2026-12-22T16:00:00Z', { answered: true })), 0);
  assert.equal(run(call('c2', '2026-12-22T14:00:00Z', { answered: true })), 1);
});

test('loan spam and unknown numbers stay out; a job voicemail from a stranger is still checked', () => {
  const from = '+12145550111';
  const plan = planDigest({ exportedAt, callers, state, calls: [call('c1', '2026-12-22T15:00:00Z', { from })], voicemails: [
    voicemail('loan', '2026-12-22T15:00:00Z', { from, transcript: 'You are pre-approved, a great loan opportunity' }),
    voicemail('job', '2026-12-22T15:01:00Z', { from, transcript: 'Calling about an Angular role' }),
    voicemail('blank', '2026-12-22T15:02:00Z', { from }),
  ] });
  assert.deepEqual(plan.callBack, []);
  assert.deepEqual(plan.jobCalls.map((row: { id: string }) => row.id), ['job']);
  assert.equal(plan.unmatchedWithoutTranscript, 1);
});

test('a voicemail left between the export and the digest is reported next time, once', () => {
  const late = voicemail('late', '2026-12-22T18:30:00Z');
  const first = planDigest({ exportedAt, callers, state, voicemails: [] });
  assert.equal(first.nextState.lastRunAt, exportedAt);
  const next = { callers, voicemails: [late], exportedAt: '2026-12-23T18:05:00Z' };
  const second = planDigest({ ...next, state: first.nextState });
  assert.equal(second.callBack.length, 1);
  assert.equal(planDigest({ ...next, exportedAt: '2026-12-24T18:05:00Z', state: second.nextState }).callBack.length, 0);
});
