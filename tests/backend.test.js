import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {routeApi,routeShare,routeHealth} from "../lib/backend.js";
import {parseReport,numberFromToken} from "../lib/parser.js";

const fixture=fs.readFileSync(new URL("../migrations/0001_schema.sql",import.meta.url),"utf8");
const seed=fs.readFileSync(new URL("../migrations/0002_seed.sql",import.meta.url),"utf8");
function mockD1(sqlite){
  return {prepare(sql){
    function stmt(args=[]){return {
      bind(...a){return stmt(a)},
      async run(){const info=sqlite.prepare(sql).run(...args);return {meta:{changes:Number(info.changes),last_row_id:Number(info.lastInsertRowid)}}},
      async first(){return sqlite.prepare(sql).get(...args)??null},
      async all(){return {results:sqlite.prepare(sql).all(...args)}}};
    }
    return stmt();
  }};
}
const setup=()=>{const sqlite=new DatabaseSync(":memory:");sqlite.exec(fixture);sqlite.exec(seed);sqlite.exec(seed);return {sqlite,env:{DB:mockD1(sqlite),ADMIN_USER:"admin",ADMIN_PASSWORD:"test-password-123",SESSION_SECRET:"test-secret-for-signing-sessions-123456789"}}};
const root="https://alerta.example";
const request=(path,{method="GET",body,cookie,headers={}}={})=>new Request(root+path,{method,headers:{...(body!==undefined?{"Content-Type":"application/json"}:{}),...(cookie?{Cookie:cookie}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
async function getCookie(env){
  const r=await routeApi(request("/api/login",{method:"POST",body:{username:"admin",password:env.ADMIN_PASSWORD}}),env);
  assert.equal(r.status,200); const cookie=r.headers.get("Set-Cookie");assert.match(cookie,/HttpOnly; Secure; SameSite=Lax/);
  return cookie.split(";")[0];
}
const report="COER PIURA INFORMA:\nEstaciones Río Piura:\nDía: 02/01/2027\nHora: 06:00 hrs\n🟠 Chulucanas: 849.0 m3/s ⬇️\n🟠 Tambogrande:1166 0 m3/s ⬆️\n🟠 Sánchez Cerro: 1734. 0 m³/s ⬇️";

test("Parser: social report, normal integers, thousands, midnight, missing fields",()=>{
  const r=parseReport(report);assert.deepEqual(r,{date:"2027-01-02",time:"06:00",chulucanas:849,tambogrande:1166,sanchez_cerro:1734,missing:[],complete:true});
  for(const [str,n] of [["1600",1600],["2029 0.",2029],["1.166",1166],["1,166",1166],["1.166,5",1166.5],["1,166.5",1166.5],["386.4",386.4],["386,4",386.4],["0",0],["",null]])assert.equal(numberFromToken(str),n,str);
  assert.equal(parseReport(report.replace("06:00","24:00")).date,"2027-01-03");
  assert.equal(parseReport(report.replace("02/01/2027","31/02/2027")).date,null);
  assert.equal(parseReport("Día: 02/01/2027\nHora: 06:00\nChulucanas: 0 m³/s").complete,false);
});

test("Readings, health, auth boundaries, signed cookie, parse, insert and deduplication",async()=>{
  const {env,sqlite}=setup();
  let r=await routeHealth(request("/health"),env);assert.equal(r.status,200);assert.equal((await r.json()).readings,32);
  r=await routeApi(request("/api/readings"),env);let rows=await r.json();assert.equal(rows.length,32);assert.equal(rows.at(-1).sanchez_cerro,1734);assert.equal("raw_text" in rows[0],false);
  r=await routeApi(request("/api/me"),env);assert.equal((await r.json()).authenticated,false);
  const reading={date:"2027-01-02",time:"07:00",chulucanas:1600,tambogrande:1100,sanchez_cerro:1700};
  for(const path of ["/api/readings","/api/parse","/api/ingest"])assert.equal((await routeApi(request(path,{method:"POST",body:reading}),env)).status,401);
  assert.equal((await routeApi(request("/api/inbox/1"),env)).status,401);
  const cookie=await getCookie(env);
  assert.equal((await (await routeApi(request("/api/me",{cookie}),env)).json()).authenticated,true);
  assert.equal((await (await routeApi(request("/api/me",{cookie:cookie+"a"}),env)).json()).authenticated,false);
  assert.equal((await routeApi(request("/api/readings",{method:"POST",body:reading,cookie,headers:{Origin:"https://evil.example"}}),env)).status,403);
  assert.equal((await routeApi(request("/api/readings",{method:"POST",body:{...reading,chulucanas:null},cookie}),env)).status,400);
  assert.equal((await routeApi(request("/api/readings",{method:"POST",body:{...reading,date:"2027-02-31"},cookie}),env)).status,400);
  assert.equal((await (await routeApi(request("/api/readings",{method:"POST",body:reading,cookie}),env)).json()).status,"saved");
  assert.equal((await (await routeApi(request("/api/readings",{method:"POST",body:reading,cookie}),env)).json()).status,"duplicate");
  assert.equal((await (await routeApi(request("/api/parse",{method:"POST",body:{text:report},cookie}),env)).json()).complete,true);
  assert.equal((await (await routeApi(request("/api/ingest",{method:"POST",body:{text:report},cookie}),env)).json()).status,"needs_confirmation");
  assert.equal(sqlite.prepare("SELECT count(*) n FROM readings").get().n,33);
  assert.match((await routeApi(request("/api/logout",{method:"POST",cookie}),env)).headers.get("Set-Cookie"),/Max-Age=0/);
  sqlite.close();
});

test("POST share requires admin, redirects and keeps inbox private",async()=>{
  const {env,sqlite}=setup();
  const cookie=await getCookie(env);
  const form=()=>{const f=new FormData();f.set("title","COER");f.set("text",report);f.set("url","https://example.org/post");return f};
  let r=await routeShare(new Request(root+"/share",{method:"POST",body:form()}),env);assert.equal(r.status,401);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM inbox").get().n,0);
  r=await routeShare(new Request(root+"/share",{method:"POST",body:form(),headers:{Cookie:cookie}}),env);assert.equal(r.status,303); assert.equal(r.headers.get("Location"),"/?shared=1");
  assert.equal((await routeApi(request("/api/inbox/1"),env)).status,401);
  const inbox=await (await routeApi(request("/api/inbox/1",{cookie}),env)).json();assert.match(inbox.text,/Chulucanas/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM readings").get().n,32);
  sqlite.close();
});

test("Failed logins have a rate limit and missing D1 returns an error",async()=>{
  const {env,sqlite}=setup();
  const bad=()=>request("/api/login",{method:"POST",body:{username:"admin",password:"wrong"},headers:{"CF-Connecting-IP":"192.0.2.1"}});
  for(let i=0;i<8;i++)assert.equal((await routeApi(bad(),env)).status,401);
  assert.equal((await routeApi(bad(),env)).status,429);
  assert.equal((await routeApi(request("/api/readings"),{})).status,503);
  assert.equal((await routeApi(request("/api/login",{method:"POST",body:{username:"admin",password:"wrong"}}),{})).status,503);
  sqlite.close();
});
