import type { DecisionEngine } from "../core/decisionEngine.js";
import type {
  BuilderOutput,
  PlanStep,
  ReviewerOutput,
  TaskRequest,
  TesterOutput,
} from "../types.js";

export class ReviewerAgent {
  constructor(private readonly decisionEngine: DecisionEngine) {}

  async execute(
    steps: PlanStep[],
    request: TaskRequest,
    builderOutputs: BuilderOutput[],
    testerOutput: TesterOutput,
    contextDocuments: Record<string, string>,
  ): Promise<ReviewerOutput> {
    const decisions = await this.decisionEngine.evaluate(
      ["architecture", "testing", "security"],
      buildDecisionVariables(request, contextDocuments),
    );

    const findings: string[] = [];
    const fileChanges = builderOutputs.flatMap((output) => output.fileChanges);
    const serverSource = fileChanges.find((change) => change.path === "src/server.ts")?.after ?? "";

    if (fileChanges.length === 0) {
      findings.push("Builder batch did not produce any file changes.");
    }

    if (request.capabilities.requiresApi && !serverSource.includes("/api/v1/")) {
      findings.push("Generated API code does not use the required versioned route prefix.");
    }

    if (request.capabilities.requiresApi && !serverSource.includes("Method Not Allowed")) {
      findings.push("Generated API code does not gate unsupported methods with a 405 response.");
    }

    if (request.capabilities.requiresApi && !serverSource.includes("Not Found")) {
      findings.push("Generated API code does not return 404 for unknown routes.");
    }

    if (testerOutput.testFiles.length === 0 && testerOutput.commands.length === 0) {
      findings.push("Tester did not produce any automated validation assets.");
    }

    if (testerOutput.status === "failed") {
      findings.push("Automated validation failed.");
    }

    return {
      agent: "reviewer",
      batchId: steps.map((step) => step.id).sort().join("+"),
      stepIds: steps.map((step) => step.id),
      verdict: findings.length === 0 ? "approved" : "changes_requested",
      findings,
      decisions,
      notes: [
        `Reviewed ${steps.length} step(s) against architecture, testing, and security rules.`,
        `Loaded context documents: ${Object.keys(contextDocuments).sort().join(", ")}`,
      ],
    };
  }
}

function buildDecisionVariables(
  request: TaskRequest,
  contextDocuments: Record<string, string>,
): Record<string, unknown> {
  return {
    task_type: request.taskType,
    requires_api: request.capabilities.requiresApi,
    endpoint_count: request.capabilities.endpointCount,
    changes_code: request.capabilities.changesCode,
    context_product_loaded: Boolean(contextDocuments.product),
    context_constraints_loaded: Boolean(contextDocuments.constraints),
    context_tech_stack_loaded: Boolean(contextDocuments.tech_stack),
  };
}
