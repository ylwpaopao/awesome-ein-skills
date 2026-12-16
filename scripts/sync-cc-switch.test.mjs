import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { execFileSync } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { snapshot, syncOne } from "./sync-cc-switch.mjs";

const name = "multi-web-search";
const commit = execFileSync("git", ["rev-parse", "HEAD"]).toString().trim();
const published = execFileSync("git", ["show", commit + ":" + name + "/SKILL.md"]).toString();
const old = "old release\n";
let home, base, dir, file, link, db;
const sync = (check = false) => syncOne(name, commit, { home, check });
const record = () => db.query("SELECT * FROM skills").get();

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ein-sync-test-"));
  base = join(home, ".cc-switch");
  dir = join(base, "skills", name);
  file = join(dir, "SKILL.md");
  link = join(home, ".codex", "skills", name);
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(home, ".codex", "skills"), { recursive: true });
  symlinkSync(dir, link);
  writeFileSync(file, old);
  writeFileSync(join(base, "settings.json"), JSON.stringify({
    skillStorageLocation: "cc_switch", skillSyncMethod: "auto",
  }));
  db = new Database(join(base, "cc-switch.db"));
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA user_version=31;
    CREATE TABLE skill_repos(owner, name, host, branch, enabled);
    INSERT INTO skill_repos VALUES('ylwpaopao','awesome-ein-skills','github.com','main',1);
    CREATE TABLE skills(id TEXT PRIMARY KEY, directory TEXT, name, description, content_hash, updated_at,
      installed_at, repo_host, repo_owner, repo_name, repo_branch, enabled_codex, enabled_claude);`);
  db.query(`INSERT INTO skills VALUES(?,?,?,'old',?,0,123,NULL,'ylwpaopao','awesome-ein-skills','main',1,0)`)
    .run("ylwpaopao/awesome-ein-skills:" + name, name, name, snapshot(dir).hash);
});
afterEach(() => {
  db.close();
  rmSync(home, { recursive: true, force: true });
});

test("dry run, update, backup and repeat preserve the link, source and app settings", () => {
  const before = record(), inode = lstatSync(link).ino;
  expect(sync(true).status).toBe("待更新");
  expect(record()).toEqual(before);
  expect(readFileSync(file, "utf8")).toBe(old);
  const result = sync();
  expect(result.status).toBe("已更新");
  expect(readFileSync(join(result.backup, "previous", "SKILL.md"), "utf8")).toBe(old);
  expect(JSON.parse(readFileSync(join(result.backup, "metadata.json"), "utf8"))).toEqual(before);
  expect(readFileSync(join(link, "SKILL.md"), "utf8")).toBe(published);
  expect(lstatSync(link).ino).toBe(inode);
  const after = record();
  expect(after).toEqual({ ...before, updated_at: expect.any(Number),
    content_hash: snapshot(dir).hash, description: expect.any(String) });
  expect(after.description).not.toBe("old");
  expect(sync().status).toBe("已一致");
  expect(record()).toEqual(after);
});

test("uninstalled Skills stay uninstalled, including when CC Switch has closed its WAL", () => {
  db.exec("DELETE FROM skills");
  db.close();
  unlinkSync(link);
  rmSync(dir, { recursive: true });
  expect(sync().status).toContain("跳过");
  expect(existsSync(dir)).toBe(false);
  expect(existsSync(link)).toBe(false);
});

test("database failure after directory swap restores the old release and metadata", () => {
  const before = record();
  db.exec("CREATE TRIGGER fault BEFORE UPDATE ON skills BEGIN SELECT RAISE(ABORT, 'injected'); END");
  expect(() => sync()).toThrow("injected");
  expect(readFileSync(join(link, "SKILL.md"), "utf8")).toBe(old);
  expect(record()).toEqual(before);
});

test("refuses local modifications, a different source, disabled repo and incompatible schema", () => {
  writeFileSync(file, "edited");
  expect(() => sync()).toThrow("本地改动");
  expect(readFileSync(file, "utf8")).toBe("edited");
  db.exec("UPDATE skills SET repo_branch='other'");
  expect(() => sync()).toThrow("来源");
  db.exec("UPDATE skills SET repo_branch='main'; UPDATE skill_repos SET enabled=0");
  expect(() => sync()).toThrow("未启用");
  db.exec("PRAGMA user_version=32");
  expect(() => sync()).toThrow("数据库版本");
  expect(() => syncOne("../unsafe", commit, { home })).toThrow("无效");
});

test("keeps foreign links intact and does not re-enable disabled apps", () => {
  unlinkSync(link);
  symlinkSync(home, link);
  expect(() => sync()).toThrow("未链接");
  db.exec("UPDATE skills SET enabled_codex=0");
  expect(sync().apps).toEqual([]);
  expect(record().enabled_codex).toBe(0);
  expect(realpathSync(link)).toBe(realpathSync(home));
});

test("protects an extra local dotfile even though CC Switch does not hash it", () => {
  const extra = join(dir, ".local");
  writeFileSync(extra, "user settings");
  expect(snapshot(dir).hash).toBe(record().content_hash);
  expect(() => sync()).toThrow("隐藏文件");
  expect(readFileSync(extra, "utf8")).toBe("user settings");
});
