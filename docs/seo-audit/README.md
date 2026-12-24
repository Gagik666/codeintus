# CodeIntus SEO audit

The separate [Social Preview & Validation](social-preview.md) section adds opt-in HTTP checks. The offline audit below uses DOM and manually supplied evidence.

Reviewed 2026-12-11. The browser agent collects bounded DOM evidence. The viewer evaluates that evidence locally. A passing finding concerns the named check only. The inspector displays unresolved checks alongside the findings and offers severity and category filters.

## Rule coverage and sources

| Area | What the inspector checks | Official references reviewed |
| --- | --- | --- |
| Search appearance | Missing, empty or duplicate titles and descriptions. Character counts are descriptive and have no pass/fail threshold. | [Title links](https://developers.google.com/search/docs/appearance/title-link), [snippets](https://developers.google.com/search/docs/appearance/snippet) |
| Canonicals and localized pages | Declared URL, conflicts, current-page comparison, hreflang language and absolute URL, repeated declarations, self-reference. Reciprocal links require evidence from other pages. | [Canonicalization](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls), [localized versions](https://developers.google.com/search/docs/specialty/international/localized-versions) |
| Crawler signals | General and bot-specific indexing/follow directives, conflicts, local environments, visible navigation status and redirect count, optional user-supplied response evidence. | [Google robots directives](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag), [HTTP status](https://developers.google.com/search/docs/crawling-indexing/http-network-errors), [Yandex meta and HTTP directives](https://yandex.com/support/webmaster/en/controlling-robot/metatags), [Bing Webmaster Guidelines](https://www.bing.com/webmasters/help/webmaster-guidelines-30fba23a) |
| Crawl and discovery | Manually supplied Googlebot or wildcard robots.txt groups, literal path prefixes, longest matching path, allow on ties. Sitemap HTTP status is a reported observation. | [Google robots.txt interpretation](https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec), [Bing sitemap guidance](https://blogs.bing.com/webmaster/2025/7/Keeping-Content-Discoverable-with-Sitemaps-in-AI-Powered-Search/) |
| Social previews | Four basic properties when Open Graph is in use. Repeated media fields can be legitimate. X-specific preview eligibility remains unverified. | [Open Graph Protocol](https://ogp.me/). The [historical X Cards reference](https://developer.x.com/en/docs/x-for-websites/cards/overview/markup) redirected to the general developer overview on the review date. |
| On-page and mobile | H1 presence, apparent empty headings and rank jumps, missing versus intentionally empty alt, main landmark, HTTP link inventory and apparent names, hidden attributes, language, effective encoding and mobile viewport. | [WAI headings](https://www.w3.org/WAI/tutorials/page-structure/headings/), [decorative images](https://www.w3.org/WAI/tutorials/images/decorative/), [language of page](https://www.w3.org/WAI/WCAG22/Understanding/language-of-page.html), [crawlable links](https://developers.google.com/search/docs/crawling-indexing/links-crawlable), [HTML metadata](https://html.spec.whatwg.org/multipage/semantics.html), [viewport](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/viewport) |
| Structured vocabulary | Known types and properties, inheritance, expected domains, nested typed ranges, numeric and boolean literals, arrays, local references and common Schema.org contexts. Open vocabulary extensions and unresolved references require review. | [Schema.org introduction](https://schema.org/docs/gs.html), [vocabulary distribution](https://schema.org/version/latest/schemaorg-current-https.jsonld) |
| Google search features | Selected presence checks for Product snippets, SoftwareApplication, LocalBusiness, Review, BreadcrumbList, Organization, Article/BlogPosting and home-page WebSite names. WebPage, Offer and FAQPage participate in vocabulary checks. Eligibility, complete feature conformance and factual accuracy require independent review. | [Product](https://developers.google.com/search/docs/appearance/structured-data/product-snippet), [software](https://developers.google.com/search/docs/appearance/structured-data/software-app), [reviews](https://developers.google.com/search/docs/appearance/structured-data/review-snippet), [breadcrumbs](https://developers.google.com/search/docs/appearance/structured-data/breadcrumb), [articles](https://developers.google.com/search/docs/appearance/structured-data/article), [organization](https://developers.google.com/search/docs/appearance/structured-data/organization), [local business](https://developers.google.com/search/docs/appearance/structured-data/local-business), [site names](https://developers.google.com/search/docs/appearance/site-names) |

For Next.js App Router projects, metadata recommendations refer to [metadata and generateMetadata](https://nextjs.org/docs/app/getting-started/metadata-and-og-images). The capture observes the rendered document, including streamed tags.

## Evidence, security and limits

- The page sends counts for headings, images and links. It does not send page-body text, form values, image sources, or a list of outbound URLs for these checks. The existing metadata preview, serializer, redaction and WebSocket budgets still apply.
- The on-page inventory examines up to 2,000 body elements per snapshot. A partial sample can establish an observed problem; it cannot establish absence across the document. The DOM observer coalesces relevant changes and suppresses identical snapshots.
- The optional deployment form accepts pasted robots.txt, X-Robots-Tag values and an observed sitemap status. It keeps these observations in component memory and discards them when the reporting document, route revision or language changes. No server-side URL-fetch endpoint, redirect following, credential forwarding or remote JSON-LD context loading is involved.
- Header evidence comes from the user. Only recognized indexing/follow tokens participate in conflict analysis. Robots patterns with wildcards, end anchors or percent encoding are unverified. A reported HTTP 200 alone cannot validate a sitemap.
- Computed visibility, full accessible-name computation, image purpose, cross-page equivalence, actual crawling, indexing and ranking require further evidence. The audit does not inspect cross-origin frames or shadow roots. It has no keyword-density or numerical ranking score.

## Maintenance and attribution

Rule output includes an ID, category, status, requirement, explanation, action, source URL and review date. Applicability is evaluated in the pure functions in `client/src/components/home/debugPanel/seo/`. Change the rules and their fixtures together. Review dates and vocabulary snapshots are maintained manually.

## Implementation and validation

| Files | Responsibility |
| --- | --- |
| `codeIntusAgent/interceptors/seoInspector.ts`, `client/src/redux/debugSlice/types.ts` | Browser capture, route revision, aggregate evidence and wire type |
| `client/src/components/home/debugPanel/seo/{rules,audit,structured,verification}.ts`, `vocabulary.json` | Rule results, metadata and indexability checks, vocabulary and feature checks, offline robots analysis |
| `seo/AuditSummary.tsx`, `components/SeoInspector.tsx`, `components/SeoInspector.module.css` (under the debug panel) | Filters, counters, evidence form, source links, metadata and permanent disclaimer |
| `scripts/test-seo-{audit,inspector,panel-ui}.cjs`, `scripts/test-debugpanel-rendering.js` | New and updated audit, capture, responsive UI and timeline regression fixtures |

Agent, server and type-checked client builds passed. Validation included sparse and multilingual snapshots, crawler-specific conflicts, unresolved references, nested and array-valued graph entities, decorative images, the 2,000-element sampling boundary, navigation, redaction, clipboard actions, keyboard expansion and filter controls. The panel suite passed 42 checks and the agent suite passed 14. The live Next.js smoke test exercised delayed metadata, server requests, browser requests and late-viewer replay. Installer, transport, browser and React Native regression suites passed.

Chrome screenshots use a reproducible fixture with deliberately incomplete Open Graph markup and conflicting robots directives: [900px desktop](desktop-900.png) and [360px narrow panel](narrow-360.png). Keyboard and layout checks are targeted tests; screen-reader and full accessibility conformance remain unverified.

## Vocabulary attribution

`vocabulary.json` adapts the [Schema.org vocabulary](https://schema.org/) by retaining class names, superclass relationships, property domains and expected ranges. The source JSON-LD downloaded on the review date has SHA-256 `0a4b8c4c910fc831ec8695196510973390906a5ee34dc6b862dfec4d21a12f74`. The derived data contains 939 classes and 1,538 properties. This vocabulary data is distributed under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) per the [Schema.org terms](https://schema.org/docs/terms.html).
