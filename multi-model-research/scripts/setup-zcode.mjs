#!/usr/bin/env bun
// Pin the official Apple Silicon release. The cache is separate from the skill,
// ZCode settings and PATH. Refuse to replace an existing installation.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runtime, version } from "./zcode-host.mjs";

const url = "https://cdn-zcode.z.ai/zcode/electron/releases/" + version + "/zcode-server-darwin-arm64.tar.gz";
// From the release's source-server-release.json. Do not auto-trust a newer binary.
const expected = "d8c10d9d702fe38d9541c3045407eb675040fdf985a89b01f385938dffaaab39";
const sha = data => createHash("sha256").update(data).digest("hex");

async function download() {
  const size = 85305053, step = 1024 * 1024;
  const data = Buffer.alloc(size);
  let offset = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (offset < size) {
      const start = offset, end = Math.min(size, start + step) - 1;
      offset += step;
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await fetch(url, { headers: { Range: "bytes=" + start + "-" + end },
            signal: AbortSignal.timeout(60000), redirect: "error" });
          if (r.status !== 206 || r.headers.get("content-range") !== "bytes " + start + "-" + end + "/" + size)
            throw Error("无法按范围下载官方组件。");
          const bytes = Buffer.from(await r.arrayBuffer());
          if (bytes.length !== end - start + 1) throw Error("下载不完整。");
          bytes.copy(data, start);
          break;
        } catch (error) { if (attempt >= 2) throw error; }
      }
    }
  }));
  return data;
}

async function setup() {
  if (process.platform !== "darwin" || process.arch !== "arm64" || Bun.argv.length > 3)
    throw Error("仅支持 Apple Silicon 版 macOS。可选参数为已下载的官方 tar.gz 文件。");
  if (existsSync(runtime)) throw Error("缓存路径已存在，未覆盖。");
  const archive = Bun.argv[2] ? readFileSync(Bun.argv[2]) : await download();
  if (sha(archive) !== expected) throw Error("ZCode 官方包的 SHA-256 不匹配，未解压。");
  const base = dirname(runtime);
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(join(base, ".setup-"));
  try {
    const file = join(temp, "download.tgz");
    writeFileSync(file, archive, { mode: 0o600 });
    if (Bun.spawnSync(["/usr/bin/tar", "-xzf", file, "-C", temp]).exitCode !== 0)
      throw Error("无法解压 ZCode。");
    const folder = join(temp, "zcode-server-darwin-arm64");
    const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
    if (manifest.appVersion !== version || manifest.target !== "darwin-arm64" || !existsSync(join(folder, "bin/zcode")))
      throw Error("组件不兼容。");
    renameSync(folder, runtime);
    console.log("已校验并缓存 ZCode Server " + version + "，未更改 PATH 和登录设置。");
  } finally { rmSync(temp, { recursive: true, force: true }); }
}
setup().catch(e => { console.error(e.message); process.exitCode = 1; });
