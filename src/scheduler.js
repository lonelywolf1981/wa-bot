// src/scheduler.js
import cron from 'node-cron';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export class Scheduler {
  constructor(logger, timezone) {
    this.logger = logger;
    this.tz = timezone || 'Asia/Almaty';
    this.jobs = [];
  }

  clear() { for (const job of this.jobs) job.stop(); this.jobs = []; }

  async withJitter(fn) {
    const jitter = Math.floor(Math.random() * 2000); // 0..2s
    if (jitter) await sleep(jitter);
    return fn();
  }

  // Тихий период — только первые 10 сек часа
  inQuietPeriod(now = new Date()) {
    const sec = now.getSeconds();
    const min = now.getMinutes();
    return min === 0 && sec < 10;
  }

  logTick(kind) {
    const now = new Date();
    const hh = now.getHours().toString().padStart(2,'0');
    const mm = now.getMinutes().toString().padStart(2,'0');
    const ss = now.getSeconds().toString().padStart(2,'0');
    this.logger.info(`[SCHEDULE] Tick ${kind} at ${hh}:${mm}:${ss} (tz=${this.tz})`);
  }

  init(wa, cfg) {
    this.clear();

    // GROUP MESSAGE
    if (cfg?.scheduledMessage?.cron && (cfg?.group?.id || cfg?.group?.name)) {
      const job = cron.schedule(cfg.scheduledMessage.cron, async () => {
        this.logTick('group');
        await this.withJitter(async () => {
          if (wa.isReinitializing()) { this.logger.warn('[SCHEDULE] Skip group: reinit'); return; }
          if (this.inQuietPeriod())   { this.logger.warn('[SCHEDULE] Skip group: quiet period'); return; }
          try {
            await wa.ensureAlive();
            const text = cfg.scheduledMessage.text || 'Hello from WA bot';
            let groupId = cfg.group.id;
            if (!groupId && cfg.group.name) groupId = await wa.findGroupIdByName(cfg.group.name);
            await wa.sendToGroupById(groupId, text);
            this.logger.info(`[SCHEDULE] Sent group message to ${groupId}`);
          } catch (e) {
            this.logger.error(`[SCHEDULE] Group error: ${e.message}`);
            if (/(Session closed|browser has disconnected)/i.test(e.message)) {
              this.logger.warn('[SCHEDULE] Forcing WA reinit after group failure...');
              await wa.safeReinit(5000);
            }
          }
        });
      }, { timezone: this.tz });
      this.jobs.push(job);
      this.logger.info(`[SCHEDULE] Group job scheduled: "${cfg.scheduledMessage.cron}" tz=${this.tz}`);
    }

    // HEALTHCHECK
    if (cfg?.healthcheck?.cron && cfg?.healthcheck?.to) {
      const job = cron.schedule(cfg.healthcheck.cron, async () => {
        this.logTick('healthcheck');
        await this.withJitter(async () => {
          if (wa.isReinitializing()) { this.logger.warn('[SCHEDULE] Skip healthcheck: reinit'); return; }
          if (this.inQuietPeriod())   { this.logger.warn('[SCHEDULE] Skip healthcheck: quiet period'); return; }
          try {
            await wa.ensureAlive();
            const text = cfg.healthcheck.text || '✅ Bot is alive';
            await wa.sendToNumber(cfg.healthcheck.to, text);
            this.logger.info(`[SCHEDULE] Healthcheck sent to ${cfg.healthcheck.to}`);
          } catch (e) {
            this.logger.error(`[SCHEDULE] Healthcheck error: ${e.message}`);
            if (/(Session closed|browser has disconnected)/i.test(e.message)) {
              this.logger.warn('[SCHEDULE] Forcing WA reinit after healthcheck failure...');
              await wa.safeReinit(5000);
            }
          }
        });
      }, { timezone: this.tz });
      this.jobs.push(job);
      this.logger.info(`[SCHEDULE] Healthcheck job scheduled: "${cfg.healthcheck.cron}" tz=${this.tz}`);
    }
  }
}
