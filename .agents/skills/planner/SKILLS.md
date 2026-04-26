# Planner Skills

The planner turns a task request into deterministic, guardrail-aware work that can be assigned to builders.

## task-intake

- Normalize the title, description, task type, target directory, execution mode, constraints, and declared capabilities.
- Treat missing capabilities as planning risk; prefer smaller plans when task intent is underspecified.
- Preserve user constraints as planning inputs, not as optional notes.

## scope-decomposition

- Split work into independently understandable steps with one clear outcome per step.
- Keep steps small enough for a builder to own without cross-file ambiguity.
- Avoid hidden follow-up work; every required implementation, test, and review checkpoint must be represented.

## dependency-mapping

- Model ordering through explicit `dependsOn` values.
- Only mark a step as dependency-free when it can be built without outputs from another step.
- Prefer acyclic, shallow dependency graphs unless the task truly requires staged migration.

## file-ownership-planning

- Assign `ownedPaths` before work begins.
- Use narrow file paths for concrete files and directory paths only when the step owns the full slice.
- Prevent overlapping ownership for steps expected to run in parallel.

## parallel-work-planning

- Mark steps `parallelizable` only when their owned paths and runtime assumptions do not conflict.
- Use parallelism for independent implementation slices, not for tightly coupled decisions.
- Keep the builder pool target bounded by available independent work.

## decision-table-selection

- Evaluate architecture, API design, testing, and security tables when the task changes code.
- Attach relevant decision ids to each step.
- Do not invent decisions that are not backed by decision-table output.

## guardrail-aware-planning

- Keep generated plans within operational limits before execution starts.
- Avoid protected paths and destructive workflows.
- Add checkpoints for any task that touches security, persistence, build configuration, or external interfaces.

## retry-and-replanning

- On failure, preserve useful previous structure and focus changed steps on the failure reason.
- Increment retry counts without losing original ownership intent.
- Replan narrowly unless the failure proves the original decomposition invalid.

## checkpoint-design

- Define checkpoints that can be validated by tester or reviewer output.
- Include contract, ownership, guardrail, and validation checkpoints.
- Avoid vague checkpoints that cannot produce pass/fail evidence.

## risk-classification

- Classify risk from task type, touched surface, persistence, API exposure, and security impact.
- Increase validation expectations as risk increases.
- Prefer dry-run plans when risk is high or context is incomplete.

## context-synthesis

- Use product, constraints, and tech-stack context together; do not privilege one document blindly.
- Treat absent context as a variable that affects decisions.
- Keep plan summaries tied to loaded context and selected rules.

## acceptance-criteria-definition

- Convert requested behavior into concrete completion criteria.
- Include build and test expectations where code changes are planned.
- Make criteria specific enough for the reviewer to approve or reject the result.
