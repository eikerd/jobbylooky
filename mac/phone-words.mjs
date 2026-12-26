// What a voicemail transcript says when it is about a job, and when it is a robocall.
// Shared by the voicemail sweep and the phone digest, so both call the same thing a job.

export const JOB_WORDS = /\b(position|role|opportunit\w*|resume|recruit\w*|developer|engineer|angular|front[- ]?end|full[- ]?stack|contract|w-?2|c2c|end client|requirement|interview|staffing|job)\b/i;

// Most voicemails here are loan robocalls that also say "opportunity"; they never reach Claude.
export const SPAM_WORDS = /\b(loan|financing|pre-?approv\w*|credit (card|score)|debt|apr|interest rate|monthly payment|car warranty|medicare)\b/i;

export const soundsLikeJob = (transcript) => JOB_WORDS.test(transcript ?? '') && !SPAM_WORDS.test(transcript ?? '');
