# verify

"Verify from where it matters, not where it's easy." Ask: what would make this check pass even if I'm wrong?

## Facts

| fact | values | question |
| --- | --- | --- |
| ran_real_path | yes, no | Did the check exercise the actual runtime/config/path the operator hits (not a stub or wrong env)? |
| can_pass_wrong | yes, no | Could this check still pass if the underlying bug or missing wiring were still broken? |
| observed_output | yes, no | Did you inspect the real command exit code and output directly? |

## Decision: gate
hit: first

| observed_output | ran_real_path | can_pass_wrong | → status |
| --- | --- | --- | --- |
| no | - | - | unverified |
| yes | no | - | reverify |
| yes | yes | yes | reverify |
| yes | yes | no | verified |
