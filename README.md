# Mush

Personal, self-modifying **[Pi (`pi.dev`)](https://pi.dev)** coding harness for **Ara T. Howard** (`ahoward`), powered by the **Gemini 4** family (`mush/gemini-4-neon` default).

**Architecture & Roadmap:** see **[DESIGN.md](./DESIGN.md)** (Pass 2 — mVp locked in [#1](https://github.com/ahoward/mush/issues/1), [#2](https://github.com/ahoward/mush/issues/2), [#3](https://github.com/ahoward/mush/issues/3)).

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

## What's Live

- **Hardcore Vim modal editor** (`extensions/vim-editor.ts`) — motions, counts, `d`/`c`/`y` operators, yank/paste, `:ex` commands, `.vimrc` orange (INSERT) / red (NORMAL) cursor colors, `/vim` toggle.
- **Secrets guard** (`extensions/guard-secrets.ts`) — `tool_call` hook enforcing secrets-by-reference (blocks `.env*`/keys, env dumps, inline secret var expansion).
- **Voice modes & cockpit** (`extensions/mush.ts`) — `/mode terse|wild|robotic`, `/theme [name]`, `/diff`, `/mush`, git-aware status bar, Gemini 4 family (`neon`, `carbon`, `hydrogen`, `argon`).
- **Skills & themes** — `skills/self-modify`, `skills/drawohara-voice`, `skills/pedant-review`, `themes/mush-alaska.json`.

## Self-Modification Loop

1. Ask Mush to edit its own extensions, skills, rubrics, themes, or `AGENTS.md`.
2. Verify it loads cleanly (`./bin/mush --list-models`).
3. Run `/reload` inside Pi — changes activate live.

## Layout

- `DESIGN.md` — full harness architecture & iteration roadmap.
- `AGENTS.md` — operator profile and trail rules.
- `bin/mush` — CLI launcher (`pi -e extensions/mush.ts --theme themes`).
- `extensions/mush.ts` — root extension composing `vim-editor.ts` and `guard-secrets.ts`.
- `skills/` — on-demand Agent Skills.
- `themes/` — Pi color themes.
