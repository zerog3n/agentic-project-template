import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import type {
  AppliedFileChange,
  CommandResult,
  FileChange,
  FileExecutionResult,
} from "../types.js";

interface ApplyOptions {
  cwd: string;
  dryRun?: boolean;
}

interface RunOptions {
  cwd: string;
  dryRun?: boolean;
}

export class ExecutionEngine {
  constructor(private readonly workspaceRoot: string) {}

  // File mutations and shell execution are centralized here so guardrails can
  // validate proposed actions before anything touches the target workspace.
  async applyFileChanges(changes: FileChange[], options: ApplyOptions): Promise<FileExecutionResult> {
    const appliedChanges: AppliedFileChange[] = [];

    for (const change of changes) {
      const targetPath = resolveWithinBase(options.cwd, change.path, this.workspaceRoot);
      const existingContent = await safeRead(targetPath);
      const before = change.before ?? existingContent ?? "";
      const after = change.after ?? "";
      const stats = getLineDiffStats(before, after);
      const skipped = options.dryRun === true;

      if (!skipped) {
        if (typeof change.before === "string" && existingContent !== change.before) {
          throw new Error(`File conflict detected for ${change.path}. Existing content did not match expected "before" state.`);
        }

        if (change.action === "delete") {
          if (existingContent !== null) {
            await rm(targetPath);
          }
        } else {
          await mkdir(path.dirname(targetPath), { recursive: true });
          await writeFile(targetPath, after, "utf8");
        }
      }

      appliedChanges.push({
        path: change.path,
        action: change.action,
        linesAdded: stats.linesAdded,
        linesRemoved: stats.linesRemoved,
        skipped,
      });
    }

    return { appliedChanges };
  }

  async runCommands(commands: string[], options: RunOptions): Promise<CommandResult[]> {
    const results: CommandResult[] = [];
    const commandCwd = resolveWithinWorkspace(options.cwd, this.workspaceRoot);

    for (const command of commands) {
      if (options.dryRun) {
        results.push({
          command,
          exitCode: null,
          stdout: "",
          stderr: "",
          durationMs: 0,
          skipped: true,
        });
        continue;
      }

      const result = await new Promise<CommandResult>((resolve) => {
        const startedAt = Date.now();
        const child = spawn(command, {
          cwd: commandCwd,
          shell: true,
          stdio: ["ignore", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";

        child.stdout.on("data", (chunk) => {
          stdout += String(chunk);
        });

        child.stderr.on("data", (chunk) => {
          stderr += String(chunk);
        });

        child.on("error", (error) => {
          resolve({
            command,
            exitCode: 1,
            stdout,
            stderr: `${stderr}${stderr ? "\n" : ""}${error.message}`,
            durationMs: Date.now() - startedAt,
            skipped: false,
          });
        });

        child.on("close", (exitCode) => {
          resolve({
            command,
            exitCode,
            stdout,
            stderr,
            durationMs: Date.now() - startedAt,
            skipped: false,
          });
        });
      });

      results.push(result);
    }

    return results;
  }
}

async function safeRead(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

function resolveWithinBase(baseDirectory: string, relativePath: string, workspaceRoot: string): string {
  const base = resolveWithinWorkspace(baseDirectory, workspaceRoot);
  const resolved = path.resolve(base, relativePath);

  if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) {
    throw new Error(`Refusing to write outside the target directory: ${relativePath}`);
  }

  return resolved;
}

function resolveWithinWorkspace(candidatePath: string, workspaceRoot: string): string {
  const workspace = path.resolve(workspaceRoot);
  const resolved = path.resolve(workspace, candidatePath);

  if (resolved !== workspace && !resolved.startsWith(`${workspace}${path.sep}`)) {
    throw new Error(`Refusing to access a path outside the project directory: ${candidatePath}`);
  }

  return resolved;
}

function getLineDiffStats(before: string, after: string): { linesAdded: number; linesRemoved: number } {
  const beforeLines = normalizeLines(before);
  const afterLines = normalizeLines(after);
  let prefix = 0;
  let beforeSuffix = beforeLines.length - 1;
  let afterSuffix = afterLines.length - 1;

  while (
    prefix <= beforeSuffix &&
    prefix <= afterSuffix &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix += 1;
  }

  while (
    beforeSuffix >= prefix &&
    afterSuffix >= prefix &&
    beforeLines[beforeSuffix] === afterLines[afterSuffix]
  ) {
    beforeSuffix -= 1;
    afterSuffix -= 1;
  }

  return {
    linesAdded: Math.max(0, afterSuffix - prefix + 1),
    linesRemoved: Math.max(0, beforeSuffix - prefix + 1),
  };
}

function normalizeLines(content: string): string[] {
  if (content.length === 0) {
    return [];
  }

  return content.split("\n");
}
