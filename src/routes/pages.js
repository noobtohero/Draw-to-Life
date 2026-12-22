import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { PUBLIC_BUILD_DIR, SIMULATED_PLAYER_ENABLED } from '../config.js';

export const PAGES = Object.freeze({
  '/': 'index.html',
  '/create': 'create.html',
  '/play': 'play.html',
});

// Pages whose path carries an id are served from the same document; the client
// reads the id from the URL.
export const PARAMETERISED_PAGES = Object.freeze({
  '/cards/:cardId': 'cards.html',
  '/characters/:characterId': 'characters.html',
});

// Pages that only exist while a feature flag is enabled.
export const CONDITIONAL_PAGES = Object.freeze({
  '/simulate': { file: 'simulate.html', enabled: SIMULATED_PLAYER_ENABLED },
});

const FEATURE_DISABLED_PAGE = `<!doctype html>
<html lang="th"><head><meta charset="utf-8"><title>ไม่พบหน้า</title></head>
<body style="font-family:system-ui;padding:2rem">
<h1>ไม่พบหน้านี้</h1>
<p>หน้าจำลองถูกปิดใช้งาน เปิดได้เฉพาะในเครื่องพัฒนาที่ตั้งค่า SIMULATED_PLAYER_ENABLED=true</p>
</body></html>`;

// Vite emits content-hashed file names under /assets, so they can be cached
// indefinitely. The HTML documents themselves reference those hashes and are
// therefore revalidated on every request.
export const ASSET_CACHE_MAX_AGE = '30d';

const BUILD_MISSING_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Build required</title></head>
<body style="font-family:system-ui;padding:2rem">
<h1>Frontend build missing</h1>
<p>The compiled frontend was not found. Run <code>npm run build</code> and restart the server.</p>
</body></html>`;

export function createPagesRouter({ buildDir = PUBLIC_BUILD_DIR } = {}) {
  const router = express.Router();

  router.get('/favicon.svg', (req, res) => {
    const filePath = path.join(buildDir, 'favicon.svg');
    if (!existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.set('Cache-Control', 'public, max-age=86400');
    res.type('image/svg+xml').sendFile(filePath);
  });

  router.use(
    '/assets',
    express.static(path.join(buildDir, 'assets'), {
      immutable: true,
      maxAge: ASSET_CACHE_MAX_AGE,
    }),
  );

  for (const [route, file] of Object.entries(PAGES)) {
    router.get(route, (req, res) => {
      const filePath = path.join(buildDir, file);
      if (!existsSync(filePath)) {
        res.status(503).type('html').send(BUILD_MISSING_PAGE);
        return;
      }
      res.set('Cache-Control', 'no-cache');
      res.sendFile(filePath);
    });
  }

  for (const [route, file] of Object.entries(PARAMETERISED_PAGES)) {
    router.get(route, (req, res) => {
      const filePath = path.join(buildDir, file);
      if (!existsSync(filePath)) {
        res.status(503).type('html').send(BUILD_MISSING_PAGE);
        return;
      }
      res.set('Cache-Control', 'no-cache');
      res.sendFile(filePath);
    });
  }

  for (const [route, page] of Object.entries(CONDITIONAL_PAGES)) {
    router.get(route, (req, res) => {
      if (!page.enabled) {
        res.status(404).type('html').send(FEATURE_DISABLED_PAGE);
        return;
      }
      const filePath = path.join(buildDir, page.file);
      if (!existsSync(filePath)) {
        res.status(503).type('html').send(BUILD_MISSING_PAGE);
        return;
      }
      res.set('Cache-Control', 'no-cache');
      res.sendFile(filePath);
    });
  }

  return router;
}
