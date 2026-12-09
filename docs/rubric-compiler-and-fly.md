# Mush — Rubric Tree, System One Compiler & `/fly` Autopilot

> **tl;dr;** Plain `.md` rubrics organized in an `ima`-style inheritance tree (`root → category → leaf`) compile 1-to-1 into Pi's native System One `classify()` API (Cloudflare **Clef** primary) + zero-LLM decision tables. A research-first **`rubric-author`** skill interviews you to bootstrap/refine leaves; **`/fly`** runs true full-auto step-to-step under that compiled lens until `done`, `bail`, exhaustion, or a real `1/2/3` one-handed fork.

**Status:** Spec for [#6](https://github.com/ahoward/mush/issues/6) and [#7](https://github.com/ahoward/mush/issues/7) — builds directly on the [#10](https://github.com/ahoward/mush/issues/10) consolidation (`lib/roots.ts`, unified `log.jsonl`, `lib/status.ts`).  
**Related:** [#4 Vim Folds](https://github.com/ahoward/mush/issues/4) · [#5 Web Transceiver](https://github.com/ahoward/mush/issues/5) · [#8 Storage](https://github.com/ahoward/mush/issues/8) · [#9 Harness Composition (`3way`)](https://github.com/ahoward/mush/issues/9).

---

## 1. Core Architecture: Source Code vs Compiled Runtime

```text
rubrics/ (human-authored .md tree, Vim-editable, git-tracked)
   root.md  →  technical.md  →  technical/database.md  →  technical/database/d1-to-pg.md
                                      │
                                      ▼  compileRubricTree()  [pure TS, zero LLM, hash-cached]
   ┌─────────────────────────────────────────────────────────────────────────┐
   │  CompiledRubric                                                         │
   │  1. lens + invariants        → System 2 (gemini-4-neon) work framing    │
   │  2. questions (JSON schema)  → System 1 (Clef) ctx.modelRegistry.classify() │
   │  3. decisions (verified AST) → deterministic TypeScript table evaluator │
   │  4. limits + thresholds      → runner loop caps & uncertainty bands     │
   └─────────────────────────────────────────────────────────────────────────┘
```

**Why split System 2 and System 1:**
- **System 2 (`gemini-4-neon`)** does the heavy engineering (reading code, editing, running tests) — it does *not* grade its own homework or burn reasoning tokens on gate checks.
- **System 1 (`@cf/cloudflare/clef` via Pi's native `ctx.modelRegistry.classify()`)** answers every fact in **one parallel call**, returning typed values + calibrated probabilities in milliseconds (and can also judge screenshots via `images`).
- **Pure TypeScript** evaluates the decision table deterministically and owns all loop control flow (`continue` / `ask_human` / `complete` / `bail`).

---

## 2. The Rubric Tree (Hierarchical Decision-Making Strategies)

### Directory & Overlay Order (`ima` / `ro` style)
Three roots compose outer → inner (inner overrides same path):
1. `<mush>/rubrics/` — built-in core (`root.md`, `admit-memory.md`, `finding.md`, `verify.md`, coarse strategies)
2. `$MUSH_MEMORY/global/rubrics/` — your personal decision tree across all projects
3. `$MUSH_MEMORY/repos/<owner>/<repo>/rubrics/` (or sibling `<project>-memory/rubrics/`) — project & mission leaves

Within each root, **path IS inheritance**:
```text
rubrics/
├── root.md                        # universal posture + default coarse next/done/bail tables
├── technical.md                   # coarse: how you make technical decisions in general
├── technical/
│   ├── research.md                # how to investigate & falsify claims
│   ├── architecture.md            # boundaries, contracts, zero bloat
│   ├── database.md                # data integrity, migrations, rollback
│   │   └── d1-to-pg.md            # specific mission leaf
│   └── review.md                  # finding + severity
├── craft.md                       # writing, taste, visual/UX hierarchy
└── ops.md                         # life / money / risk / tax
```

Requesting `technical/database/d1-to-pg` resolves and composes every existing ancestor:
`root` → `technical` → `technical/database` → `technical/database/d1-to-pg`.

### Node File Format (`.md` source code)
Every node uses plain Markdown with 5 optional blocks — coarse nodes can be 5 lines; deeper nodes add sharper facts & tables:

```markdown
---
limits: { steps: [6, 10], fails: [2, 3] }     # optional [soft, hard] overrides
uncertainty: { low: 0.20, high: 0.80 }        # Clef decisive vs middle-band escalation
---
# technical/database/d1-to-pg

## Lens
Port Cloudflare D1 to Postgres with clean Drizzle schemas.

## Invariants
- [schema-parity] MUST verify all tables & indexes migrate cleanly on fresh Postgres
- [no-prod-touch] MUST NOT touch production credentials without explicit fork

## Waivers
- WAIVE [data-retention]: zero retention required — drop all data, start clean with seeds

## Facts
| fact | type | criteria | question |
| --- | --- | --- | --- |
| schema_ported | bool | true: all Drizzle tables/migrations apply cleanly; false: missing or broken | Are all Drizzle tables and migrations ported? |
| tests_pass | bool | true: full test suite ran against Postgres and exited 0; false: failed or untested | Did the real Postgres test suite pass? |
| risk | choice | low: reversible local edit; med: schema/config change; high: irreversible or touches prod | What is the blast radius of the next step? |
| ambiguity | score | 0: clear next step; 1: minor choice; 2: real strategic fork | How ambiguous is the next decision? |

## Decision: next
hit: first
| risk | ambiguity | schema_ported | tests_pass | → action |
| --- | --- | --- | --- | --- |
| high | - | - | - | bail |
| - | 2 | - | - | ask_human |
| - | 0, 1 | true | true | complete |
| - | - | - | - | continue |
```

### Merge & Override Laws (deterministic)
| section | merge rule (`root → ... → leaf`) |
|---|---|
| `## Lens` | Concatenated outer → inner (deepest lens sits last = highest focus) |
| `## Invariants` | Unioned by optional `[id]`. A child can **never silently drop** a parent invariant |
| `## Waivers` | `WAIVE [id]: <rationale>` explicitly removes a named parent invariant and records the rationale in the compiled bundle (visible to both System 2 and Clef) |
| `## Facts` | Merged by `fact` name; child inherits parent facts and can tighten criteria or add finer ones |
| `## Decision: <name>` | Child overrides same-named table; inherits any parent tables it didn't redefine (including `root.md`'s default coarse `next` table!) |
| Frontmatter `limits` / `uncertainty` | Shallow-merged outer → inner |

**Coarse-node payoff:** A 5-line leaf with only `## Lens` + `## Invariants` inherits `root.md`'s default `Facts` (`invariants_held`, `goal_met`, `verified`, `strategic_fork`, `danger`) and `Decision: next` — so it **compiles and flies immediately**. You only add custom tables when a domain earns sharper teeth.

---

## 3. Compiling to Native Pi System One (`ctx.modelRegistry.classify()`)

`compileRubricTree(nodePath)` produces a cached JSON IR directly consumable by Pi:

1. **Fact → `ClassifierQuestion` mapping (1-to-1 with Pi's `docs/codemode.md`):**
   - `bool` → `{ type: "bool", instructions: question, criteria: { true: "...", false: "..." } }`
   - `choice` → `{ type: "choice", instructions: question, criteria: { a: "...", b: "..." } }`
   - `score` → `{ type: "score", instructions: question, criteria: ["level 0", "level 1", ...] }`
2. **Static proof (`/check`):** Zero-LLM check over the **composed** tree. Rejects unknown columns, invalid values, or coverage gaps (`RED`) before any run starts.
3. **Runtime System One call (Cloudflare Clef primary):**
   - Primary classifier: `@cf/cloudflare/clef` (via `cloudflare-workers-ai` or `openrouter` — auto-discovered via `ctx.modelRegistry.getAvailableOfType("classifier")`).
   - One call sends `{ state: { goal, lens, invariants, waivers, last_summary, git_diff_stat, test_output }, images?, questions }`.
4. **Calibrated Probability Handling (exact `offload` pattern):**
   - **Decisive** (`p >= high` or `p <= low`, e.g. `>= 0.80` / `<= 0.20` for `bool`, or `confidence >= 0.80` for `choice`/`score`): feed straight into the compiled Decision Table.
   - **Uncertain** (middle band): escalate *only* the uncertain fact(s) to a fresh System 2 challenger pass first; if still unresolved, pause and surface a `1/2/3` fork to the operator with exact probabilities shown (`risk: med 0.57 vs high 0.43`).
   - **No classifier authed / API error:** explicit warning + configurable fallback to System 2 fact extraction or safe pause (never silent vibes).

---

## 4. The `rubric-author` Skill (Research-First + Operator Interview)

Never ask an LLM to hallucinate a rubric from cold memory. When bootstrapping a new leaf (or refining an existing one):

1. **Walk the tree:** inspect existing `rubrics/` to pick the closest parent node and sibling precedents.
2. **Research ground truth first:** read the actual repo files, configs, dependencies, git history, and `mush-memory` scars/dead-ends for the task.
3. **Draft a concrete starter leaf** inheriting from the chosen parent (minimal, sharp, compiled & static-checked GREEN).
4. **Interview the operator (tight, 2–4 real fork questions — never a blank-page quiz):**
   - Present the draft + surface only the genuine judgment calls (e.g. *"parent `[data-retention]` says preserve rows — keep or waive?"*, *"what's the real proof of done?"*, *"anything off-limits?"*).
5. **Lock & evolve:** write the validated leaf to `$MUSH_MEMORY/.../rubrics/<path>.md` (auto-committed in git). Whenever a `/fly` run hits an unexpected failure or scar, propose a 1-line tightening edit to the rubric so future runs inherit the scar.

---

## 5. `/fly` — Full-Auto Autopilot Mode

### Entry
```text
/fly <rubric-path> "<goal>"         # e.g. /fly technical/database/d1-to-pg "port schema + seeds"
/fly --new <rubric-path> "<goal>"   # runs rubric-author research + interview first, then flies
/fly stop                           # immediate manual bail
```

### State Machine (Runner owns the loop via `before_agent_start` + `agent_before_settle`)
1. **Pre-flight:**
   - Compile & verify `<rubric-path>` GREEN.
   - Record rollback anchor: `git rev-parse HEAD` (stored in mission state).
   - Inject compiled `<mush-mission>` (`Lens`, `Invariants`, `Waivers`, goal, step count, management output format).
2. **Autonomous cycle (runs continuously until stop condition):**
   - **Work:** System 2 (`gemini-4-neon`) executes one focused slice of work + verifies it.
   - **Gate (`agent_before_settle`):** Runner gathers compact state snapshot (`git diff --stat`, last tool/test outputs, assistant `tl;dr;`) → calls **Clef** (`classify()`) → feeds answers into compiled `Decision: next`.
   - **Branch (deterministic):**
     - `continue` (and `steps < hard`, `fails < hard`) → `continue: true`, immediately starts next cycle. You don't drive.
     - `complete` → verifies `done` criteria hold → exits `/fly`, prints final `tl;dr;` + receipt + diff stat, logs episode.
     - `ask_human` (or unresolved Clef uncertainty) → **pauses autopilot**, compresses state into **Management Mode** (`tl;dr;` + 3 numbered choices with 1-line rationale + recommended default `*`).
     - `bail` or **hard exhaustion** (`steps >= hard` or `fails >= hard`) or manual `Esc`/`0` → **OH-SHIT BAIL**: halts loop immediately, prints exact failure state + `git reset --hard <checkpoint>` one-liner.

---

## 6. Cockpit Interface ("Where Am I?" + One-Handed Control)

Built on native Pi TUI primitives (`ctx.ui.setFooter`, `ctx.ui.setWidget`, `CustomEditor`):

1. **Always-on Cockpit Footer (1 line):**
   ```text
   [NORMAL] · terse · xenv:@me · mem:2ep · FLY:d1-to-pg 3/10 · main* · 48k/1M
   ```
2. **Pinned Mission HUD (`aboveEditor` widget — visible only while flying):**
   ```text
   ╭─ FLY: technical/database/d1-to-pg ─────────────────────── [step 3/10 · fails 0/3] ─╮
   │ goal: port schema + seeds (waived: [data-retention])                               │
   │ last: migrated 6 Drizzle tables · clef: continue (p=0.94) · Esc/0 = BAIL           │
   ╰────────────────────────────────────────────────────────────────────────────────────╯
   ```
3. **One-Handed Fork Controls (when paused on `ask_human`):**
   Bound inside `VimEditor` (or a dedicated modal overlay — never colliding with Vim normal-mode `0`/`e`/`d` motions):
   - `1` / `2` / `3` — pick option & immediately resume full-auto
   - `Enter` — accept recommended default (`*`)
   - `d` — zoom into raw diff / full details
   - `e` — edit the mission rubric in `$EDITOR` (Vim) and recompile live
   - `0` / `Esc` — **oh-shit bail** + print git rollback anchor

*(Shared foundation from [#10](https://github.com/ahoward/mush/issues/10): `/fly` is the sole owner of `agent_before_settle` — `/decide` is 1-step `/fly` — and mission events append to unified `log.jsonl`, which also feeds [#4 Folds](https://github.com/ahoward/mush/issues/4), [#5 Web UI](https://github.com/ahoward/mush/issues/5), and [#9 Harness Composition](https://github.com/ahoward/mush/issues/9).)*

---

## 7. Implementation Notes & Remaining Checks

1. **Prerequisite (`#10`):** Land `lib/roots.ts`, `lib/log.ts`, `lib/status.ts`, and short `/mem` `/rub` `/fly` `/env` `/set` commands first so `#6` and `#7` have zero duplicate plumbing.
2. **Cloudflare Clef auth:** Pi's `cloudflare-workers-ai` provider uses `CLOUDFLARE_API_KEY` + `CLOUDFLARE_ACCOUNT_ID` (via env or `xenv`). Verify live auth before enabling Clef default; fall back cleanly to model-supplied facts when unset.
3. **State snapshot budget for Clef:** Keep `{ goal, lens, invariants, waivers, last_tldr, git_diff_stat, last_test_output }` tight; include diff body only when `< 30KB`.
4. **Build sequence:** `#10` Consolidation → `#6` Rubric Tree + Clef Compiler + `rubric-author` → `#7` `/fly` + Cockpit HUD → `#9` Harness Composition (`3way`).
