# Focus Guard — Spec 01: My Focus (weekly data + fragmentation score)

Hand this file to Claude. It implements the first real feature of Focus Guard on top of the hello-world template already in this repo. Work in the repo folder `focus-guard` on the laptop. Do not change anything outside the tasks below.

## 1. Goal

Replace the hello-world gadget with **My Focus**: when the logged-in user opens the Focus Guard dashboard gadget, it reads that user's own Jira activity for the last 7 days, computes a fragmentation score, and shows it. Read-only. No team view, no suggestions, no scheduled trigger yet (those are later specs).

## 2. What already exists (read these files first)

- `manifest.yml` — module key `focus-guard-dashboard-gadget-ui-kit-2-hello-world-gadget`, resource `src/frontend/index.jsx`, resolver function `resolver` (handler `index.handler`), runtime `nodejs24.x`. No `permissions` block yet.
- `src/frontend/index.jsx` — `Edit` component (a config form with a `Value` field) and `View` component (shows the Value + calls `invoke('getText', ...)`).
- `src/index.js` — re-exports `handler` from `./resolvers` (read `src/resolvers/index.js` for the existing `getText` resolver).
- `package.json` — `@forge/react` 12.6.0-next.2, `@forge/resolver` 2.0.2, `react` ^18.2.0. Do not add dependencies.

## 3. Task A — Manifest: request read-only Jira scopes

Add a `permissions` block to `manifest.yml`:

```yaml
permissions:
  scopes:
    - read:jira-work
    - read:jira-user
```

Only these two scopes. Nothing that writes to Jira.

## 4. Task B — Backend: `getWeeklyFocus` resolver

Add a resolver named `getWeeklyFocus` in `src/resolvers/index.js` (next to the existing `getText`, which you may delete if nothing uses it). It runs as the viewing user (`api.asUser()`), so each person only ever sees their own activity. Steps:

1. Get the current user: `GET /rest/api/3/myself` (keep the `accountId`).
2. Search issues updated in the last 7 days: `POST /rest/api/3/search/jql` with JQL `updated >= -7d ORDER BY updated DESC`, `maxResults` 100, paginate with `startAt` if needed. Request `fields` = `key`, `summary`, `status`, `assignee`, `project`, `parent`, and `expand` = `changelog`.
3. From every issue's changelog histories, keep only entries that satisfy ALL of:
   - `created` within the last 7 days,
   - `author.accountId` equals the current user's `accountId`.
   Each kept history entry is one **event**. (A history entry can hold several item changes; it still counts as one event.)
4. Context of an event = the issue's epic: use the issue's `parent` key when the parent exists, otherwise the issue's `project` key.
5. Group events by calendar day (user's local day is fine; use the date part of `created`). Within each day, sort events by `created` ascending. A **switch** = two consecutive events on the same day whose contexts differ.
6. Per day compute: `contexts` (distinct context keys), `switches`, `lostMinutes` = `switches * 23`, `score` = `min(100, switches * 10 + max(0, contexts.length - 1) * 15)`.
7. Week totals: `totalSwitches` (sum), `totalLostMinutes` (sum), `score` = rounded average of the daily scores (days with zero events count as 0 and are included only if the user had any event that week; if the user had no events at all, return an empty-days result, not an error).
8. Return JSON: `{ user: { displayName }, weekStart, weekEnd, days: [{ date, contexts, switches, lostMinutes, score }], totals: { switches, lostMinutes, score } }`. Dates as `YYYY-MM-DD`.

Rules: never treat the 23-minute figure as measured. It is always an estimate. If the Jira API call fails, return `{ error: <short message> }` instead of throwing, so the UI can show it.

## 5. Task C — Frontend: replace the gadget view

Rewrite `src/frontend/index.jsx`:

- Delete the `Edit` config component and the `Value` form. The gadget no longer needs configuration. In `manifest.yml`, also delete the `edit:` block under the gadget module. `App` always renders `View`.
- `View` calls `invoke('getWeeklyFocus')` once on mount (keep the existing `useEffect` + `useState` pattern).
- While loading show `Loading...`. If the resolver returns `error`, show the error text. If there are no events in the week, show: `No Jira activity in the last 7 days.`
- Otherwise render, in this order:
  1. Heading: `My Focus — this week`.
  2. Big line: `Fragmentation score: <totals.score>/100` plus the label `Low` (< 30), `Moderate` (30–59), `High` (60+).
  3. `Estimated focus lost: <hours>h <minutes>m (<totals.switches> switches)`.
  4. One line per day (most recent day first): `<date> — <contexts> contexts, <switches> switches, <lostMinutes> min lost`.
  5. Footer note, exact text: `Estimate only: each switch is counted as 23 min of lost focus (UC Irvine average), not measured.`
- Use only `@forge/react` components already imported in the template (`Text` etc.). English UI strings only. No emojis. Keep the layout simple and readable; styling polish comes later.

## 6. Verify (do all of these before calling it done)

1. `forge deploy` — must succeed with no errors.
2. `forge install --upgrade` — accept the new permission prompt (the two read scopes) when asked.
3. `forge tunnel`, then open the Focus Guard dashboard on the demo site and confirm the gadget shows real numbers.
4. Spot-check by hand: pick one day, open Jira and count that user's visible activity for that day (issues commented/moved/assigned), and confirm the gadget's contexts and switches for that day are plausible. If the numbers look wrong, fix the event filtering (Task B step 3) before anything else.
5. Check the empty state: the gadget must not crash for a user with no recent activity.
6. Run `npm run lint` in the repo; fix any errors.

## 7. Commit

Commit with message `Spec 01: My Focus weekly score from real Jira data` and push to `main` on `github.com/xuannhi-tran/focus-guard`.

## 8. Out of scope (do NOT build these now)

Team totals, focus-block suggestions, scheduled weekly trigger, Forge storage, Teamwork Graph, Marketplace listing, any write access to Jira, any new npm dependency.
