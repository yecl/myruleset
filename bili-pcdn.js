const HOST = (typeof $argument === "string" && ($argument.match(/(?:^|&)host=([^&]+)/) || [])[1]) || "upos-sz-mirrorcos.bilivideo.com";
const SEP = "(?:[?&]|\\\\u0026)";
const MEDIA = /https?:\/\/[^\/"'\s\\]+\/(?:v1\/resource\/)?upgcxcode\/(?:[^"'\s\\]|\\u0026)*/g;
const TRID = new RegExp(SEP + "trid=([0-9a-z]+)");
const OS_MCDN = new RegExp(SEP + "os=mcdn(?:&|\\\\u0026|$)");
const PCDN_HOST = /\.(mcdn\.bilivideo\.(cn|com|net)|mountaintoys\.cn)$/;

function rewrite(body) {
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
    return "https://" + HOST + "/" + rest;
  });
  return { out, count };
}

if (typeof $response !== "undefined") {
  const { out, count } = rewrite($response.body || "");
  if (count) console.log(`bili-pcdn: ${count} 条 → ${HOST}  ${$request.url.split("?")[0]}`);
  $done(count ? { body: out } : {});
} else if (typeof module !== "undefined") {
  module.exports = { rewrite };
}
