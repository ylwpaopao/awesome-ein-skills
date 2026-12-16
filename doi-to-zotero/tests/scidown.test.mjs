// bun test doi-to-zotero/tests/scidown.test.mjs  (requires playwright-cli and Chrome)
import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "scidown-test-"));
const cli = (...args) => execFileSync("playwright-cli", [`-s=doi-test-${process.pid}`, "--raw", ...args],
  { cwd, encoding: "utf8", timeout: 15000 }).trim();
beforeAll(() => cli("open", "about:blank", "--browser=chrome"), 20000);
afterAll(() => {
  try { cli("close"); } finally { rmSync(cwd, { recursive: true, force: true }); }
}, 20000);

const site = "https://www.scidown.cn";
function fixture(action, url, html) {
  const script = readFileSync(join(import.meta.dir, "../scripts/scidown-" + action + ".js"), "utf8");
  // Run the entire case in one CLI call, with no network or user profile.
  return JSON.parse(cli("run-code", `async page => {
    const act = (${script});
    await page.route("**/*", route => route.fulfill({
      contentType: "text/html; charset=UTF-8", body: ${JSON.stringify(html)}
    }));
    await page.goto(${JSON.stringify(url)});
    const state = await act(page);
    if (state === "checked" && await act(page) !== "checked") throw Error("not idempotent");
    return {
      state,
      checked: await page.locator("input:checked").count(),
      agreement: await page.locator("input[name=agreement]:checked").count(),
      sent: await page.locator("form[data-sent]").count()
    };
  }`));
}

const terms = '<label><input type="checkbox">同意服务条款与免责声明</label>';
const account = '<label><input type="checkbox" name="agreement">同意用户协议</label>';

test("accepts only download terms and never toggles them off", () => {
  expect(fixture("terms", site + "/download", terms + account)).toEqual({
    state: "checked", checked: 1, agreement: 0, sent: 0,
  });
}, 15000);

test("accepts the named offline download disclaimer", () => {
  const offline = terms.replace("服务条款与免责声明", "《网盘离线下载服务条款与免责声明》");
  expect(fixture("terms", site + "/download", offline)).toEqual({
    state: "checked", checked: 1, agreement: 0, sent: 0,
  });
}, 15000);

for (const [name, url, body] of [
  ["wrong origin", site + ".example/download", terms],
  ["unrelated agreement", site + "/download", account],
  ["ambiguous checkboxes", site + "/download", terms + terms],
  ["additional purchase", site + "/download", terms.replace("</label>", "及自动续费</label>")],
]) {
  test("leaves terms unchanged for " + name, () => {
    expect(fixture("terms", url, body)).toEqual({
      state: "inspect", checked: 0, agreement: 0, sent: 0,
    });
  }, 15000);
}

const path = "/wangpan/login.php";
const form = `<form method="post" action="/wangpan/loginaction.php"
    onsubmit="event.preventDefault(); this.dataset.sent = 'yes'">
  <input name="username" placeholder="用户名" value="fixture">
  <input name="password" type="password" placeholder="密码" value="fixture">
  <button type="submit">登 入</button></form>`;
const challenge = attrs => form.replace("<button", `<input name="vercode" ${attrs}><button`);
for (const [name, url, html, state] of [
  ["empty fields", site + path, form.replaceAll('value="fixture"', ""), "use-manager"],
  ["pending challenge", site + path, challenge('placeholder="图形验证码"'), "verification"],
  ["empty required field", site + path, challenge("required"), "verification"],
  ["filled required field", site + path, challenge('required value="fixture"'), "submitted"],
  ["unknown field state", site + path, challenge('value="fixture"'), "inspect"],
  ["account agreement", site + path, form.replace("<button", account + "<button"), "account-terms"],
  ["wrong host", site + ".example" + path, form, "inspect"],
  ["wrong destination", site + path, form.replace("/wangpan/loginaction.php", "https://other.example/"), "inspect"],
  ["submit override", site + path, form.replace("<button", '<button formaction="https://other.example/"'), "inspect"],
  ["filled login", site + path, form, "submitted"],
]) {
  test("login with " + name, () => {
    expect(fixture("login", url, html)).toEqual({
      state, checked: 0, agreement: 0, sent: state === "submitted" ? 1 : 0,
    });
  }, 15000);
}
