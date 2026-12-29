---
name: create-mr-matan
description: "M.A.T.A.N the bot (Merciless Auditor of Truth And Nuance): run the deep review agents (failure paths, trust boundaries, comments, architecture) on the current branch, then create the MR with the create-mr skill."
disable-model-invocation: true
argument-hint: "[target-branch] [extra notes for the reviewers]"
allowed-tools: Agent, Skill, AskUserQuestion, Read, Bash(git fetch:*), Bash(git merge-base:*), Bash(git diff:*), Bash(git log:*), Bash(git rev-parse:*), Bash(git for-each-ref:*), Bash(git status:*), Bash(glab mr view:*)
---

**M.A.T.A.N the bot: Merciless Auditor of Truth And Nuance.** Deep review of the current branch, then the normal `create-mr` flow. This costs much more than `create-mr`: two reviewers run on Opus.

Shell variables do not survive between Bash calls: run each command, read its output, and use the literal values (SHAs, branch names) in later commands and briefs.

## 1. Find the target branch

First resolve the default branch: `git rev-parse --abbrev-ref origin/HEAD`, without the `origin/` prefix. If that fails, ask the user. Then use the first rule that gives an answer:
1. The first word of the arguments, if `git rev-parse --verify origin/<word>` succeeds.
2. The target of an open MR for this branch: `glab mr view -F json` → `target_branch`.
3. A parent branch of a stack: `git for-each-ref --format='%(refname:short)' --merged HEAD --no-merged origin/<default> refs/remotes/origin`, leaving out `origin/<current branch>`. If any are listed, take the closest one (fewest commits in `git log --oneline <it>..HEAD`) and confirm it with the user via `AskUserQuestion` (that branch, or the default branch).
4. The default branch.

## 2. Find what to review

- `git fetch origin <target>`, then `git merge-base origin/<target> HEAD` (BASE) and `git rev-parse HEAD` (HEAD_SHA).
- `git diff --name-only BASE...HEAD_SHA`. If it is empty, stop: there is nothing to review.
- The review covers commits only. If `git status` shows modified tracked files, list them in one line as "not reviewed", and go on.

## 3. Run the reviewers

In **one message**, launch in parallel:
- `failure-path-reviewer`, only if the changed files include shell or C/C++ (`.sh`, `.bash`, `.c`, `.cc`, `.cpp`, `.h`, `.hpp`, or a file with a shell shebang)
- `trust-boundary-reviewer`
- `comment-reviewer`
- `architect-reviewer`, unless it already passed in this session on the same HEAD_SHA

Brief each one with: the repo path, BASE, HEAD_SHA, the target branch, the changed file list, the extra notes from the arguments, and: "Review only `git diff BASE...HEAD_SHA`. If the working tree differs from HEAD_SHA, read files with `git show HEAD_SHA:<path>`." Do not add a checklist: each agent has its own.

Add to the `architect-reviewer` brief: "This is a branch review, not a session review: write n/a for the plan, report only, do not ask the user. Leave failure handling to failure-path-reviewer, security to trust-boundary-reviewer, and comment text to comment-reviewer."

## 4. Check the findings

Agent reports are claims, not facts. Before showing an item, read the cited code and confirm it holds. Drop the ones that do not, and say how many you dropped. Merge items that more than one agent reported.

Show them under the header **M.A.T.A.N the bot: Merciless Auditor of Truth And Nuance**, sorted into one list:
- **Blockers**: failure-path and trust-boundary blockers, and every comment-reviewer item (that reviewer treats comment problems as blockers).
- **Suggestions**: architect-reviewer issues, failure-path suggestions, trust-boundary questions.

Each item: file:line, one line on the problem, the scenario or repro, which agent found it.

## 5. Decide with the user

- No items left: go to step 6.
- Otherwise ask with `AskUserQuestion`: fix blockers, fix all, create the MR anyway, or stop.
  - **Stop** ends this skill. Do not create the MR.
  - **Create anyway**: go to step 6.
  - **Fix**: make the fixes, run the project's build, lint, format and tests, commit only the files you changed for the fixes (never `git commit -a` or `git add -A`), and re-run only the agents that had items, on the new HEAD. Then go back to step 4. After two fix rounds, ask the user before another.

Never fix without a yes.

## 6. Create the MR

Invoke the `create-mr` skill with the target branch as its argument when it is not the default branch. Do not copy the review findings into the MR description.

## Improving the reviewers

Each reviewer has an "Examples from past reviews" list in its agent file. When the user later shares human review comments that the reviewers missed, offer to add a one-line entry to the right agent.
