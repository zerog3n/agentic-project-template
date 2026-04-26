# Product Context

This repository hosts a reusable agentic development system for software delivery workflows.

The product goal is to let multiple agents plan, build, test, and review code changes with deterministic decision support instead of opaque intuition. The system must be understandable by engineers, auditable in CI, and safe enough to run against real repositories with bounded execution.

The repository layout is intentional: `ai/` contains the reusable agentic framework, while `src/` is reserved for the actual application code that agents generate or modify.

The system also needs an operator-facing dashboard in `ai/dashboard/` so engineers can inspect live runs, trace agent decisions, review orchestration history, and manage outbound integrations such as Slack or webhooks.
