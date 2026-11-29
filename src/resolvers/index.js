import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { buildFocusOverview, isoDateInTimeZone, shiftIsoDate } from './focus';
import { fetchTeamworkGraph } from './teamworkGraph';

/*
 * Backend for the Focus Guard dashboard gadget.
 *
 * A "resolver" is a set of named functions that the UI Kit frontend can call
 * with `invoke('<name>')` from @forge/bridge. Forge runs them in a serverless
 * Node.js function and returns whatever they return to the frontend as JSON.
 */
const resolver = new Resolver();

// How far back we look, in days. The JQL below and the day window both use it.
const WINDOW_DAYS = 14;

// Length of one "week" in the overview (this week vs last week).
const WEEK_DAYS = 7;

// Longest we wait for the Teamwork Graph before showing the gadget without it.
const GRAPH_TIMEOUT_MS = 8000;

// Page size for the issue search (the maximum the spec asks for).
const SEARCH_PAGE_SIZE = 100;

// Safety valve: never walk more than this many search pages in one call, so a
// very busy site cannot make the function time out.
const MAX_SEARCH_PAGES = 10;

/**
 * Small helper: call a Jira REST endpoint AS THE VIEWING USER and parse JSON.
 *
 * `api.asUser()` means Jira applies the logged-in user's own permissions to the
 * request, so a user can only ever read issues they are allowed to see. This is
 * the authorization check the spec relies on: nobody sees anyone else's data.
 *
 * Throws an Error with a short message when Jira answers with a non-2xx status.
 */
const requestJiraAsUser = async (path, options = {}) => {
  const response = await api.asUser().requestJira(path, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  if (!response.ok) {
    // Log the full body for `forge logs`, but only return a short message.
    const body = await response.text();
    console.error(`Jira request failed: ${response.status} ${path}`, body);
    throw new Error(`Jira API returned ${response.status} ${response.statusText}`.trim());
  }

  return response.json();
};

/**
 * Search every issue updated in the last 14 days, including its changelog.
 *
 * Note: the enhanced search endpoint (POST /rest/api/3/search/jql) paginates
 * with `nextPageToken` rather than `startAt` (Atlassian removed `startAt` from
 * this endpoint), so we follow the token until Jira says there are no more pages.
 */
const searchRecentIssues = async () => {
  const issues = [];
  let nextPageToken;

  for (let page = 0; page < MAX_SEARCH_PAGES; page += 1) {
    const result = await requestJiraAsUser(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: JSON.stringify({
        jql: `updated >= -${WINDOW_DAYS}d ORDER BY updated DESC`,
        maxResults: SEARCH_PAGE_SIZE,
        fields: ['key', 'summary', 'status', 'assignee', 'project', 'parent'],
        expand: 'changelog',
        ...(nextPageToken ? { nextPageToken } : {}),
      }),
    });

    issues.push(...(result.issues || []));

    // No token (or isLast) means we have reached the final page.
    if (!result.nextPageToken || result.isLast) {
      break;
    }
    nextPageToken = result.nextPageToken;
  }

  return issues;
};

/**
 * The changelog embedded in search results can be truncated for issues with a
 * long history. When that happens, fetch the full changelog from the dedicated
 * endpoint so we do not miss any of the user's events.
 */
const getFullHistories = async (issue) => {
  const changelog = issue.changelog || {};
  const embedded = changelog.histories || [];

  if (typeof changelog.total !== 'number' || changelog.total <= embedded.length) {
    return embedded;
  }

  const histories = [];
  let startAt = 0;
  // The changelog endpoint DOES use startAt/maxResults pagination.
  for (;;) {
    const page = await requestJiraAsUser(
      route`/rest/api/3/issue/${issue.key}/changelog?startAt=${startAt}&maxResults=100`
    );
    const values = page.values || [];
    histories.push(...values);
    startAt += values.length;
    if (page.isLast || values.length === 0 || startAt >= page.total) {
      break;
    }
  }
  return histories;
};

/**
 * getFocusOverview: everything the gadget shows, from ONE 14-day fetch:
 *   me          the viewer's own week (same shape as spec 01)
 *   meLastWeek  the viewer's previous week, for the comparison
 *   team        team-wide aggregates only (never per-person data)
 *   focusBlocks two suggested 2-hour blocks + whether they came from data
 * Read-only. See focus.js for the scoring rules.
 *
 * Runs as the viewing user, so team numbers only cover issues the viewer can see.
 * Never throws: on failure it returns `{ error: <short message> }` so the
 * gadget can display the problem instead of crashing.
 */
resolver.define('getFocusOverview', async () => {
  try {
    // 1. Who is looking at the gadget? We need their accountId to pick out
    //    their own events, and their time zone to define "today".
    const me = await requestJiraAsUser(route`/rest/api/3/myself`);

    // "This week" is the 7 calendar days ending today (viewer's time zone);
    // "last week" is the 7 days before that. Together: the 14-day window.
    const now = new Date();
    const weekEnd = isoDateInTimeZone(now, me.timeZone);
    const weekStart = shiftIsoDate(weekEnd, -(WEEK_DAYS - 1));
    const cutoff = new Date(now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);

    // 1b. Start the Teamwork Graph calls now so they run while Jira is searched.
    //     This promise never rejects: any graph problem becomes `null`, and the
    //     rest of the overview is returned unchanged (spec 05).
    //     It also gives up after GRAPH_TIMEOUT_MS so a slow graph can never push
    //     the function past Forge's 25 second limit.
    const graphPromise = Promise.race([
      fetchTeamworkGraph(me.accountId),
      new Promise((resolve) => setTimeout(() => resolve(null), GRAPH_TIMEOUT_MS)),
    ]).catch((error) => {
      console.error('Teamwork Graph unavailable', error);
      return null;
    });

    // 2. Issues updated in the window, each with its full changelog.
    const issues = await searchRecentIssues();
    for (const issue of issues) {
      issue.histories = await getFullHistories(issue);
    }

    // 3-8. Pure computation, kept in a separate module so it is easy to read.
    return buildFocusOverview({
      accountId: me.accountId,
      displayName: me.displayName,
      issues,
      weekStart,
      weekEnd,
      cutoff,
      graph: await graphPromise,
    });
  } catch (error) {
    console.error('getFocusOverview failed', error);
    return { error: error.message || 'Could not load your Jira activity.' };
  }
});

export const handler = resolver.getDefinitions();
