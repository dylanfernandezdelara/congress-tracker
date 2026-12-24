/**
 * Which Congress and session it is, from the clock. Plain ESM so ops scripts (Node 20) and the Worker share it.
 * A session starts at noon Eastern on January 3 (20th Amendment); a new Congress starts in odd years.
 */

/**
 * Days after a session starts during which the one before it is still ingested: its last votes post late, its bills
 * can still be signed, and they stay in the feed this long. Same length as VOTE_LOOKBACK_DAYS (feed-constants.ts).
 */
export const SESSION_OVERLAP_DAYS = 45;

/** @typedef {{ congress: number, session: number }} CongressSession */

/** @param {number} year @returns {Date} noon Eastern (standard time) on January 3 */
function january3(year) {
  return new Date(Date.UTC(year, 0, 3, 17));
}

/** @param {CongressSession} s @returns {Date} */
export function sessionStart(s) {
  return january3(1789 + (s.congress - 1) * 2 + (s.session - 1));
}

/** The moment a Congress ends and the next begins. @param {number} congress @returns {Date} */
export function congressEnd(congress) {
  return sessionStart({ congress: congress + 1, session: 1 });
}

/** @param {Date} [now] @returns {CongressSession} */
export function congressSessionAt(now = new Date()) {
  const calendarYear = now.getUTCFullYear();
  const year = now >= january3(calendarYear) ? calendarYear : calendarYear - 1;
  return { congress: Math.floor((year - 1789) / 2) + 1, session: year % 2 === 1 ? 1 : 2 };
}

/** @param {CongressSession} s @returns {CongressSession} */
export function previousSession(s) {
  return s.session === 1 ? { congress: s.congress - 1, session: 2 } : { congress: s.congress, session: 1 };
}

/** True for the first SESSION_OVERLAP_DAYS of a session. @param {CongressSession} s @param {Date} [now] */
export function isOpeningWindow(s, now = new Date()) {
  const ageMs = now.getTime() - sessionStart(s).getTime();
  return ageMs >= 0 && ageMs < SESSION_OVERLAP_DAYS * 86_400_000;
}

/**
 * Sessions to ingest, oldest first: the current one, preceded by the one it replaced while that still matters.
 * @param {Date} [now]
 * @returns {CongressSession[]}
 */
export function activeSessionsAt(now = new Date()) {
  const current = congressSessionAt(now);
  return isOpeningWindow(current, now) ? [previousSession(current), current] : [current];
}
