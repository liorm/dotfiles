---
name: mr-watch
description: Watch a GitLab MR to the end with one predictable script: pipeline, unresolved review threads (CodeRabbit and people), conflicts, merge status, and merge it when green. Use when asked to monitor, babysit, watch or "get merged" an MR, after pushing to an MR, or when auto-merge was set. Never write an ad-hoc `until glab ...` loop instead.
allowed-tools:
  - "Bash(node *scripts/mr-watch.js*)"
---

# MR watch

One script decides the MR's state. Do not write your own polling loop: ad-hoc
loops miss states (an MR that is already mergeable, auto-merge turned off by a
push, new review threads) and spin forever.

```bash
node "${CLAUDE_SKILL_DIR}/scripts/mr-watch.js" <mr-url> [--merge] [--timeout SECONDS]
```

- `${CLAUDE_SKILL_DIR}` is the folder that holds this `SKILL.md`. The shell runs
  inside the repo, so do not use a bare relative path. If it fails with
  `Cannot find module '/scripts/mr-watch.js'`, the variable was empty: use the
  "Base directory for this skill" path instead.
- `<iid> -R <group/project>` also works.
- `--merge`: merge it (`--remove-source-branch`) as soon as it is green. Pass it
  only when the user asked for the MR to be merged (or approved auto-merge).
- Default `--timeout` is 540 s (under the Bash limit), in the foreground. For a
  long pipeline, run it with `run_in_background: true` and `--timeout 3600`;
  you are notified when it exits. Never poll its output.
- The verdict rules are in `scripts/mr-check.js`, bundled next to it. This
  script adds the loop and the merge.

**Why `--merge` and not GitLab auto-merge:** any push to the MR turns
auto-merge off. Then the MR sits `mergeable` and nothing merges it.

## Act on the outcome

It prints one JSON report (`outcome`, `reasons`, `needs_human`,
`unresolved_notes`, `failed_jobs`, `pipeline`, `merge`). The exit code says
what to do:

| Exit | Outcome | Do |
| --- | --- | --- |
| 0 | `MERGED` | Done. Go on with what follows the merge (deploy, Jira). |
| 0 | `READY` | Green, not merged (no `--merge`). Tell the user, or merge if they asked. |
| 1 | `FIX` | Fix what `reasons` lists (below), push, run the script again. |
| 2 | `PENDING` | Still settling. Run it again. |
| 3 | `HUMAN` | Report `needs_human` to the user. Do not work around it. |
| 4 | error | Read stderr. Report it if it is not a typo in the arguments. |

### Fixing `FIX`

- **Failed jobs:** `glab ci trace <job-id> -R <repo>` for each `failed_jobs`
  URL. Fix the cause, run the project's checks locally, push.
- **Review threads:** for each `unresolved_notes` entry, read the full thread
  (`glab api projects/<repo>/merge_requests/<iid>/discussions`). Decide on the
  merits: fix it, or push back with a reason (a bot is often wrong). Then reply
  **on that thread** and resolve it:
  ```bash
  glab api -X POST "projects/<enc-repo>/merge_requests/<iid>/discussions/<id>/notes" -f body="..."
  glab api -X PUT  "projects/<enc-repo>/merge_requests/<iid>/discussions/<id>" -f resolved=true
  ```
  Say in the reply what changed and in which commit, or why nothing did.
- **Conflicts / rebase:** rebase on the target branch, run the checks, push.

A push starts a new pipeline, and the bot may review again. Always run the
script again after a push. The run is over only at `MERGED`, `READY` or `HUMAN`.

## Rules

- Never trigger manual jobs, never force-push a shared branch, never merge
  without `--merge` having been asked for.
- Never put AI attribution in replies.
