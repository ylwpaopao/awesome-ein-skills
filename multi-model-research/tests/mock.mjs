import { appendFileSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
const [name, ...a] = process.argv.slice(1),
  bin = basename(name),
  { ROOT, SCENARIO: s } = process.env,
  browser = bin === "opencli" && a[0] === "browser",
  site = browser ? a[a.indexOf("--session") + 1]?.split("-")[1] : bin === "opencli" ? a[0] : bin;
function print(o, exit = 0) {
  console.log(typeof o === "string" ? o : JSON.stringify(o));
  process.exit(exit);
}
const expect = (x) => {
  if (!x) {
    console.error("invalid arguments " + a.slice(0, 3));
    process.exit(88);
  }
};
const ok = (data) => print({ ok: true, data });
const val = (flag) => a[a.indexOf(flag) + 1];
const hosts = {
  deepseek: "chat.deepseek.com",
  qwen: "www.qianwen.com",
  gemini: "gemini.google.com",
  grok: "grok.com",
};
appendFileSync(join(ROOT, "calls"), JSON.stringify([bin, a[0], a[1], Date.now()]) + "\n");
if (bin === "opencli") {
  if (site === "profile")
    ok({
      daemonRunning: true,
      profiles:
        s === "offline"
          ? []
          : [
              { connected: true, contextId: "p", alias: "main" },
              ...(s === "multi" ? [{ connected: true, contextId: "second", alias: "work" }] : []),
            ],
    });
  if (site === "doctor") ok({});
  expect(process.env.OPENCLI_PROFILE === "p" || process.env.OPENCLI_PROFILE === "second");
  if (a.includes("--help"))
    print({
      browser: true,
      access: a[1] === "ask" ? "write" : "read",
      domain: s === "route" && site === "qwen" ? "chat.qwen.ai" : hosts[site],
      command_options: [{ name: "new" }],
      browser_common_options: [{ name: "site-session" }],
    });
  expect(val("--window") === "background");
  if (browser) {
    expect(["qwen", "grok"].includes(site));
    if (a[1] === "open") {
      expect(a[2] === "https://" + hosts[site] + "/");
      ok({ url: a[2] });
    }
    if (a[1] === "close") ok({});
    if (a[1] === "type") {
      expect(a[3] === process.env.QUESTION);
      ok({ typed: true });
    }
    expect(a[1] === "eval");
    const { phase, prompt } = JSON.parse(a[2].slice(a[2].lastIndexOf(')({"site":') + 2, -1));
    if (phase === "open") ok({ state: "ready", selector: "[role=textbox]" });
    expect(prompt === process.env.QUESTION);
    if (phase === "check") ok({ state: s === "mismatch" ? "mismatch" : "ready" });
    if (phase === "read") {
      if (s === "unknown") ok({ state: "unconfirmed" });
      if (s === "refused")
        ok({ state: "reply", text: "你好，我无法回答这个问题，我们换一个话题聊聊吧。" });
      ok({ state: "reply", text: s === "banner" ? "请登录后再试。" : "reply-" + site });
    }
    expect(phase === "send");
  } else {
    expect(val("--site-session") === "ephemeral" && val("-f") === "json");
  }
  if (a[1] === "whoami") {
    if (s === "guest")
      print({ ok: false, error: { code: "AUTH_REQUIRED", message: "private@example.com" } }, 77);
    ok({ logged_in: true, site: "grok", user_id: "private_id", name: "private@example.com" });
  }
  if (a[1] === "status") {
    ok([
      {
        Url: "https://" + hosts[site] + "/",
        Status: "Connected",
        Login: s === "guest" && site === "qwen" ? "No (guest mode)" : "Yes",
      },
    ]);
  }
  if (!browser) expect(a[1] === "ask" && val("--new") === "true" && a.at(-2) === "--");
} else if (bin === "kimi" || bin === "zcode") {
  if (a.includes("--help"))
    print(
      "--agent-file --skills-dir --prompt --output-format --mode --disallowed-tools --json bigmodel",
    );
  if (a[0] === "provider")
    print(s === "fresh" ? "No providers configured." : "Default model: kimi-code/kimi-for-coding");
  expect(
    a.includes("-p") && !a.includes("--yolo") && !a.includes("--auto") && !existsSync("questions.md"),
  );
  if (bin === "zcode")
    expect(
      val("--mode") === "guarded" && a.includes("--json") && val("--disallowed-tools").includes("Bash"),
    );
  if (bin === "kimi") expect(readFileSync(val("--agent-file"), "utf8").includes("tools: []"));
} else process.exit(90);
const q = browser ? process.env.QUESTION : a.at(-1);
expect(q === process.env.QUESTION);
const record = (type) =>
  appendFileSync(
    join(ROOT, "sent"),
    JSON.stringify({
      site,
      type,
      time: Date.now(),
      profile: bin === "opencli" ? process.env.OPENCLI_PROFILE : null,
    }) + "\n",
  );
record("start");
if (s === "unknown" && site === "deepseek")
  print(
    { ok: false, error: { code: "COMMAND_EXEC", message: "private@example.com", outcome: "unknown" } },
    1,
  );
if (s === "unknown" && site === "gemini") ok([{ response: "   " }]);
if (s === "banner" && site === "kimi") print("Please run kimi login to continue.");
if (s === "banner" && site === "deepseek")
  ok([{ response: "请先登录，然后去实际页面核实。这是说明的一部分。" }]);
if (s === "limited" && site === "gemini")
  print({ ok: false, error: { code: "QUOTA", message: "HTTP 429" } }, 1);
if (s === "fresh" && site === "zcode") {
  console.error('{"timeoutMs":4000}\nError: Select a model before sending a message (traceId: ID)');
  process.exit(1);
}
if (s === "slow" && site === "kimi") await Bun.sleep(6000);
// A parallel run must start every channel before any can finish. Avoid assuming
// that six processes will all complete their preflights within a fixed delay.
if (s === "parallel") {
  const ready = (name) => join(ROOT, "started-" + name);
  writeFileSync(ready(site), "");
  const deadline = Date.now() + 5000;
  while (![...Object.keys(hosts), "kimi", "zcode"].every((name) => existsSync(ready(name)))) {
    if (Date.now() > deadline) print("Channels did not run concurrently", 1);
    await Bun.sleep(10);
  }
}
record("end");
if (browser) ok({ state: "sent" });
if (site === "kimi") print("• reply-kimi");
if (site === "zcode") print({ response: "reply-zcode", projection: {}, traceId: "private_id" });
ok([{ response: (site === "gemini" ? "💬 " : "") + "reply-" + site }]);
