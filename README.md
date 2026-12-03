# 🐺🫎 Mush

An Alaskan, self-modifying coding agent harness built on **[Pi (`pi.dev`)](https://pi.dev)** and powered by **Gemini 4 Neon**.

> *"Mush!"* — a dog-sledding harness that pulls its own weight and rewrites itself on the trail.

## Quick Start

```bash
export GEMINI_API_KEY="your-key-here"
./bin/mush
```

Or link it onto your `PATH`:

```bash
npm link
mush
```

## Self-Modification Loop

1. Start `mush` inside this repo (or anywhere).
2. Ask Mush to add a tool, slash command, theme, or workflow to itself.
3. Run `/reload` inside Pi — your new capability is live immediately.

## Layout

- `bin/mush` — launches Pi (`@earendil-works/pi-coding-agent`) with the Mush extension and `mush/gemini-4-neon`.
- `extensions/mush.ts` — registers `gemini-4-neon`, Alaskan status bar, and `/mush`.
- `skills/self-modify/SKILL.md` — teaches Mush how to evolve itself safely.
- `AGENTS.md` — Mush's identity and trail rules.
