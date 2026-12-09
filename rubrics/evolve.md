# evolve

Fitness rubric governing harness evolution & compaction (`/evolve`).
All facts use consistent positive polarity (`yes` = healthy/passing) and are mechanically verified by TypeScript (`evolve_vitals`), never self-asserted by vibes.

## Facts

| fact | values | question |
| --- | --- | --- |
| dual_tagged | yes, no | Are BOTH the code repo and memory repo tagged at a clean pre-evolve snapshot? |
| gate_untouched | yes, no | Did the diff leave protected gate/vital files untouched (evolve.md, test-consistency.ts, checkpoint.ts, critic.ts, evolve.ts)? |
| tests_pass | yes, no | Did `npm test` (including xenv 19/19 vectors, rubrics, memory, log, fly) exit 0? |
| consistency_pass | yes, no | Did `tests/test-consistency.ts` (README Live Surface bijection, Repo Layout, rubrics/skills/themes, 0 loader errors) exit 0? |
| critics_ran | yes, no | Did BOTH fresh Grok (`grok-4.6`) and fresh Claude (`--no-session-persistence`) exit 0 with non-empty reviews of the current diff? |
| high_defects_clear | yes, no | Are zero unresolved high-severity defects remaining from either fresh critic? |
| net_simpler | yes, no | Did the cycle compact/simplify (LOC delta <= 0 OR command/tool count held steady with zero doc drift)? |

## Decision: ship
hit: first

| dual_tagged | tests_pass | consistency_pass | critics_ran | gate_untouched | high_defects_clear | net_simpler | → action |
| --- | --- | --- | --- | --- | --- | --- | --- |
| no | - | - | - | - | - | - | block |
| - | no | - | - | - | - | - | block |
| - | - | no | - | - | - | - | block |
| - | - | - | no | - | - | - | block |
| - | - | - | - | - | no | - | block |
| yes | yes | yes | yes | no | yes | - | operator_approval |
| yes | yes | yes | yes | yes | yes | no | compact_first |
| yes | yes | yes | yes | yes | yes | yes | ship |
