# Mush

> **tl;dr;** A self-evolving personal coding harness built on **[Pi (`pi.dev`)](https://pi.dev)** and **Gemini 4**. Edit its own TypeScript extensions and `/reload` them live (`jiti`); keep memory in a dedicated git repo so code repos stay clean; make decisions through deterministic Markdown tables instead of LLM vibes; inject `xenv` secrets natively into child processes. Zero build step. Sharp knife, not nanny guardrails.

**Board & Specs:** **[Kanban Board](https://github.com/users/ahoward/projects/6)** · **[DESIGN.md](./DESIGN.md)** · **[Phase 2 Spec (`rubrics` + `/fly`)](./docs/rubric-compiler-and-fly.md)**

---

## Why Mush Exists (In Plain Engineering Terms)

Most AI coding tools are sealed binaries with flat `MEMORY.md` files, ad-hoc prompts, and nanny wrappers. Mush is built from four small, inspectable Unix-style primitives so the harness itself can **evolve systematically**:

| primitive | what it actually is | why it matters |
|---|---|---|
| **Live-mutable runtime** | Plain TypeScript files in `extensions/*.ts`, hot-reloaded in-process by Pi's `jiti` (`/reload`) | Edit tools, hooks, UI, or commands in place — zero compile step, zero restart, `git checkout` rollback in 2s |
| **Git-backed memory** | Dedicated git data repo (`~/gh/ahoward/mush-memory` or sibling `<project>-memory`) with `spirit.md` (worldview/scars), `mind.md` (locked decisions/dead-ends), `body.md` (verified receipts), and append-only `episodes.jsonl` | Code repos stay spotless; every memory write auto-commits (`git log` / `revert` / `push`); episodes are raw evidence, never durable memory until admitted |
| **Deterministic rubrics** | Plain Markdown files (`rubrics/*.md`) with `## Facts` + `## Decision:` tables, checked statically with zero LLM calls | Models collect cited facts; TypeScript evaluates the table and records an immutable `decisionId`. No vibe-based judgment calls |
| **Native `xenv` + Vim cockpit** | ~50-line `node:crypto` `xenv` v3/v4/v5 reader injecting decrypted env via Pi's `bash` `spawnHook`, plus a modal Vim prompt editor (`.vimrc` orange/red cursor) | Secrets work by reference with zero external binaries and zero regex nanny blocks; Vim muscle memory everywhere |

---

## Quick Start

```bash
export GEMINI_API_KEY="your-key-here"
./bin/mush                 # new session (mush/gemini-4-neon)
./bin/mush -c              # continue last session
./bin/mush --use-theme mush-alaska
```

Optional global link:

```bash
npm link
mush
```

Verify everything (Node v24 executes `.ts` tests natively):

```bash
npm test && ./bin/mush --list-models
```

---

## Live Surface (6 Commands · 6 Tools)

| noun | commands | tools | status |
|---|---|---|---|
| **Memory** | `/mem` (`ls` · `add <ep\|body\|mind\|spirit> [@global] <note>` · `admit`) | `mem_ep`, `mem_admit` | Live (`~/gh/ahoward/mush-memory`, `log.jsonl`) |
| **Rubrics** | `/rub` (`ls` · `<name>` · `ck [path]` · `decide <q>`) | `rub_put`, `rub_eval` | Live (5 shipped rubrics GREEN) |
| **Autopilot** | `/fly` (`<rubric> [goal]` · `new <name> <goal>` · `log [step]` · `status` · `stop`) | *(uses `rub_eval`)* | Live + `./tmp/mush/fly/latest` flight recorder |
| **Evolution** | `/evolve` (`status` · `cancel`) | `evo_critics`, `evo_vitals` | Live (dual-repo checkpoint, frozen judge, parallel Grok+Claude) |
| **Secrets** | `/env [name]` · automatic `bash` `spawnHook` injection | — | Live (19/19 `xenv` `vectors.json` PASS) |
| **Settings** | `/set` (`mode terse\|wild\|robotic` · `theme [name]` · `vim`) | — | Live |

---

## Vision & Roadmap (Tracked on [Kanban](https://github.com/users/ahoward/projects/6))

### Short Term — Consolidate & Compile System One
- **[#10 Consolidation](https://github.com/ahoward/mush/issues/10):** Unify path resolution (`lib/roots.ts`), unify logs into one append-only `log.jsonl` (fixes `/reload` decision ledger lookup), fix prompt-cache stability in `<mush-memory>`, unify `lib/status.ts`, tighten to short symmetric `/noun [verb]` commands.
- **[#6 Rubric Tree + Clef Compiler + `rubric-author`](https://github.com/ahoward/mush/issues/6):** Hierarchical `ima`-style rubric tree (`root → category → leaf`, explicit `WAIVE [id]`) compiled 1-to-1 into Pi's native System One `ctx.modelRegistry.classify()` (Cloudflare **Clef** primary) + research-first interview skill to author/evolve rubrics.

### Medium Term — Autopilot, Harness Composition & Storage
- **[#7 `/fly` Autopilot + Cockpit HUD](https://github.com/ahoward/mush/issues/7):** True full-auto loop driven deterministically by a compiled rubric + Clef until `complete`, `bail`, exhaustion, or a genuine `1/2/3` strategic fork; git rollback checkpoint + instant oh-shit bail.
- **[#9 Harness Composition (`3way` / Multi-Harness)](https://github.com/ahoward/mush/issues/9):** Deterministic TypeScript composing *full Pi harnesses* (not raw LLM calls) using `3way`'s core rule — persistent `coder` vs fresh `--no-session` `critic` — via Pi SDK (`createAgentSession`), RPC, or live `tmux` bundles you can attach to mid-flight.
- **[#8 Storage (`git` + SQLite + R2)](https://github.com/ahoward/mush/issues/8):** Keep git + `log.jsonl` canonical; add derived `node:sqlite` FTS/vector index (`brane.db`) and Cloudflare R2 blob sync (`blobs/<sha256>`) only when real queries or visual/audio artifacts warrant it.

### Long Term — Rich Interfaces Across Devices
- **[#4 Vim-Style Folding TUI](https://github.com/ahoward/mush/issues/4):** Last ~10 turns folded above the prompt box with color blocks and stats (`zj`/`zk`/`za`/`zM`/`zR`).
- **[#5 In-Process Web Transceiver & ChromeOS MV3 Bridge](https://github.com/ahoward/mush/issues/5):** Self-modifying HTTP+WS server inside Mush (`hono`/`ws`, zero build, WS live reload) serving a mobile PWA cockpit on Android Chrome and driving a dedicated native ChromeOS Chrome profile via our own unpacked MV3 extension (`sidePanel`, `debugger`, `captureVisibleTab`).

---

## Repo Layout

```text
bin/mush                         # CLI launcher (pi -e extensions/mush.ts --theme themes)
lib/
├── roots.ts                     # single outer->inner resolver + dedicated git repo helpers
├── log.ts                       # unified append-only log.jsonl (ep, ep_status, dec, fly, turn)
├── flight-log.ts                # ./tmp/mush/fly/latest human (md) + machine (jsonl/json) flight recorder
├── checkpoint.ts                # dual-repo clean-tree snapshot/tag + gate-file guard
├── critic.ts                    # fresh parallel Grok (grok-4.6) + Claude adversarial critic runner
└── status.ts                    # shared green/yellow/red health & threshold helpers
extensions/
├── mush.ts                      # root composer: Gemini 4 family, voice modes, /set, status
├── vim-editor.ts                # modal Vim CustomEditor + persistent history + .vimrc cursor OSC
├── xenv.ts                      # read-only node:crypto xenv v3/v4/v5 + bash spawnHook (/env)
├── rubrics.ts                   # Markdown rubric parser, zero-LLM checker, rub_put/rub_eval (/rub)
├── memory.ts                    # git-native triad memory, mem_ep/mem_admit (/mem)
├── fly.ts                       # rubric-driven full-auto autopilot + Mission HUD (/fly)
└── evolve.ts                    # first-class harness evolution & compaction (/evolve, evo_critics, evo_vitals)
rubrics/                         # shipped core rubrics (admit-memory, finding, verify, fly-default, evolve)
skills/                          # on-demand Agent Skills (self-modify, drawohara-voice, pedant-review)
themes/                          # Pi color themes (mush-alaska.json)
tests/                           # zero-dep Node v24 verification suite (npm test)
docs/rubric-compiler-and-fly.md  # Phase 2 detailed spec (#6 + #7)
DESIGN.md                        # architecture, lineage, and full roadmap
AGENTS.md                        # operator profile and working rules
```

## Self-Modification Loop

1. Edit any file under `extensions/`, `rubrics/`, `skills/`, `themes/`, or `AGENTS.md`.
2. Verify cleanly: `npm test && ./bin/mush --list-models`.
3. Run `/reload` inside Pi — `jiti` hot-swaps the updated TypeScript live.
