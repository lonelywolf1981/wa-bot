// src/server.js
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import bodyParser from 'body-parser';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';

import { createLogger } from './logger.js';
import { readConfig, writeConfig } from './config.js';
import { WAClient } from './waClient.js';
import { Scheduler } from './scheduler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Глубокое слияние конфигов
function mergeDeep(target = {}, source = {}) {
  const out = { ...target };
  for (const [k, v] of Object.entries(source || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = mergeDeep(target[k] || {}, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function main() {
  // 1. Читаем конфиг и поднимаем логгер
  let cfg = await readConfig();
  const logDir = cfg?.logging?.dir || 'logs';
  const logLevel = cfg?.logging?.level || 'info';
  const logger = createLogger(path.resolve(__dirname, '..', logDir), logLevel);

  // 2. Создаём Express + Socket.IO
  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server, { cors: { origin: '*' } });

  app.use(cors());
  app.use(bodyParser.json());
  app.use(express.static(path.resolve(__dirname, '..', 'public')));

  // 3. Создаём WA-клиент и планировщик, но НЕ ждём init перед запуском сервера
  const wa = new WAClient(logger);
  const scheduler = new Scheduler(logger, cfg.timezone || 'Asia/Almaty');

  // Прокидываем события WA в веб-сокеты
  wa.on('qr', (data) => io.emit('qr', data));
  wa.on('status', (st) => io.emit('status', st));

  // 4. Фоновая инициализация WhatsApp-клиента
  const startWaAndScheduler = async () => {
    try {
      logger.info('[BOOT] Starting WA client init in background...');
      await wa.init();
      logger.info('[BOOT] WA client initialized');

      // После успешного старта перечитаем конфиг и поднимем расписание
      try {
        cfg = await readConfig();
      } catch (e) {
        logger.warn(`[BOOT] Failed to reload config after WA init: ${e.message}`);
      }

      scheduler.init(wa, cfg);
      logger.info('[BOOT] Scheduler initialized');
    } catch (e) {
      logger.error(`[BOOT] WA init failed: ${e.message}`);
      // UI уже запущен, просто отдадим статус об ошибке
      io.emit('status', { state: 'ERROR', error: e.message });
    }
  };

  // Запускаем init WA в фоне, без падения main()
  startWaAndScheduler().catch((e) =>
    logger.error(`[BOOT] Unexpected error in startWaAndScheduler: ${e.message}`)
  );

  // 5. REST API

  // Статус приложения + конфиг
  app.get('/api/status', async (_req, res) => {
    try {
      const freshCfg = await readConfig();
      const status = await wa.getStatus();
      res.json({
        ok: true,
        status,
        timezone: freshCfg.timezone || 'Asia/Almaty',
        scheduledMessage: freshCfg.scheduledMessage || null,
        healthcheck: freshCfg.healthcheck || null,
        group: freshCfg.group || null,
        web: freshCfg.web || null,
        logging: freshCfg.logging || null
      });
    } catch (e) {
      logger.error(`[API:/status] ${e.message}`);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Проверка группы
  app.post('/api/group/verify', async (req, res) => {
    try {
      const { value, by } = req.body || {};
      if (!value) return res.json({ ok: false, error: 'Empty group value' });
      const treatAsId = by === 'id' || (value.endsWith && value.endsWith('@g.us'));
      const info = await wa.verifyGroup(value, treatAsId);
      res.json({ ok: true, ...info });
    } catch (e) {
      logger.error(`[API:/group/verify] ${e.message}`);
      res.json({ ok: false, error: e.message });
    }
  });

  // Тестовая отправка
  app.post('/api/test-send', async (req, res) => {
    const { to, text, isGroup } = req.body || {};
    try {
      if (!wa.isReady()) {
        return res.status(400).json({ ok: false, error: 'WA client is not ready' });
      }

      if (isGroup) {
        let gid = to;
        if (!gid || !gid.endsWith('@g.us')) {
          gid = await wa.findGroupIdByName(to);
        }
        await wa.sendToGroupById(gid, text || 'Тестовое сообщение');
      } else {
        await wa.sendToNumber(to, text || 'Тестовое сообщение');
      }

      res.json({ ok: true });
    } catch (e) {
      logger.error(`[API:/test-send] ${e.message}`);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // Сохранение конфигурации
  app.post('/api/config', async (req, res) => {
    try {
      const incoming = req.body || {};
      const existing = await readConfig();
      const merged = mergeDeep(existing, incoming);
      await writeConfig(merged);

      // Обновим локальный cfg и переинициализируем расписание
      cfg = merged;
      scheduler.init(wa, merged);

      res.json({ ok: true, saved: merged });
    } catch (e) {
      logger.error(`[API:/config] ${e.message}`);
      res.status(400).json({ ok: false, error: e.message });
    }
  });

  // Сброс сессии LocalAuth (ручной)
  app.post('/api/session/reset', async (_req, res) => {
    try {
      await wa.safeReinit(0, { wipe: true }); // с вайпом
      res.json({ ok: true });
    } catch (e) {
      logger.error(`[API:/session/reset] ${e.message}`);
      res.status(500).json({ ok: false, error: e.message });
    }
  });

  // 6. Стартуем веб-сервер
  const port = (cfg.web && cfg.web.port) || 3333;
  const host = (cfg.web && cfg.web.host) || 'localhost';

  server.listen(port, host, () => {
    logger.info(`[WEB] UI listening on http://${host}:${port}`);
  });
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
