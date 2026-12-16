#!/usr/bin/env bun
// Run after pushing main. Never install a missing Skill or replace an Agent link.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repo = "ylwpaopao/awesome-ein-skills";
const root = resolve(import.meta.dir, "..");
const appDirs = {
  claude: ".claude", codex: ".codex", gemini: ".gemini", grokbuild: ".grok",
  opencode: ".config/opencode", hermes: ".hermes", kimi: ".kimi", zcode: ".zcode",
};
const git = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 128 * 1024 ** 2 });
const requireState = (ok, msg) => { if (!ok) throw Error(msg); };

export function publishedHead() {
  const url = git("remote", "get-url", "origin").toString().trim().replace(/\.git$/, "");
  requireState(["https://github.com/", "git@github.com:", "ssh://git@github.com/"]
    .some(prefix => url === prefix + repo), "origin 与本项目不符");
  const head = git("rev-parse", "HEAD").toString().trim();
  const remote = git("ls-remote", "--exit-code", "origin", "refs/heads/main").toString().split("\t")[0];
  requireState(head === remote, "HEAD 与 GitHub main 不一致，未同步");
  return head;
}

// Match CC Switch's compute_dir_hash in src-tauri/src/services/skill/update.rs.
// Rust Path ordering compares path components, so sort each directory separately.
export function snapshot(dir) {
  const hash = createHash("sha256"), extra = createHash("sha256");
  let hasHidden = false;
  function walk(base, hidden) {
    const path = join(dir, base);
    requireState(lstatSync(path).isDirectory(), "统一目录或子目录不是普通目录");
    for (const name of readdirSync(path).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
      const rel = join(base, name), file = join(dir, rel), stat = lstatSync(file);
      const skip = hidden || name.startsWith(".");
      if (stat.isDirectory()) {
        if (name !== "__pycache__") walk(rel, skip);
      } else {
        requireState(stat.isFile(), "存在符号链接或特殊文件，已停止");
        if (name === ".DS_Store" || name.endsWith(".pyc")) continue;
        if (skip) hasHidden = true;
        (skip ? extra : hash).update(rel).update("\0").update(readFileSync(file)).update("\0");
      }
    }
  }
  walk("", false);
  const visible = hash.digest("hex"), hidden = hasHidden ? extra.digest("hex") : "";
  return { hash: visible, hidden, full: visible + hidden };
}

// Export committed blobs only. Untracked files and local edits never enter CC Switch.
function exportSkill(commit, name, dest) {
  const entries = git("ls-tree", "-rz", commit + ":" + name).toString().split("\0").filter(Boolean);
  for (const entry of entries) {
    const match = /^(100644|100755) blob ([a-f0-9]+)\t([^\t\n]+)$/.exec(entry);
    requireState(match && !match[3].split("/").some(x => ["", ".", "..", ".git"].includes(x)),
      "提交中存在非普通文件或不安全路径");
    const [, mode, oid, rel] = match;
    const file = join(dest, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, git("cat-file", "blob", oid), { flag: "wx", mode: mode === "100755" ? 0o755 : 0o644 });
  }
  const raw = readFileSync(join(dest, "SKILL.md"), "utf8");
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw);
  const meta = front && Bun.YAML.parse(front[1]);
  requireState(meta?.name === name && typeof meta.description === "string", "SKILL.md 元数据与目录不符");
  return { ...snapshot(dest), description: meta.description };
}

function verifyLinks(home, row, dir) {
  const apps = [];
  for (const [key, flag] of Object.entries(row)) {
    if (!key.startsWith("enabled_") || !flag) continue;
    const app = key.slice(8);
    requireState(Object.hasOwn(appDirs, app), "需先核对 " + app + " 的技能目录");
    const link = join(home, appDirs[app], "skills", row.directory);
    requireState(lstatSync(link).isSymbolicLink() && realpathSync(link) === realpathSync(dir),
      app + " 未链接到 CC Switch 统一目录");
    apps.push(app);
  }
  return apps;
}

export function syncOne(name, commit, { home = homedir(), check = false } = {}) {
  requireState(/^[a-z0-9][a-z0-9-]*$/.test(name) && /^[a-f0-9]{40}$/.test(commit), "无效 Skill 或提交");
  const base = join(home, ".cc-switch"), dir = join(base, "skills", name);
  const config = JSON.parse(readFileSync(join(base, "settings.json"), "utf8"));
  requireState(config.skillStorageLocation === "cc_switch" && ["auto", "symlink"].includes(config.skillSyncMethod),
    "当前 CC Switch 未使用统一目录和符号链接");
  const file = join(base, "cc-switch.db");
  const id = repo + ":" + name;
  const readRow = db => {
    const rows = db.query("SELECT * FROM skills WHERE directory = ? COLLATE NOCASE OR id = ?").all(name, id);
    if (!rows.length) return null;
    const [r] = rows;
    requireState(rows.length === 1 && r.id === id && r.directory === name &&
      (r.repo_host ?? "github.com") === "github.com" && r.repo_owner + "/" + r.repo_name === repo &&
      r.repo_branch === "main", "来源、分支或目录不匹配");
    requireState(db.query(`SELECT 1 FROM skill_repos WHERE owner=? AND name=? AND branch='main'
      AND host='github.com' AND enabled=1`).get(r.repo_owner, r.repo_name), "CC Switch 未启用本仓库的 main 分支");
    return r;
  };
  // Once CC Switch exits, macOS read-only SQLite cannot recreate the WAL sidecars.
  // Only read a standalone file as immutable. Recheck under a write lock before swapping.
  const hasJournal = () => ["-wal", "-shm", "-journal"].some(ext => existsSync(file + ext));
  const standalone = !hasJournal(), before = lstatSync(file, { bigint: true });
  requireState(before.isFile() && lstatSync(join(base, "skills")).isDirectory(), "CC Switch 存储路径异常");
  const db = new Database(standalone ? pathToFileURL(file).href + "?mode=ro&immutable=1" : file,
    { readonly: true });
  let row;
  try {
    requireState(db.query("PRAGMA user_version").get().user_version === 31,
      "CC Switch 数据库版本变化，需先复核兼容性");
    row = readRow(db);
    if (standalone) {
      const after = lstatSync(file, { bigint: true });
      requireState(!hasJournal() && before.ino === after.ino && before.mtimeNs === after.mtimeNs,
        "读取时 CC Switch 数据库有变化，请重试");
    }
  } finally { db.close(); }
  if (!row) return { name, status: "未安装，跳过" };
  const apps = verifyLinks(home, row, dir);
  const current = snapshot(dir);
  requireState(current.hash === row.content_hash, "统一目录有本地改动或哈希不匹配，已保留");
  const cache = check ? tmpdir() : join(home, "Library", "Caches", "awesome-ein-skills");
  if (!check) mkdirSync(cache, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(cache, name + "-"));
  const next = join(staging, "next"), previous = join(staging, "previous");
  let moved = false, replaced = false;
  try {
    const target = exportSkill(commit, name, next);
    if (target.full === current.full) return { name, status: "已一致", apps };
    requireState(!current.hidden || current.hidden === target.hidden,
      "统一目录有无法从 CC Switch 哈希核实的隐藏文件，已保留");
    if (check) return { name, status: "待更新", apps };
    writeFileSync(join(staging, "metadata.json"), JSON.stringify(row), { flag: "wx", mode: 0o600 });
    const writer = new Database(file, { readwrite: true, create: false });
    try {
      writer.transaction(() => {
        requireState(writer.query("PRAGMA user_version").get().user_version === 31 &&
          JSON.stringify(readRow(writer)) === JSON.stringify(row) &&
          snapshot(dir).full === current.full, "更新期间安装记录或内容发生变化");
        verifyLinks(home, row, dir);
        renameSync(dir, previous);
        moved = true;
        renameSync(next, dir);
        replaced = true;
        const result = writer.query(`UPDATE skills SET name=?, description=?, content_hash=?, updated_at=?
          WHERE id=? AND content_hash=?`).run(name, target.description, target.hash,
          Math.floor(Date.now() / 1000), id, row.content_hash);
        const updated = readRow(writer);
        requireState(result.changes === 1 && updated?.content_hash === target.hash &&
          updated.name === name && updated.description === target.description &&
          Object.keys(row).filter(k => k.startsWith("enabled_")).every(k => updated[k] === row[k]) &&
          snapshot(dir).full === target.full, "更新校验失败");
        verifyLinks(home, row, dir);
      }).immediate();
    } catch (error) {
      if (replaced) renameSync(dir, next);
      if (moved) renameSync(previous, dir);
      moved = false;
      throw error;
    } finally { writer.close(); }
    return { name, status: "已更新", apps, backup: staging };
  } finally {
    if (!moved) rmSync(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = Bun.argv.slice(2), check = args[0] === "--check";
  if (check) args.shift();
  requireState(args.length, "用法  bun scripts/sync-cc-switch.mjs [--check] <skill> ...");
  requireState(!process.env.CC_SWITCH_CONFIG_DIR ||
    resolve(process.env.CC_SWITCH_CONFIG_DIR) === join(homedir(), ".cc-switch"), "检测到自定义 CC Switch 数据目录");
  const commit = publishedHead();
  for (const name of new Set(args)) {
    try { console.log(JSON.stringify({ ...syncOne(name, commit, { check }), commit })); }
    catch (error) { console.error(name, error.message); process.exitCode = 1; }
  }
}
