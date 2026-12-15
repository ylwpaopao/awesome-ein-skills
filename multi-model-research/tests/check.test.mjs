import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { askTeam, teamPlan } from "../scripts/zcode-team.mjs";
import { readFrame, requestFrame } from "../scripts/zcode-rpc.mjs";
import { names } from "../scripts/channels.mjs";
const scratch = mkdtempSync(join(tmpdir(), "mmr-offline-"));
const root = join(scratch, "bin");
mkdirSync(root);
const path = resolve(import.meta.dir, "../scripts/research.mjs");
const src = readFileSync(join(import.meta.dir, "mock.mjs"), "utf8");
for (const name of ["opencli", "kimi", "zcode"])
  writeFileSync(join(root, name), "#!" + process.execPath + "\n" + src, { mode: 0o700 });
const question = '比较两个方案\n含 $HOME、空格、"引号"、$(touch HACKED) 和第一行。';
const file = join(scratch, "source text.md");
writeFileSync(file, question + "\n");
function run(tag, s = "", only = "", extra = [], mode = "run", noTools = false) {
  const dir = join(scratch, tag);
  mkdirSync(dir, { recursive: true });
  const env = {
    PATH: noTools ? dir : root,
    SCENARIO: s,
    ROOT: dir,
    QUESTION: question,
    HOME: scratch,
    TMPDIR: scratch,
    ZCODE_DATA_BASE_DIR: dir,
    ...(s === "team-only" ? {} : { MMR_ZCODE_PLAN: "individual" }),
    MMR_ZCODE_SERVER_BIN: join(dir, "no-host"),
    MMR_ZCODE_BIN: join(noTools ? dir : root, "zcode"),
    MMR_KIMI_BIN: join(noTools ? dir : root, "kimi"),
  };
  const args = [
    process.execPath,
    path,
    mode,
    ...(mode === "run" ? ["--questions-file", file, "--output-dir", dir] : []),
    ...(only ? ["--only", only] : []),
    ...extra,
  ];
  const r = Bun.spawnSync(args, { cwd: scratch, env, timeout: 15000 });
  const out = r.stdout.toString(),
    err = r.stderr.toString();
  const read = (p) => readFileSync(join(dir, p), "utf8"),
    log = (key) => (existsSync(join(dir, key)) ? read(key).trim().split("\n").map(JSON.parse) : []);
  expect(err + out).not.toMatch(/private@example\.com|private_id/);
  return {
    code: r.exitCode,
    raw: out,
    err,
    rows: out ? JSON.parse(out).channels : {},
    read,
    log,
    sent: log("sent").filter((x) => x.type === "start"),
  };
}
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
test("six concurrent independent answers, fresh chats, no shell, exact response, duplicate guard", () => {
  const r = run("main", "parallel");
  expect(r.code).toBe(0);
  expect(r.sent.length).toBe(6);
  const events = r.log("sent");
  expect(events.slice(0, 6).map((x) => x.type)).toEqual(Array(6).fill("start"));
  expect(r.sent.map((x) => x.site).sort()).toEqual([...names].sort());
  for (const name of names) {
    expect(r.rows[name].status).toBe("ok");
    expect(r.read(r.rows[name].file).trim()).toBe("reply-" + name);
  }
  expect(r.read("status.json")).not.toMatch(/private_id|private@example|HACKED/);
  expect(existsSync(join(scratch, "HACKED"))).toBeFalse();
  const again = run("main");
  expect(again.sent.length).toBe(6);
  expect(again.rows.grok.skipped).toBeTrue();
});
test("doctor makes no submissions, login failure isolated, only absent sites can resume", () => {
  const d = run("doc", "guest", "", [], "doctor");
  expect(d.sent.length).toBe(0);
  expect(d.rows.qwen.status).toBe("needs_login");
  expect(d.rows.grok.status).toBe("needs_login");
  const first = run("guest", "guest");
  expect(first.sent.length).toBe(4);
  expect(first.rows.grok.attempted).toBeFalse();
  const fill = run("guest", "", "qwen,grok,kimi");
  expect(fill.sent.length).toBe(6);
  expect(fill.rows.kimi.skipped).toBeTrue();
});
test("profile choice, missing profile, strict pin, disconnected bridge keeps local CLIs", () => {
  const a = run("multi", "multi");
  expect(a.sent.length).toBe(2);
  expect(a.rows.grok.status).toBe("profile_required");
  const b = run("multi", "multi", "qwen", ["--profile", "work"]);
  expect(b.sent.at(-1).profile).toBe("second");
  const c = run("wrong", "", "gemini", ["--profile", "absent"]);
  expect(c.sent.length).toBe(0);
  const d = run("off", "offline");
  expect(d.sent.length).toBe(2);
  expect(d.rows.deepseek.status).toBe("bridge_unavailable");
});
test("changed adapter domain, missing tools and invalid names fail closed", () => {
  const drift = run("route", "route", "qwen");
  expect(drift.sent.length).toBe(0);
  expect(drift.rows.qwen.status).toBe("incompatible");
  expect(run("invalid", "", "kimi,other").code).toBe(2);
  const missing = run("missing", "", "", [], "run", true);
  expect(missing.code).toBe(3);
  expect(Object.values(missing.rows).every((x) => x.status === "missing_cli")).toBeTrue();
});
test("a partial draft never reaches the send button", () => {
  const r = run("draft", "mismatch", "qwen,grok");
  expect(r.sent).toHaveLength(0);
  expect(r.rows.qwen.attempted).toBeFalse();
  expect(r.rows.grok.status).toBe("page_unready");
});
test("a Qianwen refusal is neither accepted nor automatically retried", () => {
  const result = run("refusal", "refused", "qwen");
  expect(result.rows.qwen.status).toBe("refused");
  expect(result.rows.qwen.outcome).toBe("refused");
  expect(result.rows.qwen.file).toBeUndefined();
  expect(run("refusal", "", "qwen").sent).toHaveLength(1);
});
test("a team request cannot silently use a personal CLI", () => {
  const r = run("team-only", "team-only", "zcode");
  expect(r.rows.zcode.status).toBe("plan_unverified");
  expect(r.sent).toHaveLength(0);
  const old = run("prior-personal", "", "zcode");
  expect(old.rows.zcode.status).toBe("ok");
  const guarded = run("prior-personal", "team-only", "zcode");
  expect(guarded.rows.zcode.status).toBe("plan_unverified");
  expect(guarded.sent).toHaveLength(1);
});
const teamSettings = (projectId = "project-private") => ({
  providerFamilyDomain: "bigmodel",
  providerFamilyConnectionSelections: {
    bigmodel: { kind: "team-coding-plan", productId: "test", organizationId: "organization-private", projectId },
  },
});
const plan = teamPlan(teamSettings());
const fakeProvider = {
  providerId: "account:bigmodel-team-coding-plan",
  models: [{ modelId: "GLM-5.4", config: { enabled: true, optionSpecs: {
    reasoningLevel: { values: ["low", "high"] }, maxOutputTokens: { max: 8000 },
  } } }],
  config: { access: { mode: "team-coding-plan", type: "zhipu-account", entitled: true, accountType: "bigmodel" } },
};
test("team project is pinned, missing host never falls back to standalone or GUI", () => {
  const base = join(scratch, "team", ".zcode", "v2");
  mkdirSync(base, { recursive: true });
  const select = (id) => writeFileSync(join(base, "setting.json"), JSON.stringify(teamSettings(id)));
  select();
  const first = run("team", "", "zcode");
  expect(first.rows.zcode.status).toBe("missing_host");
  expect(first.rows.zcode.route).toBe("zcode-app-server");
  expect(first.rows.zcode.team.fingerprint).toBe(plan.fingerprint);
  expect(first.read("status.json")).not.toMatch(/organization-private|project-private/);
  expect(first.log("calls")).toHaveLength(0);
  select("changed");
  expect(run("team", "", "zcode").rows.zcode.status).toBe("plan_unverified");
  expect(run("team", "", "zcode").sent).toHaveLength(0);
});
test("team Host checks settings before and after a single tool-free App Server request", async () => {
  const prior = process.env.ZCODE_DATA_BASE_DIR;
  const dir = join(scratch, "host");
  process.env.ZCODE_DATA_BASE_DIR = dir;
  try {
    mkdirSync(join(dir, ".zcode/v2"), { recursive: true });
    writeFileSync(join(dir, ".zcode/v2/setting.json"), JSON.stringify(teamSettings()));
    async function exercise(scenario, prompt = question) {
      let sent = 0, committed = 0, checks = 0;
      const host = (_root, _timeout, use) => use(async (service, method, args) => {
        if (service === "setting" && method === "get") {
          checks++;
          return teamSettings(scenario === "switch" && checks > 1 ? "new-project" : undefined);
        }
        if (service === "model-selection" && method === "getView") {
          if (args?.[0]?.selection) {
            const effectiveSelection = { ...args[0].selection };
            if (scenario === "redirect") effectiveSelection.providerId = "account:bigmodel-individual-coding-plan";
            return { effectiveSelection };
          }
          const provider = structuredClone(fakeProvider);
          if (scenario === "personal") provider.config.access.mode = "individual-coding-plan";
          if (scenario === "disabled") provider.config.access.entitled = false;
          return { providers: [provider] };
        }
        expect([service, method]).toEqual(["zcode-agent", "generateWorkspaceText"]);
        expect(committed).toBe(1);
        expect(args[0]).toMatchObject({ workspacePath: dir, prompt: question, tools: [], maxOutputTokens: 8000,
          selection: { providerId: plan.provider, modelId: "GLM-5.4", options: { reasoningLevel: "high" } } });
        sent++;
        const selection = { ...args[0].selection };
        if (scenario === "wrong") selection.providerId = "account:bigmodel-individual-coding-plan";
        return { selection, text: "verified", finishReason: scenario === "truncated" ? "length" : "stop" };
      }, dir, () => {});
      const reply = await askTeam(plan, { prompt, timeout: 10, commit: () => committed++ }, host);
      return { status: reply.status, sent, committed };
    }
    expect(await exercise("doctor", null)).toEqual({ status: "cli_ready", sent: 0, committed: 0 });
    for (const scenario of ["personal", "disabled", "switch", "redirect"])
      expect(await exercise(scenario)).toEqual({ status: "plan_unverified", sent: 0, committed: 0 });
    expect(await exercise("wrong")).toEqual({ status: "plan_unverified", sent: 1, committed: 1 });
    expect(await exercise("truncated")).toEqual({ status: "no_answer", sent: 1, committed: 1 });
    expect(await exercise("ok")).toEqual({ status: "ok", sent: 1, committed: 1 });
  } finally {
    if (prior === undefined) delete process.env.ZCODE_DATA_BASE_DIR;
    else process.env.ZCODE_DATA_BASE_DIR = prior;
  }
});
test("ZCode RPC uses byte lengths and recognizes native VQL initialization frames", () => {
  const args = [{ prompt: question.repeat(70) }];
  const frame = requestFrame(9, "zcode-agent", "generateWorkspaceText", args);
  expect(readFrame(frame)).toEqual([[100, 9, "zcode-agent", "generateWorkspaceText"], args]);
  const init = Buffer.alloc(19);
  init[0] = 1;
  init.writeUInt32BE(6, 9);
  init.set([4, 1, 6, 200, 1, 0], 13);
  expect(readFrame(init)).toEqual([[200], undefined]);
  expect(() => readFrame(frame.subarray(0, -1))).toThrow();
});
test("unfinished legacy GUI jobs and unverifiable cached replies are never submitted again", () => {
  const tag = "old-team";
  const r = run(tag, "team-only", "zcode");
  const state = JSON.parse(r.read("status.json"));
  const row = state.channels.zcode;
  Object.assign(row, { route: "zcode-desktop", status: "desktop_required", desktop: { fingerprint: plan.fingerprint } });
  writeFileSync(join(scratch, tag, "status.json"), JSON.stringify(state));
  expect(run(tag, "", "zcode").rows.zcode.status).toBe("legacy_pending");
  expect(run(tag, "", "zcode").log("calls")).toHaveLength(0);
});
test("unconfirmed write, missing answers, user echo never counted and never resent", () => {
  const s = "deepseek,gemini,qwen",
    r = run("unknown", "unknown", s);
  expect(r.code).toBe(3);
  expect(r.rows.gemini.status).toBe("no_answer");
  expect(r.rows.qwen.status).toBe("no_answer");
  expect(r.rows.deepseek.outcome).toBe("unknown");
  const r2 = run("unknown", "", s);
  expect(r2.sent.length).toBe(3);
  expect(r2.rows.gemini.skipped).toBeTrue();
});
test("fresh CLI credentials and diagnostic noise, safe explicit resume", () => {
  const a = run("fresh", "fresh", "kimi,zcode");
  expect(a.rows.zcode.status).toBe("model_required");
  expect(a.rows.kimi.status).toBe("needs_login");
  expect(a.rows.zcode.outcome).toBe("rejected");
  const b = run("fresh", "", "kimi,zcode");
  expect(b.rows.zcode.status).toBe("ok");
  expect(b.sent.length).toBe(3);
});
test("slow or quota-limited channel does not cancel the others", () => {
  const a = run("slow", "slow", "kimi,zcode", ["--timeout", "1"]);
  expect(a.rows.kimi.status).toBe("timeout");
  expect(a.rows.zcode.status).toBe("ok");
  const b = run("limited", "limited", "gemini,qwen");
  expect(b.rows.gemini.status).toBe("limited");
  expect(b.rows.qwen.status).toBe("ok");
});
test("output lock and changed input", () => {
  const d = join(scratch, "guard");
  mkdirSync(d);
  writeFileSync(join(d, ".running"), "held");
  expect(run("guard").code).toBe(2);
  writeFileSync(join(scratch, "main", "questions.md"), "different");
  expect(run("main").code).toBe(2);
});
test("login-only banners are not evidence, unrelated normal answers survive", () => {
  const a = run("banners", "banner", "qwen,kimi,deepseek");
  expect(a.rows.qwen.status).toBe("needs_login");
  expect(a.rows.kimi.status).toBe("needs_login");
  expect(a.rows.deepseek.status).toBe("ok");
  expect(a.rows.kimi.outcome).toBe("unknown");
});
test("missing or changed answer is not counted, restored file is reused", () => {
  const a = run("restore", "", "kimi");
  const f = join(scratch, "restore", "cli-kimi.md"),
    body = a.read("cli-kimi.md");
  rmSync(f);
  const b = run("restore", "", "kimi");
  expect(b.code).toBe(3);
  expect(b.rows.kimi.status).toBe("file_unavailable");
  writeFileSync(f, "modified");
  expect(run("restore", "", "kimi").rows.kimi.status).toBe("file_unavailable");
  writeFileSync(f, body);
  const c = run("restore", "", "kimi");
  expect(c.rows.kimi.status).toBe("ok");
  expect(c.sent.length).toBe(1);
});
