"use strict";
const { parse } = require("parse5"), { isIP } = require("node:net"), { fail } = require("../credit-api-keys");
const MAX_BYTES = 2 * 1024 * 1024;
const DDG_HOSTS = new Set(["duckduckgo.com", "html.duckduckgo.com", "lite.duckduckgo.com"]);
const unavailable = () => fail("Web search is temporarily unavailable", 503);
const attr = (node, name) => node?.attrs?.find(a => a.name === name)?.value || "";
const hasClass = (node, name) => attr(node, "class").split(/\s+/).includes(name);
const ignored = new Set(["script", "style", "template", "noscript", "form", "nav"]);
function nodes(root) {
  const result = [], stack = [root];
  while (stack.length) {
    const node = stack.pop(); result.push(node);
    if (result.length > 50000) throw unavailable();
    if (!ignored.has(node.tagName)) for (let i = (node.childNodes?.length || 0) - 1; i >= 0; i--) stack.push(node.childNodes[i]);
  }
  return result;
}
function text(node, limit) {
  return nodes(node || {}).filter(n => n.nodeName === "#text").map(n => n.value).join(" ").replace(/\s+/g, " ").trim().slice(0, limit);
}
// Results are citations, never fetch targets. Only the fixed provider URLs below
// are requested; no page reads, redirects, cookies, scripts or client credentials.
function resultUrl(value) {
  try {
    if (typeof value !== "string" || value.length > 8192) return null;
    let url = new URL(value, "https://duckduckgo.com");
    if (DDG_HOSTS.has(url.hostname) && url.pathname === "/l/") url = new URL(url.searchParams.get("uddg"));
    const host = url.hostname.replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || url.port || DDG_HOSTS.has(host) || !host.includes(".") ||
        isIP(host.replace(/^\[|\]$/g, "")) || /(?:^|\.)(?:localhost|local|internal|home|onion)$/.test(host) || url.href.length > 2048) return null;
    return url.href;
  } catch { return null; }
}
function normalize(results) {
  const out = [], seen = new Set();
  for (const item of results) {
    const url = resultUrl(item?.url);
    if (!url || seen.has(url) || typeof item.title !== "string" || !item.title.trim()) continue;
    seen.add(url); out.push({title:item.title.trim().slice(0,200),url,description:typeof item.description === "string" ? item.description.slice(0,2000) : ""});
    if (out.length === 5) break;
  }
  return out;
}
function parseDuckDuckGo(html) {
  if (Buffer.byteLength(html) > MAX_BYTES) throw unavailable();
  const all = nodes(parse(html));
  if (all.some(n => /^(?:challenge-form|img-form)$/.test(attr(n,"id")) || hasClass(n,"anomaly-modal") || /\/anomaly\.js(?:\?|$)/.test(attr(n,"src")))) {
    throw Object.assign(unavailable(), { blocked:true });
  }
  const found = [];
  for (const box of all.filter(n => hasClass(n,"result") && !hasClass(n,"result--ad"))) {
    const inside = nodes(box), link = inside.find(n => n.tagName === "a" && hasClass(n,"result__a"));
    if (link) found.push({title:text(link,200),url:attr(link,"href"),description:text(inside.find(n => hasClass(n,"result__snippet")),2000)});
  }
  // Lite snippets occupy a separate table row after each result link.
  const rows = all.filter(n => n.tagName === "tr");
  for (let i = 0; i < rows.length; i++) {
    const link = nodes(rows[i]).find(n => n.tagName === "a" && hasClass(n,"result-link"));
    if (!link) continue;
    let description = "";
    for (let j = i + 1; j < Math.min(rows.length,i + 4); j++) {
      const next = nodes(rows[j]);
      if (next.some(n => hasClass(n,"result-link"))) break;
      const snippet = next.find(n => hasClass(n,"result-snippet"));
      if (snippet) { description = text(snippet,2000); break; }
    }
    found.push({title:text(link,200),url:attr(link,"href"),description});
  }
  return {results:normalize(found),empty:all.some(n => hasClass(n,"no-results") || hasClass(n,"no-results__message"))};
}
async function boundedText(response) {
  if (Number(response.headers.get("content-length")) > MAX_BYTES) { await response.body?.cancel(); throw unavailable(); }
  if (!response.body) throw unavailable();
  const reader = response.body.getReader(), chunks = []; let size = 0, complete = false;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) { complete = true; break; }
      size += part.value.byteLength; if (size > MAX_BYTES) throw unavailable();
      chunks.push(Buffer.from(part.value));
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally { if (!complete) await reader.cancel().catch(()=>{}); reader.releaseLock(); }
}
class SearchProviders {
  constructor({key,fetchImpl=fetch,clock=Date.now,timeoutMs=12000,requestTimeoutMs=5000}={}) {
    Object.assign(this,{key,fetchImpl,clock,timeoutMs,requestTimeoutMs}); this.blockedUntil = 0;
  }
  async request(url, headers, overall) {
    const response = await this.fetchImpl(url,{headers,redirect:"error",credentials:"omit",signal:AbortSignal.any([overall,AbortSignal.timeout(this.requestTimeoutMs)])});
    if (!response.ok || response.status === 202 || response.redirected) {
      await response.body?.cancel(); throw Object.assign(unavailable(),{blocked:[202,403,429].includes(response.status)});
    }
    return boundedText(response);
  }
  async search(query) {
    const overall = AbortSignal.timeout(this.timeoutMs);
    if (this.key) {
      try {
        const url = new URL("https://api.search.brave.com/res/v1/web/search"); url.searchParams.set("q",query); url.searchParams.set("count","5");
        const data = JSON.parse(await this.request(url,{"X-Subscription-Token":this.key,Accept:"application/json"},overall));
        const results = normalize(Array.isArray(data.web?.results) ? data.web.results.slice(0,20) : []);
        if (results.length) return results;
      } catch { /* Optional Brave can fail without disabling keyless search. */ }
    }
    if (this.clock() < this.blockedUntil) throw unavailable();
    for (const endpoint of ["https://html.duckduckgo.com/html/","https://lite.duckduckgo.com/lite/"]) {
      if (overall.aborted) break;
      try {
        const url = new URL(endpoint); url.searchParams.set("q",query);
        const html = await this.request(url,{Accept:"text/html","User-Agent":"KAI-OpenSocial/1.0 (+https://opensocial.online)"},overall);
        const parsed = parseDuckDuckGo(html);
        if (parsed.results.length || parsed.empty) return parsed.results;
      } catch (error) {
        // Respect explicit throttles/challenges. Do not solve them, rotate IPs,
        // or try another endpoint to circumvent them; pause for a minute.
        if (error.blocked) { this.blockedUntil = this.clock() + 60000; throw unavailable(); }
      }
    }
    throw unavailable();
  }
}
module.exports = {SearchProviders,parseDuckDuckGo,resultUrl,MAX_BYTES};
