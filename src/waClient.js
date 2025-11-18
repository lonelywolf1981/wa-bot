// src/waClient.js
import EventEmitter from 'events';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import pkg from 'whatsapp-web.js';
import QRCode from 'qrcode';

const { Client, LocalAuth } = pkg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export class WAClient extends EventEmitter {
  constructor(logger) {
    super();
    this.logger = logger;
    this._ready = false;
    this._client = null;
    this._groupCache = new Map();
    this._reinitInProgress = false;
    this._keepAliveTimer = null;

    // где лежит LocalAuth
    this._authPath = path.resolve(__dirname, '..', 'storage', 'auth');
    if (!fs.existsSync(this._authPath)) fs.mkdirSync(this._authPath, { recursive: true });
  }

  async wipeSession() {
    try {
      this.logger.warn(`[WA] Wiping LocalAuth at ${this._authPath} ...`);
      fs.rmSync(this._authPath, { recursive: true, force: true });
      fs.mkdirSync(this._authPath, { recursive: true });
      this.logger.warn(`[WA] LocalAuth wiped`);
    } catch (e) {
      this.logger.error(`[WA] Failed to wipe LocalAuth: ${e.message}`);
    }
  }

  _buildClient() {
    const executablePath = process.env.PUPPETEER_EXECUTABLE_PATH || undefined;
    if (executablePath) {
      this.logger.info(`[WA] Using browser: ${executablePath}`);
    } else {
      this.logger.info('[WA] Using Puppeteer bundled Chromium (PUPPETEER_EXECUTABLE_PATH not set)');
    }

    return new Client({
      authStrategy: new LocalAuth({ dataPath: this._authPath }), // нельзя указывать userDataDir при LocalAuth
      puppeteer: {
        headless: true,
        pipe: true, // стабильнее на Windows
        executablePath,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-background-timer-throttling',
          '--no-first-run',
          '--no-default-browser-check',
          '--disable-features=CalculateNativeWinOcclusion',
          '--no-zygote'
        ],
        protocolTimeout: 120000
      },
      takeoverOnConflict: true,
      takeoverTimeoutMs: 10_000,
      // если WA потребует переавторизацию — клиент сам рестартанётся;
      // мы дополнительно стираем сессию в хэндлере auth_failure
      restartOnAuthFail: true,
      authTimeoutMs: 90_000
    });
  }

  _wireEvents() {
    this._client.on('qr', async (qr) => {
      this.logger.info('[WA] QR received, sending to UI');
      try {
        const dataUrl = await QRCode.toDataURL(qr);
        this.emit('qr', { dataUrl });
      } catch (e) {
        this.logger.error(`[WA] QR generation failed: ${e.message}`);
      }
    });

    this._client.on('loading_screen', (percent, message) => {
      this.emit('status', { state: 'LOADING', percent, message });
    });

    this._client.on('authenticated', () => {
      this.logger.info('[WA] Authenticated');
      this.emit('status', { state: 'AUTHENTICATED' });
      this.emit('qr', { dataUrl: null });
    });

    this._client.on('auth_failure', async (msg) => {
      this._ready = false;
      this.logger.error(`[WA] Auth failure: ${msg}`);
      this.emit('status', { state: 'AUTH_FAILURE', message: msg });
      // Сессия битая → очищаем и реинициализируем
      await this.safeReinit(3000, { wipe: true });
    });

    this._client.on('ready', () => {
      this._ready = true;
      this.logger.info('[WA] READY');
      this.emit('status', { state: 'READY' });
      this.emit('qr', { dataUrl: null });
    });

    this._client.on('change_state', (state) => {
      this.logger.info(`[WA] State changed: ${state}`);
      this.emit('status', { state });
    });

    this._client.on('disconnected', async (reason) => {
      this._ready = false;
      this.logger.error(`[WA] Disconnected: ${reason}`);
      this.emit('status', { state: 'DISCONNECTED', reason });
      // при обычном дисконнекте сессию НЕ трогаем
      await this.safeReinit(3000, { wipe: false });
    });
  }

  async waitForReady(timeoutMs = 60000) {
    if (this._ready) return;
    this.logger.info(`[WA] Waiting for READY (timeout ${timeoutMs}ms)...`);
    await new Promise((resolve, reject) => {
      const onReady = () => {
        clearTimeout(timer);
        this._client?.off?.('auth_failure', onFail);
        resolve();
      };
      const onFail = (msg) => {
        clearTimeout(timer);
        this._client?.off?.('ready', onReady);
        reject(new Error(`Auth failure during wait: ${msg || 'unknown'}`));
      };
      const timer = setTimeout(() => {
        this._client?.off?.('ready', onReady);
        this._client?.off?.('auth_failure', onFail);
        reject(new Error('Timeout waiting for READY'));
      }, timeoutMs);

      this._client.once('ready', onReady);
      this._client.once('auth_failure', onFail);
    });
  }

  _startKeepAlive() {
    if (this._keepAliveTimer) clearInterval(this._keepAliveTimer);
    this._keepAliveTimer = setInterval(async () => {
      try {
        if (!this._reinitInProgress) {
          await this._client?.getState?.();
        }
      } catch { /* тихо */ }
    }, 120000).unref();
  }

  async _initOnce() {
    this._client = this._buildClient();
    this._wireEvents();
    await this._client.initialize();
    await this.waitForReady(90_000);
    this._startKeepAlive();
  }

  async init() {
    // Первая попытка: обычная
    try {
      await this._initOnce();
      this.logger.info('[WA] Initialized');
      return;
    } catch (e) {
      this.logger.error(`[WA] Init failed (1st): ${e.message}`);
    }

    // Если READY не наступил → считаем, что сессия могла протухнуть; чистим и пробуем ещё раз
    await this.wipeSession();
    try {
      await this._initOnce();
      this.logger.info('[WA] Initialized after wiping session');
    } catch (e2) {
      this.logger.error(`[WA] Init failed (after wipe): ${e2.message}`);
      throw e2;
    }
  }

  isReady() { return this._ready; }
  isReinitializing() { return !!this._reinitInProgress; }

  async _getStateWithRetries(retries = 3, delayMs = 700) {
    let lastErr;
    for (let i = 0; i < retries; i++) {
      try {
        const s = await this._client?.getState();
        if (s) return s;
      } catch (e) {
        lastErr = e;
        await sleep(delayMs);
      }
    }
    if (lastErr) throw lastErr;
    return null;
  }

  async ensureAlive() {
    try {
      const state = await this._getStateWithRetries(3, 700);
      if (!state || state === 'CONFLICT' || state === 'UNLAUNCHED') {
        this.logger.warn(`[WA] ensureAlive: bad state=${state}, reinit...`);
        await this.safeReinit(2000, { wipe: false });
      }
    } catch (e) {
      this.logger.warn(`[WA] ensureAlive error (${e.message}), reinit...`);
      await this.safeReinit(2000, { wipe: false });
    }
    if (!this._ready) throw new Error('WhatsApp client is not READY yet.');
  }

  async safeReinit(delayMs = 0, opts = { wipe: false }) {
    if (this._reinitInProgress) return;
    this._reinitInProgress = true;
    try {
      if (delayMs) await sleep(delayMs);
      try { await this._client?.destroy?.(); } catch { /* ignore */ }

      if (opts?.wipe) await this.wipeSession();

      this._ready = false;
      this._client = this._buildClient();
      this._wireEvents();
      this.logger.warn('[WA] Reinitializing client...');
      await this._client.initialize();
      await this.waitForReady(90_000);
      this._startKeepAlive();
      this.logger.info('[WA] Reinit complete, READY');
    } catch (e) {
      this.logger.error(`[WA] Reinitialize failed: ${e.message}`);
    } finally {
      this._reinitInProgress = false;
    }
  }

  async ensureReadyOrThrow() {
    if (!this._ready) throw new Error('WhatsApp client is not READY yet.');
  }

  normalizePhoneToJid(phone) {
    const digits = (phone || '').replace(/\D/g, '');
    if (!digits) throw new Error('Invalid phone');
    return `${digits}@c.us`;
  }

  async sendToNumber(phone, text) {
    await this.ensureReadyOrThrow();
    const jid = this.normalizePhoneToJid(phone);
    this.logger.info(`[WA] Sending to number ${jid}: ${text}`);
    return this._client.sendMessage(jid, text);
  }

  async sendToGroupById(groupId, text) {
    await this.ensureReadyOrThrow();
    if (!groupId || !groupId.endsWith('@g.us')) {
      throw new Error('Invalid group id (must end with @g.us)');
    }
    this.logger.info(`[WA] Sending to group ${groupId}: ${text}`);
    return this._client.sendMessage(groupId, text);
  }

  async findGroupIdByName(name) {
    if (!name) throw new Error('Group name is empty');
    if (this._groupCache.has(name)) return this._groupCache.get(name);
    await this.ensureReadyOrThrow();
    const chats = await this._client.getChats();
    const group = chats.find(c => c.isGroup && c.name && c.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (!group) throw new Error(`Group with name '${name}' not found`);
    this._groupCache.set(name, group.id._serialized);
    return group.id._serialized;
  }

  async verifyGroup(input, treatAsId = false) {
    await this.ensureReadyOrThrow();
    let groupId = input;
    if (!treatAsId) {
      groupId = await this.findGroupIdByName(input);
    } else if (!groupId.endsWith('@g.us')) {
      throw new Error('Invalid group id (must end with @g.us)');
    }

    const chat = await this._client.getChatById(groupId);
    const me = this._client.info?.wid?._serialized || '';
    let isMember = false;
    try {
      if (chat?.isGroup && Array.isArray(chat.participants) && me) {
        isMember = chat.participants.some(p => p.id?._serialized === me);
      }
    } catch { /* ignore */ }

    return { found: true, id: groupId, name: chat?.name || null, isMember };
  }

  async getStatus() {
    return { ready: this._ready, info: this._client?.info || null };
  }
}
