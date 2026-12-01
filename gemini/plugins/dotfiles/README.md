# Dotfiles Antigravity Plugin

Personal workflow skills, subagents, and global rules packaged as an Antigravity plugin.

## Source of Truth

- **`skills/`**: Symlinked to `../../../claude/skills`.
- **`rules/AGENTS.md`**: Symlinked to `../../../../claude/CLAUDE-global.md`.
- **`agents/`**: **Copied from `../../../claude/agents/`**, which is the source of truth.
  - These files are not symlinked because Antigravity requires different YAML frontmatter (`subagent: true`, `mainAgent: false`, and native `tools` names like `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task`, `search_web`, without Claude's `model`, `effort`, or `color` fields).
  - When updating an agent in `claude/agents/*.md`, copy the updated prompt body into the corresponding file under `agents/` while preserving its Antigravity frontmatter.

## Registration

Registered without symlinks via `~/.gemini/config/plugins.json`:

```json
{
  "entries": [
    {
      "path": "/home/ubuntu/projects/dotfiles/gemini/plugins"
    }
  ]
}
```
