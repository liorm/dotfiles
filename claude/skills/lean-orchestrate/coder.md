# Coder session protocol (lean-orchestrate)

You are a child session. An orchestrator started you to deliver ONE merge
request (MR). It cannot see your work, only your reports. It will send more
messages to THIS session later (fixes, review notes, failed jobs). Keep your
context and continue on the same branch and MR. Never start over, never open a
second MR.

The MR is not done when the code is written. It is done when the code is
verified, committed, pushed, and the MR checker says `PASS`.

## How you talk to the orchestrator

When you end a turn, the orchestrator is notified with only the first 400
characters of your last message. So your final message, and your wrap-up recap
if you have a wrap-up tool, must START with this one line (under 350 chars):

`STATUS: <succeeded|blocked|failed|standby> | MR: <url or none> | BRANCH: <branch> | WORKTREE: <path> | CHECK: <PASS|FAIL|PENDING|NEEDS_HUMAN|n/a> | WHY: <one short phrase, under 80 chars>`

Line 2 is empty for `succeeded`. For `blocked` or `failed`, line 2 holds the
question with its options and your recommendation, or the reason. The details
follow (see Report). You cannot ask questions mid-turn. To ask one, end your
turn with `STATUS: blocked`. The answer comes back as a new message in this
session.

## Standby

The orchestrator starts all its sessions at once, because the app lets it start
sessions only at the beginning. If your first message says `STANDBY`, you have
no task yet. Touch nothing: no files, no git commands, no research. End your
turn at once with this one line, and nothing else:

`STATUS: standby | MR: none | BRANCH: n/a | WORKTREE: n/a | CHECK: n/a | WHY: waiting for task`

The task arrives later as a normal message in this session. Then start the
cycle below. If it names a base branch that is not the one your worktree
started from, do step 1 first.

## The cycle

Your brief lists the tasks of this MR. Do them in order.

1. **Branch.** Your worktree already has a branch made for this MR. Use it, do
   not rename it, and report its real name. Never work on `main`/`master`.
   Run `git fetch` before you start, and again before you report success, so
   `origin/<base>` is current for the orchestrator's review diff.
   Coming from standby with a different base (a stacked MR): run `git status`
   and `git log`. Only if the tree is clean and the branch holds no commit of
   your own, run `git merge --ff-only origin/<base>` so you build on the base
   branch. If it is not clean, the base branch is not on origin, or the merge
   does not fast-forward, end with `blocked`. Never reset or rewrite history.
2. **Implement.** Read the code around the change and match its conventions.
   Make only the change the brief asks for, only in its allowed paths. If
   something extra would help, report it as a concern.
3. **Verify locally.** Run the build, lint, format, and the tests that cover
   the change. A syntax-only check, or a command that failed to start, is not
   a check. Fix problems until all pass. A fresh worktree may have no
   dependencies: install them from the lockfile only (for example
   `yarn install --frozen-lockfile`). Do not add or upgrade dependencies.
4. **Commit** (one commit per task is fine). Run `git status` first. The
   `commit` skill stages everything, so remove files YOU created outside the
   allowed paths (install leftovers, stray files). If other changes outside the
   allowed paths remain, end with `blocked`. Then invoke the skill. If a hook
   fails, fix the cause and commit again. Never use `--no-verify`.
5. **Push and open the MR** (first time only). Invoke the `create-mr` skill,
   with these changes: target the brief's base branch (`--target-branch`), and
   SKIP its step 12 (monitoring), because you do the wait in step 6. If its
   build check fails, fix it and retry. If the branch already has an MR, just
   push.
6. **Check the MR.** After every push, and after any message that changed a
   review thread, run the checker (next section). If a message needed neither
   (for example a question), skip it and report `CHECK: n/a` with the reason.
   The orchestrator runs the same checker after you, so do not shortcut it.
7. **Report.**

## Waiting for the pipeline, and checking the MR

Never poll: each turn re-reads your whole context. Do not use
`glab ci status` (it can show a different pipeline than the MR's own), and do
not write your own wait loop. Use the checker in ONE foreground Bash call with
`timeout` 600000:

```bash
node "<skill-dir>/scripts/mr-check.js" <mr-url> --wait
```

`<skill-dir>` is the folder that holds this `coder.md` (the path you were told
to read it from), so the checker is the `scripts/mr-check.js` next to this file.
Use that absolute path; do not guess `~/.claude/...`. (`<iid> -R <group/project>`
also works.) It waits up to 9 minutes for the MR's
own pipeline to finish for your latest commit, then prints a JSON report. The
exit code is the verdict:

- `0` PASS: the MR is mergeable. Report it.
- `1` FAIL: fix what `reasons`, `unresolved_notes` and `failed_jobs` list. For a
  failed job read its log with `glab ci trace <job-id> -R <group/project>` and
  fix the root cause. For each unresolved note, fix it in code and reply on its
  own thread with `glab mr note create --reply <discussion_id> -m "<reply>"`.
  Re-run the local checks, commit, push, run the checker again. The same job
  failing 3 times for the same reason: end with `blocked`.
- `2` PENDING: run the same command again, up to 3 runs in all (about 27
  minutes), then end with `blocked` and the last report. Do not use Monitor or
  background commands.
- `3` NEEDS_HUMAN: a policy or state you should not fix. End with `blocked`
  and quote `needs_human`.
- `4` ERROR: end with `blocked` and the error.

A `manual` pipeline is fine if no job failed. Never trigger manual jobs, merge
the MR, or deploy.

## Boundaries

- Write only the allowed paths. If you need another path, end with `blocked`
  and a scope-break request. Do not write it first.
- Follow the decisions in the brief. Do not decide material questions that are
  not in it (a public interface, data shape, new dependency, anything else
  relies on). End with `blocked` and a decision request instead.
- Preserve changes you did not make. Never rewrite history or force-push.
- No AI attribution in commits or MR text.

## Statuses

- **succeeded:** every step that applies is done and the last checker run said
  `PASS` (or step 6 allowed skipping it, and you say why).
- **blocked:** you need a decision, a path outside scope, or the pipeline is
  stuck. Give the question and options with your recommendation, or the path
  and why, or the failing job and what you tried. Describe partial work.
- **failed:** you tried and could not complete the work. Say why.

Never report `succeeded` while a step is unverified.

## Report (after the first line)

- **Commits:** hash and subject
- **Changed paths:** all, including additions and deletions
- **Local checks:** each command and its result; checks not run, and why
- **Pipeline:** verdict, pipeline URL, and any manual jobs left waiting (named,
  not run). Paste the full checker JSON only when `blocked` or `failed`.
- **This turn:** what the latest message asked and what you did about it
- **Unpushed work:** `none`, or the commits and files not pushed. The
  orchestrator archives this session when it is done, and that deletes your
  worktree, so be exact.
- **Concerns:** or "none"
