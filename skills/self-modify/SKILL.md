---
name: self-modify
description: Evolve Mush in place — add tools, commands, vim bindings, guard hooks, themes, or skills to this Pi harness and reload live. Use when the operator asks to change how Mush looks, behaves, or works.
---

# Self-Modifying Mush

Mush is a live, self-modifying Pi (`pi.dev`) harness in `/home/drawohara/gh/ahoward/mush`.

## Layout

- `lib/{roots,log,status}.ts`: shared layer resolver, unified append-only `log.jsonl`, and green/yellow/red health primitives.
- `extensions/mush.ts`: provider (`mush` Gemini 4 family), `/set`, status bar, voice injection, sub-extension composer.
- `extensions/vim-editor.ts`: hardcore Vim modal editor (`CustomEditor`), persistent shell-style Up/Down history, `.vimrc` orange/red cursor OSC.
- `extensions/xenv.ts`: native `node:crypto` xenv v3/v4/v5 vault loader + `bash` `spawnHook` + `/env`.
- `extensions/rubrics.ts`: non-optional rubrics + deterministic decision tables (`rub_put`, `rub_eval`, `/rub`).
- `extensions/memory.ts`: git-native triad memory (`mush-memory` / `<project>-memory`, `mem_ep`, rubric-gated `mem_admit`, `/mem`).
- `extensions/fly.ts`: rubric-driven full-auto autopilot + Mission HUD (`/fly`).
- `rubrics/*.md`: core Markdown rubrics & decision tables.
- `tests/*.ts`: zero-dep verification suite (`npm test`).
- `extensions/<name>.ts`: new composable extensions — import and register them inside `extensions/mush.ts` so `/reload` activates them live without restarting.
- `skills/<name>/SKILL.md`: reusable workflows and institutional memory.
- `themes/<name>.json`: Pi terminal color themes (validated against Pi's theme schema).
- `bin/mush`: CLI launcher flags and defaults.
- `AGENTS.md`: core constitution and rules.

## Workflow

1. Read relevant Pi docs under `node_modules/@earendil-works/pi-coding-agent/docs/` before touching unfamiliar APIs.
2. Edit cleanly (`edit` or `write`). Never hardcode secrets; consume by reference.
3. Verify the harness loads cleanly:
   `./bin/mush --list-models`
4. Tell the operator to run `/reload` so the change takes effect live.
