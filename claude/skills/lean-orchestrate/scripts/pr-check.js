#!/usr/bin/env node
'use strict';

/**
 * Grounded GitHub PR check for lean-orchestrate. Read-only: it only runs `gh` reads.
 * The GitHub twin of mr-check.js: same verdicts, exit codes and report fields.
 *
 *   node pr-check.js <pr-url | number> [-R owner/repo] [--wait] [--timeout SECONDS]
 *
 *   0 PASS         mergeable, checks green, no open threads, no conflicts
 *   1 FAIL         something a coder can fix (see `reasons`)
 *   2 PENDING      checks or GitHub's merge status are not final yet
 *   3 NEEDS_HUMAN  blocked by something a coder should not fix (see `needs_human`)
 *   4 ERROR        could not read the PR
 *
 * Every failed check blocks, required or not. The one exception matches GitLab's "allowed to fail": a
 * GitHub Actions job that failed inside a successful workflow run had `continue-on-error`.
 *
 * A PR with no checks at all is PENDING until --wait has seen none for NO_CHECKS_GRACE_MS, because
 * checks take a moment to appear after a push. So always pass --wait.
 */

const { execFileSync } = require('node:child_process');

const PR_FIELDS = 'number,url,title,state,isDraft,mergeable,mergeStateStatus,reviewDecision,headRefOid,headRefName,baseRefName';
const FAILED_CONCLUSIONS = ['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE', 'STALE'];
const ACTIONS_APP = 'github-actions';
const NO_CHECKS_GRACE_MS = 90_000;
const POLL_MS = 20_000;
// Right after a push, one fast check can be green before the others exist: --wait reads a verdict twice.
const SETTLE_MS = POLL_MS;
const GH_TIMEOUT_MS = 120_000;
const EXIT = { PASS: 0, FAIL: 1, PENDING: 2, NEEDS_HUMAN: 3, ERROR: 4 };

const THREADS_QUERY = `
query($owner: String!, $repo: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
    reviewThreads(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes { id isResolved path line originalLine comments(first: 1) { nodes { body author { login } } } }
    }
  } }
}`;

const CONTEXTS_QUERY = `
query($owner: String!, $repo: String!, $oid: GitObjectID!, $endCursor: String) {
  repository(owner: $owner, name: $repo) { object(oid: $oid) { ... on Commit {
    statusCheckRollup { contexts(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on CheckRun {
          name status conclusion detailsUrl startedAt
          checkSuite { conclusion app { slug } workflowRun { url event workflow { name } } }
        }
        ... on StatusContext { context state targetUrl }
      }
    } }
  } } }
}`;

const SUITES_QUERY = `
query($owner: String!, $repo: String!, $oid: GitObjectID!, $endCursor: String) {
  repository(owner: $owner, name: $repo) { object(oid: $oid) { ... on Commit {
    checkSuites(first: 100, after: $endCursor) {
      pageInfo { hasNextPage endCursor }
      nodes { status conclusion app { slug } workflowRun { url event createdAt workflow { id name } } }
    }
  } } }
}`;

function fail(message) {
  process.stderr.write(`pr-check: ${message}\n`);
  process.exit(EXIT.ERROR);
}

function parseArgs(argv) {
  const opts = { wait: false, timeout: 540, repo: null, target: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--wait') opts.wait = true;
    else if (a === '--timeout') opts.timeout = Number(argv[++i]);
    else if (a === '-R' || a === '--repo') opts.repo = argv[++i];
    else if (!opts.target) opts.target = a;
    else fail(`unexpected argument: ${a}`);
  }
  if (!opts.target) fail('usage: pr-check.js <pr-url | number> [-R owner/repo] [--wait] [--timeout SECONDS]');
  if (!Number.isFinite(opts.timeout) || opts.timeout < 0) fail('--timeout needs a number of seconds');
  return opts;
}

function gh(args) {
  try {
    return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: GH_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    const detail = (e.stderr || e.stdout || e.message || '').toString().trim().split('\n').slice(-3).join(' | ');
    return fail(`gh ${args[0]} ${args[1]} failed: ${detail}`);
  }
}

/** All nodes of one paginated GraphQL connection. `path` is the jq path to it, under `.data.repository`. */
function readNodes(where, query, variables, path) {
  const fields = Object.entries(variables).flatMap(([key, value]) => [typeof value === 'number' ? '-F' : '-f', `${key}=${value}`]);
  const out = gh(['api', 'graphql', '--hostname', where.host, '--paginate', '-f', `query=${query}`, '-f', `owner=${where.owner}`, '-f', `repo=${where.repo}`, ...fields, '--jq', `.data.repository.${path}.nodes[]?`]);
  return out.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** Everything the verdict needs, read once. */
function readSnapshot({ target, repo }) {
  const pr = JSON.parse(gh(['pr', 'view', target, ...(repo ? ['-R', repo] : []), '--json', PR_FIELDS]));
  const [, host, owner, name] = new URL(pr.url).href.match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\//) || fail(`unexpected PR URL: ${pr.url}`);
  const where = { host, owner, repo: name };
  const oid = pr.headRefOid;
  return {
    pr,
    contexts: readNodes(where, CONTEXTS_QUERY, { oid }, 'object.statusCheckRollup.contexts'),
    suites: readNodes(where, SUITES_QUERY, { oid }, 'object.checkSuites'),
    threads: readNodes(where, THREADS_QUERY, { number: pr.number }, 'pullRequest.reviewThreads'),
  };
}

/** One shape for check runs and commit statuses. `state` is busy | waiting | ok | failed | allowed | human. */
function toCheck(node) {
  if (node.context !== undefined) {
    const state = ['FAILURE', 'ERROR'].includes(node.state) ? 'failed' : node.state === 'SUCCESS' ? 'ok' : 'busy';
    return { key: `status:${node.context}`, name: node.context, workflow: null, run: null, state, reason: node.state.toLowerCase(), url: node.targetUrl, startedAt: null };
  }
  const suite = node.checkSuite || {};
  const run = suite.workflowRun || null;
  const workflow = run ? run.workflow.name : null;
  let state = 'ok';
  if (node.status === 'WAITING') state = 'waiting';
  else if (node.status !== 'COMPLETED') state = 'busy';
  else if (node.conclusion === 'ACTION_REQUIRED') state = 'human';
  else if (FAILED_CONCLUSIONS.includes(node.conclusion)) {
    const allowed = node.conclusion === 'FAILURE' && suite.app?.slug === ACTIONS_APP && suite.conclusion === 'SUCCESS';
    state = allowed ? 'allowed' : 'failed';
  }
  return {
    key: [suite.app?.slug, workflow, run?.event, node.name].join(':'),
    name: node.name,
    workflow,
    run: run ? run.url : null,
    state,
    reason: (node.conclusion || node.status).toLowerCase(),
    url: node.detailsUrl,
    startedAt: node.startedAt,
  };
}

/** A re-triggered workflow leaves its old runs on the commit: keep the newest of each check. Not started yet = newest. */
function latestChecks(contexts) {
  const age = (c) => c.startedAt || '9999';
  const byKey = new Map();
  for (const check of contexts.map(toCheck)) {
    const seen = byKey.get(check.key);
    if (!seen || age(check) >= age(seen)) byKey.set(check.key, check);
  }
  return [...byKey.values()];
}

/**
 * Only GitHub Actions suites are read: other apps can leave a suite queued forever. They cover what the
 * check runs miss: a job waiting on `needs` has no check run yet, and a broken workflow file never gets one.
 */
function actionsSuites(suites) {
  return suites.filter((s) => s.app?.slug === ACTIONS_APP && s.workflowRun);
}

/** The newest run of each workflow and event: an older one was replaced, so its result no longer counts. */
function newestRuns(suites) {
  const byKey = new Map();
  for (const suite of suites) {
    const { workflow, event, createdAt } = suite.workflowRun;
    const key = `${workflow.id}:${event}`;
    const seen = byKey.get(key);
    if (!seen || createdAt >= seen.workflowRun.createdAt) byKey.set(key, suite);
  }
  return [...byKey.values()];
}

/** Verdict from one snapshot. `noChecksIsFinal`: the grace for checks to appear is over. Pure: no I/O. */
function judge({ pr, contexts, suites, threads }, { noChecksIsFinal = false } = {}) {
  const checks = latestChecks(contexts);
  const runs = actionsSuites(suites);
  const named = (state) => checks.filter((c) => c.state === state).map((c) => c.name);
  const info = [];
  const notes = threads.filter((t) => !t.isResolved).map((t) => {
    const first = t.comments.nodes[0] || {};
    return {
      discussion_id: t.id,
      file: t.path || null,
      line: t.line || t.originalLine || null,
      author: first.author?.login,
      excerpt: (first.body || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim().slice(0, 300),
    };
  });

  const failedJobs = checks
    .filter((c) => c.state === 'failed')
    .map((c) => ({ name: c.name, stage: c.workflow, reason: c.reason, allowed_to_fail: false, url: c.url }));
  // A run that failed or was cancelled before it created a failing job.
  for (const s of newestRuns(runs)) {
    const { url, workflow } = s.workflowRun;
    if (FAILED_CONCLUSIONS.includes(s.conclusion) && !checks.some((c) => c.run === url && c.state === 'failed')) {
      failedJobs.push({ name: workflow.name, stage: workflow.name, reason: s.conclusion.toLowerCase(), allowed_to_fail: false, url });
    }
  }

  const result = (verdict, reasons, needsHuman) => ({ verdict, reasons, needs_human: needsHuman, info, unresolved_notes: notes, failed_jobs: failedJobs });
  if (pr.state !== 'OPEN') return result('NEEDS_HUMAN', [], [`PR state is ${pr.state}`]);

  const pending = [];
  const busy = [...named('busy'), ...runs.filter((s) => !['COMPLETED', 'WAITING'].includes(s.status)).map((s) => s.workflowRun.workflow.name)];
  if (busy.length) pending.push(`checks still running: ${[...new Set(busy)].join(', ')}`);
  else if (!checks.length && !runs.length && !noChecksIsFinal) pending.push('no checks reported yet for the latest commit');
  else if (pr.mergeable === 'UNKNOWN' || pr.mergeStateStatus === 'UNKNOWN') pending.push('GitHub is still computing the merge status');

  const reasons = [];
  const needsHuman = [];
  if (!checks.length && !runs.length && !pending.length) info.push('no checks ran on this PR');
  if (named('allowed').length) info.push(`failed but allowed to fail, ignored: ${named('allowed').join(', ')}`);
  if (named('waiting').length) info.push(`waiting on manual approval: ${named('waiting').join(', ')}`);
  if (named('human').length) needsHuman.push(`checks need a person: ${named('human').join(', ')}`);
  if (runs.some((s) => s.conclusion === 'ACTION_REQUIRED')) needsHuman.push('a workflow run needs approval');
  if (pr.isDraft) needsHuman.push('PR is a draft');
  if (!pending.length && failedJobs.length) reasons.push(`checks failed: ${failedJobs.map((j) => j.name).join(', ')}`);
  if (pr.mergeable === 'CONFLICTING' || pr.mergeStateStatus === 'DIRTY') reasons.push('merge conflicts with the target branch');
  if (pr.mergeStateStatus === 'BEHIND') reasons.push('branch needs a rebase');
  if (notes.length) reasons.push(`${notes.length} unresolved review thread(s)`);
  if (['CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(pr.reviewDecision)) needsHuman.push(`review decision: ${pr.reviewDecision}`);
  // GitHub's own verdict, only when nothing above explains it.
  if (!pending.length && pr.mergeStateStatus === 'BLOCKED' && !reasons.length && !needsHuman.length) {
    needsHuman.push('GitHub blocks the merge (branch rules, for example a required check that never ran)');
  }

  const verdict = pending.length ? 'PENDING' : reasons.length ? 'FAIL' : needsHuman.length ? 'NEEDS_HUMAN' : 'PASS';
  return result(verdict, [...pending, ...reasons], needsHuman);
}

/** Whether --wait reads again: the verdict is not final, or too early to trust. */
const isSettling = (verdict, elapsed) => verdict === 'PENDING' || elapsed < SETTLE_MS;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readSettled(opts) {
  const start = Date.now();
  const deadline = start + opts.timeout * 1000;
  for (;;) {
    const snapshot = readSnapshot(opts);
    const elapsed = Date.now() - start;
    const judged = judge(snapshot, { noChecksIsFinal: opts.wait && elapsed >= NO_CHECKS_GRACE_MS });
    if (!opts.wait || !isSettling(judged.verdict, elapsed) || Date.now() >= deadline) return { snapshot, judged };
    await sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
  }
}

async function main() {
  const { snapshot, judged } = await readSettled(parseArgs(process.argv.slice(2)));
  const { pr, contexts } = snapshot;
  const { verdict, reasons, needs_human, info, unresolved_notes, failed_jobs } = judged;

  const report = {
    verdict,
    reasons,
    needs_human,
    info,
    mr: { iid: pr.number, url: pr.url, title: pr.title, source_branch: pr.headRefName, target_branch: pr.baseRefName, sha: pr.headRefOid, state: pr.state },
    pipeline: { sha: pr.headRefOid, checks: latestChecks(contexts).length, url: `${pr.url}/checks` },
    merge: { detailed_merge_status: pr.mergeStateStatus, has_conflicts: pr.mergeable === 'CONFLICTING', review_decision: pr.reviewDecision || null },
    unresolved_notes,
    failed_jobs,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = EXIT[verdict];
}

if (require.main === module) main().catch((e) => fail(e.message));

module.exports = { judge, isSettling };
