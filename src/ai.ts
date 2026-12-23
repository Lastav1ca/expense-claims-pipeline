import OpenAI from "openai";
import { z } from "zod";

export type AiResult<T> = { ok: true; data: T } | { ok: false; error: string };

type AskJsonOptions<T> = {
  system: string;
  user: string;
  schema: z.ZodType<T>;
};

const MAX_ATTEMPTS = 2;

export async function askJson<T>({ system, user, schema }: AskJsonOptions<T>): Promise<AiResult<T>> {
  const { LLM_BASE_URL, LLM_API_KEY, LLM_MODEL } = process.env;
  if (!LLM_BASE_URL || !LLM_API_KEY || !LLM_MODEL) {
    return { ok: false, error: "Missing LLM_BASE_URL, LLM_API_KEY or LLM_MODEL in .env (see .env.example)" };
  }

  const client = new OpenAI({ baseURL: LLM_BASE_URL, apiKey: LLM_API_KEY, timeout: 20_000, maxRetries: 0 });

  const jsonSchema = JSON.stringify(z.toJSONSchema(schema));
  const messages: OpenAI.ChatCompletionMessageParam[] = [
    { role: "system", content: `${system}\n\nRespond with a single JSON object that matches this JSON Schema:\n${jsonSchema}` },
    { role: "user", content: user },
  ];

  let lastError = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let raw: string;
    try {
      const completion = await client.chat.completions.create({
        model: LLM_MODEL,
        messages,
        temperature: 0,
        response_format: { type: "json_object" },
      });
      raw = completion.choices[0]?.message?.content ?? "";
    } catch (err) {
      lastError = `API call failed: ${err instanceof Error ? err.message : String(err)}`;
      console.warn(`[ai] attempt ${attempt} failed: ${lastError}`);
      continue;
    }

    const result = parseAndValidate(raw, schema);
    if (result.ok) return result;

    lastError = result.error;
    console.warn(`[ai] attempt ${attempt} failed: ${lastError}`);
    messages.push(
      { role: "assistant", content: raw },
      { role: "user", content: `Your previous answer was invalid:\n${result.error}\nReply again with only the corrected JSON object.` },
    );
  }

  return { ok: false, error: `AI failed after ${MAX_ATTEMPTS} attempts. Last error: ${lastError}` };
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
