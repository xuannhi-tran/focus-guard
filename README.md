# Focus Guard

Focus Guard is a Jira dashboard gadget that measures the cost of context switching for a software team. Every switch between projects or epics in Jira costs focus; the gadget turns a week of Jira activity into a fragmentation score, an estimated hours-lost figure, and suggested focus blocks.

## Screenshots

![Score, goals line and daily chart](docs/screenshots/dashboard-top-dark.png)

![Team tabs, suggested focus blocks and last-week comparison](docs/screenshots/dashboard-bottom-dark.png)

## What you see

- **My Focus score** (0-100) with a Low / Moderate / High label.
- **Stat tiles**: switches, contexts, and estimated lost time.
- **Goals line**: the Teamwork Graph goals linked to your work.
- **Fragmentation alert**: shown when a day touched 5 or more contexts.
- **Daily chart**: one bar per day for the last 7 days.
- **Active days**: a list of the days with activity.
- **Team tabs**: Everyone, plus up to 3 of your Teamwork Graph teams.
- **Suggested focus blocks**: time windows to protect for deep work.
- **Last-week comparison**: this week's score against the previous week.

## How the score works

- A **context** is a Jira epic (the parent key) or, when there is no parent, the project.
- A **switch** is moving from one context to a different one on the same day, between two consecutive events.
- Each switch is counted as **23 minutes** of lost focus (a UC Irvine average). This is an estimate, never measured.
- **Day score** = `min(100, switches x 10 + max(0, contexts - 1) x 15)`.
- **Week score** = the average of the 7 daily scores.
- The fragmentation alert appears on any day with 5 or more contexts.

## Install

1. Open the installation link: `[installation link - added before submission]`
2. Click **Get app**, pick your Jira Cloud site (you must be a site admin), review the permissions and confirm.
3. In Jira, open **Dashboards**, create or open a dashboard, click **Add gadget**, search for **Focus Guard**, and add it.

What you will see on a fresh site: the gadget loads with "No Jira activity in the last 7 days." until the site has Jira activity, and the Team tab shows "No team activity this week." until then. That is the empty state, not an error.

## Permissions

| Scope | Why |
| --- | --- |
| `read:jira-work` | Read issues and changelogs to count contexts and switches. |
| `read:jira-user` | Count active team members. |
| `read:graph:user:atlassian` | Teamwork Graph: identify the viewer. |
| `read:graph:team:atlassian` | Teamwork Graph: the viewer's teams and their members. |
| `read:graph:goal:atlassian` | Teamwork Graph: goals shown in the goals line. |
| `read:graph:project:atlassian` | Teamwork Graph: projects linked to those goals. |

The Teamwork Graph scopes are used only for team aggregates and the goals line.

## Privacy

Team views show aggregates only: member counts, average score, and total switches. There are no per-person scores and no member names, and no per-person data leaves Jira. The app stores nothing outside Atlassian: every number is computed on the fly from the Jira and Teamwork Graph APIs.

This section is also the app's privacy policy.

## Demo video

Demo video: [YouTube link - added before submission]

## Develop

Prerequisites: Node 22.x or 24.x LTS and the [Forge CLI](https://developer.atlassian.com/platform/forge/set-up-forge/).

```
npm install
cd static/gadget && npm install && npm run build && cd ../..
forge deploy
forge tunnel
```

`npm run build` in `static/gadget` must run before every `forge deploy`, because the manifest points at the build output.

The app is built for Codegeist 2026 (Software Teams track).

## Repository

https://github.com/xuannhi-tran/focus-guard
