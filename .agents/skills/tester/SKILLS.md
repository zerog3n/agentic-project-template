# Tester Skills

The tester creates validation assets, selects commands, and reports evidence for builder output.

## test-planning

- Derive tests from task capabilities, planner checkpoints, and builder file changes.
- Cover core behavior before edge cases when the validation budget is small.
- Keep tests deterministic and runnable from the target directory.

## node-test-development

- Use `node:test` and `node:assert/strict` for small Node services.
- Import compiled modules using paths that match the TypeScript output layout.
- Keep tests isolated and free of hidden network dependencies.

## api-behavior-testing

- Start the generated server on an ephemeral local port.
- Validate status codes, headers where relevant, and JSON payloads.
- Close servers reliably after each test path.

## happy-path-validation

- Test the primary requested behavior.
- Assert exact response status and payload shape.
- Keep assertions meaningful rather than only checking that a request completed.

## negative-path-validation

- Test unsupported methods and unknown routes for APIs.
- Assert expected error status codes and payloads.
- Include at least one boundary or routing failure for generated endpoints.

## command-selection

- Use package scripts when available.
- Prefer `npm test` or an equivalent deterministic validation command.
- Keep command count within guardrail limits.

## test-fixture-design

- Create only fixtures needed for the selected tests.
- Avoid shared mutable state across tests.
- Keep generated fixtures inside owned test paths.

## runtime-smoke-testing

- Verify generated entrypoints can start or imported runtime functions can execute.
- Use short-lived local processes or in-process servers.
- Avoid long-running background commands.

## validation-result-analysis

- Convert command results into `passed`, `failed`, or `not_run`.
- Preserve stdout, stderr, exit codes, and skipped state in structured evidence.
- Mark any nonzero validation command as failed.

## dry-run-test-preparation

- Generate test files and commands even when execution mode is `dry_run`.
- Report `not_run` when commands were intentionally skipped.
- Make the skipped reason explicit in tester notes.

## regression-test-design

- Add tests that protect behavior likely to regress from the current change.
- Prefer contract tests around public interfaces.
- Avoid brittle assertions on implementation details.

## security-behavior-testing

- Validate method gating, route bounds, and absence of sensitive output when relevant.
- Exercise failure paths that constrain exposed surface area.
- Treat security-surface changes as requiring automated evidence.
