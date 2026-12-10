# Zyntra

Zyntra es una aplicación web para buscar conciertos en España, guardarlos y llevar una agenda con los que quieres ir. Los datos vienen de la API de Ticketmaster y de la agenda cultural del Gobierno Vasco (Kulturklik). La aplicación está hecha con microservicios y se levanta entera con Docker Compose.

Las instrucciones de instalación y ejecución están en [src/README.md](src/README.md) (en inglés). Aquí explico qué hace la aplicación y cómo funciona por dentro.

## Funcionalidades

- Buscar conciertos por ciudad, con imagen y enlace para comprar entradas.
- Filtrar por artista y por fechas (desde/hasta, o atajos como "este finde", "próximos 7 días", "este mes" o "mes que viene"). Los filtros se guardan en la URL, así que se puede compartir una búsqueda y el botón de atrás funciona bien.
- Registro e inicio de sesión con JWT. Desde el perfil se puede cambiar el nombre y la contraseña, cerrar sesión en todos los dispositivos y borrar la cuenta.
- Guardar conciertos en favoritos y pasarlos a la agenda personal (My concerts).
- Recomendaciones de conciertos parecidos a los que tienes guardados.
- Conciertos de Bilbao y Euskadi: además de Ticketmaster se usa Kulturklik, quitando los conciertos que salen repetidos en las dos fuentes. La portada tiene un buscador de ciudades (por defecto Bilbao) y otro de artistas.
- Página de artista: buscas un grupo y ves sus próximas fechas y los conciertos que ha dado en tu ciudad, con los setlists y las canciones que más ha tocado.
- Asistente (Zyn): le escribes algo como "algo de rock en Bilbao este mes" y te devuelve conciertos. La frase la interpreta un LLM (Gemini o Claude).
- Mapa de la sala en el detalle de cada concierto, hecho con Leaflet y OpenStreetMap, con un enlace para ver cómo llegar.
- Caché: si Ticketmaster no responde se muestran los últimos datos guardados.
- Seguridad: límite de peticiones en el gateway y login protegido contra fuerza bruta y enumeración de usuarios (más abajo está explicado).

## Arquitectura

```
Navegador
   |
frontend (nginx, :8080)          React + TypeScript + Vite
   |  /api/*
gateway (:3000)                  Node.js + Express
   |-- /api/assistant  -> assistant_service (:8001)  FastAPI  -> Gemini / Claude
   |-- /api/events     -> event_service (:8000)      FastAPI  -> Ticketmaster, Kulturklik,
   |                                                             MusicBrainz, setlist.fm, Nominatim
   |                                                          -> events_db (PostgreSQL)
   |-- /api/auth, /api/users -> user_service (:4000) Express  -> users_db (PostgreSQL)
```

El assistant_service y el user_service también llaman al event_service cuando necesitan buscar conciertos.

| Servicio | Tecnología | Qué hace |
|----------|-----------|----------|
| frontend | React 18, TypeScript, Vite, nginx | La interfaz. nginx sirve la app y manda las rutas `/api` al gateway |
| gateway | Node.js, Express, http-proxy-middleware | Punto de entrada único a la API |
| event_service | Python, FastAPI, SQLAlchemy | Conciertos, integración con Ticketmaster y Kulturklik, artistas y caché |
| user_service | Node.js, Express, bcrypt, JWT | Usuarios, login y favoritos |
| assistant_service | Python, FastAPI, SDK de Gemini y de Anthropic | El asistente: el LLM saca los filtros de la frase y busca en el event_service |
| events_db / users_db | PostgreSQL 16 | Una base de datos para cada servicio |

## Cómo arrancarlo

Lo explico con más detalle en [src/README.md](src/README.md). Resumido:

Hace falta Docker Desktop. Las claves de APIs son opcionales:

- Ticketmaster: se saca en [developer.ticketmaster.com](https://developer.ticketmaster.com/) (la Consumer Key). Sin ella la app usa datos de demo.
- Gemini ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)) o Claude ([platform.claude.com](https://platform.claude.com/)) para el asistente. Sin ninguna, el asistente usa un intérprete de reglas más simple.

Primero se copia `src/.env.example` a `src/.env` y se rellena. Lo único obligatorio es `JWT_SECRET`:

```env
TICKETMASTER_API_KEY=tu_consumer_key
JWT_SECRET=una_cadena_larga_y_aleatoria
GEMINI_API_KEY=tu_clave_de_gemini   # o ANTHROPIC_API_KEY=tu_clave_de_claude
```

Para generar el `JWT_SECRET` se puede usar:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Y luego:

```bash
cd src
docker compose up --build
```

La app queda en http://localhost:8080.

Otros comandos útiles:

| Comando | Para qué |
|---------|----------|
| `docker compose up --build -d` | Arrancar en segundo plano |
| `docker compose ps` | Ver el estado de los contenedores |
| `docker compose logs -f event_service` | Ver los logs de un servicio |
| `docker compose down` | Parar todo (los datos se mantienen) |
| `docker compose down -v` | Parar y borrar las bases de datos |

### Sin Docker

Se pueden levantar solo las bases de datos con Docker (`docker compose up -d events_db users_db`) y cada servicio en una terminal:

```bash
# Event Service (http://localhost:8000/docs)
cd src/event-service
python -m venv .venv
.venv\Scripts\activate            # en Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000

# Assistant Service (http://localhost:8001/docs)
cd src/assistant-service
python -m venv .venv && .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8001

# User Service
cd src/user-service && npm install && npm start

# Gateway
cd src/gateway && npm install && npm start

# Frontend (http://localhost:5173)
cd src/frontend && npm install && npm run dev
```

### Variables de entorno

| Servicio | Variable | Valor por defecto |
|----------|----------|-------------------|
| event-service | `DATABASE_URL` | `postgresql://zyntra:zyntra@localhost:5433/events` |
| event-service | `TICKETMASTER_API_KEY` | vacía (modo demo) |
| event-service | `TICKETMASTER_COUNTRY` | `ES` |
| event-service | `SETLISTFM_API_KEY` | vacía (sin historial de artistas) |
| event-service | `MUSICBRAINZ_USER_AGENT` | `Zyntra/0.2 (concert discovery demo)` |
| event-service | `NOMINATIM_USER_AGENT` | el mismo que el de MusicBrainz |
| event-service | `DEFAULT_CITY` | `Bilbao` |
| event-service | `KULTURKLIK` | `on` (`off` para desactivarlo) |
| event-service | `KULTURKLIK_SYNC_HOURS` | `6` |
| user-service | `DATABASE_URL` | `postgresql://zyntra:zyntra@localhost:5434/users` |
| user-service | `JWT_SECRET` | obligatoria |
| user-service | `EVENT_SERVICE_URL` | `http://127.0.0.1:8000` |
| user-service | `LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES` | 5 fallos seguidos bloquean la cuenta 15 min |
| assistant-service | `GEMINI_API_KEY` | vacía (si tampoco hay de Claude, intérprete básico) |
| assistant-service | `GEMINI_MODEL` | `gemini-flash-lite-latest` |
| assistant-service | `ANTHROPIC_API_KEY` | vacía |
| assistant-service | `ASSISTANT_MODEL` (Claude) | `claude-opus-5-5` |
| assistant-service | `EVENT_SERVICE_URL` | `http://127.0.0.1:8000` |
| assistant-service | `ASSISTANT_RATE_LIMIT` | 20 preguntas por minuto y por IP |
| gateway | `PORT` | `3000` |
| gateway | `RATE_LIMIT_PER_MINUTE` | 300 peticiones por minuto y por IP |
| gateway | `LOGIN_MAX_FAILURES` | 10 logins fallidos por IP cada 15 min |
| gateway | `REGISTER_MAX_PER_HOUR` | 10 registros por IP y hora |
| gateway | `EVENT_SERVICE_URL` / `USER_SERVICE_URL` / `ASSISTANT_SERVICE_URL` | `http://127.0.0.1:8000` / `:4000` / `:8001` |
| frontend | `GATEWAY_URL` | `http://localhost:3000` |

## API

Todas las rutas pasan por el gateway con el prefijo `/api`. Las que tienen "Sí" en la columna Auth necesitan la cabecera `Authorization: Bearer <token>`.

| Método | Ruta | Auth | Descripción |
|--------|------|------|-------------|
| GET | `/api/events?city=&q=&genre=&date_from=&date_to=&limit=&offset=` | No | Lista de conciertos (fechas en formato `YYYY-MM-DD`, incluidas) |
| GET | `/api/events/:id` | No | Detalle de un concierto |
| GET | `/api/events/:id/location` | No | Coordenadas de la sala para el mapa: `{latitude, longitude, precision, venue, city, address}` |
| GET | `/api/events/cities?q=` | No | Ciudades con conciertos próximos y cuántos tiene cada una |
| GET | `/api/artists/search?q=` | No | Artistas que encuentra MusicBrainz |
| GET | `/api/artists/:mbid?city=Bilbao` | No | Datos del artista, próximos conciertos e historial en la ciudad |
| POST | `/api/auth/register` | No | Registro `{name, email, password}`, devuelve `{token, user}` |
| POST | `/api/auth/login` | No | Login `{email, password}`, devuelve `{token, user}` |
| GET | `/api/users/me` | Sí | Perfil del usuario |
| PATCH | `/api/users/me` | Sí | Cambiar el nombre `{name}` |
| PUT | `/api/users/me/password` | Sí | Cambiar la contraseña `{current_password, new_password}`. Cierra las demás sesiones |
| POST | `/api/users/me/logout-all` | Sí | Cerrar sesión en todos los dispositivos |
| DELETE | `/api/users/me` | Sí | Borrar la cuenta y sus favoritos `{password}` |
| GET | `/api/users/me/favorites` | Sí | Favoritos del usuario |
| POST | `/api/users/me/favorites` | Sí | Añadir favorito `{event_id, status?}` (`saved` o `planned`) |
| PATCH | `/api/users/me/favorites/:eventId` | Sí | Cambiar el estado `{status}` |
| DELETE | `/api/users/me/favorites/:eventId` | Sí | Quitar de favoritos |
| GET | `/api/users/me/recommendations?limit=` | Sí | Conciertos recomendados según los guardados |
| POST | `/api/assistant` | No | Asistente `{message, previous?, history?}`, devuelve `{reply, filters, relaxed, events, engine}` |

## Conciertos de Bilbao y Euskadi (Kulturklik)

Ticketmaster casi no tiene conciertos de Bilbao porque la mayoría de salas venden con otras ticketeras. Por eso el event_service también descarga [Kulturklik](https://www.kulturklik.euskadi.eus/), la agenda cultural abierta del Gobierno Vasco (`api.euskadi.eus/culture/events/v1.0`, no necesita clave). Salen unos 1.200 conciertos próximos, unos 340 en Bilbao (Kafe Antzokia, Euskalduna, Bilborock, Santana 27...).

- Se descargan al arrancar y luego cada 6 horas (`KULTURKLIK_SYNC_HOURS`), y se guardan en la base de datos con `source = "kulturklik"`. No se borran filas porque los favoritos guardan el id del concierto.
- `/events` junta los de Ticketmaster y Kulturklik ordenados por fecha. Si el mismo concierto viene de las dos fuentes (mismo día, misma ciudad y nombre parecido) se queda el de Ticketmaster, que tiene imagen y género.
- Las ciudades se pueden buscar sin tildes y en euskera: Bilbo, Donostia, Gasteiz, Iruña.
- Kulturklik no trae el género, así que si buscas por estilo (por ejemplo rock) solo salen los de Ticketmaster.

## Mapa de la sala

En el detalle de cada concierto hay un mapa de la sala hecho con Leaflet y los mapas de OpenStreetMap, que no necesitan clave. Leaflet solo se carga cuando abres un concierto, para que la portada no tarde más.

Las coordenadas (`GET /events/:id/location`) salen de aquí:

1. Ticketmaster ya da la posición de la sala, así que se guarda junto al concierto.
2. Kulturklik solo da la del municipio. En ese caso busco la sala en Nominatim (el buscador de OpenStreetMap) limitando la búsqueda a la zona del municipio. Pruebo varias versiones del nombre, por ejemplo "Bilboko Kafe Antzokia" se busca también como "Kafe Antzokia" y "Santana 27 - Fever" como "Santana 27". Solo acepto resultados del mismo municipio, porque por ejemplo hay un Azkena en Getxo y otro en Bilbao.
3. Cada sala se busca una sola vez y se guarda en la tabla `venue_locations`, aunque no se encuentre. Así se cumple la política de uso de Nominatim (1 petición por segundo y guardar los resultados).
4. Si no se encuentra la sala, el mapa muestra la ciudad y lo indica.

Probándolo con las 40 salas con más conciertos de Kulturklik, 32 se encuentran exactas y 8 se quedan en la ciudad.

## Artistas

En la página de artistas buscas un grupo y eliges el que es. La ciudad por defecto es Bilbao, pero se puede cambiar.

1. MusicBrainz busca el artista y devuelve varios candidatos con información para distinguirlos (país, tipo, años...). Por ejemplo "IZAL" (el grupo) y "Mikel Izal Luzuriaga" (solista). Su identificador (MBID) es lo que uso para unir las tres fuentes.
2. Ticketmaster da los próximos conciertos. Busco el artista cuyo enlace a MusicBrainz tenga el mismo MBID (si no lo tiene, por nombre exacto) y separo los de la ciudad elegida del resto de la gira.
3. setlist.fm da los conciertos pasados en esa ciudad, con su setlist, la primera y última vez que tocó allí y las canciones que más ha tocado. Hace falta una clave en `SETLISTFM_API_KEY` ([setlist.fm/settings/api](https://www.setlist.fm/settings/api), gratis para uso no comercial).

Se respetan los límites de las APIs (MusicBrainz 1 petición por segundo, setlist.fm 2 por segundo) y las respuestas se guardan en memoria durante una hora.

## Asistente

En todas las páginas hay un chat abajo a la derecha con el asistente, Zyn. Le escribes lo que buscas y te enseña conciertos. Funciona así:

1. El LLM (Gemini, o Claude si se pone su clave) convierte la frase en filtros usando salida estructurada: un JSON Schema que le obliga a devolver `city`, `genre`, `keyword`, `date_from`, `date_to` y `language`. Le paso la fecha de hoy para que entienda cosas como "este mes" o "el finde".
2. Con esos filtros busca en el event_service.
3. Si no hay resultados, quita primero las fechas y luego el género, y lo dice en la respuesta (por ejemplo "no hay conciertos de rock en Bilbao esas fechas, pero estos son los próximos").
4. El LLM escribe la respuesta como Zyn, con los conciertos encontrados delante para no inventarse nada.

Si Gemini está saturado se reintenta con otro modelo (`GEMINI_FALLBACK_MODEL`, por defecto `gemini-3.5-flash-lite`). También se pueden hacer preguntas de seguimiento: después de "rock en Madrid este finde" puedes preguntar "¿y en Barcelona?" y mantiene el resto de filtros.

Si no hay clave de LLM o el LLM falla, se usa un intérprete de reglas (ciudades, estilos y expresiones de fecha comunes) para que el asistente siempre responda. En la interfaz se ve qué motor ha respondido. Hay un límite de 20 preguntas por minuto y por IP para no gastar demasiado.

## Seguridad

| Dónde | Qué hace | Para qué |
|-------|----------|----------|
| nginx | Es lo único que se expone (`:8080`) y pasa la IP real del cliente en `X-Forwarded-For` | Que no se pueda acceder directamente a los microservicios |
| Gateway | Máximo 300 peticiones por minuto y por IP en toda la API (si se pasa, `429`) | Evitar abusos y no gastar la cuota de Ticketmaster |
| Gateway | Máximo 10 logins fallidos por IP cada 15 minutos | Fuerza bruta desde una IP |
| Gateway | Máximo 10 registros por IP y hora | Creación masiva de cuentas |
| User Service | 5 fallos seguidos con el mismo email bloquean esa cuenta 15 minutos | Fuerza bruta desde muchas IPs contra una cuenta |
| User Service | Si el email no existe se compara igualmente con un hash falso y el mensaje de error es siempre el mismo | Que no se pueda saber qué emails están registrados por el tiempo de respuesta |
| User Service | Contraseñas con bcrypt, mínimo 8 caracteres y máximo 72 bytes | Robo de la base de datos |
| User Service | JWT firmado con HS256, `JWT_SECRET` obligatorio, algoritmo fijo al verificar y caducidad de 7 días | Tokens falsos |
| User Service | El token lleva una versión de sesión. Al cambiar la contraseña o cerrar sesión en todos los dispositivos se incrementa y los tokens anteriores dejan de valer | Poder invalidar un token robado |
| User Service | Cambiar la contraseña o borrar la cuenta pide la contraseña actual | Que alguien con la sesión abierta no pueda quedarse con la cuenta |
| Frontend | Si llega un `401` se cierra la sesión, y cerrar sesión en una pestaña la cierra en las demás | Sesiones caducadas |
| Frontend | Después del login solo redirige a rutas internas | Open redirect |
| Assistant Service | 20 preguntas por minuto y por IP | Gasto del LLM |

Los contadores se guardan en memoria, así que funcionan con una instancia de cada servicio. Si hubiera varias réplicas habría que pasarlos a Redis. El bloqueo por cuenta tiene un problema: alguien podría bloquear la cuenta de otro durante 15 minutos fallando a propósito. Lo he dejado así porque es temporal y corta la fuerza bruta.

## Pruebas

El plan de pruebas, los comandos y los resultados están en [TESTS.md](TESTS.md).

## Estructura

```
zyntra/
├── README.md
├── TESTS.md
├── presentation/            presentación final
└── src/
    ├── README.md            instalación y ejecución (inglés)
    ├── docker-compose.yml
    ├── .env.example         copiar a .env
    ├── event-service/       Python / FastAPI
    ├── assistant-service/   Python / FastAPI
    ├── user-service/        Node.js / Express
    ├── gateway/             Node.js / Express
    └── frontend/            React / TypeScript / Vite + nginx
```
