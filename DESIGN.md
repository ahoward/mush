# Mush — Design Doc (Pass 3)

> **tl;dr;** Mush is a single-operator Pi (`pi.dev`) harness distilling three years of gen-AI work (`ima`, `ro`, `me`, `brane`, `mother`, `joust`, `metaskills`, `offload`, `xenv`) into one zero-dependency, git-native machine. Zero external deps beyond `@earendil-works/pi-coding-agent` and Node stdlib. Sharp knife over nanny guardrails; agility and recoverability over ceremony; green/yellow/red limits everywhere; dedicated git data repo (`mush-memory` / `<project>-memory`) so code repos stay spotless.

**Status:** Pass 3 — mVp fully locked and tracked in GitHub Issues (#1, #2, #3).

---

## 0. Non-Negotiables

1. **Built for one operator (`ahoward`).** No multi-tenant abstractions, no compat baggage, no enterprise settings panels.
2. **Zero external dependencies.** Only `@earendil-works/pi-coding-agent` (Pi) + Node built-ins (`node:fs`, `node:path`, `node:child_process`, `node:crypto`) + `git`.
3. **Simple beats clever.** Plain text in git, readable and editable in Vim, small enough to hold in one sitting.
4. **Sharp knife, not neutered guardrails.** Focus on agility and recoverability (git), not regex nanny blocks or redaction ceremony. Remove `guard-secrets.ts`.
5. **Green / Yellow / Red everywhere.** Every limit and subsystem state has three levels: **green** (nominal), **yellow** (soft limit / warning / needs operator choice), **red** (hard limit / broken / blocked until resolved).
6. **Drive all blames into git.** No hidden machine-local dotdir mystery state.
7. **Self-modifying & self-improving.** Mush edits its own files (`/reload` activates live) and auto-logs experiences into `.mush/episodes.jsonl` so it learns across sessions.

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

## 6. Build Order

1. **mVp (Now):**
   - **#3** Drop `guard-secrets.ts` + build `extensions/xenv.ts` (unblocks agility immediately)
   - **#2** Build `extensions/rubrics.ts` + `rubrics/admit-memory.md`, `finding.md`, `verify.md`
   - **#1** Build `extensions/memory.ts` wired to `admit-memory.md` + seed `mush/.mush/`
2. **Phase 2 (Spec in progress):** Rubric Tree + Clef System One Compiler + `rubric-author` skill + `/fly` full-auto autopilot — see **[docs/rubric-compiler-and-fly.md](./docs/rubric-compiler-and-fly.md)**; parked UI/transceiver work in [#4](https://github.com/ahoward/mush/issues/4) (Vim-folding TUI) and [#5](https://github.com/ahoward/mush/issues/5) (in-process web server).
3. **Phase 3:** Next-gen Brane (`body.db` / `mind.db` / `spirit.db`) indexing & merging `.mush/` directories across all repos.
