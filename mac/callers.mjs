// Who a phone number belongs to, worked out from the job emails Jobbylooky holds. Pure: the
// network, files and launchd live in caller-book.mjs.
//
// The mail log stores a sender's address but not their display name, so the person's name is
// read from the signature their number sits in.

import { phoneNumbers } from '../server/voicemails.mjs';

const PERSONAL_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com']);
/** Job boards that send on a recruiter's behalf: the domain is not the recruiter's firm. */
const RELAY_DOMAINS = /(^|\.)(dice|indeed|indeedemail|linkedin|ziprecruiter|monster|careerbuilder|glassdoor)\.com$/;
/** Words that make a capitalised line a title, firm, place or sign-off, not a person's name. */
const NOT_A_NAME = /\b(recruit\w*|technical|talent|acquisition|manager|lead|senior|sr|jr|executive|specialist|consultant|director|president|associate|partner|account|delivery|sales|resource\w*|human|hr|staffing|services?|solutions?|systems?|tech\w*|global|group|inc|llc|ltd|corp\w*|company|consulting|software|digital|infotech|it|usa|india|thanks|thank|regards|best|warm|sincerely|kind|hello|hi|dear|greetings|direct|desk|phone|mobile|cell|office|email|fax|ext|suite|street|road|drive|avenue|blvd|dallas|texas|developer|engineer|angular|contract|remote|onsite|hybrid|job|title|location|duration|position|requirements?|please|unsubscribe|equal|opportunity|employer|certified|minority|business|enterprise|skills?|qualifications?|candidates?|required|preferred|ideal|contact|number|only|whatsapp|full|time|intern|application|engineering|linkedin)\b/i;
/** Ends the letter and starts the signature. */
const SIGN_OFF = /\b(regards|thanks|thank you|sincerely)\b/i;

/**
 * A number quoted by this many unrelated firms is not one recruiter's. In practice it is the
 * owner's own, quoted back from their replies, or a job board's hotline.
 */
const TOO_MANY_FIRMS = 3;

/** A caller ID as 10 digits, or ''. An explicit country code other than +1 is never a US number. */
export function callerDigits(value) {
  const text = String(value ?? '').trim();
  const digits = text.replace(/\D/g, '');
  if (text.startsWith('+') && !/^1\d{10}$/.test(digits)) return '';
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return /^[2-9]\d{9}$/.test(ten) ? ten : '';
}

/** The US numbers a person wrote. A LinkedIn job id inside a link has ten digits too. */
function writtenNumbers(text) {
  const written = String(text ?? '')
    .replace(/https?:\/\/[^\s<>"')\]]+/gi, ' ')
    .replace(/\+(\d{1,3})[\s.-]*\(?[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, (whole, country) => (country === '1' ? whole : ' '));
  // 999-999-9999 is a form filled in to get past it.
  return phoneNumbers(written).filter((ten) => !/^(\d)\1{9}$/.test(ten));
}

export const phoneText = (ten) => `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;

const senderEmail = (from) => String(from ?? '').match(/[^\s<>"']+@[a-z0-9.-]+[a-z0-9]/i)?.[0].toLowerCase() ?? '';
const senderName = (from) => String(from ?? '').replace(/<[^>]*>/g, '').replace(/["']/g, '').trim();
const squash = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (value) => String(value ?? '').replace(/[*_|]+/g, ' ').replace(/\s+/g, ' ').trim();
const clip = (value, length) => (value.length > length ? `${value.slice(0, length - 1).trimEnd()}…` : value);

/** An answer's own text, without the older mail quoted under it (which has the owner's number). */
function ownText(row) {
  const body = String(row.body ?? '');
  if (!row.respondsTo && !/^\s*re:/i.test(row.subject ?? '')) return body;
  const quote = body.search(/^\s*(?:>|\*?From:\*?\s|On .{5,120}\bwrote:|-{2,}\s*Original Message)/im);
  return quote > 0 ? body.slice(0, quote) : body;
}

function looksLikeName(line) {
  const words = line.replace(/[\s,.]+$/, '').split(' ');
  return words.length >= 1 && words.length <= 4 && line.length <= 40 && !NOT_A_NAME.test(line) &&
    words.every((word) => /^\p{Lu}[\p{L}.'’-]*$/u.test(word));
}

/** Whether an address such as apsingh@ could be this person's: it carries one of their names. */
const fitsAddress = (line, email) => {
  const local = squash(email.split('@')[0] ?? '');
  return line.split(' ').some((word) => squash(word).length >= 3 && local.includes(squash(word)));
};

/** The person whose signature a number sits in, or '' rather than a guess. */
export function signatureName(body, ten, email = '') {
  const lines = String(body ?? '').split('\n').map(clean).filter(Boolean);
  for (let at = 0; at < lines.length; at++) {
    if (!writtenNumbers(lines[at]).includes(ten)) continue;
    const near = lines.slice(Math.max(0, at - 8), at).reverse();
    const signOff = near.findIndex((line) => SIGN_OFF.test(line));
    const above = signOff < 0 ? near : near.slice(0, signOff);
    // "Jane Roe | Recruiter | 555…" on the number's own line comes first.
    const beside = lines[at].split(/\s[-–,]\s|[,:]/).map(clean);
    const names = [...beside, ...above].filter(looksLikeName).map((line) => line.replace(/[\s,.]+$/, ''));
    const best = names.find((line) => fitsAddress(line, email)) ?? names.find((line) => line.includes(' '));
    if (best) return best;
  }
  return '';
}

/** The recruiter's firm as they write it ("Acme Global Services"), else their mail domain. */
export function firmName(body, email) {
  const domain = email.split('@')[1] ?? '';
  if (!domain || PERSONAL_DOMAINS.has(domain) || RELAY_DOMAINS.test(domain)) return '';
  const stem = squash(domain.split('.').at(-2) ?? '');
  const written = String(body ?? '').split('\n').map(clean).filter((line) =>
    line.length <= 50 && line.split(' ').length <= 6 && !/[@:]|www\.|https?/i.test(line) &&
    /^\p{Lu}/u.test(line) && stem.length >= 4 && squash(line).startsWith(stem));
  return written.at(-1)?.replace(/[,.]+$/, '') ?? domain;
}

const ROLE_WORD = /\b(developer|engineer|architect|lead|programmer|designer|manager|analyst|consultant|administrator|specialist|tester)\b/i;

/**
 * The job's name, short enough for an alert. The server's title is the whole subject line when the
 * email bolds its "Job Title:" label, so that field is read again without the markup, and a
 * subject such as "Great Opportunity - Angular Developer - Dallas, TX" gives its role part.
 */
export function roleName(row) {
  const field = String(row.body ?? '').split('\n').map(clean).map((line) => /^(?:job title|position|role|title)\s*:\s*(.{3,80})$/i.exec(line)?.[1]).find(Boolean);
  if (field) return field;
  const title = clean(row.title).replace(/^(?:re|fwd?):\s*/i, '');
  return title.split(/\s+[-–|:]+\s+|\s*[|:]\s*/).find((part) => ROLE_WORD.test(part)) ?? title;
}

/**
 * Every number in a pitch the owner has not passed, with who it is and what they called about.
 * A number in several pitches keeps the newest. `ownNumbers` are the owner's, never callers.
 */
export function buildCallers(opportunities, { ownNumbers = [] } = {}) {
  const own = new Set(ownNumbers.map(callerDigits).filter(Boolean));
  const byNumber = new Map();
  // Passed pitches still count towards "too many firms": they say whose number it is not.
  for (const row of opportunities)
    for (const ten of writtenNumbers(ownText(row)))
      if (!own.has(ten)) byNumber.set(ten, [...(byNumber.get(ten) ?? []), row]);

  const callers = {};
  for (const [ten, rows] of [...byNumber].sort(([a], [b]) => a.localeCompare(b))) {
    const firms = new Set(rows.map((row) => senderEmail(row.from).split('@')[1]).filter(Boolean));
    if (firms.size >= TOO_MANY_FIRMS) continue;
    const open = rows.filter((row) => row.status !== 'Passed').sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    if (!open.length) continue;
    const [row] = open;
    const email = senderEmail(row.from);
    const body = ownText(row);
    const firm = clip(firmName(body, email), 50);
    // Two people sharing one number is a switchboard: naming either would be a guess.
    const senders = new Set(open.map((other) => senderEmail(other.from)).filter(Boolean));
    const name = senders.size > 1 ? '' : signatureName(body, ten, email) || (senderName(row.from).includes('@') ? '' : clean(senderName(row.from)));
    const title = roleName(row);
    const place = /not stated|unknown|unclear/i.test(row.location ?? '') ? '' : clean(row.location);
    const role = clip(title, 70) + (place && place.length <= 30 && !title.toLowerCase().includes(place.toLowerCase()) ? `, ${place}` : '');
    const client = /^not stated$/i.test(row.company ?? '') ? '' : clip(clean(row.company), 40);
    callers[ten] = {
      number: ten,
      who: name || firm || phoneText(ten),
      name,
      firm,
      role,
      detail: [name ? firm : '', role, client && squash(client) !== squash(firm) ? `for ${client}` : ''].filter(Boolean).join(' · '),
      pitchId: row.id,
      status: row.status,
      pitches: open.length,
    };
  }
  return callers;
}
