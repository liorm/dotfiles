'use strict';

// node --test claude/skills/lean-orchestrate/scripts/*.test.js

const test = require('node:test');
const assert = require('node:assert');
const { judge, isSettling } = require('./pr-check.js');
const { pickScript } = require('./check.js');

const pr = { state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '' };
const workflowRun = { url: 'run/1', event: 'push', workflow: { name: 'ci' } };
const suite = (conclusion, status = 'COMPLETED') => ({ status, conclusion, app: { slug: 'github-actions' }, workflowRun });
const job = (name, conclusion, { status = 'COMPLETED', suiteConclusion = conclusion, startedAt = '2026-01-01T00:00:00Z' } = {}) => ({
  name,
  status,
  conclusion,
  detailsUrl: `job/${name}`,
  startedAt,
  checkSuite: { conclusion: suiteConclusion, app: { slug: 'github-actions' }, workflowRun },
});
const thread = (isResolved) => ({ id: 't1', isResolved, path: 'a.js', line: 3, comments: { nodes: [{ body: 'fix <!-- x --> this', author: { login: 'bot' } }] } });
const snap = (over = {}) => ({ pr, contexts: [job('test', 'SUCCESS')], suites: [suite('SUCCESS')], threads: [], ...over });

test('green PR passes', () => {
  assert.strictEqual(judge(snap()).verdict, 'PASS');
});

test('a failed check blocks', () => {
  const r = judge(snap({ contexts: [job('test', 'FAILURE')], suites: [suite('FAILURE')] }));
  assert.strictEqual(r.verdict, 'FAIL');
  assert.deepStrictEqual(r.failed_jobs.map((j) => j.name), ['test']);
});

test('a failed commit status blocks even when GitHub calls the PR UNSTABLE, not BLOCKED', () => {
  const r = judge(snap({ pr: { ...pr, mergeStateStatus: 'UNSTABLE' }, contexts: [{ context: 'coverage', state: 'FAILURE', targetUrl: 'u' }], suites: [] }));
  assert.strictEqual(r.verdict, 'FAIL');
});

test('continue-on-error job is ignored and named', () => {
  const r = judge(snap({ contexts: [job('lint', 'FAILURE', { suiteConclusion: 'SUCCESS' })] }));
  assert.strictEqual(r.verdict, 'PASS');
  assert.match(r.info.join(), /allowed to fail, ignored: lint/);
});

test('cancelled and timed out count as failures', () => {
  for (const conclusion of ['CANCELLED', 'TIMED_OUT']) assert.strictEqual(judge(snap({ contexts: [job('e2e', conclusion)] })).verdict, 'FAIL');
});

test('only the newest run of a check counts', () => {
  const old = job('test', 'CANCELLED', { startedAt: '2026-01-01T00:00:00Z' });
  const fresh = job('test', 'SUCCESS', { startedAt: '2026-01-02T00:00:00Z' });
  assert.strictEqual(judge(snap({ contexts: [old, fresh] })).verdict, 'PASS');
});

test('running job, or a workflow that has not created its next job yet, is pending', () => {
  assert.strictEqual(judge(snap({ contexts: [job('test', null, { status: 'IN_PROGRESS' })] })).verdict, 'PENDING');
  assert.strictEqual(judge(snap({ suites: [suite(null, 'IN_PROGRESS')] })).verdict, 'PENDING');
});

test('a queued suite of another app does not keep the PR pending', () => {
  const other = { status: 'QUEUED', conclusion: null, app: { slug: 'cursor' }, workflowRun: null };
  assert.strictEqual(judge(snap({ suites: [suite('SUCCESS'), other] })).verdict, 'PASS');
});

test('broken workflow file with no jobs fails', () => {
  assert.strictEqual(judge(snap({ contexts: [], suites: [suite('STARTUP_FAILURE')] })).verdict, 'FAIL');
});

test('a run cancelled before it had jobs fails', () => {
  assert.strictEqual(judge(snap({ contexts: [], suites: [suite('CANCELLED')] })).verdict, 'FAIL');
});

test('an older failed or cancelled run does not count once a newer one passed', () => {
  const run = (n) => ({ url: `run/${n}`, event: 'push', createdAt: `2026-01-0${n}T00:00:00Z`, workflow: { id: 'w', name: 'ci' } });
  for (const old of ['FAILURE', 'CANCELLED']) {
    const suites = [{ ...suite(old), workflowRun: run(1) }, { ...suite('SUCCESS'), workflowRun: run(2) }];
    assert.strictEqual(judge(snap({ suites })).verdict, 'PASS');
  }
});

test('a job waiting for approval passes with a note', () => {
  const r = judge(snap({ contexts: [job('deploy', null, { status: 'WAITING' })], suites: [suite(null, 'WAITING')] }));
  assert.strictEqual(r.verdict, 'PASS');
  assert.match(r.info.join(), /waiting on manual approval: deploy/);
});

test('no checks: pending until the grace is over, then pass with a note', () => {
  const none = snap({ contexts: [], suites: [] });
  assert.strictEqual(judge(none).verdict, 'PENDING');
  const r = judge(none, { noChecksIsFinal: true });
  assert.strictEqual(r.verdict, 'PASS');
  assert.match(r.info.join(), /no checks ran/);
});

test('open thread fails, resolved thread does not', () => {
  const r = judge(snap({ threads: [thread(false)] }));
  assert.strictEqual(r.verdict, 'FAIL');
  assert.strictEqual(r.unresolved_notes[0].excerpt, 'fix this');
  assert.strictEqual(judge(snap({ threads: [thread(true)] })).verdict, 'PASS');
});

test('missing approval needs a human', () => {
  assert.strictEqual(judge(snap({ pr: { ...pr, mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' } })).verdict, 'NEEDS_HUMAN');
});

test('conflicts and a branch behind are for the coder', () => {
  assert.strictEqual(judge(snap({ pr: { ...pr, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' } })).verdict, 'FAIL');
  assert.strictEqual(judge(snap({ pr: { ...pr, mergeStateStatus: 'BEHIND' } })).verdict, 'FAIL');
});

test('unexplained BLOCKED and a closed PR need a human', () => {
  assert.strictEqual(judge(snap({ pr: { ...pr, mergeStateStatus: 'BLOCKED' } })).verdict, 'NEEDS_HUMAN');
  assert.strictEqual(judge(snap({ pr: { ...pr, state: 'MERGED' } })).verdict, 'NEEDS_HUMAN');
});

test('--wait trusts no verdict on the first read', () => {
  for (const verdict of ['PASS', 'FAIL', 'NEEDS_HUMAN']) {
    assert.strictEqual(isSettling(verdict, 0), true);
    assert.strictEqual(isSettling(verdict, 20_000), false);
  }
  assert.strictEqual(isSettling('PENDING', 500_000), true);
});

test('check.js picks the forge from the URL, then from origin', () => {
  const never = () => assert.fail('origin must not be read');
  assert.strictEqual(pickScript(['https://github.com/o/r/pull/1', '--wait'], never), 'pr-check.js');
  assert.strictEqual(pickScript(['https://git.corp.io/g/p/-/merge_requests/2'], never), 'mr-check.js');
  assert.strictEqual(pickScript(['7'], () => 'git@github.com:o/r.git'), 'pr-check.js');
  assert.strictEqual(pickScript(['7'], () => 'git@gitlab.corp.io:g/p.git'), 'mr-check.js');
  assert.strictEqual(pickScript(['7'], () => 'git@git.corp.io:g/p.git'), null);
  assert.strictEqual(pickScript(['7'], () => 'git@gitlab.corp.io:tools/github-sync.git'), 'mr-check.js');
  assert.strictEqual(pickScript(['7'], () => 'https://user@github.com/o/gitlab-tools\n'), 'pr-check.js');
});
