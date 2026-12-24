# Forge: GitLab

Read this when `origin` is a GitLab host. "MR" is a merge request.

## Tickets: Jira

Get the ticket key from the user when there is one. Put it in the branch name,
the session name and the brief. `create-mr` may create a Jira ticket and move it
to In Progress / Code Review: say so in the plan, under side effects.

## What the checker verifies

The MR's own pipeline (for the latest commit, finished, `success` or `manual`;
jobs "allowed to fail" are ignored), unresolved review threads, merge conflicts,
and GitLab's merge status (`mergeable`). A `NEEDS_HUMAN` example:
`security_policy_violations`.

## Coder: open the MR

Invoke the `create-mr` skill, with these changes: target the brief's base branch
(`--target-branch`), and SKIP its step 12 (monitoring), because you do the wait
in the "Check the MR" step. If its build check fails, fix it and retry.

## Coder: fix a FAIL

- **Failed job:** read its log with `glab ci trace <job-id> -R <group/project>`
  and fix the root cause.
- **Unresolved note:** fix it in code and reply on its own thread with
  `glab mr note create --reply <discussion_id> -m "<reply>"`.

Do not use `glab ci status` to check the pipeline: it can show a different
pipeline than the MR's own.
