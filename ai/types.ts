export type AgentName = "planner" | "builder" | "reviewer" | "tester" | "orchestrator";
export type TaskType = "feature" | "bugfix" | "refactor";
export type ExecutionMode = "dry_run" | "apply";
export type StepStatus = "pending" | "in_progress" | "completed" | "failed";
export type OrchestrationStatus = "completed" | "failed" | "replanning";
export type BuilderWorkerStatus = "idle" | "assigned";

export interface AgentDefinition {
  role: string;
  skills?: string[];
  allowed_tools: string[];
  output_schema: Record<string, unknown>;
  max_instances?: number;
}

export interface AgentCatalog {
  version: number;
  agents: Record<AgentName, AgentDefinition>;
}

export interface DecisionVariables {
  [key: string]: unknown;
}

export interface DecisionRule {
  table: string;
  id: string;
  condition: string;
  action: string;
  rationale: string;
}

export interface DecisionMatch extends DecisionRule {
  variables: DecisionVariables;
}

export interface DecisionEvaluationLog {
  table: string;
  ruleId: string;
  condition: string;
  matched: boolean;
  timestamp: string;
}

export interface GuardrailRule {
  id: string;
  condition: string;
  message: string;
}

export interface RequiredPracticeRule {
  id: string;
  applies_when: string;
  required: string;
  message: string;
}

export interface OperationalLimits {
  max_files_changed: number;
  max_plan_steps: number;
  max_retries_per_step: number;
  max_commands_per_step: number;
  max_parallel_builders: number;
  protected_paths: string[];
  destructive_command_prefixes: string[];
  allowed_command_prefixes: string[];
}

export interface GuardrailPolicy {
  version: number;
  forbidden_actions: GuardrailRule[];
  required_practices: RequiredPracticeRule[];
  operational_limits: OperationalLimits;
}

export interface TaskCapabilities {
  requiresApi: boolean;
  endpointCount: number;
  requiresPersistence: boolean;
  hasExistingDatabase: boolean;
  changesCode: boolean;
  touchesSecuritySurface?: boolean;
}

export interface TaskRequest {
  id: string;
  title: string;
  description: string;
  taskType: TaskType;
  targetDirectory: string;
  executionMode?: ExecutionMode;
  maxRetries?: number;
  constraints?: string[];
  capabilities: TaskCapabilities;
}

export interface PlanStep {
  id: string;
  title: string;
  description: string;
  assignedAgent: "builder";
  status: StepStatus;
  dependsOn: string[];
  decisions: string[];
  retryCount: number;
  ownedPaths: string[];
  parallelizable: boolean;
  assignedBuilderId?: string;
}

export interface PlannerOutput {
  agent: "planner";
  summary: string;
  steps: PlanStep[];
  decisions: DecisionMatch[];
  checkpoints: string[];
  builderPoolTarget: number;
}

export interface FileChange {
  path: string;
  action: "create" | "update" | "delete";
  reason: string;
  before?: string;
  after?: string;
}

export interface BuilderOutput {
  agent: "builder";
  builderId: string;
  stepId: string;
  ownedPaths: string[];
  rationale: string;
  decisions: DecisionMatch[];
  fileChanges: FileChange[];
  commands: string[];
  notes: string[];
}

export interface CommandResult {
  command: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  skipped: boolean;
}

export interface TesterOutput {
  agent: "tester";
  batchId: string;
  stepIds: string[];
  status: "passed" | "failed" | "not_run";
  decisions: DecisionMatch[];
  testFiles: FileChange[];
  commands: string[];
  results: CommandResult[];
  notes: string[];
}

export interface ReviewerOutput {
  agent: "reviewer";
  batchId: string;
  stepIds: string[];
  verdict: "approved" | "changes_requested";
  findings: string[];
  decisions: DecisionMatch[];
  notes: string[];
}

export interface GuardrailViolation {
  ruleId: string;
  message: string;
}

export interface GuardrailValidationResult {
  allowed: boolean;
  violations: GuardrailViolation[];
}

export interface AppliedFileChange {
  path: string;
  action: FileChange["action"];
  linesAdded: number;
  linesRemoved: number;
  skipped: boolean;
}

export interface FileExecutionResult {
  appliedChanges: AppliedFileChange[];
}

export interface BuilderWorkerState {
  id: string;
  status: BuilderWorkerStatus;
  ownedPaths: string[];
  activeStepId?: string | undefined;
  completedStepIds: string[];
}

export interface OrchestrationEvent {
  timestamp: string;
  stepIds?: string[];
  workerIds?: string[];
  kind: "plan" | "assign" | "build" | "test" | "review" | "replan" | "failure" | "complete";
  message: string;
}

export interface OrchestrationState {
  request: TaskRequest;
  status: OrchestrationStatus;
  plan: PlannerOutput;
  history: OrchestrationEvent[];
  builderPool: BuilderWorkerState[];
  builderOutputs: BuilderOutput[];
  testerOutputs: TesterOutput[];
  reviewerOutputs: ReviewerOutput[];
  completedStepIds: string[];
  failedStepIds: string[];
}

export interface OrchestratorOutput {
  agent: "orchestrator";
  status: OrchestrationStatus;
  state: OrchestrationState;
  appliedDecisions: DecisionMatch[];
}

export interface OrchestrationSnapshot {
  runId: string;
  state: OrchestrationState;
  appliedDecisions: DecisionMatch[];
  decisionLog: DecisionEvaluationLog[];
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface OrchestratorRunHooks {
  runId?: string;
  onUpdate?: (snapshot: OrchestrationSnapshot) => void | Promise<void>;
}

export interface GuardrailValidationInput {
  decisionsCount: number;
  fileChanges?: FileChange[];
  commands?: string[];
  requiresReview: boolean;
  planSteps?: number;
  hasUnownedStep?: boolean;
  parallelStepCount?: number;
  hasOverlappingParallelOwnership?: boolean;
}

export type DashboardRunStatus = OrchestrationStatus | "running";
export type IntegrationType = "slack" | "telegram" | "signal" | "discord" | "webhook";
export type MessageDirection = "inbound" | "outbound";
export type ContextControlType = "boolean" | "enum" | "string" | "number";

export interface IntegrationConfig {
  id: string;
  type: IntegrationType;
  name: string;
  enabled: boolean;
  settings: Record<string, string>;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IntegrationCatalog {
  version: number;
  integrations: IntegrationConfig[];
}

export interface IntegrationDeliveryResult {
  delivered: boolean;
  message: string;
  statusCode?: number;
}

export interface MessageRecord {
  id: string;
  timestamp: string;
  direction: MessageDirection;
  transport: string;
  sender: string;
  body: string;
  runId?: string;
  integrationId?: string;
  delivery?: IntegrationDeliveryResult;
}

export interface DashboardRunRecord {
  runId: string;
  request: TaskRequest;
  status: DashboardRunStatus;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  state?: OrchestrationState;
  appliedDecisions: DecisionMatch[];
  decisionLog: DecisionEvaluationLog[];
  messages: MessageRecord[];
  lastError?: string;
}

export interface DashboardRunSummary {
  runId: string;
  title: string;
  status: DashboardRunStatus;
  executionMode: ExecutionMode;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  historyCount: number;
  stepCounts: Record<StepStatus, number>;
}

export interface AgentUsageMetrics {
  plannerOutputs: number;
  builderOutputs: number;
  testerOutputs: number;
  reviewerOutputs: number;
}

export interface DashboardMetrics {
  totalTasks: number;
  activeTasks: number;
  completedTasks: number;
  failedTasks: number;
  successRate: number;
  averageDurationMs: number;
  totalMessages: number;
  taskLinkedMessages: number;
  totalDecisionEvaluations: number;
  totalHistoryEvents: number;
  activeSubscribers: number;
  agentUsage: AgentUsageMetrics;
}

export interface ContextControlDefinition {
  id: string;
  label: string;
  description?: string;
  type: ContextControlType;
  default?: boolean | number | string;
  options?: string[];
  group?: string;
}

export interface ContextControlValue {
  id: string;
  type: ContextControlType;
  value: boolean | number | string;
  label: string;
  description?: string;
  options?: string[];
  group?: string;
}

export interface ContextDocumentState {
  id: string;
  name: string;
  fileName: string;
  enabled: boolean;
  content: string;
  summary: string;
}

export interface DashboardContextSnapshot {
  documents: ContextDocumentState[];
  controls: ContextControlValue[];
  updatedAt: string;
}

export interface DashboardOverview {
  runs: DashboardRunSummary[];
  integrations: IntegrationConfig[];
  recentMessages: MessageRecord[];
  metrics: DashboardMetrics;
  context: DashboardContextSnapshot;
}
