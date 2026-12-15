import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { withHost } from "./zcode-host.mjs";

const blocked = {
  status: "plan_unverified",
  hint: "无法核实 ZCode 桌面端所选的团队、项目和套餐，已停止。不会切换为个人套餐。",
};
const root = () => join(process.env.ZCODE_DATA_BASE_DIR || homedir(), ".zcode");

export function teamPlan(settings) {
  if (!settings || typeof settings !== "object") return blocked;
  const choices = settings.providerFamilyConnectionSelections ?? {};
  const family = settings.providerFamilyDomain;
  const plan = choices[family];
  if (!plan && Object.values(choices).some(x => x?.kind === "team-coding-plan")) return blocked;
  if (plan?.kind !== "team-coding-plan") return null;
  const key = [family, plan.organizationId, plan.projectId, plan.productId];
  if (!["bigmodel", "zai"].includes(family) || key.some(x => typeof x !== "string" || !x.trim()))
    return blocked;
  return {
    family, provider: "account:" + family + "-team-coding-plan",
    fingerprint: createHash("sha256").update(JSON.stringify(key)).digest("hex"),
  };
}

function desktopPlan() {
  try {
    return teamPlan(JSON.parse(readFileSync(join(root(), "v2", "setting.json"), "utf8")));
  } catch (e) { return e.code === "ENOENT" ? null : blocked; }
}

// Missing settings must never turn a team run into a standalone personal login.
export function zcodePlan(previous) {
  const plan = desktopPlan();
  if (!plan && !previous && process.env.MMR_ZCODE_PLAN === "individual") return null;
  if (!plan?.fingerprint || (previous && previous.fingerprint !== plan.fingerprint)) return blocked;
  return plan;
}

export async function askTeam(plan, { prompt, timeout, commit }, host = withHost) {
  return host(root(), timeout, async (call, workspacePath, startDeadline) => {
    const matches = async () => {
      const current = teamPlan(await call("setting", "get"));
      return current?.fingerprint === plan.fingerprint && desktopPlan()?.fingerprint === plan.fingerprint;
    };
    if (!await matches()) return blocked;
    const view = await call("model-selection", "getView");
    const provider = view.providers?.find(x => x.providerId === plan.provider);
    const access = provider?.config?.access;
    if (access?.mode !== "team-coding-plan" || access.accountType !== plan.family ||
        access.type !== "zhipu-account" || access.entitled !== true) return blocked;
    const models = provider.models.filter(x => x.config?.enabled && /^glm-/i.test(x.modelId));
    const target = models.find(x => x.modelId === "GLM-5.4") ?? models[0];
    const specs = target?.config.optionSpecs;
    // Follow ZCode's completeNewModelSelection. workspace/generateText requires
    // both a valid reasoning level and an explicit output limit in 4.2.1.
    const reasoningLevel = specs?.reasoningLevel?.values?.at(-1);
    const maxOutputTokens = Math.min(16384, specs?.maxOutputTokens?.max);
    if (!reasoningLevel || !Number.isInteger(maxOutputTokens) || maxOutputTokens < 1)
      return { status: "model_required", hint: "当前团队没有可用的 GLM 模型配置。" };
    const model = target.modelId;
    const selection = { providerId: plan.provider, modelId: model, options: { reasoningLevel } };
    // Account preferences can redirect an otherwise valid selection. Verify the
    // Host's resolved provider, not just the requested provider or its label.
    const active = await call("model-selection", "getView", [{ selection }]);
    if (active.selectionIssue || active.effectiveSelection?.providerId !== plan.provider ||
        active.effectiveSelection?.modelId !== model || !await matches()) return blocked;
    if (!prompt) return { status: "cli_ready", hint: "已验证团队项目和 GLM 模型列表，未发题。", model };
    // The official Host handles the App Server's per-request team authorization.
    // workspace/generateText is one model request, with no Agent tools attached.
    startDeadline();
    commit();
    const reply = await call("zcode-agent", "generateWorkspaceText", [{
      workspacePath, selection, prompt, querySource: "multi_model_research",
      tools: [], maxOutputTokens, requestTimeoutMs: timeout * 1000,
    }]);
    if (reply.selection?.providerId !== plan.provider || reply.selection?.modelId !== model || !await matches())
      return blocked;
    if (typeof reply.text !== "string" || !reply.text.trim() || reply.text.trim() === prompt.trim() ||
        reply.toolCalls?.length || ["length", "max_tokens", "error", "content_filter"].includes(reply.finishReason))
      return { status: "no_answer", hint: "ZCode 未返回完整正文。" };
    return { status: "ok", text: reply.text.trim(), model };
  });
}
