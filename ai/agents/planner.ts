import type { DecisionEngine } from "../core/decisionEngine.js";
import type {
  DecisionMatch,
  DecisionVariables,
  PlanStep,
  PlannerOutput,
  TaskRequest,
} from "../types.js";

export class PlannerAgent {
  constructor(private readonly decisionEngine: DecisionEngine) {}

  async createPlan(request: TaskRequest, contextDocuments: Record<string, string>): Promise<PlannerOutput> {
    const variables = buildDecisionVariables(request, contextDocuments);
    const decisions = await this.decisionEngine.evaluate(
      ["architecture", "api-design", "testing", "security"],
      variables,
    );

    const steps = createStepsForRequest(request, decisions);
    const checkpoints = createCheckpoints(request);

    return {
      agent: "planner",
      summary: `Deliver ${request.title} with deterministic decisions, explicit file ownership, and validation checkpoints.`,
      steps,
      decisions,
      checkpoints,
      builderPoolTarget: Math.min(steps.filter((step) => step.parallelizable).length || 1, steps.length || 1),
    };
  }

  async replanForFailure(
    request: TaskRequest,
    previousPlan: PlannerOutput,
    failedStepIds: string[],
    failureReason: string,
    contextDocuments: Record<string, string>,
  ): Promise<PlannerOutput> {
    const replanned = await this.createPlan(request, contextDocuments);
    const retryCounts = new Map(previousPlan.steps.map((step) => [step.id, step.retryCount]));
    const failedStepSet = new Set(failedStepIds);

    const updatedSteps = replanned.steps.map((step) =>
      failedStepSet.has(step.id)
        ? {
            ...step,
            description: `${step.description} Retry focus: ${failureReason}.`,
            retryCount: retryCounts.get(step.id) ?? 0,
          }
        : {
            ...step,
            retryCount: retryCounts.get(step.id) ?? step.retryCount,
          },
    );

    return {
      ...replanned,
      summary: `${replanned.summary} Re-planned after failure in ${failedStepIds.join(", ")}: ${failureReason}`,
      steps: updatedSteps,
    };
  }
}

function buildDecisionVariables(
  request: TaskRequest,
  contextDocuments: Record<string, string>,
): DecisionVariables {
  return {
    task_type: request.taskType,
    new_feature: request.taskType === "feature",
    requires_api: request.capabilities.requiresApi,
    endpoint_count: request.capabilities.endpointCount,
    requires_persistence: request.capabilities.requiresPersistence,
    has_existing_database: request.capabilities.hasExistingDatabase,
    changes_code: request.capabilities.changesCode,
    touches_security_surface: request.capabilities.touchesSecuritySurface ?? request.capabilities.requiresApi,
    context_product_loaded: Boolean(contextDocuments.product),
    context_constraints_loaded: Boolean(contextDocuments.constraints),
    context_tech_stack_loaded: Boolean(contextDocuments.tech_stack),
  };
}

function createStepsForRequest(request: TaskRequest, decisions: DecisionMatch[]): PlanStep[] {
  const relevantDecisionIds = decisions.map((decision) => decision.id);

  if (request.taskType === "bugfix") {
    return [
      createBuilderStep(
        "repair-defect",
        "Repair the failing behavior with the smallest safe diff",
        "Patch the defect, preserve existing interfaces, and prepare the change for validation.",
        relevantDecisionIds,
        ["src/"],
        false,
      ),
    ];
  }

  if (request.taskType === "refactor") {
    return [
      createBuilderStep(
        "refactor-slice-1",
        "Refactor the target module in a behavior-preserving slice",
        "Improve structure while retaining the current contract and runtime behavior.",
        relevantDecisionIds,
        ["src/"],
        false,
      ),
    ];
  }

  if (request.capabilities.requiresApi) {
    return [
      createBuilderStep(
        "build-api-runtime",
        "Build the HTTP runtime slice",
        "Create the package manifest, TypeScript config, and versioned route handler.",
        relevantDecisionIds,
        ["package.json", "tsconfig.json", "src/server.ts"],
        true,
      ),
      createBuilderStep(
        "build-api-entrypoint",
        "Build the process entrypoint slice",
        "Create the server bootstrap file that starts the generated API service.",
        relevantDecisionIds,
        ["src/main.ts"],
        true,
      ),
    ];
  }

  return [
    createBuilderStep(
      "implement-feature",
      "Implement the requested feature slice",
      "Create the minimal code changes needed for the feature request.",
      relevantDecisionIds,
      ["src/"],
      false,
    ),
  ];
}

function createBuilderStep(
  id: string,
  title: string,
  description: string,
  decisions: string[],
  ownedPaths: string[],
  parallelizable: boolean,
): PlanStep {
  return {
    id,
    title,
    description,
    assignedAgent: "builder",
    status: "pending",
    dependsOn: [],
    decisions,
    retryCount: 0,
    ownedPaths,
    parallelizable,
  };
}

function createCheckpoints(request: TaskRequest): string[] {
  const checkpoints = [
    "All implementation choices cite decision-table rules.",
    "Every builder step declares owned paths before assignment.",
    "Guardrails pass before any execution.",
  ];

  if (request.capabilities.requiresApi) {
    checkpoints.push("Generated API responds on a versioned route with explicit method gating.");
    checkpoints.push("Parallel builder slices must remain ownership-isolated.");
  }

  checkpoints.push("Tests exist and are ready to execute before reviewer approval.");
  return checkpoints;
}
