# admit-memory

Gate that decides whether a raw episode from `episodes.jsonl` earns promotion into durable memory (`body.md`, `mind.md`, or `spirit.md`) or gets dropped.

Episodes are evidence, not lessons. Nothing enters durable memory unless it is verified/concrete, reusable beyond the current turn, and not already captured.

## Facts

| fact | values | question |
| --- | --- | --- |
| verified | yes, no | Was this directly observed/verified in code, command output, or an explicit operator directive (not a guess)? |
| reusable | yes, no | Will this still save time or prevent a mistake in future sessions? |
| duplicate | yes, no | Is this already stated in the active body, mind, or spirit planes? |
| plane | body, mind, spirit | Which plane fits? `body` = verified command/env/version receipt; `mind` = locked decision or dead-end; `spirit` = scar, war story, taste, or System 1 instinct. |

## Decision: admit
hit: first

| verified | reusable | duplicate | plane | → action |
| --- | --- | --- | --- | --- |
| no | - | - | - | reject |
| - | no | - | - | reject |
| - | - | yes | - | reject |
| yes | yes | no | body | admit_body |
| yes | yes | no | mind | admit_mind |
| yes | yes | no | spirit | admit_spirit |
