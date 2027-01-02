# Alerta Río Piura v2

## Tres formas de ingresar reportes
1. Ingreso manual: fecha, hora y caudal de las tres estaciones.
2. Compartir desde Android: instalar la PWA desde Chrome; Web Share Target recibe título, texto y/o URL de la publicación.
3. Copiar y pegar: el parser reconoce fecha, hora, Chulucanas, Tambogrande y Sánchez Cerro; los datos se muestran para revisión y confirmación.

Todos los caminos requieren confirmar los datos antes de guardarlos en el histórico.

## Publicación en Render
El `render.yaml` solicita el plan Free y no monta disco de pago. En Render, sincroniza el Blueprint o realiza un nuevo deploy después de subir los cambios a GitHub.

## Limitación de almacenamiento
El plan gratuito de Render puede suspender el servicio y su sistema de archivos es efímero. Los registros incluidos en `static/initial_data.json` se vuelven a cargar, pero las nuevas mediciones manuales/compartidas podrían perderse al reiniciar. Para conservar permanentemente los nuevos reportes se debe conectar una base de datos externa persistente.

## Compartir desde Android
Abre la web en Chrome, menú ⋮ > Instalar aplicación / Añadir a pantalla principal. La compatibilidad del destino de compartir depende del navegador y de la aplicación de origen. Si una red social comparte solo la URL, copia y pega el texto del post en la web.


## Acceso y permisos

La web es de consulta pública. Solo el administrador puede registrar mediciones, pegar/interpretar comunicados o recibir publicaciones compartidas.

En Render → servicio `alerta-rio-piura` → Environment, configura estas variables:

- `ADMIN_USER`: usuario administrador (por ejemplo, `admin`).
- `ADMIN_PASSWORD`: contraseña larga y exclusiva.
- `SESSION_SECRET`: cadena aleatoria larga para firmar sesiones.

No pongas estas claves en GitHub ni dentro de `static/index.html`. Si falta alguna variable, el inicio de sesión no estará habilitado. Las rutas de escritura están protegidas en el backend, además de ocultarse los controles en la pantalla de visitantes.
