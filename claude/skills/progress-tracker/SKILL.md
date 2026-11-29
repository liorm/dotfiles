---
name: progress-tracker
description: Track a multi-repo, multi-ticket, multi-stage task in a live Artifact table (changes, MRs, stage per MR). Only when the user explicitly calls /progress-tracker.
disable-model-invocation: true
argument-hint: "[task name or artifact URL]"
---

# Progress tracker

Keep one Artifact page up to date for the whole task, so the user can glance at it and see where everything stands. The page is a table: one row per MR, grouped by ticket, with one cell per stage.

Do not redesign the page. Use `template.html` (next to this file) and only change its `DATA` block, plus the `<title>` tag and the watermark tag at the top.

## 0. Find the existing tracker first

One task has exactly one tracker artifact for its whole life. Every call of this skill starts by looking for it. Create a new artifact only in section 3, and only when this lookup finds nothing and the user confirms it is a new task.

There is no separate registry. The Artifact tool is the source of truth. Every tracker is an artifact titled `<Task name> Progress` that carries a **watermark**: the tag `<meta name="progress-tracker" content="<task key>">` at the top of the page. You find the tracker by listing the user's artifacts and checking the watermark.

**Task key rule (the one definition, used everywhere):** the parent ticket or epic id if there is one, otherwise the full task name. Lowercase it and turn every run of characters that are not letters or digits into one hyphen, with no hyphen at the start or end. Examples: `TI-14` becomes `ti-14`, `Nitro core secrets` becomes `nitro-core-secrets`.

Look in this order and stop at the first hit:
1. **The argument.** An artifact URL is the candidate tracker. Read it and look for the watermark tag `<meta name="progress-tracker" content="...">` in the page. If there is none, it is not a tracker: tell the user and ask. Never publish to it. Anything else in the argument is the task key or task name to look for.
2. **This conversation.** If a tracker was already created, read or published here (also before a context summary), use that URL, but only when its watermark key matches the key you are looking for, or when no key was given and none can be worked out. If the key differs (a different task), go on to step 3.
3. **List and check the watermark.**
   - Work out the task key you are looking for, using the task key rule above: from the argument, else from the parent ticket or epic id in this conversation or in the git branch name. If you cannot work out a key, skip matching and go to the question below.
   - List the user's artifacts (`action: "list"`, `scope: "mine"`, `limit: 200`). Keep titles ending in " Progress", sorted by last update with the newest first, and look at the 10 newest at most.
   - Read them one at a time, newest first, and look for the watermark tag. An artifact without it is not a tracker: ignore it. If a read fails, skip that artifact. Stop reading at the first tracker whose key matches.
   - **A tracker with a matching task key:** use it.
   - **No match, but other trackers exist, or no key could be worked out:** ask the user to pick one from a short list (title, task key, last update), with "New tracker" as an option. Say that you only looked at the 10 newest " Progress" artifacts, and that they can paste the tracker's link instead. Do not guess, even when only one tracker exists.
4. **No tracker found** (nothing listed, none with a watermark, or the user may have renamed the artifact so the title filter missed it). Tell the user, say you looked at the 10 newest " Progress" artifacts, and ask for the tracker's link or a yes to create a new one. Continue to section 1 as a new tracker only after they say so.

Say in one line which tracker you are using (title and link).

When a tracker is found:
- Read it with the Artifact tool (`action: "read"`), unless a read above already gave you the page: reuse that read. A read is required before a publish in a new conversation. The result names the saved file that holds the page. Use that file as the working file.
- The live `DATA` is the starting point. Update it to match what is true now. Do not rebuild it from the template and do not change stages or rows the user did not ask about. The review gate cells and `checked` are always yours to update.
- **Old trackers:** if the live page does not end its stages with `Ready for review`, or its script has no `checked` support, it was made from an older template. Upgrade it: take the current `template.html`, carry over the live `DATA`, add `Ready for review` as the last stage of the list and of every row (set each cell by running the gate check, `pending` if earlier stages are not done), keep the `<title>` and the watermark, publish with `url`, and tell the user.
- If the read fails (deleted, or no access), tell the user. Do not create a new artifact unless they say so.

## 1. Build the picture first

Collect, from the conversation, Jira (`acli`) and GitLab (`glab orbit`, `glab mr`):
- the **tickets** (or milestones, if there are no tickets)
- the **changes** that must be implemented, and which repo and MR each one goes in
- the **MRs** that exist (repo, number, link) and the ones that are planned but not created yet
- the **stages** for this task (see below)

If something is unknown, ask the user once. Do not invent MR numbers or links.

## 2. Choose the stages for this task

The stages are **not fixed**. Pick the ones that match the real work, and tell the user which you chose. The template starts with `Implement, Test, Verify, Ready for review` only as a default. Examples of changes you may make:
- add `Deploy to nonprod` or `Soak` for a rollout
- rename `Verify` to `Verify on rb env` when that is what it means
- add a stage that only some MRs need (mark it `skip` for the others)

Rules:
- Keep it to about 3 to 6 stages. More than that stops being glanceable.
- **The last stage is always `Ready for review`** (see "The review gate" below). Never drop it, rename it, skip it or move it. Other stages go before it.
- Every row's `stages` array must have the same length and order as the top-level `stages` list.
- **Never add a "Merged" stage.** The user merges MRs. Merge is shown only as the FYI column (`merged: true`) and never counts as progress.
- If the stages change during the task (the user asks, or the plan changes), update the list and every row, then say so.

State of a stage cell: `done`, `active`, `pending`, `blocked` or `skip` (the stage does not apply to this MR).
- A stage that failed is `blocked`, with the reason in `blockedReason`. Set it back to `active` when work restarts.
- An item is "Ready for review" when every stage that applies is `done`. That is the point where the user takes over (human review, merge).
- An item with no MR yet (`mr: null`) cannot have its last stage `done`. The page shows an error if it does.
- If some stages are done and none is active, the page shows "Waiting at <stage>". Use `active` for the stage that is being worked on right now.
- The page checks the data and shows a "Data error" box when a row has the wrong number of stages, an unknown state, a skipped last stage, or a `done` last stage without an MR or without `checked`. Fix the data and publish again.

### The review gate (last stage)

The last stage means: this MR can go to a human reviewer now. It is `done` only when all three are true, **checked just now** and not remembered from earlier:
1. **The MR exists.** An item with no MR can never pass. The page shows an error if the last stage is `done` without an MR.
2. **The pipeline is green.** Look at the latest pipeline of the MR's current head commit. Every automatic job passed and none failed.
   - A pipeline in state `manual` (only manual jobs like `deploy-*` are left) with no failed job counts as green. Never start a manual job to make it green without asking the user.
   - A failed job that is allowed to fail ("passed with warnings") counts as green. Mention it in `checked`.
   - Still in progress (`created`, `pending`, `preparing`, `waiting_for_resource`, `running`), or no pipeline yet for the new head commit: not green yet.
   - `failed`, `canceled` or `skipped`: not green.
3. **Nothing is left unresolved.** No discussion thread is unresolved, and no comment that asks for a change or an answer is still open.
   - A resolvable thread must be resolved.
   - A plain comment that cannot be resolved counts as closed once it has been replied to or the user said to ignore it.
   - Ignore GitLab system notes only. A thread opened by a bot or scanner counts like any other thread.

**When to evaluate the gate:** only after every earlier stage is `done` or `skip`. Until then it stays `pending`. An item with no MR yet also keeps the gate `pending`: set `next` to `Create the MR`. After it has passed, a new push, comment or pipeline result can move it back at any time.

**Which state to set** (first match wins):
1. `blocked` when the pipeline failed, was canceled or skipped, or any thread or comment is open. This also applies while a pipeline is still running. Put every cause in `blockedReason`, separated by `;` (for example `Pipeline failed: job unit-tests; 3 unresolved threads`).
2. `active` when the only thing missing is the pipeline (in progress, or not started yet for the head commit). Say so in `next`.
3. `active` when it cannot be verified (see "Read GitLab" below). Never `done`.
4. `done` when all three are true.

Rules:
- **Re-check on every update.** Each time you update the tracker, and before you tell the user an MR is ready, run the check again for every MR whose gate is `done`, `active` or `blocked`, so a blocked gate can clear. The one exception is an MR with `merged: true`: do not re-check it. Set its gate to `done` with `checked: "Merged, gate not re-checked, <date>"` and leave it.
- **Show the evidence.** Set `checked` to what you saw and when, for example `Pipeline green (manual jobs not run), 0 unresolved threads, 2026-11-22 10:40`. Update it on every check, also when the gate fails or cannot be verified. The page shows an error if the last stage is `done` without `checked`.
- **Keep the text current.** The page shows `blockedReason` and `next` whenever they are set. When a gate moves away from `blocked`, clear `blockedReason`. Whenever the state changes, update `next`. Never leave text from an earlier state.
- **Read GitLab with `glab orbit`** (for example `glab orbit context mr:<iid>`, and `glab ci trace` for failures), as the user's own rules say. If the output does not show thread status or pipeline jobs, do not fall back to other reading commands and never assume it is green. Set the gate to `active`, set `checked` to `Unverified: <what is missing>, <time>`, and ask the user.
- **Do not game the gate.** Do not resolve a thread to make the gate pass, and do not re-run a pipeline or job (also to check for a flaky failure) without asking the user first. Fix the cause or reply. Resolve a thread only if the user told you to.

## 3. Create the page (only when section 0 found no tracker)

1. Copy `template.html` to the scratchpad directory as a working file, for example `progress-<task-name>.html`.
2. Replace the whole `const DATA = {...};` block with the real data. Set `sample: false` (or remove it). Set `title` to the task name (2 to 4 words) and `updated` to the current date and time. None of the sample content may remain.
3. Set the `<title>` tag at the top to `<task name> Progress`, and set the watermark tag `<meta name="progress-tracker" content="...">` to the **task key**, made with the task key rule in section 0. Never change the `<title>` tag or the task key on a later update, and never remove the watermark: it is how the next call finds this tracker.
4. Publish it with the Artifact tool: `icon: "chart"`, and a one-sentence `description`. No extra capabilities are needed.
5. Give the user the link. Remind them the artifact is private until they share it.

## 4. Keep it current

Update the page whenever something changes, before you report to the user:
- an MR is created or pushed (add its repo, number and link)
- an MR gets a new commit, a new comment or thread, or a pipeline result (run the review gate again)
- a stage starts, finishes, fails or is blocked (set the cell, and `next` or `blockedReason`; a failure is `blocked`)
- a change is finished (`done: true`)
- an MR is merged (`merged: true`, only after you saw it or the user told you)
- new changes, MRs or tickets appear

To update: edit the `DATA` block of the working file, set `updated`, and publish with the tracker's `url` and the same file path. Once a tracker exists, every publish passes `url`. A publish without `url` creates a second artifact, so never do it.

If the working file is gone (new conversation, cleaned scratchpad), repeat section 0: find the tracker, read it, use the file the read names, edit its `DATA` block, and publish with `url`.

If a publish is refused because the live page is newer (it was changed in another conversation), the refusal returns the live version (read it again if it does not). Re-apply your `DATA` changes to that live version and publish again with `url`. Never retry without `url`.

Never publish secrets, tokens or private key material in the data. Keep text short.

## DATA reference

```js
const DATA = {
  title: "Task name",
  sample: false,                       // true shows a "Sample data" banner
  updated: "2026-11-17 10:40",
  stages: ["Implement", "Test", "Verify", "Ready for review"],   // adapt to the task; the last one stays
  tickets: [
    {
      id: "TI-81", url: "https://fireblocks.atlassian.net/browse/TI-81",
      title: "M1 · Short ticket title",
      dependsOn: "Needs TI-80 merged first",            // "" when none
      rows: [
        {
          mr: { repo: "core", num: 10153, url: "https://gitlab.com/..." },   // null = no MR yet
          title: "What this MR does",
          changes: [{ t: "One change in this MR", done: true }],
          stages: ["done", "done", "active", "pending"],  // same length as top-level stages
          merged: false,               // FYI only, set when the user merged it
          next: "Next concrete action",          // optional; shown under the MR, and in "Needs attention" for active items
          blockedReason: "",           // optional; shown under the MR, and in "Needs attention" for blocked items
          checked: "Pipeline green, 0 unresolved threads, 2026-11-22 10:40"   // optional; evidence from the review gate check
        }
      ]
    }
  ]
};
```

Without Jira tickets, use one group per milestone or theme: `id` is a short label (for example `M1`), `url` can be `"#"`.

## What the page shows

- **Work items:** counts of ready for review, in progress, blocked and not started items (an item is an MR, or a planned change with no MR yet), plus an FYI line with the merged count.
- **Needs attention:** blocked items with the reason, and active items with their next step.
- **Table:** MR, its changes (tick when done), one cell per stage, a status pill, and the "Merge (FYI)" column.

Never add an overall percentage or progress bar.
