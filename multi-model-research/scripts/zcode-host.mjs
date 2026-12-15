import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "./zcode-rpc.mjs";

export const version = "4.2.1";
export const runtime = join(homedir(), "Library", "Caches", "multi-model-research", "zcode-" + version + "-darwin-arm64");
const failure = (status, hint) => ({ status, hint });
const readJson = file => JSON.parse(readFileSync(file, "utf8"));

function serverPath() {
  const custom = process.env.MMR_ZCODE_SERVER_BIN;
  if (custom) return custom.startsWith("/") ? Bun.which(custom) : null;
  if (process.platform !== "darwin" || process.arch !== "arm64") return null;
  const bin = join(runtime, "bin", "zcode");
  return existsSync(bin) ? bin : null;
}

// Check both versions before letting the host open the desktop data directory.
// Use the distribution's own matching Agent. Never run "login" or "--daemon".
export async function withHost(root, timeout, use) {
  const bin = serverPath();
  if (!bin) return failure("missing_host", "缺少 ZCode 团队命令行组件。见 references/access.md，未打开桌面端。");
  if (!process.env.MMR_ZCODE_SERVER_BIN) {
    const app = ["/Applications", join(homedir(), "Applications")]
      .map(base => join(base, "ZCode.app/Contents/Info.plist")).find(existsSync);
    if (!app || Bun.spawnSync(["/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", app])
        .stdout.toString().trim() !== version)
      return failure("incompatible", "ZCode 版本与已验证的后台组件不一致，已停止。");
  }
  const check = Bun.spawnSync([bin, "--version", "--json"], { timeout: 5000, stderr: "ignore" });
  let info;
  try { info = JSON.parse(check.stdout.toString()); } catch {}
  if (check.exitCode !== 0 || info?.product !== "zcode-server" || info.version !== version)
    return failure("incompatible", "请使用与 Skill 匹配的官方 ZCode Server 命令行组件。");
  const server = join(root, "server");
  const lock = join(server, "run", "server.lock");
  if (existsSync(lock) || existsSync(join(server, "current.json")) || existsSync(join(server, "credentials")))
    return failure("host_in_use", "检测到独立 ZCode Server 实例或其他凭据目录。未连接、停止或修改它。");
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "mmr-zcode-")));
  const env = { ...process.env, ZCODE_DATA_BASE_DIR: join(root, ".."), NO_COLOR: "1" };
  for (const key of ["ZCODE_AGENT_SERVER_COMMAND", "ZCODE_AGENT_SERVER_ARGS_JSON",
    "ZCODE_CREDENTIALS_FILE", "ZCODE_BUILTIN_PROVIDER_CONFIG_FILE", "ZCODE_SERVER_ROOT",
    "ZCODE_SERVER_HOST", "ZCODE_SERVER_AUTH_TOKEN", "ZCODE_SERVICE_AUTHORITY_MODE"])
    delete env[key];
  let proc, client, timer;
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
    if (proc?.exitCode === null) proc.kill("SIGTERM");
  };
  const deadline = seconds => {
    clearTimeout(timer);
    timer = setTimeout(stop, seconds * 1000);
  };
  try {
    proc = Bun.spawn([bin, "serve", "--json"], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "ignore" });
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    deadline(30);
    // Keep stdout open for the host's whole lifetime. Closing its pipe early
    // can break graceful shutdown, leaving a dead supervisor's lock behind.
    const reader = proc.stdout.getReader();
    let pending = "", status;
    while (!status) {
      const { done, value } = await reader.read();
      if (done) throw Error("startup");
      pending += Buffer.from(value).toString("utf8");
      if (pending.length > 65536) throw Error("invalid_output");
      const lines = pending.split("\n");
      pending = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("{")) continue;
        const item = JSON.parse(line);
        if (item.state === "ready") status = item;
      }
    }
    reader.releaseLock();
    void proc.stdout.pipeTo(new WritableStream()).catch(() => {});
    if (status.version !== version || status.host !== "127.0.0.1" || status.serviceRegistered !== false ||
        !Number.isInteger(status.port) || status.port < 1 || status.port > 65535 || readJson(lock).pid !== proc.pid)
      throw Error("wrong_host");
    // This short-lived loopback access token belongs to the process we just
    // started. No account tokens pass through the skill.
    const tokenPath = join(server, "run", "ingress-token");
    const attr = lstatSync(tokenPath);
    if (!attr.isFile() || attr.uid !== process.getuid() || (attr.mode & 0o077)) throw Error("unsafe_socket");
    const token = readFileSync(tokenPath, "utf8").trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw Error("bad_session");
    client = await connect(status.port, token, controller.signal);
    return await use(client.call, cwd, () => deadline(timeout));
  } catch {
    if (controller.signal.aborted) return failure("timeout", "ZCode 后台调用超时或中断。");
    return failure("host_unavailable", client ? "ZCode 后台请求失败，请检查团队授权和模型权限。" :
      "ZCode 后台服务未就绪。请检查版本、系统钥匙串授权和本机连接权限。");
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    client?.close();
    if (proc) {
      stop();
      const kill = setTimeout(() => { if (proc.exitCode === null) proc.kill("SIGKILL"); }, 7000);
      await proc.exited;
      clearTimeout(kill);
    }
    rmSync(cwd, { recursive: true, force: true });
  }
}
