import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";

// The standalone login in ZCode 0.17.1 selects an individual plan even when
// the desktop app is using a team. Never use that fallback for a team run.
const blocked = {
  status: "plan_unverified",
  hint: "无法确认 ZCode 桌面端原团队和项目。请核对模型设置中的连接方式，未调用个人 CLI。",
};

function desktopPlan(root) {
  let settings;
  try {
    settings = JSON.parse(readFileSync(join(root, "v2", "setting.json"), "utf8"));
  } catch (e) {
    return e.code === "ENOENT" ? null : blocked;
  }
  if (!settings || typeof settings !== "object") return blocked;
  const choices = settings.providerFamilyConnectionSelections ?? {};
  const family = settings.providerFamilyDomain;
  const plan = choices[family];
  if (!plan && Object.values(choices).some((x) => x?.kind === "team-coding-plan")) return blocked;
  if (plan?.kind !== "team-coding-plan") return null;
  if (
    !["bigmodel", "zai"].includes(family) ||
    !plan.organizationId ||
    !plan.projectId ||
    !plan.productId
  )
    return blocked;
  const key = [family, plan.organizationId, plan.projectId, plan.productId];
  return {
    provider: "account:" + family + "-team-coding-plan",
    fingerprint: createHash("sha256").update(JSON.stringify(key)).digest("hex"),
  };
}

// Only read the final text belonging to the exact question and workspace.
// Exclude auxiliary title/memory requests, reasoning, tool output and other chats.
export function teamReply(file, workspace, prompt, provider) {
  const db = new Database(file, { readonly: true });
  try {
    const rows = db
      .query(
        `
      SELECT u.provider_id AS provider, u.model_id AS model, u.assistant_message_id AS reply,
             json_extract(a.data, '$.text') AS text
      FROM session s JOIN model_usage u ON u.session_id = s.id
      JOIN turn_usage t ON t.session_id = s.id AND t.turn_id = u.turn_id
      JOIN part q ON q.session_id = s.id AND q.message_id = u.parent_user_message_id
      JOIN part a ON a.session_id = s.id AND a.message_id = u.assistant_message_id
      WHERE s.directory = ? AND u.query_source = 'main_turn'
        AND u.status = 'completed' AND t.status = 'completed'
        AND json_extract(q.data, '$.type') = 'text' AND json_extract(q.data, '$.text') = ?
        AND json_extract(a.data, '$.type') = 'text'
      ORDER BY a.sequence`,
      )
      .all(workspace, prompt);
    if (!rows.length) return null;
    if (
      rows.some(
        (row) =>
          row.provider !== provider ||
          !/^glm-/i.test(row.model) ||
          !row.reply ||
          row.reply !== rows[0].reply,
      )
    )
      return blocked;
    const text = rows
      .map((row) => row.text)
      .join("\n")
      .trim();
    if (!text || text === prompt.trim()) return null;
    return { status: "ok", text, model: rows[0].model, provider };
  } finally {
    db.close();
  }
}

export function teamChannel(prompt, previous) {
  const root = join(process.env.ZCODE_DATA_BASE_DIR || homedir(), ".zcode");
  const plan = desktopPlan(root);
  if (!plan) return previous || process.env.MMR_ZCODE_PLAN === "team" ? blocked : null;
  if (plan.status || (previous && previous.fingerprint !== plan.fingerprint)) return blocked;
  if (!prompt)
    return {
      status: "desktop_required",
      hint: "ZCode 已选择团队套餐。请使用桌面端，不运行个人 CLI 登录。",
    };
  if (!previous) {
    const workspace = realpathSync(mkdtempSync(join(tmpdir(), "mmr-zcode-team-")));
    return {
      status: "desktop_required",
      desktop: { workspace, fingerprint: plan.fingerprint },
      hint: "核实桌面端团队套餐后，在此空目录新建一个 ZCode 任务，仅提交原题一次。回答后用原目录和 --only zcode 收取结果。",
    };
  }
  try {
    const reply = teamReply(
      join(root, "cli", "db", "db.sqlite"),
      previous.workspace,
      prompt,
      plan.provider,
    );
    if (reply) return reply;
  } catch {
    return {
      status: "desktop_unavailable",
      hint: "无法只读核对桌面端记录。请核实原任务与团队用量，不重发。",
    };
  }
  return { status: "desktop_pending", hint: "尚未找到完整匹配的桌面回答。核对原任务，勿重复提交。" };
}
