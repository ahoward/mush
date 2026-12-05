# finding

Concrete defect rubric for code and architecture reviews. Style preferences and "could be cleaner" are not findings.

## Facts

| fact | values | question |
| --- | --- | --- |
| concrete_failure | yes, no | Does a specific input or state cause a concrete wrong result, crash, leak, or corruption? |
| cited | yes, no | Does the claim cite a real file and line read directly from disk? |
| already_guarded | yes, no | Does a nearby guard, caller, lock, or schema constraint already prevent the failure? |
| impact | critical, edge, minor | `critical` = data loss, security hole, crash on normal path; `edge` = wrong behavior on a plausible edge or bad recovery; `minor` = unlikely or harmless. |

## Decision: verdict
hit: first

| concrete_failure | cited | already_guarded | → verdict |
| --- | --- | --- | --- |
| no | - | - | drop |
| - | no | - | drop |
| - | - | yes | drop |
| yes | yes | no | hold |

## Decision: severity
hit: first

| impact | → severity |
| --- | --- |
| critical | high |
| edge | medium |
| minor | low |
