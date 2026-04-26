# Orchestrator Skills

The orchestrator coordinates the full loop from task intake through planning, building, testing, review, retry, and completion.

## workflow-coordination

- Initialize context, decision tables, guardrails, and agent catalog before running tasks.
- Keep planner, builder, tester, and reviewer responsibilities distinct.
- Emit state updates at meaningful workflow transitions.

## agent-assignment

- Assign builder work only after a validated plan exists.
- Track active step ids, owned paths, and completed step ids per worker.
- Reset workers after completion or failure.

## parallel-builder-scheduling

- Batch ready steps only when dependencies are complete and idle builders exist.
- Prevent overlapping path ownership inside the same batch.
- Respect configured builder capacity and guardrail parallelism limits.

## guardrail-enforcement

- Validate plans, builder batches, tester output, and reviewer output before accepting them.
- Stop workflow on guardrail violations.
- Surface violation messages in failure history.

## state-management

- Maintain a complete `OrchestrationState` with request, plan, history, workers, outputs, and step status.
- Clone snapshots before emitting external updates.
- Preserve decision logs from the start of each run.

## retry-coordination

- Apply retry limits per step.
- Replan failed batches when retries remain.
- Mark workflow failed when retry exhaustion is reached.

## failure-routing

- Convert exceptions, reviewer findings, and failed tests into workflow failure reasons.
- Route recoverable failures into replanning.
- Route unrecoverable failures into final failed state.

## decision-log-aggregation

- Collect decisions from planner, builder, tester, and reviewer outputs.
- Deduplicate decisions by id for final output.
- Preserve evaluation logs for observability.

## execution-mode-control

- Apply file changes and run commands only when execution mode permits it.
- Preserve dry-run outputs without performing external side effects.
- Pass execution mode consistently to execution and tester finalization.

## run-observability

- Record plan, assign, build, test, review, replan, failure, and complete events.
- Include relevant step and worker ids in history events.
- Keep messages concise and operator-readable.

## snapshot-emission

- Emit snapshots through hooks after meaningful state changes.
- Include started, updated, and finished timestamps.
- Avoid leaking mutable internal state through emitted snapshots.

## completion-gating

- Complete steps only after build, test preparation or execution, and review succeed.
- Require reviewer approval and no failed test status.
- Mark the overall run completed only when all planned steps are completed.

## operator-feedback-loop

- Keep run state suitable for dashboard display and integration messages.
- Preserve enough detail for a human operator to understand progress and failures.
- Make replanning and completion status explicit.
