(function () {
  const root = document.documentElement;

  // ===== ТЕМА =====
  const themeToggle = document.getElementById('themeToggle');
  const savedTheme = localStorage.getItem('theme') || 'light';
  root.setAttribute('data-theme', savedTheme);
  themeToggle.addEventListener('click', () => {
    const now = root.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', now);
    localStorage.setItem('theme', now);
  });

  // ===== УВЕДОМЛЕНИЯ =====
  const notices = document.getElementById('notices');
  function pushNotice(type, text, timeout = 3500) {
    const el = document.createElement('div');
    el.className = `notice notice-${type}`;
    el.textContent = text;
    notices.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 250);
    }, timeout);
  }

  // ===== ЭЛЕМЕНТЫ =====
  const stateBadge = document.getElementById('stateBadge');
  const authInfo  = document.getElementById('authInfo');
  const qrBox     = document.getElementById('qrBox');
  const qrImg     = document.getElementById('qrImg');
  const statusPre = document.getElementById('statusPre');

  // Группа
  const groupStatus = document.getElementById('groupStatus');
  const groupCheck  = document.getElementById('groupCheck');
  const groupBy     = document.getElementById('groupBy');
  const groupValue  = document.getElementById('groupValue');
  const groupTime   = document.getElementById('groupTime');
  const groupText   = document.getElementById('groupText');
  const testGroupSend = document.getElementById('testGroupSend');

  // Healthcheck
  const hcTo           = document.getElementById('hcTo');
  const hcMode         = document.getElementById('hcMode');
  const hcEveryMinutes = document.getElementById('hcEveryMinutes');
  const hcEveryHours   = document.getElementById('hcEveryHours');
  const hcOffsetSec    = document.getElementById('hcOffsetSec');
  const hcOffsetMin    = document.getElementById('hcOffsetMin');
  const hcTimeRow      = document.getElementById('hcTimeRow');
  const hcDaysRow      = document.getElementById('hcDaysRow');
  const hcTime         = document.getElementById('hcTime');
  const hcText         = document.getElementById('hcText');
  const testHCSend     = document.getElementById('testHCSend');
  const hcCronRaw      = document.getElementById('hcCronRaw');
  const hcCronPreview  = document.getElementById('hcCronPreview');

  const rows = {
    'interval-min': ['.hcRow-interval-min', '.hcRow-offset', '.hcRow-days'],
    'interval-hr' : ['.hcRow-interval-hr', '.hcRow-offset', '.hcRow-days'],
    'daily'       : ['.hcRow-daily', '.hcRow-days'],
    'custom'      : ['.hcRow-custom']
  };

  function showRowsForMode(mode) {
    document.querySelectorAll('.hcRow').forEach(el => el.classList.add('hidden'));
    (rows[mode] || []).forEach(sel => document.querySelectorAll(sel).forEach(el => el.classList.remove('hidden')));
  }

  function setState(s) { stateBadge.textContent = s; }
  function showQR(dataUrl) {
    if (dataUrl) { qrImg.src = dataUrl; qrBox.classList.remove('hidden'); }
    else { qrBox.classList.add('hidden'); qrImg.src = ''; }
  }

  // ===== Утилиты: дни недели =====
  function getCheckedDays(name) {
    const boxes = Array.from(document.querySelectorAll(`input[name="${name}"]:checked`));
    const vals = boxes.map(b => parseInt(b.value, 10)).map(v => (v === 7 ? 0 : v));
    return vals.sort((a,b)=>a-b);
  }
  function setCheckedDays(name, arr) {
    const set = new Set(arr);
    const boxes = Array.from(document.querySelectorAll(`input[name="${name}"]`));
    boxes.forEach(b => {
      const v = parseInt(b.value, 10);
      const cr = (v === 7 ? 0 : v);
      b.checked = set.has(cr);
    });
  }
  function daysToCronField(days) {
    return (!days || days.length === 0 || days.length === 7) ? '*' : days.join(',');
  }

  // ===== CRON-билдеры =====
  // Каждые N минут с мин/сек сдвигом → minutes = список (offset, offset+N, ... <60)
  function buildCronEveryMinutes(n, sec = 0, minOffset = 0, days = []) {
    const N = parseInt(n, 10);
    const s = clampInt(sec, 0, 59);
    const m0 = clampInt(minOffset, 0, 59);
    if (!N || N < 1 || N > 59) throw new Error('Интервал минут: 1..59');
    const minutes = [];
    for (let m = m0; m < 60; m += N) minutes.push(m);
    const dow = daysToCronField(days);
    return `${s} ${minutes.join(',')} * * * ${dow}`;
  }
  // Каждые N часов с мин/сек сдвигом → hour=*/N, minute=offset, second=offset
  function buildCronEveryHours(n, sec = 0, minOffset = 0, days = []) {
    const N = parseInt(n, 10);
    const s = clampInt(sec, 0, 59);
    const m = clampInt(minOffset, 0, 59);
    if (!N || N < 1 || N > 24) throw new Error('Интервал часов: 1..24');
    const dow = daysToCronField(days);
    return `${s} ${m} */${N} * * ${dow}`;
  }
  // Ежедневно по времени hh:mm(:ss?) + дни
  function buildCronDaily(timeHHMMSS, days = []) {
    if (!timeHHMMSS) throw new Error('Введите время');
    let [h, m, s = '0'] = timeHHMMSS.split(':').map(x => parseInt(x,10));
    if (Number.isNaN(h) || Number.isNaN(m) || Number.isNaN(s)) throw new Error('Неверное время');
    h = clampInt(h, 0, 23); m = clampInt(m, 0, 59); s = clampInt(s, 0, 59);
    const dow = daysToCronField(days);
    return `${s} ${m} ${h} * * ${dow}`;
  }
  function clampInt(v, min, max) {
    v = parseInt(v, 10); if (Number.isNaN(v)) v = 0;
    return Math.max(min, Math.min(max, v));
  }

  // ===== CRON-парсеры (для автозаполнения UI по существующей строке) =====
  function parseCronEveryMinutes(cron) {
    const p = cron.trim().split(/\s+/);
    if (p.length !== 6) return null;
    const [s, m, h, dom, mon, dow] = p;
    if (h !== '*' || dom !== '*' || mon !== '*') return null;
    // m = список минут через запятую, равномерный шаг?
    const arr = m.split(',').map(x => parseInt(x,10)).filter(x => !Number.isNaN(x)).sort((a,b)=>a-b);
    if (arr.length < 2) return null;
    const step = arr[1] - arr[0];
    for (let i = 2; i < arr.length; i++) if (arr[i] - arr[i-1] !== step) return null;
    if (arr[0] + step * (arr.length-1) >= 60) return null;
    return {
      sec: clampInt(s, 0, 59),
      minOffset: clampInt(arr[0], 0, 59),
      everyMin: step,
      days: dow === '*' ? [1,2,3,4,5,6,0] : dow.split(',').map(x=>parseInt(x,10))
    };
  }
  function parseCronEveryHours(cron) {
    const p = cron.trim().split(/\s+/);
    if (p.length !== 6) return null;
    const [s, m, h, dom, mon, dow] = p;
    const mh = h.match(/^\*\/(\d{1,2})$/);
    if (!mh || dom !== '*' || mon !== '*') return null;
    return {
      sec: clampInt(s, 0, 59),
      minOffset: clampInt(m, 0, 59),
      everyHr: clampInt(mh[1], 1, 24),
      days: dow === '*' ? [1,2,3,4,5,6,0] : dow.split(',').map(x=>parseInt(x,10))
    };
  }
  function parseCronDaily(cron) {
    const p = cron.trim().split(/\s+/);
    if (p.length !== 6) return null;
    const [s, m, h, dom, mon, dow] = p;
    if (dom !== '*' || mon !== '*') return null;
    return {
      time: `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`,
      days: dow === '*' ? [1,2,3,4,5,6,0] : dow.split(',').map(x=>parseInt(x,10))
    };
  }

  function previewCron() {
    try {
      const days = getCheckedDays('hcDays');
      let cron;
      if (hcMode.value === 'interval-min') {
        cron = buildCronEveryMinutes(hcEveryMinutes.value, hcOffsetSec.value, hcOffsetMin.value, days);
      } else if (hcMode.value === 'interval-hr') {
        cron = buildCronEveryHours(hcEveryHours.value, hcOffsetSec.value, hcOffsetMin.value, days);
      } else if (hcMode.value === 'daily') {
        cron = buildCronDaily(hcTime.value, days);
      } else {
        cron = (hcCronRaw.value || '').trim();
      }
      hcCronPreview.textContent = cron || '';
    } catch (e) {
      hcCronPreview.textContent = `Ошибка: ${e.message}`;
    }
  }

  function updateHcModeUI() {
    showRowsForMode(hcMode.value);
    previewCron();
  }

  // ===== Загрузка статуса / автозаполнение =====
  async function loadStatus() {
    const res = await fetch('/api/status');
    const j = await res.json();
    statusPre.textContent = JSON.stringify(j, null, 2);

    // Группа
    if (j.group) {
      groupBy.value = j.group.id ? 'id' : 'name';
      groupValue.value = j.group.id || j.group.name || '';
    }
    if (j.scheduledMessage?.cron) {
      const parsed = parseCronDaily(j.scheduledMessage.cron);
      if (parsed) {
        // daily HH:MM (секунды отбрасываем визуально)
        const [HH,MM] = parsed.time.split(':');
        groupTime.value = `${HH}:${MM}`;
        setCheckedDays('groupDays', parsed.days);
      }
      groupText.value = j.scheduledMessage.text || '';
    }

    // Healthcheck
    if (j.healthcheck?.cron) {
      const c = j.healthcheck.cron.trim();
      hcTo.value = j.healthcheck.to || '';
      hcText.value = j.healthcheck.text || '';

      const pMin = parseCronEveryMinutes(c);
      const pHr  = parseCronEveryHours(c);
      const pDay = parseCronDaily(c);

      if (pMin) {
        hcMode.value = 'interval-min';
        hcEveryMinutes.value = pMin.everyMin;
        hcOffsetSec.value = pMin.sec;
        hcOffsetMin.value = pMin.minOffset;
        setCheckedDays('hcDays', pMin.days);
      } else if (pHr) {
        hcMode.value = 'interval-hr';
        hcEveryHours.value = pHr.everyHr;
        hcOffsetSec.value = pHr.sec;
        hcOffsetMin.value = pHr.minOffset;
        setCheckedDays('hcDays', pHr.days);
      } else if (pDay) {
        hcMode.value = 'daily';
        hcTime.value = pDay.time;       // HH:MM:SS
        setCheckedDays('hcDays', pDay.days);
      } else {
        hcMode.value = 'custom';
        hcCronRaw.value = c;
      }
    }

    setState(j?.status?.ready ? 'READY' : 'NOT READY');
    authInfo.textContent = j?.status?.ready ? 'Клиент WhatsApp готов' : 'Ожидание авторизации...';

    updateHcModeUI();
  }

  // Socket.IO
  const ioClient = io();
  ioClient.on('qr', (payload) => { showQR(payload?.dataUrl || null); });
  ioClient.on('status', (st) => {
    setState(st?.state || 'UNKNOWN');
    if (st?.state === 'READY') {
      showQR(null); authInfo.textContent = 'Клиент WhatsApp готов'; loadStatus();
      pushNotice('success', 'Клиент готов');
    } else if (st?.state === 'AUTHENTICATED') {
      pushNotice('info', 'Аутентификация прошла успешно');
    } else if (st?.state === 'AUTH_FAILURE') {
      pushNotice('error', 'Ошибка аутентификации: требуется повторная авторизация');
    } else if (st?.state === 'DISCONNECTED') {
      pushNotice('warn', 'Клиент отключён');
    }
  });

  // ===== Проверка группы =====
  function setGroupStatus(kind, text) {
    const classes = { ok:'badge-ok', notfound:'badge-err', notmember:'badge-warn', '':'' };
    const labels  = { ok:'все ок', notfound:'группа не найдена', notmember:'бот не в группе', '':'не проверено' };
    groupStatus.textContent = text || labels[kind] || 'не проверено';
    groupStatus.className = `badge badge-sm ${classes[kind] || ''}`;
  }

  async function checkGroup() {
    const value = groupValue.value.trim();
    if (!value) { setGroupStatus('', 'не проверено'); pushNotice('warn','Укажите имя/ID группы'); return; }
    const by = groupBy.value;
    const r = await fetch('/api/group/verify', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ value, by })
    });
    const j = await r.json();
    if (!j.ok) { setGroupStatus('notfound', 'ошибка'); pushNotice('error', 'Ошибка проверки: ' + j.error); return; }
    if (j.found) {
      if (j.isMember) { setGroupStatus('ok'); pushNotice('success','Группа найдена и бот в участниках'); }
      else { setGroupStatus('notmember'); pushNotice('warn','Группа найдена, но бота нет в участниках'); }
    } else setGroupStatus('notfound');
  }
  groupCheck.addEventListener('click', checkGroup);
  groupValue.addEventListener('blur', () => { if (groupValue.value.trim()) checkGroup(); });
  groupBy.addEventListener('change', () => setGroupStatus('', 'не проверено'));

  // ===== Сохранение — ГРУППА =====
  document.getElementById('groupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const st = await (await fetch('/api/status')).json();
      const isId = groupBy.value === 'id';
      const days = getCheckedDays('groupDays');

      // Группа — всегда daily HH:MM (секунды берём 0)
      const [HH,MM] = (groupTime.value || '00:00').split(':');
      const cron = `0 ${parseInt(MM,10)} ${parseInt(HH,10)} * * ${daysToCronField(days)}`;

      const payload = {
        timezone: st.timezone || 'Asia/Almaty',
        web: st.web || { port: 3333, host: '0.0.0.0', adminToken: '' },
        logging: st.logging || { level: 'info', dir: 'logs' },
        group: isId
          ? { by: 'id', id: groupValue.value.trim() }
          : { by: 'name', name: groupValue.value.trim(), id: '' },
        scheduledMessage: { cron, text: groupText.value },
        healthcheck: st.healthcheck || null
      };

      const res = await fetch('/api/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await res.json();
      if (!j.ok) return pushNotice('error', 'Ошибка: ' + j.error);
      await loadStatus();
      pushNotice('success', 'Настройки группы сохранены');
    } catch (e2) {
      pushNotice('error', 'Ошибка сохранения: ' + e2.message);
    }
  });

  // ===== Режим Healthcheck — переключение/превью =====
  hcMode.addEventListener('change', updateHcModeUI);
  [hcEveryMinutes, hcEveryHours, hcOffsetSec, hcOffsetMin, hcTime, hcCronRaw].forEach(el => {
    if (el) el.addEventListener('input', previewCron);
  });
  document.querySelectorAll('input[name="hcDays"]').forEach(el => el.addEventListener('change', previewCron));

  // ===== Сохранение — HEALTHCHECK =====
  document.getElementById('hcForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const st = await (await fetch('/api/status')).json();
      const days = getCheckedDays('hcDays');

      let cron;
      if (hcMode.value === 'interval-min') {
        cron = buildCronEveryMinutes(hcEveryMinutes.value, hcOffsetSec.value, hcOffsetMin.value, days);
      } else if (hcMode.value === 'interval-hr') {
        cron = buildCronEveryHours(hcEveryHours.value, hcOffsetSec.value, hcOffsetMin.value, days);
      } else if (hcMode.value === 'daily') {
        cron = buildCronDaily(hcTime.value, days);
      } else {
        cron = (hcCronRaw.value || '').trim();
        if (!/^\S+(\s+\S+){5}$/.test(cron)) throw new Error('Введите валидную 6-полюсную CRON-строку');
      }

      const payload = {
        timezone: st.timezone || 'Asia/Almaty',
        web: st.web || { port: 3333, host: '0.0.0.0', adminToken: '' },
        logging: st.logging || { level: 'info', dir: 'logs' },
        group: st.group || null,
        scheduledMessage: st.scheduledMessage || null,
        healthcheck: { cron, to: hcTo.value.trim(), text: hcText.value }
      };

      const res = await fetch('/api/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const j = await res.json();
      if (!j.ok) return pushNotice('error', 'Ошибка: ' + j.error);
      await loadStatus();
      pushNotice('success', 'Настройки самодиагностики сохранены');
    } catch (e2) {
      pushNotice('error', 'Ошибка сохранения: ' + e2.message);
    }
  });

  // ===== Тесты =====
  testGroupSend.addEventListener('click', async () => {
    const to = groupValue.value.trim();
    const text = groupText.value || 'Тестовое сообщение';
    const res = await fetch('/api/test-send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, text, isGroup: true })
    });
    const j = await res.json();
    if (j.ok) pushNotice('success','Тест отправлен'); else pushNotice('error','Ошибка: ' + j.error);
  });

  testHCSend.addEventListener('click', async () => {
    const to = hcTo.value.trim();
    const text = hcText.value || 'Тестовый пинг';
    const res = await fetch('/api/test-send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to, text, isGroup: false })
    });
    const j = await res.json();
    if (j.ok) pushNotice('success','Тест отправлен'); else pushNotice('error','Ошибка: ' + j.error);
  });

  // Init
  loadStatus().then(previewCron);
})();
