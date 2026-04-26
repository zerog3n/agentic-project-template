import type { TaskRequest, TaskType } from "../types.js";

export interface ChatTaskInterpretation {
  request: TaskRequest;
  summary: string;
}

export class ChatTaskInterpreter {
  interpret(message: string, taskId: string): ChatTaskInterpretation {
    const prompt = normalizeWhitespace(message);
    const taskType = detectTaskType(prompt);
    const requiresApi = /\b(api|rest|endpoint|http|server|route)\b/i.test(prompt);
    const requiresPersistence = /\b(database|db|sqlite|postgres|mysql|persist|storage|cache)\b/i.test(prompt);
    const hasExistingDatabase = /\b(existing database|existing db|reuse (the )?(database|db)|current database|current db)\b/i.test(prompt);
    const touchesSecuritySurface = /\b(auth|token|secret|permission|security|login|oauth|credential)\b/i.test(prompt) || requiresApi;
    const endpointCount = inferEndpointCount(prompt, requiresApi);
    const title = buildTitle(prompt, taskType, requiresApi);
    const summary = buildSummary(prompt, taskType, requiresApi, requiresPersistence);

    return {
      request: {
        id: taskId,
        title,
        description: prompt,
        taskType,
        targetDirectory: `tmp/dashboard-chat/${taskId}`,
        executionMode: "dry_run",
        capabilities: {
          requiresApi,
          endpointCount,
          requiresPersistence,
          hasExistingDatabase,
          changesCode: true,
          touchesSecuritySurface,
        },
      },
      summary,
    };
  }
}

function detectTaskType(prompt: string): TaskType {
  if (/\b(bug|fix|broken|repair|issue|regression|error)\b/i.test(prompt)) {
    return "bugfix";
  }

  if (/\b(refactor|cleanup|reorganize|simplify|restructure|extract)\b/i.test(prompt)) {
    return "refactor";
  }

  return "feature";
}

function inferEndpointCount(prompt: string, requiresApi: boolean): number {
  if (!requiresApi) {
    return 0;
  }

  const explicit = prompt.match(/\b(\d+)\s+(endpoint|endpoints|route|routes)\b/i);
  if (explicit?.[1]) {
    const parsed = Number(explicit[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }

  const words = [
    { pattern: /\bone endpoint\b/i, value: 1 },
    { pattern: /\btwo endpoints\b/i, value: 2 },
    { pattern: /\bthree endpoints\b/i, value: 3 },
  ];

  for (const candidate of words) {
    if (candidate.pattern.test(prompt)) {
      return candidate.value;
    }
  }

  return 1;
}

function buildTitle(prompt: string, taskType: TaskType, requiresApi: boolean): string {
  const firstLine = prompt.split(/\n|\./)[0]?.trim() ?? "";
  const cleaned = firstLine.replace(/\s+/g, " ").trim();

  if (cleaned.length >= 12) {
    return cleaned.length > 96 ? `${cleaned.slice(0, 93)}...` : cleaned;
  }

  if (requiresApi) {
    return taskType === "bugfix" ? "Fix API task from chat" : "Build API task from chat";
  }

  if (taskType === "refactor") {
    return "Refactor task from chat";
  }

  if (taskType === "bugfix") {
    return "Bugfix task from chat";
  }

  return "Feature task from chat";
}

function buildSummary(
  prompt: string,
  taskType: TaskType,
  requiresApi: boolean,
  requiresPersistence: boolean,
): string {
  const parts = [
    taskType === "bugfix" ? "bugfix" : taskType === "refactor" ? "refactor" : "feature",
    requiresApi ? "API" : "code",
    requiresPersistence ? "with persistence" : "without persistence",
  ];

  return `Spawned ${parts.join(" ")} task from operator chat: ${truncate(prompt, 140)}`;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncate(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 3)}...`;
}
