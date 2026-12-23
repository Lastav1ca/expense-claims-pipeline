import { setTimeout as sleep } from "node:timers/promises";
import OpenAI from "openai";
import { z } from "zod";

export type AiResult<T> = { ok: true; data: T } | { ok: false; error: string };

export class AiConfigError extends Error {}

type AskJsonOptions<T> = {
  system: string;
  user: string;
  schema: z.ZodType<T>;
};

const MAX_ANSWERS = 2;
const MAX_TRANSIENT_RETRIES = 5;
const MAX_WAIT_MS = 120_000;
const DEFAULT_REQUESTS_PER_MINUTE = 5;

let nextRequestAt = 0;

export async function askJson<T>({ system, user, schema }: AskJsonOptions<T>): Promise<AiResult<T>> {
  const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = process.env;
  if (!LLM_BASE_URL || !LLM_API_KEY || !LLM_MODEL) {
    throw new AiConfigError("Missing LLM_BASE_URL, LLM_API_KEY or LLM_MODEL in .env (see .env.example)");
  }

  const client = new OpenAI({ baseURL: LLM_BASE_URL, apiKey: LLM_API_KEY, timeout: 30_000, maxRetries: 0 });

  const jsonSchema = JSON.stringify(z.toJSONSchema(schema));
  const messages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: `${system}\n\nRespond with a single JSON object that matches this JSON Schema:\n${jsonSchema}` },
    { role: "user", content: user },
  ];

  let lastError = "";
  for (let answer = 1; answer <= MAX_ANSWERS; answer++) {
    let raw: string;
    try {
      raw = await withTransientRetry(async () => {
        const completion = await client.chat.completions.create({
          model: LLM_MODEL,
          messages,
          temperature: 0,
          response_format: { type: "json_object" },
        });
        return completion.choices[0]?.message?.content ?? "";
      });
    } catch (err) {
      if (err instanceof OpenAI.APIError && (err.status === 401 || err.status === 403)) {
        throw new AiConfigError(`The AI provider rejected the API key (HTTP ${err.status}). Check LLM_API_KEY in .env`);
      }
      lastError = `API call failed: ${err instanceof Error ? err.message : String(err)}`;
      console.warn(`[ai] ${lastError}`);
      if (isTransient(err)) break;
      continue;
    }

    const result = parseAndValidate(raw, schema);
    if (result.ok) return result;

    lastError = result.error;
    console.warn(`[ai] answer ${answer} rejected: ${lastError}`);
    messages.push(
      { role: "assistant", content: raw },
      { role: "user", content: `Your previous answer was invalid:\n${result.error}\nReply again with only the corrected JSON object.` },
    );
  }

  return { ok: false, error: lastError };
}

async function withTransientRetry<T>(call: () => Promise<T>): Promise<T> {
  for (let retry = 0; ; retry++) {
    await waitForTurn();
    try {
      return await call();
    } catch (err) {
      const waitMs = retryDelayMs(err, retry);
      if (!isTransient(err) || retry >= MAX_TRANSIENT_RETRIES || waitMs > MAX_WAIT_MS) throw err;
      const status = err instanceof OpenAI.APIError && err.status ? `HTTP ${err.status}` : "network error";
      console.warn(`[ai] ${status}, retrying in ${Math.ceil(waitMs / 1000)}s`);
      await sleep(waitMs);
    }
  }
}

async function waitForTurn(): Promise<void> {
  const perMinute = Number(process.env.LLM_REQUESTS_PER_MINUTE) || DEFAULT_REQUESTS_PER_MINUTE;
  const now = Date.now();
  const startAt = Math.max(now, nextRequestAt);
  nextRequestAt = startAt + 60_000 / perMinute;
  await sleep(startAt - now);
}

export function isTransient(err: unknown): boolean {
  if (err instanceof OpenAI.APIConnectionError) return true;
  return err instanceof OpenAI.APIError && (err.status === 429 || (err.status ?? 0) >= 500);
}

export function retryDelayMs(err: unknown, retry: number): number {
  const header = err instanceof OpenAI.APIError ? Number(err.headers?.get("retry-after")) : 0;
  return header > 0 ? header * 1000 + 500 : 2_000 * 2 ** retry;
}

function parseAndValidate<T>(raw: string, schema: z.ZodType<T>): AiResult<T> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: `Response is not valid JSON: ${raw.slice(0, 200)}` };
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, error: z.prettifyError(parsed.error) };
  }
  return { ok: true, data: parsed.data };
}
