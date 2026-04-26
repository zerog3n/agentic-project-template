# Constraints

- Prefer simple Node.js and TypeScript primitives over framework-heavy abstractions.
- Decisions must be traceable to explicit rules in `.agents/decision-tables`.
- Agent outputs must be JSON-serializable and guardrail validated before execution.
- File changes and command execution must respect operational limits.
- The system must support dry runs so planning and review can happen without mutating a workspace.
- Keep repository boundaries clear: agentic orchestration code belongs in `ai/`, and project/application code belongs in `src/`.
- Dashboard code belongs in `ai/dashboard/` and should expose observability without creating a second orchestration model.
- Integration setup must avoid hard-coded secrets in repo files; prefer environment-variable references for tokens and webhook URLs.
- Prefer `yarn` commands over `npm` commands where both are viable; for example, use `yarn dashboard` instead of `npm run dashboard`.
- Verification should use `yarn build` where a build step is required.
- Never read from, write to, or execute within paths outside the top-level project directory represented by the current working directory.
