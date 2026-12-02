/**
 * LLM client.
 *
 * Provider, model, temperature and token budget are configuration, never constants in
 * business logic. The API key is read from the server environment only and never leaves
 * this module.
 *
 * The client is deliberately strict about output: every caller gets parsed JSON or a
 * typed error. A model that wraps its JSON in prose or fences is repaired once, then
 * rejected — we never "best effort" our way into storing a half-parsed object.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

export interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  maxTokens: number;
}

export class LlmNotConfiguredError extends Error {
  constructor(missing: string[]) {
    super(
      `AI provider is not configured. Missing: ${missing.join(", ")}. ` +
        `Set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY in .env.local (or configure an n8n credential).`,
    );
    this.name = "LlmNotConfiguredError";
  }
}

export class LlmRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LlmRequestError";
  }
}

export class LlmOutputError extends Error {
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
    this.name = "LlmOutputError";
  }
}

/** Read LLM settings from the environment. Throws when incomplete — never guesses. */
export function readLlmConfig(overrides?: Partial<LlmConfig>): LlmConfig {
  const baseUrl = (overrides?.baseUrl ?? process.env.LLM_BASE_URL ?? "").trim();
  const model = (overrides?.model ?? process.env.LLM_MODEL ?? "").trim();
  const apiKey = (overrides?.apiKey ?? process.env.LLM_API_KEY ?? "").trim();

  const missing: string[] = [];
  if (!baseUrl) missing.push("LLM_BASE_URL");
  if (!model) missing.push("LLM_MODEL");
  if (!apiKey) missing.push("LLM_API_KEY");
  if (missing.length) throw new LlmNotConfiguredError(missing);

  return {
    baseUrl,
    model,
    apiKey,
    temperature: overrides?.temperature ?? Number(process.env.LLM_TEMPERATURE ?? 0.7),
    maxTokens: overrides?.maxTokens ?? Number(process.env.LLM_MAX_TOKENS ?? 4000),
  };
}

export function isLlmConfigured(): boolean {
  return Boolean(
    process.env.LLM_BASE_URL?.trim() &&
      process.env.LLM_MODEL?.trim() &&
      process.env.LLM_API_KEY?.trim(),
  );
}

/** Load a prompt file from /prompts. Prompts live in Markdown, version controlled. */
export async function loadPrompt(name: "news-analysis" | "instagram-generation" | "content-validation"): Promise<string> {
  const file = path.join(process.cwd(), "prompts", `${name}.md`);
  return readFile(file, "utf8");
}

/**
 * Extract the SYSTEM block and the user-facing prompt body from a prompt Markdown file.
 *
 * The template is everything from `## USER TEMPLATE` to the end of the file, minus any
 * `## WORKED EXAMPLE` section (which is tone guidance for humans, not model input).
 *
 * This deliberately does NOT stop at the next `##` heading. An earlier version did, and
 * it silently dropped the `## OUTPUT SCHEMA` section — so the model was told to "match a
 * schema" it was never shown. Tests/contract.test.ts asserts the schema keys are present.
 */
export function splitPrompt(markdown: string): { system: string; template: string } {
  const systemMatch = markdown.match(/##\s+SYSTEM\s*\n([\s\S]*?)(?=\n##\s+|$)/);
  const system = (systemMatch?.[1] ?? markdown).trim();

  const templateStart = markdown.search(/\n##\s+USER TEMPLATE\s*\n/);
  if (templateStart < 0) {
    return { system, template: "" };
  }

  let body = markdown.slice(templateStart);

  // Drop the human-only worked example if present.
  const workedExample = body.search(/\n##\s+WORKED EXAMPLE/);
  if (workedExample >= 0) body = body.slice(0, workedExample);

  // Drop the trailing horizontal rule that separates sections in these files.
  body = body.replace(/\n+---\s*$/, "");

  return { system, template: body.trim() };
}

/** Replace `{{key}}` placeholders. Unknown placeholders are left intact so a mistake is visible. */
export function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key: string) => {
    const value = values[key];
    return value === undefined ? match : value;
  });
}

/**
 * Pull a JSON object out of a model response.
 *
 * Handles the three things models actually do: return bare JSON, wrap it in a ```json
 * fence, or put a sentence before it. Anything else is a hard failure.
 */
export function extractJson(raw: string): unknown {
  const trimmed = raw.trim();

  const candidates: string[] = [trimmed];

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidates.push(fenced[1].trim());

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next strategy.
    }
  }

  throw new LlmOutputError(
    `Model response did not contain parseable JSON (first 200 chars: ${trimmed.slice(0, 200)})`,
    raw,
  );
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface ChatOptions {
  config: LlmConfig;
  system: string;
  user: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Call an OpenAI-compatible chat-completions endpoint.
 * Returns the assistant message content as a string.
 */
export async function chat(options: ChatOptions): Promise<string> {
  const { config, system, user, fetchImpl = fetch, timeoutMs = 120_000 } = options;

  const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];

  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: config.temperature,
        max_tokens: config.maxTokens,
        response_format: { type: "json_object" },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new LlmRequestError(
        `LLM request failed with HTTP ${response.status}: ${body.slice(0, 300)}`,
        response.status,
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };

    if (payload.error?.message) {
      throw new LlmRequestError(`LLM provider error: ${payload.error.message}`);
    }

    const content = payload.choices?.[0]?.message?.content;
    if (!content || !content.trim()) {
      throw new LlmRequestError("LLM returned an empty message");
    }

    return content;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new LlmRequestError(`LLM request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Convenience: call the model and return parsed JSON. */
export async function chatJson(options: ChatOptions): Promise<unknown> {
  const raw = await chat(options);
  return extractJson(raw);
}

/**
 * Call the model, validate, and give it one chance to repair.
 *
 * Models reliably produce *almost* valid JSON — a missing key, an extra field, a slide
 * index off by one. Failing the whole run for that is a poor trade; feeding the exact
 * validation errors back once fixes it in practice. A second failure is fatal, because
 * after that we are guessing.
 */
export async function chatJsonValidated<T>(options: {
  config: LlmConfig;
  system: string;
  user: string;
  /** Must throw on invalid input, returning T on success. */
  parse: (value: unknown) => T;
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
}): Promise<T> {
  const { config, system, user, parse, fetchImpl, maxAttempts = 2 } = options;

  let lastError: unknown = null;
  let currentUser = user;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const raw = await chat({ config, system, user: currentUser, fetchImpl });

    try {
      return parse(extractJson(raw));
    } catch (error) {
      lastError = error;

      if (attempt === maxAttempts) break;

      const detail =
        error instanceof Error && "issues" in error
          ? JSON.stringify((error as { issues: unknown }).issues, null, 2)
          : error instanceof Error
            ? error.message
            : String(error);

      currentUser = `${user}

---
YOUR PREVIOUS RESPONSE WAS INVALID.

Validation errors:
${detail.slice(0, 2000)}

Return the corrected JSON object only. Every required field must be present, no extra
fields are allowed, and values must respect the stated limits.`;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new LlmOutputError("Model response failed validation after a repair attempt", "");
}
