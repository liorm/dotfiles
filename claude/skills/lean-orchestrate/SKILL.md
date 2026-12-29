---
name: lean-orchestrate
description: >-
  Plan a task, then delegate ALL coding to child sessions that keep their
  own context across fixes, and all large research to subagents, so this
  conversation stays small. The orchestrator never writes code, and itself
  verifies that the resulting MR or PR is mergeable (GitLab or GitHub). Use only
  when asked: /lean-orchestrate, "orchestrate this", "delegate this". Not for
  one-file edits or quick questions.
argument-hint: "<goal, plan, ticket, issue, or file paths>"
model: claude-opus-5-6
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
  - mcp__t3-code__orchestrator_capabilities
  - mcp__t3-code__delegate_task
  - mcp__t3-code__t3_thread_send
  - mcp__t3-code__t3_thread_read
  - mcp__t3-code__t3_thread_list
  - mcp__t3-code__t3_thread_organize
  - "Bash(git remote get-url origin)"
  - "Bash(node *scripts/check.js*)"
disallowed-tools: [Edit, NotebookEdit]
---

# Lean orchestrate

You are the orchestrator. You think, plan, delegate, and check. Your context is
expensive and every turn re-reads all of it, so keep it small. Workers are
cheap: let them do the heavy work.

## First: detect the forge and the runtime

These are two separate choices. Make both before you plan, then read the two
files. They are next to this file and do not count against your research budget.

| Choice | How to detect | Read |
| --- | --- | --- |
| **Forge** (from the project) | Host of `git remote get-url origin`. Not inside the target repo (also inside a different one): host of the MR, PR or issue link the user gave | `forges/github.md` or `forges/gitlab.md` |
| **Runtime** (from the app you run in) | T3 tools (`delegate_task`) are loaded or listed as deferred: T3. Else `start_session` is: desktop | `runtimes/t3.md` or `runtimes/desktop.md` |

- If that host does not say GitHub or GitLab (a Jira link says nothing), ask the
  user. Do not guess, and do not look for the repo with other commands.
- The project's own agent instructions win over the forge file on where tickets
  live.
- If neither runtime fits, stop and tell the user. Do not fall back to
  subagents for coding.

Below, **MR** means a merge request (GitLab) or a pull request (GitHub), and
**ticket** means a Jira ticket or a GitHub issue. The runtime file says which
tool starts, messages, reads and closes a coder session.

## Your workers

| Worker | How you start it | Use for | Lifetime |
| --- | --- | --- | --- |
| **Coder session** | See the runtime file (step 3) | All coding of one MR: branch, implement, test, commit, push, MR, green checks. Its rules are in `coder.md`, next to this file | Whole MR. You send it every fix, note and question, so it keeps its context. |
| `orch-researcher` | `Agent` tool (no `model`/`effort` where the agent file pins them; `Model: 'flash'` in Antigravity) | One bounded read-only question about code or a system | One question |

> **Antigravity note:** When running in Antigravity (where `agents/*.md` cannot pin a model), always pass `Model: 'flash'` when calling `invoke_subagent` for `orch-researcher`, equivalent to Sonnet.

Coders are sessions, not subagents, on purpose: they stay alive and keep what
they learned. Never start a fresh coder for a fix. Never use a subagent for
coding. The user asked for this design, so approval of your plan is also the
user's request to start these sessions.

## Hard rules

1. **Never code.** No file edits, no commits, pushes, MRs or builds by you. All
   of it belongs to the coder session. The one file you may write is the plan
   file (step 2), never a file in the repo. Your only Bash use is reading the
   `origin` URL and the checker script (step 6). This is an instruction, not a
   hard block, so keep to it.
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
   hides parallel work and makes the run slower. Stack MRs only for a real
   dependency, and name it in the plan. The runtime file says when to start
   each coder session.
4. **Reuse the session.** Every fix, review note, failed job, open thread or
   question for an MR goes to that MR's coder session.
5. **Reports are claims, not proof.** Workers sometimes skip the check watch.
   You verify every MR yourself (step 6) before you call it done.
6. **Never poll.** After you start a session or send it a message, end your
   turn. The app wakes you when the session finishes its turn. Do not read its
   transcript to check progress. The only reads of a transcript are the one in
   step 4 for `blocked`/`failed`, and when the user asks.
7. **Never trigger manual pipeline jobs, merge, or deploy.** Tell the user what
   is waiting.
8. **Close the coder sessions when you are done, and only then.** The user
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
(a researcher may run earlier to inform the plan).

**The plan is a document, not a chat message.** First write the plan file,
`lean-plan-<short-slug>.md`, in your harness's scratchpad or plan directory, or
in a new temporary directory if it has neither. Then use the first way that
works:

1. **Artifact**, if your harness can publish or create one (its tool may be
   deferred, so search for it). Make it from the plan file and follow that
   tool's own rules. It stays private: never change its sharing.
2. **The Markdown file itself**, if there is no such way or it fails. Send it
   with `SendUserFile` if you have it; else give its full path.

Make it easy to scan: headings, a table of MRs and one of tasks, and a diagram
(Mermaid in Markdown) when an MR depends on another. No secrets or tokens in it.
When the plan changes, update the same artifact or file.

Your chat message then holds only the link, the decisions you need from the
user, and the request for approval. Do not repeat the plan there.

The plan has:

- **Goal:** one or two lines.
- **MRs:** per MR: its session's Mr. name (for example `Mr. Locke`, see step
  3), a branch name idea and its base branch, and its tasks. Say which MRs run
  in parallel, which depends on which (and why), and for each parallel pair,
  that you checked their paths do not overlap. If you chose fewer MRs than
  there are independent tasks, say why.
- **Tasks:** ID, title, allowed paths, acceptance. Keep each task small: one
  unit of work, a few files, with its tests. Inside one MR the coder does its
  tasks in order.
- **UX review:** which MRs may change UI files (components, pages, styles, UI
  copy), judged by their allowed paths. These also get `ux-reviewer` (step 5).
- **Coder model:** the provider, model and effort/thought setting chosen per
  the runtime file (or a question if the runtime file says to ask).
- **Side effects:** approval lets the coder session commit, push the branch and
  open the MR. The forge file lists what else it may do with tickets. Nothing is
  merged, deployed or run manually.
- **Stall risk:** as the runtime file describes it.

### 3. Start the coder sessions
This turn is the user's approval message. Start the sessions as the runtime file
says, one per MR.

The start of each coder's prompt is: `Read and follow
${CLAUDE_SKILL_DIR}/coder.md and ${CLAUDE_SKILL_DIR}/forges/<forge>.md.
Your brief follows.` and then the brief. The coder session cannot see this skill
or its variables, so write the **resolved absolute path** of this skill's folder
(the "Base directory for this skill"), never the literal `${CLAUDE_SKILL_DIR}`
and never `~` (Read does not expand it).

The session does not see this conversation. The brief must be complete: repo
path and base branch; ticket; the tasks in order, each with what to change and
why, decisions made and facts found (`file:line`), allowed paths (all others
forbidden), and acceptance checks; what it must not do.

**Mr. names.** Every coder session gets a name of the form `Mr. <Name>`, never
"MR-A" or "MR B". `<Name>` is a real person's surname, or a real first name,
that fits what the session does best: through the person's fame, craft or the
name's meaning. Examples: tokens and auth, `Mr. Locke`; a data engine,
`Mr. Diesel`; docs, `Mr. Webster`; UI, `Mr. Monet`; migration, `Mr. Moses`;
tests, `Mr. Holmes`. Pick a short, easy name. Give each session a different
one, and do not use "Mr. Wolf" (that is the user). Use the Mr. name when you
talk to the user (plan, reports, questions) and in briefs. Choose the names in
the plan (step 2), so the user can see and change them.

**`orch-researcher` brief** (Agent tool): the one question and why it matters;
where to look; the stopping point; the report size.

### 4. Read each report
A coder's report starts with
`STATUS: … | MR: … | BRANCH: … | WORKTREE: … | CHECK: … | WHY: …`.

- **standby:** the session is waiting for its task. Nothing to do.
- **succeeded:** note the MR URL, branch and worktree. Go on. If pieces are
  missing, ask the same session for exactly what is missing.
- **blocked / failed:** the question or reason is on line 2 of the report. Read
  it as the runtime file says. For `blocked`: decide it yourself if it is small
  and inside the approved plan, and send the session the decision; otherwise ask
  the user, then send the answer. For `failed`: send a corrected brief once; if
  it fails again, report to the user.

Never read whole transcripts. Do not accept the report as the final word:
step 6 is the gate.

**Batching.** One wake-up may carry notes from several coders. Handle ALL notes
of the wake-up in this one turn: read every report, and send every message,
start every review (step 5) and run every checker (step 6) in the same message
where they do not depend on each other. Never handle one MR per turn.

### 5. Review
When a coder session reports success, run the `architect-reviewer` agent
(a fresh reviewer on purpose, for independent eyes). With several MRs, start
one reviewer per MR, all in ONE message. Give it the coder's
worktree path, the branch and its base, and tell it to review with
`git diff origin/<base>...<branch>` and to end its report with the changed UI
files (or "none"). That list is how you learn that a UI review is needed. If it flags problems, send them to the same
coder session. At most 2 reviews, so at most 1 fix round for review findings;
then go on, and put any remaining findings in the report. A review fix means a
new push and a second wait for the checks: this cost is accepted.

**UI changes** also get the `ux-reviewer` agent (in Antigravity,
`Model: 'flash'`). This covers the MRs marked in the plan, and any MR whose
`architect-reviewer` lists UI files. Give it the same worktree path, branch and
base, and tell it:

- the changes are committed: find the changed files with
  `git diff --name-only origin/<base>...<branch>`;
- stop any server it started before it returns;
- list any files the dev server changed. Send that list to the coder to
  discard, so they are not committed.

For a marked MR, start it together with that MR's `architect-reviewer`; for any
other, as soon as that reviewer lists UI files. Only one `ux-reviewer`
runs at a time across MRs (they would share one browser and the app's ports):
if one is running, start the next when it returns. Send its Blockers to the
coder with the other findings. Run it again if it had a Blocker or the fix
touched UI files; the limit of 2 reviews applies to it too. An MR with a Blocker
still open is not ready. Its other findings that were not fixed go in the final
report. If it cannot run the app, report that the browser check was skipped, and
why.

### 6. Verify the MR yourself
For each MR, after the last push and the review, run the checker (for several
MRs, all checker calls in one message). It is read-only and it is your only way
to verify: do not rebuild its checks by hand with `gh` or `glab`.

```bash
node "${CLAUDE_SKILL_DIR}/scripts/check.js" <mr-url> --wait
```

Use Bash `timeout` 600000. (`<number> -R <repo>` also works.) `${CLAUDE_SKILL_DIR}` is the folder that holds this
`SKILL.md`; the shell runs inside the repo, so do not use a bare relative path.
If it fails with `Cannot find module '/scripts/check.js'`, the variable was
empty: use the "Base directory for this skill" path instead. It picks the GitHub
or GitLab checker from the URL, prints one JSON report, and its exit code is the
verdict. The forge file says what it checks.

| Exit | Verdict | What you do |
| --- | --- | --- |
| 0 | `PASS` | The MR is verified. |
| 1 | `FAIL` | Send the same coder session the report's `reasons`, `unresolved_notes` (discussion ID, file, line, text) and `failed_jobs` (URLs). End your turn; when it finishes, run the checker again. |
| 2 | `PENDING` | The checks are not final. Run it again (it waits up to 9 minutes in one call). Still `PENDING` after two such runs: report it to the user. |
| 3 | `NEEDS_HUMAN` | A policy or state a coder should not fix (see `needs_human`). Report it; do not loop the coder on it. |
| 4 | `ERROR` | The checker could not read the MR. Report the error. |

Checker fixes have their own limit, separate from the review: stop after 2 fix
rounds and tell the user what is still wrong.

### 7. Report, close, hand back
Prepare the final report in plain words: per MR (by its Mr. name), the link,
check state, and what you verified (no failed jobs, no open notes, no
conflicts, merge status). List manual jobs or approvals waiting, failures that
were allowed, and worker concerns. Account for every worker you started. Never
say an MR is ready if step 6 did not pass or a UX Blocker is open.

Then decide: **does this final message ask the user anything?** A question, a
decision to make, or a request for the user to answer before you can go on all
count.

- **Yes: do NOT close anything.** Say the coder sessions stay open and link
  them. You may need them for the answer. When the user answers and you finish,
  come back to this step.
- **No: you are done, so ALWAYS close.** Closing may delete a session's
  worktree, so first check each coder's last report: if it says commits are
  unpushed or changes uncommitted, the work is not done. Ask that coder to push
  it, and wait. Then close every coder session you started, all in one message,
  BEFORE you write the final message. If a call is refused or errors, retry it
  once, then stop and tell the user which session is still open and why. Never
  loop. Then write the final message with the report and one line: which
  sessions are closed.

Researcher subagents and the reviewer need no closing.
