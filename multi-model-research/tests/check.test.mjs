import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Database } from "bun:sqlite";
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
    ...(s === "team-only" ? { MMR_ZCODE_PLAN: "team" } : {}),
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
test("ZCode desktop uses the same team and exact prompt, ignores unrelated records and never resends", () => {
  const dir = join(scratch, "team"),
    base = join(dir, ".zcode");
  mkdirSync(join(base, "v2"), { recursive: true });
  mkdirSync(join(base, "cli", "db"), { recursive: true });
  const settings = join(base, "v2", "setting.json");
  const select = (projectId) =>
    writeFileSync(
      settings,
      JSON.stringify({
        providerFamilyDomain: "bigmodel",
        providerFamilyConnectionSelections: {
          bigmodel: {
            kind: "team-coding-plan",
            productId: "test",
            organizationId: "organization-private",
            projectId,
          },
        },
      }),
    );
  const call = () => run("team", "", "zcode");
  select("project-private");
  const first = call(),
    pending = first.rows.zcode;
  expect(pending.status).toBe("desktop_required");
  expect(first.sent).toHaveLength(0);
  expect(first.read("status.json")).not.toMatch(/organization-private|project-private/);
  select("changed");
  expect(call().rows.zcode.status).toBe("plan_unverified");
  select("project-private");
  const db = new Database(join(base, "cli", "db", "db.sqlite"));
  db.exec(`
    CREATE TABLE session(id, directory);
    CREATE TABLE model_usage(session_id,turn_id,parent_user_message_id,assistant_message_id,query_source,status,provider_id,model_id);
    CREATE TABLE turn_usage(session_id,turn_id,status);
    CREATE TABLE part(session_id,message_id,sequence,data);
    INSERT INTO session VALUES(1, 'different-workspace');
    INSERT INTO model_usage VALUES(1,10,20,30,'main_turn','completed','account:bigmodel-individual-coding-plan','GLM-5.4');
    INSERT INTO turn_usage VALUES(1,10,'completed');
    INSERT INTO part VALUES(1,20,0,'{"type":"text","text":"unrelated"}');
    INSERT INTO part VALUES(1,30,0,'{"type":"reasoning","text":"excluded"}');
    INSERT INTO part VALUES(1,30,1,'{"type":"text","text":"verified"}');
  `);
  expect(call().rows.zcode.status).toBe("desktop_pending");
  db.query("UPDATE session SET directory = ?").run(pending.desktop.workspace);
  expect(call().rows.zcode.status).toBe("desktop_pending");
  db.query("UPDATE part SET data = ? WHERE message_id = 20").run(
    JSON.stringify({ type: "text", text: question }),
  );
  expect(call().rows.zcode.status).toBe("plan_unverified");
  db.exec("UPDATE model_usage SET provider_id = 'account:bigmodel-team-coding-plan'");
  db.close();
  const result = call();
  expect(result.rows.zcode.model).toBe("GLM-5.4");
  expect(result.read("desktop-zcode.md")).toBe("verified\n");
  expect(call().rows.zcode.skipped).toBeTrue();
  select("changed-again");
  expect(call().rows.zcode.status).toBe("plan_unverified");
  expect(result.sent).toHaveLength(0);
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
