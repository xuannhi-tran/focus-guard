/*
 * Pure scoring logic for Focus Guard (specs 01 and 02). No Forge APIs in here,
 * only plain data in and plain data out, so the rules are easy to read and test.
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
 * Turn issues (with `histories` attached) into a flat event list for ALL
 * authors. One changelog history entry = one event, no matter how many fields
 * it changed. No author filtering happens here.
 *
 * Each event: { date, hour, time, context, authorAccountId }
 *
 * @param {object} input
 * @param {Array}  input.issues     Jira issues, each with `histories` (changelog entries)
 * @param {Date}   input.cutoff     only events created at or after this instant count
 * @param {string} input.rangeStart first allowed day, YYYY-MM-DD
 * @param {string} input.rangeEnd   last allowed day (today), YYYY-MM-DD
 */
export const collectEvents = ({ issues, cutoff, rangeStart, rangeEnd }) => {
  const events = [];
  for (const issue of issues) {
    const context = contextOf(issue);
    for (const history of issue.histories || []) {
      if (!history.author || !history.author.accountId) {
        continue;
      }
      const created = new Date(history.created);
      if (Number.isNaN(created.getTime()) || created < cutoff) {
        continue;
      }
      // Jira returns `created` with the viewer's UTC offset (for example
      // 2026-11-28T09:15:00.000+0700), so characters 0-9 are already the
      // viewer's local calendar day and characters 11-12 the local hour.
      const text = String(history.created);
      const date = text.slice(0, 10);
      if (date < rangeStart || date > rangeEnd) {
        continue;
      }
      events.push({
        date,
        hour: Number(text.slice(11, 13)),
        time: created.getTime(),
        context,
        authorAccountId: history.author.accountId,
      });
    }
  }
  return events;
};

/**
 * The single shared scoring path: one author's events plus a week range in,
 * `{ days, totals }` out. Used for the viewer's weeks AND for every team member.
 *
 * Per-day score = min(100, switches * 10 + max(0, contexts - 1) * 15).
 * Week score    = rounded average of the daily scores (empty days count as 0).
 * No events in the range gives `days: []` and zero totals.
 */
export const scoreWeek = ({ events, weekStart, weekEnd }) => {
  const result = { days: [], totals: { switches: 0, lostMinutes: 0, score: 0 } };

  // Only events inside the week range are scored.
  const weekEvents = events.filter((e) => e.date >= weekStart && e.date <= weekEnd);
  if (weekEvents.length === 0) {
    return result;
  }

  // Group events by day.
  const eventsByDate = new Map();
  for (const event of weekEvents) {
    if (!eventsByDate.has(event.date)) {
      eventsByDate.set(event.date, []);
    }
    eventsByDate.get(event.date).push(event);
  }

  // Per-day numbers. Every day of the week is included; a day with no events
  // scores 0 (which pulls the weekly average down, by design).
  result.days = listDates(weekStart, weekEnd).map((date) => {
    const dayEvents = [...(eventsByDate.get(date) || [])].sort((a, b) => a.time - b.time);

    // A switch = two consecutive events (same day) with different contexts.
    let switches = 0;
    for (let i = 1; i < dayEvents.length; i += 1) {
      if (dayEvents[i].context !== dayEvents[i - 1].context) {
        switches += 1;
      }
    }

    // Distinct context keys touched that day.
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

  const switches = result.days.reduce((sum, d) => sum + d.switches, 0);
  const lostMinutes = result.days.reduce((sum, d) => sum + d.lostMinutes, 0);
  const score = Math.round(result.days.reduce((sum, d) => sum + d.score, 0) / result.days.length);
  result.totals = { switches, lostMinutes, score };

  return result;
};

/**
 * Team aggregates for one week.
 *
 * PRIVACY: the returned object only holds team-wide numbers. Account ids are
 * used for grouping inside this function and are never part of the result.
 */
const buildTeamSummary = ({ events, weekStart, weekEnd }) => {
  // Group this week's events by author.
  const byAuthor = new Map();
  for (const event of events) {
    if (!byAuthor.has(event.authorAccountId)) {
      byAuthor.set(event.authorAccountId, []);
    }
    byAuthor.get(event.authorAccountId).push(event);
  }

  const bandCounts = { high: 0, moderate: 0, low: 0 };
  const switchesByDate = new Map();
  let scoreSum = 0;
  let totalSwitches = 0;
  let totalLostMinutes = 0;

  for (const authorEvents of byAuthor.values()) {
    const { days, totals } = scoreWeek({ events: authorEvents, weekStart, weekEnd });
    scoreSum += totals.score;
    totalSwitches += totals.switches;
    totalLostMinutes += totals.lostMinutes;
    if (totals.score >= 60) bandCounts.high += 1;
    else if (totals.score >= 30) bandCounts.moderate += 1;
    else bandCounts.low += 1;
    for (const day of days) {
      switchesByDate.set(day.date, (switchesByDate.get(day.date) || 0) + day.switches);
    }
  }

  // Busiest day = most switches across the team (earliest date wins a tie).
  // Stays null when nobody switched context at all.
  let busiestDay = null;
  let busiestSwitches = 0;
  for (const [date, count] of [...switchesByDate.entries()].sort()) {
    if (count > busiestSwitches) {
      busiestDay = date;
      busiestSwitches = count;
    }
  }

  const memberCount = byAuthor.size;
  return {
    memberCount,
    averageScore: memberCount === 0 ? 0 : Math.round(scoreSum / memberCount),
    totalSwitches,
    totalLostMinutes,
    bandCounts,
    busiestDay,
  };
};

// Focus-block rules: 2-hour windows starting on the hour, 08:00 to 16:00
// (so the last window is 16:00-18:00).
const BLOCK_FIRST_START = 8;
const BLOCK_LAST_START = 16;
const BLOCK_LENGTH_HOURS = 2;
const MIN_EVENTS_FOR_BLOCKS = 5;
const DEFAULT_BLOCKS = [
  { start: '09:00', end: '11:00' },
  { start: '14:00', end: '16:00' },
];

const formatHour = (hour) => `${String(hour).padStart(2, '0')}:00`;

/**
 * Suggest the two quietest, non-overlapping 2-hour windows from the viewer's
 * own events. Falls back to fixed defaults when there is too little data.
 */
const buildFocusBlocks = (events) => {
  if (events.length < MIN_EVENTS_FOR_BLOCKS) {
    return { blocks: DEFAULT_BLOCKS.map((b) => ({ ...b })), basedOnData: false };
  }

  // Score every candidate window by how many events fall inside it.
  const windows = [];
  for (let start = BLOCK_FIRST_START; start <= BLOCK_LAST_START; start += 1) {
    const count = events.filter((e) => e.hour >= start && e.hour < start + BLOCK_LENGTH_HOURS).length;
    windows.push({ start, events: count });
  }

  // Quietest first (earlier start wins a tie); greedily keep non-overlapping ones.
  windows.sort((a, b) => a.events - b.events || a.start - b.start);
  const picked = [];
  for (const w of windows) {
    if (picked.every((p) => Math.abs(p.start - w.start) >= BLOCK_LENGTH_HOURS)) {
      picked.push(w);
    }
    if (picked.length === 2) break;
  }

  // Show them in time order.
  picked.sort((a, b) => a.start - b.start);
  return {
    blocks: picked.map((w) => ({
      start: formatHour(w.start),
      end: formatHour(w.start + BLOCK_LENGTH_HOURS),
      events: w.events,
    })),
    basedOnData: true,
  };
};

/**
 * Spec 05: per-team aggregates for the viewer's Teamwork Graph teams.
 *
 * Reuses buildTeamSummary, but only on events written by that team's members.
 * PRIVACY: account ids are used to filter and are NOT part of the result.
 * Returns null when the graph gave us nothing, so the gadget can say so.
 */
const buildTeamGraph = ({ graph, events, weekStart, weekEnd }) => {
  if (!graph || (graph.teams.length === 0 && graph.goals.count === 0)) {
    return null;
  }
  const teams = graph.teams.map((team) => {
    const members = new Set(team.memberAccountIds);
    const summary = buildTeamSummary({
      events: events.filter((e) => members.has(e.authorAccountId)),
      weekStart,
      weekEnd,
    });
    return {
      name: team.name,
      memberCount: summary.memberCount,
      averageScore: summary.averageScore,
      totalSwitches: summary.totalSwitches,
      totalLostMinutes: summary.totalLostMinutes,
      bandCounts: summary.bandCounts,
    };
  });
  return { teams, goals: { count: graph.goals.count, titles: graph.goals.titles } };
};

/**
 * Build the whole overview from the 14-day issue list.
 *
 * @param {object} input
 * @param {string} input.accountId   viewing user's accountId
 * @param {string} input.displayName viewing user's display name
 * @param {Array}  input.issues      Jira issues with `histories` attached
 * @param {string} input.weekStart   first day of THIS week, YYYY-MM-DD
 * @param {string} input.weekEnd     last day of this week (today), YYYY-MM-DD
 * @param {Date}   input.cutoff      events before this instant are ignored (now - 14 days)
 * @param {object} [input.graph]     optional Teamwork Graph data (spec 05):
 *                                   { teams: [{ name, memberAccountIds }], goals: { count, titles } }
 */
export const buildFocusOverview = ({ accountId, displayName, issues, weekStart, weekEnd, cutoff, graph }) => {
  const lastWeekStart = shiftIsoDate(weekStart, -7);
  const lastWeekEnd = shiftIsoDate(weekStart, -1);

  // Events of ALL authors over the full 14 days, then split by date.
  const allEvents = collectEvents({ issues, cutoff, rangeStart: lastWeekStart, rangeEnd: weekEnd });
  const thisWeekEvents = allEvents.filter((e) => e.date >= weekStart);
  const myEvents = allEvents.filter((e) => e.authorAccountId === accountId);
  const myLastWeek = myEvents.filter((e) => e.date < weekStart);

  const mine = scoreWeek({ events: myEvents, weekStart, weekEnd });
  const last = scoreWeek({ events: myLastWeek, weekStart: lastWeekStart, weekEnd: lastWeekEnd });
  const focus = buildFocusBlocks(myEvents);

  return {
    me: { user: { displayName }, weekStart, weekEnd, days: mine.days, totals: mine.totals },
    meLastWeek: {
      score: last.totals.score,
      switches: last.totals.switches,
      lostMinutes: last.totals.lostMinutes,
      // A score of 0 alone is ambiguous, so say explicitly whether there was any activity.
      hasData: myLastWeek.length > 0,
    },
    team: buildTeamSummary({ events: thisWeekEvents, weekStart, weekEnd }),
    focusBlocks: { blocks: focus.blocks, basedOnData: focus.basedOnData },
    teamGraph: buildTeamGraph({ graph, events: thisWeekEvents, weekStart, weekEnd }),
  };
};
