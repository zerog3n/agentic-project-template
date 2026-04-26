You are an expert software architect and AI systems engineer.

Your task is to create a complete, production-ready "agentic development system" inside this repository.

This system must allow multiple AI agents to collaborate to build full applications using:

- defined roles (agents)
- decision tables (deterministic reasoning)
- guardrails (safety + constraints)
- orchestration loops (task execution flow)

---

## 🎯 GOAL

Create a reusable system inside this repository that enables:

- multi-agent software development
- rule-based decision making (not guesswork)
- safe, constrained code generation
- iterative build → test → review loops

---

## 📁 REQUIRED STRUCTURE

Create the following folder structure:

/.agents/
agents.yaml
guardrails.yaml
decision-tables/
architecture.yaml
api-design.yaml
testing.yaml
security.yaml
playbooks/
build-feature.md
fix-bug.md
refactor.md
context/
product.md
constraints.md
tech-stack.md

/ai/agents/
planner.ts
builder.ts
reviewer.ts
tester.ts
orchestrator.ts

/ai/core/
decisionEngine.ts
guardrailEngine.ts
executionEngine.ts

/ai/dashboard/
(web dashboard code for observability, operator controls, and integration management lives here)

/src/
(actual project or generated application code lives here)

The repository layout must keep the agentic framework in `ai/`, place dashboard and operator UI code in `ai/dashboard/`, and reserve `src/` for the concrete application being built by that framework.

---

## 🤖 AGENT DEFINITIONS

Create agents.yaml defining:

- planner → breaks tasks into steps
- builder → writes/modifies code
- reviewer → validates correctness + quality
- tester → generates and runs tests
- orchestrator → coordinates workflow

Each agent must:

- have a clear role
- have allowed tools
- produce structured output (JSON)

---

## 🧭 DECISION TABLE SYSTEM

Implement decision tables as YAML rules:

Each rule must include:

- condition
- action

Example:

- if new_feature && requires_persistence → reuse existing DB

Create a decisionEngine that:

- loads YAML rules
- evaluates conditions
- returns selected actions
- logs which rule was applied

Agents MUST reference decision tables when making decisions.

---

## 🛡️ GUARDRAILS SYSTEM

Create guardrails.yaml defining:

- forbidden actions
- required practices
- operational limits (files changed, etc.)

Implement guardrailEngine that:

- validates all agent outputs
- blocks unsafe or invalid actions
- enforces limits before execution

---

## 🔁 ORCHESTRATION ENGINE

Implement orchestrator logic:

Flow:

1. planner creates plan
2. orchestrator assigns steps
3. builder executes
4. tester validates
5. reviewer checks quality

Loop until:

- success OR
- max retries reached

System must support:

- step retry
- re-planning on failure
- structured state tracking

---

## ⚙️ EXECUTION ENGINE

Create executionEngine that:

- applies file changes (diff-based)
- runs tests
- captures output
- feeds results back into loop

## 🖥️ DASHBOARD + INTEGRATIONS

The running system must expose a web dashboard under `ai/dashboard/` that allows an operator to:

- inspect plans, orchestration history, builder/tester/reviewer outputs, and decision traces
- observe runs while they are in progress
- configure external integrations such as Slack or generic webhooks
- support remote messaging workflows through integration adapters

---

## 📜 PLAYBOOKS

Create markdown playbooks for:

1. build-feature
2. fix-bug
3. refactor

Each playbook must define:

- sequence of agents
- expected inputs/outputs
- decision points

---

## 🧠 CONTEXT FILES

Create context files describing:

- product goals
- constraints
- tech stack

Agents must read these before acting.

---

## 📦 OUTPUT REQUIREMENTS

You must:

1. Create all files listed above
2. Implement working TypeScript code for:
    - agents
    - engines

3. Use clean, production-quality patterns
4. Keep code modular and extensible
5. Include comments explaining architecture

---

## ⚠️ STRICT RULES

- Do NOT invent new frameworks
- Prefer simple, maintainable design
- Prefer `yarn` commands over `npm` commands where both are viable
- Use `yarn build` for verification when a build step is required
- Never break out of the top-level project directory; all reads, writes, and command execution must remain within the current working directory
- Follow repository conventions if they exist
- Do NOT modify unrelated files
- Keep changes minimal but complete

---

## 🧪 FINAL STEP

After implementation:

- provide a sample run:
  "build a simple REST API with one endpoint"

Show:

- planner output
- decision rules applied
- final generated code

---

## 🧠 BEHAVIOUR

- Think step-by-step
- Be deterministic
- Always justify decisions via decision tables
- Prefer clarity over cleverness

---

Now begin building the system.
