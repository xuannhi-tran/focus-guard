import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Heading, Stack, Text, Strong, Em } from '@forge/react';
import { invoke } from '@forge/bridge';

/*
 * Focus Guard dashboard gadget: "My Focus".
 *
 * UI Kit renders these components natively inside Jira. Only components from
 * @forge/react may be used (no <div>, <p>, etc.).
 */

/** Turn a numeric score into the label from the spec. */
const scoreLabel = (score) => {
  if (score >= 60) return 'High';
  if (score >= 30) return 'Moderate';
  return 'Low';
};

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

/** My Focus section: unchanged from spec 01 (same lines, note and empty state). */
const MyFocus = ({ me }) => {
  if (!me.days || me.days.length === 0) {
    return <Text>No Jira activity in the last 7 days.</Text>;
  }

  const { totals } = me;
  // The resolver returns days oldest first; show the most recent day first.
  const daysNewestFirst = [...me.days].reverse();

  return (
    <Stack space="space.100">
      <Heading as="h3">My Focus — this week</Heading>
      <Text size="large">
        <Strong>
          Fragmentation score: {totals.score}/100 ({scoreLabel(totals.score)})
        </Strong>
      </Text>
      <Text>
        Estimated focus lost: {formatHoursMinutes(totals.lostMinutes)} ({totals.switches} switches)
      </Text>
      {daysNewestFirst.map((day) => (
        <Text key={day.date}>
          {day.date} — {day.contexts.length} contexts, {day.switches} switches, {day.lostMinutes} min lost
        </Text>
      ))}
      <Text size="small">
        <Em>
          Estimate only: each switch is counted as 23 min of lost focus (UC Irvine average), not measured.
        </Em>
      </Text>
    </Stack>
  );
};

/** Team section: aggregates only, never names or per-person rows. */
const TeamSection = ({ team }) => (
  <Stack space="space.100">
    <Heading as="h3">Team this week</Heading>
    {team.memberCount === 0 ? (
      <Text>No team activity this week.</Text>
    ) : (
      <>
        <Text>Members active: {team.memberCount}</Text>
        <Text>Average score: {team.averageScore}/100</Text>
        <Text>Total switches: {team.totalSwitches}</Text>
        <Text>Estimated focus lost: {formatHoursMinutes(team.totalLostMinutes)}</Text>
        <Text>
          High / Moderate / Low: {team.bandCounts.high} / {team.bandCounts.moderate} / {team.bandCounts.low}
        </Text>
        <Text size="small">
          <Em>Team totals only — no individual scores are shown.</Em>
        </Text>
      </>
    )}
  </Stack>
);

/** Two suggested 2-hour focus blocks. */
const FocusBlocksSection = ({ focusBlocks }) => (
  <Stack space="space.100">
    <Heading as="h3">Suggested focus blocks</Heading>
    {focusBlocks.blocks.map((block) => (
      <Text key={block.start}>
        {block.start}–{block.end}{' '}
        {focusBlocks.basedOnData
          ? '— quietest in your last 2 weeks'
          : '— default suggestion, not much data yet'}
      </Text>
    ))}
  </Stack>
);

/** This week's score compared with last week's. */
const LastWeekSection = ({ me, meLastWeek }) => (
  <Stack space="space.100">
    <Heading as="h3">Compared with last week</Heading>
    {meLastWeek.hasData ? (
      <>
        <Text>Last week score: {meLastWeek.score}/100</Text>
        <Text>Change: {formatChange(me.totals.score - meLastWeek.score)}</Text>
      </>
    ) : (
      <Text>No data for last week yet.</Text>
    )}
  </Stack>
);

const View = () => {
  // `null` means "still loading"; afterwards it holds the resolver's JSON.
  const [data, setData] = useState(null);

  useEffect(() => {
    // Ask the backend (src/resolvers/index.js) for this user's weekly numbers.
    // The resolver never throws on Jira errors, but the bridge call itself can
    // still fail (e.g. network), so turn that into the same `{ error }` shape.
    invoke('getFocusOverview')
      .then(setData)
      .catch((err) => setData({ error: err.message || 'Could not reach Focus Guard.' }));
  }, []);

  if (!data) {
    return <Text>Loading...</Text>;
  }

  if (data.error) {
    return <Text>{data.error}</Text>;
  }

  const { me, meLastWeek, team, focusBlocks } = data;

  return (
    <Stack space="space.200">
      <MyFocus me={me} />
      <TeamSection team={team} />
      <FocusBlocksSection focusBlocks={focusBlocks} />
      <LastWeekSection me={me} meLastWeek={meLastWeek} />
    </Stack>
  );
};

// The gadget has no configuration screen any more, so App always shows View.
const App = () => <View />;

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
