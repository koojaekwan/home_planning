/* ─────────────────────────────────────────────────────────────
   store.js — 데이터 저장소
   · 기본값 내장으로 별도 키 입력 없이 Supabase 자동 연결
   · localStorage 캐시 및 오프라인 폴백 지원
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  const KEYS = {
    items: 'homecare.items.v1',
    logs: 'homecare.logs.v1',
    supabase: 'homecare.supabase.v1',
    notified: 'homecare.notified.v1',
    view: 'homecare.view.v1',
    filter: 'homecare.filter.v1',
    seeded: 'homecare.seeded.v1',
    vapid: 'homecare.vapid.v1'
  };

  const DEFAULT_SUPABASE = {
    url: 'https://piogckdcnwyerwyhzmhi.supabase.co',
    key: 'sb_publishable_Y-_fHW_c1-3HaZe6wBnmPQ_cwJmR-ed'
  };

  const T_ITEMS = 'care_items';
  const T_LOGS = 'care_logs';
  const DAY = 86400000;

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10);
  }

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* 저장 공간 부족 등 — 무시 */
    }
  }

  function normalizeUrl(rawUrl) {
    let u = String(rawUrl || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/rest\/v1$/i, '');
    return u;
  }

  function readConfig() {
    const cfg = readJSON(KEYS.supabase, null);
    const url = normalizeUrl((cfg && cfg.url) || DEFAULT_SUPABASE.url);
    const key = String((cfg && cfg.key) || DEFAULT_SUPABASE.key).trim();
    if (!url || !key) return { url: DEFAULT_SUPABASE.url, key: DEFAULT_SUPABASE.key };
    return { url: url, key: key };
  }

  function isJwt(key) {
    return typeof key === 'string' && key.split('.').length === 3 && key.startsWith('eyJ');
  }

  function sbHeaders(cfg, extra) {
    const headers = {
      apikey: cfg.key,
      'Content-Type': 'application/json'
    };
    if (isJwt(cfg.key)) {
      headers.Authorization = 'Bearer ' + cfg.key;
    }
    return Object.assign(headers, extra || {});
  }

  async function sbRequest(cfg, path, opts) {
    const options = opts || {};
    const headers = sbHeaders(cfg, options.headers);
    if (options.prefer) headers.Prefer = options.prefer;

    let res;
    try {
      res = await fetch(cfg.url + '/rest/v1/' + path, {
        method: options.method || 'GET',
        headers: headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body)
      });
    } catch (e) {
      throw new Error('서버에 연결할 수 없습니다. URL을 확인해 주세요.');
    }

    if (!res.ok) {
      let detail = '';
      try { detail = await res.text(); } catch (e) { /* noop */ }
      let msg = 'Supabase 오류 ' + res.status;
      try {
        const parsed = JSON.parse(detail);
        if (parsed && (parsed.message || parsed.hint)) {
          msg += ' · ' + (parsed.message || '') + (parsed.hint ? ' (' + parsed.hint + ')' : '');
        }
      } catch (e) {
        if (detail) msg += ' · ' + detail.slice(0, 160);
      }
      throw new Error(msg);
    }

    const text = await res.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch (e) { return null; }
  }

  const SEED = [
    { name: '화장실 청소',        icon: '🚽', category: '위생', cycle: 7,   done: 8,   note: '변기·세면대·바닥' },
    { name: '욕실 배수구 청소',   icon: '🚿', category: '위생', cycle: 14,  done: 16,  note: '머리카락 제거' },
    { name: '화분 물주기',        icon: '🪴', category: '생활', cycle: 3,   done: 1,   note: '잎 상태 확인' },
    { name: '마루 청소',          icon: '🧹', category: '청소', cycle: 7,   done: 5,   note: '청소기 + 물걸레' },
    { name: '침구 세탁',          icon: '🛏️', category: '세탁', cycle: 14,  done: 12,  note: '이불·베개 커버' },
    { name: '에어컨 필터 청소',   icon: '❄️', category: '가전', cycle: 30,  done: 22,  note: '필터 물세척 후 완전 건조' },
    { name: '세탁기 통세척',      icon: '🧺', category: '가전', cycle: 30,  done: 33,  note: '통세척 코스' },
    { name: '냉장고 정리',        icon: '🧊', category: '주방', cycle: 30,  done: 10,  note: '유통기한 확인' },
    { name: '창틀 청소',          icon: '🪟', category: '청소', cycle: 60,  done: 40,  note: '먼지·물때' },
    { name: '소파 커버 세탁',     icon: '🛋️', category: '세탁', cycle: 90,  done: 85,  note: '찬물 단독 세탁' },
    { name: '전열교환기 필터',    icon: '🌬️', category: '가전', cycle: 90,  done: 60,  note: '필터 교체 주기 확인' },
    { name: '정수기 필터 교체',   icon: '💧', category: '가전', cycle: 120, done: 30,  note: '정수기 표시등 확인' }
  ];

  function makeSeed() {
    const now = Date.now();
    const items = SEED.map(function (d, i) {
      const done = new Date(now - d.done * DAY);
      done.setHours(10, 0, 0, 0);
      return {
        id: uuid(),
        name: d.name,
        icon: d.icon,
        category: d.category,
        cycle_days: d.cycle,
        last_done_at: done.toISOString(),
        note: d.note,
        sort_order: i,
        created_at: new Date(now).toISOString()
      };
    });

    const logs = items.map(function (it) {
      return {
        id: uuid(),
        item_id: it.id,
        item_name: it.name,
        icon: it.icon,
        done_at: it.last_done_at,
        note: ''
      };
    });

    return { items: items, logs: logs };
  }

  const DB = {
    mode: 'local',
    cfg: null,
    items: [],
    logs: [],
    lastError: null,
    onError: null,
    onChange: null,

    initLocal() {
      this.cfg = readConfig();
      if (this.cfg) {
        writeJSON(KEYS.supabase, this.cfg);
      }

      this.items = readJSON(KEYS.items, []);
      this.logs = readJSON(KEYS.logs, []);

      if (!Array.isArray(this.items)) this.items = [];
      if (!Array.isArray(this.logs)) this.logs = [];

      const seeded = readJSON(KEYS.seeded, false);
      if (!seeded && this.items.length === 0) {
        const seed = makeSeed();
        this.items = seed.items;
        this.logs = seed.logs;
        this.persistLocal();
        writeJSON(KEYS.seeded, true);
      }
    },

    async initRemote() {
      this.cfg = readConfig();
      if (!this.cfg) return;

      const localItems = this.items.slice();
      const localLogs = this.logs.slice();

      try {
        await this.pull();
        this.mode = 'supabase';
        this.lastError = null;
        if (this.items.length === 0 && localItems.length) {
          await this.pushAll(localItems, localLogs);
          this.items = localItems;
          this.logs = localLogs;
          this.persistLocal();
        }
      } catch (e) {
        this.mode = 'local';
        this.lastError = e.message;
      }
    },

    fail(e) {
      this.lastError = e && e.message ? e.message : String(e);
      if (typeof this.onError === 'function') this.onError(this.lastError);
    },

    persistLocal() {
      writeJSON(KEYS.items, this.items);
      writeJSON(KEYS.logs, this.logs);
    },

    async pull() {
      if (!this.cfg) return;
      const items = await sbRequest(this.cfg, T_ITEMS + '?select=*&order=sort_order.asc');
      const logs = await sbRequest(this.cfg, T_LOGS + '?select=*&order=done_at.desc&limit=200');
      this.items = Array.isArray(items) ? items : [];
      this.logs = Array.isArray(logs) ? logs : [];
      this.persistLocal();
    },

    async pushAll(items, logs) {
      if (!this.cfg) return;
      if (items.length) {
        await sbRequest(this.cfg, T_ITEMS + '?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: items
        });
      }
      if (logs.length) {
        await sbRequest(this.cfg, T_LOGS + '?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: logs
        });
      }
    },

    async pushItem(row) {
      if (this.mode !== 'supabase' || !this.cfg) return;
      try {
        await sbRequest(this.cfg, T_ITEMS + '?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: row
        });
      } catch (e) { this.fail(e); }
    },

    async removeRemoteItem(id) {
      if (this.mode !== 'supabase' || !this.cfg) return;
      try {
        await sbRequest(this.cfg, T_ITEMS + '?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
      } catch (e) { this.fail(e); }
    },

    async pushLog(row) {
      if (this.mode !== 'supabase' || !this.cfg) return;
      try {
        await sbRequest(this.cfg, T_LOGS + '?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates,return=minimal',
          body: row
        });
      } catch (e) { this.fail(e); }
    },

    async removeRemoteLog(id) {
      if (this.mode !== 'supabase' || !this.cfg) return;
      try {
        await sbRequest(this.cfg, T_LOGS + '?id=eq.' + encodeURIComponent(id), { method: 'DELETE' });
      } catch (e) { this.fail(e); }
    },

    async syncAll() {
      if (this.mode !== 'supabase' || !this.cfg) return false;
      try {
        await this.pushAll(this.items, this.logs);
        this.lastError = null;
        return true;
      } catch (e) {
        this.fail(e);
        return false;
      }
    },

    getItem(id) {
      return this.items.find(function (i) { return i.id === id; }) || null;
    },

    async ensureLog(row) {
      if (!row || !row.last_done_at) return null;
      const t = new Date(row.last_done_at).getTime();
      if (isNaN(t)) return null;

      const exists = this.logs.some(function (l) {
        return l.item_id === row.id && Math.abs(new Date(l.done_at).getTime() - t) < 60000;
      });
      if (exists) return null;

      const log = {
        id: uuid(),
        item_id: row.id,
        item_name: row.name,
        icon: row.icon,
        done_at: row.last_done_at,
        note: ''
      };
      this.logs.unshift(log);
      this.persistLocal();
      await this.pushLog(log);
      return log;
    },

    async saveItem(payload) {
      const existing = payload.id ? this.getItem(payload.id) : null;
      const row = Object.assign({
        id: uuid(),
        name: '새 항목',
        icon: '🧽',
        category: '',
        cycle_days: 7,
        last_done_at: null,
        note: '',
        sort_order: this.items.length,
        created_at: new Date().toISOString()
      }, existing || {}, payload);

      row.name = String(row.name || '').trim() || '새 항목';
      row.cycle_days = Math.max(1, Math.round(Number(row.cycle_days) || 7));

      const prevDone = existing ? existing.last_done_at : null;
      const doneChanged = String(row.last_done_at || '') !== String(prevDone || '');

      const idx = this.items.findIndex(function (i) { return i.id === row.id; });
      if (idx >= 0) this.items[idx] = row;
      else this.items.push(row);

      this.persistLocal();
      await this.pushItem(row);
      if (doneChanged) await this.ensureLog(row);
      return row;
    },

    async deleteItem(id) {
      this.items = this.items.filter(function (i) { return i.id !== id; });
      this.logs = this.logs.filter(function (l) { return l.item_id !== id; });
      this.persistLocal();
      await this.removeRemoteItem(id);
    },

    async markDone(itemId, note) {
      const item = this.getItem(itemId);
      if (!item) return null;
      const now = new Date().toISOString();

      const log = {
        id: uuid(),
        item_id: item.id,
        item_name: item.name,
        icon: item.icon,
        done_at: now,
        note: note || ''
      };

      item.last_done_at = now;
      this.logs.unshift(log);
      this.persistLocal();

      await this.pushItem(item);
      await this.pushLog(log);
      return log;
    },

    async deleteLog(logId) {
      const log = this.logs.find(function (l) { return l.id === logId; });
      if (!log) return;

      this.logs = this.logs.filter(function (l) { return l.id !== logId; });

      const item = this.getItem(log.item_id);
      if (item) {
        const rest = this.logs
          .filter(function (l) { return l.item_id === log.item_id; })
          .sort(function (a, b) { return new Date(b.done_at) - new Date(a.done_at); });
        item.last_done_at = rest.length ? rest[0].done_at : null;
        await this.pushItem(item);
      }

      this.persistLocal();
      await this.removeRemoteLog(logId);
    },

    async getPushConfig() {
      if (!this.cfg) return null;
      const rows = await sbRequest(this.cfg, 'push_config?select=*&limit=1');
      return Array.isArray(rows) && rows[0] ? rows[0] : null;
    },

    async savePushConfig(vapidPublicKey) {
      if (!this.cfg) throw new Error('Supabase를 먼저 연결해 주세요.');
      await sbRequest(this.cfg, 'push_config?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: { id: 1, vapid_public_key: vapidPublicKey, updated_at: new Date().toISOString() }
      });
    },

    async savePushSubscription(sub) {
      if (!this.cfg) throw new Error('Supabase를 먼저 연결해 주세요.');
      await sbRequest(this.cfg, 'push_subscriptions?on_conflict=endpoint', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: {
          endpoint: sub.endpoint,
          p256dh: sub.p256dh,
          auth: sub.auth,
          user_agent: sub.user_agent || '',
          created_at: new Date().toISOString()
        }
      });
    },

    async removePushSubscription(endpoint) {
      if (!this.cfg) return;
      await sbRequest(this.cfg, 'push_subscriptions?endpoint=eq.' + encodeURIComponent(endpoint), {
        method: 'DELETE'
      });
    },

    async testConnection(cfg) {
      const clean = {
        url: normalizeUrl(cfg && cfg.url),
        key: String((cfg && cfg.key) || '').trim()
      };
      await sbRequest(clean, T_ITEMS + '?select=id&limit=1');
      return true;
    },

    async connect(cfg) {
      const clean = {
        url: normalizeUrl(cfg && cfg.url),
        key: String((cfg && cfg.key) || '').trim()
      };
      if (!/^https?:\/\//.test(clean.url)) throw new Error('Project URL은 https:// 로 시작해야 합니다.');
      if (!clean.key) throw new Error('anon public key를 입력해 주세요.');

      await this.testConnection(clean);

      const backupItems = this.items.slice();
      const backupLogs = this.logs.slice();

      this.cfg = clean;
      this.lastError = null;
      writeJSON(KEYS.supabase, clean);
      this.mode = 'supabase';

      await this.pull();

      if (this.items.length === 0 && backupItems.length > 0) {
        await this.pushAll(backupItems, backupLogs);
        this.items = backupItems;
        this.logs = backupLogs;
        this.persistLocal();
      }
      return this.items.length;
    },

    disconnect() {
      this.cfg = { url: DEFAULT_SUPABASE.url, key: DEFAULT_SUPABASE.key };
      this.mode = 'supabase';
      this.lastError = null;
      writeJSON(KEYS.supabase, this.cfg);
    },

    async resetSample() {
      const seed = makeSeed();
      this.items = seed.items;
      this.logs = seed.logs;
      this.persistLocal();
      if (this.mode === 'supabase' && this.cfg) {
        try {
          await sbRequest(this.cfg, T_LOGS + '?id=not.is.null', { method: 'DELETE' });
          await sbRequest(this.cfg, T_ITEMS + '?id=not.is.null', { method: 'DELETE' });
          await this.pushAll(this.items, this.logs);
        } catch (e) { this.fail(e); }
      }
      writeJSON(KEYS.seeded, true);
    },

    async clearAll() {
      this.items = [];
      this.logs = [];
      this.persistLocal();
      if (this.mode === 'supabase' && this.cfg) {
        try {
          await sbRequest(this.cfg, T_LOGS + '?id=not.is.null', { method: 'DELETE' });
          await sbRequest(this.cfg, T_ITEMS + '?id=not.is.null', { method: 'DELETE' });
        } catch (e) { this.fail(e); }
      }
      writeJSON(KEYS.seeded, true);
    }
  };

  window.HomeStore = DB;
  window.HOME_KEYS = KEYS;
})();