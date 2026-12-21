"use strict";

const fs = require("node:fs");

const HOUR_MS = 60 * 60 * 1000;
const OPEN_LIMIT = 3;
const CONFLICT_IDLE_MS = 7 * 24 * HOUR_MS;
const NOTICE_MS = 72 * HOUR_MS;
const MAX_REQUESTS_PER_RUN = 100;
const MAX_CLOSES_PER_RUN = 50;
const MAX_RECHECKS_PER_RUN = 150;
const WRITE_PAUSE_MS = 1_000;
// GitHub computes mergeability lazily; one pause lets pending states settle.
const MERGEABLE_WAIT_MS = 150_000;
const READ_ATTEMPTS = 4;
const READ_RETRY_MS = 5_000;
// GitHub stamps a label event and the PR's updatedAt a few seconds apart.
const SAME_MOMENT_MS = 15_000;

const REBASE_LABEL = "needs-rebase";
const CLOSING_LABEL = "triage:closing";
const KEEP_OPEN_LABEL = "triage:keep-open";
const VOUCH_TRUSTED_LABEL = "vouch:trusted";
const VOUCH_UNVOUCHED_LABEL = "vouch:unvouched";
const VOUCH_DENOUNCED_LABEL = "vouch:denounced";
const VOUCH_LABELS = [
  {
    name: VOUCH_TRUSTED_LABEL,
    color: "1f883d",
    description: "Author is trusted by repository permissions or the VOUCHED list.",
  },
  {
    name: VOUCH_UNVOUCHED_LABEL,
    color: "fbca04",
    description: "Author is not yet listed in VOUCHED.td.",
  },
  {
    name: VOUCH_DENOUNCED_LABEL,
    color: "d1242f",
    description: "Author is banned in VOUCHED.td.",
  },
];
const VOUCH_LABEL_NAMES = new Set(VOUCH_LABELS.map((label) => label.name));

const WRITE_PERMISSIONS = new Set(["admin", "maintain", "write"]);
const MAINTAINERS_PATH = ".github/MAINTAINERS.td";
const VOUCHED_PATH = ".github/VOUCHED.td";
const LOGIN_PATTERN = /^github:([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})$/;
const VOUCH_ENTRY_PATTERN = /^(-?)github:([A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38})(?:\s+(.+))?$/;

const SWEEP_QUERY = `
  query ($owner: String!, $repo: String!, $cursor: String) {
    repository(owner: $owner, name: $repo) {
      pullRequests(states: OPEN, first: 50, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          number
          mergeable
          baseRefName
          updatedAt
          author { __typename login }
          labels(first: 100) { nodes { name } }
          timelineItems(itemTypes: [LABELED_EVENT], last: 20) {
            nodes { ... on LabeledEvent { createdAt label { name } } }
          }
        }
      }
    }
  }`;

const RECHECK_QUERY = `
  query ($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        state
        mergeable
        updatedAt
        labels(first: 100) { nodes { name } }
      }
    }
  }`;

const AUTHOR_OPEN_PRS_QUERY = `
  query ($q: String!) {
    search(query: $q, type: ISSUE, first: 50) {
      nodes { ... on PullRequest { number } }
    }
  }`;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Retry transient 5xx responses on reads only; writes are never retried automatically.
async function read(github, query, variables) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await github.graphql(query, variables);
    } catch (error) {
      const transient = typeof error.status === "number" && error.status >= 500;
      if (attempt === READ_ATTEMPTS || !transient) throw error;
      await pause(attempt * READ_RETRY_MS);
    }
  }
}

// Fail closed so a missing, empty, or malformed list never acts as "no maintainers".
function parseMaintainers(text) {
  const logins = new Set();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = LOGIN_PATTERN.exec(line);
    if (!match) throw new Error(`${MAINTAINERS_PATH}: malformed entry "${line}"`);
    const login = match[1].toLowerCase();
    if (logins.has(login)) throw new Error(`${MAINTAINERS_PATH}: duplicate entry "${line}"`);
    logins.add(login);
  }
  if (logins.size === 0) throw new Error(`${MAINTAINERS_PATH}: no entries`);
  return logins;
}

// VOUCHED.td: `github:login` for vouched contributors, `-github:login reason` for bans.
function parseVouchList(text) {
  const vouched = new Set();
  const denounced = new Set();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = VOUCH_ENTRY_PATTERN.exec(line);
    if (!match) throw new Error(`${VOUCHED_PATH}: malformed entry "${line}"`);
    const isDenounced = match[1] === "-";
    const login = match[2].toLowerCase();
    const [target, other] = isDenounced ? [denounced, vouched] : [vouched, denounced];
    if (other.has(login)) {
      throw new Error(`${VOUCHED_PATH}: ${login} is both vouched and denounced`);
    }
    if (target.has(login)) {
      throw new Error(`${VOUCHED_PATH}: duplicate entry "${line}"`);
    }
    target.add(login);
  }
  if (vouched.size === 0) throw new Error(`${VOUCHED_PATH}: no entries`);
  return { vouched, denounced };
}

function labeledAt(pr, name) {
  const last = pr.timelineItems.nodes.filter((event) => event.label?.name === name).at(-1);
  return last ? Date.parse(last.createdAt) : undefined;
}

function decide(pr, exempt, now) {
  const labels = new Set(pr.labels.nodes.map((label) => label.name));
  if (labels.has(KEEP_OPEN_LABEL)) return "skip";
  const updatedAt = Date.parse(pr.updatedAt);

  if (labels.has(CLOSING_LABEL)) {
    const since = labeledAt(pr, CLOSING_LABEL);
    if (since === undefined) return "unknown-notice";
    if (updatedAt - since > SAME_MOMENT_MS) return "clear-notice";
    return now - since >= NOTICE_MS ? "close-notice" : "skip";
  }

  if (labels.has(REBASE_LABEL)) {
    if (exempt || pr.mergeable === "MERGEABLE") return "clear-rebase";
    const idle = now - updatedAt >= CONFLICT_IDLE_MS;
    return idle && pr.mergeable === "CONFLICTING" ? "close-conflict" : "skip";
  }

  return !exempt && pr.mergeable === "CONFLICTING" ? "request-rebase" : "skip";
}

function guideLink(context, anchor) {
  return `https://github.com/${context.repo.owner}/${context.repo.repo}/blob/main/CONTRIBUTING.md#${anchor}`;
}

async function removeLabel(github, context, number, name) {
  try {
    await github.rest.issues.removeLabel({ ...context.repo, issue_number: number, name });
  } catch (error) {
    if (error.status !== 404) throw error;
  }
}

async function ensureLabels(github, context, labels) {
  for (const label of labels) {
    try {
      const { data: existing } = await github.rest.issues.getLabel({
        ...context.repo,
        name: label.name,
      });
      if (existing.color !== label.color || (existing.description ?? "") !== label.description) {
        await github.rest.issues.updateLabel({
          ...context.repo,
          name: label.name,
          color: label.color,
          description: label.description,
        });
      }
    } catch (error) {
      if (error.status !== 404) throw error;
      try {
        await github.rest.issues.createLabel({
          ...context.repo,
          name: label.name,
          color: label.color,
          description: label.description,
        });
      } catch (createError) {
        if (createError.status !== 422) throw createError;
      }
    }
  }
}

async function closePullWithComment(github, context, number, body) {
  await github.rest.issues.createComment({ ...context.repo, issue_number: number, body });
  await github.rest.pulls.update({ ...context.repo, pull_number: number, state: "closed" });
}

async function closeIssueWithComment(github, context, number, body) {
  await github.rest.issues.createComment({ ...context.repo, issue_number: number, body });
  await github.rest.issues.update({
    ...context.repo,
    issue_number: number,
    state: "closed",
    state_reason: "not_planned",
  });
}

async function isWriteCollaborator(github, context, login, cache) {
  const key = login.toLowerCase();
  if (cache.has(key)) return cache.get(key);
  const { data: access } = await github.rest.repos.getCollaboratorPermissionLevel({
    ...context.repo,
    username: login,
  });
  const allowed = WRITE_PERMISSIONS.has(access.permission);
  cache.set(key, allowed);
  return allowed;
}

async function resolveAuthorTrust({ github, context, author, maintainers, vouchList, collabCache }) {
  if (!author?.login) return "trusted";
  if (author.__typename === "Bot" || author.type === "Bot") return "trusted";
  const login = author.login.toLowerCase();
  if (maintainers.has(login)) return "trusted";
  if (await isWriteCollaborator(github, context, author.login, collabCache)) return "trusted";
  if (vouchList.denounced.has(login)) return "denounced";
  if (vouchList.vouched.has(login)) return "trusted";
  return "unvouched";
}

async function syncLabelsOnTarget(github, context, number, nextLabel) {
  const { data: currentLabels } = await github.rest.issues.listLabelsOnIssue({
    ...context.repo,
    issue_number: number,
    per_page: 100,
  });

  for (const label of currentLabels) {
    if (!VOUCH_LABEL_NAMES.has(label.name) || label.name === nextLabel) continue;
    await removeLabel(github, context, number, label.name);
  }

  if (nextLabel && !currentLabels.some((label) => label.name === nextLabel)) {
    await github.rest.issues.addLabels({
      ...context.repo,
      issue_number: number,
      labels: [nextLabel],
    });
  }
}

async function syncPrVouch({ github, context, core, targets }) {
  const maintainers = parseMaintainers(fs.readFileSync(MAINTAINERS_PATH, "utf8"));
  const vouchList = parseVouchList(fs.readFileSync(VOUCHED_PATH, "utf8"));
  const collabCache = new Map();
  await ensureLabels(github, context, VOUCH_LABELS);

  for (const target of targets) {
    const trust = await resolveAuthorTrust({
      github,
      context,
      author: { login: target.user, type: target.userType },
      maintainers,
      vouchList,
      collabCache,
    });
    const nextLabel =
      trust === "denounced"
        ? VOUCH_DENOUNCED_LABEL
        : trust === "trusted"
          ? VOUCH_TRUSTED_LABEL
          : VOUCH_UNVOUCHED_LABEL;
    await syncLabelsOnTarget(github, context, target.number, nextLabel);
    core.info(`PR #${target.number} (${target.user}): ${nextLabel}`);
  }
}

async function syncIssueVouch({ github, context, core, issues, closeDenounced = false }) {
  const vouchList = parseVouchList(fs.readFileSync(VOUCHED_PATH, "utf8"));
  await ensureLabels(
    github,
    context,
    VOUCH_LABELS.filter((label) => label.name !== VOUCH_UNVOUCHED_LABEL),
  );

  for (const issue of issues) {
    const login = issue.user?.login?.toLowerCase() ?? "";
    const nextLabel = vouchList.denounced.has(login)
      ? VOUCH_DENOUNCED_LABEL
      : vouchList.vouched.has(login)
        ? VOUCH_TRUSTED_LABEL
        : null;
    await syncLabelsOnTarget(github, context, issue.number, nextLabel);
    core.info(`Issue #${issue.number} (${issue.user?.login ?? "unknown"}): ${nextLabel ?? "unlabeled"}`);

    if (closeDenounced && nextLabel === VOUCH_DENOUNCED_LABEL && issue.state === "open") {
      await closeIssueWithComment(
        github,
        context,
        issue.number,
        `Closing: ${issue.user.login} is banned from contributing here, so this issue will not be triaged. See [bans](${guideLink(context, "bans")}).`,
      );
      core.info(`Issue #${issue.number}: closed, ${issue.user.login} is denounced.`);
    }
  }
}

async function sweep({ github, context, core, dryRun }) {
  const maintainers = parseMaintainers(fs.readFileSync(MAINTAINERS_PATH, "utf8"));
  const vouchList = parseVouchList(fs.readFileSync(VOUCHED_PATH, "utf8"));
  const repo = { owner: context.repo.owner, repo: context.repo.repo };
  const collabCache = new Map();

  const list = async () => {
    const prs = [];
    for (let cursor = null; ; ) {
      const page = (await read(github, SWEEP_QUERY, { ...repo, cursor })).repository.pullRequests;
      prs.push(...page.nodes);
      if (!page.pageInfo.hasNextPage) return prs;
      cursor = page.pageInfo.endCursor;
    }
  };

  let prs = await list();
  if (prs.some((pr) => pr.mergeable === "UNKNOWN")) {
    await pause(MERGEABLE_WAIT_MS);
    prs = await list();
  }

  const now = Date.now();
  // Rotate starting offset daily so per-run caps never starve the tail of the list.
  const start = (Math.floor(now / (24 * HOUR_MS)) * MAX_RECHECKS_PER_RUN) % (prs.length || 1);
  prs = [...prs.slice(start), ...prs.slice(0, start)];

  const count = {};
  let rechecks = 0;

  for (const pr of prs) {
    const { number } = pr;
    const trust = await resolveAuthorTrust({
      github,
      context,
      author: pr.author,
      maintainers,
      vouchList,
      collabCache,
    });
    const exempt = trust === "trusted";
    let action = decide(pr, exempt, now);
    if (action === "skip") continue;
    if (action === "unknown-notice") {
      core.warning(`#${number}: cannot determine when ${CLOSING_LABEL} was applied, leaving it open.`);
      continue;
    }
    if (action === "request-rebase" && (count[action] ?? 0) >= MAX_REQUESTS_PER_RUN) continue;
    if (action.startsWith("close")) {
      if ((count["close-conflict"] ?? 0) + (count["close-notice"] ?? 0) >= MAX_CLOSES_PER_RUN) {
        continue;
      }
      if (rechecks >= MAX_RECHECKS_PER_RUN) continue;
      rechecks += 1;
      const fresh = (await read(github, RECHECK_QUERY, { ...repo, number })).repository.pullRequest;
      if (fresh.state !== "OPEN") continue;
      action = decide({ ...pr, ...fresh }, exempt, now);
      if (!action.startsWith("close")) continue;
    }

    count[action] = (count[action] ?? 0) + 1;
    core.info(`#${number} ${action}${dryRun ? " (dry run)" : ""}`);
    if (dryRun) continue;

    if (action === "request-rebase") {
      await github.rest.issues.createComment({
        ...context.repo,
        issue_number: number,
        body: [
          `This PR conflicts with \`${pr.baseRefName}\`. Please rebase it or merge \`${pr.baseRefName}\` into your branch. If it still conflicts after 7 days with no activity, it will be closed automatically.`,
          "",
          `See the [conflict window](${guideLink(context, "conflict-window")}).`,
        ].join("\n"),
      });
      await github.rest.issues.addLabels({
        ...context.repo,
        issue_number: number,
        labels: [REBASE_LABEL],
      });
    } else if (action === "clear-rebase") {
      await removeLabel(github, context, number, REBASE_LABEL);
    } else if (action === "clear-notice") {
      await removeLabel(github, context, number, CLOSING_LABEL);
    } else {
      const conflict = action === "close-conflict";
      await closePullWithComment(
        github,
        context,
        number,
        conflict
          ? [
              `Closing: this PR still conflicts with \`${pr.baseRefName}\` and has had no activity for 7 days since the rebase request.`,
              "",
              `To continue, rebase your branch and open a new PR linking this one. See the [conflict window](${guideLink(context, "conflict-window")}).`,
            ].join("\n")
          : [
              "Closing: 72 hours have passed since the triage notice above with no activity on this PR.",
              "",
              `To ask for reconsideration, address the notice and comment here, or open a focused replacement PR linking this one. See [when your PR is flagged or closed](${guideLink(context, "closure-and-reconsideration")}).`,
            ].join("\n"),
      );
      // Clear the trigger label so a maintainer reopening the PR is not immediately closed again.
      await removeLabel(github, context, number, conflict ? REBASE_LABEL : CLOSING_LABEL);
    }
    await pause(WRITE_PAUSE_MS);
  }

  const summary = Object.entries(count).map(([action, n]) => `${n} ${action}`);
  core.info(
    `${dryRun ? "Dry run. " : ""}${prs.length} PRs inspected: ${summary.join(", ") || "nothing to do"}.`,
  );
  return count;
}

async function enforceOpenLimit({ github, context, core, dryRun }) {
  const pr = context.payload.pull_request;
  const author = pr.user.login;
  const maintainers = parseMaintainers(fs.readFileSync(MAINTAINERS_PATH, "utf8"));
  const vouchList = parseVouchList(fs.readFileSync(VOUCHED_PATH, "utf8"));

  const trust = await resolveAuthorTrust({
    github,
    context,
    author: pr.user,
    maintainers,
    vouchList,
    collabCache: new Map(),
  });
  if (trust === "trusted") return;
  if (pr.labels.some((label) => label.name === KEEP_OPEN_LABEL)) return;
  // A maintainer reopening a PR overrides the automated limit.
  const reopened = context.payload.action === "reopened";
  if (reopened && context.payload.sender.login.toLowerCase() !== author.toLowerCase()) return;

  if (trust === "denounced") {
    if (dryRun) {
      core.notice(`Dry run. PR #${pr.number} would close: ${author} is denounced.`);
      return;
    }
    await closePullWithComment(
      github,
      context,
      pr.number,
      `Closing: ${author} is banned from contributing here, so this PR will not be reviewed. See [bans](${guideLink(context, "bans")}).`,
    );
    core.info(`PR #${pr.number}: closed, ${author} is denounced.`);
    return;
  }

  const q = `repo:${context.repo.owner}/${context.repo.repo} is:pr is:open author:${author} sort:created-asc`;
  const { search } = await read(github, AUTHOR_OPEN_PRS_QUERY, { q });
  // Count only older PRs on open so two PRs created together do not close each other.
  const others = search.nodes.filter(
    (node) => node.number && (reopened ? node.number !== pr.number : node.number < pr.number),
  ).length;

  if (others < OPEN_LIMIT) {
    core.info(`PR #${pr.number}: ${author} has ${others} other open PRs.`);
    return;
  }
  if (dryRun) {
    core.notice(`Dry run. PR #${pr.number} would close: ${author} has ${others} other open PRs.`);
    return;
  }

  await closePullWithComment(
    github,
    context,
    pr.number,
    [
      `Closing: ${author} already has ${OPEN_LIMIT} or more open PRs in this repository, which is the limit for contributors who are not vouched.`,
      "",
      `Once one of them is merged or closed, feel free to open this again. See the [open PR limit](${guideLink(context, "open-pr-limit")}).`,
    ].join("\n"),
  );
  core.info(`PR #${pr.number}: closed, ${author} has ${others} other open PRs.`);
}

module.exports = {
  CLOSING_LABEL,
  CONFLICT_IDLE_MS,
  KEEP_OPEN_LABEL,
  NOTICE_MS,
  OPEN_LIMIT,
  REBASE_LABEL,
  SAME_MOMENT_MS,
  VOUCH_DENOUNCED_LABEL,
  VOUCH_TRUSTED_LABEL,
  VOUCH_UNVOUCHED_LABEL,
  decide,
  enforceOpenLimit,
  parseMaintainers,
  parseVouchList,
  resolveAuthorTrust,
  sweep,
  syncIssueVouch,
  syncPrVouch,
};
