// Zyntra API Gateway: punto de entrada único (/api/*) hacia los microservicios.
import express from 'express';
import cors from 'cors';
import { createProxyMiddleware } from 'http-proxy-middleware';

const PORT = Number(process.env.PORT ?? 3000);
const EVENT_SERVICE_URL = process.env.EVENT_SERVICE_URL ?? 'http://127.0.0.1:8000';
const USER_SERVICE_URL = process.env.USER_SERVICE_URL ?? 'http://127.0.0.1:4000';
const ASSISTANT_SERVICE_URL = process.env.ASSISTANT_SERVICE_URL ?? 'http://127.0.0.1:8001';
const CORS_ORIGINS = (process.env.CORS_ORIGINS ?? 'http://localhost:5173').split(',');
const RATE_LIMIT_PER_MINUTE = Number(process.env.RATE_LIMIT_PER_MINUTE ?? 300);
const LOGIN_MAX_FAILURES = Number(process.env.LOGIN_MAX_FAILURES ?? 10);
const REGISTER_MAX_PER_HOUR = Number(process.env.REGISTER_MAX_PER_HOUR ?? 10);

// ---------------------------------------------------------------- rate limiting
// Ventana deslizante en memoria por IP (una sola instancia del gateway; con varias, habría que usar Redis).
// La IP es la real del cliente: nginx la añade al final de X-Forwarded-For y "trust proxy" la lee de ahí.
function rateLimit({ windowMs, max, message, count = () => true }) {
  const hits = new Map(); // ip -> timestamps de las peticiones que cuentan
  const prune = (list, now) => {
    while (list.length && now - list[0] >= windowMs) list.shift();
    return list;
  };
  setInterval(() => {
    const now = Date.now();
    for (const [ip, list] of hits) if (!prune(list, now).length) hits.delete(ip);
  }, windowMs).unref();

  return (req, res, next) => {
    const now = Date.now();
    const list = prune(hits.get(req.ip) ?? [], now);
    const retryAfter = list.length ? Math.ceil((list[0] + windowMs - now) / 1000) : Math.ceil(windowMs / 1000);
    res.setHeader('RateLimit-Limit', max);
    res.setHeader('RateLimit-Remaining', Math.max(0, max - list.length));
    if (list.length >= max) {
      res.setHeader('Retry-After', retryAfter);
      return res.status(429).json({ error: message });
    }
    // Se cuenta cuando termina la respuesta: así un límite puede contar solo los fallos (p. ej. logins con 401).
    res.on('finish', () => {
      if (!count(res)) return;
      const current = hits.get(req.ip) ?? [];
      current.push(Date.now());
      hits.set(req.ip, current);
    });
    next();
  };
}

const limits = {
  // Tope general para cualquier ruta de la API (scraping, bucles, abuso).
  api: rateLimit({ windowMs: 60_000, max: RATE_LIMIT_PER_MINUTE, message: 'Demasiadas peticiones; espera un minuto' }),
  // Fuerza bruta de contraseñas: solo cuentan los intentos fallidos, un usuario legítimo no lo nota.
  login: rateLimit({
    windowMs: 15 * 60_000,
    max: LOGIN_MAX_FAILURES,
    message: 'Demasiados intentos de login fallidos; vuelve a probar en 15 minutos',
    count: (res) => res.statusCode === 401,
  }),
  // Creación masiva de cuentas.
  register: rateLimit({
    windowMs: 60 * 60_000,
    max: REGISTER_MAX_PER_HOUR,
    message: 'Demasiados registros desde esta conexión; prueba más tarde',
    count: (res) => res.statusCode < 500,
  }),
};

const proxy = (target, pathFilter) =>
  createProxyMiddleware({
    target,
    pathFilter,
    changeOrigin: true,
    pathRewrite: { '^/api': '' }, // /api/events -> /events
    on: {
      error: (err, _req, res) => {
        console.error(`[gateway] ${target}: ${err.message}`);
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Servicio no disponible' }));
      },
    },
  });

const app = express();
app.set('trust proxy', 1); // un salto: el nginx del frontend
app.disable('x-powered-by');
app.use(cors({ origin: CORS_ORIGINS }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

app.use('/api', limits.api);
app.post('/api/auth/login', limits.login);
app.post('/api/auth/register', limits.register);

app.use(proxy(EVENT_SERVICE_URL, ['/api/events', '/api/artists']));
app.use(proxy(USER_SERVICE_URL, ['/api/auth', '/api/users']));
app.use(proxy(ASSISTANT_SERVICE_URL, '/api/assistant'));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada' }));

app.listen(PORT, () => {
  console.log(`Gateway listening on :${PORT}`);
  console.log(`  /api/events|artists -> ${EVENT_SERVICE_URL}`);
  console.log(`  /api/auth|users  -> ${USER_SERVICE_URL}`);
  console.log(`  /api/assistant   -> ${ASSISTANT_SERVICE_URL}`);
  console.log(`  rate limit: ${RATE_LIMIT_PER_MINUTE}/min por IP; login ${LOGIN_MAX_FAILURES} fallos/15 min; registro ${REGISTER_MAX_PER_HOUR}/h`);
});
