import type { ExecutionMode, TaskRequest } from "./types.js";

interface SampleTaskOptions {
  id?: string;
  targetDirectory?: string;
  executionMode?: ExecutionMode;
}

export function createSampleRestApiTask(options: SampleTaskOptions = {}): TaskRequest {
  return {
    id: options.id ?? "sample-rest-api",
    title: "Build a simple REST API with one endpoint",
    description: "Create one REST endpoint that returns a greeting payload and follows deterministic guardrails.",
    taskType: "feature",
    targetDirectory: options.targetDirectory ?? "tmp/sample-rest-api",
    executionMode: options.executionMode ?? "dry_run",
    capabilities: {
      requiresApi: true,
      endpointCount: 1,
      requiresPersistence: false,
      hasExistingDatabase: false,
      changesCode: true,
      touchesSecuritySurface: true,
    },
  };
}
