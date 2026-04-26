# Tech Stack

- Runtime: Node.js
- Language: TypeScript
- Configuration: YAML
- File operations: `node:fs/promises`
- Process execution: `node:child_process`
- Tests for generated sample code: built-in `node:test`
- Dashboard runtime: built-in `node:http` with server-sent events and static browser assets

The stack intentionally stays minimal so the system can be embedded into existing repositories without forcing a large dependency graph.

Repository layout:
- `ai/` contains the framework implementation for agents, orchestration, decision engines, and guardrails.
- `ai/dashboard/` contains the operator dashboard and integration control plane.
- `src/` contains the target application code that the framework plans, builds, tests, and reviews.
