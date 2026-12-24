# Runtime: Claude desktop sessions (`start_session`)

The session tools may be deferred. If so, load them first:
`ToolSearch` with `select:mcp__ccd_session__start_session,SendMessage,mcp__ccd_session_mgmt__list_sessions,mcp__ccd_session_mgmt__get_session,mcp__ccd_session_mgmt__list_events,mcp__ccd_session_mgmt__archive_session`.
If a tool is missing, or `start_session` is refused, stop and tell the user. Do
not fall back to subagents for coding.

| Skill says | Here |
| --- | --- |
| Start a coder session | `start_session` |
| Send to the coder | `SendMessage` |
| Read its report | `list_events` |
| Close it | `archive_session` |

## Start ALL coder sessions at the start

The app usually refuses `start_session` in a turn that a wake-up or a note
started, and it reliably works only in a turn that the user's own message
started. So you cannot start a session later, for example when a stacked MR is
its turn. A session that has no task yet waits in standby. In the plan, say which
MRs start now and which wait in standby (all sessions still start at once).

The plan's approval message is that turn. So start every session this plan needs
in ONE message, one `start_session` call per MR, before you end the turn. This
includes sessions whose MR cannot start yet (it stacks on another MR's branch,
or it must wait for a decision).

- An MR that can start now gets its real brief.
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

## Parameters of each call

- `initiation`: `user_asked`; `context`: `fresh`; `wake_when_done`: `true`
- `model`: `claude-sonnet-5-6`; `effort`: `medium`
- `use_worktree`: `true`; `branch_name`: a short slug (put the ticket key in it);
  `source_branch`: the base branch, only if it is not the repo's default. A
  stacked MR's base branch does not exist yet: leave `source_branch` out. The
  coder moves to the right base when its real brief arrives.
- `title` and `name`: the session's **Mr. name**. `title` is
  `Mr. <Name> · <ticket key> <few words>`; `name` is the same in `[a-z0-9-]`,
  for example `mr-locke`.
- `background`: the goal and how this MR fits (at least 80 characters)
- `prompt`: the start line and the brief (see the skill, step 3)

The app adds a prefix and suffix to the branch name; the real name comes from
the coder's report. If this session is not inside the repo, the user must have
named the repo path: pass it as `cwd`.

Write down each session's `local_…` id from the results, next to its Mr. name.
After a context compaction, recover them with `list_sessions`
`{"linked": true}`. Say in one line which sessions started (and which wait in
standby), only after the results say so.

## Reports and wake-ups

When a coder finishes a turn you get a note with the first 400 characters of its
report. For `blocked` or `failed`, read the rest with `list_events` for that
session with `limit` 6. Tested: the last 2 or 3 events are `[result]` markers,
so `limit` 1 and 3 return no report; `limit` 6 returned the whole final report
(about 300 words). If `limit` 6 still shows no `[assistant]` report, ask the
session with `SendMessage` for a 5-line summary instead.

The app wakes you only when none of your sessions is still working, and one
wake-up may carry notes from several coders. When a coder session finishes while
others still run, you are not woken until they stop; that is expected.

## Stall risk

A coder session starts with this session's permissions. If it hits a prompt
nobody answers (`git push`, `gh` or `glab`, the checker), it waits and no
wake-up comes. Tell the user once, in the plan: if a session looks stuck, open
it and answer its prompt, or allow those commands in settings. Be honest that no
check for this exists yet. More parallel sessions mean more chances for it.

## Closing

`archive_session` for every coder session you started, all in one message. Put
each session's `local_…` id in `session_id` and a short `reason`. Archiving
deletes the session's worktree.
