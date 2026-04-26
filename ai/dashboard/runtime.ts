import path from "node:path";
import { randomUUID } from "node:crypto";
import { OrchestratorAgent } from "../agents/orchestrator.js";
import { createSampleRestApiTask } from "../sampleTask.js";
import type {
  DashboardContextSnapshot,
  DashboardOverview,
  DashboardRunRecord,
  DashboardRunSummary,
  IntegrationConfig,
  MessageDirection,
  MessageRecord,
  TaskRequest,
} from "../types.js";
import { ContextManager } from "./contextManager.js";
import { ChatTaskInterpreter } from "./chatTaskInterpreter.js";
import { IntegrationManager } from "./integrationManager.js";
import { DashboardRunStore } from "./runStore.js";

interface IntegrationInput {
  id?: string;
  type: IntegrationConfig["type"];
  name: string;
  enabled?: boolean;
  settings?: Record<string, string>;
  notes?: string;
}

interface MessageInput {
  direction: MessageDirection;
  sender: string;
  body: string;
  runId?: string;
  integrationId?: string;
  transport?: string;
}

interface ChatInput {
  sender: string;
  body: string;
  runId?: string;
  integrationId?: string;
}

export interface DashboardEvent {
  id: string;
  timestamp: string;
  type: "run_started" | "run_updated" | "run_failed" | "integration_updated" | "message_recorded" | "context_updated";
  run?: DashboardRunRecord;
  summary?: DashboardRunSummary;
  integration?: IntegrationConfig;
  message?: MessageRecord;
  context?: DashboardContextSnapshot;
}

type DashboardSubscriber = (event: DashboardEvent) => void;

export class DashboardRuntime {
  private readonly orchestrator: OrchestratorAgent;
  private readonly store = new DashboardRunStore();
  private readonly integrationManager: IntegrationManager;
  private readonly contextManager: ContextManager;
  private readonly chatTaskInterpreter = new ChatTaskInterpreter();
  private readonly subscribers = new Set<DashboardSubscriber>();
  private initialized = false;
  private eventCounter = 0;

  constructor(private readonly repositoryRoot: string) {
    this.orchestrator = new OrchestratorAgent(repositoryRoot);
    this.integrationManager = new IntegrationManager(repositoryRoot);
    this.contextManager = new ContextManager(repositoryRoot);
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    await this.integrationManager.load();
    this.initialized = true;
  }

  subscribe(listener: DashboardSubscriber): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  async getOverview(): Promise<DashboardOverview> {
    await this.initialize();
    return {
      runs: this.store.listRuns(),
      integrations: await this.integrationManager.list(),
      recentMessages: this.store.listMessages(),
      metrics: this.store.getMetrics(this.subscribers.size),
      context: await this.contextManager.getSnapshot(),
    };
  }

  listRuns(): DashboardRunSummary[] {
    return this.store.listRuns();
  }

  getRun(runId: string): DashboardRunRecord | undefined {
    return this.store.getRun(runId);
  }

  getTask(taskId: string): DashboardRunRecord | undefined {
    return this.getRun(taskId);
  }

  async listIntegrations(): Promise<IntegrationConfig[]> {
    await this.initialize();
    return this.integrationManager.list();
  }

  listMessages(limit?: number): MessageRecord[] {
    return this.store.listMessages(limit);
  }

  async getContextSnapshot(): Promise<DashboardContextSnapshot> {
    await this.initialize();
    return this.contextManager.getSnapshot();
  }

  async updateContextState(input: {
    documents?: Record<string, { enabled: boolean }>;
    controls?: Record<string, boolean | number | string>;
  }): Promise<DashboardContextSnapshot> {
    await this.initialize();
    const snapshot = await this.contextManager.updateState(input);
    this.emit({
      type: "context_updated",
      context: snapshot,
    });
    return snapshot;
  }

  async startSampleRun(): Promise<{ runId: string }> {
    const runId = createRunId("dashboard-sample");
    const request = createSampleRestApiTask({
      id: runId,
      targetDirectory: path.join("tmp", "dashboard-runs", runId),
      executionMode: "dry_run",
    });

    return this.startTask(request);
  }

  async startTask(request: TaskRequest): Promise<{ runId: string }> {
    await this.initialize();
    const runId = request.id;
    const startedRun = this.store.beginRun(runId, request);
    this.emit({
      type: "run_started",
      run: startedRun,
      ...withOptionalSummary(this.lookupRunSummary(runId)),
    });

    void this.executeTask(request, runId);
    return { runId };
  }

  async upsertIntegration(input: IntegrationInput): Promise<IntegrationConfig> {
    await this.initialize();
    const integration = await this.integrationManager.upsert(input);
    this.emit({
      type: "integration_updated",
      integration,
    });
    return integration;
  }

  async recordMessage(input: MessageInput): Promise<MessageRecord> {
    await this.initialize();
    let delivery: MessageRecord["delivery"];

    if (input.direction === "outbound" && input.integrationId) {
      delivery = await this.integrationManager.deliverMessage(input.integrationId, {
        sender: input.sender,
        body: input.body,
        ...withOptionalRunId(input.runId),
      });
    }

    const integration = input.integrationId ? await this.integrationManager.get(input.integrationId) : undefined;
    const message = this.store.recordMessage({
      direction: input.direction,
      sender: input.sender,
      body: input.body,
      transport: input.transport ?? integration?.type ?? "dashboard",
      ...withOptionalRunId(input.runId),
      ...withOptionalIntegrationId(input.integrationId),
      ...withOptionalDelivery(delivery),
    });

    this.emit({
      type: "message_recorded",
      message,
      ...withOptionalSummary(input.runId ? this.lookupRunSummary(input.runId) : undefined),
    });

    return message;
  }

  async submitChatPrompt(input: ChatInput): Promise<{
    runId: string;
    spawnedTask: boolean;
    message: MessageRecord;
  }> {
    await this.initialize();

    if (input.runId) {
      const message = await this.recordMessage({
        direction: "outbound",
        sender: input.sender,
        body: input.body,
        runId: input.runId,
        transport: "chat",
        ...withOptionalIntegrationId(input.integrationId),
      });

      const systemMessage = this.store.recordMessage({
        direction: "inbound",
        sender: "task-router",
        body: `Attached follow-up context to task ${input.runId}.`,
        runId: input.runId,
        transport: "system",
      });
      this.emit({
        type: "message_recorded",
        message: systemMessage,
        ...withOptionalSummary(this.lookupRunSummary(input.runId)),
      });

      return {
        runId: input.runId,
        spawnedTask: false,
        message,
      };
    }

    const runId = createRunId("chat-task");
    const interpretation = this.chatTaskInterpreter.interpret(input.body, runId);
    await this.startTask(interpretation.request);

    const message = await this.recordMessage({
      direction: "outbound",
      sender: input.sender,
      body: input.body,
      runId,
      transport: "chat",
      ...withOptionalIntegrationId(input.integrationId),
    });

    const systemMessage = this.store.recordMessage({
      direction: "inbound",
      sender: "task-router",
      body: interpretation.summary,
      runId,
      transport: "system",
    });
    this.emit({
      type: "message_recorded",
      message: systemMessage,
      ...withOptionalSummary(this.lookupRunSummary(runId)),
    });

    return {
      runId,
      spawnedTask: true,
      message,
    };
  }

  private async executeTask(request: TaskRequest, runId: string): Promise<void> {
    try {
      await this.orchestrator.runTask(request, {
        runId,
        onUpdate: async (snapshot) => {
          const record = this.store.receiveSnapshot(snapshot);
          this.emit({
            type: "run_updated",
            run: record,
            ...withOptionalSummary(this.lookupRunSummary(runId)),
          });
        },
      });
    } catch (error) {
      const failed = this.store.failRun(runId, request, error instanceof Error ? error.message : String(error));
      this.emit({
        type: "run_failed",
        run: failed,
        ...withOptionalSummary(this.lookupRunSummary(runId)),
      });
    }
  }

  private lookupRunSummary(runId: string): DashboardRunSummary | undefined {
    return this.store.listRuns().find((candidate) => candidate.runId === runId);
  }

  private emit(event: Omit<DashboardEvent, "id" | "timestamp">): void {
    const payload: DashboardEvent = {
      id: `evt-${++this.eventCounter}`,
      timestamp: new Date().toISOString(),
      ...event,
    };

    for (const subscriber of this.subscribers) {
      subscriber(payload);
    }
  }
}

function createRunId(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

function withOptionalSummary(summary: DashboardRunSummary | undefined): { summary?: DashboardRunSummary } {
  return summary ? { summary } : {};
}

function withOptionalRunId(runId: string | undefined): { runId?: string } {
  return runId ? { runId } : {};
}

function withOptionalIntegrationId(integrationId: string | undefined): { integrationId?: string } {
  return integrationId ? { integrationId } : {};
}

function withOptionalDelivery(
  delivery: NonNullable<MessageRecord["delivery"]> | undefined,
): { delivery?: NonNullable<MessageRecord["delivery"]> } {
  return delivery ? { delivery } : {};
}
