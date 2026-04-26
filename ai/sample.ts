import { OrchestratorAgent } from "./agents/orchestrator.js";
import { createSampleRestApiTask } from "./sampleTask.js";

async function main(): Promise<void> {
  const orchestrator = new OrchestratorAgent(process.cwd());
  const result = await orchestrator.runTask(createSampleRestApiTask());

  const generatedServer = result.state.builderOutputs
    .flatMap((output) => output.fileChanges)
    .find((change) => change.path === "src/server.ts")?.after;

  process.stdout.write(
    `${JSON.stringify(
      {
        plannerOutput: result.state.plan,
        builderAssignments: result.state.builderOutputs.map((output) => ({
          builderId: output.builderId,
          stepId: output.stepId,
          ownedPaths: output.ownedPaths,
        })),
        decisionRulesApplied: result.appliedDecisions.map((decision) => ({
          id: decision.id,
          action: decision.action,
        })),
        finalGeneratedCode: generatedServer,
      },
      null,
      2,
    )}\n`,
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
