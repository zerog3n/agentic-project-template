import type { DecisionEngine } from "../core/decisionEngine.js";
import type {
  BuilderOutput,
  FileChange,
  PlanStep,
  TaskRequest,
} from "../types.js";

interface EndpointDefinition {
  routePath: string;
  handlerName: string;
  responseMessage: string;
}

export class BuilderAgent {
  constructor(private readonly decisionEngine: DecisionEngine) {}

  async execute(
    step: PlanStep,
    request: TaskRequest,
    contextDocuments: Record<string, string>,
    builderId: string,
  ): Promise<BuilderOutput> {
    const decisions = await this.decisionEngine.evaluate(
      ["architecture", "api-design", "security"],
      buildDecisionVariables(request, contextDocuments),
    );

    const endpoint = inferEndpoint(request);
    const fileChanges = buildFileChangesForStep(step, endpoint);

    return {
      agent: "builder",
      builderId,
      stepId: step.id,
      ownedPaths: [...step.ownedPaths],
      rationale: "Generated the smallest implementation slice that satisfies the active architecture, API, and security rules for the owned paths.",
      decisions,
      fileChanges,
      commands: [],
      notes: [
        `Assigned builder: ${builderId}`,
        `Target directory: ${request.targetDirectory}`,
        `Loaded context documents: ${Object.keys(contextDocuments).sort().join(", ")}`,
        `Generated ${fileChanges.length} file changes for step "${step.title}".`,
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
    new_feature: request.taskType === "feature",
    requires_api: request.capabilities.requiresApi,
    endpoint_count: request.capabilities.endpointCount,
    requires_persistence: request.capabilities.requiresPersistence,
    has_existing_database: request.capabilities.hasExistingDatabase,
    changes_code: request.capabilities.changesCode,
    context_product_loaded: Boolean(contextDocuments.product),
    context_constraints_loaded: Boolean(contextDocuments.constraints),
    context_tech_stack_loaded: Boolean(contextDocuments.tech_stack),
  };
}

function inferEndpoint(request: TaskRequest): EndpointDefinition {
  const lowerText = `${request.title} ${request.description}`.toLowerCase();

  if (lowerText.includes("health")) {
    return {
      routePath: "/api/v1/health",
      handlerName: "handleHealth",
      responseMessage: "healthy",
    };
  }

  return {
    routePath: "/api/v1/hello",
    handlerName: "handleHello",
    responseMessage: "hello from agentic system",
  };
}

function buildFileChangesForStep(step: PlanStep, endpoint: EndpointDefinition): FileChange[] {
  switch (step.id) {
    case "build-api-runtime":
      return buildApiRuntimeFiles(endpoint);
    case "build-api-entrypoint":
      return buildApiEntrypointFile();
    default:
      return [];
  }
}

function buildApiRuntimeFiles(endpoint: EndpointDefinition): FileChange[] {
  const packageJson = JSON.stringify(
    {
      name: "generated-rest-api",
      version: "1.0.0",
      private: true,
      type: "module",
      scripts: {
        build: "tsc -p tsconfig.json",
        start: "node dist/src/main.js",
        test: "yarn build && node --test dist/test/server.test.js",
      },
    },
    null,
    2,
  );

  const tsconfig = JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        rootDir: ".",
        outDir: "dist",
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
      },
      include: ["src/**/*.ts", "test/**/*.ts"],
    },
    null,
    2,
  );

  const serverSource = `import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

interface ApiSuccessResponse {
  message: string;
}

interface ApiErrorResponse {
  error: string;
}

function sendJson(response: ServerResponse, statusCode: number, payload: ApiSuccessResponse | ApiErrorResponse): void {
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(payload));
}

export function ${endpoint.handlerName}(request: IncomingMessage, response: ServerResponse): void {
  if ((request.method ?? "GET") !== "GET") {
    sendJson(response, 405, { error: "Method Not Allowed" });
    return;
  }

  sendJson(response, 200, { message: "${endpoint.responseMessage}" });
}

export function handleRequest(request: IncomingMessage, response: ServerResponse): void {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;

  if (pathname === "${endpoint.routePath}") {
    ${endpoint.handlerName}(request, response);
    return;
  }

  sendJson(response, 404, { error: "Not Found" });
}

export function createServer(): Server {
  return createHttpServer(handleRequest);
}

export async function startServer(port: number): Promise<Server> {
  const server = createServer();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });

  return server;
}
`;

  return [
    {
      path: "package.json",
      action: "create",
      reason: "Create an isolated Node package for the generated API service.",
      after: `${packageJson}\n`,
    },
    {
      path: "tsconfig.json",
      action: "create",
      reason: "Configure TypeScript compilation for the generated API service.",
      after: `${tsconfig}\n`,
    },
    {
      path: "src/server.ts",
      action: "create",
      reason: "Implement the versioned REST endpoint with explicit 404 and 405 handling.",
      after: serverSource,
    },
  ];
}

function buildApiEntrypointFile(): FileChange[] {
  const mainSource = `import { startServer } from "./server.js";

const port = Number(process.env.PORT ?? 3000);

startServer(port)
  .then(() => {
    process.stdout.write(\`REST API listening on http://127.0.0.1:\${port}\\n\`);
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(\`Failed to start server: \${message}\\n\`);
    process.exitCode = 1;
  });
`;

  return [
    {
      path: "src/main.ts",
      action: "create",
      reason: "Start the generated REST API server from the compiled entrypoint.",
      after: mainSource,
    },
  ];
}
