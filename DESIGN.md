# Mush — Architecture & Design

> **tl;dr;** Mush is a single-operator, self-evolving Pi (`pi.dev`) coding harness distilling three years of gen-AI experiments (`ima`, `ro`, `me`, `brane`, `3way`, `mother`, `joust`, `metaskills`, `offload`, `xenv`) into four composable primitives: live-reloaded TS extensions (`jiti`), git-backed triad memory (`mush-memory`), deterministic rubrics compiled for System One (**Clef**), and native `xenv`. Lean core, focused deps where warranted, **essentially zero build**.

**Tracking:** **[Kanban Board](https://github.com/users/ahoward/projects/6)** · **mVp shipped & tagged:** `mvp-v1` (`#1`, `#2`, `#3` closed) · **Phase 2 spec:** [docs/rubric-compiler-and-fly.md](./docs/rubric-compiler-and-fly.md).

---

## 0. Operating Principles

1. **Built for one operator (`ahoward`).** Remote Linux server; client devices are Chromebook (native ChromeOS Chrome) and Android phone (Chrome PWA). No multi-tenant abstractions or cross-tool compat baggage.
2. **README-driven, Unix-style uniformity.** Short words, symmetric primitives, composable pieces (`vim`/`fzf`/Unix). A veteran engineer should grok the repo from `README.md` in one read.
3. **Lean core, focused deps, essentially zero build.** Core runs on Pi + Node v24 stdlib + git. Focused deps (`hono`, `ws`, SQLite) are fine when building web/index layers (never hand-roll a web framework), with **no build step** (`jiti` runs TS directly; browser/extension UI stays plain HTML/CSS/ESM with WebSocket live reload).
4. **Sharp knife, not neutered guardrails.** Optimize for agility and git recoverability, not regex nanny blocks or redaction ceremony.
5. **Drive all blames into git.** Code repos stay clean; personal memory, logs, and rubrics live in a dedicated git data repo (`mush-memory` / `<project>-memory`).
6. **Self-evolving by construction:**
   - **Genome:** `extensions/*.ts` (live `/reload` via `jiti`)
   - **Selection history:** `mush-memory` (`spirit` / `mind` / `body` + append-only log)
   - **Fitness function:** Rubric Tree + Cloudflare **Clef** (`classify()`) + deterministic tables
   - **Adversarial selection:** Harness composition (`3way` continue-coder vs fresh-critic)

---

## 1. Lineage — What Survived (and What Was Cut)

| source | kept | cut |
|---|---|---|
| **`ima` & `ro`** | Hierarchical path composition (`outer → inner`) + file-or-dir uniformity (`.md` grows into `dir/*.md`) | Ruby gem packaging, bespoke rate-limiters |
| **`me`** | Repo-is-truth; verified receipts; calibrated skepticism; answer-first voice; Kanban-first tracking | `bwrap`/`.claudehome` hacks; regex `guard-secrets`; external Rails/tmux-poller transceiver |
| **`brane`** | Triad cognitive model (`body` / `mind` / `spirit`); worldview as System 1 intuition; per-project memory repos | Heavy CozoDB/vector stack upfront (deferred to derived `node:sqlite` only when `rg` hurts) |
| **`offload` & `metaskills`** | **Episodes are evidence, not lessons**; falsifiable Markdown rubrics; **models collect facts, tables decide**; System One (**Clef**) probability gates | Cross-tool spec compat; remote Workers SaaS runner |
| **`3way` & `joust`** | **Harness composition** — persistent `coder` vs fresh `--no-session` `critic` under explicit `MUST`/`MUST NOT` invariants | Parallel O(n²) multi-agent chatter; separate CLI runtime |
| **`xenv`** | ~50-line read-only `node:crypto` v3/v4/v5 decryptor (verified 19/19 against `vectors.json`) + `bash` `spawnHook` | External binary requirement; output redaction theater |

---

## 2. Live Architecture (Current mVp vs Consolidation `#10`)

### Live today (`mvp-v1`, `#1`–`#3` closed)
```text
bin/mush  (pi -e extensions/mush.ts --theme themes --provider mush --model gemini-4-neon)
  └── extensions/mush.ts        # root composer: Gemini 4 family, voice modes, theme/diff, status
        ├── extensions/vim-editor.ts  # modal Vim CustomEditor + .vimrc orange/red cursor OSC
        ├── extensions/xenv.ts        # native node:crypto xenv v3/v4/v5 + bash spawnHook
        ├── extensions/rubrics.ts     # Markdown rubrics, zero-LLM checker, eval_decision, /decide
        └── extensions/memory.ts      # dedicated git data repo (mush-memory / <project>-memory)
```

### Next: Consolidation Pass (`#10`, from Grok + Claude cross-model review)
Before adding Phase 2 modules, extract three shared primitives so every future subsystem builds on one foundation:
- **`lib/roots.ts`** — single layer resolver `resolve(cwd) → { read: [mush, global, project], write }` used by memory, rubrics, `/fly`, and storage. Drops `.mush/` writes into code repos.
- **`lib/log.ts`** — single append-only `log.jsonl` per layer (`{ ts, id, kind: "ep"|"dec"|"fly"|"turn", ... }`). Fixes the `/reload` in-memory `decisionId` bug and gives `/fly` (#7), Folds (#4), Web (#5), and future SQLite (#8) one canonical event stream.
- **`lib/status.ts`** — single `Health` (`green|yellow|red`) + footer status registry, removing duplicate status/limit code across extensions.
- **Cache-stable `<mush-memory>`** — keep dynamic episode counts out of the system prompt; measure raw plane bytes only.
- **Short symmetric command surface** — `/mem`, `/rub`, `/fly`, `/env`, `/set` + `noun_verb` tools (`mem_ep`, `mem_admit`, `rub_put`, `rub_eval`).

---

## 3. Core Subsystems

### A. Triad Memory (`mush-memory` / `<project>-memory`) · [#1](https://github.com/ahoward/mush/issues/1) (Closed) · [#10](https://github.com/ahoward/mush/issues/10)
- **Dedicated git data repo** (`$MUSH_MEMORY`, default `~/gh/ahoward/mush-memory`, or sibling `../<repo>-memory/` when present). Code repos stay spotless; every write auto-commits.
- **Three planes** (organic `<plane>.md` + `<plane>/*.md` merge):
  - **`spirit`** (`8KB` yellow / `16KB` red) — compiled **System 1** worldview: scars, war stories, taste, instincts.
  - **`mind`** (`16KB` yellow / `32KB` red) — locked architectural decisions & do-not-resurrect dead-ends.
  - **`body`** (`16KB` yellow / `32KB` red) — verified operational receipts (exact commands, versions, quirks).
- **Evidence vs Memory:** raw observations append to `episodes.jsonl` (unifying into `log.jsonl` in `#10`). Promotion requires a verified `decisionId` from `rubrics/admit-memory.md` and respects RED caps.

### B. Rubrics, Tree Compiler & System One (`Clef`) · [#2](https://github.com/ahoward/mush/issues/2) (Closed) · [#6](https://github.com/ahoward/mush/issues/6)
- **Live (`#2`):** Markdown `## Facts` + `## Decision:` tables, zero-LLM static coverage/enum checker (`/check`), `define_rubric` (rejects RED tables), `eval_decision` (`decisionId` ledger), `/decide` (`agent_before_settle` gate).
- **Next (`#6`, spec in [docs/rubric-compiler-and-fly.md](./docs/rubric-compiler-and-fly.md)):**
  - `ima`-style **Rubric Tree** (`root → category → leaf`) with inherited `root.md` coarse tables and explicit `WAIVE [id]` invariant overrides.
  - Compiler emitting Pi's native `ctx.modelRegistry.classify()` schema (`bool`/`choice`/`score`) for Cloudflare **Clef** (`@cf/cloudflare/clef`), with middle-band challenger escalation.
  - **`rubric-author` skill:** research real repo ground truth first → draft leaf → tight 2–4 question operator interview → static GREEN check → git evolution.

### C. Native `xenv` Secrets Plane · [#3](https://github.com/ahoward/mush/issues/3) (Closed)
- ~50-line `node:crypto` read-only loader supporting `xenv` v3/v4/v5 (verified 19/19 against `~/gh/ahoward/xenv/recipes/vectors/vectors.json`).
- Stops cleanly at `.git` root; auto-selects sole env, warns yellow on multi-env or missing passphrase, red on MAC/decrypt failure.
- Injects decrypted env + `XENV_LOADED=<env>` directly into child `bash` processes via Pi's `createBashTool({ spawnHook })`.

### D. `/fly` Full-Auto Autopilot & Harness Composition · [#7](https://github.com/ahoward/mush/issues/7) · [#9](https://github.com/ahoward/mush/issues/9)
- **`/fly` (`#7`):** Runner-owned autonomous loop governed by a compiled Rubric Tree node + Clef until `complete`, `bail`, exhaustion, or a genuine `1/2/3` strategic fork; git checkpoint anchor + instant oh-shit bail.
- **Harness Composition (`#9`):** Deterministic TS orchestrating **full Pi harnesses** (persistent `coder` vs fresh `--no-session` `critic` per `3way`) via Pi SDK (`createAgentSession`), RPC (`pi --mode rpc`), or interactive `tmux` bundles.

### E. Storage (`git` + SQLite + R2) · [#8](https://github.com/ahoward/mush/issues/8)
- **Now:** Canonical Markdown + `log.jsonl` in git; binary artifacts in gitignored `blobs/<sha256>`.
- **When real queries or blobs warrant it:**
  - Derived `node:sqlite` FTS5 + vector index (`brane.db`, gitignored, 100% rebuildable from git).
  - Cloudflare R2 bucket for screenshots (`captureVisibleTab` / `shot`), audio, and optional Litestream backup of high-churn ops state.

### F. Rich Interfaces (TUI Folds + In-Process Web & ChromeOS Bridge) · [#4](https://github.com/ahoward/mush/issues/4) · [#5](https://github.com/ahoward/mush/issues/5)
- **Vim-Style Folding TUI (`#4`):** Last ~10 turns folded above the editor with color blocks and stats (`zj`/`zk`/`za`/`zM`/`zR`), reading from `log.jsonl` / session branch.
- **In-Process Web Transceiver & ChromeOS MV3 Bridge (`#5`):** `hono` + `ws` server running inside Mush (`session_start` / `session_shutdown`, zero build, WS live reload), serving an Android Chrome PWA cockpit and bridging over outbound WebSocket to our unpacked MV3 extension in a dedicated native ChromeOS Chrome profile (`sidePanel`, `debugger`, `captureVisibleTab`).

---

## 4. Roadmap (Synced With [Kanban Board](https://github.com/users/ahoward/projects/6))

| horizon | issue | scope | status |
|---|---|---|---|
| **Done (mVp)** | [#1](https://github.com/ahoward/mush/issues/1) [#2](https://github.com/ahoward/mush/issues/2) [#3](https://github.com/ahoward/mush/issues/3) | Triad Memory, Non-optional Rubrics, Native `xenv` | **Closed** (`mvp-v1`) |
| **Done** | [#10](https://github.com/ahoward/mush/issues/10) | Consolidation (`lib/roots.ts`, unified `log.jsonl`, `lib/status.ts`, cache fix, short commands) | **Closed** (`consolidate-v1`) |
| **Done** | [#11](https://github.com/ahoward/mush/issues/11) | `/evolve` First-Class Harness Evolution & Compaction (`lib/checkpoint.ts`, `lib/critic.ts`, frozen judge, `test-consistency.ts`) | **Closed** (`evolve-v1`) |
| **In Progress** | [#7](https://github.com/ahoward/mush/issues/7) | `/fly` Full-Auto Autopilot + `./tmp/mush/fly/latest` Flight Recorder + Cockpit HUD (spike live) | **In Progress** |
| **Short term** | [#6](https://github.com/ahoward/mush/issues/6) | Rubric Tree + Clef System One Compiler + `rubric-author` skill | **Todo** |
| **Medium term** | [#9](https://github.com/ahoward/mush/issues/9) | Harness Composition (`3way` continue-coder vs fresh-critic via Pi SDK / RPC / `tmux`) | **Todo** |
| **Medium term** | [#8](https://github.com/ahoward/mush/issues/8) | Storage (`git` + `log.jsonl` → `node:sqlite` derived index + R2 blobs when needed) | **Todo** |
| **Long term** | [#4](https://github.com/ahoward/mush/issues/4) | Vim-Style Folding TUI (`zj`/`zk`/`za`/`zM`/`zR`) | **Todo** |
| **Long term** | [#5](https://github.com/ahoward/mush/issues/5) | In-Process Web Transceiver + Multitasking + ChromeOS MV3 Browser Bridge | **Todo** |
