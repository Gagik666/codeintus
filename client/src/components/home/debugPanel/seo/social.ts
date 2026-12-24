export const platforms = {
  Telegram: { ratio: 1.78, lines: 3, chars: 170, accent: "#54ade5" },
  WhatsApp: { ratio: 1, lines: 2, chars: 80, accent: "#3dd39a" },
  Facebook: { ratio: 1.91, lines: 2, chars: 115, accent: "#729cff" },
  LinkedIn: { ratio: 1.91, lines: 1, chars: 90, accent: "#60b0ed" },
  X: { ratio: 2, lines: 2, chars: 120, accent: "#d4d8df" },
  Discord: { ratio: 1.6, lines: 4, chars: 220, accent: "#939aff" },
};
export type Platform = keyof typeof platforms;
export type Row = { key: string; value: string; outside?: boolean; late?: boolean; issue?: string };
export interface ResponseInfo {
  chain: number[];
  hops?: string[];
  url: string;
  type: string;
  restricted: boolean;
}
export interface Report {
  failures?: Record<string, string>;
  agent: string;
  robots: string;
  standard?: ResponseInfo & { valid: boolean; rows: Row[]; limited: boolean };
  crawler?: Report["standard"];
  image:
    | null
    | "unavailable"
    | (ResponseInfo & {
        width?: number;
        height?: number;
        bytes: number;
        format?: string;
        preview?: string;
        robots: string;
      });
}
const og = "https://ogp.me/";
const wa = "https://developers.facebook.com/docs/whatsapp/link-previews/";
const http = "https://www.rfc-editor.org/rfc/rfc9110";
const next = "https://nextjs.org/docs/app/api-reference/config/next-config-js/htmlLimitedBots";
const robots = "https://www.rfc-editor.org/rfc/rfc9309";
export function field(rows: Row[], ...keys: string[]) {
  for (const key of keys) {
    const value = rows.find((r) => r.key === key && r.value.trim())?.value.trim();
    if (value) return value;
  }
  return "";
}
export function card(rows: Row[], platform: Platform) {
  const x = platform === "X";
  const image = field(
    rows,
    ...(x ? ["twitter:image", "twitter:image:src"] : []),
    "og:image",
    "og:image:url",
    "og:image:secure_url",
  );
  return {
    title: field(rows, x ? "twitter:title" : "og:title", "og:title", "Title"),
    description: field(rows, x ? "twitter:description" : "og:description", "og:description", "Description"),
    site: field(rows, "og:site_name"),
    image,
    ratio: x && field(rows, "twitter:card") !== "summary_large_image" ? 1 : platforms[platform].ratio,
  };
}
export function differences(a: Row[], b: Row[]) {
  const keys = new Set(
    [...a, ...b].map((r) => r.key).filter((k) => /^(og:|twitter:|Title$|Description$|robots$)/.test(k)),
  );
  const values = (rows: Row[], key: string) =>
    rows
      .filter((r) => r.key === key && r.issue !== "Missing")
      .map((r) => r.value)
      .join(" · ");
  return [...keys]
    .map((key) => ({ key, left: values(a, key), right: values(b, key) }))
    .filter((r) => r.left !== r.right);
}
export type Finding = {
  level: "Error" | "Warning" | "Info";
  title: string;
  impact: string;
  fix: string;
  source: string;
};
export function validate(
  rows: Row[],
  platform: Platform,
  limited: boolean,
  report?: Report,
  local?: Row[],
  loaded?: { width: number; height: number; bytes: number },
) {
  const issues: Finding[] = [];
  function add(level: Finding["level"], title: string, impact: string, fix: string, source = og) {
    issues.push({ level, title, impact, fix, source });
  }
  const page = report?.crawler;
  if (report) {
    for (const [name, response] of [
      ["Browser", report.standard],
      ["Crawler", page],
    ] as const) {
      if (!response)
        add(
          report.failures?.[name] === "TLS validation failed" ? "Error" : "Warning",
          name + " · " + (report.failures?.[name] ?? "response unavailable"),
          "Access, DNS, TLS, timeout or safety limits prevented verification.",
          "Check the public URL, certificate chain and response size.",
          http,
        );
      else {
        if (!response.valid)
          add(
            "Error",
            name + " received " + response.chain.at(-1) + " · " + (response.type || "unknown type"),
            "No usable HTML response.",
            "Serve public HTML with status 200.",
            http,
          );
        if (response.chain.length > 1)
          add(
            "Info",
            name + " followed redirects",
            "Extra hops can delay previews.",
            "Share the final URL directly.",
            http,
          );
        if (!response.url.startsWith("https:"))
          add(
            "Warning",
            name + " used HTTP",
            "Transport is unencrypted.",
            "Serve the page over HTTPS.",
            http,
          );
      }
    }
    if (report.robots === "disallowed" || report.robots === "unknown")
      add(
        "Warning",
        "Page robots.txt · " + report.robots,
        "Crawler access may be limited.",
        "Review the selected user-agent group and path.",
        robots,
      );
    if (!page?.valid) return issues;
    if (
      report.standard &&
      (report.standard.chain.join() !== page.chain.join() ||
        report.standard.type !== page.type ||
        report.standard.url !== page.url)
    )
      add(
        "Warning",
        "HTTP responses differ",
        "Browser and crawler reached different status, type or destination.",
        "Check redirects, CDN cache variation and bot rules.",
        http,
      );
    if (report.standard?.valid && differences(report.standard.rows, rows).length)
      add(
        "Warning",
        "Crawler and browser metadata differ",
        "People sharing the same link may see different cards.",
        "Check user-agent routing and CDN cache keys.",
        next,
      );
  }
  if (limited)
    add(
      "Info",
      "Partial capture",
      "Some tags may be absent from this sample.",
      "Check the complete response before acting on missing fields.",
    );
  if (local && differences(local, rows).length)
    add(
      "Warning",
      "Rendered and response metadata differ",
      "Client-rendered updates may be invisible without JavaScript.",
      "Check the same route and emit final tags in server HTML.",
      next,
    );
  if (rows.some((r) => r.outside))
    add(
      "Warning",
      "Metadata outside the head",
      "Head-only parsers may miss streamed tags.",
      "Check Next.js htmlLimitedBots and server-render critical fields.",
      next,
    );
  if (page?.restricted || /noindex|none|noimageindex/i.test(field(rows, "robots")))
    add(
      "Info",
      "Robots directives detected",
      "Indexing limits may be intentional. Sharing behavior varies.",
      "Review robots meta and X-Robots-Tag.",
      "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag",
    );
  const required = ["og:title", "og:type", "og:url", "og:image"];
  for (const key of required)
    if (!limited && !field(rows, key))
      add(
        "Error",
        key + " missing or empty",
        "The Open Graph object is incomplete.",
        "Provide a non-empty " + key + " property in the head.",
      );
  if (!field(rows, "og:description"))
    add(
      "Warning",
      "No Open Graph description",
      "Fallback text may be incomplete.",
      "Set og:description.",
      platform === "WhatsApp" ? wa : og,
    );
  if (platform === "WhatsApp" && rows.some((r) => r.late && r.key.startsWith("og:")))
    add(
      "Warning",
      "Late Open Graph tags",
      "WhatsApp may stop after 300 KB.",
      "Move preview tags earlier in the head.",
      wa,
    );
  if (platform === "X") {
    const type = field(rows, "twitter:card");
    if (!["summary", "summary_large_image"].includes(type))
      add(
        "Info",
        "X summary layout inferred",
        "Missing or unsupported card type. This simulation uses a fallback.",
        "Verify twitter:card and the intended layout.",
        "https://docs.x.com/overview",
      );
    const missing = ["title", "description", "image"].filter((k) => !field(rows, "twitter:" + k));
    if (missing.length)
      add(
        "Info",
        "X fallback · " + missing.join(", "),
        "The simulator tries Open Graph and HTML values.",
        "Verify the fallback or declare explicit Twitter fields.",
      );
  }
  for (const key of new Set(rows.map((r) => r.key))) {
    if (!/^(og:|twitter:|Title$|Description$)/.test(key)) continue;
    const items = rows.filter((r) => r.key === key);
    if (items.length > 1 && !/^og:(image|audio|video|locale:alternate)/.test(key))
      add(
        "Warning",
        key + (new Set(items.map((i) => i.value)).size > 1 ? " conflicts" : " repeated"),
        "Parsers can choose different values.",
        "Keep one authoritative value.",
      );
    if (items.some((r) => !r.value.trim()) && !required.includes(key))
      add(
        "Warning",
        key + " empty",
        "The field cannot supply preview text.",
        "Populate or remove the empty tag.",
      );
    if (/^(og:url|og:image(:(secure_url|url))?|twitter:image(:src)?)$/.test(key))
      for (const r of items) {
        if (!r.value && !r.issue?.includes("Invalid")) continue;
        try {
          const u = new URL(r.value);
          if (!/^https?:\/\//i.test(r.value) || u.username || u.password || r.issue?.includes("absolute"))
            throw Error();
          if (["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
            add(
              "Warning",
              key + " points to loopback",
              "External crawlers cannot reach this development address.",
              "Set the deployment origin in production metadata.",
            );
          if (u.protocol === "http:")
            add(
              "Warning",
              key + " uses HTTP",
              "Mixed content may be blocked.",
              "Use a public HTTPS URL.",
              http,
            );
        } catch {
          add(
            "Error",
            key + " invalid or relative",
            "A crawler may resolve this incorrectly.",
            "Use an absolute HTTP(S) URL without credentials.",
          );
          break;
        }
      }
  }
  const image = report?.image;
  if (image === "unavailable")
    add(
      "Warning",
      "Image · " + (report?.failures?.Image ?? "request unavailable"),
      "Public access could not be confirmed.",
      "Check DNS, TLS, redirects and the 4 MiB inspection limit.",
      http,
    );
  else if (image) {
    if (
      image.chain.at(-1) !== 200 ||
      !image.type.startsWith("image/") ||
      (image.format && image.format !== image.type)
    )
      add(
        "Error",
        "Image status or MIME mismatch",
        "The received resource may not render.",
        "Serve a 200 response with the matching image Content-Type.",
        http,
      );
    if (image.chain.length > 1)
      add("Info", "Image redirects", "Additional hops increase load time.", "Use the final image URL.", http);
    if (image.robots === "unknown")
      add(
        "Info",
        "Image robots.txt unverified",
        "Image crawling rules could not be evaluated.",
        "Check the image origin’s robots.txt file.",
        robots,
      );
    if (image.robots === "disallowed" || image.restricted)
      add(
        "Warning",
        "Image crawler restrictions",
        "The thumbnail may be skipped.",
        "Review image access rules.",
        robots,
      );
    if (!image.preview)
      add(
        "Warning",
        "Image preview unavailable",
        "Format, dimensions or MIME could not be safely displayed.",
        "Try a correctly labeled PNG or JPEG.",
      );
  }
  const measured = image && image !== "unavailable" ? image : loaded;
  if (measured?.width && measured.height) {
    const ratio = measured.width / measured.height;
    if (platform === "WhatsApp" && (measured.bytes >= 600000 || measured.width < 300 || ratio > 4))
      add(
        "Warning",
        "Outside WhatsApp image guidance",
        "The thumbnail may be omitted.",
        "Use at least 300 px width, under 600 KB and a ratio up to 4:1.",
        wa,
      );
    if (Math.abs(ratio / card(rows, platform).ratio - 1) > 0.15)
      add(
        "Info",
        "Possible crop · simulation",
        "This layout crops the source image.",
        "Keep key content near the center.",
      );
    if (
      ["width", "height"].some(
        (k) =>
          field(rows, "og:image:" + k) &&
          Number(field(rows, "og:image:" + k)) !== measured[k as "width" | "height"],
      ) &&
      card(rows, platform).image === field(rows, "og:image")
    )
      add(
        "Warning",
        "Declared dimensions differ",
        "Layout hints do not match the image header.",
        "Update og:image:width and og:image:height.",
      );
  }
  return issues;
}
