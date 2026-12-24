// Run via node scripts/test-mcp-navigation.cjs --focused-delivery (isolated project and credentials).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {createHash} = require("node:crypto");

const files = {
  "updates.ts": [
    "export const updates = {",
    ...["addDraft","replaceDraft","removeDraft","ignoreDraft"].flatMap(name => [
      "  "+name+": (state: string[]) => {",
      ...Array.from({length:4},(_,i)=>"    state.push('"+name+i+" – verified λ');"),
      "  },",
    ]), "};",
  ].join("\n"),
  "MessageCard.tsx": [
    "interface Props { text: string; isUploading: boolean }",
    "export const MessageCard = ({text,isUploading}: Props) => (", "  <View>",
    "    {/* {text && <CommentOnly/>} */}",
    "    {text && <Text>{text}</Text>}",
    "    {isUploading ? (", "      <Spinner/>", "    ) : (", "      <Time/>", "    )}",
    "  </View>", ");", "",
  ].join("\n"),
  "transport.ts": [
    "import axios from 'axios';", "export const publicClient = axios.create();",
    "const other = axios.create();", "other.interceptors.request.use(otherOnly);",
    "publicClient.interceptors.request.use(config => {",
    "  config.authToken = 'fixture-value-omitted';", "  return config;", "});",
    "publicClient.interceptors.response.use(ok => ok, err => {",
    "  if (err.status === 401) return publicClient(err.config);",
    "  throw err;", "});",
    "function shadow(publicClient) { publicClient.interceptors.request.use(shadowOnly); }",
  ].join("\n"),
  "actions.ts": "export const {addDraft, replaceDraft} = generated.actions;",
  "LargeCard.tsx": [
    "export const LargeCard = ({busy}) => (", "  <View>", "    {busy ? (", "      <Sending",
    ...Array.from({length:40},(_,i)=>'        data'+i+'="long unicode branch λλ"'),
    "      />", "    ) : (", "      <Finished/>", "    )}", "  </View>", ");",
  ].join("\n"),
  "handlers.ts": [
    "import axios from 'axios';", "import importedHandler from './foreign';",
    "const local = cfg => cfg.withHeader();", "export const boundClient = axios.create();",
    "boundClient.interceptors.request.use(local);", "boundClient.interceptors.response.use(importedHandler);",
  ].join("\n"),
  "origin.ts": "import { forwarded as localAction } from './barrel'; export {localAction};",
  "barrel.ts": "export { realAction as forwarded } from './actual';",
  "actual.ts": "export function realAction() { return 17; }",
  "neighbor.ts": "export function realAction() { return 42; }",
  "uncertain.ts": "export { dynamicAction } from './dynamic';",
  "dynamic.ts": "export const dynamicAction = resolveAtRuntime();",
  "cycleA.ts": "export {cycleAction} from './cycleB';",
  "cycleB.ts": "export {cycleAction} from './cycleA';",
  "slice.ts": "import { createSlice as make } from '@reduxjs/toolkit'; import { updates as table } from './updates'; const slice = make({reducers:table}); export const {addDraft,replaceDraft,removeDraft} = slice.actions;\nexport function unrelated() { const addDraft = 13; return addDraft; }",
  "lines.ts": ["export const safe = 1;", "const key = `-----BEGIN PRIVATE KEY-----",
    "fixture-private-value", "-----END PRIVATE KEY-----`;", "export const last = 3;", ""].join("\n"),
};

exports.prepare = root => {
  const manifestPath = path.join(root,"package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath,"utf8"));
  manifest.dependencies["@reduxjs/toolkit"] = "^2.0.0";
  manifest.dependencies.axios = "^1.0.0";
  fs.writeFileSync(manifestPath,JSON.stringify(manifest));
  for (const [file, source] of Object.entries(files)) fs.writeFileSync(path.join(root,file),source);
};

async function compareSymbol(request,binding,target,maxBytes,expected) {
  let comparison;
  for (const [name,args] of [
    ["inspect_symbol",{symbolId:binding.symbolId,view:"implementation",maxBytes}],
    ["inspect_file",{focus:{symbolId:binding.symbolId,task:"Verify implementation",maxBytes}}],
  ]) {
    let response=await request(name,args);
    const excerpts=[],sizes=[];
    for (;;) {
      assert.ok(!response.isError,response.content[0].text);
      const size=Buffer.byteLength(JSON.stringify(response));
      assert.ok(size<=maxBytes,size+" > "+maxBytes);
      sizes.push(size);
      const page=JSON.parse(response.content[0].text);
      if (sizes.length===1 && name==="inspect_symbol") {
        assert.equal(page.symbol.symbolId,binding.symbolId);
        assert.equal(page.implementation.status,"resolved");
        assert.equal(page.implementation.relationKind,"redux_case_reducer");
        if (expected) assert.deepEqual(page.implementation,expected);
      }
      for (const {kind,item} of page.evidence) {
        assert.equal(kind,"excerpt");
        assert.equal(item.relativePath,target);
        if (expected) {
          assert.equal(item.symbolId,expected.symbolId);
          assert.equal(item.sourceFingerprint,expected.sourceFingerprint);
          assert.ok(item.startLine>=expected.startLine && item.endLine<=expected.endLine);
        }
        excerpts.push(item);
      }
      if (!page.nextCursor) break;
      assert.ok(sizes.length<50);
      response=await request("continue",{cursor:page.nextCursor});
    }
    assert.ok(excerpts.length);
    if (comparison) assert.deepEqual(excerpts,comparison);
    comparison=excerpts;
    console.log(binding.name,name,maxBytes,"MCP result bytes by call",sizes);
  }
}

exports.run = async ({tool,request,rest,root}) => {
  for (const [file,names,target] of [["origin.ts",["localAction"],"actual.ts"],["barrel.ts",["forwarded"],"actual.ts"],["slice.ts",["addDraft","replaceDraft","removeDraft"],"updates.ts"]]) {
    for (const maxBytes of [1600,8800]) {
      const args={relativePath:file,focus:{task:"Verify implementations of "+names.join(", "),maxBytes}};
      let page=await tool("inspect_file",args);
      assert.deepEqual(page.evidence,(await (await rest("/files/context",args)).json()).evidence);
      const found=new Set();
      do {
        assert.ok(Buffer.byteLength(JSON.stringify(page))<=maxBytes);
        for (const row of page.evidence) {
          assert.equal(row.kind,"excerpt",JSON.stringify(row));
          assert.equal(row.item.relativePath,target);
          assert.equal(row.item.sourceFingerprint,createHash("sha256").update(files[target]).digest("hex"));
          assert.ok(row.item.symbolId);
          found.add(row.item.requirement);
        }
        page=page.nextCursor ? await tool("continue",{cursor:page.nextCursor}) : null;
      } while(page);
      assert.deepEqual([...found].sort(),[...names].sort());
    }
  }
  for (const [file,status] of [["slice.ts","resolved"],["actions.ts","unverified"]]) {
    const matches=(await tool("find_symbols",{query:"addDraft",exact:true})).matches;
    const binding=matches.find(match=>match.relativePath===file && match.lineRange.startLine===1);
    assert.ok(binding);
    const result=await tool("inspect_symbol",{symbolId:binding.symbolId,view:"implementation"});
    assert.equal(result.implementation.status,status);
    const route="/symbols/"+binding.symbolId+"?projectId="+result.project.projectId+"&view=implementation";
    const restResult=await (await rest(route)).json();
    assert.deepEqual(restResult.implementation,result.implementation);
    assert.deepEqual(restResult.evidence,result.evidence);
    if (file==="slice.ts") {
      const shadow=matches.find(match=>match.relativePath===file && match.lineRange.startLine===2);
      assert.ok(shadow);
      const local=await tool("inspect_symbol",{symbolId:shadow.symbolId,view:"implementation"});
      assert.equal(local.implementation.status,"unverified");
    }
    if (status==="resolved") for (const maxBytes of [1600,8800]) await compareSymbol(request,binding,"updates.ts",maxBytes,result.implementation);
    else assert.deepEqual(result.requirements.unverified,["addDraft"]);
  }
  assert.ok((await request("inspect_file",{relativePath:"lines.ts",range:{startLine:1,endLine:2}})).isError);
  let calls=0;
  const cases = [
    ["updates.ts","Inspect addDraft, replaceDraft and removeDraft reducer implementations", ["addDraft","replaceDraft","removeDraft"]],
    ["MessageCard.tsx","How does MessageCard render text and isUploading?", ["MessageCard.render"]],
    ["transport.ts","Inspect publicClient Axios request and response interceptors, authentication and retry", ["publicClient.request","publicClient.response"]],
  ];
  for (const budget of [1600,8800]) for (const [file,task,requirements] of cases) {
    const args = {relativePath:file,focus:{task,maxBytes:budget}};
    const first = await tool("inspect_file",args);
    const compare = await (await rest("/files/context",args)).json();
    assert.deepEqual(compare.evidence,first.evidence);
    assert.deepEqual(compare.requirements,first.requirements);
    assert.ok(first.requirements, file+" missing requirements: "+JSON.stringify(first).slice(0,650));
    assert.deepEqual(first.requirements.unverified,[]);
    assert.deepEqual([...first.requirements.supported,...first.requirements.deferred].sort(),[...requirements].sort());
    if (first.requirements.deferred.length) assert.ok(first.nextCursor);
    if (file === "updates.ts" && budget === 1600) assert.ok(first.requirements.deferred.length);
    const seen = new Set(), text = [], parts = new Map();
    const fingerprint = createHash("sha256").update(files[file]).digest("hex");
    let page = first;
    for (let n=0; ; n++) {
      assert.ok(n<100);
      assert.ok(Buffer.byteLength(JSON.stringify(page))<=budget);
      for (const {kind,item} of page.evidence) {
        assert.equal(kind,"excerpt");
        assert.equal(item.sourceFingerprint,fingerprint);
        assert.equal(item.relativePath,file);
        const lines=files[file].split("\n").slice(item.startLine-1,item.endLine);
        assert.equal(item.text,lines.join("\n").replace("fixture-value-omitted","[REDACTED]"));
        assert.equal(item.redaction.redacted,lines.some(l=>l.includes("fixture-value-omitted")));
        for (let i=item.startLine; i<=item.endLine; i++) {assert.ok(!seen.has(i),file+" repeats line "+i); seen.add(i);}
        const group=parts.get(item.requirement) ?? [];
        group.push(item.part ?? 1); parts.set(item.requirement,group);
        if (n===0 && first.requirements.supported.includes(item.requirement)) {
          assert.equal(page.evidence.filter(r=>r.item.requirement===item.requirement).length,item.parts??1);
        }
        text.push(item.text);
      }
      if (!page.nextCursor) break;
      const cursor=page.nextCursor;
      page=await tool("continue",{cursor});
      assert.deepEqual(page,await (await rest("/context/continue",{cursor})).json());
      calls++;
    }
    for (const name of requirements) {
      const group=parts.get(name);
      assert.deepEqual(group,Array.from({length:group.length},(_,i)=>i+1));
    }
    const joined=text.join("\n");
    if (file==="transport.ts") {
      assert.match(joined,/throw err/); assert.match(joined,/publicClient\(err.config\)/);
      assert.doesNotMatch(joined,/fixture-value|otherOnly|shadowOnly/);
    } else if (file==="MessageCard.tsx") {
      for (const marker of ["<Text>{text}","<Spinner/>","<Time/>"]) assert.ok(joined.includes(marker));
      assert.doesNotMatch(joined,/interface Props|CommentOnly/);
    } else {
      for (const name of requirements) assert.ok(joined.includes(name+"3"));
      assert.doesNotMatch(joined,/ignoreDraft/);
    }
    console.log(file,budget,"initial bytes",Buffer.byteLength(JSON.stringify(first)),"coverage",JSON.stringify(first.requirements));
  }
  const uncertain=await tool("inspect_file",{relativePath:"uncertain.ts",focus:{task:"Verify dynamicAction implementation"}});
  assert.deepEqual(uncertain.requirements.unverified,["dynamicAction"]);
  const cycle = await tool("inspect_file",{relativePath:"cycleA.ts",focus:{task:"Verify cycleAction implementation"}});
  assert.ok(cycle.requirements.unverified.includes("cycleAction"));
  const paged=await tool("inspect_file",{relativePath:"slice.ts",focus:{task:"Verify implementations of addDraft, replaceDraft and removeDraft",maxBytes:1600}});
  assert.ok(paged.nextCursor);
  fs.appendFileSync(path.join(root,"slice.ts"),"\n// modified after inspection");
  const stale=await request("continue",{cursor:paged.nextCursor});
  assert.equal(JSON.parse(stale.content[0].text).error.code,"SOURCE_SNAPSHOT_CHANGED");
  const missing=await tool("inspect_file",{relativePath:"updates.ts",focus:{task:"Inspect addDraft, missingDraft and replaceDraft"}});
  assert.deepEqual(missing.requirements.unverified,["missingDraft"]);
  assert.ok(missing.evidence.some(row=>row.kind==="omission" && row.item.requirement==="missingDraft"));
  const actions=await tool("inspect_file",{relativePath:"actions.ts",focus:{task:"Inspect addDraft and replaceDraft implementations"}});
  assert.deepEqual(actions.requirements.unverified.sort(),["addDraft","replaceDraft"]);
  assert.deepEqual(actions.requirements.supported,[]);
  const handlers=await tool("inspect_file",{relativePath:"handlers.ts",focus:{task:"Trace boundClient request and response interceptors"}});
  assert.deepEqual(handlers.requirements.supported,["boundClient.request"]);
  assert.deepEqual(handlers.requirements.unverified,["boundClient.response"]);
  assert.ok(handlers.evidence.some(row=>row.item.text?.includes("cfg.withHeader()")));
  const large=await tool("inspect_file",{relativePath:"LargeCard.tsx",focus:{task:"How does LargeCard render busy state?",maxBytes:1600}});
  assert.deepEqual(large.requirements.deferred,["LargeCard.render"]);
  assert.deepEqual(large.requirements.supported,[]);
  const largeItems = [...large.evidence];
  let cursor = large.nextCursor;
  while (cursor) {
    const page=await tool("continue",{cursor});
    assert.ok(Buffer.byteLength(JSON.stringify(page))<=1600);
    largeItems.push(...page.evidence);
    cursor=page.nextCursor;
  }
  const parts = largeItems.map(row=>row.item);
  assert.ok(parts.every((item,index)=>item.part===index+1 && item.parts===parts.length));
  const assembled = parts.map(item=>item.text).join("\n");
  assert.equal(assembled,files["LargeCard.tsx"].split("\n").slice(2,-2).join("\n"));
  const inspectRange = (file,startLine,endLine) => ({relativePath:file,focus:{task:"Inspect these lines",range:{startLine,endLine}}});
  for (const [file,end] of [["lines.ts",5],["transport.ts",13]]) {
    const exact=await tool("inspect_file",inspectRange(file,end,end));
    assert.equal(exact.evidence[0].item.endLine,end);
    assert.equal(exact.evidence[0].item.redaction.redacted,false);
    const error=async (start,finish)=>JSON.parse((await request("inspect_file",inspectRange(file,start,finish))).content[0].text).error;
    assert.deepEqual((await error(1,end+7)).details,{availableRange:{startLine:1,endLine:end},suggestedRange:{startLine:1,endLine:end}});
    assert.deepEqual((await error(end+2,end+3)).details.suggestedRange,{startLine:end,endLine:end});
    assert.ok((await request("inspect_file",inspectRange(file,5,2))).isError);
  }
  const inside=await tool("inspect_file",inspectRange("lines.ts",3,3));
  assert.ok(inside.evidence[0].item.redaction.redacted);
  assert.doesNotMatch(JSON.stringify(inside),/fixture-private-value/);
  console.log("PASS independent focused native MCP/REST fixtures; continuation calls:",calls);
};

// The optional replay uses a private manifest kept outside the published sources.
let replay;
exports.prepareSnapshot = (root,snapshot) => {
  assert.ok(process.env.CODEINTUS_REPLAY_MANIFEST, "Set CODEINTUS_REPLAY_MANIFEST to a trusted external snapshot manifest");
  replay = require(path.resolve(process.env.CODEINTUS_REPLAY_MANIFEST));
  for (const {file,hash} of replay.files) {
    const source = fs.readFileSync(path.join(snapshot,file));
    assert.equal(createHash("sha256").update(source).digest("hex"),hash,file+" differs from the snapshot manifest");
    const dest = path.join(root,file);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,source);
  }
};

exports.runSnapshot = async request => {
  for (const [index,name] of replay.symbols.entries()) {
    const matches=JSON.parse((await request("find_symbols",{query:name,exact:true})).content[0].text).matches;
    const binding=matches.find(s=>s.relativePath===replay.files[2].file);
    assert.ok(binding,name);
    const r=await request("inspect_symbol",{symbolId:binding.symbolId});
    assert.ok(!r.isError);
    const legacy=JSON.parse(r.content[0].text);
    assert.equal(legacy.implementation.status,"resolved");
    assert.equal(legacy.symbol.symbolId,binding.symbolId);
    assert.equal(legacy.implementation.sourceFingerprint,replay.files[3].hash);
    assert.deepEqual([legacy.implementation.startLine,legacy.implementation.endLine],replay.files[2].ranges[index]);
    for (const maxBytes of [8800,1600]) await compareSymbol(request,binding,replay.files[2].target,maxBytes,legacy.implementation);
    console.log(name,"symbol default MCP result bytes",Buffer.byteLength(JSON.stringify(r)),"binding",binding.kind,binding.lineRange);
  }
  for (const test of replay.files) for (const maxBytes of [test.maxBytes,1600]) {
    let response = await request("inspect_file",{relativePath:test.file,view:"focused",
      focus:{task:test.task,obligation:test.obligation,maxBytes}});
    const lines = new Set();
    let bytes=0, pages=0;
    for (;;) {
      assert.ok(!response.isError);
      const raw=response.content[0].text, length=Buffer.byteLength(raw);
      assert.ok(length<=Math.min(8800,maxBytes));
      bytes+=length;
      const page=JSON.parse(raw);
      pages++;
      assert.ok(pages<100);
      for (const row of page.evidence.filter(row=>row.kind==="excerpt")) {
        assert.equal(row.item.relativePath,test.target ?? test.file);
        assert.equal(row.item.sourceFingerprint,test.target ? replay.files.find(x=>x.file===test.target).hash : test.hash);
        for (let line=row.item.startLine; line<=row.item.endLine; line++) {
          assert.ok(!lines.has(line),"overlapping citation at "+line);
          lines.add(line);
        }
      }
      if (!page.nextCursor) break;
      response=await request("continue",{cursor:page.nextCursor});
    }
    for (const [first,last] of test.ranges) for (let n=first; n<=last; n++) assert.ok(lines.has(n),test.file+":"+n);
    console.log(test.file,"limit",Math.min(8800,maxBytes),"MCP calls",pages,"response bytes",bytes);
  }
};
