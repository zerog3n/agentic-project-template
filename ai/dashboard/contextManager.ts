import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { loadOptionalYamlFile, saveYamlFile } from "../core/configLoader.js";
import type {
  ContextControlDefinition,
  ContextControlValue,
  DashboardContextSnapshot,
  ContextDocumentState,
} from "../types.js";

interface DashboardControlDocument {
  version: number;
  controls: ContextControlDefinition[];
}

interface DashboardContextStateDocument {
  version: number;
  documents: Record<string, { enabled: boolean }>;
  controls: Record<string, boolean | number | string>;
  updatedAt?: string;
}

const DEFAULT_CONTROL_DOCUMENT: DashboardControlDocument = {
  version: 1,
  controls: [],
};

const DEFAULT_STATE_DOCUMENT: DashboardContextStateDocument = {
  version: 1,
  documents: {},
  controls: {},
};

export class ContextManager {
  constructor(private readonly repositoryRoot: string) {}

  async getSnapshot(): Promise<DashboardContextSnapshot> {
    const [controlsDocument, stateDocument, documents] = await Promise.all([
      loadOptionalYamlFile<DashboardControlDocument>(this.getControlsPath(), DEFAULT_CONTROL_DOCUMENT),
      loadOptionalYamlFile<DashboardContextStateDocument>(this.getStatePath(), DEFAULT_STATE_DOCUMENT),
      this.loadContextDocuments(),
    ]);

    return {
      documents: documents.map((document) => ({
        ...document,
        enabled: stateDocument.documents[document.id]?.enabled ?? true,
      })),
      controls: controlsDocument.controls.map((control) => materializeControl(control, stateDocument.controls[control.id])),
      updatedAt: stateDocument.updatedAt ?? new Date(0).toISOString(),
    };
  }

  async updateState(input: {
    documents?: Record<string, { enabled: boolean }>;
    controls?: Record<string, boolean | number | string>;
  }): Promise<DashboardContextSnapshot> {
    const stateDocument = await loadOptionalYamlFile<DashboardContextStateDocument>(this.getStatePath(), DEFAULT_STATE_DOCUMENT);

    const nextState: DashboardContextStateDocument = {
      version: 1,
      documents: {
        ...stateDocument.documents,
        ...(input.documents ?? {}),
      },
      controls: {
        ...stateDocument.controls,
        ...(input.controls ?? {}),
      },
      updatedAt: new Date().toISOString(),
    };

    await saveYamlFile(this.getStatePath(), nextState);
    return this.getSnapshot();
  }

  private async loadContextDocuments(): Promise<ContextDocumentState[]> {
    const directoryPath = path.join(this.repositoryRoot, ".agents", "context");
    const entries = await readdir(directoryPath, { withFileTypes: true });
    const fileNames = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort();

    const documents = await Promise.all(
      fileNames.map(async (fileName) => {
        const content = await readFile(path.join(directoryPath, fileName), "utf8");
        return {
          id: fileName.replace(/\.md$/, ""),
          name: humanizeName(fileName.replace(/\.md$/, "")),
          fileName,
          enabled: true,
          content,
          summary: summarizeDocument(content),
        };
      }),
    );

    return documents;
  }

  private getControlsPath(): string {
    return path.join(this.repositoryRoot, ".agents", "context", "dashboard-controls.yaml");
  }

  private getStatePath(): string {
    return path.join(this.repositoryRoot, ".agents", "context", "dashboard-state.yaml");
  }
}

function materializeControl(
  definition: ContextControlDefinition,
  storedValue: boolean | number | string | undefined,
): ContextControlValue {
  const control: ContextControlValue = {
    id: definition.id,
    type: definition.type,
    value: storedValue ?? defaultControlValue(definition),
    label: definition.label,
  };

  if (definition.description) {
    control.description = definition.description;
  }

  if (definition.options) {
    control.options = definition.options;
  }

  if (definition.group) {
    control.group = definition.group;
  }

  return control;
}

function defaultControlValue(definition: ContextControlDefinition): boolean | number | string {
  if (typeof definition.default !== "undefined") {
    return definition.default;
  }

  switch (definition.type) {
    case "boolean":
      return false;
    case "number":
      return 0;
    case "enum":
      return definition.options?.[0] ?? "";
    case "string":
    default:
      return "";
  }
}

function humanizeName(input: string): string {
  return input
    .split(/[-_]/g)
    .filter((part) => part.length > 0)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ");
}

function summarizeDocument(content: string): string {
  const lines = content
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  return lines[0] ?? "No summary available.";
}
