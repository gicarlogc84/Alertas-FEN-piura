import json, os, re, sqlite3, hmac, hashlib, time
from pathlib import Path
from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from fastapi import FastAPI, HTTPException, Request, Depends
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE = Path(__file__).resolve().parent.parent
DB = Path(os.environ.get("DB_PATH", str(BASE / "data.sqlite3")))
app = FastAPI(title="Alerta Río Piura")
app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")


ADMIN_USER = os.environ.get("ADMIN_USER", "admin")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
SESSION_SECRET = os.environ.get("SESSION_SECRET", "")
SESSION_SECONDS = 60 * 60 * 12

def make_session(username: str) -> str:
    issued = str(int(time.time()))
    payload = f"{username}:{issued}"
    signature = hmac.new(SESSION_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}:{signature}"

def valid_session(request: Request) -> bool:
    token = request.cookies.get("arp_admin_session", "")
    try:
        username, issued, signature = token.rsplit(":", 2)
        payload = f"{username}:{issued}"
        expected = hmac.new(SESSION_SECRET.encode(), payload.encode(), hashlib.sha256).hexdigest()
        age = int(time.time()) - int(issued)
        return (
            bool(SESSION_SECRET) and username == ADMIN_USER and
            0 <= age <= SESSION_SECONDS and
            hmac.compare_digest(signature, expected)
        )
    except Exception:
        return False

def require_admin(request: Request):
    if not valid_session(request):
        raise HTTPException(401, "Se requiere iniciar sesión como administrador.")

def db():
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB)
    c.row_factory = sqlite3.Row
    c.execute("""CREATE TABLE IF NOT EXISTS readings(
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, time TEXT NOT NULL,
      chulucanas REAL NOT NULL, tambogrande REAL NOT NULL, sanchez_cerro REAL NOT NULL,
      source TEXT, raw_text TEXT, created_at TEXT,
      UNIQUE(date,time,chulucanas,tambogrande,sanchez_cerro))""")
    c.execute("""CREATE TABLE IF NOT EXISTS inbox(
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, url TEXT, text TEXT,
      received_at TEXT, status TEXT DEFAULT 'pending')""")
    # Migrate databases created by the earlier prototype.
    cols = {row[1] for row in c.execute("PRAGMA table_info(readings)")}
    if "raw_text" not in cols:
        c.execute("ALTER TABLE readings ADD COLUMN raw_text TEXT")
    if "created_at" not in cols:
        c.execute("ALTER TABLE readings ADD COLUMN created_at TEXT")
    c.commit()
    return c

def seed(c):
    path = BASE / "static" / "initial_data.json"
    if path.exists():
        for r in json.loads(path.read_text(encoding="utf-8")):
            c.execute("""INSERT OR IGNORE INTO readings
              (date,time,chulucanas,tambogrande,sanchez_cerro,source,created_at)
              VALUES(?,?,?,?,?,?,?)""", (*r, "COER/PECHP · histórico recibido", datetime.now(timezone.utc).isoformat()))
        c.commit()

@app.get("/")
def home():
    return FileResponse(BASE / "static" / "index.html")

@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(BASE / "static" / "manifest.webmanifest", media_type="application/manifest+json")

@app.get("/sw.js")
def service_worker():
    return FileResponse(BASE / "static" / "sw.js", media_type="application/javascript")


class LoginIn(BaseModel):
    username: str
    password: str

@app.post("/api/login")
def login(item: LoginIn):
    if not ADMIN_PASSWORD or not SESSION_SECRET:
        raise HTTPException(503, "El acceso de administrador aún no está configurado en Render.")
    if not hmac.compare_digest(item.username, ADMIN_USER) or not hmac.compare_digest(item.password, ADMIN_PASSWORD):
        raise HTTPException(401, "Usuario o contraseña incorrectos.")
    response = __import__("fastapi").responses.JSONResponse({"ok": True, "role": "admin"})
    response.set_cookie(
        "arp_admin_session", make_session(item.username),
        httponly=True, secure=True, samesite="lax",
        max_age=SESSION_SECONDS, path="/"
    )
    return response

@app.get("/api/me")
def whoami(request: Request):
    return {"authenticated": valid_session(request), "role": "admin" if valid_session(request) else "viewer"}

@app.post("/api/logout")
def logout():
    response = __import__("fastapi").responses.JSONResponse({"ok": True})
    response.delete_cookie("arp_admin_session", path="/")
    return response

@app.get("/api/readings")
def get_readings():
    c = db(); seed(c)
    rows = [dict(x) for x in c.execute("SELECT * FROM readings ORDER BY date,time,id")]
    c.close()
    return rows

class ReadingIn(BaseModel):
    date: str
    time: str
    chulucanas: float = Field(ge=0)
    tambogrande: float = Field(ge=0)
    sanchez_cerro: float = Field(ge=0)
    source: str = "Ingreso manual"
    raw_text: str = ""

@app.post("/api/readings")
def add_reading(item: ReadingIn, request: Request):
    require_admin(request)
    try:
        datetime.strptime(item.date, "%Y-%m-%d")
        datetime.strptime(item.time, "%H:%M")
    except ValueError:
        raise HTTPException(400, "Fecha u hora inválida.")
    c = db(); seed(c)
    cur = c.execute("""INSERT OR IGNORE INTO readings
      (date,time,chulucanas,tambogrande,sanchez_cerro,source,raw_text,created_at)
      VALUES(?,?,?,?,?,?,?,?)""",
      (item.date,item.time,item.chulucanas,item.tambogrande,item.sanchez_cerro,
       item.source,item.raw_text,datetime.now(timezone.utc).isoformat()))
    c.commit()
    row = c.execute("""SELECT * FROM readings WHERE date=? AND time=?
      AND chulucanas=? AND tambogrande=? AND sanchez_cerro=?""",
      (item.date,item.time,item.chulucanas,item.tambogrande,item.sanchez_cerro)).fetchone()
    c.close()
    return {"status":"duplicate" if cur.rowcount == 0 else "saved", "reading":dict(row)}

def number_from_token(token):
    token = token.strip().replace("\u00a0", " ")
    token = re.sub(r"(?<=\d)\s+(?=\d)", "", token)
    # Correct common copied-post formatting: "2029 0." -> "2029.0".
    token = re.sub(r"^(\d{2,5})0\.$", r"\1.0", token)
    token = re.sub(r"^(\d{2,5})0$", r"\1.0", token)
    token = re.sub(r"^(\d{2,5})\.$", r"\1.0", token)
    token = token.replace(",", ".")
    if token.count(".") > 1:
        parts = token.split(".")
        token = "".join(parts[:-1]) + "." + parts[-1]
    return float(token)

def parse_report(raw):
    text = (raw or "").replace("\r", "\n")
    # HTML-encoded whitespace often arrives from social networks.
    text = text.replace("&#x20;", " ").replace("&nbsp;", " ")
    date_match = re.search(r"(?:D[ií]a|Fecha)\s*:\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4}|\d{4}-\d{2}-\d{2})", text, re.I)
    if not date_match:
        date_match = re.search(r"\b(\d{1,2}[/-]\d{1,2}[/-]\d{4})\b", text)
    time_match = re.search(r"(?:Hora)\s*:\s*(\d{1,2})\s*:\s*(\d{2})", text, re.I)
    if not time_match:
        time_match = re.search(r"\b(\d{1,2})\s*:\s*(\d{2})\s*(?:hrs?|horas?)?\b", text, re.I)
    parsed_date = None
    if date_match:
        d = date_match.group(1)
        try:
            parsed_date = datetime.strptime(d, "%Y-%m-%d") if "-" in d and len(d.split("-")[0]) == 4 else datetime.strptime(d, "%d/%m/%Y" if "/" in d else "%d-%m-%Y")
        except ValueError:
            parsed_date = None
    parsed_time = None
    if time_match:
        hh, mm = int(time_match.group(1)), int(time_match.group(2))
        if hh == 24 and mm == 0:
            parsed_time = "00:00"
            if parsed_date: parsed_date += timedelta(days=1)
        elif 0 <= hh <= 23 and 0 <= mm <= 59:
            parsed_time = f"{hh:02d}:{mm:02d}"

    stations = {
        "chulucanas": r"(?:Chulucanas|Puente\s+Ñ[aá]cara|Puente\s+Nacara)",
        "tambogrande": r"Tambogrande",
        "sanchez_cerro": r"(?:Puente\s+)?S[aá]nchez\s+Cerro(?:\s*[-–]\s*Ejidos)?"
    }
    values = {}
    lines = text.splitlines()
    for key, alias in stations.items():
        for line in lines:
            m = re.search(alias + r"\s*:\s*([0-9][0-9.,\s]*?)\s*m\s*(?:3|³)\s*/?\s*s", line, re.I)
            if m:
                try:
                    values[key] = number_from_token(m.group(1))
                    break
                except Exception:
                    pass
        if key not in values:
            m = re.search(alias + r"\s*:\s*([0-9][0-9.,\s]*)", text, re.I)
            if m:
                token = re.split(r"\s*(?:⬇|⬆|🟰|🔴|🟠|🟡)", m.group(1))[0]
                token = re.split(r"\s{2,}", token)[0]
                try: values[key] = number_from_token(token)
                except Exception: pass

    missing = []
    if not parsed_date: missing.append("fecha")
    if not parsed_time: missing.append("hora")
    for k in stations:
        if k not in values: missing.append(k)
    return {
      "date": parsed_date.strftime("%Y-%m-%d") if parsed_date else None,
      "time": parsed_time,
      "chulucanas": values.get("chulucanas"),
      "tambogrande": values.get("tambogrande"),
      "sanchez_cerro": values.get("sanchez_cerro"),
      "missing": missing,
      "complete": len(missing) == 0
    }

class ParseIn(BaseModel):
    text: str

@app.post("/api/parse")
def parse_text(item: ParseIn, request: Request):
    require_admin(request)
    if not item.text.strip(): raise HTTPException(400, "Pega primero el texto del reporte.")
    return parse_report(item.text)

@app.post("/api/ingest")
def ingest(item: ParseIn, request: Request):
    require_admin(request)
    parsed = parse_report(item.text)
    if not parsed["complete"]:
        raise HTTPException(422, detail={"message":"No se identificaron todos los datos necesarios. Completa o corrige los campos manualmente.","parsed":parsed})
    reading = ReadingIn(**{k:parsed[k] for k in ["date","time","chulucanas","tambogrande","sanchez_cerro"]}, source="Reporte compartido/pegado", raw_text=item.text)
    return add_reading(reading, request)

@app.post("/share")
async def share_target(request: Request):
    require_admin(request)
    # Android Chrome Web Share Target posts title/text/url as multipart form data.
    form = await request.form()
    title = str(form.get("title") or "Reporte compartido")
    text = str(form.get("text") or "")
    url = str(form.get("url") or "")
    combined = "\n".join(x for x in [title, text, url] if x)
    c = db()
    cur = c.execute("INSERT INTO inbox(title,url,text,received_at,status) VALUES(?,?,?,?,?)",
      (title,url,combined,datetime.now(timezone.utc).isoformat(),"pending"))
    inbox_id = cur.lastrowid
    c.commit(); c.close()
    return RedirectResponse(url=f"/?shared={inbox_id}", status_code=303)

@app.get("/api/inbox/{inbox_id}")
def get_inbox(inbox_id: int, request: Request):
    require_admin(request)
    c = db()
    row = c.execute("SELECT * FROM inbox WHERE id=?", (inbox_id,)).fetchone()
    c.close()
    if not row: raise HTTPException(404, "No se encontró el contenido compartido.")
    return dict(row)

@app.get("/health")
def health():
    return {"ok": True}
