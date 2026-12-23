import { z } from "zod";
import { askJson } from "./ai.js";

const SentimentSchema = z.object({
  sentiment: z.enum(["positive", "negative", "neutral"]),
  reason: z.string(),
});

const result = await askJson({
  system: "You classify the sentiment of a short text.",
  user: "I love this product, it works perfectly.",
  schema: SentimentSchema,
});

if (result.ok) {
  console.log(`Smoke test OK (model: ${process.env.LLM_MODEL})`);
  console.log(result.data);
} else {
  console.error(`Smoke test FAILED: ${result.error}`);
  process.exit(1);
}
