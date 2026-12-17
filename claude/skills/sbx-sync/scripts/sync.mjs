#!/usr/bin/env node
// Sync ~/.claude/skills and ~/.claude/agents to a Sandblocks sandbox over ssh.
// Usage: node sync.mjs <full-id | short-id (id prefix, e.g. 5f37b8c5) | sbx-<id>>
//
// - Target on the sandbox: /workspace/.sandbox-ssh-claude when it exists (persistent; the sandbox's
//   ~/.claude/{skills,agents} link to it), otherwise ~/.claude.
// - Symlinks are followed locally, so the sandbox gets real files (no symlinks).
// - Additive: files deleted locally are NOT removed on the sandbox.
// - skills/synced is skipped (app-generated, gitignored in the dotfiles repo).
// - Needs macOS/bsdtar locally (uses `tar --no-xattrs`) and GNU tar on the sandbox.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";

const CLAUDE_DIR = join(homedir(), ".claude");
const ROOTS = ["skills", "agents"];
const SKIP_DIRS = new Set(["skills/synced"]);
const SKIP_FILES = new Set([".DS_Store"]);
const FULL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHORT_ID = /^[0-9a-f]{4,}$/;
const SSH_OPTS = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20"];
const MAX_LISTED_PATHS = 10;
// Newer sandboxes keep skills/agents/plugins in /workspace (persistent) and symlink ~/.claude/<x> to it.
// Extracting through ~/.claude would replace those symlinks, so write to the real folder instead.
const SANDBOX_PERSISTENT_DIR = "/workspace/.sandbox-ssh-claude";

const fail = (msg) => {
  console.error(`sbx-sync: ${msg}`);
  process.exit(1);
};

const ssh = (host, command) =>
  execFileSync("ssh", [...SSH_OPTS, host, command], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

// ---- 1. resolve the target sandbox (full id, plus status when listed) and its folder --
function listSandboxes() {
  try {
    return JSON.parse(execFileSync("fyx", ["sandbox", "list", "--all", "--json"], { encoding: "utf8" }));
  } catch (e) {
    fail(`could not list sandboxes with \`fyx sandbox list --json\`: ${e.message}`);
  }
}

function resolveSandbox(input) {
  const wanted = input.trim().replace(/^sbx-/, "").toLowerCase();
  const isFull = FULL_ID.test(wanted);
  if (!isFull && !SHORT_ID.test(wanted)) fail(`"${input}" is not a sandbox id (use a full id or at least 4 hex characters)`);

  const list = listSandboxes();
  const matches = list.filter((s) => (isFull ? s.id === wanted : s.id.startsWith(wanted)));
  if (matches.length === 1) return matches[0];
  if (isFull) return { id: wanted }; // not in our list (e.g. someone else's session sandbox): try it anyway
  const known = list.map((s) => `${s.id.slice(0, 8)} (${s.name})`).join(", ") || "none";
  fail(
    matches.length === 0
      ? `no sandbox matches "${input}". Known sandboxes: ${known}`
      : `"${input}" is ambiguous: ${matches.map((s) => s.id).join(", ")}`,
  );
}

// Absolute folder on the sandbox that receives skills/ and agents/.
function remoteClaudeDir(host) {
  return ssh(host, `if [ -d ${SANDBOX_PERSISTENT_DIR} ]; then echo ${SANDBOX_PERSISTENT_DIR}; else echo "$HOME/.claude"; fi`).trim();
}

// ---- 2. local files (symlinks followed) ------------------------------------
function localFiles() {
  const out = new Map(); // "skills/x/SKILL.md" -> sha256
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const rel = relative(CLAUDE_DIR, full);
      if (SKIP_FILES.has(entry) || SKIP_DIRS.has(rel)) continue;
      const st = statSync(full); // follows symlinks
      if (st.isDirectory()) walk(full);
      else if (st.isFile()) out.set(rel, createHash("sha256").update(readFileSync(full)).digest("hex"));
    }
  };
  for (const root of ROOTS) walk(join(CLAUDE_DIR, root));
  return out;
}

// ---- 3. stream a dereferenced tar to the sandbox ---------------------------
function copy(host, remoteDir) {
  return new Promise((resolve, reject) => {
    const tar = spawn(
      "tar",
      ["-chf", "-", "--no-xattrs", ...[...SKIP_DIRS, ...SKIP_FILES].map((p) => `--exclude=${p}`), ...ROOTS],
      { cwd: CLAUDE_DIR, env: { ...process.env, COPYFILE_DISABLE: "1" }, stdio: ["ignore", "pipe", "inherit"] },
    );
    const remote = spawn("ssh", [...SSH_OPTS, host, `mkdir -p '${remoteDir}' && tar -xf - -C '${remoteDir}' --no-same-owner`], {
      stdio: ["pipe", "inherit", "inherit"],
    });
    tar.stdout.pipe(remote.stdin);
    remote.stdin.on("error", () => {}); // ssh died first: reported by its exit code below
    let tarCode;
    tar.on("error", reject);
    tar.on("close", (code) => (tarCode = code));
    remote.on("error", reject);
    remote.on("close", (code) =>
      code === 0 && tarCode === 0 ? resolve() : reject(new Error(`tar exit ${tarCode}, ssh exit ${code}`)),
    );
  });
}

// ---- 4. read what the sandbox now has --------------------------------------
function remoteState(host, remoteDir) {
  const out = ssh(
    host,
    `cd '${remoteDir}' && find skills agents -type f -exec sha256sum {} + ; echo "SYMLINKS $(find skills agents -type l | wc -l)"; echo "JUNK $(find skills agents -name '._*' | wc -l)"`,
  );
  const files = new Map();
  let symlinks = 0;
  let junk = 0;
  for (const line of out.split("\n")) {
    const hash = line.split(" ", 1)[0];
    if (hash === "SYMLINKS") symlinks = Number(line.split(" ")[1]);
    else if (hash === "JUNK") junk = Number(line.split(" ")[1]);
    else if (line.trim()) files.set(line.slice(hash.length + 2), hash); // "<hash>  <path>"
  }
  return { files, symlinks, junk };
}

// ---- main ------------------------------------------------------------------
const input = process.argv[2];
if (!input || input.startsWith("-")) fail("usage: sync.mjs <full-id | short-id | sbx-<id>>");

const sandbox = resolveSandbox(input);
const host = `sbx-${sandbox.id}`;
if (sandbox.status && sandbox.status !== "SANDBOX_STATUS_READY") {
  fail(`sandbox ${sandbox.id.slice(0, 8)} is ${sandbox.status}. Resume it first: fyx sandbox resume ${sandbox.id.slice(0, 8)}`);
}
console.log(`Target: ${host}`);

try {
  ssh(host, "true");
} catch {
  fail(`cannot ssh to ${host}. Try \`fyx sandbox setup\`, or check the sandbox is running.`);
}

let local;
try {
  local = localFiles();
} catch (e) {
  fail(`cannot read local skills/agents (broken symlink or missing folder?): ${e.message}`);
}
let remoteDir;
try {
  remoteDir = remoteClaudeDir(host);
} catch (e) {
  fail(`cannot find the target folder on ${host}: ${e.message}`);
}
console.log(`Copying ${local.size} files (skills + agents, symlinks resolved) to ${remoteDir}...`);
await copy(host, remoteDir).catch((e) => fail(`copy failed: ${e.message}`));

let remote;
try {
  remote = remoteState(host, remoteDir);
} catch (e) {
  fail(`copied, but could not verify on the sandbox: ${e.message}`);
}
const missing = [...local.keys()].filter((p) => !remote.files.has(p));
const different = [...local].filter(([p, h]) => remote.files.has(p) && remote.files.get(p) !== h).map(([p]) => p);
const extra = remote.files.size - (local.size - missing.length);

if (missing.length || different.length || remote.symlinks || remote.junk) {
  console.error(
    `Verification FAILED: missing=${missing.length} different=${different.length} symlinks=${remote.symlinks} junk=${remote.junk}`,
  );
  for (const p of [...missing, ...different].slice(0, MAX_LISTED_PATHS)) console.error(`  ${p}`);
  process.exit(1);
}
// Guard against a false success: Claude on the sandbox reads ~/.claude/skills, so it must resolve to what we wrote.
try {
  const [active, written] = ssh(host, `readlink -f "$HOME/.claude/skills"; readlink -f '${remoteDir}/skills'`).trim().split("\n");
  if (active !== written) {
    console.warn(
      `WARNING: ${host}:~/.claude/skills resolves to "${active}", not ${written}. Claude on the sandbox will not see the synced files.`,
    );
  }
} catch (e) {
  fail(`copied and verified, but could not check ~/.claude/skills on the sandbox: ${e.message}`);
}
console.log(`OK: ${local.size} files match by checksum, 0 symlinks, 0 junk.` + (extra ? ` (${extra} extra remote files kept; sync is additive.)` : ""));
