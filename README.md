# Alerta Río Piura — v3 para Cloudflare Pages

Esta versión sustituye el backend Python/FastAPI de Render por Cloudflare Pages Functions (JavaScript) y la base local SQLite por Cloudflare D1. Conserva el diseño, las tres estaciones del río Piura, histórico, gráficos, ingreso manual, interpretación de texto, sesión de administrador y PWA. Se incluyen las 32 mediciones originales (29/12/2026–02/01/2027); no se ha certificado independientemente cada dato. Contrastar con los reportes oficiales.

La consulta es pública. El alta de mediciones, la interpretación de comunicados y la bandeja compartida requieren sesión de administrador validada en el servidor. No se hace extracción automática de redes sociales. No es un sistema oficial de alerta ni reemplaza a autoridades de gestión del riesgo.

## 1. Antes de sustituir Render: respaldar mediciones

**No apagues Render ni borres el repositorio hasta comprobar la nueva aplicación.**

Si ingresaste mediciones posteriores al ZIP, desde el servicio Render aún activo abre la URL de tu aplicación seguida de `/api/readings`. Guarda la respuesta JSON como `render-backup.json` en tu computadora. Ese archivo puede contener texto de reportes; no lo subas al repositorio público.

Las 32 mediciones iniciales se cargarán mediante la migración SQL incluida; cualquier medición posterior no está en el ZIP original y deberá importarse desde el respaldo.

## 2. Subir este proyecto a GitHub

1. Descomprime este ZIP en una carpeta.
2. Sube las carpetas y archivos **de dentro** de la carpeta (no la carpeta contenedora) a la raíz de un repositorio de GitHub.
3. Recomendación: crea un repositorio nuevo o una rama de migración para no alterar la versión Render mientras pruebas.
4. Si reemplazas la rama existente, retira los antiguos `app/`, `static/`, `render.yaml` y `requirements.txt`; en esta versión la web está en `public/`.
5. Los archivos `README.md`, `package.json`, `functions/`, `lib/`, `migrations/`, `public/` deben quedar en la raíz del repositorio.

No necesitas un servidor Python, un puerto, `pip` ni `uvicorn`.

## 3. Crear la base D1 en Cloudflare

En https://dash.cloudflare.com/:

1. Entra a **Storage & Databases → D1 SQL Database** (el menú puede variar según la interfaz).
2. Crea una base llamada `alerta-rio-piura-db`.
3. Abre la base y su pestaña **Console**.
4. Abre localmente `migrations/0001_schema.sql`. Copia y ejecuta las tres instrucciones CREATE TABLE, de una en una si la consola no acepta varias.
5. Abre `migrations/0002_seed.sql`. Copia y ejecuta su única instrucción INSERT.
6. Comprueba que se cargaron las 32 mediciones ejecutando:

```sql
SELECT COUNT(*) AS mediciones FROM readings;
```

Los scripts son idempotentes respecto de las mediciones: puedes volver a ejecutarlos sin duplicar una lectura idéntica ni eliminar la base.

### Si tienes mediciones nuevas de Render

Con Node.js 22 o posterior instalado, desde la carpeta del proyecto ejecuta:

```bash
node scripts/convert-render-backup.mjs render-backup.json > render-import.sql
```

Copia las instrucciones SQL generadas a la consola D1 o, para muchas filas, usa Wrangler:

```bash
npx wrangler login
npx wrangler d1 execute alerta-rio-piura-db --remote --file=render-import.sql
```

Revisa en D1 el total y el último registro. El importador conserva las mediciones y textos que estuvieran presentes en el JSON exportado; no importa sesiones ni bandejas antiguas. No publiques el respaldo ni el SQL generado, porque puede contener textos compartidos.

## 4. Crear el proyecto de Cloudflare Pages

1. Abre **Workers & Pages → Create application**.
2. Elige la opción de **Pages** (Continue to Pages / Get started); no el flujo de creación de un Worker independiente.
3. Elige **Import an existing Git repository**, autoriza acceso a GitHub y selecciona el repositorio de la versión Cloudflare.
4. Configura el despliegue exactamente así:

| Campo | Valor |
|---|---|
| Project name | alerta-rio-piura (o nombre disponible) |
| Production branch | main (o la rama en la que subiste esta versión) |
| Framework preset | None |
| Build command | exit 0 |
| Build output directory | public |
| Root directory | vacío / raíz del repositorio |

5. Despliega el sitio. Cloudflare generará una URL HTTPS con dominio `pages.dev`. El nombre real dependerá de su disponibilidad. La página inicial podría mostrar un error de base de datos hasta completar los bindings del siguiente paso.

**Importante:** no uses únicamente el modo de arrastrar archivos estáticos; esta aplicación necesita Pages Functions para las API. Vincular GitHub permite actualizar el despliegue con cada commit en la rama de producción.

## 5. Vincular D1 y configurar administrador

En **Workers & Pages → tu proyecto Pages → Settings**:

- **Bindings → Add → D1 database**.
- Variable name: exactamente `DB` (mayúsculas).
- D1 database: selecciona `alerta-rio-piura-db`.
- Guarda en el entorno **Production**.
- En **Variables and Secrets → Add**:

| Nombre | Tipo | Valor |
|---|---|---|
| ADMIN_USER | Variable de texto | Tu nombre de usuario, por ejemplo admin |
| ADMIN_PASSWORD | Secret / Encrypt | Contraseña única, de 12 caracteres o más |
| SESSION_SECRET | Secret / Encrypt | Cadena aleatoria de 32 caracteres o más; distinta de la contraseña |

Genera el secreto con un gestor de contraseñas o, en una terminal con Node.js:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

No copies las claves al HTML ni a GitHub. El inicio de sesión permanece deshabilitado si las variables faltan o no alcanzan la longitud mínima.

Vuelve a desplegar después de añadir los bindings y secretos (Deployments → Retry deployment, o nuevo commit).

**Previews:** configura una base D1 separada si necesitas probar ramas de vista previa. No permitas que una rama de pruebas escriba en la base de producción. No se incluyen claves ni ID de base en los archivos del repositorio.

## 6. Validar la publicación

Abre la URL que Cloudflare asignó al proyecto:

- `/health`: debe devolver JSON con `ok: true`, `database: "ready"`, `readings: 32` (o más si importaste datos) y `admin_configured: true`.
- `/api/readings`: debe mostrar las lecturas iniciales (sin el texto interno de los reportes).
- `/`: deben aparecer el tablero y el histórico sin iniciar sesión.
- Prueba **Acceso administrador** con tus credenciales.
- Prueba pegar un reporte que ya esté en el historial, confirma los campos y comprueba que se detecte como duplicado.
- Cierra sesión y confirma que no aparezcan los formularios ni la bandeja.
- En Android, instala de nuevo la PWA desde la nueva URL, inicia sesión y prueba Compartir. Si la aplicación de origen comparte solo el enlace o Android no envía la sesión, copia y pega el texto. No se puede garantizar la compatibilidad de Share Target en todos los dispositivos.

Cuando esté validada, puedes dejar de utilizar Render, siempre después de comprobar que todos los datos necesarios se han migrado. Si tenías la PWA de Render instalada, desinstálala para evitar consultar la versión antigua.

## 7. Cómo funciona

```
Visita pública / administrador
            |
            v
Cloudflare Pages  (public/ — HTML + PWA)
            |
            v
Pages Functions   (functions/ — API HTTPS)
            |
            v
D1 SQL Database   (binding DB — datos persistentes)
```

- Las rutas estáticas no ejecutan Functions gracias a `public/_routes.json`.
- Las solicitudes a la API siempre consultan datos actuales; no se almacenan respuestas de API ni sesiones en el caché de la PWA.
- Los campos numéricos vacíos no se transforman silenciosamente en cero.
- El parser corrige formatos habituales como `1166 0` y `1734. 0`; un entero como `1600` no se recorta. Siempre revisar los valores contra la publicación.
- La sesión utiliza una cookie HttpOnly, Secure y SameSite=Lax, firmada con SESSION_SECRET, con vencimiento de 12 horas; los intentos repetidos de login se limitan por IP anonimizada. Cambiar SESSION_SECRET invalida las sesiones previas.
- Cada lectura idéntica (fecha, hora y los tres caudales) se registra una sola vez. Se conserva el comportamiento original respecto de lecturas diferentes en la misma fecha/hora; revisarlas para evitar contradicciones.
- La API pública no expone el texto almacenado de los reportes ni la bandeja del administrador.
- Los datos históricos no se vuelven a generar en cada lectura; permanecen en D1 aun si el sitio se despliega nuevamente. Haz respaldos periódicos; persistencia no equivale a respaldo.
- La operación se espera compatible con el plan Free para un volumen moderado de visitas. Cloudflare aplica límites a Functions y D1. Con un histórico creciente, cada carga consulta todas las mediciones; para una audiencia grande conviene paginar o almacenar resúmenes en caché. Revisa el consumo en el panel de Cloudflare.

## Pruebas y limitaciones

```bash
npm test
```

Las pruebas incluidas emplean Node.js 24 y SQLite local como simulación de la interfaz D1. Comprueban migración, parser, sesiones, lectura pública, autenticación de escritura, validación, duplicados, share target en HTTP y limitación de login. Se necesita realizar también la prueba real en Cloudflare D1 y Android después de configurar la cuenta. No se ha desplegado en tu cuenta desde este paquete.

Documentación oficial:
- Pages con GitHub: https://developers.cloudflare.com/pages/get-started/git-integration/
- Bindings y secretos: https://developers.cloudflare.com/pages/functions/bindings/
- D1: https://developers.cloudflare.com/d1/get-started/
- Importación/exportación: https://developers.cloudflare.com/d1/best-practices/import-export-data/
- Cuotas de D1: https://developers.cloudflare.com/d1/platform/pricing/
