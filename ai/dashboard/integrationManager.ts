import path from "node:path";
import { loadOptionalYamlFile, saveYamlFile } from "../core/configLoader.js";
import type {
  IntegrationCatalog,
  IntegrationConfig,
  IntegrationDeliveryResult,
  IntegrationType,
} from "../types.js";

interface IntegrationInput {
  id?: string;
  type: IntegrationType;
  name: string;
  enabled?: boolean;
  settings?: Record<string, string>;
  notes?: string;
}

const EMPTY_CATALOG: IntegrationCatalog = {
  version: 1,
  integrations: [],
};

export class IntegrationManager {
  private catalog: IntegrationCatalog = EMPTY_CATALOG;
  private loaded = false;

  constructor(private readonly repositoryRoot: string) {}

  async load(): Promise<void> {
    if (this.loaded) {
      return;
    }

    const filePath = this.getFilePath();
    this.catalog = await loadOptionalYamlFile<IntegrationCatalog>(filePath, EMPTY_CATALOG);
    this.loaded = true;
  }

  async list(): Promise<IntegrationConfig[]> {
    await this.load();
    return this.catalog.integrations
      .slice()
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((integration) => cloneJson(integration));
  }

  async get(id: string): Promise<IntegrationConfig | undefined> {
    await this.load();
    const integration = this.catalog.integrations.find((candidate) => candidate.id === id);
    return integration ? cloneJson(integration) : undefined;
  }

  async upsert(input: IntegrationInput): Promise<IntegrationConfig> {
    await this.load();
    const now = new Date().toISOString();
    const existingIndex = input.id
      ? this.catalog.integrations.findIndex((integration) => integration.id === input.id)
      : -1;

    const current = existingIndex >= 0 ? this.catalog.integrations[existingIndex] : undefined;
    const integration: IntegrationConfig = {
      id: current?.id ?? input.id ?? createIntegrationId(input.type, input.name),
      type: input.type,
      name: input.name.trim(),
      enabled: input.enabled ?? current?.enabled ?? true,
      settings: sanitizeSettings(input.settings ?? current?.settings ?? {}),
      createdAt: current?.createdAt ?? now,
      updatedAt: now,
    };

    if (input.notes?.trim()) {
      integration.notes = input.notes.trim();
    } else if (current?.notes) {
      integration.notes = current.notes;
    }

    if (existingIndex >= 0) {
      this.catalog.integrations[existingIndex] = integration;
    } else {
      this.catalog.integrations.push(integration);
    }

    await saveYamlFile(this.getFilePath(), this.catalog);
    return cloneJson(integration);
  }

  async deliverMessage(
    integrationId: string,
    payload: { sender: string; body: string; runId?: string },
  ): Promise<IntegrationDeliveryResult> {
    await this.load();
    const integration = this.catalog.integrations.find((candidate) => candidate.id === integrationId);

    if (!integration) {
      return {
        delivered: false,
        message: `Unknown integration "${integrationId}".`,
      };
    }

    if (!integration.enabled) {
      return {
        delivered: false,
        message: `Integration "${integration.name}" is disabled.`,
      };
    }

    try {
      switch (integration.type) {
        case "slack":
          return await this.deliverSlackMessage(integration, payload);
        case "telegram":
          return await this.deliverTelegramMessage(integration, payload);
        case "discord":
          return await this.deliverDiscordMessage(integration, payload);
        case "signal":
          return this.deliverSignalMessage(integration);
        case "webhook":
          return await this.deliverWebhookMessage(integration, payload);
        default:
          return {
            delivered: false,
            message: `Unsupported integration type "${integration.type satisfies never}".`,
          };
      }
    } catch (error) {
      return {
        delivered: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async deliverSlackMessage(
    integration: IntegrationConfig,
    payload: { sender: string; body: string; runId?: string },
  ): Promise<IntegrationDeliveryResult> {
    const token = readEnvValue(integration.settings.botTokenEnv);
    const channel = integration.settings.channel?.trim() ?? "";

    if (!token) {
      return {
        delivered: false,
        message: `Slack integration "${integration.name}" requires a bot token env var.`,
      };
    }

    if (!channel) {
      return {
        delivered: false,
        message: `Slack integration "${integration.name}" requires a channel.`,
      };
    }

    const response = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        channel,
        text: formatOutboundMessage(payload),
      }),
    });

    const result = await readJsonBody(response);
    const ok = response.ok && isSlackOk(result);

    return {
      delivered: ok,
      message: ok ? `Delivered to Slack channel ${channel}.` : `Slack delivery failed: ${readSlackError(result)}`,
      statusCode: response.status,
    };
  }

  private async deliverWebhookMessage(
    integration: IntegrationConfig,
    payload: { sender: string; body: string; runId?: string },
  ): Promise<IntegrationDeliveryResult> {
    const targetUrl = readEnvValue(integration.settings.urlEnv);

    if (!targetUrl) {
      return {
        delivered: false,
        message: `Webhook integration "${integration.name}" requires a url env var.`,
      };
    }

    const response = await fetch(targetUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        sender: payload.sender,
        body: payload.body,
        runId: payload.runId,
        integrationId: integration.id,
      }),
    });

    const responseText = await response.text();

    return {
      delivered: response.ok,
      message: response.ok
        ? `Delivered to webhook ${integration.name}.`
        : `Webhook delivery failed: ${response.status} ${truncate(responseText)}`,
      statusCode: response.status,
    };
  }

  private async deliverTelegramMessage(
    integration: IntegrationConfig,
    payload: { sender: string; body: string; runId?: string },
  ): Promise<IntegrationDeliveryResult> {
    const botToken = readEnvValue(integration.settings.botTokenEnv);
    const chatId = integration.settings.chatId?.trim() ?? "";

    if (!botToken || !chatId) {
      return {
        delivered: false,
        message: `Telegram integration "${integration.name}" requires botTokenEnv and chatId.`,
      };
    }

    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        chat_id: chatId,
        text: formatOutboundMessage(payload),
      }),
    });

    const result = await readJsonBody(response);
    const ok = response.ok && isObjectWithBoolean(result, "ok");

    return {
      delivered: ok,
      message: ok ? `Delivered to Telegram chat ${chatId}.` : `Telegram delivery failed.`,
      statusCode: response.status,
    };
  }

  private async deliverDiscordMessage(
    integration: IntegrationConfig,
    payload: { sender: string; body: string; runId?: string },
  ): Promise<IntegrationDeliveryResult> {
    const webhookUrl = readEnvValue(integration.settings.webhookEnv ?? integration.settings.urlEnv);

    if (!webhookUrl) {
      return {
        delivered: false,
        message: `Discord integration "${integration.name}" requires webhookEnv or urlEnv.`,
      };
    }

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({
        content: formatOutboundMessage(payload),
      }),
    });

    const responseText = await response.text();

    return {
      delivered: response.ok,
      message: response.ok
        ? `Delivered to Discord integration ${integration.name}.`
        : `Discord delivery failed: ${response.status} ${truncate(responseText)}`,
      statusCode: response.status,
    };
  }

  private deliverSignalMessage(integration: IntegrationConfig): IntegrationDeliveryResult {
    return {
      delivered: false,
      message: `Signal integration "${integration.name}" is stored and visible in the dashboard, but delivery is not implemented yet.`,
    };
  }

  private getFilePath(): string {
    return path.join(this.repositoryRoot, ".agents", "integrations.yaml");
  }
}

function createIntegrationId(type: IntegrationType, name: string): string {
  const normalized = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `${type}-${normalized || "integration"}`;
}

function sanitizeSettings(settings: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};

  for (const [rawKey, rawValue] of Object.entries(settings)) {
    const key = rawKey.trim();
    const value = rawValue.trim();

    if (key.length > 0 && value.length > 0) {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

function readEnvValue(variableName: string | undefined): string {
  if (!variableName) {
    return "";
  }

  return process.env[variableName]?.trim() ?? "";
}

function formatOutboundMessage(payload: { sender: string; body: string; runId?: string }): string {
  const prefix = payload.runId ? `[run ${payload.runId}] ` : "";
  return `${prefix}${payload.sender}: ${payload.body}`;
}

async function readJsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function isSlackOk(value: unknown): boolean {
  return typeof value === "object" && value !== null && "ok" in value && (value as { ok?: unknown }).ok === true;
}

function isObjectWithBoolean(value: unknown, property: string): boolean {
  return typeof value === "object" && value !== null && property in value && (value as Record<string, unknown>)[property] === true;
}

function readSlackError(value: unknown): string {
  if (typeof value === "object" && value !== null && "error" in value) {
    return String((value as { error?: unknown }).error ?? "unknown_error");
  }

  return "unknown_error";
}

function truncate(value: string, maxLength = 120): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}...`;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
