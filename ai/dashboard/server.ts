import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { readFile } from "node:fs/promises";
import type { IntegrationType, TaskRequest } from "../types.js";
import { DashboardRuntime } from "./runtime.js";

const repositoryRoot = process.cwd();
const runtime = new DashboardRuntime(repositoryRoot);

async function main(): Promise<void> {
  await runtime.initialize();
  const port = Number(process.env.PORT ?? 4318);
  const host = process.env.HOST?.trim() || "0.0.0.0";
  const server = createServer((request, response) => {
    void handleRequest(request, response);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  process.stdout.write(`Agent dashboard listening on http://${host}:${port}\n`);
}

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const method = request.method ?? "GET";
  const url = new URL(request.url ?? "/", "http://127.0.0.1");

  try {
    if (method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return serveAsset(response, "index.html", "text/html; charset=utf-8");
    }

    if (method === "GET" && url.pathname === "/app.js") {
      return serveAsset(response, "app.js", "application/javascript; charset=utf-8");
    }

    if (method === "GET" && url.pathname === "/styles.css") {
      return serveAsset(response, "styles.css", "text/css; charset=utf-8");
    }

    if (method === "GET" && url.pathname.startsWith("/assets/")) {
      return serveNamedAsset(response, url.pathname.replace(/^\/+/, ""));
    }

    if (method === "GET" && url.pathname === "/api/overview") {
      return sendJson(response, 200, await runtime.getOverview());
    }

    if (method === "GET" && url.pathname === "/api/runs") {
      return sendJson(response, 200, { runs: runtime.listRuns() });
    }

    if (method === "GET" && url.pathname === "/api/tasks") {
      return sendJson(response, 200, { tasks: runtime.listRuns() });
    }

    if (method === "GET" && url.pathname.startsWith("/api/runs/")) {
      const runId = decodeURIComponent(url.pathname.slice("/api/runs/".length));
      const run = runtime.getRun(runId);
      return run
        ? sendJson(response, 200, run)
        : sendJson(response, 404, { error: `Run "${runId}" was not found.` });
    }

    if (method === "GET" && url.pathname.startsWith("/api/tasks/")) {
      const taskId = decodeURIComponent(url.pathname.slice("/api/tasks/".length));
      const task = runtime.getTask(taskId);
      return task
        ? sendJson(response, 200, task)
        : sendJson(response, 404, { error: `Task "${taskId}" was not found.` });
    }

    if (method === "POST" && url.pathname === "/api/runs/sample") {
      return sendJson(response, 202, await runtime.startSampleRun());
    }

    if (method === "POST" && url.pathname === "/api/tasks") {
      const payload = await readJsonBody(request);
      return sendJson(response, 202, await runtime.startTask(parseTaskRequest(payload)));
    }

    if (method === "GET" && url.pathname === "/api/integrations") {
      return sendJson(response, 200, { integrations: await runtime.listIntegrations() });
    }

    if (method === "POST" && url.pathname === "/api/integrations") {
      const payload = await readJsonBody(request);
      return sendJson(response, 200, await runtime.upsertIntegration(parseIntegrationInput(payload)));
    }

    if (method === "GET" && url.pathname === "/api/messages") {
      return sendJson(response, 200, { messages: runtime.listMessages() });
    }

    if (method === "POST" && url.pathname === "/api/chat") {
      const payload = await readJsonBody(request);
      return sendJson(response, 200, await runtime.submitChatPrompt(parseChatInput(payload)));
    }

    if (method === "GET" && url.pathname === "/api/context") {
      return sendJson(response, 200, await runtime.getContextSnapshot());
    }

    if (method === "POST" && url.pathname === "/api/context") {
      const payload = await readJsonBody(request);
      return sendJson(response, 200, await runtime.updateContextState(parseContextStateInput(payload)));
    }

    if (method === "POST" && url.pathname === "/api/messages") {
      const payload = await readJsonBody(request);
      return sendJson(response, 200, await runtime.recordMessage(parseMessageInput(payload)));
    }

    if (method === "GET" && url.pathname === "/api/events") {
      return streamEvents(request, response);
    }

    sendJson(response, 404, { error: `No route for ${method} ${url.pathname}.` });
  } catch (error) {
    sendJson(response, 400, {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function serveAsset(response: ServerResponse, assetName: string, contentType: string): Promise<void> {
  const assetPath = path.join(repositoryRoot, "ai", "dashboard", "static", assetName);
  const body = await readFile(assetPath, "utf8");
  response.statusCode = 200;
  response.setHeader("content-type", contentType);
  response.end(body);
}

async function serveNamedAsset(response: ServerResponse, relativeAssetPath: string): Promise<void> {
  const assetPath = path.join(repositoryRoot, "ai", "dashboard", "static", relativeAssetPath);
  const body = await readFile(assetPath);
  response.statusCode = 200;
  response.setHeader("content-type", contentTypeForAsset(assetPath));
  response.end(body);
}

async function streamEvents(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.statusCode = 200;
  response.setHeader("content-type", "text/event-stream; charset=utf-8");
  response.setHeader("cache-control", "no-cache, no-transform");
  response.setHeader("connection", "keep-alive");

  response.write(`data: ${JSON.stringify({ type: "overview", overview: await runtime.getOverview() })}\n\n`);

  const unsubscribe = runtime.subscribe((event) => {
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  });

  const keepAlive = setInterval(() => {
    response.write(": keep-alive\n\n");
  }, 15000);

  request.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
    response.end();
  });
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(`${JSON.stringify(body, null, 2)}\n`);
}

function contentTypeForAsset(assetPath: string): string {
  if (assetPath.endsWith(".svg")) {
    return "image/svg+xml; charset=utf-8";
  }

  if (assetPath.endsWith(".png")) {
    return "image/png";
  }

  if (assetPath.endsWith(".jpg") || assetPath.endsWith(".jpeg")) {
    return "image/jpeg";
  }

  return "application/octet-stream";
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {};
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function parseTaskRequest(value: unknown): TaskRequest {
  if (!isRecord(value) || !isRecord(value.capabilities)) {
    throw new Error("Task requests must include a capabilities object.");
  }

  const task: TaskRequest = {
    id: readRequiredString(value.id, "id"),
    title: readRequiredString(value.title, "title"),
    description: readRequiredString(value.description, "description"),
    taskType: readTaskType(value.taskType),
    targetDirectory: readRequiredString(value.targetDirectory, "targetDirectory"),
    capabilities: {
      requiresApi: readRequiredBoolean(value.capabilities.requiresApi, "capabilities.requiresApi"),
      endpointCount: readRequiredNumber(value.capabilities.endpointCount, "capabilities.endpointCount"),
      requiresPersistence: readRequiredBoolean(value.capabilities.requiresPersistence, "capabilities.requiresPersistence"),
      hasExistingDatabase: readRequiredBoolean(value.capabilities.hasExistingDatabase, "capabilities.hasExistingDatabase"),
      changesCode: readRequiredBoolean(value.capabilities.changesCode, "capabilities.changesCode"),
    },
  };

  const executionMode = readOptionalExecutionMode(value.executionMode);
  const maxRetries = readOptionalNumber(value.maxRetries, "maxRetries");
  const constraints = readOptionalStringArray(value.constraints, "constraints");
  const touchesSecuritySurface = readOptionalBoolean(
    value.capabilities.touchesSecuritySurface,
    "capabilities.touchesSecuritySurface",
  );

  if (executionMode) {
    task.executionMode = executionMode;
  }

  if (typeof maxRetries === "number") {
    task.maxRetries = maxRetries;
  }

  if (constraints) {
    task.constraints = constraints;
  }

  if (typeof touchesSecuritySurface === "boolean") {
    task.capabilities.touchesSecuritySurface = touchesSecuritySurface;
  }

  return task;
}

function parseIntegrationInput(value: unknown): {
  id?: string;
  type: IntegrationType;
  name: string;
  enabled?: boolean;
  settings?: Record<string, string>;
  notes?: string;
} {
  if (!isRecord(value)) {
    throw new Error("Integration payload must be an object.");
  }

  const integration: {
    id?: string;
    type: IntegrationType;
    name: string;
    enabled?: boolean;
    settings?: Record<string, string>;
    notes?: string;
  } = {
    type: readIntegrationType(value.type),
    name: readRequiredString(value.name, "name"),
  };

  const id = readOptionalString(value.id, "id");
  const enabled = readOptionalBoolean(value.enabled, "enabled");
  const settings = readOptionalStringMap(value.settings, "settings");
  const notes = readOptionalString(value.notes, "notes");

  if (id) {
    integration.id = id;
  }

  if (typeof enabled === "boolean") {
    integration.enabled = enabled;
  }

  if (settings) {
    integration.settings = settings;
  }

  if (notes) {
    integration.notes = notes;
  }

  return integration;
}

function parseMessageInput(value: unknown): {
  direction: "inbound" | "outbound";
  sender: string;
  body: string;
  runId?: string;
  integrationId?: string;
  transport?: string;
} {
  if (!isRecord(value)) {
    throw new Error("Message payload must be an object.");
  }

  const direction = value.direction === "inbound" ? "inbound" : "outbound";

  const message: {
    direction: "inbound" | "outbound";
    sender: string;
    body: string;
    runId?: string;
    integrationId?: string;
    transport?: string;
  } = {
    direction,
    sender: readRequiredString(value.sender, "sender"),
    body: readRequiredString(value.body, "body"),
  };

  const runId = readOptionalString(value.runId, "runId");
  const integrationId = readOptionalString(value.integrationId, "integrationId");
  const transport = readOptionalString(value.transport, "transport");

  if (runId) {
    message.runId = runId;
  }

  if (integrationId) {
    message.integrationId = integrationId;
  }

  if (transport) {
    message.transport = transport;
  }

  return message;
}

function parseChatInput(value: unknown): {
  sender: string;
  body: string;
  runId?: string;
  integrationId?: string;
} {
  if (!isRecord(value)) {
    throw new Error("Chat payload must be an object.");
  }

  const payload: {
    sender: string;
    body: string;
    runId?: string;
    integrationId?: string;
  } = {
    sender: readRequiredString(value.sender, "sender"),
    body: readRequiredString(value.body, "body"),
  };

  const runId = readOptionalString(value.runId, "runId");
  const integrationId = readOptionalString(value.integrationId, "integrationId");

  if (runId) {
    payload.runId = runId;
  }

  if (integrationId) {
    payload.integrationId = integrationId;
  }

  return payload;
}

function readTaskType(value: unknown): TaskRequest["taskType"] {
  if (value === "feature" || value === "bugfix" || value === "refactor") {
    return value;
  }

  throw new Error(`Unsupported taskType "${String(value)}".`);
}

function readOptionalExecutionMode(value: unknown): TaskRequest["executionMode"] | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }

  if (value === "dry_run" || value === "apply") {
    return value;
  }

  throw new Error(`Unsupported executionMode "${String(value)}".`);
}

function readIntegrationType(value: unknown): IntegrationType {
  if (value === "slack" || value === "telegram" || value === "signal" || value === "discord" || value === "webhook") {
    return value;
  }

  throw new Error(`Unsupported integration type "${String(value)}".`);
}

function parseContextStateInput(value: unknown): {
  documents?: Record<string, { enabled: boolean }>;
  controls?: Record<string, boolean | number | string>;
} {
  if (!isRecord(value)) {
    throw new Error("Context payload must be an object.");
  }

  const payload: {
    documents?: Record<string, { enabled: boolean }>;
    controls?: Record<string, boolean | number | string>;
  } = {};

  if (isRecord(value.documents)) {
    payload.documents = Object.fromEntries(
      Object.entries(value.documents).map(([key, entry]) => {
        if (!isRecord(entry) || typeof entry.enabled !== "boolean") {
          throw new Error(`Context document "${key}" must provide a boolean enabled value.`);
        }

        return [key, { enabled: entry.enabled }] as const;
      }),
    );
  }

  if (isRecord(value.controls)) {
    payload.controls = Object.fromEntries(
      Object.entries(value.controls).map(([key, entry]) => {
        if (!isPrimitiveControlValue(entry)) {
          throw new Error(`Context control "${key}" must be a boolean, number, or string.`);
        }

        return [key, entry] as const;
      }),
    );
  }

  return payload;
}

function readRequiredString(value: unknown, fieldName: string): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }

  throw new Error(`Field "${fieldName}" must be a non-empty string.`);
}

function readOptionalString(value: unknown, fieldName: string): string | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }

  return readRequiredString(value, fieldName);
}

function readRequiredBoolean(value: unknown, fieldName: string): boolean {
  if (typeof value === "boolean") {
    return value;
  }

  throw new Error(`Field "${fieldName}" must be a boolean.`);
}

function readOptionalBoolean(value: unknown, fieldName: string): boolean | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }

  return readRequiredBoolean(value, fieldName);
}

function readRequiredNumber(value: unknown, fieldName: string): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  throw new Error(`Field "${fieldName}" must be a finite number.`);
}

function readOptionalNumber(value: unknown, fieldName: string): number | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }

  return readRequiredNumber(value, fieldName);
}

function readOptionalStringArray(value: unknown, fieldName: string): string[] | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }

  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    throw new Error(`Field "${fieldName}" must be an array of strings.`);
  }

  return value.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function readOptionalStringMap(value: unknown, fieldName: string): Record<string, string> | undefined {
  if (typeof value === "undefined") {
    return undefined;
  }

  if (!isRecord(value)) {
    throw new Error(`Field "${fieldName}" must be an object of string values.`);
  }

  const entries = Object.entries(value).map(([key, entry]) => {
    if (typeof entry !== "string") {
      throw new Error(`Field "${fieldName}.${key}" must be a string.`);
    }

    return [key, entry] as const;
  });

  return Object.fromEntries(entries);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrimitiveControlValue(value: unknown): value is boolean | number | string {
  return typeof value === "boolean" || typeof value === "number" || typeof value === "string";
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
