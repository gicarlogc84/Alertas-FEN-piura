// node scripts/convert-render-backup.mjs render-backup.json > render-import.sql
// Run the generated SQL only after creating the readings table.
import fs from "node:fs";
import {validDate,validTime,KEYS} from "../lib/parser.js";
const input=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));
if(!Array.isArray(input))throw Error("El respaldo debe ser una matriz JSON de /api/readings.");
const quoted=v=>v===null||v===undefined?"NULL":"'"+String(v).replaceAll("'","''")+"'";
for(const [i,r] of input.entries()){
  if(!validDate(r.date)||!validTime(r.time)||KEYS.some(k=>typeof r[k]!=="number"||!Number.isFinite(r[k])||r[k]<0))throw Error("Registro inválido: "+(i+1));
  const values=[quoted(r.date),quoted(r.time),...KEYS.map(k=>r[k]),quoted(r.source||"Histórico migrado de Render"),quoted(r.raw_text||""),quoted(r.created_at||new Date().toISOString())];
  console.log("INSERT OR IGNORE INTO readings (date,time,chulucanas,tambogrande,sanchez_cerro,source,raw_text,created_at) VALUES ("+values.join(",")+");");
}
