---
name: review-forge-analyzers
description: How to read and modify review-forge analyzers (instructions, template, tools) through the Fireforge MCP, and how to add that MCP if it is missing. Use when the user wants to change, tune, preview or dry-run a review-forge analyzer or agent, or write a tool for one.
---

# Modifying review-forge analyzers with the Fireforge MCP

An analyzer reads a whole changeset (GitLab MRs plus Jira tickets) and writes review artifacts. It has three editable parts:

- **Instructions**: plain text that says what to look for.
- **Template**: `{schema, view, example}`. It says what one artifact holds and how it is drawn.
- **Tools**: small `.mts` scripts the analyzer's agent runs in its sandbox.

All edits go to a **draft**. A person promotes the draft in the review-forge workbench. You cannot promote it, so never say you did.

## Step 0: check the MCP is there

You need the tools `mcp__fireforge__list_apps`, `search_operations`, `get_operation` and `call_operation`. If they are not loaded, use ToolSearch (`select:mcp__fireforge__call_operation,...`) first.

Run `list_apps`. You should see `review-forge`.

If the Fireforge MCP is missing:

1. Check the list: `claude mcp list`. Look for a `fireforge` line.
2. Add it for all projects (this is how it is set up on Lior's machine):

```bash
claude mcp add --transport http --scope user fireforge https://app-fireforge-integration-hub.fireforge-dev.fireblocks.private/mcp
```

3. The address is on the private network, so you must be on the Fireblocks VPN or network.
4. Restart the session, or run `/mcp`. If the server shows "Needs authentication", sign in from the `/mcp` panel (your own account; what you may call is what your account may use in the Fireforge Dashboard).
5. Run `list_apps` again. If `review-forge` is not listed, your account has no access to it. Ask the review-forge owners. Do not try to work around it.

If the MCP answers 403 "This agent may not call this route": the deployed review-forge is older than MR !50 (user mode for the Hub). Call from a newer deploy, or ask the review-forge team.

## Step 1: read the official guide first

Before you read or edit any analyzer, call:

```
call_operation ref=review-forge.getAnalyzerAuthoringSkill
```

It is a read-only GET and returns the current authoring guide as markdown. It is the source of truth for the template format, the component list, the binding rules and the tool rules. It changes when the app changes, so read it every time. Do not rely on the summary below for details.

The output is big. If the tool saves it to a file, read the file.

## Step 2: operations

All are called as `review-forge.<operationId>`. Args are `{path?, query?, body?}`.

| Operation | Does | Writes? |
|---|---|---|
| `listAnalyzers` | Analyzers you can see, with `id`, `canEdit`, `hasDraft` | no |
| `getAnalyzerConfig` | Draft (or live) instructions, template, formats, tool summary, `revision` | no |
| `updateAnalyzerConfig` | Replace instructions, template, or both in the draft | **yes** |
| `previewAnalyzerTemplate` | Check a template and get its rendered `layout`. Saves nothing | no |
| `getAnalyzerToolFiles` | Tools with their content (`name` reads one) | no |
| `uploadAnalyzerTools` | Add or replace tools: `{files:[{name,content}]}` | **yes** |
| `removeAnalyzerTool` | Remove one tool (`query.name`) | **yes** |
| `listOpenChangesets` | Open changesets a dry-run can use | no |
| `queueDryRun` | Start a dry-run of the draft: `body.changesetId` | **yes** |
| `listDryRuns` | Recent dry-runs of this analyzer | no |
| `getDryRun` | One run: prompt, reply, per-artifact JSON `content` and `layout` | no |
| `getAnalyzerAuthoringSkill` | The guide (Step 1) | no |

Agent-only (you cannot use them as a person): `getAnalyzerTools`, `reportAnalysisArtifact`. `askStream` is the workbench chat, not for editing.

Rules for the arguments:

- As a signed-in person you **must** pass `query.analyzerId` (an id from `listAnalyzers`, one with `canEdit: true`) on every operation about one analyzer.
- Run `get_operation` on an operation before the first call to see its exact schema.
- The MCP marks every POST and DELETE as "mutating", even `previewAnalyzerTemplate`, which saves nothing.

## Step 3: the flow

1. **Pick the analyzer.** `listAnalyzers`. If more than one fits, ask the user which one.
2. **Read it.** `getAnalyzerConfig` (note the `revision`), and `getAnalyzerToolFiles` if it has tools. Read the latest dry-run with `listDryRuns` then `getDryRun` to see how it behaves today. Real output shows problems that the config alone does not.
3. **Decide the change** and tell the user in a few lines before any write. Ask for a go-ahead: writes change the user's draft.
4. **Template change:** call `previewAnalyzerTemplate` first.
   - Send every part that changes together (`schema`, `view`, `example`). What you omit is taken from the draft.
   - Valid result: `ok: true` and `layout.root`. Invalid: `issues` and no layout.
   - `hidden: true` in the layout means "not shown yet". Use `body.ui`, for example `{"tab": "findings"}`, to render another tab.
   - Test the empty case too (an `example` with empty lists).
   - The preview returns a tree, not pixels. It shows the example data, not a real run.
5. **Save.** `updateAnalyzerConfig`. It is all or nothing: an invalid template saves nothing. Instructions are capped at 100,000 characters.
   - The guide says to send the `revision` you read as `If-Match`, and a 409 means the draft changed (read again and redo). The MCP's `call_operation` schema has no header argument. Verified: a write without `If-Match` is accepted (the Intent analyzer was saved this way, on a analyzer with no draft yet). It returns `{ok, revision}`. If you get a 409, read the config again and redo the change.
   - Send the complete `template` (`schema`, `view`, `example`) in one save. You cannot send a part of a template that does not yet exist as a draft: `previewAnalyzerTemplate` also takes omitted parts from the draft, or from the live version if there is no draft.
6. **Tools** (`uploadAnalyzerTools`): see the rules below. The whole set is checked and nothing is saved if a file is refused. Errors come back per file with line and column.
7. **Dry-run.** `listOpenChangesets`, then `queueDryRun`. Since NFR-4334 it starts at once (answer `status: "started"`) on the FireGenie service credential, in a sandbox of its own, and takes a few minutes. `listDryRuns` and `getDryRun` collect it when it is done, so check back with them every minute or two (not a tight loop; stop after about 15 minutes). A dry-run queued before that deploy stays `queued` until the person opens the workbench: queue a new one instead. Analyzer prompts carry each MR's title and description (also since NFR-4334); `getDryRun`'s `prompt` shows them.
8. **Check the result:** the prompt, the data, and what the view draws. Failed runs show their reply.
9. **Report.** Say what you changed, and say that the draft is not live until the user promotes it. A normal run uses only promoted config and tools. A dry-run uses the draft.

## Template cheat sheet (details are in the guide)

- `schema`: JSON Schema 2020-12 for ONE artifact. Root is `type: object`. Only local `$ref`.
- The `description` of each schema field is the only instruction the analyzer sees about the template. Write it carefully.
- `view`: `{root, elements, state?}`. `state` may hold only `ui`. Views read data with `$state`, `$template`, `$cond`, `repeat`, `visible`. A view writes only under `/ui`.
- `example` must pass `schema`. Keep it valid whenever you change `schema`.
- Code evidence: use `{"$ref": "#/$defs/hunkRef"}` (ids like `H12`). Do not define `hunkRef`. Never ask the analyzer to quote code. Make hunk fields optional.
- Anything under `/ui/persist/<name>` is kept per person (ticks, marks).
- Use `"x-uniqueBy": "<field>"` on lists that a view keys marks by.

## Tool cheat sheet (details are in the guide)

- Use a tool only for deterministic extraction (exports, routes, callers, schema diffs, counts). Judgement stays in the instructions.
- One self-contained `.mts` file. Name matches `^[a-z0-9][a-z0-9-]*\.mts$`. At most 256 KB per file, 2 MB in total, 50 files.
- Imports: only `node:*`, `web-tree-sitter`, `tree-sitter-wasms`. No bare `fs`, no `node:vm`, no relative imports, no `@ts-ignore`, no enums or namespaces.
- It prints JSON on stdout and nothing else. Exit 0 on success, 2 for usage errors, 1 for failures. Diagnostics go to stderr.
- It runs as `node --import /opt/review-forge/tools/<analyzerId>/runtime.mjs /opt/review-forge/tools/<analyzerId>/<name>.mts <args>`.
- `globalThis.reviewForge` has `workspaceDir`, `runId`, `dryRun` and more.
- **A tool the instructions do not mention is never run.** In the instructions, name each tool, say what it prints, when to run it, how to use the output, and tell the agent to read the code if the tool exits non-zero.
- Do not assume the sandbox has a git checkout. A run once failed on `git merge-base` because `/workspace` was not a git repo. Make tools handle that, or accept file content as input.

## Things to avoid

- Never claim to have promoted, published or gone live. Only the person can do that.
- Do not call a write operation without telling the user what it changes and getting a go-ahead.
- Do not edit the app's code to change an analyzer. Analyzers live in the draft, not in the repo.
- Do not poll a dry-run in a tight loop: check every minute or two, at most about 15 minutes.
- If a call is refused (401, 403, 503), report it. Do not look for a way around the guard.
