---
name: create-mr
description: Create a GitLab merge request for the current branch using the glab CLI. Use whenever the user asks to create/open/submit an MR or merge request, or when work on a branch is finished and ready to be merged.
---

Create a merge request for the current branch using the GitLab CLI (`glab`).

If the arguments name a target branch (e.g. for stacked MRs), it is the base branch everywhere below: compare commits against it in step 7, pass `--target-branch <target>` in step 10, and rebase onto it in the Mergeability Loop. Otherwise the base is the repository's default branch.

## Steps

1. Run `glab mr --help` and `glab mr create --help` to confirm available flags/syntax on this `glab` version.
2. **Ensure build is passing**: Run the project's build command (e.g. `yarn build` or `npm run build`). **If it fails, stop** — do not proceed or try to fix.
3. **Ensure lint is fixed**: Run the project's lint command (e.g. `yarn lint` or `yarn lint:fix`). If there are errors, fix them (use the fix variant if available, e.g. `yarn lint:fix`) and re-run until it passes.
4. **Ensure code is properly formatted**: Run the project's format command (e.g. `yarn format` or `yarn format:check` then fix, or `prettier --write`). Fix any formatting issues and re-run until the format check passes.
5. Check the current git status and branch to understand what changes will be included.
6. Check if the current branch tracks a remote branch and push if needed (`git push -u origin <branch>`).
7. Analyze all commits that will be included in the MR (from when the branch diverged from the base branch).
8. **Ensure a Jira ticket exists** — extract the ticket number from the branch name if present (e.g., `XXX-123` from branch names like `fix/XXX-123-description` or `feature/XXX-123-feature-name`). Tickets USUALLY start with `NFR-`.
   - If no ticket is found in the branch name, do **not** fall back to a placeholder like `NFR-000` — it is not a valid ticket. Determine the parent epic from the work's actual domain:
     - Any Remoteblocks work uses `NFR-1861` (`RB Env Management`). This takes precedence even when the service consumes FireService.
     - Work that changes FireService/framework itself uses `NFR-1800` (`NJ - FireService Phase 1`). Do not select it merely because an application is built with FireService.
     - For other domains, inspect the parents of recent related Jira-backed commits with `acli jira workitem view`. If there is no clear precedent and the parent cannot be guessed, use the `NFR-19` epic. Do not ask the user.
   - Create the ticket through the `create-jira` workflow: use `acli`, a validated ADF description file, the resolved parent at creation time, and assignment to `lmualem@fireblocks.com`.
   - Use the newly created ticket key (e.g. `NFR-1801`) as the ticket number for the MR title/description going forward.
   - After resolving the ticket key—whether extracted from the branch name or newly created—use `acli` to transition the Jira ticket to **In Progress** before continuing.
9. Create an MR summary based on all the commits.
10. Use `glab mr create --remove-source-branch` with `--title` and `--description` flags (refer to the help output from step 1 for exact flags and syntax).
11. After the MR is successfully created, use `acli` to transition the Jira ticket from **In Progress** to **Code Review**, if that transition is available. If it is unavailable, report that briefly and continue; do not treat it as an MR creation failure.
12. **Make the MR mergeable.** If this MR is part of an active feature/fix implementation you're driving (i.e. you're still working the task, not just firing off the MR ad hoc), the job is **not done** when the MR is created. It is done only when the checker script (`mr-check.js`) returns PASS, which means GitLab itself says the MR is mergeable. Skip this step only if the user explicitly asked to just create the MR without waiting around.
    Follow the loop in [Mergeability Loop](#mergeability-loop) below. Do not stop at "pipeline is green" — green is necessary, not sufficient.

## Mergeability Loop

**Source of truth: the checker script.** Do not judge the MR by eye, by `glab ci status`, or from memory of an earlier check. The script is bundled with this skill (`scripts/mr-check.js`, next to this file), is read-only, and its **exit code is the verdict**:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/mr-check.js" <mr-url> --wait
```

- `${CLAUDE_SKILL_DIR}` is the folder that holds this `SKILL.md`, so the path works wherever the skill is installed. Do not hardcode `~/.claude/...`, and do not use a bare relative path: the shell runs inside the project repo, not the skill folder. If the command fails with `Cannot find module '/scripts/mr-check.js'`, the variable was empty: use the "Base directory for this skill" path shown when this skill was loaded instead.
- Use the MR URL printed by `glab mr create`. (`<iid> -R <group/project>` also works.)
- Run it in **one foreground Bash call with `timeout` 600000**. `--wait` waits up to 9 minutes for the MR's own pipeline to finish for the **latest** commit, then prints one JSON report.
- Never write your own wait loop, never use `glab ci status` (it can show a different pipeline than the MR's own), and never use Monitor or background commands. Polling costs context on every turn.
- It checks: the MR's own head pipeline (for the latest commit, finished, `success` or `manual`; jobs "allowed to fail" are ignored), unresolved review threads, merge conflicts, and GitLab's `detailed_merge_status`.

| Exit | Verdict | What to do |
|---|---|---|
| `0` | PASS | The MR is mergeable. Go to [Finish](#finish). |
| `1` | FAIL | Fix everything in `reasons`, `unresolved_notes` and `failed_jobs` (see the table below). Re-run local build, lint, format and tests, commit, push, then run the script again. |
| `2` | PENDING | The pipeline or GitLab's merge status is not final. Run the **same command again**, up to 3 runs in all (about 27 minutes). After that, report as **stuck** with the last report. |
| `3` | NEEDS_HUMAN | A state you should not fix alone. Apply the table below only where a fix is listed; otherwise stop and quote `needs_human`. |
| `4` | ERROR | The MR could not be read. Fix the cause if it is local (wrong repo, no `glab` login); otherwise stop and report the error. |

Repeat until the exit code is `0`, or you reach one of the stop conditions in [Finish](#finish). **Every push starts a new pipeline and can create new blockers**, so always run the script again after a push, even if you think you fixed everything.

If `scripts/mr-check.js` is missing, fall back to `glab mr view <mr> -F json` and require `detailed_merge_status == "mergeable"`, and a finished pipeline whose `sha` matches the MR's `sha`. A `manual` pipeline with no failed jobs is fine. Never trigger manual jobs without asking the user.

### Blockers and how to clear them

The script's `reasons` / `needs_human` text maps to these actions:

| Script output / `detailed_merge_status` | Action |
|---|---|
| `pipeline failed: <jobs>` / `ci_must_pass` | `glab ci trace <job-id\|job-name> -R <group/project>`. Find the root cause and fix it in code, config or the lockfile. Push. See [Failing jobs](#failing-jobs). |
| `merge conflicts with the target branch` | Rebase onto the target branch (`git fetch origin && git rebase origin/<target>`), or merge it if the project prefers merge commits. Resolve conflicts carefully, keeping the intent of **both** sides. Re-run build, lint, format and tests locally. Push with `git push --force-with-lease` (never plain `--force`). |
| `branch needs a rebase` / `need_rebase` | `glab mr rebase`, or rebase locally as above. Then run the script again. |
| `unresolved review thread(s)` / `discussions_not_resolved` | For each entry in `unresolved_notes` (it has `discussion_id`, `file`, `line`, `excerpt`): change the code if the comment needs it, then reply **directly on that discussion** with `glab mr note create --reply <discussion-id> -m "<reply>"`. Never post a generic top-level comment as a substitute. Resolve the thread (`glab mr note resolve <discussion-id>`) only when the reviewer's point is truly addressed. |
| `MR is a draft` / `draft_status` | The MR is a draft. Mark it ready (`glab mr update --ready`) unless the user asked for a draft. |
| `not_approved`, `requested_changes` | You cannot approve your own MR. Address any requested changes. Then tell the user exactly who/what approval is missing (use `glab mr view` for approvers and CODEOWNERS), and suggest or add reviewers (`glab mr update --reviewer +<user>` — the `+` keeps existing reviewers; without it they are replaced). Report this as a **remaining human step**, not as success. |
| `jira_association_missing`, `title_regex`, `commits_status` | Fix the MR title/description or the commit messages (conventional title with the Jira key, step 8). Amend or `glab mr update --title`. |
| `external_status_checks`, `security_policy_violations`, `blocked_status`, `merge_request_blocked`, `locked_paths`, `locked_lfs_files` | Read the exact reason (`glab mr view`, the MR page, the failing check's details). Fix it if it is a code issue (e.g. a vulnerable dependency → upgrade it). If it needs a human (policy exception, unlock, blocking MR to merge first), stop and report precisely what is needed and from whom. |
| `MR state is merged/closed`, `pipeline is canceled/skipped`, or any other / unknown status | Read the report's `merge` and `pipeline` blocks and the GitLab UI text. Do not guess. Do not report success. A canceled pipeline you did not cancel: ask the user before retrying it. |

### Failing jobs

Be relentless about root causes. In order:

1. **Read the full trace**, not just the last lines. Find the first real error.
2. **Reproduce locally** when you can (same command as the job, same Node/tool version). Fix, then verify locally before pushing.
3. **Infrastructure or flaky failure** (runner died, network timeout, registry 5xx, `Job failed: system failure`): retry the job once (`glab ci retry <job-id>`). If it fails again the same way, treat it as a real failure and dig in. Do not retry more than twice, and never use retries to hide a failing test.
4. **Failure caused by something outside your change** (broken target branch, outdated base): rebase onto the latest target branch, and re-check. If the target branch itself is red, say so and name the failing job — do not "fix" unrelated code silently.
5. **Dependency, lockfile, cache or generated-file problems**: regenerate them properly (e.g. `yarn install` and commit the lockfile), do not hand-edit.
6. **Same failure after 3 different fix attempts**: stop, summarize what you tried and what you learned, and report to the user. Do not keep pushing random changes.

### Hard limits — "any means necessary" does not include these

The goal is a MR that is **really** safe to merge, not one that only looks green. Never:

- Delete, skip, `.only`, or weaken tests, lint rules, type checks or coverage thresholds to make a job pass.
- Mark jobs `allow_failure: true`, remove jobs from `.gitlab-ci.yml`, or add `[skip ci]` / `-o ci.skip` to dodge a check.
- Use `--no-verify`, or bypass hooks, branch protection, approval rules or CODEOWNERS.
- Change project or MR settings (approval rules, protected branches, "pipelines must succeed") to unblock yourself.
- Approve your own MR, or ask someone to rubber-stamp it.
- Trigger manual jobs (e.g. `deploy-*`) without asking the user.
- Use plain `git push --force`, or rewrite a branch that other people have pushed to.
- Merge the MR. Making it mergeable is the goal; merging is the user's call unless they asked for it.
- Declare success while the checker's verdict is anything other than PASS, or edit/bypass `mr-check.js` to get a PASS.

### Finish

Stop **only** when one of these is true, and say which:

- **Done**: the last run of `mr-check.js` exited `0` (PASS), run **after** your final push. Report the MR link and the final status.
- **Blocked on a human**: the only remaining blockers need a person (approval, policy exception, blocking MR, manual deploy). List each one: what it is, who can clear it, and what to do. Everything that was possible has already been done.
- **Stuck**: the same job failing 3 times for the same reason (see rule 6 under [Failing jobs](#failing-jobs)), or 3 PENDING runs in a row. Report what was tried and the last report.

Always give the user the script's verdict and the final `detailed_merge_status` value, not just "the pipeline is green".

## MR Description Format

**Title:** `fix(XXX-123): Description` or `feat(XXX-123): Description` (conventional commit, only `feat:` or `fix:`).

**Description body:**

## Overview
Short overview of the change performed.

## API changes
**Only add this section if PUBLIC apis were changed**
Show "diff" - previous API and new API usage and examples

## Summary
A visual that makes the change understandable at a glance. Pick the **smallest** view that makes the point, place it right next to the one-line text it supports, and include only the elements that answer "what changed and how does it fit together". Skip preambles; use the project's own terminology.

Choose the view by change type:
- **Pseudocode** — logic or algorithm changes
- **Call tree** — runtime flow
- **Component tree** — UI structure, including state and module boundaries
- **Shallow file tree** — refactors or changed file responsibilities
- **Mermaid diagram** (e.g. `sequenceDiagram`, `flowchart`) — interactions and data flow; GitLab renders it in a ```` ```mermaid ```` block
- **`diff` block** — the structure already exists and only the changes matter (component, file-layout, call-tree or control-flow diff)
- **Full code block** — most of it is new, or a copyable target shape is needed

Prefer a diagram (Mermaid or tree) over prose whenever more than one component is involved. Don't overwhelm the reader — trim anything that doesn't serve the point.

## Key Changes
- List of key changes (1-3 bullet points)
- Focus on the most important changes
- Be realistic about scope - avoid overstating incremental changes as major features
- When package versions change, include their difference in the analysis
- Any relevant context or breaking changes

Keep it simple. A title, an overview, a summary visual and a short list of KEY changes. Don't add anything else.

**NEVER** include "🤖 Generated with Claude Code", "Co-Authored-By: Claude" or similar AI attribution lines.
**NEVER** use the word "Comprehensive" — be realistic and to the point.
