// Pruebas de registro, login y tokens del User Service. Ejecutar con: npm test
// No necesitan PostgreSQL: pool.query se sustituye por una tabla de usuarios en memoria.
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const SECRET = 'test-secret';
process.env.JWT_SECRET = SECRET;
process.env.LOGIN_MAX_FAILURES = '5';
const { app, pool } = await import('../index.js');

// ---------------------------------------------------------------- base de datos falsa

let users = [];
pool.query = async (sql, params = []) => {
  const q = sql.replace(/\s+/g, ' ').trim();
  if (q.startsWith('INSERT INTO users')) {
    const [name, email, password_hash] = params;
    if (users.some((u) => u.email === email)) return { rows: [] }; // ON CONFLICT DO NOTHING
    const user = { id: users.length + 1, name, email, password_hash, token_version: 0, created_at: new Date() };
    users.push(user);
    return { rows: [user] };
  }
  if (q === 'SELECT * FROM users WHERE email = $1') return { rows: users.filter((u) => u.email === params[0]) };
  if (q.startsWith('SELECT') && q.endsWith('FROM users WHERE id = $1')) {
    return { rows: users.filter((u) => String(u.id) === String(params[0])) };
  }
  throw new Error(`Consulta no prevista en el test: ${q}`);
};

// ---------------------------------------------------------------- servidor

let server;
let base;
before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  users = [];
});

async function call(method, path, { body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

const addUser = async (email, password, extra = {}) => {
  const user = { id: users.length + 1, name: 'Ane', email, password_hash: await bcrypt.hash(password, 4),
    token_version: 0, created_at: new Date(), ...extra };
  users.push(user);
  return user;
};

// ---------------------------------------------------------------- registro

describe('POST /auth/register', () => {
  test('crea la cuenta y devuelve un token válido, sin el hash de la contraseña', async () => {
    const res = await call('POST', '/auth/register', {
      body: { name: '  Ane  ', email: 'Ane@Test.com', password: 'contraseña-larga' },
    });
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body.user).sort(), ['createdAt', 'email', 'id', 'name']);
    assert.equal(res.body.user.email, 'ane@test.com'); // en minúsculas
    assert.equal(res.body.user.name, 'Ane'); // sin espacios
    const claims = jwt.verify(res.body.token, SECRET);
    assert.equal(claims.sub, '1');
    assert.equal(claims.ver, 0);
    assert.notEqual(users[0].password_hash, 'contraseña-larga'); // se guarda el hash
    assert.ok(await bcrypt.compare('contraseña-larga', users[0].password_hash));
  });

  test('un email ya registrado da 409', async () => {
    await addUser('ane@test.com', 'contraseña-larga');
    const res = await call('POST', '/auth/register', {
      body: { name: 'Otra', email: 'ANE@test.com', password: 'otra-contraseña' },
    });
    assert.equal(res.status, 409);
  });

  const invalid = [
    ['faltan campos', { email: 'a@b.com', password: '12345678' }],
    ['email no válido', { name: 'A', email: 'no-es-un-email', password: '12345678' }],
    ['contraseña corta', { name: 'A', email: 'a@b.com', password: '123' }],
    ['contraseña de más de 72 bytes', { name: 'A', email: 'a@b.com', password: 'ñ'.repeat(40) }],
    ['tipos incorrectos', { name: 1, email: null, password: {} }],
  ];
  for (const [label, body] of invalid) {
    test(`${label} da 400`, async () => {
      const res = await call('POST', '/auth/register', { body });
      assert.equal(res.status, 400);
      assert.equal(users.length, 0);
    });
  }

  test('un JSON roto da 400, no 500', async () => {
    const res = await fetch(`${base}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"name":',
    });
    assert.equal(res.status, 400);
  });
});

// ---------------------------------------------------------------- login

describe('POST /auth/login', () => {
  test('con la contraseña correcta devuelve un token', async () => {
    await addUser('login-ok@test.com', 'contraseña-larga');
    const res = await call('POST', '/auth/login', { body: { email: ' Login-OK@test.com ', password: 'contraseña-larga' } });
    assert.equal(res.status, 200);
    assert.equal(jwt.verify(res.body.token, SECRET).email, 'login-ok@test.com');
  });

  test('contraseña incorrecta y email inexistente dan el mismo 401', async () => {
    await addUser('login-bad@test.com', 'contraseña-larga');
    const wrong = await call('POST', '/auth/login', { body: { email: 'login-bad@test.com', password: 'otra-cosa' } });
    const missing = await call('POST', '/auth/login', { body: { email: 'nadie@test.com', password: 'otra-cosa' } });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, missing.body); // no delata qué emails existen
  });

  test('tras 5 fallos la cuenta se bloquea, aunque luego llegue la contraseña buena', async () => {
    await addUser('lock@test.com', 'contraseña-larga');
    for (let i = 0; i < 5; i += 1) {
      const res = await call('POST', '/auth/login', { body: { email: 'lock@test.com', password: `mal-${i}` } });
      assert.equal(res.status, 401);
    }
    const res = await call('POST', '/auth/login', { body: { email: 'lock@test.com', password: 'contraseña-larga' } });
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get('retry-after')) > 0);
  });
});

// ---------------------------------------------------------------- tokens

describe('rutas protegidas (GET /users/me)', () => {
  const sign = (user, opts = {}) =>
    jwt.sign({ sub: String(user.id), email: user.email, ver: user.token_version }, SECRET, { expiresIn: '1h', ...opts });

  test('con un token válido devuelve el perfil', async () => {
    const user = await addUser('me@test.com', 'contraseña-larga');
    const res = await call('GET', '/users/me', { token: sign(user) });
    assert.equal(res.status, 200);
    assert.equal(res.body.email, 'me@test.com');
  });

  test('sin token da 401', async () => {
    assert.equal((await call('GET', '/users/me')).status, 401);
  });

  test('rechaza tokens falsos, caducados, sin firmar o firmados con otra clave', async () => {
    const user = await addUser('me@test.com', 'contraseña-larga');
    const unsigned = jwt.sign({ sub: '1', ver: 0 }, null, { algorithm: 'none' });
    const tokens = {
      basura: 'abc.def.ghi',
      caducado: sign(user, { expiresIn: -10 }),
      'alg none': unsigned,
      'otra clave': jwt.sign({ sub: '1', ver: 0 }, 'otra-clave'),
    };
    for (const [label, token] of Object.entries(tokens)) {
      const res = await call('GET', '/users/me', { token });
      assert.equal(res.status, 401, label);
    }
  });

  test('un token de una sesión cerrada (versión antigua) o de una cuenta borrada ya no vale', async () => {
    const user = await addUser('me@test.com', 'contraseña-larga');
    const old = sign(user);
    user.token_version = 1; // p. ej. tras cambiar la contraseña o "cerrar todas las sesiones"
    assert.equal((await call('GET', '/users/me', { token: old })).status, 401);
    assert.equal((await call('GET', '/users/me', { token: sign(user) })).status, 200);
    users = []; // cuenta borrada
    assert.equal((await call('GET', '/users/me', { token: sign(user) })).status, 401);
  });
});
