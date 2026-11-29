/*
 * Pure scoring logic for "My Focus" (spec 01). No Forge APIs in here, only
 * plain data in and plain data out, so the rules are easy to read and test.
 */

// Estimated minutes of focus lost per context switch. This is the UC Irvine
// average, NOT something we measure. The UI must always call it an estimate.
export const MINUTES_LOST_PER_SWITCH = 23;

/**
 * Format a Date as YYYY-MM-DD in the given IANA time zone (e.g. "Asia/Ho_Chi_Minh").
 * Falls back to UTC when the zone is missing or unknown.
 */
export const isoDateInTimeZone = (date, timeZone) => {
  try {
    // The 'en-CA' locale formats dates as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
};

/** Add (or subtract) whole days to a YYYY-MM-DD string. */
export const shiftIsoDate = (isoDate, days) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Every YYYY-MM-DD from start to end, inclusive, oldest first. */
const listDates = (start, end) => {
  const dates = [];
  for (let d = start; d <= end; d = shiftIsoDate(d, 1)) {
    dates.push(d);
  }
  return dates;
};

/**
 * The "context" of an issue is its epic: the parent issue's key when the issue
 * has a parent, otherwise the project key.
 */
const contextOf = (issue) => {
  const fields = issue.fields || {};
  if (fields.parent && fields.parent.key) {
    return fields.parent.key;
  }
  return fields.project ? fields.project.key : issue.key;
};

/**
 * Turn issues (with `histories` attached) into the weekly focus result.
 *
 * @param {object} input
 * @param {string} input.accountId   viewing user's accountId
 * @param {string} input.displayName viewing user's display name
 * @param {Array}  input.issues      Jira issues, each with `histories` (changelog entries)
 * @param {string} input.weekStart   first day of the week, YYYY-MM-DD
 * @param {string} input.weekEnd     last day of the week (today), YYYY-MM-DD
 * @param {Date}   input.cutoff      only events created at or after this instant count
 */
export const buildWeeklyFocus = ({ accountId, displayName, issues, weekStart, weekEnd, cutoff }) => {
  // Step 3: collect events. One changelog history entry = one event, no matter
  // how many fields it changed. Keep only the viewing user's own entries that
  // fall inside the window.
  const events = [];
  for (const issue of issues) {
    const context = contextOf(issue);
    for (const history of issue.histories || []) {
      if (!history.author || history.author.accountId !== accountId) {
        continue;
      }
      const created = new Date(history.created);
      if (Number.isNaN(created.getTime()) || created < cutoff) {
        continue;
      }
      // Step 5: the day is the date part of `created`. Jira returns it with the
      // user's UTC offset (e.g. 2026-11-28T09:15:00.000+0700), so the first 10
      // characters are already the user's local calendar day.
      const date = String(history.created).slice(0, 10);
      if (date < weekStart || date > weekEnd) {
        continue;
      }
      events.push({ date, time: created.getTime(), context });
    }
  }

  const result = {
    user: { displayName },
    weekStart,
    weekEnd,
    days: [],
    totals: { switches: 0, lostMinutes: 0, score: 0 },
  };

  // No activity at all: an empty result, not an error.
  if (events.length === 0) {
    return result;
  }

  // Group events by day.
  const eventsByDate = new Map();
  for (const event of events) {
    if (!eventsByDate.has(event.date)) {
      eventsByDate.set(event.date, []);
    }
    eventsByDate.get(event.date).push(event);
  }

  // Steps 5-6: per-day numbers. Every day of the week is included; a day with
  // no events scores 0 (which pulls the weekly average down, by design).
  result.days = listDates(weekStart, weekEnd).map((date) => {
    const dayEvents = (eventsByDate.get(date) || []).sort((a, b) => a.time - b.time);

    // A switch = two consecutive events (same day) with different contexts.
    let switches = 0;
    for (let i = 1; i < dayEvents.length; i += 1) {
      if (dayEvents[i].context !== dayEvents[i - 1].context) {
        switches += 1;
      }
    }

    // Distinct context keys touched that day (kept as a list so the UI can
    // show them later; the gadget currently displays only the count).
    const contexts = [...new Set(dayEvents.map((e) => e.context))];
    const score = Math.min(100, switches * 10 + Math.max(0, contexts.length - 1) * 15);

    return {
      date,
      contexts,
      switches,
      lostMinutes: switches * MINUTES_LOST_PER_SWITCH,
      score,
    };
  });

  // Step 7: week totals. The score is the rounded average of the daily scores.
  const switches = result.days.reduce((sum, d) => sum + d.switches, 0);
  const lostMinutes = result.days.reduce((sum, d) => sum + d.lostMinutes, 0);
  const score = Math.round(result.days.reduce((sum, d) => sum + d.score, 0) / result.days.length);
  result.totals = { switches, lostMinutes, score };

  return result;
};
