---
name: ui-review-playbook
description: Shared playbook for the ux-reviewer and ux-designer agents. How to look at a real UI in a headless browser (screenshots, keyboard check, mobile width), how to mock a design proposal on the real page, the UX logic checklist, and how to show screenshots to the user. Use when asked to see, screenshot, review or design a screen.
---

# UI Review Playbook

Used by the `ux-reviewer` and `ux-designer` agents. Never answer about a screen you have not looked at.

You cannot ask the user questions. Anything the user must do goes into your report.

Scratch files (screenshots, steps, mocks) go in a folder from `mktemp -d`, never in the project. Use test data only. Never type real credentials. If a screen needs a login you do not have, say so in the report. Do not read or print `.env` files. In reports, never quote query strings, URL fragments, tokens or log lines that may hold secrets.

## Browser: how to look at the UI

Use the first option that works.

1. **Playwright MCP tools** (`mcp__playwright__*`), if you have them. To apply a `mock.js` with them, use `browser_evaluate` and wrap the file contents in `() => { ... }`.
2. **The helper script.** It finds a Playwright that is already installed: first `PLAYWRIGHT_DIR`, then the project's own (run it from the project root), then the user-level install in `~/.claude/tools/playwright`, which every session and project of this user shares:
   `node ~/.claude/skills/ui-review-playbook/scripts/shoot.mjs --url <url> --out <scratch>/shots [--sizes 1440x900,375x812] [--steps <scratch>/steps.json] [--mock <scratch>/mock.js] [--tab 15]`
   It takes screenshots at wide and phone sizes, runs click/fill/press/hover steps, reports console errors and failed requests, and reports the focus order. Read its header for the steps format. A broken step or an HTTPS certificate error is reported; never bypass it.
3. **Nothing installed**: do **not** install packages or download a browser. Mark the browser check `not possible`, quote the script's exact error, and put its one-time setup commands in your report exactly as printed. They install Playwright and Chromium for the user only (in `~/.claude/tools/playwright`, not the system), so all future sessions benefit. Never run them yourself, never install anywhere else, and never use `npm i -g` or `sudo`. Mark your result `unverified (no browser)`. Continue with the static review only.

## Run the app

1. If `node_modules` is missing, do not install. Put the project's own install command in your report and treat the browser check as `not possible`.
2. Record `git status --porcelain` first.
3. Pick a free port: `node -e "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})"`. Start the dev server on it with the project's own port option, in the background, and record its PID: `nohup <start command> > <scratch>/dev.log 2>&1 & echo $!`. Prefer the framework binary (`./node_modules/.bin/<tool> dev --port <port>`) over `npm run dev`, which adds wrapper processes. Wait until it answers, for up to 60 seconds. If it does not, read the end of `<scratch>/dev.log`, mark the browser check `not possible` with that error, and still stop the PID (step 5). Never print `.env` files or secrets from the log.
4. Look at the screen: numbered screenshots (1, 2, 3...) of each step of the main task, at 1440x900 and 375x812. Check keyboard-only use (Tab, Enter, Escape), tooltips on disabled controls, and console errors.
5. When you finish, stop the dev server (not the preview server, see below) by PID, including its child processes: `kt() { for c in $(pgrep -P "$1"); do kt "$c"; done; kill "$1" 2>/dev/null; }; kt <PID>`. Never kill by port or by name. Then check with `curl` that the port no longer answers (retry for up to 10 seconds before you report a leftover server). Then compare `git status --porcelain` with the start. The dev server may touch files (for example `next dev` can add a block to `AGENTS.md`). Never revert anything yourself. Report each file it changed, so the user can decide.

## Design proposals: mock on the real page

To show a proposal without changing code, write a `mock.js` that rearranges the real page (move or hide nodes, change labels, add placeholder elements). It runs in the page, so it uses the real styles, data and components. Screenshot the current screen and the mock with the same sizes. For a screen that does not exist yet, write one standalone `mock.html` that links the project's real CSS or tokens.

## Logic checklist (check every item)

- **States**: every view has loading, empty, error and success states. No blank screen, no endless spinner.
- **Feedback**: every action shows pending, done and failed. The user always knows what happened.
- **Primary action**: one obvious primary action per screen. Secondary actions look secondary.
- **Destructive actions**: delete, revoke, approve and similar actions need confirmation or undo. The confirm text names the thing affected.
- **No dead ends**: every screen has a way forward and a way back. Error messages say how to fix the problem.
- **Wording**: labels use the user's words, not internal or API names. Button labels say what they do ("Save API Key", not "Submit").
- **Visual consistency**: the same thing looks and behaves the same on every screen the user sees.
- **Forms**: validation is inline, near the field, and keeps the user's input. Required vs optional is clear.
- **Data edge cases**: very long text, very large numbers, zero items, one item, thousands of items.

## Show the screenshots to the user

Do not only describe them.

- **On a laptop**: report the full absolute path of every screenshot, so the caller can show them.
- **In a sandbox** (the `/workspace` folder exists): copy the screenshots and an `index.html` that lists them (current vs proposed side by side) into `/workspace/preview/<topic>/`. Serve that folder with `python3 -m http.server 3000 --bind 127.0.0.1 --directory /workspace/preview/<topic>` (never `npx`; port 3000 must not be the dev server's port; drop `--bind` only if the sandbox preview proxy cannot reach it, and say so), started in the background with its PID recorded. Check the preview URL answers 200. Put the link **and the PID** in your report, and tell the caller to stop that server (`kill <PID>`) when the user is done. Stop your dev server before you finish.
