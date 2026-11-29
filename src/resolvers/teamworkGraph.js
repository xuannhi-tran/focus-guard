import api from '@forge/api';

/*
 * Teamwork Graph helpers for Focus Guard (spec 05).
 *
 * Only Atlassian "curated queries" are used: typed GraphQL fields whose
 * traversal is maintained by Atlassian. We never send Cypher and never write to
 * the graph (the API is read-only).
 *
 * Every function here may throw. The caller (getFocusOverview) wraps the whole
 * thing in a try/catch so a graph problem can never break the gadget.
 */

// Curated queries accept at most 25 results per page.
const PAGE_SIZE = 25;

// Spec: show at most 3 teams, and at most 3 goal titles.
const MAX_TEAMS = 3;
const MAX_GOAL_TITLES = 3;

// Safety valve so a huge team or goal list cannot make the function time out.
const MAX_PAGES = 8;

/**
 * Run one GraphQL query as the viewing user and return its `data` object.
 * Throws when the HTTP call fails or GraphQL reports errors.
 */
const queryGraph = async (query, variables) => {
  const response = await api.asUser().requestTeamworkGraph(query, variables);
  if (!response.ok) {
    throw new Error(`Teamwork Graph returned ${response.status}`);
  }
  const json = await response.json();
  if (json.errors && json.errors.length > 0) {
    // Keep the log detailed, but throw a short message.
    console.error('Teamwork Graph errors', JSON.stringify(json.errors));
    throw new Error(json.errors[0].message || 'Teamwork Graph query failed');
  }
  return json.data || {};
};

/**
 * Follow a Relay-style connection (edges + pageInfo) page by page and return all
 * nodes. `run(after)` must return the connection object for that page.
 */
const collectNodes = async (run) => {
  const nodes = [];
  let after;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const connection = await run(after);
    for (const edge of (connection && connection.edges) || []) {
      if (edge && edge.node) {
        nodes.push(edge.node);
      }
    }
    const pageInfo = (connection && connection.pageInfo) || {};
    if (!pageInfo.hasNextPage || !pageInfo.endCursor) {
      break;
    }
    after = pageInfo.endCursor;
  }
  return nodes;
};

/** A user ARI looks like ari:cloud:identity::user/<accountId>; keep the last part. */
export const accountIdFromAri = (ari) => String(ari || '').split('/').pop();

/** Build the viewer's user ARI from their Jira accountId. */
export const userAriFromAccountId = (accountId) => `ari:cloud:identity::user/${accountId}`;

/** Teams the viewer belongs to (most recently updated first), max 3. */
const fetchViewerTeams = async (userAri) => {
  const data = await queryGraph(
    `query focusGuard_userTeams($userId: ID!) {
      atlassianUserInTeams(userId: $userId, first: ${MAX_TEAMS}) {
        edges { node { ... on AtlassianTeam { id displayName } } }
      }
    }`,
    { userId: userAri }
  );
  return ((data.atlassianUserInTeams && data.atlassianUserInTeams.edges) || [])
    .map((edge) => edge && edge.node)
    .filter((node) => node && node.id)
    .slice(0, MAX_TEAMS);
};

/** accountIds of every member of one team (paginated past 25). */
const fetchTeamMemberAccountIds = async (teamAri) => {
  const nodes = await collectNodes(async (after) => {
    const data = await queryGraph(
      `query focusGuard_teamMembers($teamAri: ID!, $after: String) {
        atlassianTeamMembers(teamAri: $teamAri, first: ${PAGE_SIZE}, after: $after) {
          edges { node { ... on AtlassianUser { id } } }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { teamAri, after }
    );
    return data.atlassianTeamMembers;
  });
  return nodes.filter((node) => node.id).map((node) => accountIdFromAri(node.id));
};

/**
 * The schema is in Preview, so instead of guessing the name of a goal's title
 * field we ask GraphQL introspection which of the likely names exists.
 */
const findGoalTitleField = async () => {
  // Every Teamwork Graph operation must be named like `<company>_<operation>`.
  const data = await queryGraph('query focusGuard_goalFields { __type(name: "AtlassianGoal") { fields { name } } }');
  const names = ((data.__type && data.__type.fields) || []).map((field) => field.name);
  return ['name', 'title', 'displayName'].find((candidate) => names.includes(candidate)) || null;
};

/** Goals (not projects) the viewer owns or contributes to. */
const fetchViewerGoals = async (userAri) => {
  const titleField = await findGoalTitleField();
  if (!titleField) {
    return { count: 0, titles: [] };
  }
  const nodes = await collectNodes(async (after) => {
    const data = await queryGraph(
      `query focusGuard_userGoals($userId: ID!, $after: String) {
        atlassianUserGoalsAndProjects(userId: $userId, first: ${PAGE_SIZE}, after: $after) {
          edges { node { __typename ... on AtlassianGoal { id ${titleField} } } }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { userId: userAri, after }
    );
    return data.atlassianUserGoalsAndProjects;
  });
  // Projects come back in the same list; keep only goals.
  const goals = nodes.filter((node) => node.__typename === 'AtlassianGoal' && node[titleField]);
  return { count: goals.length, titles: goals.slice(0, MAX_GOAL_TITLES).map((goal) => goal[titleField]) };
};

/**
 * Fetch everything the graph contributes, as
 *   { teams: [{ name, memberAccountIds }], goals: { count, titles } }
 * Teams and goals fail independently: if one call fails, that part is empty and
 * the other still works. Counts are logged (probe output for `forge logs`).
 */
export const fetchTeamworkGraph = async (accountId) => {
  const userAri = userAriFromAccountId(accountId);
  const result = { teams: [], goals: { count: 0, titles: [] } };

  // Teams and goals are independent, so fetch them at the same time. Inside the
  // teams part, the member lists of the (up to 3) teams are also fetched in
  // parallel. This keeps the whole function well under Forge's 25 second limit.
  const loadTeams = async () => {
    try {
      const teams = await fetchViewerTeams(userAri);
      result.teams = await Promise.all(
        teams.map(async (team) => ({
          name: team.displayName || 'Unnamed team',
          memberAccountIds: await fetchTeamMemberAccountIds(team.id),
        }))
      );
    } catch (error) {
      console.error('Teamwork Graph teams failed', error);
    }
  };
  const loadGoals = async () => {
    try {
      result.goals = await fetchViewerGoals(userAri);
    } catch (error) {
      console.error('Teamwork Graph goals failed', error);
    }
  };
  await Promise.all([loadTeams(), loadGoals()]);

  console.log(
    `Teamwork Graph probe: teams=${result.teams.length}, members per team=[${result.teams
      .map((t) => t.memberAccountIds.length)
      .join(',')}], goals=${result.goals.count}`
  );
  return result;
};
