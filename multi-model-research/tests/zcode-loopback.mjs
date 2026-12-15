// Optional integration check. Run separately with Bun after caching ZCode.
// Uses the real Host and App Server but an isolated home and local mock model.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runtime, withHost } from "../scripts/zcode-host.mjs";

const prompt = "回环测试 " + randomUUID();
const providerId = "local-fixture", modelId = "glm-fixture";
let count = 0;
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  async fetch(request) {
    const data = await request.json();
    assert.equal(data.model, modelId);
    assert.ok(JSON.stringify(data.messages).includes(prompt));
    assert.ok(!data.tools?.length);
    count++;
    return Response.json({
      id: "local", object: "chat.completion", created: 1, model: modelId,
      choices: [{ index: 0, message: { role: "assistant", content: "transport-ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 8, completion_tokens: 5, total_tokens: 13 },
    });
  },
});
const home = mkdtempSync(join(tmpdir(), "mmr-test-"));
try {
  const root = join(home, ".zcode");
  mkdirSync(join(root, "v2"), { recursive: true, mode: 0o700 });
  // No shared credentials, OS keychain, original settings, or live providers.
  process.env.HOME = home;
  process.env.ZCODE_DATA_BASE_DIR = home;
  delete process.env.ZCODE_CREDENTIAL_SECRET_FILE;
  process.env.ZCODE_CREDENTIAL_SECRET = randomUUID();
  process.env.MMR_ZCODE_SERVER_BIN = join(runtime, "bin", "zcode");
  const rule = {
    providerId, providerName: "Local test", enabled: true,
    config: {
      group: "standard-personal", access: { type: "api-key", apiKey: "local-test" },
      api: { type: "openai-chat-completions", baseUrl: "http://127.0.0.1:" + server.port + "/v1" },
      personalModelIds: [modelId], visibility: "visible",
    },
  };
  writeFileSync(join(root, "v2/provider_config.json"), JSON.stringify({ schemaVersion: 1, config: {
    providerConfigRules: { providerRules: [rule] },
    modelConfigRules: { providerModelRules: [], manualProviderModelRules: [] },
  } }));
  const result = await withHost(root, 20, async (call, workspacePath, start) => {
    const view = await call("model-selection", "getView");
    const model = view.providers.find(p => p.providerId === providerId).models.find(m => m.modelId === modelId);
    const selection = { providerId, modelId, options: { reasoningLevel: model.config.optionSpecs.reasoningLevel.values.at(-1) } };
    const resolved = await call("model-selection", "getView", [{ selection }]);
    assert.deepEqual(resolved.effectiveSelection, selection);
    start();
    return call("zcode-agent", "generateWorkspaceText", [{
      workspacePath, selection, prompt, querySource: "multi_model_research", tools: [],
      maxOutputTokens: 16384, requestTimeoutMs: 20000,
    }]);
  });
  assert.equal(result.text, "transport-ok", result.status);
  assert.equal(result.selection.providerId, providerId);
  assert.equal(count, 1);
  assert.ok(!existsSync(join(root, "server/run/server.lock")));
  console.log("ZCode loopback passed. One local request, no live model or team quota used.");
} finally {
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
}
