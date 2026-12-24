# Forge: GitHub

Read this when `origin` is a GitHub host. "MR" in the skill and in `coder.md`
means the pull request (PR). The `MR:` field of the status line holds its URL.

## Tickets: GitHub issues

Use the issue the user gave. Read it with `gh issue view <n>` and put its facts
in the brief, and its number in the branch and session name. With no issue, go
on without one. Never create an issue unless the user asks. The plan's side
effects are: commit, push the branch, open the PR.

## What the checker verifies

Every check on the latest commit, required or not, unresolved review threads,
merge conflicts, review decision and GitHub's merge status. A GitHub Actions job
with `continue-on-error` may fail: it is named in `info`. A job waiting for a
manual approval does not block either, and the jobs after it have not run: it is
named in `info` too. A PR with no checks passes with a note. A `NEEDS_HUMAN`
example: a missing approval.

## Coder: open the PR

Invoke the `create-pr` skill, with these changes: use the brief's base branch
(`gh pr create --base`), and SKIP its step 7 (waiting for checks), because you
do the wait in the "Check the MR" step. If the brief has an issue number, add
`Closes #<n>` to the description (`Refs #<n>` if this PR does not finish it).

A `PASS` counts only if the report's `mr.sha` equals `git rev-parse HEAD`:
GitHub can show the old commit for a moment after a push.

## Coder: fix a FAIL

- **Failed check:** for an Actions job, read its log with
  `gh run view --job <job-id> --log-failed -R <owner/repo>` (the job id ends the
  job's URL). If the URL ends at a run, with no job, use
  `gh run view <run-id> --log-failed`. For another app's check, open the URL in
  `failed_jobs`. Fix the root cause.
  - A failure that looks flaky: rerun it once with `gh run rerun --job <job-id>`.
  - A failure your change cannot cause or fix (broken base branch, outside
    service): end with `blocked`, name the check and say it needs a person.
  - Never add `continue-on-error`, skip a job or weaken a test to get a pass.
- **Unresolved note:** fix it in code and reply on its own thread. The
  `discussion_id` is the thread's id:

  ```bash
  gh api graphql -f query='mutation($t:ID!,$b:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$t,body:$b}){comment{url}}}' -f t=<discussion_id> -f b="<reply>"
  ```

  Resolve it only when the point is truly addressed:

  ```bash
  gh api graphql -f query='mutation($t:ID!){resolveReviewThread(input:{threadId:$t}){thread{isResolved}}}' -f t=<discussion_id>
  ```

  If you disagree with the reviewer, reply with the reason, leave the thread
  open and end with `blocked`.
- **Conflicts or a branch behind:** `git fetch`, then merge `origin/<base>` into
  your branch. Do not rebase: you never force-push.
