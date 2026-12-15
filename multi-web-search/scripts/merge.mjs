import { readFileSync } from "node:fs";

// Compare conservatively. Keep the original URLs, including anchors, for citation.
function urlKey(raw) {
  if (typeof raw !== "string" || !/^https?:\/\//i.test(raw)) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const params = url.search.slice(1).split("&");
  url.search = params.filter(p => !/^(utm_[^=]+|gclid|fbclid|msclkid)=/i.test(p)).join("&");
  if (url.hash.startsWith("#:~:text=")) url.hash = "";
  return url.href;
}

function merge(channels) {
  if (!channels || typeof channels !== "object" || Array.isArray(channels)) {
    throw new Error("Expected a JSON object mapping channels to result arrays");
  }
  const groups = new Map();
  const skipped = [];
  for (const [channel, hits] of Object.entries(channels)) {
    if (!Array.isArray(hits)) throw new Error(`Expected an array for ${channel}`);
    for (const [index, hit] of hits.entries()) {
      const url = typeof hit === "string" ? hit : hit?.url;
      const key = urlKey(url);
      if (!key) {
        skipped.push({ channel, index });
        continue;
      }
      if (!groups.has(key)) groups.set(key, { urls: new Set(), channels: new Set() });
      const group = groups.get(key);
      group.urls.add(url);
      group.channels.add(channel);
    }
  }
  const pages = [];
  const similar = new Map();
  for (const [key, group] of groups) {
    const urls = [...group.urls];
    pages.push({ urls, channels: [...group.channels] });
    // Scheme, www and trailing slash variants may resolve to different resources.
    const u = new URL(key);
    const hint = u.host.replace(/^www\./, "") + u.pathname.replace(/\/$/, "") + u.search + u.hash;
    if (!similar.has(hint)) similar.set(hint, []);
    similar.get(hint).push(urls[0]);
  }
  const possibleDuplicates = [...similar.values()].filter(urls => urls.length > 1);
  return { pages, possibleDuplicates, skipped };
}

try {
  const input = readFileSync(0, "utf8");
  console.log(JSON.stringify(merge(JSON.parse(input))));
} catch (error) {
  console.error(error instanceof SyntaxError ? "Invalid JSON" : error.message);
  process.exitCode = 1;
}
