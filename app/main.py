import json, re, sqlite3, urllib.parse, urllib.request, xml.etree.ElementTree as ET, os
from pathlib import Path
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE=Path(__file__).resolve().parent.parent
DB=Path(os.environ.get("DB_PATH", str(BASE/"data.sqlite3")))
app=FastAPI(title="Alerta Río Piura")
app.mount("/static",StaticFiles(directory=BASE/"static"),name="static")

QUERIES=[
    '"COER Piura" caudal río Piura',
    '"PECHP" caudal Chulucanas Tambogrande',
    '"río Piura" "Sánchez Cerro" caudal',
    'site:gob.pe Piura caudal río estaciones'
]
STATIONS={
    "chulucanas":["chulucanas","puente ñácara","puente nacara"],
    "tambogrande":["tambogrande"],
    "sanchez_cerro":["puente sánchez cerro","puente sanchez cerro","sánchez cerro","sanchez cerro"]
}
def db():
    c=sqlite3.connect(DB); c.row_factory=sqlite3.Row
    c.execute("""CREATE TABLE IF NOT EXISTS candidates(
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, link TEXT UNIQUE,
      source TEXT, published TEXT, summary TEXT, found_at TEXT)""")
    c.execute("""CREATE TABLE IF NOT EXISTS readings(
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, time TEXT,
      chulucanas REAL, tambogrande REAL, sanchez_cerro REAL,
      source TEXT, link TEXT, UNIQUE(date,time,chulucanas,tambogrande,sanchez_cerro))""")
    c.commit(); return c

def clean(s):
    return re.sub(r"<[^>]+>"," ",s or "").replace("&nbsp;"," ").strip()
def rss_search(query):
    url="https://news.google.com/rss/search?"+urllib.parse.urlencode({"q":query,"hl":"es-419","gl":"PE","ceid":"PE:es-419"})
    req=urllib.request.Request(url,headers={"User-Agent":"Mozilla/5.0 AlertaRioPiura/1.0"})
    with urllib.request.urlopen(req,timeout=18) as r: raw=r.read()
    root=ET.fromstring(raw); out=[]
    for item in root.findall(".//item"):
        title=clean(item.findtext("title"))
        link=item.findtext("link") or ""
        desc=clean(item.findtext("description"))
        pub=item.findtext("pubDate") or ""
        source=item.findtext("source") or "Google News"
        out.append({"title":title,"link":link,"summary":desc,"published":pub,"source":source})
    return out

@app.get("/")
def home(): return FileResponse(BASE/"static"/"index.html")
@app.get("/api/readings")
def readings():
    c=db()
    if c.execute("SELECT COUNT(*) FROM readings").fetchone()[0]==0:
        for r in json.loads((BASE/"static"/"initial_data.json").read_text()):
            c.execute("INSERT OR IGNORE INTO readings(date,time,chulucanas,tambogrande,sanchez_cerro,source) VALUES(?,?,?,?,?,?)",(*r,"Histórico inicial recibido"))
        c.commit()
    rows=[dict(x) for x in c.execute("SELECT date,time,chulucanas,tambogrande,sanchez_cerro,source,link FROM readings ORDER BY date,time")]
    c.close(); return rows

@app.post("/api/update")
def update():
    c=db(); found=0; errors=[]
    for q in QUERIES:
        try:
            for item in rss_search(q):
                try:
                    cur=c.execute("INSERT OR IGNORE INTO candidates(title,link,source,published,summary,found_at) VALUES(?,?,?,?,?,?)",
                        (item["title"],item["link"],item["source"],item["published"],item["summary"],datetime.now(timezone.utc).isoformat()))
                    found += cur.rowcount
                except sqlite3.Error: pass
        except Exception as e: errors.append(str(e))
    c.commit()
    rows=[dict(x) for x in c.execute("SELECT id,title,link,source,published,summary FROM candidates ORDER BY id DESC LIMIT 30")]
    c.close()
    if not rows and errors: raise HTTPException(502,"No se pudo consultar Google News RSS: "+"; ".join(errors[:2]))
    return {"status":"ok","new_candidates":found,"candidates":rows,
            "message":f"Búsqueda terminada. {found} nuevos resultados guardados para revisión." if found else "Búsqueda terminada. No se encontraron resultados nuevos; revisa los resultados anteriores."}

@app.get("/api/candidates")
def candidates():
    c=db(); rows=[dict(x) for x in c.execute("SELECT id,title,link,source,published,summary FROM candidates ORDER BY id DESC LIMIT 50")]; c.close(); return rows

@app.post("/api/candidates/{candidate_id}/import")
def import_candidate(candidate_id:int):
    # No se autoinventa caudales desde titulares. Importación manual validada aún no está expuesta.
    raise HTTPException(400,"Este resultado requiere validación de estación, fecha, hora y caudal. No se importó ningún dato.")

@app.get("/health")
def health(): return {"ok":True}
