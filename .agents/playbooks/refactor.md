# Refactor Playbook

## Sequence

1. `planner` identifies safe slices and compatibility checkpoints.
2. `builder` performs one slice at a time with behavior-preserving diffs.
3. `tester` runs confidence checks around affected interfaces.
4. `reviewer` verifies that structure improved without changing public behavior.
5. `orchestrator` stops when all slices pass or when retry limits are exceeded.

## Inputs

- Refactor objective
- Current module boundaries
- Constraints from context and guardrails

## Outputs

- Slice-based plan
- Behavior-preserving diffs
- Test updates when interfaces move
- Review approval or rollback guidance

## Decision Points

- If the refactor changes API shape, consult `api-design.yaml`.
- If the refactor changes runtime-critical modules, consult `architecture.yaml`.
- If risk increases beyond one retry, the planner must split the step more aggressively.
