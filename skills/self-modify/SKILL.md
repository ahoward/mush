---
name: self-modify
description: Evolve Mush in place — add tools, commands, status widgets, themes, or skills to this Pi harness and reload live.
---

# Self-Modifying Mush 🐺🫎

Mush is a live, self-modifying Pi (`pi.dev`) harness. When the human asks you to change how you behave, look, or work:

1. **Locate the right file** in the Mush repo:
   - `extensions/mush.ts` (or a new file under `extensions/`): custom tools (`pi.registerTool`), slash commands (`pi.registerCommand`), event hooks (`pi.on(...)`), status widgets (`ctx.ui.setStatus`), or custom model providers (`pi.registerProvider`).
   - `skills/<name>/SKILL.md`: reusable workflows and instructions.
   - `themes/<name>.json`: terminal color themes.
   - `bin/mush`: CLI launcher flags and defaults.
   - `AGENTS.md`: core identity and rules.

2. **Make the edit cleanly** using `read`, `edit`, or `write`.
   - Never hardcode API keys or secrets. Read them from environment variables (e.g. `$GEMINI_API_KEY`).
   - Keep `extensions/mush.ts` valid TypeScript that Pi can load directly.

3. **Verify before finishing**:
   - Check that `pi` still loads the extension cleanly (e.g. `./bin/mush --list-models | grep neon`).

4. **Tell the human to run `/reload`** so the new capability activates immediately in the running session.
