export const statuses = ["Critical","Error","Warning","Recommendation","Not Verified","Passed","Not Applicable"] as const;
export type Status = typeof statuses[number];
export type Requirement = "Required" | "Recommended" | "Optional" | "Unverified";
export interface Finding {
  id: string; category: string; status: Status; requirement: Requirement; title: string;
  why: string; fix: string; source: string; reviewed: string;
}
export const reviewed = "2026-12-11";
const google = "https://developers.google.com/search/docs/";
export const sources = {
  title:google+"appearance/title-link", description:google+"appearance/snippet",
  canonical:google+"crawling-indexing/consolidate-duplicate-urls",
  robots:google+"crawling-indexing/robots-meta-tag", crawl:google+"crawling-indexing/robots/intro",
  alternate:google+"specialty/international/localized-versions", links:google+"crawling-indexing/links-crawlable",
  rich:google+"appearance/structured-data/", schema:"https://schema.org/docs/gs.html",
  html:"https://html.spec.whatwg.org/multipage/semantics.html",
  lang:"https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html",
  viewport:"https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/viewport",
  headings:"https://www.w3.org/WAI/tutorials/page-structure/headings/",
  images:"https://www.w3.org/WAI/tutorials/images/decorative/",
  og:"https://ogp.me/", x:"https://developer.x.com/en/docs/x-for-websites/cards/overview/markup",
  bing:"https://blogs.bing.com/webmaster/2025/7/Keeping-Content-Discoverable-with-Sitemaps-in-AI-Powered-Search/",
  yandex:"https://yandex.com/support/webmaster/en/controlling-robot/metatags",
};
export function finding(id:string, category:string, status:Status, requirement:Requirement,
  title:string, why:string, fix:string, source:string):Finding {
  return {id,category,status,requirement,title,why,fix,source,reviewed};
}
