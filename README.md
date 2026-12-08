# Mush

Personal, self-modifying **[Pi (`pi.dev`)](https://pi.dev)** coding harness for **Ara T. Howard** (`ahoward`), powered by the **Gemini 4** family (`mush/gemini-4-neon` default).

**Architecture & Roadmap:** see **[DESIGN.md](./DESIGN.md)** (mVp shipped: [#1](https://github.com/ahoward/mush/issues/1), [#2](https://github.com/ahoward/mush/issues/2), [#3](https://github.com/ahoward/mush/issues/3)) and **[docs/rubric-compiler-and-fly.md](./docs/rubric-compiler-and-fly.md)** (next: Rubric Tree + Clef System One Compiler + `/fly` autopilot; parked UI issues: [#4](https://github.com/ahoward/mush/issues/4), [#5](https://github.com/ahoward/mush/issues/5)).

## Quick Start

```bash
export GEMINI_API_KEY="your-key-here"
./bin/mush                 # new session
./bin/mush -c              # continue last session
```

Or link onto `PATH`:

```bash
npm link
mush
```

## What's Live (mVp Complete: #1, #2, #3)

- **Triad Memory (`extensions/memory.ts`, #1)** — literally git-native `body / mind / spirit` + auto-logged `episodes.jsonl` stored in a dedicated git data repo (`$MUSH_MEMORY`, default `~/gh/ahoward/mush-memory`, or sibling `<project>-memory`), auto-committed per write, green/yellow/red thresholds, rubric-gated `admit_memory`, `/mem`, `/ep`, `/body`, `/mind`, `/spirit`, `/admit`.
- **Non-Optional Rubrics & Decision Tables (`extensions/rubrics.ts`, #2)** — `define_rubric` (rejects RED tables), `eval_decision` (deterministic TS evaluation + `decisionId` ledger), `/decide` (`agent_before_settle` hard gate), `/rubric`, `/check`, core rubrics (`rubrics/admit-memory.md`, `finding.md`, `verify.md`).
- **Native `xenv` Plane (`extensions/xenv.ts`, #3)** — ~50-line `node:crypto` v3/v4/v5 reader (19/19 `vectors.json` PASS), `bash` `spawnHook` env injection, green/yellow/red vault status, `/xenv [env]`.
- **Hardcore Vim modal editor (`extensions/vim-editor.ts`)** — motions, counts, `d`/`c`/`y` operators, yank/paste, `:ex` commands, `.vimrc` orange (INSERT) / red (NORMAL) cursor colors, `/vim` toggle.
- **Voice modes & cockpit (`extensions/mush.ts`)** — `/mode terse|wild|robotic`, `/theme [name]`, `/diff`, `/mush`, git-aware status bar, Gemini 4 family (`neon`, `carbon`, `hydrogen`, `argon`).
- **Skills & themes** — `skills/self-modify`, `skills/drawohara-voice`, `skills/pedant-review`, `themes/mush-alaska.json`.

## Self-Modification Loop

1. Ask Mush to edit its own extensions, skills, rubrics, themes, or `AGENTS.md`.
2. Verify it loads cleanly (`./bin/mush --list-models`).
3. Run `/reload` inside Pi — changes activate live.

## Layout

- `DESIGN.md` — full harness architecture & iteration roadmap.
- `AGENTS.md` — operator profile and trail rules.
- `bin/mush` — CLI launcher (`pi -e extensions/mush.ts --theme themes`).
- `extensions/mush.ts` — root extension composing `vim-editor.ts`, `xenv.ts`, `rubrics.ts`, and `memory.ts`.
- `rubrics/` — core Markdown rubrics & decision tables (`admit-memory.md`, `finding.md`, `verify.md`).
- `tests/` — zero-dep Node v24 test suite (`npm test`).
- `skills/` — on-demand Agent Skills.
- `themes/` — Pi color themes.
