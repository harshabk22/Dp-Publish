import './src/config/env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { createApiRouter, verifyAccessToken } from './src/routes/api.js';
import { SqliteStore, store } from './src/store/sqliteStore.js';
import { loadFoodCatalog } from './src/domain/nutrition.js';
import { isGeminiConfigured } from './src/services/geminiClient.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');

const configuredOrigins = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

export function isCorsOriginAllowed(
  origin: string | undefined,
  hostHeader: string,
  allowedOrigins: Set<string> = configuredOrigins
): boolean {
  if (!origin) return true;
  if (allowedOrigins.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    const matchesHost = Boolean(hostHeader && parsed.host === hostHeader);
    return isLocal || matchesHost;
  } catch {
    return false;
  }
}

export function createApp(customStore: SqliteStore = store): express.Express {
  const catalog = loadFoodCatalog();
  if (process.env.ENABLE_DEMO_MODE === '1') {
    customStore.getOrCreateDemoUser();
  }

  const app = express();
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    const hostHeader = String(req.headers.host || '').trim();
    const corsMiddleware = cors({
      origin: (origin, callback) => {
        callback(null, isCorsOriginAllowed(origin, hostHeader));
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
      demo_enabled: process.env.ENABLE_DEMO_MODE === '1',
    });
  });

  // Authenticated meal media endpoint (reads disk-backed media via SqliteStore)
  app.get('/media/meals/:userId/:filename', (req, res) => {
    const user = verifyAccessToken(req.headers.authorization, customStore);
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
    const media = customStore.readMealMedia(userId, filename);
    if (!media) {
      res.status(404).json({ detail: 'Media not found' });
      return;
    }
    res.setHeader('Content-Type', media.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(media.buffer);
  });

  const apiRouter = createApiRouter(customStore);
  // Mount canonical REST API prefix expected by web and Android clients
  app.use('/api/v1', apiRouter);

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
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ detail: 'Uploaded photo exceeds the maximum allowed size (15 MB).' });
          return;
        }
        res.status(400).json({ detail: err.message || 'Invalid multipart upload.' });
        return;
      }
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ detail: 'Uploaded photo exceeds the maximum allowed size (15 MB).' });
        return;
      }
      if (err.type === 'entity.too.large') {
        res.status(413).json({ detail: 'Request payload exceeds the maximum allowed size (5 MB).' });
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
      if (status >= 500) {
        console.error('[MessMate Error]', err);
        res.status(status).json({ detail: 'Internal server error.' });
        return;
      }
      res.status(status).json({ detail: err.message || 'Request error.' });
    }
  );

  return app;
}

const isDirectEntry = (() => {
  try {
    return (
      Boolean(process.argv[1]) &&
      fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
})();

if (isDirectEntry) {
  const catalog = loadFoodCatalog();
  const app = createApp(store);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `MessMate server running on http://0.0.0.0:${PORT} (${catalog.length} certified foods loaded, SQLite persistence enabled)`
    );
  });
}
