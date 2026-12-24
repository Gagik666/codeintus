import vocabulary from "./vocabulary.json";
import { finding, sources, type Finding, type Status } from "./rules";
import type { SeoSnapshot } from "../../../../redux/debugSlice/types";

const classes = new Map<string,string[]>(Object.entries(vocabulary.types));
const properties = new Map<string,string[][]>(Object.entries(vocabulary.props));
const list = (v:unknown):unknown[] => Array.isArray(v) ? v : v == null ? [] : [v];
const compact = (v:string) => v.replace(/^https?:\/\/schema\.org\//,"");
const terms = (v:unknown) => list(v).filter((x):x is string => typeof x === "string").map(compact);
type Node = Record<string,unknown>;
const object = (v:unknown): v is Node => !!v && typeof v === "object" && !Array.isArray(v);
function ancestry(names:string[]) {
  const ancestors = new Set(names);
  for (const name of ancestors) for (const base of classes.get(name) ?? []) ancestors.add(base);
  return ancestors;
}

export function structuredAudit(snapshot:SeoSnapshot):Finding[] {
  const findings:Finding[] = [];
  const rows = snapshot.rows.filter(r=>r.section==="JSON-LD");
  const nodes:Node[] = [];
  const ids = new Map<string,Node>();
  const splitIds = new Set<string>();
  const report = (id:string,status:Status,title:string,fix:string) => findings.push(finding("schema."+id,"Structured data",status,"Optional",title,
    "Schema.org types and expected ranges describe entities for data consumers. Vocabulary ranges are guidance.",fix,sources.schema));
  let examined=0, partial=false;
  function visit(value:unknown, schema:boolean, depth=0) {
    if (++examined>2000 || depth>24) {partial=true;return;}
    if (Array.isArray(value)) {value.forEach(v=>visit(v,schema,depth+1)); return;}
    if (!object(value)) return;
    if ("@context" in value) schema = typeof value["@context"]==="string" && /^https?:\/\/schema\.org\/?$/.test(value["@context"]);
    if (!schema) {report("context","Not Verified","Context requires JSON-LD expansion","Inspect the context in a JSON-LD processor. Remote contexts are never fetched.");return;}
    nodes.push(value);
    if (typeof value["@id"]==="string" && Object.keys(value).length>1) {
      if (ids.has(value["@id"])) splitIds.add(value["@id"]);
      ids.set(value["@id"],value);
    }
    for (const [key,child] of Object.entries(value)) if (key!=="@context") visit(child,schema,depth+1);
  }
  for (const row of rows) {
    if (snapshot.limited || row.value.length>8000 || /exceeds capture limit/i.test(row.issue) || /\[(?:truncated|redacted)/i.test(row.value)) {
      report("capture","Not Verified","Structured data preview is incomplete","Validate the complete original JSON-LD locally.");continue;
    }
    if (row.issue) report("block",/duplicate/i.test(row.issue)?"Recommendation":"Error",row.issue+" · JSON-LD","Inspect the corresponding script and remove unintended duplication or invalid values.");
    try {visit(JSON.parse(row.value),false);}
    catch {report("syntax","Error","Unreadable JSON-LD block","Correct the JSON syntax in the original script.");}
  }
  if (partial) {
    report("budget","Not Verified","Graph exceeds audit budget","Inspect the complete graph independently before interpreting missing properties.");
    return findings;
  }
  const productOffers = new Set<Node>();
  const nestedReviews = new Set<Node>();
  for (const parent of nodes) {
    const product=ancestry(terms(parent["@type"])).has("Product");
    for (const [property,children] of Object.entries(parent)) {
      const where=compact(property)==="review"?nestedReviews:product && compact(property)==="offers"?productOffers:undefined;
      if (!where) continue;
      for (const child of list(children)) if (object(child)) {
        where.add(child);
        if (typeof child["@id"]==="string") {
          const resolved=ids.get(child["@id"]);
          if (resolved) where.add(resolved);
        }
      }
    }
  }
  for (const node of nodes) {
    const types = terms(node["@type"]);
    if ("@type" in node && (!types.length || types.length!==list(node["@type"]).length)) report("type-shape","Error","Invalid @type value","Use a vocabulary term, IRI or array of terms.");
    const parents = ancestry(types);
    if (typeof node["@id"]==="string" && Object.keys(node).length===1 && !ids.has(node["@id"]))
      report("reference","Not Verified","Referenced entity has no captured definition","Verify the referenced entity independently; external references may be intentional.");
    for (const type of types) if (!classes.has(type))
      report("type","Not Verified","Unrecognized type: "+type,"Check the vocabulary spelling or declared extension.");
    for (const [key,value] of Object.entries(node)) {
      if (key.startsWith("@")) continue;
      const spec = properties.get(compact(key));
      if (!spec) {report("property","Warning","Unrecognized property: "+key,"Check the spelling or use a qualified extension property.");continue;}
      const [domains,ranges] = spec;
      if (types.length && types.every(t=>classes.has(t)) && domains.length && !domains.some(d=>parents.has(d)))
        report("domain","Recommendation",key+" is unusual on "+types.join(", "),"Confirm the entity type or move the property to its intended nested entity.");
      for (const child of list(value)) {
        const ref = object(child) && typeof child["@id"]==="string" ? ids.get(child["@id"]) : undefined;
        const childTypes = object(child) ? terms(child["@type"] ?? ref?.["@type"]) : [];
        const actual = ancestry(childTypes);
        if (ranges.length && childTypes.length && childTypes.every(t=>classes.has(t)) && !ranges.some(r=>actual.has(r)))
          report("range","Warning",key+" has an unexpected entity type","Review the expected range: "+ranges.join(", ")+".");
        if (typeof child==="boolean" && !ranges.includes("Boolean") && ranges.length)
          report("literal","Warning",key+" has a boolean value","Review the expected range: "+ranges.join(", ")+".");
        if (ranges.length && ranges.every(r=>["Integer","Number","Float"].includes(r)) &&
            (typeof child==="string" || typeof child==="number") &&
            (String(child).trim()==="" || !Number.isFinite(Number(child)) || ranges.every(r=>r==="Integer") && !Number.isInteger(Number(child))))
          report("number","Warning",key+" expects a numeric value","Use a numeric value consistent with "+ranges.join(", ")+".");
      }
    }
    function feature(type:string, guide:string, groups:string[][], recommended=false) {
      if (!parents.has(type)) return;
      if (typeof node["@id"]==="string" && splitIds.has(node["@id"])) {
        report("split","Not Verified",type+" has multiple node definitions","Expand and merge the graph before checking feature requirements.");return;
      }
      for (const group of groups) {
        let unresolved=false;
        function has(target:Node,parts:string[]):boolean {
          const [first,...rest]=parts;
          return list(target[first]??target["https://schema.org/"+first]??target["http://schema.org/"+first]).some(v=>{
            if (!rest.length) return typeof v==="string"?Boolean(v.trim()): !object(v)||Object.keys(v).length>0;
            if (!object(v)) return false;
            if (typeof v["@id"]==="string" && splitIds.has(v["@id"])) {unresolved=true;return false;}
            const ref = typeof v["@id"]==="string"?ids.get(v["@id"]):undefined;
            if ("@id" in v && !ref && Object.keys(v).length===1) unresolved=true;
            return has(ref??v,rest);
          });
        }
        const present = group.some(k=>has(node,k.split(".")));
        findings.push(finding("google."+type+"."+group.join("-"),"Rich results",present?"Passed":unresolved?"Not Verified":recommended?"Recommendation":"Error",
          recommended?"Recommended":"Required",type+" · "+group.join(" or ")+(present?" present":unresolved?" unresolved":" missing"),
          "This checks property presence for the Google feature only. Content and nested eligibility require separate review.",
          "Supply accurate values describing visible content if targeting this presentation.",sources.rich+guide));
      }
    }
    feature("Product","product-snippet",[["name"],["offers","review","aggregateRating"]]);
    if (productOffers.has(node) && !parents.has("AggregateOffer")) {
      feature("Offer","product-snippet",[["price","priceSpecification.price"]]);
      feature("Offer","product-snippet",[["priceCurrency","priceSpecification.priceCurrency"]],true);
    }
    feature("Article","article",[["headline"],["author"],["datePublished"]],true);
    feature("LocalBusiness","local-business",[["name"],["address"]]);
    feature("SoftwareApplication","software-app",[["name"],["review","aggregateRating"],["offers.price"]]);
    feature("Organization","organization",[["name"]],true);
    feature("Review","review-snippet",[["author"],["reviewRating.ratingValue"]]);
    if (!nestedReviews.has(node)) feature("Review","review-snippet",[["itemReviewed"]]);
    feature("BreadcrumbList","breadcrumb",[["itemListElement"]]);
    if (parents.has("BreadcrumbList") && Array.isArray(node.itemListElement) && node.itemListElement.length<2)
      findings.push(finding("google.breadcrumb.length","Rich results","Error","Required","Breadcrumb list contains fewer than two entries",
        "Google’s breadcrumb presentation needs a trail of at least two ListItem entities.","Describe the actual navigation trail in order.",sources.rich+"breadcrumb"));
    if (parents.has("WebSite")) {
      let home=false;
      try { home=new URL(snapshot.rows.find(r=>r.key==="URL")?.value??"").pathname==="/"; } catch { /* unavailable */ }
      if (home) for (const key of ["name","url"]) {
        const present=typeof node[key]==="string" && Boolean(node[key].trim());
        findings.push(finding("google.site-name."+key,"Search appearance",present?"Passed":"Warning","Required","Site name · "+key+(present?" present":" unconfirmed"),
          "Google uses WebSite data on the home page for site-name preferences.","Supply the site name and canonical homepage URL if targeting this feature.","https://developers.google.com/search/docs/appearance/site-names"));
      }
    }
  }
  if (!rows.length || (nodes.length && !findings.some(f=>f.category==="Structured data"))) report("vocabulary",
    !rows.length ? snapshot.limited?"Not Verified":"Not Applicable":"Passed",
    rows.length?"No vocabulary mismatch found in checked terms":"No captured JSON-LD","Review applicable markup for the page and test the complete graph.");
  return findings;
}
