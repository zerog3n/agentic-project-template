import { readdir } from "node:fs/promises";
import path from "node:path";
import { loadYamlFile } from "./configLoader.js";
import type {
  DecisionEvaluationLog,
  DecisionMatch,
  DecisionRule,
  DecisionVariables,
} from "../types.js";

interface DecisionTableDocument {
  table: string;
  description?: string;
  rules: Array<{
    id: string;
    condition: string;
    action: string;
    rationale: string;
  }>;
}

type Primitive = boolean | number | string | null | undefined;

interface Token {
  type: "identifier" | "string" | "number" | "boolean" | "operator" | "paren";
  value: string;
}

const OPERATOR_TOKENS = ["&&", "||", "==", "!=", ">=", "<=", ">", "<", "!"] as const;

export function evaluateCondition(condition: string | boolean | number, variables: DecisionVariables): boolean {
  if (typeof condition === "boolean") {
    return condition;
  }

  if (typeof condition === "number") {
    return condition !== 0;
  }

  const parser = new ConditionParser(tokenize(condition), variables);
  return parser.parse();
}

export class DecisionEngine {
  private readonly tables = new Map<string, DecisionRule[]>();
  private readonly evaluationLog: DecisionEvaluationLog[] = [];
  private loaded = false;

  constructor(private readonly tablesDirectory: string) {}

  // Load the rule corpus once so every agent evaluates the same deterministic inputs.
  async load(): Promise<void> {
    if (this.loaded) {
      return;
    }

    const entries = await readdir(this.tablesDirectory, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".yaml"))
      .map((entry) => entry.name)
      .sort();

    for (const fileName of files) {
      const document = await loadYamlFile<DecisionTableDocument>(path.join(this.tablesDirectory, fileName));
      const rules = document.rules.map((rule) => ({
        table: document.table,
        id: rule.id,
        condition: rule.condition,
        action: rule.action,
        rationale: rule.rationale,
      }));

      this.tables.set(document.table, rules);
    }

    this.loaded = true;
  }

  async evaluate(tableNames: string[], variables: DecisionVariables): Promise<DecisionMatch[]> {
    await this.load();

    const matches: DecisionMatch[] = [];

    for (const tableName of tableNames) {
      const rules = this.tables.get(tableName) ?? [];

      for (const rule of rules) {
        const matched = evaluateCondition(rule.condition, variables);

        this.evaluationLog.push({
          table: tableName,
          ruleId: rule.id,
          condition: rule.condition,
          matched,
          timestamp: new Date().toISOString(),
        });

        if (matched) {
          matches.push({
            ...rule,
            variables: { ...variables },
          });
        }
      }
    }

    return matches;
  }

  getLog(): DecisionEvaluationLog[] {
    return [...this.evaluationLog];
  }

  getLogLength(): number {
    return this.evaluationLog.length;
  }

  getLogSince(startIndex: number): DecisionEvaluationLog[] {
    return this.evaluationLog.slice(startIndex).map((entry) => ({ ...entry }));
  }
}

class ConditionParser {
  private index = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly variables: DecisionVariables,
  ) {}

  parse(): boolean {
    const value = this.parseOrExpression();

    if (this.index < this.tokens.length) {
      const token = this.tokens[this.index];
      throw new Error(`Unexpected token "${token?.value ?? "unknown"}" while evaluating condition.`);
    }

    return Boolean(value);
  }

  private parseOrExpression(): Primitive {
    let left = this.parseAndExpression();

    while (this.matchOperator("||")) {
      const right = this.parseAndExpression();
      left = Boolean(left) || Boolean(right);
    }

    return left;
  }

  private parseAndExpression(): Primitive {
    let left = this.parseComparison();

    while (this.matchOperator("&&")) {
      const right = this.parseComparison();
      left = Boolean(left) && Boolean(right);
    }

    return left;
  }

  private parseComparison(): Primitive {
    let left = this.parseUnary();

    while (this.peekOperator("==", "!=", ">=", "<=", ">", "<")) {
      const operator = this.consume().value;
      const right = this.parseUnary();
      left = compareValues(left, right, operator);
    }

    return left;
  }

  private parseUnary(): Primitive {
    if (this.matchOperator("!")) {
      return !Boolean(this.parseUnary());
    }

    if (this.matchParen("(")) {
      const value = this.parseOrExpression();
      this.expectParen(")");
      return value;
    }

    return this.parsePrimary();
  }

  private parsePrimary(): Primitive {
    const token = this.consume();

    switch (token.type) {
      case "boolean":
        return token.value === "true";
      case "number":
        return Number(token.value);
      case "string":
        return token.value;
      case "identifier":
        return readVariable(token.value, this.variables);
      default:
        throw new Error(`Unexpected token "${token.value}" in condition.`);
    }
  }

  private peekOperator(...operators: string[]): boolean {
    const token = this.tokens[this.index];
    return token?.type === "operator" && operators.includes(token.value);
  }

  private matchOperator(operator: string): boolean {
    if (this.peekOperator(operator)) {
      this.index += 1;
      return true;
    }

    return false;
  }

  private matchParen(value: "(" | ")"): boolean {
    const token = this.tokens[this.index];

    if (token?.type === "paren" && token.value === value) {
      this.index += 1;
      return true;
    }

    return false;
  }

  private expectParen(value: "(" | ")"): void {
    if (!this.matchParen(value)) {
      throw new Error(`Expected "${value}" in condition.`);
    }
  }

  private consume(): Token {
    const token = this.tokens[this.index];

    if (!token) {
      throw new Error("Unexpected end of condition.");
    }

    this.index += 1;
    return token;
  }
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  while (index < input.length) {
    const character = input[index];

    if (!character) {
      break;
    }

    if (/\s/.test(character)) {
      index += 1;
      continue;
    }

    const operator = OPERATOR_TOKENS.find((candidate) => input.startsWith(candidate, index));

    if (operator) {
      tokens.push({ type: "operator", value: operator });
      index += operator.length;
      continue;
    }

    if (character === "(" || character === ")") {
      tokens.push({ type: "paren", value: character });
      index += 1;
      continue;
    }

    if (character === "'" || character === "\"") {
      const quote = character;
      index += 1;
      let value = "";

      while (index < input.length && input[index] !== quote) {
        value += input[index];
        index += 1;
      }

      if (input[index] !== quote) {
        throw new Error(`Unterminated string literal in condition "${input}".`);
      }

      index += 1;
      tokens.push({ type: "string", value });
      continue;
    }

    const numberMatch = input.slice(index).match(/^\d+(\.\d+)?/);
    if (numberMatch) {
      tokens.push({ type: "number", value: numberMatch[0] });
      index += numberMatch[0].length;
      continue;
    }

    const identifierMatch = input.slice(index).match(/^[A-Za-z_][A-Za-z0-9_.-]*/);
    if (identifierMatch) {
      const value = identifierMatch[0];
      tokens.push({
        type: value === "true" || value === "false" ? "boolean" : "identifier",
        value,
      });
      index += value.length;
      continue;
    }

    throw new Error(`Unsupported token near "${input.slice(index)}".`);
  }

  return tokens;
}

function readVariable(identifier: string, variables: DecisionVariables): Primitive {
  const parts = identifier.split(".");
  let current: unknown = variables;

  for (const part of parts) {
    if (typeof current !== "object" || current === null || !(part in current)) {
      return undefined;
    }

    current = (current as Record<string, unknown>)[part];
  }

  if (
    typeof current === "boolean" ||
    typeof current === "number" ||
    typeof current === "string" ||
    current === null ||
    typeof current === "undefined"
  ) {
    return current;
  }

  return undefined;
}

function compareValues(left: Primitive, right: Primitive, operator: string): boolean {
  switch (operator) {
    case "==":
      return left === right;
    case "!=":
      return left !== right;
    case ">":
      return compareOrder(left, right) > 0;
    case "<":
      return compareOrder(left, right) < 0;
    case ">=":
      return compareOrder(left, right) >= 0;
    case "<=":
      return compareOrder(left, right) <= 0;
    default:
      throw new Error(`Unsupported operator "${operator}".`);
  }
}

function compareOrder(left: Primitive, right: Primitive): number {
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }

  return String(left).localeCompare(String(right));
}
