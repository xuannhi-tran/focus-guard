import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  Em,
  Heading,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
} from '@forge/react';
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

/** Lozenge colour for each band (success = green, warning = yellow, danger = red). */
const LOZENGE_APPEARANCE = { Low: 'success', Moderate: 'warning', High: 'danger' };

/**
 * ProgressBar colour for each band. The installed ProgressBar only supports
 * 'default' (blue), 'success' (green) and 'inverse', so it has no yellow or red:
 * Low is green, the other bands keep the default colour. The Lozenge next to the
 * bar carries the exact band colour.
 */
const PROGRESS_APPEARANCE = { Low: 'success', Moderate: 'default', High: 'default' };

/** A single stat: a bold number with a small label underneath. */
const Stat = ({ value, label }) => (
  <Stack space="space.0">
    <Text size="large">
      <Strong>{value}</Strong>
    </Text>
    <Text size="small">{label}</Text>
  </Stack>
);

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

/** My Focus section: spec 01 lines plus the spec 03 fragmentation alert. */
const MyFocus = ({ me, focusBlocks, goals }) => {
  if (!me.days || me.days.length === 0) {
    return <Text>No Jira activity in the last 7 days.</Text>;
  }

  const { totals } = me;
  const band = scoreLabel(totals.score);
  // Distinct contexts across the whole week (union of every day's contexts).
  const weekContexts = new Set(me.days.flatMap((day) => day.contexts));
  // The resolver returns days oldest first; show the most recent day first.
  const daysNewestFirst = [...me.days].reverse();
  // A day with at least one event touches at least one context; quiet days touch none.
  const activeDays = daysNewestFirst.filter((day) => day.contexts.length > 0);
  const quietDayCount = me.days.length - activeDays.length;

  // Spec 03: days that touched 5+ contexts (newest first, like the list below).
  const highDays = daysNewestFirst.filter((day) => day.contexts.length >= HIGH_FRAGMENTATION_CONTEXTS);
  // Today is the last day of the week window, i.e. the first of the reversed list.
  const today = daysNewestFirst[0];
  const todayIsHigh = highDays.includes(today);
  // Only suggest a block when the backend actually returned one.
  const firstBlock = focusBlocks && focusBlocks.blocks && focusBlocks.blocks[0];

  return (
    <Stack space="space.100">
      <Heading as="h3">My Focus — this week</Heading>
      {/* Score hero: the exact score line, a band Lozenge, then a bar filled to score/100. */}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text size="large">
          <Strong>
            Fragmentation score: {totals.score}/100 ({band})
          </Strong>
        </Text>
        <Lozenge appearance={LOZENGE_APPEARANCE[band]} isBold>
          {band}
        </Lozenge>
      </Inline>
      <ProgressBar
        value={totals.score / 100}
        appearance={PROGRESS_APPEARANCE[band]}
        ariaLabel={`Fragmentation score ${totals.score} out of 100`}
      />
      {/* Stat row; shouldWrap lets it drop to a second line instead of overflowing. */}
      <Inline space="space.300" shouldWrap>
        <Stat value={totals.switches} label="switches" />
        <Stat value={weekContexts.size} label="contexts" />
        <Stat value={formatHoursMinutes(totals.lostMinutes)} label="lost" />
      </Inline>
      {/* Spec 05: only rendered when the Teamwork Graph returned goals. */}
      {goals && goals.count > 0 && goals.titles.length > 0 && (
        <Text>
          Your work this week spans {goals.count} goals: {goals.titles.join(', ')}.
        </Text>
      )}
      {highDays.length > 0 && (
        <SectionMessage appearance="warning">
          {todayIsHigh && (
            <Text>
              <Strong>
                High fragmentation today: you have touched {today.contexts.length} contexts. Consider a focus
                block to protect the rest of your day.
              </Strong>
            </Text>
          )}
          {highDays.map((day) => (
            <Text key={day.date}>
              {day.date} — {day.contexts.length} contexts touched. High fragmentation day.
            </Text>
          ))}
          {firstBlock && (
            <Text>
              Suggested focus block: {firstBlock.start}–{firstBlock.end}.
            </Text>
          )}
        </SectionMessage>
      )}
      {/* Daily scores, oldest first; the text lines below carry the exact numbers. */}
      <BarChart
        data={me.days.map((day) => ({ date: day.date, score: day.score }))}
        xAccessor="date"
        yAccessor="score"
        title="Daily fragmentation score"
        height={200}
        hideMenu
      />
      {/* Text lines only for days with activity; quiet days are summed up in one line. */}
      {activeDays.map((day) => (
        <Text key={day.date}>
          {day.date} — {day.contexts.length} contexts, {day.switches} switches, {day.lostMinutes} min lost
        </Text>
      ))}
      {quietDayCount > 0 && <Text>{quietDayCount} quiet days with no activity.</Text>}
      <Text size="small">
        <Em>
          Estimate only: each switch is counted as 23 min of lost focus (UC Irvine average), not measured.
        </Em>
      </Text>
    </Stack>
  );
};

/**
 * Aggregate lines for one group of people: either everyone active on the site
 * or one Teamwork Graph team. Team totals only, never names or per-person rows.
 * `showBandCounts` adds the "High / Moderate / Low" text line (Everyone tab only,
 * exactly as the old Team section showed it); `showPrivacyNote` adds the note.
 */
const TeamStats = ({ group, label, showBandCounts, showPrivacyNote }) => {
  if (group.memberCount === 0) {
    return <Text>No team activity this week.</Text>;
  }
  return (
    <Stack space="space.100">
      <Text>Members active: {group.memberCount}</Text>
      <Text>Average score: {group.averageScore}/100</Text>
      <ProgressBar
        value={group.averageScore / 100}
        appearance={PROGRESS_APPEARANCE[scoreLabel(group.averageScore)]}
        ariaLabel={`${label} average score ${group.averageScore} out of 100`}
      />
      <Text>Total switches: {group.totalSwitches}</Text>
      <Text>Estimated focus lost: {formatHoursMinutes(group.totalLostMinutes)}</Text>
      {showBandCounts && (
        <Text>
          High / Moderate / Low: {group.bandCounts.high} / {group.bandCounts.moderate} / {group.bandCounts.low}
        </Text>
      )}
      <Inline space="space.100" shouldWrap>
        <Lozenge appearance="danger">High {group.bandCounts.high}</Lozenge>
        <Lozenge appearance="warning">Moderate {group.bandCounts.moderate}</Lozenge>
        <Lozenge appearance="success">Low {group.bandCounts.low}</Lozenge>
      </Inline>
      {showPrivacyNote && (
        <Text size="small">
          <Em>Team totals only — no individual scores are shown.</Em>
        </Text>
      )}
    </Stack>
  );
};

/**
 * One "Team" section with a tab per group: "Everyone" first, then up to 3
 * Teamwork Graph teams (spec 05). With no graph teams only "Everyone" shows.
 */
const TeamSection = ({ team, teamGraph }) => {
  // Index of the selected tab (0 = Everyone). Frontend state only.
  const [selectedTab, setSelectedTab] = useState(0);
  const teams = (teamGraph && teamGraph.teams) || [];

  return (
    <Stack space="space.100">
      <Heading as="h3">Team</Heading>
      <Tabs id="team-tabs" selected={selectedTab} onChange={(index) => setSelectedTab(index)}>
        <TabList>
          <Tab>Everyone</Tab>
          {teams.map((graphTeam) => (
            <Tab key={graphTeam.name}>{graphTeam.name}</Tab>
          ))}
        </TabList>
        <TabPanel>
          <TeamStats group={team} label="Team" showBandCounts showPrivacyNote />
        </TabPanel>
        {teams.map((graphTeam) => (
          <TabPanel key={graphTeam.name}>
            <TeamStats group={graphTeam} label={graphTeam.name} />
          </TabPanel>
        ))}
      </Tabs>
    </Stack>
  );
};

/** Two suggested 2-hour focus blocks. */
const FocusBlocksSection = ({ focusBlocks }) => (
  <Stack space="space.100">
    <Heading as="h3">Suggested focus blocks</Heading>
    {focusBlocks.blocks.map((block) => (
      <Text key={block.start}>
        <Strong>
          {block.start}–{block.end}
        </Strong>{' '}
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
        <Text>
          Change: <Strong>{formatChange(me.totals.score - meLastWeek.score)}</Strong>
        </Text>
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

  const { me, meLastWeek, team, focusBlocks, teamGraph } = data;

  return (
    <Stack space="space.200">
      <MyFocus me={me} focusBlocks={focusBlocks} goals={teamGraph && teamGraph.goals} />
      <TeamSection team={team} teamGraph={teamGraph} />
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
