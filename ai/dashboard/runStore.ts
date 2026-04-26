import type {
  DashboardMetrics,
  DashboardRunRecord,
  DashboardRunSummary,
  MessageRecord,
  AgentUsageMetrics,
  OrchestrationSnapshot,
  StepStatus,
  TaskRequest,
} from "../types.js";

export class DashboardRunStore {
  private readonly runs = new Map<string, DashboardRunRecord>();
  private readonly messages: MessageRecord[] = [];

  beginRun(runId: string, request: TaskRequest): DashboardRunRecord {
    const now = new Date().toISOString();
    const existing = this.runs.get(runId);

    const record: DashboardRunRecord = {
      runId,
      request,
      status: "running",
      startedAt: existing?.startedAt ?? now,
      updatedAt: now,
      appliedDecisions: existing?.appliedDecisions ?? [],
      decisionLog: existing?.decisionLog ?? [],
      messages: existing?.messages ?? [],
    };

    this.runs.set(runId, record);
    return cloneJson(record);
  }

  receiveSnapshot(snapshot: OrchestrationSnapshot): DashboardRunRecord {
    const existing = this.runs.get(snapshot.runId);
    const status = snapshot.finishedAt ? snapshot.state.status : "running";

    const record: DashboardRunRecord = {
      runId: snapshot.runId,
      request: snapshot.state.request,
      status,
      startedAt: existing?.startedAt ?? snapshot.startedAt,
      updatedAt: snapshot.updatedAt,
      appliedDecisions: snapshot.appliedDecisions,
      decisionLog: snapshot.decisionLog,
      messages: existing?.messages ?? [],
      state: snapshot.state,
    };

    if (snapshot.finishedAt) {
      record.finishedAt = snapshot.finishedAt;
    } else if (existing?.finishedAt) {
      record.finishedAt = existing.finishedAt;
    }

    if (existing?.lastError) {
      record.lastError = existing.lastError;
    }

    this.runs.set(snapshot.runId, record);
    return cloneJson(record);
  }

  failRun(runId: string, request: TaskRequest, errorMessage: string): DashboardRunRecord {
    const existing = this.runs.get(runId);
    const now = new Date().toISOString();
    const record: DashboardRunRecord = {
      runId,
      request: existing?.request ?? request,
      status: "failed",
      startedAt: existing?.startedAt ?? now,
      updatedAt: now,
      finishedAt: now,
      appliedDecisions: existing?.appliedDecisions ?? [],
      decisionLog: existing?.decisionLog ?? [],
      messages: existing?.messages ?? [],
      lastError: errorMessage,
    };

    if (existing?.state) {
      record.state = existing.state;
    }

    this.runs.set(runId, record);
    return cloneJson(record);
  }

  recordMessage(message: Omit<MessageRecord, "id" | "timestamp">): MessageRecord {
    const record: MessageRecord = {
      id: `msg-${this.messages.length + 1}-${Date.now()}`,
      timestamp: new Date().toISOString(),
      ...message,
    };

    this.messages.push(record);

    if (record.runId) {
      const existing = this.runs.get(record.runId);

      if (existing) {
        existing.messages = [...existing.messages, record];
        existing.updatedAt = record.timestamp;
        this.runs.set(record.runId, existing);
      }
    }

    return cloneJson(record);
  }

  listRuns(): DashboardRunSummary[] {
    return [...this.runs.values()]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map((run) => summarizeRun(run));
  }

  getRun(runId: string): DashboardRunRecord | undefined {
    const run = this.runs.get(runId);
    return run ? cloneJson(run) : undefined;
  }

  listMessages(limit = 40): MessageRecord[] {
    return this.messages.slice(-limit).reverse().map((message) => cloneJson(message));
  }

  listAllMessages(): MessageRecord[] {
    return this.messages.map((message) => cloneJson(message));
  }

  getMetrics(activeSubscribers: number): DashboardMetrics {
    const runs = [...this.runs.values()];
    const completedTasks = runs.filter((run) => run.status === "completed").length;
    const failedTasks = runs.filter((run) => run.status === "failed").length;
    const activeTasks = runs.filter((run) => run.status === "running" || run.status === "replanning").length;
    const durations = runs
      .filter((run) => run.finishedAt)
      .map((run) => Date.parse(run.finishedAt ?? "") - Date.parse(run.startedAt))
      .filter((duration) => Number.isFinite(duration) && duration >= 0);
    const agentUsage = runs.reduce<AgentUsageMetrics>((usage, run) => {
      usage.plannerOutputs += run.state?.plan ? 1 : 0;
      usage.builderOutputs += run.state?.builderOutputs.length ?? 0;
      usage.testerOutputs += run.state?.testerOutputs.length ?? 0;
      usage.reviewerOutputs += run.state?.reviewerOutputs.length ?? 0;
      return usage;
    }, {
      plannerOutputs: 0,
      builderOutputs: 0,
      testerOutputs: 0,
      reviewerOutputs: 0,
    });

    return {
      totalTasks: runs.length,
      activeTasks,
      completedTasks,
      failedTasks,
      successRate: runs.length === 0 ? 0 : completedTasks / runs.length,
      averageDurationMs: durations.length === 0 ? 0 : durations.reduce((sum, duration) => sum + duration, 0) / durations.length,
      totalMessages: this.messages.length,
      taskLinkedMessages: this.messages.filter((message) => Boolean(message.runId)).length,
      totalDecisionEvaluations: runs.reduce((sum, run) => sum + run.decisionLog.length, 0),
      totalHistoryEvents: runs.reduce((sum, run) => sum + (run.state?.history.length ?? 0), 0),
      activeSubscribers,
      agentUsage,
    };
  }
}

function summarizeRun(run: DashboardRunRecord): DashboardRunSummary {
  const steps = run.state?.plan.steps ?? [];
  const stepCounts = createEmptyStepCounts();

  for (const step of steps) {
    stepCounts[step.status] += 1;
  }

  const summary: DashboardRunSummary = {
    runId: run.runId,
    title: run.request.title,
    status: run.status,
    executionMode: run.request.executionMode ?? "dry_run",
    startedAt: run.startedAt,
    updatedAt: run.updatedAt,
    historyCount: run.state?.history.length ?? 0,
    stepCounts,
  };

  if (run.finishedAt) {
    summary.finishedAt = run.finishedAt;
  }

  return summary;
}

function createEmptyStepCounts(): Record<StepStatus, number> {
  return {
    pending: 0,
    in_progress: 0,
    completed: 0,
    failed: 0,
  };
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
