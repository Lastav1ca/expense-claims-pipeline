import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { z } from "zod";
import { AiConfigError, askJson } from "./ai.js";

type Reply = { status: number; content?: string; headers?: Record<string, string> };

async function askWithReplies(replies: Reply[]) {
  let calls = 0;
  const server = createServer((_req, res) => {
    const reply = replies[Math.min(calls++, replies.length - 1)]!;
    res.writeHead(reply.status, { "content-type": "application/json", ...reply.headers });
    res.end(JSON.stringify(reply.status === 200 ? { choices: [{ message: { content: reply.content } }] } : { error: { message: "test" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.LLM_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.LLM_API_KEY = "test";
  process.env.LLM_MODEL = "test";
  process.env.LLM_REQUESTS_PER_MINUTE = "60000";
  try {
    const result = await askJson({ system: "s", user: "u", schema: z.object({ n: z.number() }) });
    return { result, calls };
  } finally {
    server.close();
  }
}

const ok = { status: 200, content: '{"n":1}' };

test("recovers from 429 and 503", async () => {
  const headers = { "retry-after": "0.1" };
  const { result, calls } = await askWithReplies([{ status: 429, headers }, { status: 503, headers }, ok]);
  assert.deepEqual(result, { ok: true, data: { n: 1 } });
  assert.equal(calls, 3);
});

test("asks again when the answer does not match the schema", async () => {
  const { result, calls } = await askWithReplies([{ status: 200, content: '{"n":"x"}' }, ok]);
  assert.equal(result.ok, true);
  assert.equal(calls, 2);
});

test("returns a failure instead of throwing when answers stay invalid", async () => {
  const { result, calls } = await askWithReplies([{ status: 200, content: "not json" }]);
  assert.equal(result.ok, false);
  assert.equal(calls, 2);
});

test("gives up when the provider asks for a very long wait", async () => {
  const { result, calls } = await askWithReplies([{ status: 429, headers: { "retry-after": "3600" } }]);
  assert.equal(result.ok, false);
  assert.equal(calls, 1);
});

test("stops the run on a rejected API key", async () => {
  await assert.rejects(askWithReplies([{ status: 401 }]), AiConfigError);
});
