# Reviewer Skills

The reviewer validates correctness, quality, decision traceability, and readiness before a batch is accepted.

## code-review

- Lead with concrete defects and behavioral risks.
- Check that file changes satisfy the assigned step rather than unrelated goals.
- Prefer actionable findings tied to specific generated files or outputs.

## architecture-conformance

- Verify implementation choices match architecture decision rules.
- Check that orchestration, runtime, tests, and dashboard concerns remain separated.
- Reject avoidable framework or dependency additions for small generated services.

## decision-traceability-review

- Confirm planner, builder, tester, and reviewer outputs cite relevant decision rules.
- Flag changes that contradict selected decisions.
- Treat missing decisions as a process defect when choices are material.

## guardrail-compliance-review

- Check protected paths, operational limits, command safety, and ownership boundaries.
- Reject destructive or unbounded commands.
- Confirm generated file changes remain within assigned owned paths.

## api-contract-review

- Verify route versioning, method handling, JSON response shapes, and status codes.
- Confirm exported functions support testing and reuse.
- Check that unknown routes and unsupported methods are handled explicitly.

## security-review

- Look for hard-coded secrets, overly broad binding, unvalidated inputs, and sensitive output.
- Confirm security decisions are applied in both happy and failure paths.
- Treat API exposure as a security surface even for simple examples.

## test-coverage-review

- Confirm tests cover primary behavior and relevant negative paths.
- Check that validation commands align with generated scripts.
- Flag missing automated evidence for code-changing tasks.

## regression-risk-review

- Identify behavior that could break existing contracts.
- Require focused tests for high-risk or externally visible changes.
- Keep risk notes specific enough for replanning.

## ownership-boundary-review

- Verify parallel builder slices did not overlap owned paths.
- Check that builder output does not rely on unowned implicit changes.
- Reject batches that create merge ambiguity.

## maintainability-review

- Prefer clear functions, typed payloads, and small modules.
- Flag unnecessary abstraction or duplication only when it creates real maintenance risk.
- Check generated code can be understood without hidden context.

## failure-analysis

- Convert findings and failed test results into a concise failure reason.
- Distinguish implementation defects from planning or validation defects.
- Provide enough detail for targeted replanning.

## release-readiness-review

- Approve only when implementation, validation assets, guardrails, and selected decisions align.
- Treat `dry_run` output as reviewable but not executed.
- Keep final verdict binary: `approved` or `changes_requested`.
