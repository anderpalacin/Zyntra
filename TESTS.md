# Pruebas de Zyntra

**Fecha:** 5 de noviembre de 2026
**Entorno:** toda la app levantada con `docker compose up --build` (en `src/`), Windows 11, PowerShell 5.1.
**URL base:** `http://localhost:8080/api` (nginx del frontend → gateway → microservicios).

> El gateway no se publica en el host; dentro de Docker se entra siempre por el puerto 8080.

## Tests automáticos (7 de diciembre de 2026)

Además de las pruebas manuales de abajo, hay tres baterías que se ejecutan sin Docker, sin base de datos y sin red,
en menos de un segundo cada una:

```powershell
# Event Service (Python): mapeo de Ticketmaster, conciertos repetidos entre fuentes y recomendaciones
cd src/event-service
.venv\Scripts\python -m pip install -r requirements-dev.txt   # solo la primera vez
.venv\Scripts\python -m pytest -q

# User Service (Node): registro, login, bloqueo por cuenta y tokens
cd src/user-service
npm test
```

| Batería | Archivo | Qué comprueba | Resultado |
|---------|---------|---------------|-----------|
| pytest | `tests/test_ticketmaster.py` | Evento completo → fila de la tabla; hora UTC o local de Madrid; eventos sin fecha o ciudad descartados; campos opcionales a `None`; coordenadas no válidas; textos recortados; género (`Rock / Indie Rock`, sin `Undefined`/`Other`); imagen 16:9 más ancha; parámetros de la petición y sin repetidos (`httpx.get` simulado) | 17 ✅ |
| pytest | `tests/test_events_logic.py` | `merge_events` (mismo concierto en Ticketmaster y Kulturklik), perfil de gustos y puntuación de recomendaciones (artista > género > ciudad, artista en el título de Kulturklik, nada en común → no se recomienda) | 7 ✅ |
| pytest | `tests/test_retry.py` | Reintentos de MusicBrainz y setlist.fm: 429 y 5xx (500, 502, 503, 504) y cortes de red se reintentan hasta 3 veces con espera creciente (0,5 s y 1 s) o la de `Retry-After` (máx. 3 s); 400/401/403 no se reintentan; 404 = sin resultados | 12 ✅ |
| node:test | `test/auth.test.js` | Registro (201, email en minúsculas, hash guardado, 409 repetido, 400 por campos, email, contraseña corta o > 72 bytes, tipos y JSON roto); login (token, mismo 401 para contraseña mala y email inexistente, bloqueo tras 5 fallos con `Retry-After`); tokens (válido, sin token, basura, caducado, `alg: none`, otra clave, versión de sesión antigua, cuenta borrada) | 15 ✅ |
| node:test | `frontend/test/calendar.test.mjs` | `.ics`: hora en UTC y 3 h de duración, 00:00 de Madrid = día completo (también al cambiar de año), horario de verano, escapado de `, ; \` y saltos de línea, líneas de máx. 75 bytes sin partir caracteres, varios conciertos en un calendario | 6 ✅ |

El User Service usa una tabla de usuarios en memoria en lugar de PostgreSQL (`pool.query` sustituido en el test).
Para comprobar que los tests detectan errores de verdad, se rompió el código a propósito (aceptar contraseñas de 3
caracteres, ignorar la versión de sesión del token, dejar pasar el género `Other`): fallaron las pruebas
correspondientes, y al restaurar el código volvieron a pasar todas.

## Resultados

| # | Prueba | Petición | Esperado | Obtenido | ✔ |
|---|--------|----------|----------|----------|---|
| 1a | Registro correcto | `POST /auth/register` (ander@test.com) | Token | `201 Created` + `token` + `user` | ✅ |
| 1b | Email repetido | Mismo `POST /auth/register` | `409 Conflict` | `409` — "Ese email ya está registrado" | ✅ |
| 2 | Contraseña corta | `POST /auth/register` con `password="123"` | `400 Bad Request` | `400` — "La contraseña debe tener al menos 8 caracteres" | ✅ |
| 3 | Login con contraseña incorrecta | `POST /auth/login` | `401 Unauthorized` | `401` — "Credenciales incorrectas" | ✅ |
| 4 | Favoritos sin token | `GET /users/me/favorites` sin cabecera | `401` | `401` — "Token requerido" | ✅ |
| 5a | Usuario A guarda un evento | `POST /users/me/favorites` `{event_id:1, status:"planned"}` | Favorito creado | `201` — evento 1 (Rosalía) con `status: planned` | ✅ |
| 5b | A ve su favorito | `GET /users/me/favorites` (token A) | 1 favorito | 1 favorito | ✅ |
| 5c | Usuario B se registra | `POST /auth/register` (segundo@test.com) | Token | `201` + `token` | ✅ |
| 5d | B no ve los favoritos de A | `GET /users/me/favorites` (token B) | Lista vacía | `[]` | ✅ |

### Pruebas extra

| Prueba | Esperado | Obtenido | ✔ |
|--------|----------|----------|---|
| Guardar un evento que no existe (`event_id: 999999`) | `404` | `404` — "Evento no encontrado" | ✅ |
| `status` no válido (`"loquesea"`) | `400` | `400` — "status debe ser uno de: saved, planned" | ✅ |
| Token falso (`Bearer abc.def.ghi`) | `401` | `401` — "Token inválido o caducado" | ✅ |
| Ticketmaster con clave falsa | Respuesta desde caché | Eventos con `"source": "cache"` | ✅ |
| `docker compose down -v` y volver a levantar | Arranca desde cero y funciona | Tablas recreadas, flujo completo OK | ✅ |

### Asistente con IA (19 de noviembre de 2026)

`POST /assistant` con `{message, previous?}`. Probado en modo básico (sin clave) y con Gemini y Claude simulados.

| Mensaje | Esperado | Obtenido | ✔ |
|---------|----------|----------|---|
| «algo de rock en Bilbao este mes» | Bilbao + Rock + 19–30 nov; sin resultados en esas fechas → relaja fechas | «No hay conciertos de rock en Bilbao del 19 al 30 de noviembre, pero estos son los próximos…» + 1 concierto (`relaxed: ["dates"]`) | ✅ |
| «rock en Madrid este fin de semana» | Madrid + Rock + vie–dom | 1 concierto el 22 nov | ✅ |
| «y en Barcelona?» con `previous` = la búsqueda anterior | Cambia solo la ciudad | Barcelona + Rock + 20–22 nov, 2 conciertos | ✅ |
| «jazz en diciembre» | Jazz + 1–31 dic | 2 conciertos | ✅ |
| «Pop concerts in Madrid next month» | Respuesta en inglés | «Done! I found 10 pop concerts in Madrid…» | ✅ |
| «hola» | Mensaje de ayuda, sin conciertos | Ayuda con un ejemplo, `events: []` | ✅ |
| `message` vacío | `422` | `422` | ✅ |
| Claude con clave falsa / rechazo | Cae al intérprete básico | `engine: "basic"`, respuesta correcta | ✅ |
| Gemini con clave falsa | Cae al intérprete básico | `400` de Google → `engine: "basic"`, respuesta correcta | ✅ |
| 21 preguntas en un minuto | `429` a partir de la 21.ª | `429` | ✅ |

### Filtros, rate limiting y login (5 de diciembre de 2026)

| Prueba | Esperado | Obtenido | ✔ |
|--------|----------|----------|---|
| `GET /events?city=Bilbao&date_from=2026-12-05&date_to=2026-12-07` | Solo conciertos de esos días | 10 conciertos, 0 fuera de rango | ✅ |
| `GET /events?city=Bilbao&q=<artista>` | Solo conciertos de ese artista | Todos coinciden en artista o título | ✅ |
| `date_from` posterior a `date_to` | `400` | `400` (la interfaz no lo permite: corrige «Hasta») | ✅ |
| Interfaz: filtros de artista y fechas en la portada | Visibles, cambian la lista y la URL | Campo artista (espera 400 ms al escribir), Desde/Hasta, atajos y «Clear filters» | ✅ |
| Tiempo de login: email inexistente vs contraseña incorrecta | Igual (no delata qué emails existen) | 71 ms vs 63 ms, ambos `401` «Credenciales incorrectas» (antes el inexistente respondía sin ejecutar bcrypt) | ✅ |
| 5 fallos con la misma cuenta y luego la contraseña buena | `429` (cuenta bloqueada 15 min) | `429` + `Retry-After: 900` | ✅ |
| Registro con contraseña de más de 72 bytes | `400` | `400` | ✅ |
| 11 logins fallidos desde la misma IP (emails distintos) | `429` en el gateway a partir del 11.º | `429` «Demasiados intentos de login fallidos…» + `Retry-After: 900` | ✅ |
| Cualquier petición a `/api` | Cabeceras `RateLimit-Limit` / `RateLimit-Remaining` | `RateLimit-Remaining` baja con cada petición | ✅ |

> Los contadores viven en memoria: `docker compose restart gateway user_service` los reinicia (útil tras probar los bloqueos).

### Mapa de la sala (5 de diciembre de 2026)

| Prueba | Esperado | Obtenido | ✔ |
|--------|----------|----------|---|
| Concierto de Ticketmaster | Coordenadas exactas de Ticketmaster, sin llamar a Nominatim | `precision: venue` (WiZink Center, Calle de Goya 123) | ✅ |
| «Bilboko Kafe Antzokia» (Kulturklik) | La sala, no el centro de Bilbao | Done Bikendi kalea 2, Bilbao | ✅ |
| «Teatro Principal de Donostia (Antzoki Zaharra)» | Encontrada por el nombre en euskera | Kale Nagusia 3, San Sebastián | ✅ |
| «Azkena», Bilbao (hay otro en Getxo) | El de Bilbao | Ibañez de Bilbao kalea 26, Bilbao | ✅ |
| «Plaza de la Constitución (Donostia)» | La plaza, no la ciudad entera | Plaza de la Constitución | ✅ |
| Sala «Por confirmar» | Zona de la ciudad, sin «cómo llegar» | `precision: city`, círculo sobre Bilbao + «Venue to be confirmed» | ✅ |
| 40 salas con más conciertos de Kulturklik | La mayoría exactas | 32 exactas, 8 muestran la ciudad (ningún punto equivocado visto) | ✅ |
| Segunda visita a la misma sala | Sin volver a llamar a Nominatim | Sale de `venue_locations` (~100 ms frente a 1–2 s la primera) | ✅ |
| Interfaz: detalle del evento | Mapa interactivo con chincheta y popup, zoom, enlace a OSM | Captura correcta; Leaflet en un chunk aparte que solo se descarga en el detalle | ✅ |

### Perfil y sesiones (5 de diciembre de 2026)

| Prueba | Esperado | Obtenido | ✔ |
|--------|----------|----------|---|
| `PATCH /users/me` con `"  Ander P.  "` | Nombre cambiado (sin espacios) + token nuevo | `200`, `Ander P.` | ✅ |
| Nombre vacío / de 101 caracteres | `400` | `400` / `400` | ✅ |
| Cambiar contraseña con la actual mal | `403` | `403` | ✅ |
| Contraseña nueva corta / igual a la actual | `400` | `400` / `400` | ✅ |
| Cambiar contraseña bien | `200` + token nuevo | `200` | ✅ |
| Tras cambiarla: token viejo, token de otro dispositivo, token nuevo | `401`, `401`, `200` | `401`, `401`, `200` | ✅ |
| Login con la contraseña vieja / la nueva | `401` / `200` | `401` / `200` | ✅ |
| `POST /users/me/logout-all` | Todos los tokens dejan de valer | `204`; los dos tokens activos → `401` | ✅ |
| Borrar cuenta sin contraseña / con una mala | `403` | `403` / `403` | ✅ |
| Borrar cuenta con la contraseña | Cuenta y favoritos borrados | `204`; su token → `401`; login → `401`; 0 favoritos huérfanos | ✅ |
| 6 intentos de cambiar la contraseña con la actual mal | Bloqueo por cuenta | `403` ×5 y luego `429` | ✅ |
| Interfaz `/profile` | Nombre, contraseña (con «mostrar»), sesiones y borrar cuenta con confirmación | Captura correcta; el nombre del menú enlaza al perfil | ✅ |

### Prueba visual

Web abierta en una ventana normal y otra de incógnito con dos cuentas distintas: cada una ve solo sus conciertos en **My concerts**.

## Cómo repetirlas

```powershell
$base = "http://localhost:8080/api"

# 1. Registro correcto y email repetido (la 2.ª vez → 409)
$u1 = @{name="Ander"; email="ander@test.com"; password="supersecret1"} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/auth/register" -ContentType "application/json" -Body $u1

# 2. Contraseña corta → 400
$bad = @{name="Test"; email="otro@test.com"; password="123"} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/auth/register" -ContentType "application/json" -Body $bad

# 3. Login con contraseña incorrecta → 401
$wrong = @{email="ander@test.com"; password="incorrecta123"} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType "application/json" -Body $wrong

# 4. Favoritos sin token → 401
Invoke-RestMethod -Uri "$base/users/me/favorites"

# 5. Dos usuarios, cada uno ve solo lo suyo
Invoke-RestMethod "$base/events" | Out-Null   # asegura que existen eventos
$loginA = @{email="ander@test.com"; password="supersecret1"} | ConvertTo-Json
$a = Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType "application/json" -Body $loginA
$hA = @{Authorization = "Bearer $($a.token)"}
$fav = @{event_id=1; status="planned"} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/users/me/favorites" -Headers $hA -ContentType "application/json" -Body $fav
Invoke-RestMethod -Uri "$base/users/me/favorites" -Headers $hA     # 1 favorito

$ub = @{name="Segundo"; email="segundo@test.com"; password="supersecret2"} | ConvertTo-Json
$b = Invoke-RestMethod -Method Post -Uri "$base/auth/register" -ContentType "application/json" -Body $ub
$hB = @{Authorization = "Bearer $($b.token)"}
Invoke-RestMethod -Uri "$base/users/me/favorites" -Headers $hB     # vacío

# 6. Filtros por fecha y artista
Invoke-RestMethod "$base/events?city=Bilbao&date_from=2026-12-05&date_to=2026-12-07"
Invoke-RestMethod "$base/events?city=Bilbao&q=rock"

# 7. Bloqueo por cuenta: 5 fallos y la 6.ª (aunque sea la buena) → 429
1..6 | ForEach-Object {
  try { Invoke-RestMethod -Method Post -Uri "$base/auth/login" -ContentType "application/json" -Body $wrong }
  catch { $_.Exception.Response.StatusCode.value__ }
}
```

> **Nota PowerShell 5.1:** una respuesta vacía (`[]`) se muestra como nada, y `@(...).Count` puede dar 1 en vez de 0. Para contar bien: `@(Invoke-RestMethod ... | ForEach-Object { $_ }).Count`.

## API de favoritos

| Método | Ruta | Cuerpo | Descripción |
|--------|------|--------|-------------|
| `GET` | `/users/me/favorites` | — | Lista los favoritos del usuario |
| `POST` | `/users/me/favorites` | `{event_id, status?}` | Añade (o actualiza) un favorito. `status`: `saved` (por defecto) o `planned` (en la agenda) |
| `PATCH` | `/users/me/favorites/:eventId` | `{status}` | Cambia el estado |
| `DELETE` | `/users/me/favorites/:eventId` | — | Quita el favorito |
