import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';

/*
 * Focus Guard dashboard gadget (Custom UI).
 *
 * This is the same gadget as src/frontend/index.jsx (UI Kit), rebuilt with plain
 * React + CSS. It calls the same `getFocusOverview` resolver and renders the same
 * numbers and strings; only the presentation is different.
 */

/** Turn a numeric score into a band label. */
const scoreLabel = (score) => {
  if (score >= 60) return 'High';
  if (score >= 30) return 'Moderate';
  return 'Low';
};

/** CSS modifier class for each band (colours live in App.css). */
const BAND_CLASS = { Low: 'low', Moderate: 'moderate', High: 'high' };

/** Format minutes as "<hours>h <minutes>m". */
const formatHoursMinutes = (totalMinutes) => {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
};

/** Format a score difference as "+d", "-d" or "no change". */
const formatChange = (diff) => {
  if (diff > 0) return `+${diff}`;
  if (diff < 0) return `${diff}`;
  return 'no change';
};

/** A day touching this many distinct contexts or more counts as highly fragmented. */
const HIGH_FRAGMENTATION_CONTEXTS = 5;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2025-11-28" -> "28 Nov". Parsed by hand so time zones can never shift the day. */
const shortDate = (isoDate) => {
  const [, month, day] = isoDate.split('-').map(Number);
  return `${day} ${MONTHS[month - 1]}`;
};

/** A coloured pill showing a band name (or custom text such as "High 3"). */
const BandPill = ({ band, children }) => (
  <span className={`pill pill-${BAND_CLASS[band]}`}>{children || band}</span>
);

/** A horizontal progress bar filled to `value` percent (0-100), coloured by band. */
const Meter = ({ value, label }) => (
  <div
    className="meter"
    role="progressbar"
    aria-label={label}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={value}
  >
    <div
      className={`meter-fill fill-${BAND_CLASS[scoreLabel(value)]}`}
      style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
    />
  </div>
);

/** One stat tile: a big number with a small label underneath. */
const StatTile = ({ value, label }) => (
  <div className="tile">
    <div className="tile-value">{value}</div>
    <div className="tile-label">{label}</div>
  </div>
);

/** Spec 03 alert: shown only when at least one day touched 5+ contexts. */
const AlertBanner = ({ highDays, today, todayIsHigh, firstBlock }) => (
  <div className="card alert" role="alert">
    {todayIsHigh && (
      <p className="alert-lead">
        High fragmentation today: you have touched {today.contexts.length} contexts. Consider a focus block
        to protect the rest of your day.
      </p>
    )}
    {highDays.map((day) => (
      <p key={day.date}>
        {day.date} — {day.contexts.length} contexts touched. High fragmentation day.
      </p>
    ))}
    {firstBlock && (
      <p>
        Suggested focus block: {firstBlock.start}–{firstBlock.end}.
      </p>
    )}
  </div>
);

/** Daily scores as plain CSS bars, oldest first. Hover a bar for the exact numbers. */
const DailyChart = ({ days }) => (
  <div className="card">
    <h2 className="card-title">Daily fragmentation score</h2>
    <div className="chart" role="img" aria-label="Daily fragmentation score for the last 7 days">
      {days.map((day) => (
        <div
          key={day.date}
          className="chart-col"
          title={`${day.date}: score ${day.score}/100, ${day.contexts.length} contexts, ${day.switches} switches`}
        >
          <div className="chart-track">
            <div
              className={`chart-bar fill-${BAND_CLASS[scoreLabel(day.score)]}`}
              // A tiny minimum height keeps a zero-score day visible as a baseline.
              style={{ height: `${Math.max(day.score, 2)}%` }}
            />
          </div>
          <div className="chart-label">{shortDate(day.date)}</div>
        </div>
      ))}
    </div>
  </div>
);

/** Compact day list: active days only, then one line for quiet days. */
const DayList = ({ activeDays, quietDayCount }) => (
  <div className="card">
    <h2 className="card-title">Active days</h2>
    <ul className="day-list">
      {activeDays.map((day) => (
        <li key={day.date}>
          {day.date} — {day.contexts.length} contexts, {day.switches} switches, {day.lostMinutes} min lost
        </li>
      ))}
    </ul>
    {quietDayCount > 0 && <p className="muted">{quietDayCount} quiet days with no activity.</p>}
  </div>
);

/** Stats for one group (Everyone or a graph team) inside the team card. */
const TeamStats = ({ group, label, showBandCounts, showPrivacyNote }) => {
  if (group.memberCount === 0) {
    return <p>No team activity this week.</p>;
  }
  return (
    <div className="team-stats">
      <div className="tiles">
        <StatTile value={group.memberCount} label="Members active" />
        <StatTile value={group.totalSwitches} label="Total switches" />
        <StatTile value={formatHoursMinutes(group.totalLostMinutes)} label="Estimated focus lost" />
      </div>
      <p className="row-label">Average score: {group.averageScore}/100</p>
      <Meter value={group.averageScore} label={`${label} average score ${group.averageScore} out of 100`} />
      {showBandCounts && (
        <p className="row-label">
          High / Moderate / Low: {group.bandCounts.high} / {group.bandCounts.moderate} /{' '}
          {group.bandCounts.low}
        </p>
      )}
      <div className="pills">
        <BandPill band="High">High {group.bandCounts.high}</BandPill>
        <BandPill band="Moderate">Moderate {group.bandCounts.moderate}</BandPill>
        <BandPill band="Low">Low {group.bandCounts.low}</BandPill>
      </div>
      {showPrivacyNote && <p className="muted italic">Team totals only — no individual scores are shown.</p>}
    </div>
  );
};

/** Team card with a tab per group: "Everyone" first, then up to 3 graph teams. */
const TeamCard = ({ team, teamGraph }) => {
  // Index of the selected tab (0 = Everyone).
  const [selected, setSelected] = useState(0);
  const teams = (teamGraph && teamGraph.teams) || [];
  // Guard against a stale index if the team list ever shrinks.
  const index = selected <= teams.length ? selected : 0;
  const tabNames = ['Everyone', ...teams.map((graphTeam) => graphTeam.name)];

  return (
    <div className="card">
      <h2 className="card-title">Team</h2>
      <div className="tabs" role="tablist">
        {tabNames.map((name, i) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={i === index}
            className={`tab${i === index ? ' tab-active' : ''}`}
            onClick={() => setSelected(i)}
          >
            {name}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {index === 0 ? (
          <TeamStats group={team} label="Team" showBandCounts showPrivacyNote />
        ) : (
          <TeamStats group={teams[index - 1]} label={teams[index - 1].name} />
        )}
      </div>
    </div>
  );
};

/** Two suggested 2-hour focus blocks. */
const FocusBlocksCard = ({ focusBlocks }) => (
  <div className="card">
    <h2 className="card-title">Suggested focus blocks</h2>
    {focusBlocks.blocks.map((block) => (
      <p key={block.start} className="block-row">
        <strong className="chip">
          {block.start}–{block.end}
        </strong>{' '}
        {focusBlocks.basedOnData ? '— quietest in your last 2 weeks' : '— default suggestion, not much data yet'}
      </p>
    ))}
  </div>
);

/** This week's score compared with last week's. Lower score = better focus. */
const LastWeekCard = ({ me, meLastWeek }) => {
  const diff = me.totals.score - meLastWeek.score;
  // Lower fragmentation is an improvement (green); higher is a worsening (red).
  const trend = diff < 0 ? 'good' : diff > 0 ? 'bad' : 'flat';
  return (
    <div className="card">
      <h2 className="card-title">Compared with last week</h2>
      {meLastWeek.hasData ? (
        <>
          <p>Last week score: {meLastWeek.score}/100</p>
          <p>
            Change: <strong className={`change change-${trend}`}>{formatChange(diff)}</strong>
          </p>
        </>
      ) : (
        <p>No data for last week yet.</p>
      )}
    </div>
  );
};

/** Score hero, goals line, alert, chart and day list. */
const MyFocus = ({ me, focusBlocks, goals }) => {
  const { totals } = me;
  const band = scoreLabel(totals.score);
  // Distinct contexts across the whole week (union of every day's contexts).
  const weekContexts = new Set(me.days.flatMap((day) => day.contexts));
  // The resolver returns days oldest first; the day list shows the newest first.
  const daysNewestFirst = [...me.days].reverse();
  const activeDays = daysNewestFirst.filter((day) => day.contexts.length > 0);
  const quietDayCount = me.days.length - activeDays.length;
  const highDays = daysNewestFirst.filter((day) => day.contexts.length >= HIGH_FRAGMENTATION_CONTEXTS);
  // Today is the last day of the window, i.e. the first of the reversed list.
  const today = daysNewestFirst[0];
  const todayIsHigh = highDays.includes(today);
  const firstBlock = focusBlocks && focusBlocks.blocks && focusBlocks.blocks[0];

  return (
    <>
      <div className="card hero">
        <h2 className="card-title">Fragmentation score</h2>
        <div className="hero-score">
          <span className="score-number">{totals.score}</span>
          <span className="score-max">/100</span>
          <BandPill band={band} />
        </div>
        <Meter value={totals.score} label={`Fragmentation score ${totals.score} out of 100`} />
        <div className="tiles">
          <StatTile value={totals.switches} label="switches" />
          <StatTile value={weekContexts.size} label="contexts" />
          <StatTile value={formatHoursMinutes(totals.lostMinutes)} label="lost" />
        </div>
        {/* Spec 05: only rendered when the Teamwork Graph returned goals. */}
        {goals && goals.count > 0 && goals.titles.length > 0 && (
          <p className="goals">
            Your work this week spans {goals.count} goals: {goals.titles.join(', ')}.
          </p>
        )}
      </div>
      {highDays.length > 0 && (
        <AlertBanner highDays={highDays} today={today} todayIsHigh={todayIsHigh} firstBlock={firstBlock} />
      )}
      <DailyChart days={me.days} />
      <DayList activeDays={activeDays} quietDayCount={quietDayCount} />
    </>
  );
};

const App = () => {
  // `null` means "still loading"; afterwards it holds the resolver's JSON.
  const [data, setData] = useState(null);

  useEffect(() => {
    // Ask the backend (src/resolvers/index.js) for this user's weekly numbers.
    // The bridge call itself can fail (e.g. network), so turn that into the same
    // `{ error }` shape the resolver uses.
    invoke('getFocusOverview')
      .then(setData)
      .catch((err) => setData({ error: err.message || 'Could not reach Focus Guard.' }));
  }, []);

  if (!data) {
    return (
      <main className="app">
        <p className="status">Loading...</p>
      </main>
    );
  }
  if (data.error) {
    return (
      <main className="app">
        <p className="status status-error">{data.error}</p>
      </main>
    );
  }

  const { me, meLastWeek, team, focusBlocks, teamGraph } = data;
  const hasActivity = me.days && me.days.length > 0;

  return (
    <main className="app">
      <header className="header">
        <h1>Focus Guard</h1>
        <span className="week-range">
          {me.weekStart} – {me.weekEnd}
        </span>
      </header>
      {hasActivity ? (
        <MyFocus me={me} focusBlocks={focusBlocks} goals={teamGraph && teamGraph.goals} />
      ) : (
        <div className="card">
          <p>No Jira activity in the last 7 days.</p>
        </div>
      )}
      <TeamCard team={team} teamGraph={teamGraph} />
      <FocusBlocksCard focusBlocks={focusBlocks} />
      <LastWeekCard me={me} meLastWeek={meLastWeek} />
      <footer className="footnote">
        Estimate only: each switch is counted as 23 min of lost focus (UC Irvine average), not measured.
      </footer>
    </main>
  );
};

export default App;
