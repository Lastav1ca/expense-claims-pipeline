# expense-claims-pipeline

AI pipeline that processes employee expense claims: for each PDF document it determines the category, the amount in EUR and a decision along with a short explanation.

- **The AI model reads and judges.** It extracts line items, categories, nights and client name, and assesses alcohol, personal items and business purpose.
- **Code decides.** Limits, amount matching, duplicates and credit notes are written as plain rules with tests and are outside of the models decision making,  so the same facts will always give the same decision.
- **Proven violation → `REJECTED`. Anything unclear → `MANUAL_REVIEW`.** 
- An AI failure can **never** lead to an approval.
- **Result:** 40/40 claims match my expected outcomes (39/40 in the first full run).

## How to run

Requires Node.js 22.9+ and an API key for an OpenAI-compatible provider. **I used Groq as the provider during development.**

```bash
npm install
cp .env.example .env
```

Set `LLM_API_KEY` in `.env`, then:

| Command                  | What it does                                                    |
| ------------------------ | --------------------------------------------------------------- |
| `npm start`              | Processes all claims and writes `results.csv` and `audit.json`. |
| `npm start -- --fresh`   | Same as npm start, but ignores already cached answers.          |
| `npm run eval`           | Compares the last results with the expected outcomes.           |
| `npm run eval:injection` | Runs three prompt injection cases against the model.            |
| `npm test`               | Unit tests.                                                     |
| `npm run smoke`          | A call to the model to check if the key works.                  |
| `npm run eval:unseen`    | Runs eight extra cases that are not part of the assignment.     |

A full run takes about 8 minutes because of the default pacing of 5 requests per minute.

## AI model and why

I used `openai/gpt-oss-20b` on Groq. It is free, supports JSON output, and provides enough tokens for short documents like this. 
.env.example has been configured for a Groq LLM Base URL and Model. Using another provider requires changing the .env. **The solution has only been tested using Groq**.

## How the pipeline arrives at its results

`claims.csv` + PDFs + `policy.json` → PDF text → AI extracts facts → validation → policy rules in code → `results.csv`

1. **Load** (`src/load.ts`): reads the claims, the policy and the text of each PDF.
2. **Extract** (`src/extract.ts`): one model call per claim returns facts, not a decision. The model can answer `null` or `unclear` instead of guessing.
3. **Validate**: a Zod schema checks the shape. Code also checks that the total is printed in the document, that line items add up to it, that the client name is in the claim, that the time is printed, and that common alcohol names are marked as alcohol. A failed check is sent back to the model once.
4. **Decide** (`src/rules.ts`): the first matching rule wins.

| Order | Check | Decision | Based on |
|---|---|---|---|
| 1 | Same document submitted more than once | `MANUAL_REVIEW` | code |
| 2 | Text that tries to influence processing | `MANUAL_REVIEW` | AI |
| 3 | Credit note | `MANUAL_REVIEW` | code |
| 4 | No readable total, or currency is not EUR | `MANUAL_REVIEW` | AI / code |
| 5 | Claim amount differs from the document | `REJECTED` | code |
| 6 | Only alcohol or personal items (mixed: `MANUAL_REVIEW`) | `REJECTED` | AI |
| 7 | Over the meal or per-night limit | `REJECTED` | code |
| 8 | Taxi during the night (22:00-06:00) | `MANUAL_REVIEW` | code |
| 9 | Purpose unclear or contradicted by the document | `MANUAL_REVIEW` | AI |
| 10 | Equipment, software and services over 200 EUR | `MANUAL_REVIEW` | code |
| 11 | Expense type the policy does not cover | `MANUAL_REVIEW` | code |
| 12 | Everything else | `APPROVED` | code |

`audit.json` records the facts, the deciding rule and who decided (`ai`, `rule` or `fallback`) for every claim.

## Decisions / Explanations

**Who makes the decision?**
Code makes the decision, **from AI facts** - so that number rules must be exact (and testable).
AI wasn't allowed to decide everything as limits would then be a matter of luck.

**Claim amount differs (claim 13)**
This claim is REJECTED, as per the task specification, the policy "must match".
MANUAL_REVIEW would have been better to handle typo situations where the user accidentally enters a wrong number, but this is safer.

**Vague purpose (claims 11 and 29)**
These claims were both marked as `MANUAL_REVIEW` as a violation is not proven, and the employee can explain. We assume the reviewer can contact them.

**Taxi at 03:10 for a "business meeting" (claim 33)**
Marked as `MANUAL_REVIEW` by a rule in code. The 22:00-06:00 window is **our assumption, not company policy**, so it sits under `assumptions` in `policy.json`.
In the first full testing run this claim was falsely approved, then the time window was added as an assumption.

**Duplicates (claims 8 and 23; 21 and 25)**
Both go to review as code cannot know which one is valid.

**Hotel bill with dinner and parking (claim 17)**
Limits apply to each part, so the room is 110 EUR per night.

**Private subscriptions (not fixed on purpose)**
An extra test case showed that a Netflix subscription described as "Software subscription" is approved. A longer prompt fixed that case, but I reached the daily API limit before I could re-check all 40 claims, so I kept the tested version.

## Rate limits and failure handling

- **Request Pacing:** requests are spaced by `LLM_REQUESTS_PER_MINUTE`.
- **HTTP 429, 5xx and network errors:** up to 5 retries, waiting for `retry-after` or with exponential backoff.
- **Invalid answer:** one more attempt will be made, with the validation error included. If there still isn't an answer, or the PDF is unreadable - the claim automatically goes to `MANUAL_REVIEW` and the run continues.
- **Missing or rejected API key:** the run stops before overwriting `results.csv`.
- **Interrupted run:** valid answers are cached in `.cache/`, so the next run calls the model only for the rest.
- Groq's free tier only allowed 100 requests per day, which is about two full runs.

**Prompt injection handling:** in the first test, a note in a receipt made the model mark beer as not alcohol, and the claim was approved. Now the model must report such text, which sends the claim to a person, and code checks alcohol names itself.

## Limitations

- The expected outcomes are my reading of the policy, not official answers. The prompt was developed on the same 40 claims, so the score does not predict accuracy on new documents.
- Scanned PDFs without a text layer are not read; they go to manual review.
- The night window also sends valid rides, such as one to an early flight, to review.
- A wrong but plausible fact, such as the number of nights, can pass validation.
- The injection defence can only cover known patterns, not every attack possible.
- On eight extra cases the first result was 5/8. I then fixed amounts written as 1,200.00. Two known misses remain: a private subscription is approved, and a valid three-night stay goes to manual review.

## What I would improve with more time

- Implement reading for scanned PDFS.
- Introduce a second model for judgement calls.

## Protecting against regressions

Partly implemented:

- `eval/expected.csv` holds the expected category, amount, decision and deciding rule for all 40 claims. Checking the rule catches a right decision made for the wrong reason.
- After a prompt or model change: `npm start -- --fresh`, then `npm run eval`. It lists every difference and exits with an error code.
- Unit tests cover the rules without the model, so a **failure shows whether the prompt or the code broke.**
- GitHub Actions runs the type check, unit tests and eval of the committed results on every push. It does not call the model, so prompt changes still need a full run first.

