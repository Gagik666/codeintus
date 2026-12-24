import type { SeoSnapshot } from "../../../../redux/debugSlice/types";
import { finding, sources as s, statuses, type Finding, type Requirement, type Status } from "./rules";
import { structuredAudit } from "./structured";
import { robotsAccess, type Evidence } from "./verification";

export function audit(snapshot:SeoSnapshot, evidence:Evidence={}) {
  const results:Finding[] = [];
  const rows = snapshot.rows;
  const add = (...args:Parameters<typeof finding>) => results.push(finding(...args));
  const value = (key:string) => rows.find(r=>r.key===key)?.value ?? "";
  const url = value("URL");
  let host="";
  try { host = new URL(url).hostname.toLowerCase(); } catch { /* older snapshot */ }
  const local = host==="localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|\[f[cd]|\[fe[89ab])/.test(host) || host.endsWith(".localhost") || host.endsWith(".local");
  const f = snapshot.facts;
  const checklist = (id:string,key:string,requirement:Requirement,source:string,why:string,fix:string) => {
    const matches = rows.filter(r=>r.key===key);
    const issue = matches.map(r=>r.issue).filter(Boolean).join(", ");
    const present = matches.some(r=>r.value.trim());
    const status:Status = snapshot.limited && !present ? "Not Verified" : !present && requirement==="Optional" && (!issue || issue==="Missing") ? "Not Applicable" :
      !present || issue ? (/invalid|conflict/i.test(issue)?"Error":requirement==="Required"?"Error":"Recommendation"):"Passed";
    add(id,"Metadata",status,requirement,key+" · "+(issue || (present?"present":"absent")),why,fix,source);
  };
  checklist("page.title","Title","Recommended",s.title,"Title text helps search engines choose a descriptive title link.","Write one distinctive page title. In Next.js App Router use metadata.title or generateMetadata.");
  checklist("page.description","Description","Recommended",s.description,"A description can supply a snippet; snippet selection depends on the query.","Summarize this page accurately. In Next.js set metadata.description. Character counts are informational.");
  checklist("page.lang","Language","Recommended",s.lang,"A declared language helps assistive technology pronounce text.","Set the document’s primary language on the root html element.");
  checklist("page.canonical","Canonical","Optional",s.canonical,"A canonical link communicates a preferred version among duplicates.","Use a consistent absolute preferred URL when consolidating duplicates. Next.js supports alternates.canonical.");
  if (value("Canonical") && value("Canonical")!==url) add("canonical.target","Indexability","Recommendation","Optional","Canonical differs from the displayed URL",
    "A different canonical may intentionally consolidate equivalent content.","Check that the destination is the intended equivalent page.",s.canonical);
  checklist("page.viewport","Viewport","Recommended",s.viewport,"Viewport settings affect layout on mobile screens.","Use a responsive viewport and allow user zoom.");
  if (/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(?:[,.\s]|$)/i.test(value("Viewport")))
    add("mobile.zoom","On-page","Warning","Recommended","Viewport may restrict zoom","Users may need magnification.","Remove restrictions and test pinch zoom.",s.viewport);
  checklist("page.charset","Declared charset","Optional",s.html,"A response header can also declare encoding.","Check the HTTP Content-Type or declare UTF-8 early in the document.");
  if (value("Declared charset") && value("Declared charset").trim().toLowerCase()!=="utf-8")
    add("encoding.declaration","Metadata","Warning","Recommended","Non-UTF-8 charset declaration","HTML encoding declarations should identify UTF-8.","Align the response encoding, bytes and meta declaration before changing the label.",s.html);
  if (value("Document encoding")) add("encoding.effective","Metadata",/^utf-8$/i.test(value("Document encoding"))?"Passed":"Recommendation","Recommended",
    "Browser encoding · "+value("Document encoding"),"Encoding differences can corrupt visible content.","Use consistent UTF-8 bytes, response headers and declarations.",s.html);
  for (const section of ["Open Graph","Twitter Card","Hreflang"]) {
    const entries = rows.filter(r=>r.section===section);
    const source = section==="Open Graph"?s.og:section==="Twitter Card"?s.x:s.alternate;
    const why = section==="Hreflang"?"Alternates identify equivalent localized pages.": "Social metadata controls link previews.";
    const fix = section==="Open Graph"?"Supply the four basic properties when publishing a graph object; repeated media values are allowed.":
      section==="Twitter Card"?"Check the intended card preview manually. The historical X reference currently redirects.":
      "Use valid language tags and absolute equivalent URLs. Verify reciprocal and self links across the localized set.";
    const active = entries.some(r=>r.issue!=="Missing");
    if (active && section==="Open Graph" && !snapshot.limited) for (const key of ["og:title","og:type","og:image","og:url"]) {
      if (!entries.some(r=>r.key===key)) entries.push({section,key,value:"",issue:"Missing"});
    }
    if (!active || !entries.some(r=>r.issue)) add("feature."+section,section,!active?snapshot.limited?"Not Verified":"Not Applicable":section==="Twitter Card"?"Not Verified":"Passed",
      "Optional",active?section+" declarations present":section+" not declared",why,fix,source);
    if (active) for (const row of entries.filter(r=>r.issue))
      add("field."+section+"."+row.key,section,section==="Twitter Card"?"Not Verified":"Error",
        section==="Open Graph" && ["og:url","og:type","og:title","og:image"].includes(row.key)?"Required":"Recommended",row.key+" · "+row.issue,why,fix,source);
    if (active && section==="Hreflang") add("alternate.reciprocal",section,"Not Verified","Recommended","Return links on alternate pages",
      "One document cannot establish reciprocal links across a language set.",fix,source);
    if (active && section==="Hreflang" && url && !snapshot.limited && !entries.some(r=>r.value.split("#")[0]===url.split("#")[0]))
      add("alternate.self",section,"Recommendation","Recommended","No alternate matches the displayed URL","Each localized set should include the page itself. Query parameters can make URL comparison inconclusive.",fix,source);
  }
  const robots = rows.filter(r=>["robots","googlebot","bingbot","yandex"].includes(r.key) && r.value);
  const scoped = robots.some(r=>r.key!=="robots") || /^(?:googlebot|bingbot|yandex):/im.test(evidence.header??"");
  for (const bot of scoped?["googlebot","bingbot","yandex"]:["robots"]) {
    const tokens = new Set(robots.filter(r=>r.key==="robots" || r.key===bot).flatMap(r=>r.value.toLowerCase().split(/[,\s]+/)));
    if (evidence.header) for (const line of evidence.header.split("\n")) {
      const scoped=line.trim().toLowerCase().match(/^(googlebot|bingbot|yandex):\s*(.*)$/);
      if (scoped && scoped[1]!==bot) continue;
      if (!scoped && /^\w+:/.test(line)) continue;
      for (const token of (scoped?.[2]??line).toLowerCase().split(/[,\s]+/)) tokens.add(token);
    }
    if (tokens.has("none")) { tokens.add("noindex"); tokens.add("nofollow"); }
    if (tokens.has("all")) { tokens.add("index"); tokens.add("follow"); }
    const conflict = (tokens.has("noindex") && tokens.has("index")) || (tokens.has("nofollow") && tokens.has("follow"));
    add("robots."+bot,"Indexability",conflict?"Warning":tokens.has("noindex")?"Warning":snapshot.limited?"Not Verified":"Passed","Optional",
      (bot==="robots"?"General robots":bot)+" · "+(conflict?"conflicting directives":tokens.has("noindex")?"noindex directive present":"no noindex observed in available signals"),
      "Crawler-specific and general directives can combine. Headers and crawl access also affect interpretation.",
      "Review restrictions against publishing intent, keeping intentional exclusions on private pages.",bot==="yandex"?s.yandex:bot==="bingbot"? "https://www.bing.com/webmasters/help/which-robots-metatags-does-bing-support-5198d240":s.robots);
  }
  const unknown = (id:string,title:string,why:string,fix:string,source:string) => add(id,"Indexability","Not Verified","Unverified",title,why,fix,source);
  if (local) add("environment.local","Indexability","Not Applicable","Optional","Local or private development host","Production crawler access cannot be inferred from this environment.","Repeat the audit on the intended public deployment.",s.crawl);
  const status = f?.status;
  add("http.status","Indexability",!status?"Not Verified":status>=400?"Critical":status>=200 && status<300?"Passed":"Warning","Unverified",
    status?"Document HTTP "+status:"Document HTTP status unavailable","Navigation timing reports the browser response status when available.","Inspect the document request on the deployed URL.","https://developers.google.com/search/docs/crawling-indexing/http-network-errors");
  unknown("http.redirects",f && f.redirects>=0?"Navigation reports "+f.redirects+" visible redirects":"Redirect count unavailable","Browser navigation timing can hide cross-origin redirects.","Inspect the complete redirect chain on the deployed document.",s.canonical);
  if (!evidence.header) unknown("http.robots","X-Robots-Tag headers","The rendered DOM does not expose document response headers.","Inspect the original document response, including crawler-specific headers.",s.robots);
  else add("http.robots","Indexability","Not Verified","Unverified","Using manually supplied X-Robots-Tag values","Only recognized indexing and following tokens are included in the crawler checks.","Confirm these values came from the final document response.",s.robots);
  const access=evidence.robots===undefined?"unverified":robotsAccess(evidence.robots,url);
  add("crawl.robots","Indexability",access==="unverified"?"Not Verified":access==="disallowed"?"Warning":"Passed","Optional",
    "Robots.txt · "+access+(access==="unverified"?"":" for Googlebot in supplied file"),
    "Crawl permission depends on origin, path and user agent. Index inclusion is a separate question.","Use the deployed robots.txt. Wildcards, encoded paths and unsupported syntax need manual verification.",s.crawl);
  if (!evidence.sitemapStatus) unknown("crawl.sitemap","Sitemap availability","Sitemaps aid URL discovery. A DOM snapshot cannot establish availability.","Check sitemap declarations in robots.txt and submitted sitemaps in Webmaster Tools.",s.bing);
  else add("crawl.sitemap","Indexability",evidence.sitemapStatus===200?"Passed":"Warning","Optional","Reported sitemap HTTP "+evidence.sitemapStatus,
    "The supplied status describes reachability only; XML validity and crawler processing are separate.","Inspect the sitemap response and submission report.",s.bing);
  unknown("search.index","Actual indexing and rankings","Rendering a document cannot establish inclusion or position in search results.","Use URL Inspection and the appropriate webmaster performance reports.","https://www.bing.com/webmasters/help/webmaster-guidelines-30fba23a");
  const onpage = (id:string,title:string,count:number|undefined,why:string,fix:string,source:string) =>
    add(id,"On-page",count===undefined?"Not Verified":count?"Recommendation":f?.partial?"Not Verified":"Passed","Recommended",
      title+(count===undefined?"":" · "+count),why,fix,source);
  onpage("headings.empty","Headings without apparent names",f?.emptyHeadings,"Headings help readers navigate the content.","Give each heading a meaningful accessible name.",s.headings);
  onpage("headings.order","Heading level jumps",f?.jumps,"Heading ranks express relationships between sections.","Check the outline and nest headings according to the content.",s.headings);
  onpage("headings.primary","Missing primary heading",f?Number(!f.h1 && !f.partial):undefined,"A descriptive primary heading helps readers identify the subject.","Review the H1–H6 outline. Multiple H1s alone do not establish a defect.",s.headings);
  onpage("images.alt","Images without an alt attribute",f?.missingAlt,"Meaningful images need an equivalent alternative.","Describe informative images; use an empty alt for purely decorative ones.",s.images);
  if (f?.emptyAlt) add("images.decorative","On-page","Not Verified","Optional",f.emptyAlt+" images with empty alt","Empty alt can correctly mark decorative images.","Review image purpose in context.",s.images);
  onpage("links.href","Empty or unusable link destinations",f?.badLinks,"Discoverable links need usable destinations.","Use anchors with resolvable href attributes for navigation.",s.links);
  onpage("links.text","Links without an apparent label",f?.unnamedLinks,"Descriptive labels help people understand destinations.","Provide meaningful anchor text or an equivalent image alternative.",s.links);
  if (f) add("links.inventory","On-page",f.partial?"Not Verified":"Passed","Optional",f.internal+" internal · "+f.external+" external HTTP links",
    "These counts describe the sampled DOM; destination availability needs independent verification.","Review destinations manually if links appear unexpected.",s.links);
  onpage("landmark.main","Missing main landmark",f?Number(!f.main && !f.partial):undefined,"A main landmark helps users reach primary content.","Use main or role=main for the principal content.",s.headings);
  add("visibility","On-page","Not Verified","Unverified","Rendered content visibility"+(f?" · "+f.hidden+" hidden attributes observed":""),"Hidden attributes, CSS and interaction state can differ. Hidden content alone is not a search violation.",
    "Inspect primary content at mobile and desktop widths, including tabs and disclosures.",s.viewport);
  results.push(...structuredAudit(snapshot));
  return results.sort((a,b)=>statuses.indexOf(a.status)-statuses.indexOf(b.status));
}
