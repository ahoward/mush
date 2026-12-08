# Mush — Design Doc (Pass 4)

> **tl;dr;** Mush is a single-operator Pi (`pi.dev`) harness distilling three years of gen-AI work (`ima`, `ro`, `me`, `brane`, `mother`, `joust`, `metaskills`, `offload`, `xenv`) into one lean, git-native, essentially zero-build machine. Sharp knife over nanny guardrails; agility and recoverability over ceremony; non-optional rubrics compiled for System One (**Clef**); dedicated git data repo (`mush-memory` / `<project>-memory`) so code repos stay spotless.

**Status:** Pass 4 — mVp shipped & closed (`#1`–`#3`, tagged `mvp-v1`); Phase 2/3 roadmap tracked in `#4`–`#8`.

---

## 0. Non-Negotiables

1. **Built for one operator (`ahoward`).** No multi-tenant abstractions, no compat baggage, no enterprise settings panels.
2. **Lean core, focused deps, essentially zero build.** Core harness runs on Pi + Node stdlib + git; focused deps (`hono`, `ws`, SQLite) are welcome where warranted (never hand-roll a web framework), with **zero build step** (`jiti` runs TS directly; browser/extension UI stays plain HTML/CSS/ESM with WS live reload).
3. **Simple beats clever.** Plain text in git, readable and editable in Vim, small enough to hold in one sitting.
4. **Sharp knife, not neutered guardrails.** Focus on agility and recoverability (git), not regex nanny blocks or redaction ceremony.
5. **Clear limits & thresholds.** Use soft/hard (yellow/red) thresholds where they clarify health or prevent runaway loops; rule-of-threes as a heuristic, not a straitjacket.
6. **Drive all blames into git.** No hidden machine-local dotdir mystery state.
7. **Self-modifying & self-improving.** Mush edits its own runtime (`extensions/*.ts`, `/reload` hot-swaps via `jiti`) and auto-logs experiences into `mush-memory`.

---

## 1. Lineage — What Survives from 3 Years of Experiments

| source repo | idea kept | what gets dropped |
|---|---|---|
| **`ima` & `ro`** | Hierarchical path composition (`outer → inner`) + file-or-directory uniformity (`.md` grows into `dir/*.md` with zero migration) | Ruby gem packaging, Groq rate-limiter |
| **`me`** | Repo-is-truth; verified invocation receipts; calibrated skepticism; answer-first voice modes | `bwrap`/`.claudehome` workarounds; nanny `guard-secrets` blocking |
| **`brane`** | Triad cognitive model: **`body / mind / spirit`**; worldview as **System 1** intuition (not a fact dump); per-project branes that can later merge/ingest | Heavy CozoDB/SQLite/embedding stack in mVp (deferred to Phase 3 index over `.mush/` files) |
| **`offload` & `metaskills`** | **Episodes are evidence, not lessons** (rubric-gated admission); falsifiable Markdown rubrics; **models collect facts, tables decide** | Strict cross-tool spec compat; remote SaaS/Workers AI scaffolding |
| **`xenv`** | Git-backed encrypted env vars (`v3`/`v4`/`v5`), ~50-line read-only `node:crypto` loader verified against `vectors.json`, injected into child env via `spawnHook` | External binary requirement; output redaction theater |
| **`joust`** *(Phase 2)* | Sequential adversarial hardening ("the snowball") under `MUST`/`MUST NOT` invariants | Separate compiled CLI / O(n²) parallel chatter |
| **`mother`** *(Phase 2)* | Humans declare intent/contracts; machines implement; validators enforce | Separate DSL compiler & Tree-sitter grammar |

---

## 2. System Architecture (Pi Native)

Mush is a thin ring of composable Pi extensions imported from `extensions/mush.ts` so `/reload` activates everything live:

```text
bin/mush  (pi -e extensions/mush.ts --theme themes --provider mush --model gemini-4-neon)
  └── extensions/mush.ts        # composer: Gemini 4 family, voice modes, /mush /mode /theme /diff
        ├── extensions/vim-editor.ts  # [LIVE] modal Vim CustomEditor + .vimrc orange/red cursor OSC
        ├── extensions/memory.ts      # [mVp #1] .mush/ body/mind/spirit + auto-logged episodes + /admit
        ├── extensions/rubrics.ts     # [mVp #2] hierarchical rubrics + deterministic decision tables
        ├── extensions/xenv.ts        # [mVp #3] native node:crypto xenv v3/v4/v5 + bash spawnHook
        ├── extensions/flows.ts       # [Phase 2] in-Pi metaskill runner + cross-family checker
        └── extensions/joust.ts       # [Phase 2] sequential adversarial snowball
```

*(Note: `extensions/guard-secrets.ts` is removed as part of #3.)*

---

## 3. mVp Pillar 1 — Triad Memory (`mush-memory` / `<project>-memory`) · [#1](https://github.com/ahoward/mush/issues/1)

### Thesis
Most agent memory systems build a filing cabinet (System 2 lookup). Real memory is a **compiled worldview** — experiences, scars, war stories, and counterfactuals compressed into **System 1 intuition** so the right instinct fires on token 1.

### Dedicated Git Data Repo (Zero Code-Repo Pollution)
Memory lives in its own git repo so code repos never get dirty `git status` from auto-logged episodes and Mush can auto-commit every episode/admission for full `git log` / `git revert` / cross-machine sync:

```text
$MUSH_MEMORY/                       # default: ~/gh/ahoward/mush-memory (dedicated git repo)
├── global/                         # operator layer: travels across ALL repos
│   ├── body.md                     # admitted verified reality (cmds, env quirks, versions)
│   ├── mind.md                     # admitted invariants (locked decisions + dead-ends)
│   ├── spirit.md                   # compiled System 1 worldview (scars, stories, instincts)
│   ├── episodes.jsonl              # append-only raw evidence (NEVER injected wholesale)
│   └── rubrics/                    # optional operator rubrics
├── repos/
│   └── <owner>/<repo>/             # per-project memory (auto-created on first write)
│       ├── body.md
│       ├── mind.md
│       ├── spirit.md
│       └── episodes.jsonl
└── .gitignore                      # Phase 3: ignores derived SQLite + vector index (brane.db)
```

- **Sibling `<project>-memory` support:** if `../<repo>-memory/` exists next to a project (e.g. `~/gh/deploystrata/offload-memory/`), Mush uses that dedicated sibling git repo as the project's memory store (enables per-client ACL/sharing without forcing a separate repo for every spike).
- **Organic growth (`ima`/`ro`):** if `body/`, `mind/`, or `spirit/` subdirs exist, loader merges `<plane>.md` + sorted `<plane>/*.md` automatically.
- **Layer composition (`outer → inner`):**
  1. `$MUSH_MEMORY/global/`
  2. `$MUSH_MEMORY/repos/<owner>/<repo>/`
  3. `../<repo>-memory/` *(if present — becomes write target)*
  4. `<repo>/.mush/` *(optional repo-local shared overrides, if present)*
- **Auto-commit:** writes via `log_episode`, `/ep`, `/body`, `/mind`, `/spirit`, `/admit` auto-commit inside the target memory git repo.
- **Phase 3 index seam:** derived SQLite + vector index (`brane.db`) lives gitignored inside the data repo, 100% rebuildable from the committed markdown + JSONL.

### Green / Yellow / Red Limits (sized for 1M context, still catches bloat)
| plane | green | yellow (soft warn in `/mem` + status) | red (hard gate on `/admit` until compressed) |
|---|---|---|---|
| `spirit` | `< 8 KB` | `8 KB` | `16 KB` |
| `mind` | `< 16 KB` | `16 KB` | `32 KB` |
| `body` | `< 16 KB` | `16 KB` | `32 KB` |
| `episodes.jsonl` (pending) | `< 25` | `25` | `50` |

*(Hand-editing in Vim never breaks boot; red only gates automated admission so memory stays sharp.)*

### Harness Wiring (`extensions/memory.ts`)
- **`before_agent_start`:** injects composed `<mush-memory>` (`spirit` → `mind` → `body`) into `systemPromptOptions.sections` (cache-stable; re-reads on mtime change).
- **`session_before_compact`:** pins `mind` + `spirit` verbatim across compaction so summaries never erase locked calls or scars.
- **Auto-learning (`log_episode` tool):** model logs verified receipts, settled calls, dead-ends, scars, and follow-ups straight into `episodes.jsonl` during work.
- **Admission gate (`/admit`):** evaluates pending episodes using Pillar 2's `rubrics/admit-memory.md` decision table → promotes admitted items to `body.md`/`mind.md`/`spirit.md` (respecting yellow/red limits) and marks episodes processed.
- **Commands:** `/ep`, `/body`, `/mind`, `/spirit`, `/admit`, `/mem`.

---

## 4. mVp Pillar 2 — Rubrics & Decision Tables · [#2](https://github.com/ahoward/mush/issues/2)

Inspired by `offload` + `metaskills`, stripped to the bone for Mush (no cross-tool compat baggage):

- **Hierarchical rubrics:** `<mush>/rubrics/*.md` → ancestor `.mush/rubrics/*.md` → `<repo>/.mush/rubrics/*.md`.
- **Simple Markdown table engine (`extensions/rubrics.ts`, pure TS):**
  - `## Facts` table (`fact | values | question`) + `## Decision: <name>` (`hit: first | all`, `-` wildcard, `→ <output>`).
  - `/rubric [name]` — list or inspect rubrics.
  - `/check [path]` — zero-LLM static checker (validates columns/enums, unreachable rows, missing coverage).
  - `eval_decision` tool — validates typed facts + evidence string, evaluates the table in code, returns `{ result, matchedRow, facts }`.
- **Core shipped rubrics:**
  - `rubrics/admit-memory.md` (drives Pillar 1's `/admit` loop on day 1)
  - `rubrics/finding.md` (concrete defect + severity)
  - `rubrics/verify.md` ("verify from where it matters")

---

## 5. mVp Pillar 3 — Native `xenv` Plane · [#3](https://github.com/ahoward/mush/issues/3)

Sharp knife, zero external binaries:

- **Drop `extensions/guard-secrets.ts`** (no more regex nanny blocking).
- **Read-only `xenv` loader (`extensions/xenv.ts`):** ~50 lines of `node:crypto` supporting `xenv` v3/v4/v5, verified byte-for-byte against `~/gh/ahoward/xenv/recipes/vectors/vectors.json`.
- **Vault discovery:** detects `xenv/envs/<env>/*.value.enc` in `cwd` (walks ancestors if needed). Sole env auto-selects; multi-env requires `$XENV_ENV` or `/xenv <env>`.
- **Green / Yellow / Red status:**
  - **Green:** decrypted and injected (`@<env>`, N keys, `XENV_LOADED=<env>`).
  - **Yellow:** vault present, needs choice or key (multi-env unselected, or `XENV_KEY` unset).
  - **Red:** decryption or MAC failure.
- **Child injection:** uses Pi's native `createBashTool(cwd, { spawnHook })` to inject decrypted env + `XENV_LOADED=<env>` into child processes automatically.
- **Visibility:** `before_agent_start` surfaces vault state (green/yellow/red) + key names; `/xenv [env]` inspects or switches active env.

---

## 6. Roadmap (Single Source of Truth)

| phase | issue | scope | status |
|---|---|---|---|
| **Phase 0** | — | Cockpit: Vim modal editor (`.vimrc` cursor OSC), Gemini 4 family, `/mode`, `/theme`, `/diff` | **Shipped** (`mvp-v1`) |
| **Phase 1 (mVp)** | [#3](https://github.com/ahoward/mush/issues/3) | Native `xenv` v3/v4/v5 (`node:crypto`, 19/19 `vectors.json` PASS, `bash` `spawnHook`); dropped `guard-secrets.ts` | **Closed** (`7798496`) |
| **Phase 1 (mVp)** | [#2](https://github.com/ahoward/mush/issues/2) | Non-optional Rubrics & Decision Tables (`define_rubric`, `eval_decision`, `/decide` settle gate, `/check`) | **Closed** (`f4cb26a`) |
| **Phase 1 (mVp)** | [#1](https://github.com/ahoward/mush/issues/1) | Git-Native Triad Memory (`mush-memory` / `<project>-memory`, auto-commit, `log_episode`, rubric-gated `admit_memory`) | **Closed** (`d4d7d61`) |
| **Phase 2a** | [#6](https://github.com/ahoward/mush/issues/6) | **Rubric Tree + Clef System One Compiler + `rubric-author` skill** (`docs/rubric-compiler-and-fly.md`) | **Open** (spec Pass 1) |
| **Phase 2b** | [#7](https://github.com/ahoward/mush/issues/7) | **`/fly` Full-Auto Autopilot + Cockpit HUD** (depends on #6) | **Open** (spec Pass 1) |
| **Phase 2c** | [#8](https://github.com/ahoward/mush/issues/8) | **Storage Layer: Git + SQLite + R2** (canonical text vs derived FTS/vector `brane.db` vs binary blobs/screenshots) | **Open** (designing now) |
| **Phase 3a** | [#4](https://github.com/ahoward/mush/issues/4) | **Vim-Style Folding TUI** (last 10 turns color-blocked with stats, `zj`/`zk`/`za`/`zM`/`zR`) | **Open** (parked) |
| **Phase 3b** | [#5](https://github.com/ahoward/mush/issues/5) | **In-Process Web Transceiver + Multitasking + ChromeOS MV3 Driving Bridge** (`hono`/`ws`, zero build, WS reload, ChromeOS Chrome + Android Chrome PWA) | **Open** (parked) |
