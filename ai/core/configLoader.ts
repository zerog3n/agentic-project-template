import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse, stringify } from "yaml";

export async function loadYamlFile<T>(filePath: string): Promise<T> {
  const content = await readFile(filePath, "utf8");
  return parse(content) as T;
}

export async function loadOptionalYamlFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    return await loadYamlFile<T>(filePath);
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";

    if (code === "ENOENT") {
      return fallback;
    }

    throw error;
  }
}

export async function saveYamlFile(filePath: string, value: unknown): Promise<void> {
  await writeFile(filePath, `${stringify(value)}`, "utf8");
}

export async function loadMarkdownDirectory(directoryPath: string): Promise<Record<string, string>> {
  const entries = await readdir(directoryPath, { withFileTypes: true });
  const documents: Record<string, string> = {};

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) {
      continue;
    }

    const filePath = path.join(directoryPath, entry.name);
    const key = entry.name.replace(/\.md$/, "").replaceAll("-", "_");
    documents[key] = await readFile(filePath, "utf8");
  }

  return documents;
}
