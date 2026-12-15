import { randomUUID } from "node:crypto";

// Serialized for OpenCLI browser eval. All variable input is JSON, never code.
export function inspectChat({ site, phase, prompt }) {
  const grok = site === "grok";
  if (location.origin !== (grok ? "https://grok.com" : "https://www.qianwen.com"))
    return { state: "wrong_site" };
  const normalize = (s) =>
    (s || "")
      .replace(/[\u200b\ufeff]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const visible = (n) =>
    n.getBoundingClientRect().height > 0 && getComputedStyle(n).visibility !== "hidden";
  const all = (selector) => [...document.querySelectorAll(selector)].filter(visible);
  const user = grok ? '[data-testid="user-message"]' : "[data-chat-question-wrap]";
  const assistant = grok ? '[data-testid="assistant-message"]' : "[data-chat-answers-wrap]";
  const turns = all(user + "," + assistant);
  if (phase === "read") {
    if (turns.length < 2) return { state: "wait" };
    if (turns.length !== 2 || !turns[0].matches(user) || !turns[1].matches(assistant))
      return { state: "unconfirmed" };
    const question = turns[0].querySelector(grok ? "[data-bubble-text]" : ".question-text-card");
    if (!question || normalize(question.innerText) !== normalize(prompt))
      return { state: "unconfirmed" };
    const reply = turns[1].querySelector(grok ? "[data-response-markdown]" : "#qk-markdown-react");
    const busy = all(
      'button[aria-label*="停止"],button[aria-label*="Stop"],[data-testid="chat-stop"]',
    ).length;
    const finished = grok
      ? document.querySelector('[data-testid="response-footer-actions"]')
      : document.querySelector('button[aria-label="发送消息"]');
    if (busy || !finished || !reply?.innerText.trim()) return { state: "wait" };
    return { state: "reply", text: reply.innerText.trim() };
  }
  if (turns.length || !(location.pathname === "/" || (!grok && location.pathname === "/chat")))
    return { state: "not_new" };
  // Qianwen paints its editable Slate surface before the signed-in page is ready.
  if (
    !grok &&
    (document.readyState !== "complete" ||
      performance.now() < 6000 ||
      (!document.body.innerText.includes("最近对话") &&
        !document.querySelector('img[class*="rounded-full"]')))
  )
    return { state: "wait" };
  if (all("button,a").some((n) => /^(登录|sign in|log in)$/i.test(n.innerText?.trim())))
    return { state: "signed_out" };
  const selector = grok
    ? '.ProseMirror[contenteditable="true"]'
    : '[role="textbox"][contenteditable="true"]';
  const editors = all(selector);
  if (editors.length !== 1) return { state: "wait" };
  const editor = editors[0];
  const draft = editor.querySelector("[data-slate-placeholder]") ? "" : normalize(editor.innerText);
  if (phase === "open") return { state: draft ? "draft" : "ready", selector };
  if (draft !== normalize(prompt)) return { state: "mismatch" };
  const buttons = all(
    grok
      ? 'button[data-testid="chat-submit"],button[aria-label="提交"],button[aria-label="Submit"]'
      : 'button[aria-label="发送消息"]',
  ).filter((n) => !n.disabled);
  if (buttons.length !== 1) return { state: "wait" };
  if (phase === "send") {
    buttons[0].click();
    return { state: "sent" };
  }
  return { state: "ready" };
}

// The stock adapters can lose a Slate input or include a speaker label in the
// prompt. Keep our own background tab through typing, confirmation and reading.
export async function webChat({ site, url, prompt, timeout, commit, command }) {
  const session = "mmr-" + site + "-" + randomUUID();
  const call = (...args) =>
    command(["browser", ...args, "--session", session, "--window", "background"]);
  const probe = (phase) =>
    call(
      "eval",
      "(" +
        inspectChat.toString() +
        ")(" +
        JSON.stringify({ site, phase, prompt: phase === "open" ? "" : prompt }) +
        ")",
    );
  const wait = async (phase, until) => {
    let result;
    do {
      result = await probe(phase);
      if (result?.state !== "wait") break;
      await Bun.sleep(500);
    } while (Date.now() < until);
    return result;
  };
  const preflight = {
    status: "page_unready",
    hint: "未确认空白新对话、完整题目或发送按钮，未点击发送。",
  };
  const uncertain = { status: "no_answer", hint: "无法将回答与本轮题目对应，请查看原会话。" };
  try {
    await call("open", url);
    const home = await wait("open", Date.now() + 15000);
    if (home?.state === "signed_out")
      return { status: "needs_login", hint: "请在所选 Chrome 中登录 " + url };
    if (home?.state !== "ready" || !home.selector) return preflight;
    await call("type", home.selector, prompt);
    if (site === "qwen") await Bun.sleep(1050);
    if ((await wait("check", Date.now() + 6000))?.state !== "ready") return preflight;
    commit();
    if ((await probe("send"))?.state !== "sent") return uncertain;
    const until = Date.now() + timeout * 1000;
    let last;
    while (Date.now() < until) {
      await Bun.sleep(900);
      const result = await probe("read");
      if (result?.state === "wait") {
        last = undefined;
        continue;
      }
      if (result?.state !== "reply" || !result.text) return uncertain;
      if (result.text === last) return { status: "ok", text: last };
      last = result.text;
    }
    return { status: "timeout", hint: "等待完整回答超时。" };
  } catch (issue) {
    if (issue?.status && issue?.hint) return issue;
    throw issue;
  } finally {
    await call("close").catch(() => {});
  }
}
