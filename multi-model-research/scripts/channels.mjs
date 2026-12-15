import { accessSync, constants, existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { webChat } from "./web-chat.mjs";

export const web = {
  deepseek: "https://chat.deepseek.com/",
  qwen: "https://www.qianwen.com/",
  gemini: "https://gemini.google.com/app",
  grok: "https://grok.com/",
};
export const names = [...Object.keys(web), "kimi", "zcode"];
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const problem = (status, hint) => ({ status, hint });
const parse = s => { try { return JSON.parse(s); } catch { return null; } };
const common = ["--window", "background", "--site-session", "ephemeral", "-f", "json"];

// No shell interpolation. Drain both streams concurrently and never echo raw diagnostics.
async function invoke(argv, seconds, { cwd, env = {} } = {}) {
  let proc;
  try {
    proc = Bun.spawn(argv, {
      cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe",
      env: { ...process.env, ...env, NO_COLOR: "1" },
    });
  } catch { return { code: -1, out: "", err: "spawn failed" }; }
  let timed = false, kill;
  const timer = setTimeout(() => {
    timed = true;
    proc.kill("SIGTERM");
    kill = setTimeout(() => { if (proc.exitCode === null) proc.kill("SIGKILL"); }, 1800);
  }, seconds * 1000);
  try {
    const [code, out, err] = await Promise.all([
      proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text(),
    ]);
    return { code, out, err, timed, json: parse(out) };
  } finally { clearTimeout(timer); clearTimeout(kill); }
}

const bridgeHint = "打开已安装并启用 OpenCLI 扩展的 Chrome，检查 opencli doctor 和 opencli profile list。";
// The CLI in ZCode.app looks for provider/ next to the entry point, but the
// desktop package puts it one level higher under Resources/config/provider.
function zcodeEnv(bin) {
  if (!bin || process.env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE) return {};
  const executable = realpathSync(bin);
  if (!executable.endsWith("/ZCode.app/Contents/Resources/glm/zcode.cjs")) return {};
  const config = join(dirname(executable), "../config/provider/zcode-builtin.json");
  return existsSync(config) ? { ZCODE_BUILTIN_PROVIDER_CONFIG_FILE: config } : {};
}
function zcodeLogin(bin) {
  const config = zcodeEnv(bin).ZCODE_BUILTIN_PROVIDER_CONFIG_FILE;
  const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
  return (config ? "ZCODE_BUILTIN_PROVIDER_CONFIG_FILE=" + quote(config) + " " : "") +
    (bin ? quote(bin) : "zcode") + " login bigmodel";
}
const login = (name, bin) => problem("needs_login", web[name] ? "请在所选 Chrome 中登录 " + web[name] :
  name === "kimi" ? "请在终端运行 kimi login，完成 Kimi Code 授权。" :
    "请在终端运行 " + zcodeLogin(bin) + "，或按账号选择 login zai。");

function failure(name, r, bin) {
  const e = r.json?.error;
  const diagnostic = r.err.split("\n").filter(line => /^error[: ]/i.test(line)).at(-1);
  const why = [e?.code, e?.message, diagnostic || r.err, r.code ? r.out : ""].join(" ");
  if (r.timed) return problem("timeout", "子进程超过时限。");
  if (name === "zcode" && /select a model before sending|no model selected|未选择模型/i.test(why))
    return problem("model_required", "请先在 ZCode 选择智谱 GLM。未授权时，" + login(name, bin).hint);
  if (/无法定位 CLI ZCode|cannot (?:locate|find).*provider config/i.test(why))
    return problem("provider_config_missing", "检查 ZCode 的内置 provider 配置，或安装独立 ZCode CLI。");
  if (name === "zcode" && /no (?:available |configured |default )*(?:providers?|models?|credentials?)\b|login required|sign in (?:first|to)|no.*access token|(?:尚未|没有|未).{0,10}(?:可用模型|配置模型|连接模型|供应商|登录)|需要登录|请先.{0,6}授权/i.test(why))
    return login(name, bin);
  if (r.code === 75 || /\btimeout\b|timed out|超时/i.test(why))
    return problem("timeout", "命令超时。");
  if (/captcha|challenge required|human verification|人机验证|安全验证/i.test(why))
    return problem("verification", "请在 Chrome 中手动完成验证 " + (web[name] || ""));
  if (/quota|rate.limit|insufficient.balance|429\b|额度|余额不足|限流/i.test(why))
    return problem("limited", "检查套餐额度、限流或账号权限。");
  if (r.code === 77 || /auth.required|authenticat(?:e|ion) (?:failed|required)|unauthori[sz]ed|not (?:logged|signed) in|invalid.*(?:key|token)|\b401\b|(?:kimi|zcode) login|\/login\b|请.{0,4}登录|未登录|登录过期|未授权/i.test(why))
    return login(name, bin);
  if (r.code === 69 || /bridge|daemon|extension.*connect/i.test(why))
    return problem("bridge_unavailable", bridgeHint);
  if (/unknown (?:command|option)|unrecognized (?:command|option)|node:sea|bad interpreter|unsupported option/i.test(why))
    return problem("incompatible", "检查 CLI 版本及命令帮助，确认运行时可用。");
  if (/fetch failed|ECONN|ENOTFOUND|network|socket|TLS|网络/i.test(why))
    return problem("network_error", "检查网络与服务可用性。");
  const id = /^[A-Za-z0-9_.-]{1,48}$/.test(e?.code ?? "") ? e.code : "exit " + r.code;
  return problem("failed", "命令失败（" + id + "），用对应 CLI 检查配置和授权。");
}

export function chooseProfile(profiles, wanted) {
  const live = profiles.filter(p => p.connected && p.contextId);
  const matches = wanted ? live.filter(p => p.contextId === wanted || p.alias === wanted) : live;
  if (matches.length === 1) return { profile: matches[0].contextId };
  if (!live.length) return problem("bridge_unavailable", bridgeHint);
  return problem("profile_required", "请通过 --profile 指定在线配置，候选为 " +
    live.map(p => p.contextId + (p.alias ? " (" + p.alias + ")" : "")).join(", "));
}

export async function getBridge(wanted) {
  const bin = Bun.which("opencli");
  if (!bin) return problem("missing_cli", "安装 OpenCLI 及 Chrome Browser Bridge 扩展，再运行 opencli doctor。");
  const list = () => invoke([bin, "profile", "list"], 8);
  let check = await list();
  if (!check.json?.data?.profiles?.some(p => p.connected)) {
    // profile list alone does not start the daemon. Never restart it or change global preferences.
    await invoke([bin, "doctor"], 18, { env: { OPENCLI_WINDOW: "background" } });
    check = await list();
  }
  if (check.code || !Array.isArray(check.json?.data?.profiles))
    return problem("bridge_unavailable", bridgeHint);
  return { ...chooseProfile(check.json.data.profiles, wanted), bin };
}

function siteStatus(name, data) {
  const row = data?.[0];
  if (!row) return problem("page_unready", "未获得可识别的页面状态。");
  let url;
  try { url = new URL(row.Url); } catch { return problem("page_unready", "未获得有效的网址。"); }
  if (url.hostname === "accounts.google.com" && name === "gemini") return login(name);
  if (url.origin !== new URL(web[name]).origin)
    return problem("unexpected_site", "页面跳转到了其他站点，请在 Chrome 核实 " + web[name]);
  if (/^no\b/i.test(row.Login) || /\/(?:sign_in|login)(?:\/|$)/.test(url.pathname)) {
    return login(name);
  }
  if (row.Login !== "Yes" || row.Status !== "Connected")
    return problem("page_unready", "检查页面加载、验证提示和输入框 " + web[name]);
  return { status: "ready" };
}

export function webAnswer(name, data) {
  if (!Array.isArray(data)) return "";
  const value = data.at(-1)?.response;
  if (typeof value !== "string") return "";
  return (name === "gemini" ? value.replace(/^💬\s*/u, "") : value).trim();
}

async function browser(name, bridge, prompt, timeout, commit) {
  const { bin, profile, status, hint } = await bridge;
  if (status) return problem(status, hint);
  const opts = { env: { OPENCLI_PROFILE: profile, OPENCLI_WINDOW: "background" } };
  const managed = name === "qwen" || name === "grok";
  const entry = managed ? (name === "grok" ? "whoami" : "status") : "ask";
  const help = (await invoke([bin, name, entry, "--help", "-f", "json"], 10, opts)).json;
  if (!help?.browser || help.access !== (managed ? "read" : "write") || help.domain !== new URL(web[name]).hostname ||
      (!managed && !help.command_options?.some(o => o.name === "new")) ||
      !help.browser_common_options?.some(o => o.name === "site-session"))
    return problem("incompatible", "检查 opencli " + name + " " + entry + " --help -f json 的站点和选项。");
  let state;
  // Grok may show a working editor to anonymous visitors. Discard identity fields.
  if (name === "grok") {
    const auth = await invoke([bin, name, "whoami", ...common], 40, opts);
    if (auth.code || !auth.json?.ok) {
      const issue = failure(name, auth);
      if (issue.status === "needs_login") issue.hint += "，如遇人机验证请手动完成。";
      return issue;
    }
    const identity = Array.isArray(auth.json.data) ? auth.json.data[0] : auth.json.data;
    if (identity?.logged_in !== true || (identity.site && identity.site !== "grok"))
      return problem("login_or_verification", "请在 Chrome 核实账号或完成验证 " + web.grok);
    state = { status: "ready" };
  }
  for (let i = 0; name !== "grok" && i < 2; i++) {
    const r = await invoke([bin, name, "status", ...common], 48, opts);
    state = r.code || !r.json?.ok ? failure(name, r) : siteStatus(name, r.json.data);
    if (state.status !== "page_unready" || i) break;
    await delay(1600);
  }
  if (!prompt || state.status !== "ready") return state;
  if (managed) {
    const command = async args => {
      const r = await invoke([bin, ...args], 35, opts);
      if (r.code || r.timed || !r.json?.ok || r.json.error) throw failure(name, r);
      return r.json.data;
    };
    const result = await webChat({ site: name, url: web[name], prompt, timeout, commit, command });
    return result.status === "ok" ? answer(name, result.text, prompt) : result;
  }
  commit();
  const r = await invoke([bin, name, "ask", "--new", "true", "--timeout", String(timeout),
    ...common, "--", prompt], timeout + 15, opts);
  if (r.code || !r.json?.ok || r.timed || r.json?.error) return failure(name, r);
  return answer(name, webAnswer(name, r.json.data), prompt);
}

function cliPath(name) {
  const custom = process.env["MMR_" + name.toUpperCase() + "_BIN"];
  if (custom) return Bun.which(custom);
  const installed = Bun.which(name);
  if (installed || name !== "zcode" || process.platform !== "darwin") return installed;
  for (const base of ["/Applications", join(homedir(), "Applications")]) {
    const path = join(base, "ZCode.app/Contents/Resources/glm/zcode.cjs");
    try { accessSync(path, constants.X_OK); return path; } catch {}
  }
}

function answer(name, text, prompt, bin) {
  if (typeof text !== "string" || !text.trim() || text.trim() === prompt.trim())
    return problem("no_answer", "没有可区分于题目的助手回答，请先核对原会话。");
  // A successful process exit sometimes carries only the login banner. Do
  // not flag a research response merely because it discusses authentication.
  const line = text.trim().replace(/[.!。！]+$/u, "");
  if (name === "qwen" && /^(?:你好[，,]\s*)?我无法回答这个问题[，,]\s*我们换一个话题聊聊吧$/u.test(line))
    return problem("refused", "千问只返回了拒答提示，未取得有效回答。");
  if (/^(?:请(?:先|重新)?登录(?:后(?:再试|重试|继续|使用))?|登录(?:已过期|失效)[，, ]*请重新登录|please (?:log in|sign in)(?: to continue)?|please run [\x60'"]?(?:kimi|zcode) login(?: bigmodel| zai)?[\x60'"]? to continue)$/iu.test(line))
    return { ...login(name, bin), banner: true };
  return { status: "ok", text: text.trim() };
}

async function local(name, prompt, timeout, commit) {
  const bin = cliPath(name), kimi = name === "kimi";
  if (!bin) return problem("missing_cli", "请安装 " + (kimi ? "Kimi Code CLI" : "智谱 ZCode CLI") +
    "，或用 MMR_" + name.toUpperCase() + "_BIN 指定可执行文件。");
  const cwd = mkdtempSync(join(tmpdir(), "mmr-" + name + "-"));
  try {
    const help = await invoke([bin, "--help"], 12, { cwd });
    const flags = kimi ? ["--agent-file", "--skills-dir", "--prompt", "--output-format"] :
      ["--disallowed-tools", "--mode", "--prompt", "--json", "bigmodel"];
    if (help.code || !flags.every(flag => help.out.includes(flag)))
      return problem("incompatible", "检查 " + name + " --help 及其运行时，确保支持受限的单次提问。");
    const args = [];
    if (kimi) {
      const providers = await invoke([bin, "provider", "list"], 12, { cwd });
      const model = process.env.MMR_KIMI_MODEL || providers.out.match(/Default model:\s*(\S+)/i)?.[1];
      if (!model && /no (?:default model|providers?)|not configured|kimi login|未配置/i.test(providers.out + providers.err))
        return login(name, bin);
      if (!model || !/^(?:kimi-code|kimi|moonshot(?:ai)?)[/](?:kimi|k\d)/i.test(model))
        return problem("model_required", "用 kimi provider list 确认 Kimi 模型，必要时用 MMR_KIMI_MODEL 指定其别名。");
      args.push("--model", model, "--agent-file", join(import.meta.dir, "kimi-research.md"),
        "--skills-dir", cwd, "--output-format", "text");
    } else {
      args.push("--mode", "guarded", "--json", "--no-color", "--disallowed-tools",
        "Bash,Shell,Edit,ApplyPatch,Write,Read,ReadSessionContext,Glob,Grep,NotebookEdit,Task,Agent,Skill,ToolSearch,WebFetch,WebSearch,web_search,Browser,ComputerUse,js,js_reset,js_add_node_module_dir,mcp__node_repl__js,mcp__node_repl__js_reset,mcp__node_repl__js_add_node_module_dir,SendMessage,CreateWorkflow,AmendWorkflow,FillWorkflowHole");
    }
    if (!prompt) return { status: "cli_ready", hint: "已检查入口，未验证授权和额度。" +
      (kimi ? "" : "请确认当前选择智谱 GLM。未授权时，" + login(name, bin).hint) };
    commit();
    const r = await invoke([bin, ...args, "-p", prompt], timeout, { cwd, env: kimi ? {} : zcodeEnv(bin) });
    if (r.code || r.timed || r.json?.error) return failure(name, r, bin);
    return answer(name, kimi ? r.out.replace(/^• /u, "") : r.json?.response, prompt, bin);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

export async function ask(name, options) {
  const { bridge, prompt, timeout, commit } = options;
  return web[name] ? browser(name, bridge, prompt, timeout, commit) : local(name, prompt, timeout, commit);
}
