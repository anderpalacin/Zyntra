// Zyntra User Service: registro, login, perfil (JWT) y conciertos favoritos.
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { pathToFileURL } from 'node:url';

const PORT = Number(process.env.PORT ?? 4000);
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgresql://zyntra:zyntra@localhost:5434/users';
const EVENT_SERVICE_URL = process.env.EVENT_SERVICE_URL ?? 'http://127.0.0.1:8000';
const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN ?? '7d';

// "saved": guardado en favoritos. "planned": añadido a la agenda.
const STATUSES = ['saved', 'planned'];

if (!JWT_SECRET) {
  console.error('Falta la variable de entorno JWT_SECRET');
  process.exit(1);
}

export const pool = new pg.Pool({ connectionString: DATABASE_URL });

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            SERIAL PRIMARY KEY,
      name          VARCHAR(100) NOT NULL,
      email         VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(100) NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  // Favoritos de cada usuario. "event" es una copia de los datos del concierto
  // tomada del Event Service, para poder listarlos sin depender de él.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS favorites (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      event_id   INTEGER NOT NULL,
      status     VARCHAR(20) NOT NULL DEFAULT 'saved' CHECK (status IN ('saved', 'planned')),
      event      JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, event_id)
    )
  `);
  await pool.query('DROP TABLE IF EXISTS saved_events'); // tabla de una versión anterior
  // Versión de las sesiones: va dentro del JWT. Al cambiar la contraseña o cerrar todas las sesiones se incrementa
  // y los tokens emitidos antes dejan de valer (un JWT por sí solo no se puede revocar hasta que caduca).
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0');
}

const publicUser = ({ id, name, email, created_at }) => ({ id, name, email, createdAt: created_at });
const publicFavorite = ({ event_id, status, event, created_at }) => ({ event_id, status, event, created_at });
const signToken = (user) =>
  jwt.sign({ sub: String(user.id), email: user.email, name: user.name, ver: user.token_version ?? 0 }, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
  });

const EVENT_FIELDS = ['id', 'name', 'artist', 'venue', 'city', 'date', 'price', 'image_url', 'url'];
const pickEvent = (e) => Object.fromEntries(EVENT_FIELDS.map((k) => [k, e?.[k] ?? null]));

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function fetchEvent(eventId) {
  let res;
  try {
    res = await fetch(`${EVENT_SERVICE_URL}/events/${eventId}`, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new HttpError(502, 'Event Service no disponible');
  }
  if (res.status === 404) throw new HttpError(404, 'Evento no encontrado');
  if (!res.ok) throw new HttpError(502, 'Event Service no disponible');
  return pickEvent(await res.json());
}

// Texto no vacío (evita errores 500 si llega un número, null, un objeto...).
const isText = (value) => typeof value === 'string' && value.trim() !== '';

const MAX_INT = 2147483647; // máximo de una columna INTEGER de PostgreSQL
const MAX_PASSWORD = 72; // límite de bcrypt

const toEventId = (value) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0 || id > MAX_INT) throw new HttpError(400, 'event_id no válido');
  return id;
};

const toStatus = (value) => {
  if (!STATUSES.includes(value)) throw new HttpError(400, `status debe ser uno de: ${STATUSES.join(', ')}`);
  return value;
};

async function requireAuth(req, res, next) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return res.status(401).json({ error: 'Token requerido' });
  try {
    // Algoritmo fijado: no se acepta un token firmado con otro (p. ej. "none").
    req.auth = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'Token inválido o caducado' });
  }
  try {
    // La cuenta tiene que seguir existiendo y el token ser de la versión de sesión actual.
    const { rows } = await pool.query('SELECT token_version FROM users WHERE id = $1', [req.auth.sub]);
    if (!rows.length || rows[0].token_version !== (req.auth.ver ?? 0)) {
      return res.status(401).json({ error: 'La sesión ya no es válida; vuelve a iniciar sesión' });
    }
    next();
  } catch (err) {
    next(err);
  }
}

// Envuelve handlers async para que los errores lleguen al middleware de errores.
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

export const app = express();
app.use(express.json());

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// ---------------------------------------------------------------- auth

app.post(
  '/auth/register',
  route(async (req, res) => {
    const { name, email, password } = req.body ?? {};
    if (!isText(name) || !isText(email) || !isText(password)) {
      throw new HttpError(400, 'name, email y password son obligatorios');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Email no válido');
    if (password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
    // bcrypt solo usa los primeros 72 bytes: más largas, dos contraseñas distintas valdrían lo mismo.
    if (Buffer.byteLength(password) > MAX_PASSWORD) {
      throw new HttpError(400, `La contraseña no puede superar los ${MAX_PASSWORD} bytes`);
    }

    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
       ON CONFLICT (email) DO NOTHING RETURNING *`,
      [validName(name), email.trim().toLowerCase(), hash],
    );
    if (!rows.length) throw new HttpError(409, 'Ese email ya está registrado');

    const user = rows[0];
    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  }),
);

// Hash de relleno: si el email no existe se compara igualmente contra él, para que la respuesta tarde lo mismo
// que con una contraseña incorrecta y no se pueda averiguar por el tiempo qué emails están registrados.
const DUMMY_HASH = bcrypt.hashSync('zyntra-dummy-password', 10);

// Freno por cuenta (además del límite por IP del gateway): tras LOGIN_MAX_FAILURES fallos seguidos con un email,
// ese email queda bloqueado LOGIN_LOCK_MINUTES, aunque el atacante reparta los intentos entre muchas IPs.
const LOGIN_MAX_FAILURES = Number(process.env.LOGIN_MAX_FAILURES ?? 5);
const LOGIN_LOCK_MS = Number(process.env.LOGIN_LOCK_MINUTES ?? 15) * 60_000;
const failures = new Map(); // email -> { count, first }

const loginLocked = (email) => {
  const f = failures.get(email);
  if (f && Date.now() - f.first >= LOGIN_LOCK_MS) failures.delete(email);
  return (failures.get(email)?.count ?? 0) >= LOGIN_MAX_FAILURES;
};
const recordFailure = (email) => {
  const f = failures.get(email);
  if (f && Date.now() - f.first < LOGIN_LOCK_MS) f.count += 1;
  else failures.set(email, { count: 1, first: Date.now() });
};
setInterval(() => {
  for (const [email, f] of failures) if (Date.now() - f.first >= LOGIN_LOCK_MS) failures.delete(email);
}, 60_000).unref();

app.post(
  '/auth/login',
  route(async (req, res) => {
    const { email, password } = req.body ?? {};
    if (!isText(email) || !isText(password)) throw new HttpError(400, 'email y password son obligatorios');
    if (Buffer.byteLength(password) > MAX_PASSWORD) throw new HttpError(401, 'Credenciales incorrectas');

    const key = email.trim().toLowerCase();
    if (loginLocked(key)) {
      res.setHeader('Retry-After', Math.ceil(LOGIN_LOCK_MS / 1000));
      throw new HttpError(429, 'Demasiados intentos fallidos con esta cuenta; vuelve a probar en unos minutos');
    }

    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [key]);
    const user = rows[0];
    // Siempre se ejecuta bcrypt (tiempo constante exista o no el usuario).
    const valid = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !valid) {
      recordFailure(key);
      throw new HttpError(401, 'Credenciales incorrectas');
    }
    failures.delete(key);
    res.json({ token: signToken(user), user: publicUser(user) });
  }),
);

// ---------------------------------------------------------------- perfil

app.get(
  '/users/me',
  requireAuth,
  route(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.auth.sub]);
    if (!rows.length) throw new HttpError(404, 'Usuario no encontrado');
    res.json(publicUser(rows[0]));
  }),
);

const validName = (name) => {
  if (!isText(name)) throw new HttpError(400, 'El nombre es obligatorio');
  if (name.trim().length > 100) throw new HttpError(400, 'El nombre no puede superar los 100 caracteres');
  return name.trim();
};

const validNewPassword = (password) => {
  if (!isText(password) || password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
  if (Buffer.byteLength(password) > MAX_PASSWORD) {
    throw new HttpError(400, `La contraseña no puede superar los ${MAX_PASSWORD} bytes`);
  }
  return password;
};

// Para cambiar la contraseña o borrar la cuenta se pide la contraseña actual (un token robado no basta).
// Los fallos cuentan para el mismo bloqueo por cuenta que el login.
async function checkPassword(userId, password) {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
  const user = rows[0];
  if (!user) throw new HttpError(404, 'Usuario no encontrado');
  if (loginLocked(user.email)) throw new HttpError(429, 'Demasiados intentos fallidos con esta cuenta; vuelve a probar en unos minutos');
  const ok = isText(password) && Buffer.byteLength(password) <= MAX_PASSWORD && (await bcrypt.compare(password, user.password_hash));
  if (!ok) {
    recordFailure(user.email);
    throw new HttpError(403, 'La contraseña actual no es correcta');
  }
  failures.delete(user.email);
  return user;
}

// Cambiar el nombre: { name }
app.patch(
  '/users/me',
  requireAuth,
  route(async (req, res) => {
    const name = validName(req.body?.name);
    const { rows } = await pool.query('UPDATE users SET name = $2 WHERE id = $1 RETURNING *', [req.auth.sub, name]);
    if (!rows.length) throw new HttpError(404, 'Usuario no encontrado');
    // Token nuevo: lleva el nombre dentro.
    res.json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
  }),
);

// Cambiar la contraseña: { current_password, new_password }. Cierra el resto de sesiones y devuelve un token nuevo.
app.put(
  '/users/me/password',
  requireAuth,
  route(async (req, res) => {
    const newPassword = validNewPassword(req.body?.new_password);
    const user = await checkPassword(req.auth.sub, req.body?.current_password);
    if (await bcrypt.compare(newPassword, user.password_hash)) {
      throw new HttpError(400, 'La contraseña nueva tiene que ser distinta de la actual');
    }
    const hash = await bcrypt.hash(newPassword, 10);
    const { rows } = await pool.query(
      'UPDATE users SET password_hash = $2, token_version = token_version + 1 WHERE id = $1 RETURNING *',
      [user.id, hash],
    );
    res.json({ token: signToken(rows[0]), user: publicUser(rows[0]) });
  }),
);

// Cerrar sesión en todos los dispositivos (también en este).
app.post(
  '/users/me/logout-all',
  requireAuth,
  route(async (req, res) => {
    await pool.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [req.auth.sub]);
    res.status(204).end();
  }),
);

// Borrar la cuenta: { password }. Sus favoritos se borran con ella (ON DELETE CASCADE).
app.delete(
  '/users/me',
  requireAuth,
  route(async (req, res) => {
    const user = await checkPassword(req.auth.sub, req.body?.password);
    await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
    failures.delete(user.email);
    res.status(204).end();
  }),
);

// ---------------------------------------------------------------- favoritos

app.get(
  '/users/me/favorites',
  requireAuth,
  route(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM favorites WHERE user_id = $1 ORDER BY (event->>'date') ASC`,
      [req.auth.sub],
    );
    res.json(rows.map(publicFavorite));
  }),
);

// Añadir (o actualizar si ya existe) un favorito: { event_id, status? }
app.post(
  '/users/me/favorites',
  requireAuth,
  route(async (req, res) => {
    const eventId = toEventId(req.body?.event_id);
    const status = toStatus(req.body?.status ?? 'saved');
    const event = await fetchEvent(eventId);

    const { rows } = await pool.query(
      `INSERT INTO favorites (user_id, event_id, status, event) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, event_id) DO UPDATE SET status = EXCLUDED.status, event = EXCLUDED.event
       RETURNING *, (xmax = 0) AS created`,
      [req.auth.sub, eventId, status, event],
    );
    res.status(rows[0].created ? 201 : 200).json(publicFavorite(rows[0]));
  }),
);

// Cambiar el estado: { status: "saved" | "planned" }
app.patch(
  '/users/me/favorites/:eventId',
  requireAuth,
  route(async (req, res) => {
    const eventId = toEventId(req.params.eventId);
    const status = toStatus(req.body?.status);
    const { rows } = await pool.query(
      'UPDATE favorites SET status = $3 WHERE user_id = $1 AND event_id = $2 RETURNING *',
      [req.auth.sub, eventId, status],
    );
    if (!rows.length) throw new HttpError(404, 'Ese evento no está en tus favoritos');
    res.json(publicFavorite(rows[0]));
  }),
);

app.delete(
  '/users/me/favorites/:eventId',
  requireAuth,
  route(async (req, res) => {
    const eventId = toEventId(req.params.eventId);
    await pool.query('DELETE FROM favorites WHERE user_id = $1 AND event_id = $2', [req.auth.sub, eventId]);
    res.status(204).end();
  }),
);

// ---------------------------------------------------------------- recomendaciones

// Próximos conciertos parecidos a los guardados (mismo artista, género o ciudad). El cálculo lo hace el Event Service,
// que tiene el catálogo; aquí solo se le pasan los ids de los favoritos del usuario.
app.get(
  '/users/me/recommendations',
  requireAuth,
  route(async (req, res) => {
    const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 12, 1), 50);
    const { rows } = await pool.query(
      'SELECT event_id FROM favorites WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200',
      [req.auth.sub],
    );
    if (!rows.length) return res.json([]);

    const qs = new URLSearchParams({ limit: String(limit) });
    for (const { event_id } of rows) qs.append('saved', String(event_id));
    let upstream;
    try {
      upstream = await fetch(`${EVENT_SERVICE_URL}/events/recommendations?${qs}`, { signal: AbortSignal.timeout(8000) });
    } catch {
      throw new HttpError(502, 'Event Service no disponible');
    }
    if (!upstream.ok) throw new HttpError(502, 'Event Service no disponible');
    res.json(await upstream.json());
  }),
);

// ---------------------------------------------------------------- errores

app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON no válido' });
  console.error(err);
  res.status(500).json({ error: 'Error interno' });
});

// Solo arranca al ejecutarse (node index.js). Los tests importan `app` y `pool` sin abrir el puerto ni tocar la BD.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await initDb();
  app.listen(PORT, () => console.log(`User Service listening on :${PORT}`));
}
