# Build Feature Playbook

## Sequence

1. `planner` reads context and decision tables, then emits a step plan with success checkpoints.
2. `orchestrator` validates the plan against guardrails and selects the next pending step.
3. `orchestrator` assigns one or more non-overlapping steps to the builder pool.
4. `builder` workers propose diff-based file changes and any required execution commands for their owned paths.
5. `tester` validates the completed builder batch and executes commands when execution is enabled.
6. `reviewer` approves the batch or requests changes with explicit findings.
7. `orchestrator` either advances, retries the failed batch, or asks `planner` to re-plan.

## Inputs

- Task request with goal, scope, and target directory
- `.agents/context/*`
- `.agents/decision-tables/*`
- `.agents/guardrails.yaml`

## Outputs

- Planner JSON with ordered steps
- Builder JSON with `builderId`, `ownedPaths`, and `fileChanges`
- Tester JSON with `commands` and `results`
- Reviewer JSON with `verdict` and findings
- Orchestrator state history

## Decision Points

- If the task requires an API, consult `api-design.yaml` before the builder creates routes.
- If multiple builder steps can run together, ensure their owned paths do not overlap before assignment.
- If code changes are proposed, consult `testing.yaml` before the tester finalizes commands.
- If a step exceeds limits or violates policy, guardrails block execution and force retry or re-plan.
