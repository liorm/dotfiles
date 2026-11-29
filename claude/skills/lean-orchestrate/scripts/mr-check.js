#!/usr/bin/env node
'use strict';

/**
 * Grounded MR check for lean-orchestrate. Read-only: it only runs `glab` reads.
 *
 *   node mr-check.js <mr-url | iid> [-R group/project] [--wait] [--timeout SECONDS]
 *
 * Prints one JSON report. The verdict is also the exit code:
 *   0 PASS         mergeable, pipeline green, no open threads, no conflicts
 *   1 FAIL         something a coder can fix (see `reasons`)
 *   2 PENDING      the MR's own pipeline or GitLab's merge status is not final yet
 *   3 NEEDS_HUMAN  blocked by something a coder should not fix (see `needs_human`)
 *   4 ERROR        could not read the MR
 *
 * --wait re-reads the MR while it is PENDING, up to --timeout seconds (default
 * 540, under the 10 minute Bash limit). A PENDING result after that: run again.
 */

const { execFileSync } = require('node:child_process');

const BUSY_PIPELINE = ['running', 'pending', 'created', 'waiting_for_resource', 'waiting_for_callback', 'preparing', 'scheduled', 'canceling'];
const FINAL_OK_PIPELINE = ['success', 'manual'];
const SETTLING_MERGE_STATUS = ['checking', 'unchecked', 'ci_still_running'];
const POLL_MS = 20_000;
const GLAB_TIMEOUT_MS = 120_000;
const EXIT = { PASS: 0, FAIL: 1, PENDING: 2, NEEDS_HUMAN: 3, ERROR: 4 };

function fail(message) {
  process.stderr.write(`mr-check: ${message}\n`);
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
  if (!opts.target) fail('usage: mr-check.js <mr-url | iid> [-R group/project] [--wait] [--timeout SECONDS]');
  if (!Number.isFinite(opts.timeout) || opts.timeout < 0) fail('--timeout needs a number of seconds');
  const url = opts.target.match(/^https?:\/\/[^/]+\/(.+?)\/-\/merge_requests\/(\d+)/);
  if (url) {
    opts.repo = opts.repo || url[1];
    opts.iid = url[2];
  } else if (/^\d+$/.test(opts.target)) {
    opts.iid = opts.target;
  } else {
    fail(`not an MR URL or number: ${opts.target}`);
  }
  return opts;
}

/** Run glab. `required: false` returns null on failure instead of stopping. */
function glab(args, { required = true } = {}) {
  try {
    return execFileSync('glab', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: GLAB_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    if (!required) return null;
    const detail = (e.stderr || e.stdout || e.message || '').toString().trim().split('\n').slice(-3).join(' | ');
    return fail(`glab ${args.join(' ')} failed: ${detail}`);
  }
}

const repoArgs = (repo) => (repo ? ['-R', repo] : []);

function readMr({ iid, repo }) {
  return JSON.parse(glab(['mr', 'view', iid, ...repoArgs(repo), '-F', 'json']));
}

/**
 * The MR's OWN head pipeline must exist, be for the latest commit, and have finished. (`glab ci status`
 * can show another pipeline of the same commit, so it is not used.) A merged-results pipeline runs on a
 * merge commit, so it is recognised by its ref instead of its sha.
 */
function pipelineReasons(mr) {
  const p = mr.head_pipeline;
  if (!p) return ['no pipeline yet for the latest commit'];
  const forLatest = p.sha === mr.sha || /^refs\/merge-requests\/\d+\/merge$/.test(p.ref || '');
  if (!forLatest) return ['pipeline is for an older commit than the latest'];
  return BUSY_PIPELINE.includes(p.status) ? [`pipeline is ${p.status}`] : [];
}

/** Everything that means "look again in a moment". Only open MRs can be pending. */
function pendingReasons(mr) {
  if (mr.state !== 'opened') return [];
  const reasons = pipelineReasons(mr);
  if (!reasons.length && SETTLING_MERGE_STATUS.includes(mr.detailed_merge_status)) reasons.push(`GitLab merge status is ${mr.detailed_merge_status}`);
  return reasons;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readSettledMr(opts) {
  const deadline = Date.now() + opts.timeout * 1000;
  let mr = readMr(opts);
  while (opts.wait && pendingReasons(mr).length && Date.now() < deadline) {
    await sleep(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
    mr = readMr(opts);
  }
  return mr;
}

/** Open review threads: a resolvable, unresolved, non-system note. Plain comments are not threads. */
function readUnresolvedNotes({ iid, repo }) {
  const discussions = JSON.parse(glab(['mr', 'note', 'list', iid, ...repoArgs(repo), '-F', 'json']) || '[]');
  return discussions
    .filter((d) => d.notes.some((n) => n.resolvable && !n.resolved && !n.system))
    .map((d) => {
      const first = d.notes[0];
      const pos = first.position || {};
      return {
        discussion_id: d.id,
        file: pos.new_path || pos.old_path || null,
        line: pos.new_line || pos.old_line || null,
        author: first.author && first.author.username,
        excerpt: (first.body || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim().slice(0, 300),
      };
    });
}

/**
 * Failed CI jobs of the MR's pipeline, from `glab orbit context`. Best effort: orbit prints text, so a
 * format change gives `null` here, never a wrong verdict (the verdict uses the pipeline status).
 * A job marked "allowed to fail" is not a failure.
 */
function readFailedJobs(repo, iid) {
  const text = glab(['orbit', 'context', `mr:${repo}!${iid}`], { required: false });
  if (text === null) return null;
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^\s*failed_jobs\[\d+\]:/.test(l));
  if (start < 0) return [];
  const jobs = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && /^ {0,2}\S/.test(line)) break;
    const m = line.match(/^ {4}(\S.*?) \(([^,()]+), ([^,()]+)(, allowed to fail)?\) (https?:\/\/\S+)\s*$/);
    if (m) jobs.push({ name: m[1], stage: m[2], reason: m[3], allowed_to_fail: Boolean(m[4]), url: m[5] });
  }
  return jobs.filter((j) => !j.allowed_to_fail);
}

/** Verdict from the MR, its open threads and its failed jobs. Pure: no I/O. */
function judge(mr, notes, failedJobs) {
  const p = mr.head_pipeline;
  const merge = mr.detailed_merge_status;
  const info = [];

  if (mr.state !== 'opened') return { verdict: 'NEEDS_HUMAN', reasons: [], needs_human: [`MR state is ${mr.state}`], info };

  const pending = pendingReasons(mr);
  const reasons = [];
  const needsHuman = [];

  if (mr.draft) needsHuman.push('MR is a draft');
  if (!pending.length) {
    if (p.status === 'failed') {
      const names = (failedJobs || []).map((j) => j.name).join(', ');
      reasons.push(`pipeline failed${names ? `: ${names}` : ''}`);
    } else if (!FINAL_OK_PIPELINE.includes(p.status)) {
      needsHuman.push(`pipeline is ${p.status}`);
    }
  }
  if (mr.has_conflicts) reasons.push('merge conflicts with the target branch');
  if (notes.length) reasons.push(`${notes.length} unresolved review thread(s)`);

  // GitLab's own verdict, only for what the checks above have not already explained.
  if (!pending.length && !['mergeable', 'conflict', 'draft_status'].includes(merge)) {
    if (merge === 'need_rebase') reasons.push('branch needs a rebase');
    else if (merge === 'ci_must_pass' && p.status === 'failed') { /* already reported as a failed pipeline */ }
    else if (merge === 'ci_must_pass' && p.status === 'manual') info.push('ci_must_pass: the pipeline is only waiting on manual jobs');
    else if (merge === 'discussions_not_resolved' && notes.length) { /* already reported as open threads */ }
    else needsHuman.push(`GitLab merge status: ${merge}`);
  }
  if (!pending.length && merge === 'conflict' && !mr.has_conflicts) needsHuman.push('GitLab merge status: conflict');

  const verdict = pending.length ? 'PENDING' : reasons.length ? 'FAIL' : needsHuman.length ? 'NEEDS_HUMAN' : 'PASS';
  return { verdict, reasons: [...pending, ...reasons], needs_human: needsHuman, info };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const mr = await readSettledMr(opts);
  const repo = opts.repo || new URL(mr.web_url).pathname.replace(/\/-\/merge_requests\/.*$/, '').slice(1);
  const notes = readUnresolvedNotes({ iid: opts.iid, repo });
  const p = mr.head_pipeline;
  const failedJobs = p && p.status === 'failed' ? readFailedJobs(repo, opts.iid) : [];
  const { verdict, reasons, needs_human, info } = judge(mr, notes, failedJobs);

  const report = {
    verdict,
    reasons,
    needs_human,
    info,
    mr: { iid: mr.iid, url: mr.web_url, title: mr.title, source_branch: mr.source_branch, target_branch: mr.target_branch, sha: mr.sha, state: mr.state },
    pipeline: p ? { id: p.id, sha: p.sha, ref: p.ref, status: p.status, url: p.web_url } : null,
    merge: { detailed_merge_status: mr.detailed_merge_status, has_conflicts: mr.has_conflicts, blocking_discussions_resolved: mr.blocking_discussions_resolved },
    unresolved_notes: notes,
    failed_jobs: failedJobs,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = EXIT[verdict];
}

if (require.main === module) main().catch((e) => fail(e.message));

module.exports = { judge, pendingReasons };
