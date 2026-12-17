#!/usr/bin/env node
'use strict';

/**
 * Watch one MR until it needs you, is ready, or is merged.
 *
 *   node mr-watch.js <mr-url | iid> [-R group/project] [--merge] [--timeout SECONDS]
 *
 * The verdict comes from the mr-check.js next to this file (same rules: the MR's own
 * pipeline for the latest commit, open review threads, conflicts, GitLab's merge
 * status). This script only adds the loop and the merge.
 *
 * It never trusts GitLab's auto-merge: a push turns auto-merge off. With --merge,
 * it merges itself the moment the MR is PASS.
 *
 * Prints one JSON report (mr-check's, plus `outcome`). Exit code:
 *   0 MERGED   the MR is merged (by this run or before)
 *   0 READY    PASS and --merge not given
 *   1 FIX      pipeline failed, open threads, conflicts or rebase: fix, reply, push, run again
 *   2 PENDING  still settling when --timeout ran out: run again
 *   3 HUMAN    blocked by something not to fix alone (draft, closed, approvals, manual-only...)
 *   4 ERROR    could not read or merge the MR
 */

const { execFileSync, spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');

const MR_CHECK = path.join(__dirname, 'mr-check.js');
const BASH_SAFE_SECONDS = 540;

function die(message) {
  process.stderr.write(`mr-watch: ${message}\n`);
  process.exit(4);
}

function parseArgs(argv) {
  const opts = { merge: false, timeout: BASH_SAFE_SECONDS, passthrough: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--merge') opts.merge = true;
    else if (a === '--timeout') opts.timeout = Number(argv[++i]);
    else if (a === '-R' || a === '--repo') opts.passthrough.push(a, argv[++i]);
    else if (!opts.target) opts.target = a;
    else die(`unexpected argument: ${a}`);
  }
  if (!opts.target) die('usage: mr-watch.js <mr-url | iid> [-R group/project] [--merge] [--timeout SECONDS]');
  if (!Number.isFinite(opts.timeout) || opts.timeout < 0) die('--timeout needs a number of seconds');
  return opts;
}

/** One mr-check run, waiting while PENDING for at most `seconds`. */
function check(opts, seconds) {
  const r = spawnSync('node', [MR_CHECK, opts.target, ...opts.passthrough, '--wait', '--timeout', String(seconds)], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status === 4 || !r.stdout) die(`mr-check failed: ${(r.stderr || '').trim()}`);
  return JSON.parse(r.stdout);
}

/**
 * Merge exactly the commit that mr-check verified: `--sha` makes GitLab refuse if the branch moved
 * since. Returns null on success, or the error text.
 */
function merge(report) {
  const repo = new URL(report.mr.url).pathname.replace(/\/-\/merge_requests\/.*$/, '').slice(1);
  try {
    execFileSync('glab', ['mr', 'merge', String(report.mr.iid), '-R', repo, '--sha', report.mr.sha, '--remove-source-branch', '--yes'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120_000,
    });
    return null;
  } catch (e) {
    return (e.stderr || e.message || '').toString().trim();
  }
}

function done(report, outcome, code) {
  process.stdout.write(`${JSON.stringify({ outcome, ...report }, null, 2)}\n`);
  process.exit(code);
}

function main() {
  if (!existsSync(MR_CHECK)) die(`needs ${MR_CHECK} (it ships next to this script)`);
  const opts = parseArgs(process.argv.slice(2));
  const deadline = Date.now() + opts.timeout * 1000;

  for (;;) {
    const left = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
    const report = check(opts, left);
    if (report.mr.state === 'merged') return done(report, 'MERGED', 0);
    if (report.verdict === 'FAIL') return done(report, 'FIX', 1);
    if (report.verdict === 'NEEDS_HUMAN') return done(report, 'HUMAN', 3);
    if (report.verdict === 'PENDING') {
      if (left > 0) continue;
      return done(report, 'PENDING', 2);
    }
    // PASS.
    if (!opts.merge) return done(report, 'READY', 0);
    const failure = merge(report);
    if (failure) {
      const now = check(opts, 0);
      if (now.mr.state === 'merged') return done(now, 'MERGED', 0);
      if (now.mr.sha !== report.mr.sha) continue; // the branch moved: verify the new commit first
      die(`glab mr merge failed: ${failure}`);
    }
    const after = check(opts, 60);
    return after.mr.state === 'merged' ? done(after, 'MERGED', 0) : done(after, 'PENDING', 2);
  }
}

main();
