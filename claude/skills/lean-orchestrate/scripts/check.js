#!/usr/bin/env node
'use strict';

/**
 * One checker command for both forges: runs pr-check.js (GitHub) or mr-check.js (GitLab) with the same
 * arguments and exit code. A URL says which forge it is; a bare number uses the `origin` remote.
 *
 *   node check.js <url | number> [-R repo] [--wait] [--timeout SECONDS]
 */

const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');

const ERROR = 4;

function originUrl() {
  try {
    return execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
}

/** 'pr-check.js', 'mr-check.js' or null. `origin` is only read when the arguments do not decide it. */
function pickScript(args, readOrigin = originUrl) {
  if (args.some((a) => /^https?:\/\/.+\/-\/merge_requests\/\d+/.test(a))) return 'mr-check.js';
  if (args.some((a) => /^https?:\/\/.+\/pull\/\d+/.test(a))) return 'pr-check.js';
  // Only the host counts: `scheme://user@host/path` or `user@host:path`.
  const host = readOrigin().trim().replace(/^\w+:\/\//, '').replace(/^[^@/]*@/, '').split(/[/:]/)[0];
  if (/github/i.test(host)) return 'pr-check.js';
  if (/gitlab/i.test(host)) return 'mr-check.js';
  return null;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const script = pickScript(args);
  if (!script) {
    process.stderr.write('check: cannot tell GitHub from GitLab. Pass the full PR or MR URL.\n');
    process.exit(ERROR);
  }
  const run = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { stdio: 'inherit' });
  process.exit(run.status ?? ERROR);
}

module.exports = { pickScript };
