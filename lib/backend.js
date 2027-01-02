import { parseReport, validDate, validTime, KEYS } from "./parser.js";

const SESSION = "arp_admin_session";
const TTL = 12 * 60 * 60;
const MAX_BODY = 64000;
const enc = new TextEncoder(), dec = new TextDecoder();
const now = () => Math.floor(Date.now()/1000);
const adminConfigured = env => typeof env.ADMIN_USER === "string" && env.ADMIN_USER.length > 0 &&
  typeof env.ADMIN_PASSWORD === "string" && env.ADMIN_PASSWORD.length >= 12 &&
  typeof env.SESSION_SECRET === "string" && env.SESSION_SECRET.length >= 32;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status=status; }
}
const fail = (status, message) => { throw new HttpError(status,message); };
function headers(extra={}) {
  return {
    "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer",
    "X-Frame-Options":"DENY",
    ...extra
  };
}
function json(data,status=200,extra={}) {
  return new Response(JSON.stringify(data),{status,headers:headers({"Content-Type":"application/json; charset=utf-8",...extra})});
}
function handleError(error) {
  if (error instanceof HttpError) return json({detail:error.message},error.status);
  console.error("ARP:",error?.message);
  return json({detail:"No se pudo completar la operación. Verifica la conexión D1 y que las migraciones estén aplicadas."},503);
}
function db(env) {
  if (!env.DB || typeof env.DB.prepare !== "function") fail(503,"La base D1 aún no está vinculada como DB.");
  return env.DB;
}
function requireSameOrigin(request) {
  const origin=request.headers.get("Origin");
  const target=new URL(request.url).origin;
  if ((origin && origin!==target) || request.headers.get("Sec-Fetch-Site")==="cross-site") fail(403,"Solicitud externa no permitida.");
}
async function bodyJson(request) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) fail(415,"Se requiere JSON.");
  const length=Number(request.headers.get("Content-Length")||0);
  if(length>MAX_BODY) fail(413,"El contenido es demasiado largo.");
  const text=await request.text();
  if(enc.encode(text).byteLength>MAX_BODY) fail(413,"El contenido es demasiado largo.");
  let result;
  try { result=JSON.parse(text); } catch { fail(400,"JSON inválido."); }
  if (!result || Array.isArray(result) || typeof result!=="object") fail(400,"Datos inválidos.");
  return result;
}
function b64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
}
function unb64(s) {
  return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
}
async function key(secret) {
  return crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
async function mac(secret,value) {
  return new Uint8Array(await crypto.subtle.sign("HMAC",await key(secret),enc.encode(value)));
}
async function match(secret,value,expected) {
  return crypto.subtle.verify("HMAC",await key(secret),await mac(secret,expected),enc.encode(value));
}
async function makeSession(env) {
  const payload=b64(enc.encode(JSON.stringify({u:env.ADMIN_USER,t:now(),n:crypto.randomUUID()})));
  return payload+"."+b64(await mac(env.SESSION_SECRET,payload));
}
async function validSession(request,env) {
  if(!adminConfigured(env)) return false;
  const value=(request.headers.get("Cookie")||"").split(";").map(v=>v.trim()).find(v=>v.startsWith(SESSION+"="))?.slice(SESSION.length+1);
  if(!value||value.length>4096) return false;
  try {
    const parts=value.split(".");
    if(parts.length!==2) return false;
    const [payload,sig]=parts;
    if(!await crypto.subtle.verify("HMAC",await key(env.SESSION_SECRET),unb64(sig),enc.encode(payload))) return false;
    const p=JSON.parse(dec.decode(unb64(payload))), age=now()-p.t;
    return p.u===env.ADMIN_USER && Number.isInteger(p.t) && age>=0 && age<=TTL;
  } catch { return false; }
}
async function requireAdmin(request,env) {
  if(!await validSession(request,env)) fail(401,"Se requiere iniciar sesión como administrador.");
}
function cookie(value,maxAge) {
  return SESSION+"="+value+"; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age="+maxAge;
}
async function guardLogin(request,env) {
  // Never store the client's IP in plaintext. Hash with the secret and cap attempts per 15-minute window.
  const ip=request.headers.get("CF-Connecting-IP") || "unknown";
  const hash=b64(await mac(env.SESSION_SECRET,"login:"+ip));
  const t=now(), cutoff=t-900, d=db(env);
  await d.prepare(`INSERT INTO login_attempts(ip_hash,window_start,attempts) VALUES(?,?,1)
    ON CONFLICT(ip_hash) DO UPDATE SET
      attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,
      window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END`).bind(hash,t,cutoff,cutoff).run();
  const row=await d.prepare("SELECT attempts FROM login_attempts WHERE ip_hash=?").bind(hash).first();
  if(row?.attempts>8) fail(429,"Demasiados intentos. Espera 15 minutos antes de volver a intentar.");
  return hash;
}
const PUBLIC_FIELDS = "id,date,time,chulucanas,tambogrande,sanchez_cerro";
function checkedReading(p) {
  if(!validDate(p.date)||!validTime(p.time)) fail(400,"Fecha u hora inválida.");
  for(const k of KEYS) if(typeof p[k]!=="number" || !Number.isFinite(p[k]) || p[k]<0) fail(400,"Completa los tres caudales con números no negativos.");
  if(p.source!=null && (typeof p.source!=="string"||p.source.length>500)) fail(400,"Fuente inválida.");
  if(p.raw_text!=null && (typeof p.raw_text!=="string"||p.raw_text.length>20000)) fail(400,"Texto original inválido o demasiado largo.");
  return p;
}
async function addReading(env,p) {
  checkedReading(p);
  const d=db(env);
  const values=[p.date,p.time,p.chulucanas,p.tambogrande,p.sanchez_cerro];
  const result=await d.prepare(`INSERT OR IGNORE INTO readings
    (date,time,chulucanas,tambogrande,sanchez_cerro,source,raw_text,created_at)
    VALUES(?,?,?,?,?,?,?,?)`).bind(...values,p.source||"Ingreso manual",p.raw_text||"",new Date().toISOString()).run();
  const row=await d.prepare(`SELECT ${PUBLIC_FIELDS} FROM readings
    WHERE date=? AND time=? AND chulucanas=? AND tambogrande=? AND sanchez_cerro=?`).bind(...values).first();
  return {status:result.meta.changes===0?"duplicate":"saved",reading:row};
}
function checkText(p) {
  if(typeof p.text!=="string"||!p.text.trim()) fail(400,"Pega primero el texto del reporte.");
  if(p.text.length>20000) fail(413,"El texto supera el límite de 20.000 caracteres.");
  return p.text;
}

export async function routeApi(request,env) {
  const path=new URL(request.url).pathname.replace(/\/$/,""), method=request.method;
  try {
    if(method==="POST") requireSameOrigin(request);
    if(path==="/api/me" && method==="GET") {
      const authenticated=await validSession(request,env);
      return json({authenticated,role:authenticated?"admin":"viewer"});
    }
    if(path==="/api/login" && method==="POST") {
      if(!adminConfigured(env)) fail(503,"Configura ADMIN_USER, ADMIN_PASSWORD (12 caracteres o más) y SESSION_SECRET (32 caracteres o más) en Cloudflare.");
      const p=await bodyJson(request);
      if(typeof p.username!=="string"||typeof p.password!=="string"||p.username.length>250||p.password.length>1000) fail(400,"Credenciales inválidas.");
      const hash=await guardLogin(request,env);
      const correct=await Promise.all([match(env.SESSION_SECRET,p.username,env.ADMIN_USER),match(env.SESSION_SECRET,p.password,env.ADMIN_PASSWORD)]);
      if(!correct.every(Boolean)) fail(401,"Usuario o contraseña incorrectos.");
      await db(env).prepare("DELETE FROM login_attempts WHERE ip_hash=?").bind(hash).run();
      return json({ok:true,role:"admin"},200,{"Set-Cookie":cookie(await makeSession(env),TTL)});
    }
    if(path==="/api/logout" && method==="POST") {
      return json({ok:true},200,{"Set-Cookie":cookie("",0)});
    }
    if(path==="/api/readings" && method==="GET") {
      const rows=await db(env).prepare(`SELECT ${PUBLIC_FIELDS} FROM readings ORDER BY date,time,id`).all();
      return json(rows.results);
    }
    if(path==="/api/readings" && method==="POST") {
      await requireAdmin(request,env);
      return json(await addReading(env,await bodyJson(request)));
    }
    if(path==="/api/parse" && method==="POST") {
      await requireAdmin(request,env);
      return json(parseReport(checkText(await bodyJson(request))));
    }
    if(path==="/api/ingest" && method==="POST") {
      await requireAdmin(request,env);
      const p=await bodyJson(request), raw=checkText(p), parsed=parseReport(raw);
      // Keep API compatibility for interpreting posts, but never insert without explicit review.
      if(p.confirm!==true) return json({status:"needs_confirmation",parsed});
      if(!parsed.complete) fail(422,"No se identificaron todos los datos; completa los campos de forma manual.");
      return json(await addReading(env,{...parsed,source:"Reporte compartido/pegado",raw_text:raw}));
    }
    const inbox=path.match(/^\/api\/inbox\/(\d+)$/);
    if(inbox && method==="GET"){
      await requireAdmin(request,env);
      const r=await db(env).prepare("SELECT * FROM inbox WHERE id=?").bind(Number(inbox[1])).first();
      if(!r) fail(404,"No se encontró el contenido compartido.");
      return json(r);
    }
    fail(404,"Ruta no encontrada.");
  } catch(error) { return handleError(error); }
}

export async function routeShare(request,env) {
  try {
    if(request.method!=="POST") fail(405,"Método no permitido.");
    if(!await validSession(request,env)) {
      return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acceso administrador</title><body style="font:18px system-ui;background:#071827;color:#fff;padding:24px"><h1>Inicia sesión como administrador</h1><p>No se guardó contenido. Abre Alerta Río, inicia sesión y vuelve a compartir. Si Android no envía tu sesión al compartir, copia el texto del reporte y pégalo en la aplicación.</p><a style="color:#50d6e6" href="/">Abrir Alerta Río</a></body></html>`,{status:401,headers:headers({"Content-Type":"text/html; charset=utf-8"})});
    }
    const origin=request.headers.get("Origin");
    if(origin && origin!=="null" && origin!==new URL(request.url).origin) fail(403,"Solicitud externa no permitida.");
    if(Number(request.headers.get("Content-Length")||0)>MAX_BODY) fail(413,"El contenido es demasiado largo.");
    let form;
    try { form=await request.formData(); } catch { fail(400,"Formulario inválido."); }
    const title=String(form.get("title")||"Reporte compartido"), text=String(form.get("text")||""), url=String(form.get("url")||"");
    const combined=[title,text,url].filter(Boolean).join("\n");
    if(combined.length>20000) fail(413,"El contenido compartido es demasiado largo.");
    const result=await db(env).prepare("INSERT INTO inbox(title,url,text,received_at,status) VALUES(?,?,?,?,'pending')")
      .bind(title,url,combined,new Date().toISOString()).run();
    return new Response(null,{status:303,headers:headers({"Location":"/?shared="+result.meta.last_row_id})});
  } catch(error) { return handleError(error); }
}
export async function routeHealth(request,env) {
  try {
    if(request.method!=="GET") fail(405,"Método no permitido.");
    const r=await db(env).prepare("SELECT COUNT(*) AS readings FROM readings").first();
    await db(env).prepare("SELECT id FROM inbox LIMIT 1").first();
    await db(env).prepare("SELECT ip_hash FROM login_attempts LIMIT 1").first();
    return json({ok:true,database:"ready",readings:r.readings,admin_configured:adminConfigured(env)});
  }catch(error){return handleError(error);}
}
