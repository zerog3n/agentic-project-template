# Builder Skills

The builder produces bounded file changes for assigned paths while preserving deterministic decisions and guardrails.

## owned-path-implementation

- Only create, update, or delete files inside the assigned `ownedPaths`.
- Treat unowned dependencies as integration boundaries, not as permission to edit.
- Explain why each file change belongs to the assigned step.

## diff-construction

- Return structured `FileChange` objects with action, path, reason, and content.
- Keep changes minimal and complete for the step outcome.
- Avoid unrelated formatting, renames, or metadata churn.

## typescript-node-development

- Prefer strict TypeScript, ESM-compatible imports, and Node built-ins where the stack allows.
- Keep runtime code explicit and dependency-light for generated services.
- Use stable script names for build, start, and test commands.

## rest-api-implementation

- Implement versioned routes for API work.
- Separate route matching, request validation, response helpers, and server creation.
- Keep handlers deterministic and easy to test.

## http-routing

- Parse paths with `new URL(request.url ?? "/", "http://localhost")`.
- Match exact route paths before invoking handlers.
- Return explicit 404 responses for unknown routes.

## input-validation

- Validate method and path before processing.
- Reject unsupported methods with 405 responses.
- Keep response shapes explicit and typed.

## error-response-design

- Return JSON error payloads with stable keys.
- Use appropriate HTTP status codes for method and routing failures.
- Avoid exposing stack traces, environment values, or secrets in responses.

## package-configuration

- Generate package scripts that support build, start, and test.
- Keep TypeScript configuration aligned with the generated file layout.
- Avoid dependencies unless a decision rule or task requirement justifies them.

## incremental-refactoring

- Preserve existing contracts when refactoring.
- Make one behavior-preserving improvement per assigned slice.
- Avoid mixing refactor work with unrelated feature expansion.

## security-conscious-coding

- Do not hard-code credentials or sensitive configuration.
- Bind generated local servers to `127.0.0.1` unless context says otherwise.
- Keep request handling explicit and bounded.

## command-proposal

- Propose only commands needed to validate the generated changes.
- Prefer deterministic commands already defined in package scripts.
- Do not propose destructive commands.

## context-driven-generation

- Reflect loaded product, constraints, and tech-stack context in implementation choices.
- Prefer established repository patterns over new abstractions.
- Note relevant context documents in builder output.

## integration-boundary-management

- Keep entrypoints, reusable runtime functions, and tests importable across generated files.
- Avoid circular imports.
- Make public module contracts clear enough for tester and reviewer agents.

## dry-run-safe-output

- Produce complete file changes even when execution mode is `dry_run`.
- Do not assume generated files already exist unless they are in previous builder outputs.
- Keep notes clear about what would be applied.
