import type { DecisionEngine } from "../core/decisionEngine.js";
import type {
  BuilderOutput,
  CommandResult,
  FileChange,
  PlanStep,
  TaskRequest,
  TesterOutput,
} from "../types.js";

export class TesterAgent {
  constructor(private readonly decisionEngine: DecisionEngine) {}

  async prepare(
    steps: PlanStep[],
    request: TaskRequest,
    builderOutputs: BuilderOutput[],
    contextDocuments: Record<string, string>,
  ): Promise<TesterOutput> {
    const decisions = await this.decisionEngine.evaluate(
      ["testing", "security"],
      buildDecisionVariables(request, contextDocuments),
    );

    const mergedChanges = builderOutputs.flatMap((output) => output.fileChanges);
    const testFiles = request.capabilities.requiresApi
      ? buildApiTests(findServerFile(mergedChanges))
      : [];

    return {
      agent: "tester",
      batchId: createBatchId(steps),
      stepIds: steps.map((step) => step.id),
      status: "not_run",
      decisions,
      testFiles,
      commands: testFiles.length > 0 ? ["npm test"] : [],
      results: [],
      notes: [
        "Prepared test assets before execution.",
        `Loaded context documents: ${Object.keys(contextDocuments).sort().join(", ")}`,
        `Planned ${testFiles.length} test file changes for ${steps.length} builder step(s).`,
      ],
    };
  }

  finalize(
    prepared: TesterOutput,
    results: CommandResult[],
    executionMode: TaskRequest["executionMode"],
  ): TesterOutput {
    if (executionMode !== "apply") {
      return {
        ...prepared,
        status: "not_run",
        results,
        notes: [...prepared.notes, "Execution mode is dry_run, so tests were not executed."],
      };
    }

    const failed = results.some((result) => (result.exitCode ?? 1) !== 0);

    return {
      ...prepared,
      status: failed ? "failed" : "passed",
      results,
      notes: [...prepared.notes, failed ? "At least one test command failed." : "All test commands passed."],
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

function createBatchId(steps: PlanStep[]): string {
  return steps.map((step) => step.id).sort().join("+");
}

function findServerFile(fileChanges: FileChange[]): FileChange {
  const serverFile = fileChanges.find((change) => change.path === "src/server.ts");

  if (!serverFile) {
    throw new Error("Cannot build tests without src/server.ts in the builder output batch.");
  }

  return serverFile;
}

function buildApiTests(serverFile: FileChange): FileChange[] {
  const route = extractFirstRoutePath(serverFile.after ?? "");
  const responseMessage = extractResponseMessage(serverFile.after ?? "");

  const testSource = `import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "../src/server.js";

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = createServer();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();

  if (!address || typeof address === "string") {
    throw new Error("Expected an IPv4 address from the test server.");
  }

  try {
    await run(\`http://127.0.0.1:\${address.port}\`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error?: Error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });
  }
}

test("GET ${route} returns the expected JSON payload", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(\`\${baseUrl}${route}\`);
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.message, "${responseMessage}");
  });
});

test("POST ${route} returns 405", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(\`\${baseUrl}${route}\`, { method: "POST" });
    const payload = await response.json();

    assert.equal(response.status, 405);
    assert.equal(payload.error, "Method Not Allowed");
  });
});

test("Unknown routes return 404", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(\`\${baseUrl}/api/v1/missing\`);
    const payload = await response.json();

    assert.equal(response.status, 404);
    assert.equal(payload.error, "Not Found");
  });
});
`;

  return [
    {
      path: "test/server.test.ts",
      action: "create",
      reason: "Validate happy-path, method-gating, and unknown-route behavior for the generated API.",
      after: testSource,
    },
  ];
}

function extractFirstRoutePath(source: string): string {
  const match = source.match(/pathname === "([^"]+)"/);

  if (!match?.[1]) {
    throw new Error("Unable to determine the generated route path from src/server.ts.");
  }

  return match[1];
}

function extractResponseMessage(source: string): string {
  const match = source.match(/message: "([^"]+)"/);

  if (!match?.[1]) {
    throw new Error("Unable to determine the generated response message from src/server.ts.");
  }

  return match[1];
}
