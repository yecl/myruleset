const ARGS = Object.fromEntries(
  (typeof $argument === "string" ? $argument : "")
    .split("&")
    .filter((kv) => kv.includes("="))
    .map((kv) => [kv.slice(0, kv.indexOf("=")), decodeURIComponent(kv.slice(kv.indexOf("=") + 1))])
);
const AUTO = !ARGS.host || ARGS.host === "auto";
const FALLBACK = "upos-sz-mirrorcos.bilivideo.com";
const CANDIDATES = ["cos", "coso1", "cosb", "hw", "hwo1", "08c", "08h", "ali", "alib", "alio1"].map((s) => `upos-sz-mirror${s}.bilivideo.com`);
const KEY_RANK = "bili-pcdn.rank";
const KEY_LOCK = "bili-pcdn.lock";
const STALE_MS = 6 * 3600 * 1000;
const BUSY = "测速进行中，请稍后再点刷新";
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Referer: "https://www.bilibili.com/",
};

const SEP = "(?:[?&]|\\\\u0026)";
const MEDIA = /https?:\/\/[^\/"'\s\\]+\/(?:v1\/resource\/)?upgcxcode\/(?:[^"'\s\\]|\\u0026)*/g;
const TRID = new RegExp(SEP + "trid=([0-9a-z]+)");
const OS_MCDN = new RegExp(SEP + "os=mcdn(?:&|\\\\u0026|$)");
const PCDN_HOST = /\.(mcdn\.bilivideo\.(cn|com|net)|mountaintoys\.cn)$/;

function rewrite(body, host) {
  const trid = (body.match(TRID) || [])[1];
  let count = 0;
  const out = body.replace(MEDIA, (url) => {
    const m = url.match(/^https?:\/\/([^\/:]+)(?::\d+)?\/(?:v1\/resource\/)?(upgcxcode\/.*)$/);
    if (!m || !(PCDN_HOST.test(m[1]) || OS_MCDN.test(url))) return url;
    let rest = m[2];
    if (!TRID.test(rest)) {
      if (!trid) return url;
      rest += (!rest.includes("?") ? "?" : rest.includes("\\u0026") ? "\\u0026" : "&") + "trid=" + trid;
    }
    count++;
    return "https://" + host + "/" + rest;
  });
  return { out, count };
}

function networkKey() {
  const n = typeof $network === "object" && $network ? $network : {};
  if (n.wifi && n.wifi.ssid) return "Wi-Fi " + n.wifi.ssid;
  const v4 = n.v4 || {};
  return [v4.primaryInterface, v4.primaryRouter].filter(Boolean).join(" ") || "未知网络";
}

function loadRanks() {
  try {
    return JSON.parse($persistentStore.read(KEY_RANK) || "{}");
  } catch (e) {
    return {};
  }
}

function currentHost() {
  if (!AUTO) return ARGS.host;
  const r = loadRanks()[networkKey()];
  return (r && r.best) || FALLBACK;
}

function get(opts) {
  return new Promise((resolve) => {
    const started = Date.now();
    $httpClient.get(opts, (err, resp, data) => resolve({ err, status: resp ? resp.status : 0, data, ms: Date.now() - started }));
  });
}

async function sampleUrl() {
  const pop = await get({ url: "https://api.bilibili.com/x/web-interface/popular?ps=1", headers: HEADERS, timeout: 8 });
  let video;
  try {
    video = JSON.parse(pop.data).data.list[0];
  } catch (e) {
    throw new Error("无法获取 B站测试视频");
  }
  const play = await get({
    url: `https://api.bilibili.com/x/player/playurl?bvid=${video.bvid}&cid=${video.cid}&qn=64&fnval=16`,
    headers: HEADERS,
    timeout: 8,
  });
  const url = (rewrite(play.data || "", FALLBACK).out.match(MEDIA) || [])
    .map((u) => u.replace(/\\u0026/g, "&"))
    .find((u) => /^https:\/\/upos-[^\/]+\.bilivideo\.com\//.test(u) && /[?&]trid=/.test(u));
  if (!url) throw new Error("无法获取视频流地址");
  return url;
}

async function probe(host, url) {
  const r = await get({
    url: url.replace(/^https:\/\/[^\/]+/, "https://" + host),
    headers: { ...HEADERS, Range: "bytes=0-1048575" },
    timeout: 6,
    "binary-mode": true,
  });
  const bytes = r.data ? r.data.byteLength ?? r.data.length : 0;
  const ok = !r.err && (r.status === 206 || r.status === 200) && bytes > 65536;
  return { host, mbps: ok ? Math.round((bytes * 8) / r.ms / 100) / 10 : 0 };
}

async function speedTest(force) {
  const key = networkKey();
  const ranks = loadRanks();
  const old = ranks[key];
  if (!force && old && Date.now() - old.at < STALE_MS) return;
  if (Date.now() - Number($persistentStore.read(KEY_LOCK) || 0) < 180 * 1000) throw new Error(BUSY);
  $persistentStore.write(String(Date.now()), KEY_LOCK);
  try {
    const url = await sampleUrl();
    const results = CANDIDATES.map((host) => ({ host, mbps: 0 }));
    for (let i = 0; i < 2; i++) for (const r of results) r.mbps += (await probe(r.host, url)).mbps / 2;
    results.forEach((r) => (r.mbps = Math.round(r.mbps * 10) / 10));
    results.sort((a, b) => b.mbps - a.mbps);
    if (!results[0].mbps) throw new Error("全部镜像都不可用");
    ranks[key] = { at: Date.now(), best: results[0].host, results };
    const recent = Object.entries(ranks).sort((a, b) => b[1].at - a[1].at).slice(0, 10);
    $persistentStore.write(JSON.stringify(Object.fromEntries(recent)), KEY_RANK);
    console.log(`bili-pcdn: ${key} 测速完成，选用 ${results[0].host}（${results[0].mbps} Mbps）`);
  } finally {
    $persistentStore.write("0", KEY_LOCK);
  }
}

function shortName(host) {
  return host.replace(/^upos-sz-mirror/, "").replace(/\.bilivideo\.com$/, "");
}

function ago(ms) {
  const m = Math.round(ms / 60000);
  return m < 1 ? "刚刚" : m < 60 ? `${m} 分钟前` : `${Math.round(m / 60)} 小时前`;
}

function networkName(key) {
  if (/^pdp_ip/.test(key)) return "蜂窝网络";
  const m = key.match(/^\S+ (\d+\.\d+\.\d+\.\d+)$/);
  return m ? "局域网 " + m[1] : key;
}

function panel(error) {
  const key = networkKey();
  const r = loadRanks()[key];
  let lines;
  let icon = "speedometer";
  let color = "#34C759";
  if (!AUTO) {
    lines = [`固定：${ARGS.host}`, "已关闭自动测速，host 填 auto 可恢复"];
    [icon, color] = ["pin.fill", "#007AFF"];
  } else if (r) {
    const others = r.results.slice(1).filter((x) => x.mbps).slice(0, 3);
    lines = [`当前：${shortName(r.best)} · ${r.results[0].mbps.toFixed(1)} Mbps（${ago(Date.now() - r.at)}）`];
    if (others.length) lines.push("其他：" + others.map((x) => `${shortName(x.host)} ${x.mbps.toFixed(1)}`).join(" · "));
    lines.push(`网络：${networkName(key)}`);
  } else {
    lines = [`当前：${shortName(FALLBACK)}（暂用，未测速）`, `网络：${networkName(key)}`];
    if (!error) lines.push("点刷新立即测速");
    color = "#8E8E93";
  }
  if (error === BUSY) {
    lines.push(BUSY);
    [icon, color] = ["arrow.triangle.2.circlepath", "#007AFF"];
  } else if (error) {
    lines.push(`测速失败：${error}`);
    [icon, color] = ["exclamationmark.triangle.fill", r ? "#FF9500" : "#FF3B30"];
  }
  $done({ title: "B站PCDN重定向", content: lines.join("\n"), icon, "icon-color": color });
}

async function main() {
  const mode = ARGS.mode;
  let error = null;
  try {
    if (mode === "network") await new Promise((r) => setTimeout(r, 3000));
    if (AUTO && mode !== "panel") await speedTest(false);
    if (AUTO && mode === "panel" && typeof $trigger !== "undefined" && $trigger === "button") await speedTest(true);
  } catch (e) {
    error = e.message || String(e);
    console.log("bili-pcdn: " + error);
  }
  mode === "panel" ? panel(error) : $done();
}

if (typeof $response !== "undefined") {
  const host = currentHost();
  const { out, count } = rewrite($response.body || "", host);
  if (count) console.log(`bili-pcdn: ${count} 条 → ${host}  ${$request.url.split("?")[0]}`);
  $done(count ? { body: out } : {});
} else if (typeof $done === "function") {
  main();
} else if (typeof module !== "undefined") {
  module.exports = { rewrite };
}
