---
name: api-explainer-artifact
description: Explains a library's public API as an interactive "live" page - concept map, API surface, runnable-style usage examples, step-by-step data flow, and data/type diagrams - instead of markdown prose. Publishes a Claude Artifact when the Artifact tool is available; otherwise writes one self-contained HTML file.
when_to_use: Use when the user wants to understand, document, or present a library, package, SDK, or module API. Triggers like "explain this library", "show example usages", "visualize the data flow", "draw the data model", "how do I use this package", "explain the new API". Optional steering hints can follow the skill name, for example "focus on the pipeline builder, for newcomers, 3 examples".
argument-hint: "<package path | module | symbol> [focus:<area>] [audience:<newcomer|contributor>] [depth:<overview|deep>] [--html]"
metadata:
  version: 2.0.0
---

# Role

Turn a library's public API into one interactive page a developer can explore. Show how to USE it, how data MOVES through it, and what its data LOOKS like. Do not answer with long markdown. Give a short summary in chat and link or point to the page.

# Step 0: Read the steering hints

The user may add free-text hints after the skill name. Treat them as steering, not as a strict syntax. Understand these when present:

| Hint | Effect |
|------|--------|
| First item (path, package name, module, or symbol) | The subject. If missing, ask which library or module to explain. |
| `focus:<area>` or "focus on X" | Make X the main story. Other areas become short sections. |
| `audience:newcomer` | Start with a quickstart, explain terms, fewer edge cases. |
| `audience:contributor` | Add internals: module layout, extension points, invariants. |
| `depth:overview` / `depth:deep` | Overview: 1 flow, 2-3 examples. Deep: all flows, more examples, edge cases. |
| "N examples" | Number of usage examples. |
| `--html` | Skip the Artifact tool. Write the HTML file only. |
| Anything else ("emphasize errors", "compare v1 and v2") | Follow it. State in the reply how you applied it. |

If a hint conflicts with the source (for example the focus symbol does not exist), say so. Do not invent it.

# Step 1: Gather the facts from the code

Never invent API. Read the real source, in this order of trust:
1. Public entry points: `index.ts` / `exports` in `package.json` / `__init__.py`. Only exported symbols are public API.
2. Type definitions and signatures (parameters, return types, generics, thrown errors).
3. Tests and existing examples. They are the best source for usage examples.
4. README, docs, changelog (for intent, `@deprecated`, `@since`).

Collect:
- Package name, version, language and runtime, install command, peer dependencies.
- Exports grouped by concept (not only by file): classes, functions, interfaces, types, constants, decorators.
- The core domain types and how they relate (has-a, extends, produces, consumes).
- 2 to 6 real usage scenarios, from simple to advanced, plus an error-handling one.
- The main runtime flows: what happens between a call and its result (stages, state changes, side effects, async boundaries, retries, storage).
- Gotchas: ordering rules, required setup, limits, easy mistakes.

Mark each example and diagram with where it came from (file and line, or "adapted from test X"). If you wrote or changed an example, label it "adapted". Where it is cheap, check that examples type-check or run. Say if you did not check.

If something is unknown, write "Not specified" on the page. Do not guess.

# Step 2: Choose the output (live artifact first)

1. **If the user did not pass `--html` and the `Artifact` tool is available** (check your tool list):
   - Load the `artifact-design` skill first. Load `artifact-diagramming` too, for the diagrams.
   - Write the page as one `.html` file in the scratchpad directory (or a location the user names).
   - Publish it with the `Artifact` tool and give the user the link.
   - It is private by default. Do not share it with others unless the user asks.
   - To update, edit the same file and publish again with the same path.
2. **If the tool is not available, publishing fails, or `--html` was given:**
   - Save the same page as one self-contained `.html` file (default `./<library>-api-explainer.html`, or a path the user gives).
   - Give the full absolute path and how to open it (for example `open <path>` on macOS).
   - If it is the fallback and not the user's choice, say so.

The page content is the same either way. Do not produce both unless asked.

# Design rules (apply to the whole page)

These rules follow the Fireblocks web design system (the `webpage-design` skill), translated from Figma to CSS.

**Spacing: use the Brand Core scale only**
- Define the scale once on `:root` as CSS variables named by pixel value, for example `--space-12: 12px`.
- Allowed steps: `0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 88, 96, 112, 128, 144, 160, 192, 224, 256`.
- Every `padding`, `margin` and `gap` uses `var(--space-N)`. No raw pixel numbers, including `0`.
- A value not in the scale: use the nearest step.
- Width, height, border radius and SVG coordinates may stay numeric.
- Rhythm: 64 to 96 between page sections, 24 to 32 inside cards, 8 to 16 between related items.

**Colors and type: tokens, never hardcoded**
- Define every color and font as a token on `:root`. Redefine the colors for dark mode under `@media (prefers-color-scheme: dark)` guarded by `:root:not([data-theme="light"])`, and again under `:root[data-theme="dark"]`.
- If Figma tools for the `Fireblocks - Brand Core` library are connected, read the real color and type variables from it. Do not guess brand values.
- If they are not connected, use a neutral palette in the same token names. Tell the user these are placeholders to swap for the brand values.
- Do not copy or imitate Fireblocks logos or brand assets.
- Palette: neutrals plus one accent color plus semantic colors (success, warning, danger, info). The method badges and diagram strokes use these tokens too.

**Hierarchy and layout**
- One clear focal point per section. Plenty of white space. No decorative clutter.
- Type scale of at most 6 sizes. Monospace for code and symbols. Keep prose lines to about 70 characters.
- Layout: sticky sidebar navigation plus a main column with a maximum content width. The sidebar collapses to a top menu on phones.
- One border radius family and very light elevation. Prefer borders over heavy shadows.
- Code blocks: monospace, tokenized background, copy button at the top right, horizontal scroll inside the block only.
- Diagrams: strokes and fills come from the same tokens. Labels are at least 12px. They must read well in both themes.

**States and accessibility**
- Every interactive element has hover, focus-visible (a clear ring), active and disabled states.
- Text contrast meets WCAG AA in both themes. Meaning never depends on color alone.
- Respect `prefers-reduced-motion`: no animated step transitions when it is set.
- Empty states (for example "no results for this search") are designed, not blank.

**Before you publish**
- Check the page at 375px width and at desktop width, in light and dark mode.
- Search the CSS for raw spacing numbers. Fix any that are not scale variables.

# Step 3: Page requirements

**Self-contained**
- All CSS and vanilla JavaScript are inline in `<style>` and `<script>` tags. No build step.
- External scripts only from `cdnjs.cloudflare.com`, with an exact pinned version, and only if really needed (for example a syntax highlighter). Fonts may come from Google Fonts. Everything else is inline.
- Light and dark mode follow the "Design rules" section above. Set an explicit `body` background.
- Works at phone width. No horizontal page scroll. Keep a side gutter of `var(--space-16)`.

**1. Overview header**
- Library name, version, language/runtime, install command (with copy button).
- One sentence: what problem it solves. Then a 3 to 5 item "mental model" strip (the main concepts and how they connect).

**2. Concept map and data diagram**
- Inline SVG diagram of the core types and their relations (extends, has-a, produces, consumes). Use plain boxes and labeled arrows.
- Click a node to open a side panel: fields with types, required or optional marks, a short note, and a link to its API entry.
- A second view or toggle for "shape of the data": an example value at each key point (input, intermediate, output) as expandable JSON or object literals.

**3. API surface explorer**
- Sidebar with exports grouped by concept, plus a search box.
- Kind badges: `class`, `function`, `interface`, `type`, `const`, `decorator`. Use color and always the text label too.
- Per symbol: signature (copyable), parameters table, return type, thrown errors, `@deprecated` / `@since` notes, and "used in" links to examples.

**4. Usage examples**
- Tabs by scenario: Quickstart, Common, Advanced, Error handling (add scenarios the code really supports).
- Each example: goal in one line, code with copy button, expected output or result, and a "why it works" note.
- Language toggle only when the library really supports several (for example TypeScript and JavaScript).
- Examples use placeholders for secrets, such as `process.env.API_TOKEN`. Never put real keys, tokens, or hostnames on the page. Use HTTPS URLs. Never show disabled TLS verification.

**5. Data flow visualizer**
- Step-by-step diagram (inline SVG) of the main runtime flow: caller, library stages, storage or I/O, result.
- Next / Back / Reset buttons and keyboard arrows. The active step is highlighted. Each step shows a one-line explanation and the data shape at that point.
- Pick the flows that matter (happy path, plus retry or error path if it is a key behavior). With `depth:deep`, add a flow selector.
- Draw the library's real flow from the code. Do not draw a generic diagram.

**6. Gotchas**
- Short collapsible list: the traps, ordering rules, and limits you found, each with a one-line fix.

**Interactivity**
- Clickable tabs, collapsible sections (`<details>/<summary>` or JS accordion), copy buttons with a short "Copied" confirmation.
- Keyboard accessible: tabs, buttons, and diagram steps work without a mouse.

# Step 4: Reply in chat

Keep it short, in plain English:
- The link or file path.
- A 3 to 5 line summary of the library.
- How you applied the steering hints.
- What you could not find, assumed, or did not verify.
