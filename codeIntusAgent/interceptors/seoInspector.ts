import { isSensitiveKey, redactUrl, redactStringValue, type TreeViewerBridge } from "../shared";

const metadata = 'title,meta[name],meta[property],meta[charset],link[rel],script[type="application/ld+json" i],base[href]';
const contentNodes = "h1,h2,h3,h4,h5,h6,img,a,main,[role=main],[hidden]";
const sections = ["Page", "Search", "Open Graph", "Twitter Card", "Hreflang", "JSON-LD"] as const;
type Section = typeof sections[number];
type Row = { section: Section; key: string; value: string; issue: string };

// Send counts only. Avoid layout reads, body text, image sources and link destinations.
function pageFacts() {
  const facts = { partial:0, headings:0, h1:0, emptyHeadings:0, jumps:0,
    images:0, missingAlt:0, emptyAlt:0, internal:0, external:0, badLinks:0,
    unnamedLinks:0, main:0, hidden:0, status:0, redirects:-1 };
  const root = document.body;
  if (!root) return {...facts, partial:1};
  const walker = document.createTreeWalker(root,1);
  let level = 0;
  let scanned = 0;
  for (let el = walker.nextNode() as Element | null; el; el = walker.nextNode() as Element | null) {
    if (++scanned > 2000) { facts.partial = 1; break; }
    if (el.hasAttribute("hidden")) facts.hidden++;
    if (el.localName === "main" || el.getAttribute("role") === "main") facts.main++;
    if (/^h[1-6]$/.test(el.localName)) {
      facts.headings++;
      const next = Number(el.localName[1]);
      if (next === 1) facts.h1++;
      if (level && next > level + 1) facts.jumps++;
      level = next;
      if (!el.textContent?.trim() && !el.matches("[aria-label],[aria-labelledby]") && !el.querySelector("img[alt]")) facts.emptyHeadings++;
    }
    if (el.localName === "img") {
      facts.images++;
      if (!el.hasAttribute("alt")) facts.missingAlt++;
      else if (!el.getAttribute("alt")?.trim()) facts.emptyAlt++;
    }
    if (el.localName === "a" && el.hasAttribute("href")) {
      const href = el.getAttribute("href")!.trim();
      try {
        const target = new URL(href,document.baseURI);
        if (!href || target.protocol === "javascript:") facts.badLinks++;
        else if (/^https?:$/.test(target.protocol)) {
          if (target.origin === window.location.origin) facts.internal++; else facts.external++;
          if (!el.textContent?.trim() && !el.matches("[aria-label],[aria-labelledby],[title]") && !el.querySelector("img[alt],svg title")) facts.unnamedLinks++;
        }
      } catch { facts.badLinks++; }
    }
  }
  const nav = window.performance?.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (nav && nav.name.split("#")[0] === window.location.href.split("#")[0]) {
    facts.status = nav.responseStatus || 0;
    facts.redirects = nav.redirectCount;
  }
  return facts;
}

function snapshot(bridge: TreeViewerBridge) {
  const rows: Row[] = [];
  const first = new Map<string, Row>();
  const structuredBlocks = new Map<string, Row>();
  const redaction = bridge.config.redaction;
  let remaining = 12000;
  let limited = false;
  function add(section: Section, key: string, raw: string | null, issue = "", unique = true) {
    const id = section + "/" + key;
    const prior = first.get(id);
    if (unique && prior && !prior.issue.includes("Duplicate")) prior.issue = [prior.issue,"Duplicate"].filter(Boolean).join(", ");
    if (rows.length >= 100 || remaining <= 0) { limited = true; return; }
    const clean = redactStringValue((raw ?? "").slice(0, 8000), redaction);
    const value = clean.slice(0, remaining);
    if (value.length < clean.length || (raw?.length ?? 0) > 8000) limited = true;
    remaining -= value.length;
    const row = {section, key, value, issue: [issue || (raw === null ? "Missing" : !raw.trim() ? "Empty" : ""), unique && prior ? "Duplicate" : ""].filter(Boolean).join(", ")};
    rows.push(row);
    first.set(id,row);
    return row;
  }
  function url(section: Section, key: string, raw: string | null, issue = "", unique = true) {
    if (!raw?.trim()) return add(section,key,raw,issue,unique);
    try {
      const resolved = new URL(raw,document.baseURI);
      if (!["http:","https:"].includes(resolved.protocol)) throw new Error();
      resolved.username = resolved.password = "";
      // Keep temporary Google Cloud credentials out of the SEO event entirely.
      if (/^(og:image(:(secure_url|url))?|twitter:image(:src)?)$/.test(key) &&
          resolved.origin === "https://storage.googleapis.com" &&
          resolved.searchParams.has("X-Goog-Signature") && resolved.searchParams.has("X-Goog-Credential")) {
        for (const field of ["Algorithm","Credential","Date","Expires","SignedHeaders","Signature"])
          resolved.searchParams.delete("X-Goog-" + field);
      }
      add(section,key,redactUrl(resolved.href,redaction),issue,unique);
    } catch { add(section,key,"","Invalid URL",unique); }
  }
  function language(value: string) {
    try { return Intl.getCanonicalLocales(value).length === 1; } catch { return false; }
  }
  url("Page","URL",window.location.href);
  const lang = document.documentElement?.getAttribute("lang") ?? null;
  add("Page","Language",lang,lang && !language(lang) ? "Invalid language tag" : "");
  for (const el of Array.from(document.querySelectorAll(metadata))) {
    if (rows.length >= 100 || remaining <= 0) { limited = true; break; }
    const name = (el.getAttribute("property") || el.getAttribute("name") || "").trim().toLowerCase().slice(0,128);
    const content = isSensitiveKey(name.split(":").pop() ?? "",redaction)
      ? redaction.replacement : el.getAttribute("content");
    if (el.localName === "title" && el.namespaceURI === "http://www.w3.org/1999/xhtml") add("Search","Title",el.textContent);
    if (el.localName === "meta") {
      if (el.hasAttribute("charset")) add("Page","Declared charset",el.getAttribute("charset"));
      if (name === "viewport") add("Page","Viewport",content);
      if (name === "description") add("Search","Description",content);
      if (/^(robots|googlebot|bingbot|yandex)$/.test(name)) {
        const tokens = (content ?? "").toLowerCase().split(/[,\s]+/);
        const conflict = [["index","noindex"],["follow","nofollow"]].some(([a,b]) => tokens.includes(a) && tokens.includes(b));
        add("Search",name,content,conflict ? "Conflicting directives" : "",false);
      }
      if (name.startsWith("og:") || name.startsWith("twitter:")) {
        const section = name.startsWith("og:") ? "Open Graph" : "Twitter Card";
        const repeatable = name === "og:locale:alternate" || /^og:(image|video|audio)(:|$)/.test(name);
        if (/^(og:(url|image|video|audio)(:(secure_)?url)?|twitter:(image(:src)?|player))$/.test(name))
          url(section,name,content,content && !/^https?:\/\//i.test(content.trim()) ? "Expected absolute URL" : "",!repeatable);
        else add(section,name,content,name === "twitter:card" && content && !["summary","summary_large_image","app","player"].includes(content) ? "Unverified card type" : "",!repeatable);
      }
    }
    if (el.localName === "link") {
      const rel = (el.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
      if (rel.includes("canonical")) url("Search","Canonical",el.getAttribute("href"),el.hasAttribute("href")?"":"Missing href");
      if (rel.includes("alternate") && el.hasAttribute("hreflang")) {
        const code = (el.getAttribute("hreflang") ?? "").trim().toLowerCase();
        const href = el.getAttribute("href");
        url("Hreflang",code.slice(0,128) || "Language",href,!code ? "Empty language" : code !== "x-default" && !language(code) ? "Invalid language tag" :
          href && !/^https?:\/\//i.test(href) ? "Expected absolute URL" : "");
      }
    }
    if (el.localName === "script") {
      const raw = el.textContent ?? "";
      if (raw.length > 32768) add("JSON-LD","Structured data","","Block exceeds capture limit",false);
      else if (!raw.trim()) add("JSON-LD","Structured data","","Empty",false);
      else {
        try {
          const parsed = JSON.parse(raw);
          const preview = JSON.stringify(bridge.safeSerialize(parsed,{...bridge.config.profiles.networkResponse,maxDepth:10}),null,2);
          const previous = structuredBlocks.get(raw.trim());
          const row = add("JSON-LD","Structured data",preview,previous ? "Duplicate" :
            parsed && typeof parsed === "object" ? "" : "Expected object or array",false);
          if (previous) previous.issue = "Duplicate";
          if (row) structuredBlocks.set(raw.trim(),row);
        } catch { add("JSON-LD","Structured data","","Invalid JSON",false); }
      }
    }
  }
  if (!limited) {
    for (const [section,key] of [["Search","Title"],["Search","Description"],["Search","Canonical"]] as const)
      if (!first.has(section + "/" + key)) add(section,key,null);
    if (rows.some(row => row.section === "Open Graph")) for (const key of ["og:title","og:type","og:image","og:url"]) {
      if (!first.has("Open Graph/" + key)) add("Open Graph",key,null);
    }
  }
  add("Page","Document encoding",document.characterSet);
  return { rows, limited, facts:pageFacts() };
}

export function setupSeoInspector(bridge: TreeViewerBridge) {
  if (typeof window === "undefined" || typeof document === "undefined" || typeof MutationObserver === "undefined" ||
      window.navigator?.product === "ReactNative") return;
  const globals = window as Window & { __ctSeoInstalled?: boolean };
  if (globals.__ctSeoInstalled) return;
  globals.__ctSeoInstalled = true;
  // Capture before the network interceptor is installed. Only the inspected
  // document can read its own loopback assets without dashboard CORS access.
  const localFetch = window.fetch?.bind(window);
  let pendingImage: AbortController | undefined;
  bridge.onSeoImage?.(async raw => {
    if (!localFetch || !["localhost","127.0.0.1","[::1]"].includes(window.location.hostname))
      return {error:"origin"};
    const url = new URL(raw);
    const declared = snapshot(bridge).rows.some(row =>
      /^(og:image(:(secure_url|url))?|twitter:image(:src)?)$/.test(row.key) && row.value === raw);
    if (!declared || url.origin !== window.location.origin || url.username || url.password ||
        !/^https?:$/.test(url.protocol) || /REDACTED/i.test(raw)) return {error:"origin"};
    pendingImage?.abort();
    const controller = pendingImage = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await localFetch(url.href, {
        mode:"same-origin", credentials:"omit", referrerPolicy:"no-referrer", signal:controller.signal
      });
      if (!response.ok || !response.body) return {error:"http",status:response.status};
      const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (!type || !/^image\/(png|jpeg|webp|gif|avif)$/.test(type)) return {error:"mime"};
      const reader = response.body.getReader();
      const chunks:BlobPart[] = [];
      let bytes = 0;
      for (;;) {
        const {value,done} = await reader.read();
        if (done) break;
        bytes += value.length;
        if (bytes > 4194304) {controller.abort();return {error:"size"};}
        chunks.push(new Uint8Array(value));
      }
      const bitmap = await createImageBitmap(new Blob(chunks,{type}));
      try {
        const {width,height} = bitmap;
        if (width*height > 16000000) return {error:"dimensions"};
        const canvas = document.createElement("canvas");
        const scale = Math.min(1,640/Math.max(width,height));
        canvas.width = Math.max(1,Math.round(width*scale));
        canvas.height = Math.max(1,Math.round(height*scale));
        const context = canvas.getContext("2d");
        if (!context) return {error:"decode"};
        context.drawImage(bitmap,0,0,canvas.width,canvas.height);
        const preview = canvas.toDataURL("image/webp",0.82);
        if (preview.length>400000) return {error:"size"};
        return {preview,width,height,bytes};
      } finally {bitmap.close();}
    } catch (error) {
      return {error:controller.signal.aborted?"timeout":error instanceof DOMException?"decode":"network"};
    } finally {clearTimeout(timer);}
  });
  let last = "";
  let route = window.location.href;
  let routeRevision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const id = bridge.uid();
  const schedule = () => {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      try {
        if (route !== window.location.href) {route = window.location.href; routeRevision++;}
        const data = {...snapshot(bridge),routeRevision};
        const signature = JSON.stringify(data);
        if (signature === last) return;
        bridge.send({type:"seo",id,timestamp:Date.now(),...data});
        last = signature;
      } catch { /* inspection must never interrupt rendering */ }
    },80);
  };
  const watched = metadata + "," + contentNodes;
  const relevant = (node: Node) => node instanceof Element && (node.matches(watched) || !!node.querySelector(watched));
  const observer = new MutationObserver(records => {
    if (timer !== undefined) return;
    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      if (record.type === "attributes" ? target?.matches("html,meta,link,script,base," + contentNodes) || record.attributeName === "hidden" || record.attributeName === "role" :
          target?.closest('title,h1,h2,h3,h4,h5,h6,a,script[type="application/ld+json" i]') ||
          Array.from(record.addedNodes).some(relevant) || Array.from(record.removedNodes).some(relevant)) {
        schedule(); break;
      }
    }
  });
  observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true,
    attributeFilter:["lang","name","property","content","rel","href","hreflang","type","charset","alt","role","hidden","aria-label","aria-labelledby","title"]});
  const restores: Array<() => void> = [];
  for (const key of ["pushState","replaceState"] as const) {
    const original = window.history[key];
    const wrapped: typeof original = function (this: History,...args) { const result = original.apply(this,args); schedule(); return result; };
    try {
      window.history[key] = wrapped;
      restores.push(() => { if (window.history[key] === wrapped) window.history[key] = original; });
    } catch { /* Some embedded browsers expose read-only history methods. */ }
  }
  window.addEventListener("popstate",schedule);
  window.addEventListener("hashchange",schedule);
  window.addEventListener("pageshow",schedule);
  bridge.onReconnect?.(() => { last = ""; schedule(); });
  bridge.onDispose?.(() => {
    pendingImage?.abort();
    observer.disconnect();
    clearTimeout(timer);
    window.removeEventListener("popstate",schedule);
    window.removeEventListener("hashchange",schedule);
    window.removeEventListener("pageshow",schedule);
    restores.forEach(restore => restore());
    delete globals.__ctSeoInstalled;
  });
  schedule();
}
