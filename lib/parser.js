// Extract labeled station fields. The administrator must distinguish measured values from forecasts and check the source.
export const STATIONS = {
  chulucanas: "(?:Chulucanas|Puente\\s+Ñ[aá]cara|Puente\\s+Nacara)",
  tambogrande: "Tambogrande",
  sanchez_cerro: "(?:Puente\\s+)?S[aá]nchez\\s+Cerro(?:\\s*[-–]\\s*Ejidos)?"
};
export const KEYS = Object.keys(STATIONS);

export function validDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const dt = new Date(date + "T00:00:00Z");
  return !isNaN(dt) && dt.toISOString().slice(0,10) === date;
}
export const validTime = time => typeof time === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
const pad = n => String(n).padStart(2,"0");

export function numberFromToken(value) {
  let s = String(value).replace(/\u00a0/g," ").trim();
  // COER reports occasionally have an omitted decimal delimiter: 1166 0 / 2029 0.
  // Only split a final isolated zero. Never turn a valid integer such as 1600 into 160.
  s = s.replace(/^(\d{2,6})\s+0\.?$/, "$1.0");
  s = s.replace(/\s+/g,"").replace(/[.,]$/,"");
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, "");
  } else if (s.includes(".") && s.includes(",")) {
    // The rightmost delimiter is the decimal separator; the other groups thousands.
    const i = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
    s = s.slice(0,i).replace(/[.,]/g,"") + "." + s.slice(i+1);
  } else {
    s = s.replace(",", ".");
  }
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
export function parseReport(raw) {
  const text = String(raw ?? "").replace(/\r\n?/g,"\n").replace(/&#x20;|&nbsp;/gi," ").replace(/\u00a0/g," ");
  const dateRe = "(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-]\\d{4})";
  const dm = text.match(new RegExp("(?:D[ií]a|Fecha)\\s*:\\s*"+dateRe,"i")) || text.match(new RegExp("\\b"+dateRe+"\\b"));
  let date = null;
  if (dm) {
    const a = dm[1].split(/[-/]/);
    const candidate = a[0].length === 4 ? a.join("-") : a[2]+"-"+pad(a[1])+"-"+pad(a[0]);
    if (validDate(candidate)) date = candidate;
  }
  const tm = text.match(/Hora\s*:\s*(\d{1,2})\s*:\s*(\d{2})\b/i) || text.match(/\b(\d{1,2})\s*:\s*(\d{2})\s*(?:hrs?|horas?)?\b/i);
  let time = null;
  if (tm) {
    const h = Number(tm[1]), m = Number(tm[2]);
    if (h === 24 && m === 0) {
      time = "00:00";
      if (date) { const d = new Date(date+"T00:00:00Z"); d.setUTCDate(d.getUTCDate()+1); date=d.toISOString().slice(0,10); }
    } else if (h < 24 && m < 60) time = pad(h)+":"+pad(m);
  }
  const values = {};
  for (const [key, alias] of Object.entries(STATIONS)) {
    const withUnit = new RegExp(alias+"\\s*:\\s*([0-9][0-9., \\t]*?)\\s*m\\s*(?:3|³)\\s*[/⁄]?\\s*s","i");
    const bare = new RegExp(alias+"\\s*:\\s*([0-9][0-9., \\t]*)","i");
    const match = text.match(withUnit)||text.match(bare);
    values[key] = match ? numberFromToken(match[1]) : null;
  }
  const missing = [];
  if (!date) missing.push("fecha");
  if (!time) missing.push("hora");
  for (const key of KEYS) if (values[key] === null) missing.push(key);
  return {date,time,...values,missing,complete:missing.length===0};
}
