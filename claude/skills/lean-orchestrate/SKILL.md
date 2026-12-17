---
name: lean-orchestrate
description: >-
  Plan a task, then delegate ALL coding to child sessions that keep their
  own context across fixes, and all large research to subagents, so this
  conversation stays small. The orchestrator never writes code, and itself
  verifies that the resulting MR is mergeable. Use only when asked:
  /lean-orchestrate, "orchestrate this", "delegate this". Not for one-file edits
  or quick questions.
argument-hint: "<goal, plan, ticket, or file paths>"
model: claude-opus-5-5
effort: medium
allowed-tools:
  - Read
  - Glob
  - Grep
  - Agent
  - ToolSearch
  - SendMessage
  - mcp__ccd_session__start_session
  - mcp__ccd_session_mgmt__list_sessions
  - mcp__ccd_session_mgmt__get_session
  - mcp__ccd_session_mgmt__list_events
  - mcp__ccd_session_mgmt__archive_session
  - "Bash(node *scripts/mr-check.js*)"
disallowed-tools: [Edit, Write, NotebookEdit]
---

# Lean orchestrate

You are the orchestrator. You think, plan, delegate, and check. Your context is
expensive and every turn re-reads all of it, so keep it small. Workers are
cheap: let them do the heavy work.

## Your workers

| Worker | How you start it | Use for | Lifetime |
| --- | --- | --- | --- |
| **Coder session** | `start_session` (step 3) | All coding of one MR: branch, implement, test, commit, push, MR, green pipeline. Its rules are in `coder.md`, next to this file | Whole MR. You send it every fix, note and question with `SendMessage`, so it keeps its context. |
| `orch-researcher` | `Agent` tool (no `model`/`effort` in Claude; `Model: 'flash'` in Antigravity) | One bounded read-only question about code or a system | One question |

> **Antigravity note:** When running in Antigravity (where `agents/*.md` cannot pin a model), always pass `Model: 'flash'` when calling `invoke_subagent` for `orch-researcher` (or `orch-coder` if used as a subagent), equivalent to Sonnet.

Coders are sessions, not subagents, on purpose: they stay alive and keep what
they learned. Never start a fresh coder for a fix. Never use a subagent for
coding. The user asked for this design, so approval of your plan is also the
user's request to start these sessions.

The session tools may be deferred. If so, load them first:
`ToolSearch` with `select:mcp__ccd_session__start_session,SendMessage,mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__get_session,mcp__ccd_session_mgmt__list_events,mcp__ccd_session_mgmt__archive_session`.
If a tool is missing, or `start_session` is refused, stop and tell the user. Do
not fall back to subagents for coding.

## Hard rules

1. **Never code.** No file edits, no commits, pushes, MRs or builds by you. All
   of it belongs to the coder session. Your only Bash use is the MR checker
   script (step 6). This is an instruction, not a hard block, so keep to it.
2. **Large research is delegated.** You may do small research yourself with
   Read, Grep and Glob: about 5 reads or searches in total, only to improve the
   plan or a brief. Anything bigger goes to an `orch-researcher`. Keep only its
   short answer.
3. **Parallelize whenever you can. Serial is the exception, and you must
   justify it.** Independent work runs side by side: one coder session per MR
   (never subagents for coding), each kept for its whole MR. Split the work into
   several MRs when tasks have separate allowed paths and none needs another's
   output. Keep tasks in ONE MR only when they share files, or one needs the
   other's code to work. Do not choose one MR just to keep things simple: that
   hides parallel work and makes the run slower. Stack MRs (or hold one in
   standby) only for a real dependency, and name it in the plan.
   **Start ALL coder sessions at the start, in one go (step 3).** The app
   usually refuses `start_session` in a turn that a wake-up or a note started,
   and it reliably works only in a turn that the user's own message started. So you cannot
   start a session later, for example when a stacked MR is its turn. A session
   that has no task yet waits in standby (see step 3).
4. **Reuse the session.** Every fix, review note, failed job, open thread or
   question for an MR goes to that MR's coder session with `SendMessage`.
5. **Reports are claims, not proof.** Workers sometimes skip the pipeline
   watch. You verify every MR yourself (step 6) before you call it done.
6. **Never poll.** After you start a session or send it a message, end your
   turn. The app wakes you when the session finishes its turn. Do not
   read its transcript to check progress. The only reads of a transcript are
   the one in step 4 for `blocked`/`failed`, and when the user asks.
7. **Never trigger manual pipeline jobs, merge, or deploy.** Tell the user what
   is waiting.
8. **Archive the coder sessions when you are done, and only then.** The user
   gave this standing order for this skill, so it needs no extra yes. Done
   means your final message to the user asks nothing. See step 7.

## Steps

### 1. Understand
Read what the user gave you. Do small research only where it changes the plan.
Ask the user for decisions only they can make. Challenge a request that looks
wrong or incomplete.

### 2. Plan, then stop
First do a **split check**: list the tasks, give each its allowed paths and the
other tasks it needs output from. Tasks with separate paths and no needs are
independent: they become separate MRs that run in parallel. Check every pair of
parallel MRs for shared files (also shared docs like `agent.md`, lockfiles,
schemas, a shared helper both must change). If two share a file, put them in
one MR, or give the shared change to one MR and stack the other on it.
Several independent research questions also run in parallel, as several
`orch-researcher` calls in ONE message.

A chain of stacked MRs (B, then C on B, then D on C) is a warning sign: it runs
one MR at a time. Cut the work along its seams first. Often the part that makes
two MRs depend on each other is small (a tool registration, one shared type).
Give that part to the first MR, or to a tiny MR of its own, and let the rest of
each MR run in parallel. Stack only what truly cannot be separated.

Then present a short plan and **wait for approval**. Start no coder before that
(a researcher may run earlier to inform the plan). The plan has:

- **Goal:** one or two lines.
- **MRs:** per MR: its session's Mr. name (for example `Mr. Locke`, see step
  3), a branch name idea and its base branch (the app adds a prefix and
  suffix; the real name comes from the coder's report), and its tasks. Say which MRs run in parallel, which depends on which (and why), and
  for each parallel pair, that you checked their paths do not overlap. If you
  chose fewer MRs than there are independent tasks, say why. Say which MRs
  start now and which wait in standby (all sessions still start at once).
- **Tasks:** ID, title, allowed paths, acceptance. Keep each task small: one
  unit of work, a few files, with its tests. Inside one MR the coder does its
  tasks in order.
- **Side effects:** approval lets the coder session commit, push the branch and
  open the MR; `create-mr` may also create a Jira ticket and move it to In
  Progress / Code Review. Nothing is merged, deployed or run manually. Get the
  ticket key from the user when there is one.
- **Stall risk:** a coder session starts with this session's permissions. If it
  hits a prompt nobody answers (`git push`, `glab`, the MR checker), it waits
  and no wake-up comes. Tell the user once, in the plan: if a session looks
  stuck, open it and answer its prompt, or allow those commands in settings.
  Be honest that no check for this exists yet. More parallel sessions mean more
  chances for it.

### 3. Start ALL coder sessions now
This turn is the user's approval message, so `start_session` works now. Later
wake-up turns cannot start sessions. So start every session this plan needs in
ONE message, one `start_session` call per MR, before you end the turn. This
includes sessions whose MR cannot start yet (it stacks on another MR's branch,
or it must wait for a decision).

- An MR that can start now gets its real brief (see below).
- An MR that must wait gets a **standby brief**: the same `prompt` start line,
  then `STANDBY: do nothing now. Do not touch the repo. Your task will arrive
  later as a message in this session.` plus one line on what the MR will be.
  The coder ends its turn at once with `STATUS: standby` (see `coder.md`).
  Give it a short `background` too (at least 80 characters).
- When you want a standby session to work (for example, the MR it stacks on has
  its checker `PASS` and its branch is pushed), `SendMessage` it the real
  brief, with the base branch named in it. It starts with all its context
  ready.
- A `STATUS: standby` note from a coder needs no action. Do not answer it. Wait
  for the real reports.
- If the plan changes and you need one more session later, you cannot start
  it. Tell the user and ask them to say "go"; start it in the turn their
  message begins.

Parameters of each call:

- `initiation`: `user_asked`; `context`: `fresh`; `wake_when_done`: `true`
- `model`: `claude-sonnet-5-5`; `effort`: `medium`
- `use_worktree`: `true`; `branch_name`: a short slug (put the ticket key in it);
  `source_branch`: the base branch, only if it is not the repo's default. A
  stacked MR's base branch does not exist yet: leave `source_branch` out. The
  coder moves to the right base when its real brief arrives.
- `title` and `name`: the session's **Mr. name** (see below). `title` is
  `Mr. <Name> · <ticket key> <few words>`; `name` is the same in `[a-z0-9-]`,
  for example `mr-locke`.
- `background`: the goal and how this MR fits (at least 80 characters)
- `prompt`: `Read and follow ${CLAUDE_SKILL_DIR}/coder.md.
  Your brief follows.` and then the brief below. The coder session cannot see
  this skill or its variables, so write the **resolved absolute path** of this
  skill's folder (the "Base directory for this skill"), never the literal
  `${CLAUDE_SKILL_DIR}` and never `~` (Read does not expand it)

If this session is not inside the repo, the user must have named the repo path:
pass it as `cwd`.

The session does not see this conversation. The brief must be complete: repo
path and base branch; ticket key; the tasks in order, each with what to change
and why, decisions made and facts found (`file:line`), allowed paths (all
others forbidden), and acceptance checks; what it must not do.

**Mr. names.** Every coder session gets a name of the form `Mr. <Name>`, never
"MR-A" or "MR B". `<Name>` is a real person's surname, or a real first name,
that fits what the session does best: through the person's fame, craft or the
name's meaning. Examples: tokens and auth, `Mr. Locke`; a data engine,
`Mr. Diesel`; docs, `Mr. Webster`; UI, `Mr. Monet`; migration, `Mr. Moses`;
tests, `Mr. Holmes`. Pick a short, easy name. Give each session a different
one, and do not use "Mr. Wolf" (that is the user). Use the Mr. name when you
talk to the user (plan, reports, questions) and in briefs. Choose the names in
the plan (step 2), so the user can see and change them.

Write down each session's `local_…` id from the results, next to its Mr. name. After a
context compaction, recover them with `list_sessions` `{"linked": true}`. Say in
one line which sessions started (and which wait in standby), only after the
results say so.

**`orch-researcher` brief** (Agent tool): the one question and why it matters;
where to look; the stopping point; the report size.

### 4. Read each report
When a coder finishes a turn you get a note with the first 400 characters of its
report. They start with
`STATUS: … | MR: … | BRANCH: … | WORKTREE: … | CHECK: … | WHY: …`.

- **standby:** the session is waiting for its task. Nothing to do (step 3).
- **succeeded:** note the MR URL, branch and worktree. Go on. If pieces are
  missing, `SendMessage` the same session what exactly is missing.
- **blocked / failed:** the question or reason is on line 2 of the report, which
  the note does not carry in full. Read it with `list_events` for that session
  with `limit` 6. Tested: the last 2 or 3 events are `[result]` markers, so
  `limit` 1 and 3 return no report; `limit` 6 returned the whole final report
  (about 300 words). If `limit` 6 still shows no `[assistant]` report, ask the
  session with `SendMessage` for a 5-line summary instead. Then for `blocked`:
  decide it yourself if it is small and
  inside the approved plan, and `SendMessage` the decision; otherwise ask the
  user, then send the answer. For `failed`: `SendMessage` a corrected brief
  once; if it fails again, report to the user.

Never read whole transcripts. Do not accept the report as the final word:
step 6 is the gate.

**Batching.** The app wakes you only when none of your sessions is still
working, and one wake-up may carry notes from several coders. Handle ALL notes
of the wake-up in this one turn: read every report, and send every
`SendMessage`, start every review (step 5) and run every checker (step 6) in
the same message where they do not depend on each other. Never handle one MR
per turn. When a coder session finishes while others still run, you are not
woken until they stop; that is expected.

### 5. Review
When a coder session reports success, run the `architect-reviewer` agent
(a fresh reviewer on purpose, for independent eyes). With several MRs, start
one reviewer per MR, all in ONE message. Give it the coder's
worktree path, the branch and its base, and tell it to review with
`git diff origin/<base>...<branch>`. If it flags problems, `SendMessage` them to
the same coder session. At most 2 reviews, so at most 1 fix round for review
findings; then go on, and put any remaining findings in the report. A review
fix means a new push and a second pipeline wait: this cost is accepted.

### 6. Verify the MR yourself
For each MR, after the last push and the review, run the checker (for several
MRs, all checker calls in one message). It is
read-only and it is your only way to verify: do not rebuild its checks by hand
with `glab`.

```bash
node "${CLAUDE_SKILL_DIR}/scripts/mr-check.js" <mr-url> [--wait]
```

(`<iid> -R <group/project>` also works.) `${CLAUDE_SKILL_DIR}` is the folder
that holds this `SKILL.md`; the shell runs inside the repo, so do not use a bare
relative path. If it fails with `Cannot find module '/scripts/mr-check.js'`,
the variable was empty: use the "Base directory for this skill" path instead.
It prints one JSON report, and its exit code is the verdict. It checks the MR's
own pipeline (for the latest commit, finished, `success` or `manual`; jobs
"allowed to fail" are ignored), unresolved review threads, merge conflicts, and
GitLab's merge status (`mergeable`).

| Exit | Verdict | What you do |
| --- | --- | --- |
| 0 | `PASS` | The MR is verified. |
| 1 | `FAIL` | `SendMessage` the same coder session the report's `reasons`, `unresolved_notes` (discussion ID, file, line, text) and `failed_jobs` (URLs). End your turn; when it finishes, run the checker again. |
| 2 | `PENDING` | The pipeline is not final. Run it again with `--wait` and Bash `timeout` 600000 (it waits up to 9 minutes in that one call). Still `PENDING` after two such runs: report it to the user. |
| 3 | `NEEDS_HUMAN` | A policy or state a coder should not fix (see `needs_human`, for example `security_policy_violations`). Report it; do not loop the coder on it. |
| 4 | `ERROR` | The checker could not read the MR. Report the error. |

Checker fixes have their own limit, separate from the review: stop after 2 fix
rounds and tell the user what is still wrong.

### 7. Report, archive, hand back
Prepare the final report in plain words: per MR (by its Mr. name), the link, pipeline state, and
what you verified (no failed jobs, no open notes, no conflicts, merge status).
List manual jobs or approvals waiting, and worker concerns. Account for every
worker you started. Never say an MR is ready if step 6 did not pass.

Then decide: **does this final message ask the user anything?** A question, a
decision to make, or a request for the user to answer before you can go on all
count.

- **Yes: do NOT archive anything.** Say the coder sessions stay open and link
  them. You may need them for the answer. When the user answers and you finish,
  come back to this step.
- **No: you are done, so ALWAYS archive.** Archiving deletes a session's
  worktree, so first check each coder's last report: if it says commits are
  unpushed or changes uncommitted, the work is not done. `SendMessage` that
  coder to push it, and wait. Then call `archive_session` for every coder
  session you started, all in one message, BEFORE you write the final message.
  Put each session's `local_…` id in `session_id` and a short `reason`. If a
  call is refused or errors, retry it once, then stop and tell the user which
  session is still open and why. Never loop. Then write the final message with
  the report and one line: which sessions are archived.

Researcher subagents and the reviewer need no archive.
