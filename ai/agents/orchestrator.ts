import path from "node:path";
import { loadYamlFile, loadMarkdownDirectory } from "../core/configLoader.js";
import { DecisionEngine } from "../core/decisionEngine.js";
import { ExecutionEngine } from "../core/executionEngine.js";
import { GuardrailEngine } from "../core/guardrailEngine.js";
import { BuilderAgent } from "./builder.js";
import { PlannerAgent } from "./planner.js";
import { ReviewerAgent } from "./reviewer.js";
import { TesterAgent } from "./tester.js";
import type {
  AgentCatalog,
  BuilderOutput,
  BuilderWorkerState,
  DecisionMatch,
  OrchestrationEvent,
  OrchestrationSnapshot,
  OrchestrationState,
  OrchestratorOutput,
  OrchestratorRunHooks,
  PlanStep,
  TaskRequest,
  TesterOutput,
} from "../types.js";

export class OrchestratorAgent {
  private readonly configRoot: string;
  private readonly contextRoot: string;
  private readonly decisionRoot: string;
  private readonly agentsPath: string;
  private readonly guardrailsPath: string;
  private readonly decisionEngine: DecisionEngine;
  private readonly guardrailEngine: GuardrailEngine;
  private readonly executionEngine: ExecutionEngine;
  private readonly planner: PlannerAgent;
  private readonly builder: BuilderAgent;
  private readonly tester: TesterAgent;
  private readonly reviewer: ReviewerAgent;
  private contextDocuments: Record<string, string> = {};
  private agentCatalog?: AgentCatalog;
  private initialized = false;

  constructor(private readonly repositoryRoot: string) {
    this.configRoot = path.join(repositoryRoot, ".agents");
    this.contextRoot = path.join(this.configRoot, "context");
    this.decisionRoot = path.join(this.configRoot, "decision-tables");
    this.agentsPath = path.join(this.configRoot, "agents.yaml");
    this.guardrailsPath = path.join(this.configRoot, "guardrails.yaml");

    this.decisionEngine = new DecisionEngine(this.decisionRoot);
    this.guardrailEngine = new GuardrailEngine(this.guardrailsPath);
    this.executionEngine = new ExecutionEngine(repositoryRoot);
    this.planner = new PlannerAgent(this.decisionEngine);
    this.builder = new BuilderAgent(this.decisionEngine);
    this.tester = new TesterAgent(this.decisionEngine);
    this.reviewer = new ReviewerAgent(this.decisionEngine);
  }

  // The orchestrator owns retries, builder assignment, and re-planning so
  // specialist agents can stay deterministic and focused on one phase of work.
  async runTask(request: TaskRequest, hooks: OrchestratorRunHooks = {}): Promise<OrchestratorOutput> {
    await this.initialize();

    const normalizedRequest = normalizeRequest(request);
    const runId = hooks.runId ?? normalizedRequest.id;
    const startedAt = new Date().toISOString();
    const decisionLogStart = this.decisionEngine.getLogLength();
    const plan = await this.planner.createPlan(normalizedRequest, this.contextDocuments);
    const builderPool = this.createBuilderPool(plan);
    const planGuardrails = await this.guardrailEngine.validatePlan(plan, builderPool.length);

    if (!planGuardrails.allowed) {
      throw new Error(`Plan blocked by guardrails: ${planGuardrails.violations.map((violation) => violation.message).join("; ")}`);
    }

    const state: OrchestrationState = {
      request: normalizedRequest,
      status: "replanning",
      plan,
      history: [createEvent("plan", `Created plan with ${plan.steps.length} step(s).`)],
      builderPool,
      builderOutputs: [],
      testerOutputs: [],
      reviewerOutputs: [],
      completedStepIds: [],
      failedStepIds: [],
    };

    await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);

    const maxRetries = normalizedRequest.maxRetries ?? this.guardrailEngine.getMaxRetriesPerStep();

    while (hasPendingSteps(state.plan.steps)) {
      const batch = selectExecutionBatch(state.plan.steps, state.completedStepIds, state.builderPool);

      if (batch.length === 0) {
        state.status = "failed";
        state.history.push(createEvent("failure", "No schedulable builder steps remained. Check dependencies or ownership conflicts."));
        await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt, new Date().toISOString());
        return this.buildFinalOutput("failed", state);
      }

      const success = await this.executeBatch(batch, state, maxRetries, hooks, runId, decisionLogStart, startedAt);

      if (!success) {
        state.status = "failed";
        state.history.push(createEvent("failure", `Batch ${batch.map((step) => step.id).join(", ")} failed after exhausting retries.`, batch.map((step) => step.id)));
        await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt, new Date().toISOString());
        return this.buildFinalOutput("failed", state);
      }

    }

    state.status = "completed";
    state.history.push(createEvent("complete", "All steps completed successfully."));
    await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt, new Date().toISOString());
    return this.buildFinalOutput("completed", state);
  }

  private async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    this.agentCatalog = await loadYamlFile<AgentCatalog>(this.agentsPath);
    this.contextDocuments = await loadMarkdownDirectory(this.contextRoot);
    await this.decisionEngine.load();
    await this.guardrailEngine.load();
    validateAgentCatalog(this.agentCatalog);
    applyDefaultAgentSkills(this.agentCatalog);
    this.initialized = true;
  }

  private createBuilderPool(plan: { builderPoolTarget: number }): BuilderWorkerState[] {
    const builderDefinition = this.agentCatalog?.agents.builder;
    const configuredCapacity = builderDefinition?.max_instances ?? 1;
    const capacity = Math.min(
      configuredCapacity,
      this.guardrailEngine.getMaxParallelBuilders(),
      Math.max(1, plan.builderPoolTarget),
    );

    return Array.from({ length: capacity }, (_, index) => ({
      id: `builder-${index + 1}`,
      status: "idle",
      ownedPaths: [],
      completedStepIds: [],
    }));
  }

  private async executeBatch(
    batch: PlanStep[],
    state: OrchestrationState,
    maxRetries: number,
    hooks: OrchestratorRunHooks,
    runId: string,
    decisionLogStart: number,
    startedAt: string,
  ): Promise<boolean> {
    const assignments = assignBuilders(batch, state.builderPool);
    state.history.push(createEvent(
      "assign",
      `Assigned ${batch.length} builder step(s) to ${assignments.map((assignment) => assignment.worker.id).join(", ")}.`,
      batch.map((step) => step.id),
      assignments.map((assignment) => assignment.worker.id),
    ));

    batch.forEach((step) => {
      step.status = "in_progress";
    });
    await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);

    try {
      const builderOutputs = await Promise.all(
        assignments.map(({ step, worker }) =>
          this.builder.execute(step, state.request, this.contextDocuments, worker.id),
        ),
      );

      const buildGuardrails = await this.guardrailEngine.validateBuilderBatch(builderOutputs, batch);

      if (!buildGuardrails.allowed) {
        throw new Error(buildGuardrails.violations.map((violation) => violation.message).join("; "));
      }

      for (const output of builderOutputs) {
        await this.executionEngine.applyFileChanges(output.fileChanges, {
          cwd: state.request.targetDirectory,
          dryRun: state.request.executionMode !== "apply",
        });
      }

      state.builderOutputs.push(...builderOutputs);
      state.history.push(createEvent("build", `Applied builder batch for ${batch.map((step) => step.id).join(", ")}.`, batch.map((step) => step.id), assignments.map((assignment) => assignment.worker.id)));
      await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);

      const preparedTests = await this.tester.prepare(batch, state.request, builderOutputs, this.contextDocuments);
      const testGuardrails = await this.guardrailEngine.validateTesterOutput(preparedTests);

      if (!testGuardrails.allowed) {
        throw new Error(testGuardrails.violations.map((violation) => violation.message).join("; "));
      }

      await this.executionEngine.applyFileChanges(preparedTests.testFiles, {
        cwd: state.request.targetDirectory,
        dryRun: state.request.executionMode !== "apply",
      });

      const testResults = await this.executionEngine.runCommands(preparedTests.commands, {
        cwd: path.resolve(this.repositoryRoot, state.request.targetDirectory),
        dryRun: state.request.executionMode !== "apply",
      });

      const testerOutput = this.tester.finalize(preparedTests, testResults, state.request.executionMode);
      state.testerOutputs.push(testerOutput);
      state.history.push(createEvent("test", `Validated builder batch ${testerOutput.batchId} with status ${testerOutput.status}.`, batch.map((step) => step.id)));
      await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);

      const reviewerOutput = await this.reviewer.execute(
        batch,
        state.request,
        builderOutputs,
        testerOutput,
        this.contextDocuments,
      );
      const reviewGuardrails = await this.guardrailEngine.validateReviewerOutput(reviewerOutput);

      if (!reviewGuardrails.allowed) {
        throw new Error(reviewGuardrails.violations.map((violation) => violation.message).join("; "));
      }

      state.reviewerOutputs.push(reviewerOutput);
      state.history.push(createEvent("review", `Reviewer returned ${reviewerOutput.verdict} for batch ${reviewerOutput.batchId}.`, batch.map((step) => step.id)));
      await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);

      if (reviewerOutput.verdict === "approved" && testerOutput.status !== "failed") {
        for (const { step, worker } of assignments) {
          step.status = "completed";
          state.completedStepIds.push(step.id);
          completeAssignment(worker, step);
        }

        await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);
        return true;
      }

      throw new Error(buildFailureReason(reviewerOutput.findings, testerOutput));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const exhausted = await this.handleBatchFailure(batch, state, maxRetries, message, hooks, runId, decisionLogStart, startedAt);

      for (const { worker } of assignments) {
        resetWorker(worker);
      }

      await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);
      return !exhausted;
    } finally {
      for (const { worker } of assignments) {
        if (worker.status !== "idle") {
          resetWorker(worker);
        }
      }
    }
  }

  private async handleBatchFailure(
    batch: PlanStep[],
    state: OrchestrationState,
    maxRetries: number,
    failureReason: string,
    hooks: OrchestratorRunHooks,
    runId: string,
    decisionLogStart: number,
    startedAt: string,
  ): Promise<boolean> {
    const failedStepIds = batch.map((step) => step.id);
    state.failedStepIds.push(...failedStepIds);
    state.history.push(createEvent("failure", failureReason, failedStepIds));

    for (const step of batch) {
      step.retryCount += 1;
      step.status = "failed";
    }

    if (batch.some((step) => step.retryCount > maxRetries)) {
      await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);
      return true;
    }

    state.plan = await this.planner.replanForFailure(
      state.request,
      state.plan,
      failedStepIds,
      failureReason,
      this.contextDocuments,
    );

    for (const step of state.plan.steps) {
      if (failedStepIds.includes(step.id)) {
        step.status = "pending";
      }
    }

    state.status = "replanning";
    state.history.push(createEvent("replan", `Re-planned after failure in ${failedStepIds.join(", ")}.`, failedStepIds));
    await this.emitUpdate(hooks, runId, state, decisionLogStart, startedAt);
    return false;
  }

  private async emitUpdate(
    hooks: OrchestratorRunHooks,
    runId: string,
    state: OrchestrationState,
    decisionLogStart: number,
    startedAt: string,
    finishedAt?: string,
  ): Promise<void> {
    if (!hooks.onUpdate) {
      return;
    }

    const snapshot: OrchestrationSnapshot = {
      runId,
      state: cloneJson(state),
      appliedDecisions: cloneJson(collectAppliedDecisions(state)),
      decisionLog: this.decisionEngine.getLogSince(decisionLogStart),
      startedAt,
      updatedAt: new Date().toISOString(),
    };

    if (finishedAt) {
      snapshot.finishedAt = finishedAt;
    }

    await hooks.onUpdate(snapshot);
  }

  private buildFinalOutput(status: OrchestratorOutput["status"], state: OrchestrationState): OrchestratorOutput {
    return {
      agent: "orchestrator",
      status,
      state,
      appliedDecisions: collectAppliedDecisions(state),
    };
  }
}

function normalizeRequest(request: TaskRequest): TaskRequest {
  return {
    ...request,
    executionMode: request.executionMode ?? "dry_run",
  };
}

function createEvent(
  kind: OrchestrationEvent["kind"],
  message: string,
  stepIds?: string[],
  workerIds?: string[],
): OrchestrationEvent {
  const event: OrchestrationEvent = {
    timestamp: new Date().toISOString(),
    kind,
    message,
  };

  if (stepIds) {
    event.stepIds = stepIds;
  }

  if (workerIds) {
    event.workerIds = workerIds;
  }

  return event;
}

function validateAgentCatalog(catalog: AgentCatalog): void {
  const requiredAgents: Array<keyof AgentCatalog["agents"]> = [
    "planner",
    "builder",
    "reviewer",
    "tester",
    "orchestrator",
  ];

  for (const agentName of requiredAgents) {
    if (!catalog.agents[agentName]) {
      throw new Error(`Missing required agent definition: ${agentName}`);
    }
  }
}

const defaultAgentSkills: Record<keyof AgentCatalog["agents"], string[]> = {
  planner: [
    "task-intake",
    "scope-decomposition",
    "dependency-mapping",
    "file-ownership-planning",
    "parallel-work-planning",
    "decision-table-selection",
    "guardrail-aware-planning",
    "retry-and-replanning",
    "checkpoint-design",
    "risk-classification",
    "context-synthesis",
    "acceptance-criteria-definition",
  ],
  builder: [
    "owned-path-implementation",
    "diff-construction",
    "typescript-node-development",
    "rest-api-implementation",
    "http-routing",
    "input-validation",
    "error-response-design",
    "package-configuration",
    "incremental-refactoring",
    "security-conscious-coding",
    "command-proposal",
    "context-driven-generation",
    "integration-boundary-management",
    "dry-run-safe-output",
  ],
  reviewer: [
    "code-review",
    "architecture-conformance",
    "decision-traceability-review",
    "guardrail-compliance-review",
    "api-contract-review",
    "security-review",
    "test-coverage-review",
    "regression-risk-review",
    "ownership-boundary-review",
    "maintainability-review",
    "failure-analysis",
    "release-readiness-review",
  ],
  tester: [
    "test-planning",
    "node-test-development",
    "api-behavior-testing",
    "happy-path-validation",
    "negative-path-validation",
    "command-selection",
    "test-fixture-design",
    "runtime-smoke-testing",
    "validation-result-analysis",
    "dry-run-test-preparation",
    "regression-test-design",
    "security-behavior-testing",
  ],
  orchestrator: [
    "workflow-coordination",
    "agent-assignment",
    "parallel-builder-scheduling",
    "guardrail-enforcement",
    "state-management",
    "retry-coordination",
    "failure-routing",
    "decision-log-aggregation",
    "execution-mode-control",
    "run-observability",
    "snapshot-emission",
    "completion-gating",
    "operator-feedback-loop",
  ],
};

function applyDefaultAgentSkills(catalog: AgentCatalog): void {
  for (const [agentName, skills] of Object.entries(defaultAgentSkills)) {
    const agent = catalog.agents[agentName as keyof AgentCatalog["agents"]];
    const configuredSkills = agent.skills ?? [];
    agent.skills = [...new Set([...configuredSkills, ...skills])];
  }
}

function hasPendingSteps(steps: PlanStep[]): boolean {
  return steps.some((step) => step.status !== "completed");
}

function selectExecutionBatch(
  steps: PlanStep[],
  completedStepIds: string[],
  builderPool: BuilderWorkerState[],
): PlanStep[] {
  const completed = new Set(completedStepIds);
  const idleWorkers = builderPool.filter((worker) => worker.status === "idle");
  const ready = steps.filter((step) =>
    step.status !== "completed" &&
    step.dependsOn.every((dependency) => completed.has(dependency)),
  );

  if (ready.length === 0 || idleWorkers.length === 0) {
    return [];
  }

  const batch: PlanStep[] = [];
  const ownedPaths: string[] = [];

  for (const step of ready) {
    if (batch.length === idleWorkers.length) {
      break;
    }

    if (batch.length === 0) {
      batch.push(step);
      ownedPaths.push(...step.ownedPaths);
      continue;
    }

    if (!step.parallelizable || batch.some((current) => !current.parallelizable)) {
      continue;
    }

    const overlaps = step.ownedPaths.some((candidatePath) =>
      ownedPaths.some((existingPath) => pathOverlaps(candidatePath, existingPath)),
    );

    if (!overlaps) {
      batch.push(step);
      ownedPaths.push(...step.ownedPaths);
    }
  }

  return batch;
}

function assignBuilders(batch: PlanStep[], builderPool: BuilderWorkerState[]): Array<{ step: PlanStep; worker: BuilderWorkerState }> {
  const idleWorkers = builderPool.filter((worker) => worker.status === "idle");

  return batch.map((step, index) => {
    const worker = idleWorkers[index];

    if (!worker) {
      throw new Error("Insufficient idle builders for the selected batch.");
    }

    worker.status = "assigned";
    worker.ownedPaths = [...step.ownedPaths];
    worker.activeStepId = step.id;
    step.assignedBuilderId = worker.id;

    return { step, worker };
  });
}

function completeAssignment(worker: BuilderWorkerState, step: PlanStep): void {
  worker.completedStepIds.push(step.id);
  resetWorker(worker);
}

function resetWorker(worker: BuilderWorkerState): void {
  worker.status = "idle";
  worker.ownedPaths = [];
  worker.activeStepId = undefined;
}

function buildFailureReason(findings: string[], testerOutput: TesterOutput): string {
  if (testerOutput.status === "failed") {
    return "Test execution failed.";
  }

  if (findings.length > 0) {
    return findings.join("; ");
  }

  return "Reviewer requested changes.";
}

function collectAppliedDecisions(state: OrchestrationState): DecisionMatch[] {
  const decisions = [
    ...state.plan.decisions,
    ...state.builderOutputs.flatMap((output) => output.decisions),
    ...state.testerOutputs.flatMap((output) => output.decisions),
    ...state.reviewerOutputs.flatMap((output) => output.decisions),
  ];

  const deduped = new Map<string, DecisionMatch>();

  for (const decision of decisions) {
    deduped.set(decision.id, decision);
  }

  return [...deduped.values()];
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function pathOverlaps(left: string, right: string): boolean {
  const normalizedLeft = left.replaceAll(path.sep, "/");
  const normalizedRight = right.replaceAll(path.sep, "/");

  return (
    normalizedLeft === normalizedRight ||
    normalizedLeft.startsWith(`${normalizedRight}/`) ||
    normalizedRight.startsWith(`${normalizedLeft}/`)
  );
}
