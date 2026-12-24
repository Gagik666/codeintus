import { parse, type DefaultTreeAdapterMap } from "parse5";
const allowed =
  /^(description|robots|og:(type|title|url|description|site_name|image(:(secure_url|url|width|height|type|alt))?)|twitter:(card|title|description|site|image(:(src|alt))?))$/;

export function metadata(html: string) {
  const rows: { key: string; value: string; outside: boolean; late: boolean }[] = [];
  const stack: DefaultTreeAdapterMap["node"][] = [parse(html, { sourceCodeLocationInfo: true })];
  let limited = false;
  while (stack.length) {
    const node = stack.pop()!;
    if ("childNodes" in node)
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
    if (
      !("tagName" in node) ||
      !["title", "meta"].includes(node.tagName) ||
      node.namespaceURI !== "http://www.w3.org/1999/xhtml"
    )
      continue;
    const attr = (key: string) => node.attrs.find((a) => a.name === key)?.value.trim() ?? "";
    const title = node.tagName === "title";
    const key = title ? "Title" : (attr("property") || attr("name")).toLowerCase();
    if (!title && !allowed.test(key)) continue;
    const value = title
      ? node.childNodes
          .map((n) => ("value" in n ? n.value : ""))
          .join("")
          .trim()
      : attr("content");
    if (rows.length >= 64) {
      limited = true;
      break;
    }
    if (value.length > 1024) limited = true;
    const parent = node.parentNode;
    const offset = node.sourceCodeLocation?.endOffset ?? 0;
    rows.push({
      key: key === "description" ? "Description" : key,
      value,
      outside: !parent || !("tagName" in parent) || parent.tagName !== "head",
      late: offset > 99000 && new TextEncoder().encode(html.slice(0, offset)).length > 300000,
    });
  }
  return { rows, limited };
}
