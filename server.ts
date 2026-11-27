import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { apiRouter, verifyAccessToken } from './src/routes/api.js';
import { store } from './src/store/sqliteStore.js';
import { loadFoodCatalog } from './src/domain/nutrition.js';
import { isGeminiConfigured } from './src/services/geminiClient.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');

// Warm the IFCT 2017 / INDB / USDA FNDDS food catalog and demo session on boot
const catalog = loadFoodCatalog();
store.getOrCreateDemoUser();

const configuredOrigins = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

app.use((req, res, next) => {
  const reqOrigin = req.headers.origin;
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
  const corsMiddleware = cors({
    origin: (origin, callback) => {
      // Allow requests with no Origin header (same-origin GETs, Android WebView, server-to-server)
      if (!origin) {
        callback(null, true);
        return;
      }
      if (configuredOrigins.has(origin)) {
        callback(null, true);
        return;
      }
      try {
        const parsed = new URL(origin);
        const isLocal =
          parsed.hostname === 'localhost' ||
          parsed.hostname === '127.0.0.1' ||
          parsed.hostname.endsWith('.run.app');
        const matchesHost = Boolean(hostHeader && parsed.host === hostHeader);
        if (matchesHost || isLocal) {
          callback(null, true);
          return;
        }
      } catch {
        // invalid Origin URL
      }
      callback(null, false);
    },
    credentials: true,
  });
  corsMiddleware(req, res, next);
});
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// Root health check
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'messmate-web',
    storage: 'sqlite',
    foods_loaded: catalog.length,
    gemini_configured: isGeminiConfigured(),
  });
});

// Authenticated meal media endpoint (reads disk-backed media via SqliteStore)
app.get('/media/meals/:userId/:filename', (req, res) => {
  const user = verifyAccessToken(req.headers.authorization);
  if (!user) {
    res.status(401).json({ detail: 'Not authenticated' });
    return;
  }
  const userId = Array.isArray(req.params.userId) ? req.params.userId[0] : req.params.userId;
  const filename = Array.isArray(req.params.filename) ? req.params.filename[0] : req.params.filename;
  if (!userId || !filename || user.id !== userId) {
    res.status(404).json({ detail: 'Media not found' });
    return;
  }
  const media = store.readMealMedia(userId, filename);
  if (!media) {
    res.status(404).json({ detail: 'Media not found' });
    return;
  }
  res.setHeader('Content-Type', media.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.send(media.buffer);
});

// Mount API router at canonical and alias prefixes expected by web/mobile clients
app.use('/api/v1', apiRouter);
app.use('/v1', apiRouter);
app.use('/api', apiRouter);

// Serve static SPA assets at /static and root /
app.use('/static', express.static(PUBLIC_DIR));
app.use(express.static(PUBLIC_DIR));

app.get('/', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// Centralized JSON error handler for Multer upload errors & malformed JSON payloads
app.use(
  (
    err: Error & { code?: string; status?: number; type?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    if (err.code === 'LIMIT_FILE_SIZE' || err.type === 'entity.too.large') {
      res.status(413).json({ detail: 'Photo or request payload exceeds the maximum allowed size (15 MB).' });
      return;
    }
    if (typeof err.message === 'string' && err.message.startsWith('INVALID_IMAGE_MIME:')) {
      res.status(400).json({ detail: err.message.replace('INVALID_IMAGE_MIME:', '').trim() });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ detail: 'Malformed JSON request body.' });
      return;
    }
    const status = typeof err.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
    res.status(status).json({ detail: err.message || 'Internal server error.' });
  }
);

app.listen(PORT, '0.0.0.0', () => {
  console.log(
    `MessMate server running on http://0.0.0.0:${PORT} (${catalog.length} certified foods loaded, SQLite persistence enabled)`
  );
});

export { app };
