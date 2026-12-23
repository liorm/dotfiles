# Dotfiles Cursor Setup

Personal workflow skills and subagents for Cursor.

## Source of Truth

- **`~/.cursor/skills`**: Symlinked to `~/.agents/skills`.
- **`~/.cursor/agents`**: Symlinked to `agents/` in this directory.
- **`agents/`**: **Copied from `../claude/agents/`**, which is the source of truth.
  - These files are not symlinked directly because Cursor subagent frontmatter only uses `name` and `description` (without Claude's `tools`, `model`, `effort`, or `color` fields).
  - When updating an agent in `claude/agents/*.md`, copy the updated prompt body into the corresponding file under `agents/` while preserving its Cursor frontmatter.

## Note on Cursor CLI

Cursor reads `~/.cursor/agents/` in the desktop app (and self-hosted workers where enabled), but the Cursor CLI and hosted cloud agents only read project-level `.cursor/agents/`.
