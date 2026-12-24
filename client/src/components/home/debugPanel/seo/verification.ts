// User-supplied observations only. This module deliberately has no network transport.
export interface Evidence { robots?:string; header?:string; sitemapStatus?:number }
export function robotsAccess(text:string,url:string): "allowed"|"disallowed"|"unverified" {
  let path;
  try { const u = new URL(url); path = u.pathname+u.search; } catch {return "unverified";}
  if (text.length>16000 || /%|\[REDACTED\]/i.test(path) || /[^\x20-\x7e\r\n\t]/.test(text)) return "unverified";
  const groups:{agents:string[];rules:{allow:boolean;path:string}[]}[]=[];
  let group:typeof groups[number]|undefined;
  let sawDirective=false;
  for (const line of text.split(/\r?\n/)) {
    const clean=line.split("#")[0].trim();
    if (!clean) continue;
    const split=clean.indexOf(":");
    if (split<0) return "unverified";
    const field=clean.slice(0,split).trim().toLowerCase(), val=clean.slice(split+1).trim();
    if (field==="user-agent") {
      if (!group || sawDirective) {group={agents:[],rules:[]};groups.push(group);sawDirective=false;}
      group.agents.push(val.toLowerCase());
    } else if (field==="allow" || field==="disallow") {
      if (!group) return "unverified";
      sawDirective=true;
      if (val) group.rules.push({allow:field==="allow",path:val});
    }
  }
  const matches=groups.filter(g=>g.agents.includes("googlebot"));
  const rules=(matches.length?matches:groups.filter(g=>g.agents.includes("*"))).flatMap(g=>g.rules);
  if (rules.some(r=>/[*$%]/.test(r.path)||!r.path.startsWith("/"))) return "unverified";
  const winner=rules.filter(r=>path.startsWith(r.path)).sort((a,b)=>b.path.length-a.path.length || Number(b.allow)-Number(a.allow))[0];
  return !winner || winner.allow?"allowed":"disallowed";
}
