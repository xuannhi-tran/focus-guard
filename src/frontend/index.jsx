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

const View = () => {
  // `null` means "still loading"; afterwards it holds the resolver's JSON.
  const [data, setData] = useState(null);

  useEffect(() => {
    // Ask the backend (src/resolvers/index.js) for this user's weekly numbers.
    // The resolver never throws on Jira errors, but the bridge call itself can
    // still fail (e.g. network), so turn that into the same `{ error }` shape.
    invoke('getWeeklyFocus')
      .then(setData)
      .catch((err) => setData({ error: err.message || 'Could not reach Focus Guard.' }));
  }, []);

  if (!data) {
    return <Text>Loading...</Text>;
  }

  if (data.error) {
    return <Text>{data.error}</Text>;
  }

  if (!data.days || data.days.length === 0) {
    return <Text>No Jira activity in the last 7 days.</Text>;
  }

  const { totals } = data;
  // The resolver returns days oldest first; show the most recent day first.
  const daysNewestFirst = [...data.days].reverse();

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

// The gadget has no configuration screen any more, so App always shows View.
const App = () => <View />;

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
