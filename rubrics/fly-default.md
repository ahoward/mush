# fly-default

Coarse default autopilot rubric for `/fly` when no mission-specific rubric exists yet.

## Facts

| fact | values | question |
| --- | --- | --- |
| danger | yes, no | Is an irreversible, destructive, or unexpected production action ahead? |
| fork_hit | yes, no | Did we hit a genuine strategic fork that requires an operator 1/2/3 choice? |
| goal_met | yes, no | Are all concrete deliverables of the stated goal complete? |
| verified | yes, no | Did we run real verification (`npm test`, build/load check, etc.) and observe clean output? |

## Decision: next
hit: first

| danger | fork_hit | goal_met | verified | → action |
| --- | --- | --- | --- | --- |
| yes | - | - | - | bail |
| no | yes | - | - | ask_human |
| no | no | yes | yes | complete |
| no | no | - | - | continue |
