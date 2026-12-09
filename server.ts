import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { createApiApp, ensureAppInitialized } from './server/app.ts';
import { closeDatabase, isServerlessRuntime, logTechnical } from './server/db.ts';
import { setupWebSocket } from './server/realtime.ts';
import { runAutoAbsenceJob } from './server/pointsAndAttendance.ts';
import {
  runScheduledTelegramCron,
  startTelegramPollingLoop,
  stopTelegramPollingLoop,
} from './server/telegram.ts';

async function bootstrap() {
  await ensureAppInitialized();

  let schedulerTimer: ReturnType<typeof setInterval> | null = null;
  if (!isServerlessRuntime()) {
    startTelegramPollingLoop();
    const runTick = async () => {
      await runAutoAbsenceJob({ forceRun: false }).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Scheduled auto-absence error:', msg);
        void logTechnical('error', 'scheduler_auto_absence', 'خطأ في مجدول الغياب التلقائي', msg).catch(
          () => undefined
        );
      });
      await runScheduledTelegramCron().catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Scheduled Telegram cron error:', msg);
        void logTechnical('error', 'scheduler_telegram', 'خطأ في مجدول تقارير تليجرام', msg).catch(
          () => undefined
        );
      });
    };
    void runTick();
    schedulerTimer = setInterval(() => {
      void runTick();
    }, 30_000);
  }

  const app = createApiApp();

  const server = http.createServer(app);
  setupWebSocket(server);

  const isProd =
    process.env.NODE_ENV === 'production' &&
    fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));

  if (!isProd) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { overlay: false },
        ws: hmrDisabled ? false : { server, path: '/__vite_hmr' },
        watch: hmrDisabled ? null : undefined,
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url) { return url; }
export function createHotContext() {
  return {
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
    data: {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath);
          if (
            baseName === 'sw.js' ||
            baseName === 'registerSW.js' ||
            baseName === 'manifest.webmanifest' ||
            baseName === 'index.html' ||
            /^workbox-.*\.js$/i.test(baseName)
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Dar Al-Quran dedicated server listening on http://0.0.0.0:${port}`);
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down cleanly...`);
    stopTelegramPollingLoop();
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 4000);
    });
    await closeDatabase().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void gracefulShutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void gracefulShutdown('SIGINT');
  });
}

bootstrap().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
