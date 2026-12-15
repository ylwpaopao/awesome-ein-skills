#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { ask, getBridge, names, web } from "./channels.mjs";
import { askTeam, zcodePlan } from "./zcode-team.mjs";

const usage = [
  "bun research.mjs doctor [--only deepseek,qwen,gemini,grok,kimi,zcode] [--profile ID]",
  "bun research.mjs run --questions-file FILE [--output-dir DIR] [--only LIST] [--profile ID] [--timeout 180]",
  "doctor 预检环境和授权，不发题。run 默认选取全部渠道，智谱默认仅使用团队套餐的后台 CLI。",
  "在原目录用相同的题目和 --only 补跑未发出的渠道，已收回答或提交情况不明时不会重复发题。",
].join("\n");

const iso = () => new Date().toISOString();
const sha256 = text => createHash("sha256").update(text).digest("hex");
const toJson = obj => JSON.stringify(obj, null, 2) + "\n";
const create = (file, content) => writeFileSync(file, content, { flag: "wx", mode: 0o600 });
function atomic(file, value) {
  const temp = file + "." + randomUUID() + ".tmp";
  create(temp, toJson(value));
  renameSync(temp, file);
}

function prepare(values) {
  const path = values["questions-file"];
  if (!path) throw Error("run 需要 --questions-file。");
  const source = readFileSync(path, "utf8");
  if (!source.trim() || source.includes("\0") || Buffer.byteLength(source) > 96000)
    throw Error("请提供非空、无 NUL 且不超过 96 KB 的纯文本问题包。");
  // A leading slash can be interpreted as an agent command, even in headless mode.
  const prompt = /^[/-]/.test(source.trimStart()) ? "# 调研问题\n\n" + source.trim() : source.trim();
  const digest = sha256(prompt);
  const dir = resolve(values["output-dir"] || join(".mmr", iso().replace(/\D/g,"").slice(0,14) + "-" + randomUUID().slice(0,8)));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, ".running");
  try { create(lock, toJson({ pid: process.pid, started: iso() })); }
  catch { throw Error("无法独占运行目录。检查目录权限及 .running 对应进程，避免并发重发。"); }
  try {
    const copy = join(dir, "questions.md"), manifest = join(dir, "status.json");
    if (!existsSync(copy)) create(copy, source);
    if (readFileSync(copy, "utf8") !== source) throw Error("目录内已有其他问题包，请换用新目录。");
    const report = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) :
      { version: 1, created: iso(), sha256: digest, channels: {} };
    if (report.version !== 1 || report.sha256 !== digest || !report.channels)
      throw Error("运行记录与题目不匹配，已停止。");
    const save = () => atomic(manifest, { ...report, updated: iso() });
    save();
    return { prompt, dir, lock, report, save };
  } catch (err) { unlinkSync(lock); throw err; }
}

async function main() {
  const { values, positionals } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: {
    only: { type: "string" }, profile: { type: "string" }, timeout: { type: "string" },
    "questions-file": { type: "string" }, "output-dir": { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  if (values.help || !positionals.length) return console.log(usage);
  const mode = positionals[0];
  if (positionals.length !== 1 || !["doctor", "run"].includes(mode)) throw Error(usage);
  if (mode === "doctor" && (values["questions-file"] || values["output-dir"])) throw Error(usage);
  const selected = values.only === undefined ? names : [...new Set(values.only.split(",").map(x => x.trim()))];
  if (selected.some(x => !names.includes(x))) throw Error("未知渠道，可选 " + names.join(","));
  const timeout = Number(values.timeout ?? 180);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 1800) throw Error("--timeout 为 1–1800 秒。");
  const requested = (values.profile ?? process.env.OPENCLI_PROFILE ?? "").trim();
  const run = mode === "run" ? prepare(values) : null;
  const results = {};
  let connection;
  try {
    async function one(name) {
      const old = run?.report.channels[name];
      const filename = old?.desktop ? "desktop-zcode.md" : (web[name] ? "browser-" : "cli-") + name + ".md";
      if (old?.outcome === "answered") {
        if (name === "zcode") {
          const previous = old.team ?? old.desktop;
          const current = zcodePlan(previous);
          if (current && (!previous || current.status || old.provider !== current.provider)) {
            results[name] = { ...old, status: "plan_unverified", skipped: true,
              hint: "旧回答与当前桌面团队配置不匹配，不复用，不重发。" };
            run.report.channels[name] = results[name];
            run.save();
            return;
          }
        }
        let saved = "";
        try { saved = readFileSync(join(run.dir, filename), "utf8"); } catch {}
        if (!saved.trim() || (old.answerSha256 && sha256(saved) !== old.answerSha256)) {
          const issue = { ...old, status: "file_unavailable", hint: "回答文件丢失或已变更，请恢复原文件，未重新发题。" };
          results[name] = issue;
          run.report.channels[name] = issue;
          run.save();
          return;
        }
        if (old.status === "file_unavailable" || old.status === "plan_unverified") {
          old.status = "ok";
          delete old.hint;
          run.save();
        }
      }
      if (old?.attempted && !(values.only && old.outcome === "rejected")) {
        results[name] = { ...old, skipped: true };
        return;
      }
      if (run && existsSync(join(run.dir, filename))) {
        results[name] = { status: "file_conflict", hint: "已有回答文件，未提交，请核对目录。" };
        return;
      }
      const record = { started: iso(), route: web[name] ? "opencli" : name, attempted: false };
      const persist = () => {
        if (run) { run.report.channels[name] = { ...record }; run.save(); }
      };
      const commit = () => {
        Object.assign(record, { attempted: true, status: "dispatching", outcome: "unknown", dispatched: iso() });
        persist();
      };
      let result;
      try {
        const bridge = web[name] ? (connection ??= getBridge(requested)) : undefined;
        if (name === "zcode") {
          if (old?.desktop) {
            // 2.0.1 may have dispatched this question outside the script.
            result = { status: "legacy_pending", hint: "旧版桌面任务可能已提交，已停止，未重发。" };
            record.desktop = old.desktop;
            record.route = "zcode-desktop";
          } else {
            const plan = zcodePlan(old?.team);
            if (plan) {
              record.route = "zcode-app-server";
              record.team = old?.team;
              if (plan.status) result = plan;
              else {
                record.team = { fingerprint: plan.fingerprint };
                record.provider = plan.provider;
                result = await askTeam(plan, { prompt: run?.prompt, timeout, commit });
                if (result.model) record.model = result.model;
              }
            }
          }
        }
        result ??= await ask(name, { prompt: run?.prompt, timeout, bridge, commit });
        if (result.status === "ok") {
          const body = result.text + "\n";
          create(join(run.dir, filename), body);
          Object.assign(record, { file: filename, answerSha256: sha256(body), outcome: "answered" });
        } else if (record.attempted && result.status === "refused") {
          record.outcome = "refused";
        } else if (record.attempted && !result.banner && ["needs_login", "model_required", "provider_config_missing"].includes(result.status) && !web[name]) {
          record.outcome = "rejected";
        }
      } catch (error) {
        result = { status: "local_error", hint: "检查本机命令与目录权限。" +
          (error.code && /^[A-Z_]+$/.test(error.code) ? " (" + error.code + ")" : "") };
      }
      Object.assign(record, { status: result.status, finished: iso(), hint: result.hint });
      if (record.outcome === "unknown") record.hint = (record.hint ?? "") + " 提交结果不明，请核对原会话，勿直接重发。";
      results[name] = record;
      persist();
      console.error(name + "  " + record.status + (record.hint ? "  " + record.hint : ""));
    }
    // Let every job settle before releasing the run lock, even after a filesystem error.
    const jobs = await Promise.allSettled(selected.map(one));
    const failed = jobs.find(job => job.status === "rejected");
    if (failed) throw failed.reason;
    const profile = connection ? (await connection).profile : undefined;
    const good = Object.values(results).filter(x => ["ok", "ready", "cli_ready"].includes(x.status)).length;
    console.log(toJson({ mode, dir: run?.dir, profile, selected, available: good, channels: results }).trim());
    if (!good) process.exitCode = 3;
  } finally { if (run) unlinkSync(run.lock); }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
