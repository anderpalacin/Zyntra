# Zyntra — source code

**Discover. Plan. Live.** Zyntra is a concert discovery and personal agenda web app. It combines real data from
Ticketmaster and the Basque Government's open data (Kulturklik), artist information from MusicBrainz and setlist.fm,
an interactive venue map (OpenStreetMap) and an LLM-powered assistant ("Zyn") that turns a sentence such as
*"some rock in Bilbao this month"* into a concert search.

It is built as **five services plus two PostgreSQL databases**, in **Python (FastAPI)** and **Node.js (Express)**,
with a **React + TypeScript** single-page application, and runs completely with **Docker Compose**.

> The root [`README.md`](../README.md) (in Spanish) has the full feature list, the complete API table, the security
> model and the details of each external source. This file is the quick guide to install, run and test the project.

## 1. Required software

| For | You need |
|-----|----------|
| **Running everything (recommended)** | [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine) with **Docker Compose v2**. Nothing else |
| Running services one by one (development) | Python **3.12**, Node.js **22** + npm, and Docker (only for the two databases) |

External accounts are **all optional**. Without any key the app starts in demo mode and still shows the Basque
concerts from Kulturklik:

| Service | Used for | If missing |
|---------|----------|------------|
| [Ticketmaster Discovery API](https://developer.ticketmaster.com/) (free key) | Concerts with images, genre and ticket links | Demo data + Kulturklik only |
| [setlist.fm API](https://www.setlist.fm/settings/api) (free key) | Concert history of an artist in a city | The artist page shows no past concerts |
| [Gemini](https://aistudio.google.com/apikey) **or** [Claude](https://platform.claude.com/) key | The "Zyn" assistant (LLM) | A rule-based parser answers instead |

Kulturklik, MusicBrainz and OpenStreetMap (Nominatim and map tiles) need **no key**, only internet access.

## 2. Services that must be started

| Service | Technology | Port | Role |
|---------|-----------|------|------|
| `frontend` | React 18, TypeScript, Vite, nginx | **8080** (published) | SPA; nginx serves it and forwards `/api/*` to the gateway |
| `gateway` | Node.js, Express, http-proxy-middleware | 3000 (internal) | Single entry point of the API, CORS and rate limiting |
| `user_service` | Node.js, Express, bcrypt, JWT | 4000 (internal) | Registration, login, profile and favourites (protected API) |
| `event_service` | Python, FastAPI, SQLAlchemy | 8000 (internal) | Concert catalogue, Ticketmaster + Kulturklik sync, artists, venue locations |
| `assistant_service` | Python, FastAPI, Gemini / Anthropic SDK | 8001 (internal) | LLM assistant: sentence → filters → search |
| `events_db`, `users_db` | PostgreSQL 16 | 5433, 5434 | One database per service |

With Docker Compose all of them start with one command. Only the frontend (`8080`) is the intended public entry
point; every API call goes `browser → nginx → gateway → microservice`.

## 3. Quick start (Docker Compose)

```bash
git clone https://github.com/anderpalacin/Zyntra.git
cd Zyntra/src

# 1. Create the environment file (it is not versioned)
cp .env.example .env            # PowerShell: Copy-Item .env.example .env

# 2. Edit .env: set JWT_SECRET (required) and, optionally, your API keys (see section 4)

# 3. Build and start everything
docker compose up --build
```

Open **http://localhost:8080**. The first build takes a few minutes (images and dependencies); on start the Event
Service downloads the Kulturklik agenda, so Bilbao concerts appear after a few seconds.

| Command | What it does |
|---------|--------------|
| `docker compose up --build -d` | Start in the background |
| `docker compose ps` | Container status (all services have health checks) |
| `docker compose logs -f event_service` | Follow the logs of one service |
| `docker compose down` | Stop (data is kept in Docker volumes) |
| `docker compose down -v` | Stop and **delete** the databases |

> Run Compose from the `src/` folder: that is where `docker-compose.yml` and `.env` live.

## 4. Environment variables

Configure them in `src/.env` (Docker Compose reads it). Everything except `JWT_SECRET` is optional.

| Variable | Service | Description |
|----------|---------|-------------|
| `JWT_SECRET` | user-service | **Required.** Long random string that signs the tokens; the stack refuses to start without it. Generate one with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `TICKETMASTER_API_KEY` | event-service | Ticketmaster *Consumer Key*. Empty → demo mode |
| `TICKETMASTER_COUNTRY` | event-service | Country code, `ES` by default |
| `SETLISTFM_API_KEY` | event-service | setlist.fm key for the artist history. Empty → no history |
| `MUSICBRAINZ_USER_AGENT` | event-service | Identifying User-Agent for MusicBrainz, ideally with a contact, e.g. `Zyntra/0.2 ( you@example.com )` |
| `NOMINATIM_USER_AGENT` | event-service | Same for the venue geocoder; defaults to the MusicBrainz one |
| `DEFAULT_CITY` | event-service | City shown by default (`Bilbao`) |
| `KULTURKLIK` | event-service | `on` (default) / `off` to disable the Basque open-data agenda |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | assistant-service | Gemini LLM (wins if both LLM keys are set) |
| `ANTHROPIC_API_KEY`, `ASSISTANT_MODEL` | assistant-service | Claude LLM. With neither key, a rule-based parser is used |

Other tuning variables (rate limits, lock-out times, sync period, service URLs) have working defaults and are listed
in the root README.

## 5. Running the services without Docker (development)

Start only the databases with Docker and each service in its own terminal:

```bash
cd src
docker compose up -d events_db users_db          # PostgreSQL on :5433 and :5434
```

```bash
# Event Service  → http://localhost:8000/docs  (Swagger UI)
cd src/event-service
python -m venv .venv
.venv\Scripts\activate                 # Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8000

# Assistant Service → http://localhost:8001/docs
cd src/assistant-service
python -m venv .venv && .venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --reload --port 8001

# User Service (JWT_SECRET must be in the environment)
cd src/user-service
npm install
JWT_SECRET=dev-secret npm start        # PowerShell: $env:JWT_SECRET="dev-secret"; npm start

# Gateway → http://localhost:3000
cd src/gateway
npm install && npm start

# Web client → http://localhost:5173  (proxies /api to the gateway)
cd src/frontend
npm install && npm run dev
```

The defaults of every service already point to `localhost` (databases on `5433`/`5434`, services on
`8000`/`8001`/`4000`/`3000`), so no extra configuration is needed. Set the API keys of section 4 as environment
variables in the terminal where you start the Event and Assistant services.

## 6. Accessing and testing the APIs

With Docker Compose the whole API is available **through the gateway under `/api`** at
`http://localhost:8080/api/...` (the microservices themselves do not publish ports). In development mode you can also
use the Swagger UIs of the Python services (`:8000/docs`, `:8001/docs`).

```bash
# Public: concerts in Bilbao, filtered by date and artist
curl "http://localhost:8080/api/events?city=Bilbao&date_from=2027-01-01&q=izal&limit=5"

# Register and log in → returns {"token": "...", "user": {...}}
curl -X POST http://localhost:8080/api/auth/register -H "Content-Type: application/json" \
  -d '{"name":"Test","email":"test@example.com","password":"password123"}'
curl -X POST http://localhost:8080/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"password123"}'

# Protected routes need the token
curl http://localhost:8080/api/users/me -H "Authorization: Bearer <token>"
curl http://localhost:8080/api/users/me/favorites -H "Authorization: Bearer <token>"

# LLM assistant
curl -X POST http://localhost:8080/api/assistant -H "Content-Type: application/json" \
  -d '{"message":"something rock in Bilbao this month"}'
```

On Windows PowerShell use `curl.exe` (not the `curl` alias), or `Invoke-RestMethod`:

```powershell
Invoke-RestMethod "http://localhost:8080/api/events?city=Bilbao&limit=3"
```

| Method | Route | Auth | Description |
|--------|-------|:----:|-------------|
| `GET` | `/api/events` | — | Concerts: `city`, `q`, `genre`, `date_from`, `date_to`, `limit`, `offset` |
| `GET` | `/api/events/:id`, `/api/events/:id/location` | — | Detail and venue coordinates for the map |
| `GET` | `/api/events/cities` | — | Cities with upcoming concerts |
| `GET` | `/api/artists/search?q=`, `/api/artists/:mbid?city=` | — | Artist lookup (MusicBrainz), upcoming dates and history in a city |
| `POST` | `/api/auth/register`, `/api/auth/login` | — | Create account / get a JWT |
| `GET` `PATCH` `DELETE` | `/api/users/me` | ✔ | Profile, rename, delete account |
| `PUT` `POST` | `/api/users/me/password`, `/api/users/me/logout-all` | ✔ | Change password / close all sessions |
| `GET` `POST` | `/api/users/me/favorites` | ✔ | List / add favourites (`saved` or `planned`) |
| `PATCH` `DELETE` | `/api/users/me/favorites/:eventId` | ✔ | Change status / remove |
| `GET` | `/api/users/me/recommendations` | ✔ | Concerts similar to the saved ones |
| `POST` | `/api/assistant` | — | `{message, previous?, history?}` → `{reply, filters, events, engine}` |

Routes marked ✔ require `Authorization: Bearer <token>`. The complete table, with request and response bodies, is in
the root README.

## 7. Automated tests

All suites run without Docker, without databases and without network access (external calls are mocked):

```bash
# Event Service (pytest): Ticketmaster mapping, duplicates between sources, recommendations, retries
cd src/event-service
pip install -r requirements-dev.txt
python -m pytest -q

# User Service (node:test): registration, login, lock-out, JWT validation
cd src/user-service && npm test

# Web client (node:test): .ics calendar export
cd src/frontend && npm test
```

The manual test plan and the recorded results are in [`../TESTS.md`](../TESTS.md).

## 8. Data model

| Store | Table | Content |
|-------|-------|---------|
| `events_db` (PostgreSQL) | `events` | Concerts from every source (`source` = `ticketmaster` / `kulturklik` / `demo`): name, artist, venue, city, date, price, image, ticket URL, genre, coordinates |
| `events_db` | `venue_locations` | Cache of venues already geocoded with Nominatim (found or not), so each venue is looked up once |
| `users_db` (PostgreSQL) | `users` | Name, unique email, bcrypt hash, session version (`token_version`) used to revoke JWTs |
| `users_db` | `favorites` | `(user_id, event_id)`, status `saved`/`planned` and a JSON snapshot of the concert, so the agenda does not depend on the Event Service |

Tables are created automatically when each service starts. Artist data and setlists are not stored: they are fetched
from MusicBrainz / setlist.fm and cached in memory for one hour.

## 9. Deployment strategy

**What is already in place** (the project is packaged to be deployed anywhere Docker runs):

- One **Dockerfile per service** (Python 3.12-slim, Node 22-alpine, nginx for the SPA, multi-stage build for the
  frontend) and a **Compose file** that wires the whole system, with named volumes for both databases.
- **Health checks** on every service and `depends_on: service_healthy`, so the stack starts in the right order.
- **Configuration only through environment variables** (no secrets in the repository; `JWT_SECRET` is mandatory).
- Backend containers run as a **non-root user**, and the microservices **do not publish ports**: only the frontend is
  exposed, and the gateway adds CORS, rate limiting and the login protections.
- Each service owns its database and talks to the others over HTTP, so any of them can be deployed or scaled alone.

**Recommended production deployment** (single VPS or small cloud VM):

1. Install Docker, clone the repository and create `src/.env` with real keys and a strong `JWT_SECRET`.
2. Put a reverse proxy (Caddy or nginx) with **HTTPS** (Let's Encrypt) in front of the `frontend` container, and
   publish only ports 80/443. Set `CORS_ORIGINS` of the gateway in `docker-compose.yml` to the public URL.
3. Remove the `5433`/`5434` port mappings of the databases and schedule `pg_dump` backups of the two volumes.
4. Start with `docker compose up -d --build`; update with `git pull` and the same command.

**Scaling path** (not implemented, described for completeness): push the images to a registry from CI, move the
databases to a managed PostgreSQL, run each service as its own container (Cloud Run, ECS or Kubernetes) and move the
in-memory rate-limit counters and caches to Redis so several replicas can share them.

## 10. Repository layout

```
Zyntra/
├── README.md              # full documentation (Spanish)
├── TESTS.md               # manual test plan and results
├── presentation/          # final presentation
└── src/
    ├── README.md          # this file
    ├── docker-compose.yml
    ├── .env.example       # copy to .env
    ├── event-service/     # Python / FastAPI
    ├── assistant-service/ # Python / FastAPI + LLM
    ├── user-service/      # Node.js / Express
    ├── gateway/           # Node.js / Express
    └── frontend/          # React / TypeScript / Vite + nginx
```
