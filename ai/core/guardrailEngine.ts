import path from "node:path";
import { loadYamlFile } from "./configLoader.js";
import { evaluateCondition } from "./decisionEngine.js";
import type {
  BuilderOutput,
  GuardrailPolicy,
  GuardrailValidationInput,
  GuardrailValidationResult,
  PlanStep,
  PlannerOutput,
  ReviewerOutput,
  TesterOutput,
} from "../types.js";

export class GuardrailEngine {
  private policy?: GuardrailPolicy;

  constructor(private readonly policyPath: string) {}

  // Guardrails are evaluated as deterministic rules over the proposed action set.
  async load(): Promise<void> {
    if (!this.policy) {
      this.policy = await loadYamlFile<GuardrailPolicy>(this.policyPath);
    }
  }

  async validatePlan(plan: PlannerOutput, builderPoolSize: number): Promise<GuardrailValidationResult> {
    await this.load();
    const policy = this.requirePolicy();
    const violations = [];

    const hasUnownedStep = plan.steps.some((step) => step.ownedPaths.length === 0);
    const hasOverlappingParallelOwnership = hasParallelOwnershipConflict(plan.steps);
    const parallelStepCount = plan.steps.filter((step) => step.parallelizable).length;

    if (plan.steps.length > policy.operational_limits.max_plan_steps) {
      violations.push({
        ruleId: "plan.max_plan_steps",
        message: `Plan has ${plan.steps.length} steps, exceeding the limit of ${policy.operational_limits.max_plan_steps}.`,
      });
    }

    if (builderPoolSize > policy.operational_limits.max_parallel_builders) {
      violations.push({
        ruleId: "plan.max_parallel_builders",
        message: `Requested ${builderPoolSize} builder workers, exceeding the limit of ${policy.operational_limits.max_parallel_builders}.`,
      });
    }

    const decisionResult = await this.validateCommon({
      decisionsCount: plan.decisions.length,
      requiresReview: false,
      planSteps: plan.steps.length,
      hasUnownedStep,
      parallelStepCount,
      hasOverlappingParallelOwnership,
    });

    violations.push(...decisionResult.violations);
    return { allowed: violations.length === 0, violations };
  }

  async validateBuilderBatch(outputs: BuilderOutput[], steps: PlanStep[]): Promise<GuardrailValidationResult> {
    await this.load();
    const violations = [];
    const stepMap = new Map(steps.map((step) => [step.id, step]));

    for (const output of outputs) {
      const step = stepMap.get(output.stepId);

      if (!step) {
        violations.push({
          ruleId: "builder.unknown_step",
          message: `Builder output references unknown step "${output.stepId}".`,
        });
        continue;
      }

      const validation = await this.validateCommon(
        {
          decisionsCount: output.decisions.length,
          fileChanges: output.fileChanges,
          commands: output.commands,
          requiresReview: true,
        },
        {
          skipRequiredPracticeIds: ["validation_for_code_changes"],
        },
      );

      violations.push(...validation.violations);

      for (const change of output.fileChanges) {
        if (!pathIsOwned(change.path, step.ownedPaths)) {
          violations.push({
            ruleId: "builder.owned_paths",
            message: `Builder ${output.builderId} proposed "${change.path}" outside owned paths for step "${step.id}".`,
          });
        }
      }
    }

    const allChanges = outputs.flatMap((output) => output.fileChanges.map((change) => change.path));

    if (hasPathOverlap(allChanges)) {
      violations.push({
        ruleId: "builder.overlapping_outputs",
        message: "Builder batch proposed overlapping file changes.",
      });
    }

    return { allowed: violations.length === 0, violations };
  }

  async validateTesterOutput(output: TesterOutput): Promise<GuardrailValidationResult> {
    return this.validateCommon({
      decisionsCount: output.decisions.length,
      fileChanges: output.testFiles,
      commands: output.commands,
      requiresReview: true,
    });
  }

  async validateReviewerOutput(output: ReviewerOutput): Promise<GuardrailValidationResult> {
    return this.validateCommon({
      decisionsCount: output.decisions.length,
      requiresReview: false,
    });
  }

  getMaxRetriesPerStep(): number {
    return this.requirePolicy().operational_limits.max_retries_per_step;
  }

  getMaxParallelBuilders(): number {
    return this.requirePolicy().operational_limits.max_parallel_builders;
  }

  private async validateCommon(
    input: GuardrailValidationInput,
    options: { skipRequiredPracticeIds?: string[] } = {},
  ): Promise<GuardrailValidationResult> {
    await this.load();
    const policy = this.requirePolicy();
    const violations = [];
    const variables = buildGuardrailVariables(input, policy);

    for (const rule of policy.forbidden_actions) {
      if (evaluateCondition(rule.condition, variables)) {
        violations.push({ ruleId: rule.id, message: rule.message });
      }
    }

    for (const rule of policy.required_practices) {
      if (options.skipRequiredPracticeIds?.includes(rule.id)) {
        continue;
      }

      if (!evaluateCondition(rule.applies_when, variables)) {
        continue;
      }

      if (!evaluateCondition(rule.required, variables)) {
        violations.push({ ruleId: rule.id, message: rule.message });
      }
    }

    if ((input.fileChanges?.length ?? 0) > policy.operational_limits.max_files_changed) {
      violations.push({
        ruleId: "limits.max_files_changed",
        message: `Proposed ${input.fileChanges?.length ?? 0} file changes, exceeding the limit of ${policy.operational_limits.max_files_changed}.`,
      });
    }

    if ((input.commands?.length ?? 0) > policy.operational_limits.max_commands_per_step) {
      violations.push({
        ruleId: "limits.max_commands_per_step",
        message: `Proposed ${input.commands?.length ?? 0} commands, exceeding the limit of ${policy.operational_limits.max_commands_per_step}.`,
      });
    }

    for (const command of input.commands ?? []) {
      const allowed = policy.operational_limits.allowed_command_prefixes.some((prefix) => command.startsWith(prefix));

      if (!allowed) {
        violations.push({
          ruleId: "commands.allowed_prefixes",
          message: `Command "${command}" is not allowed by the current guardrail policy.`,
        });
      }
    }

    return { allowed: violations.length === 0, violations };
  }

  private requirePolicy(): GuardrailPolicy {
    if (!this.policy) {
      throw new Error("Guardrail policy has not been loaded.");
    }

    return this.policy;
  }
}

function buildGuardrailVariables(input: GuardrailValidationInput, policy: GuardrailPolicy): Record<string, unknown> {
  const fileChanges = input.fileChanges ?? [];
  const commands = input.commands ?? [];
  const protectedPaths = policy.operational_limits.protected_paths;
  const destructivePrefixes = policy.operational_limits.destructive_command_prefixes;
  const combinedContent = fileChanges
    .map((change) => change.after ?? "")
    .join("\n");

  const touchesProtectedPath = fileChanges.some((change) =>
    protectedPaths.some((protectedPath) => isProtectedPath(change.path, protectedPath)),
  );

  const hasDestructiveCommand = commands.some((command) =>
    destructivePrefixes.some((prefix) => command.startsWith(prefix)),
  );

  const hasTestFile = fileChanges.some((change) =>
    /(^|\/)(test|tests)\//.test(change.path) || /\.test\.[A-Za-z0-9]+$/.test(change.path),
  );

  const hasTestCommand = commands.some((command) => /\btest\b/.test(command));
  const introducesSecretLikeContent =
    /(api[_-]?key|secret|token|password)\s*[:=]\s*["'][^"']+["']/i.test(combinedContent);

  return {
    decisions_count: input.decisionsCount,
    files_changed: fileChanges.length,
    commands_count: commands.length,
    has_destructive_command: hasDestructiveCommand,
    touches_protected_path: touchesProtectedPath,
    introduces_secret_like_content: introducesSecretLikeContent,
    has_test_file: hasTestFile,
    has_test_command: hasTestCommand,
    requires_review: input.requiresReview,
    plan_steps: input.planSteps ?? 0,
    has_unowned_step: input.hasUnownedStep ?? false,
    parallel_step_count: input.parallelStepCount ?? 0,
    has_overlapping_parallel_ownership: input.hasOverlappingParallelOwnership ?? false,
  };
}

function isProtectedPath(candidatePath: string, protectedPath: string): boolean {
  const normalizedCandidate = candidatePath.replaceAll(path.sep, "/");
  const normalizedProtected = protectedPath.replaceAll(path.sep, "/");

  return (
    normalizedCandidate === normalizedProtected ||
    normalizedCandidate.startsWith(normalizedProtected.endsWith("/") ? normalizedProtected : `${normalizedProtected}/`)
  );
}

function hasParallelOwnershipConflict(steps: PlanStep[]): boolean {
  for (let index = 0; index < steps.length; index += 1) {
    const current = steps[index];

    if (!current?.parallelizable) {
      continue;
    }

    for (let offset = index + 1; offset < steps.length; offset += 1) {
      const candidate = steps[offset];

      if (!candidate?.parallelizable) {
        continue;
      }

      if (stepsOverlap(current.ownedPaths, candidate.ownedPaths)) {
        return true;
      }
    }
  }

  return false;
}

function stepsOverlap(left: string[], right: string[]): boolean {
  return left.some((leftPath) =>
    right.some((rightPath) => pathOverlaps(leftPath, rightPath)),
  );
}

function pathIsOwned(candidatePath: string, ownedPaths: string[]): boolean {
  return ownedPaths.some((ownedPath) => pathOverlaps(candidatePath, ownedPath));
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

function hasPathOverlap(paths: string[]): boolean {
  for (let index = 0; index < paths.length; index += 1) {
    for (let offset = index + 1; offset < paths.length; offset += 1) {
      if (pathOverlaps(paths[index] ?? "", paths[offset] ?? "")) {
        return true;
      }
    }
  }

  return false;
}
