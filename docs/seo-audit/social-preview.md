# Social Preview Checker and SEO Inspector

Run `codeintus --social-preview` from any directory after building CodeIntus. The standalone server binds to loopback and serves only the UI, session bootstrap and public validation API. It starts no project watcher, agent or WebSocket service. The normal dashboard also links to `/social-preview` in the main navigation and SEO Inspector.

Official material reviewed 2026-12-17. Cards simulate a possible layout. Platform caches, client settings, localization, identity checks, IP allowlists, and media selection can produce different results.

## Modes and evidence

- **Local Preview** follows the active SEO snapshot through the existing agent, WebSocket relay and Redux state. Opening Social Preview requests the selected image. A loopback asset must be declared in the current document and share the page origin. The authenticated dashboard requests a thumbnail from the owning browser agent. The agent uses a same-origin credential-free GET and returns a resized raster over the control channel. Public images use the guarded server transport. Refresh installed browser agents after upgrading CodeIntus to enable local thumbnails.
- **Production Readiness** checks the rendered tags. On a loopback page, select the displayed URL to repeat the GET from the dashboard with credentials omitted and redirects disabled. The origin must allow CORS. Alternatively paste the original document response. The HTML parser runs locally without executing scripts. This is a second observation and can differ due to personalization, time or navigation. A body tag suggests a head-only compatibility risk. It cannot identify the framework or prove streaming.
- **Social Preview Checker** replaces Production Validation. Enter a public URL and click Check URL. The server sends a browser-like GET and a crawler-like GET. It inspects the selected crawler image and consults robots.txt for the final page and image origins. Selecting another platform checks its crawler profile once. Editing the URL or running Check URL clears cached reports. Comparisons use captured fields and omit query strings from returned resource URLs.
- Errors describe observed protocol or response problems. Warnings flag risk or unavailable evidence. Information includes layout heuristics. Missing Open Graph fields describe the protocol object. A platform can still show fallback text.

## Sources and scope

| Source | Application |
| --- | --- |
| [Open Graph](https://ogp.me/) | Four basic properties, first-value preference and repeated media. HTML titles and descriptions serve as simulated fallbacks. |
| [WhatsApp](https://developers.facebook.com/docs/whatsapp/link-previews/) | Head placement within 300 KB, nonempty title, description and URL, absolute thumbnail URL, width at least 300 px, ratio at most 4 to 1 and under 600 KB. Decimal KB. Example UA from the documentation. |
| [Facebook](https://developers.facebook.com/docs/sharing/webmasters/) | Open Graph and facebookexternalhit profile. |
| [LinkedIn](https://www.linkedin.com/help/linkedin/answer/a525063/issues-sharing-urls-troubleshooting?lang=en) | Open Graph is a sharing input. The inspector does not request oEmbed endpoints. |
| [Telegram](https://telegram.org/blog/reply-revolution) | Users can change media size and placement. The large media arrangement is one simulation. |
| [Discord](https://docs.discord.com/developers/resources/message#embed-object) | Embed fields guide the mockup. This API reference does not define the URL crawler's acceptance policy. |
| [X historical card reference](https://developer.x.com/en/docs/x-for-websites/cards/overview/markup) | Redirected to the developer overview. Twitter field precedence, summary layouts and fallback suggestions are heuristics. |
| [Next.js](https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots) | Compare HTML-only bot responses with ordinary HTML and rendered tags. |
| [Robots exclusion protocol](https://www.rfc-editor.org/rfc/rfc9309), [HTTP](https://www.rfc-editor.org/rfc/rfc9110) | Selected agent path checks, status, media types and redirect diagnostics. |

SocialCard.tsx and its styles define platform layouts using parameters from social.ts. Text limits, the 15% crop margin and aspect ratios are simulator choices. The agent table in server/src/routes/social.ts contains representative strings. Only the Facebook and WhatsApp strings here are sourced from the corresponding HTTP request examples. Matching a string does not reproduce a platform's network identity.

Layout references include [WhatsApp examples](https://liite.co/tools/link-preview-whatsapp), [feed examples](https://support.buffer.com/articles/attaching-images-videos-and-other-media-to-your-posts-eudySt0TnS), [X headline changes](https://techcrunch.com/2024/01/03/x-briefly-brought-back-headlines-to-link-previews-but-theyre-gone-again/) and [Discord previews](https://support.discord.com/hc/en-us/articles/42500550752919-About-Discord-Link-Previews-and-the-Discordbot). These examples cannot establish exact current typography, truncation or cache behavior across clients.

## Resource boundaries

The dashboard origin policy and in-memory bearer gate POST /api/social. Public HTTP(S) requests use default ports, fresh sockets, checked DNS answers, a pinned address and normal TLS hostname verification. The transport checks every hop, rejects TLS downgrades, private and special addresses and URL credentials, and forwards no viewer headers or cookies. Only selected metadata and response properties are returned. Headers and entire HTML documents stay on the server. Avoid placing secrets in public metadata. Text masking is best effort.

Two concurrent validations, 16 seconds per run, four redirects per resource, 1 MiB HTML per response, 64 metadata fields, 1,024 characters per returned field, 64,000 bytes for robots.txt and 4 MiB per image. Thumbnail display accepts matching PNG, JPEG, GIF, WebP and AVIF headers up to 16 megapixels. Image dimensions come from file headers. Decoding can still fail. Responses are requested with identity encoding and HTML is interpreted as UTF-8. Oversized, unsupported or unreachable resources can leave checks incomplete. Robots checks use a bounded parser, skip complex patterns and cannot determine actual enforcement.

Image requests and image redirects to HTTPS storage.googleapis.com with both GCS signature and credential parameters strip the signing fields before validation. The anonymous GET must succeed independently. A private object remains inaccessible. Page URLs with credentials are rejected. The checker sends requests from the machine running CodeIntus, so checked sites can see its public IP.

## Reproduction

With Playwright and Google Chrome available, run `npm run build`, then `node scripts/test-standalone-social.cjs` for project-free Chrome and access checks. Add `--live` to check ogp.me, example.org and optional comma-separated URLs from `CODEINTUS_SOCIAL_URLS` with six profiles, and save screenshots to the printed directory. Treat screenshots as third-party content and review permissions before distributing them.

The DOM tests require `jsdom`. Run `node scripts/test-social-preview.cjs`, `node scripts/test-seo-inspector.cjs`, `node scripts/test-seo-audit.cjs` and `node scripts/test-seo-panel-ui.cjs` for regression checks. Run `node scripts/test-next-inspector.mjs --live-images` for a temporary Next.js application, including visible dimensions and decoded pixels through the real agent, WebSocket, Redux and preview UI. Live HTTP tests depend on external site availability.
