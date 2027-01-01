# Alerta Río Piura — versión online

## Qué hace
- El histórico inicial está incluido y se conserva en SQLite.
- El botón **Buscar nuevos reportes** consulta Google News RSS con búsquedas sobre COER Piura, PECHP y estaciones del río Piura.
- Los resultados se guardan como candidatos y se muestran con título, fuente, fecha y enlace.
- No se incorporan caudales automáticamente a partir de un titular: antes hay que verificar estación, fecha, hora y cifra para no contaminar la serie.

## Publicación
1. Crear una cuenta en https://render.com (plan que permita disco persistente).
2. Subir esta carpeta a un repositorio GitHub.
3. En Render: New + > Blueprint y seleccionar el repositorio.
4. Render leerá `render.yaml`, instalará dependencias y publicará el sitio con HTTPS.
5. Abrir la URL `https://...onrender.com` desde el celular. Ya no abrir `index.html` desde Descargas.

## Prueba local en PC
`pip install -r requirements.txt`
`uvicorn app.main:app --host 0.0.0.0 --port 8000`
Abrir `http://localhost:8000`.

## Limitaciones honestas
- Google News RSS indexa publicaciones públicas; no garantiza incluir todos los posts de Facebook, WhatsApp ni todos los comunicados del COER.
- La búsqueda depende de la disponibilidad de Google News RSS y de la conectividad del hosting.
- La base SQLite debe residir en el disco persistente del hosting.
