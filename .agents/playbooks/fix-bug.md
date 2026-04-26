# Fix Bug Playbook

## Sequence

1. `planner` converts the defect into a reproduce → fix → validate sequence.
2. `builder` patches the smallest possible surface area.
3. `tester` adds a regression test before or alongside the fix.
4. `reviewer` checks for behavioral regressions and missing edge-case handling.
5. `orchestrator` retries once with additional context, then re-plans if the defect remains unresolved.

## Inputs

- Bug report or failing behavior summary
- Reproduction clues from logs, tests, or user report
- Existing code context and guardrails

## Outputs

- Root-cause oriented plan
- Minimal file diffs
- Regression test evidence
- Review findings or approval

## Decision Points

- If the bug touches security-sensitive code, consult `security.yaml` before applying changes.
- If the bug spans more than the file-change limit, the planner must split it into smaller steps.
- If tests fail after the fix, the orchestrator routes the failure back to planner with the captured evidence.
