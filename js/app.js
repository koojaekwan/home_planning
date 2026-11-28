/* ─────────────────────────────────────────────────────────────
   app.js — 화면 렌더링 & 상호작용
   ───────────────────────────────────────────────────────────── */
(function () {
  'use strict';

  const DB = window.HomeStore;
  const KEYS = window.HOME_KEYS;
  const DAY = 86400000;
  const HORIZON = 28;
  const RING_R = 42;
  const RING_C = 2 * Math.PI * RING_R;

  const APP_PASSCODE = '182707'; // 원하는 비밀번호로 변경하세요
  const UNLOCK_KEY = 'homecare.unlocked.v1';

  const state = {
    view: localStorage.getItem(KEYS.view) || 'cards',
    filter: localStorage.getItem(KEYS.filter) || '전체',
    historyExpanded: false
  };

  let lastDay = ymd(new Date());
  let errorShown = false;

  /* ── helpers ───────────────────────────────────────────── */
  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

  function startOfDay(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  }

  function dayDiff(a, b) {
    return Math.round((startOfDay(a) - startOfDay(b)) / DAY);
  }

  function ymd(d) {
    const x = new Date(d);
    const m = String(x.getMonth() + 1).padStart(2, '0');
    const day = String(x.getDate()).padStart(2, '0');
    return x.getFullYear() + '-' + m + '-' + day;
  }

  function fmtDate(d) {
    if (!d) return '—';
    const x = new Date(d);
    return (x.getMonth() + 1) + '월 ' + x.getDate() + '일';
  }

  function fmtShort(d) {
    const x = new Date(d);
    return (x.getMonth() + 1) + '/' + x.getDate();
  }

  function fmtWeekday(d) {
    return ['일', '월', '화', '수', '목', '금', '토'][new Date(d).getDay()] + '요일';
  }

  function fmtTime(d) {
    const x = new Date(d);
    return String(x.getHours()).padStart(2, '0') + ':' + String(x.getMinutes()).padStart(2, '0');
  }

  function relDay(d) {
    const n = dayDiff(new Date(), new Date(d));
    if (n === 0) return '오늘';
    if (n === 1) return '어제';
    if (n === 2) return '그제';
    if (n < 7) return n + '일 전';
    return fmtDate(d);
  }

  function cycleLabel(days) {
    const n = Math.max(1, Number(days) || 1);
    if (n % 30 === 0 && n >= 30) return (n / 30) + '개월';
    if (n % 7 === 0 && n >= 7) return (n / 7) + '주';
    return n + '일';
  }

  function splitCycle(days) {
    const n = Math.max(1, Number(days) || 1);
    if (n % 30 === 0 && n >= 30) return { value: n / 30, unit: 'month' };
    if (n % 7 === 0 && n >= 7) return { value: n / 7, unit: 'week' };
    return { value: n, unit: 'day' };
  }

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  /* ── 비밀번호 잠금 ─────────────────────────────────────── */
  function isUnlockedSession() {
    try {
      return sessionStorage.getItem(UNLOCK_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function setUnlockedSession(val) {
    try {
      if (val) sessionStorage.setItem(UNLOCK_KEY, '1');
      else sessionStorage.removeItem(UNLOCK_KEY);
    } catch (e) { /* noop */ }
  }

  function initLockGate(onUnlock) {
    const lockModal = $('#lockModal');
    const form = $('#lockForm');
    const input = $('#lockPassword');
    const err = $('#lockError');

    if (!lockModal || !form || !input) {
      onUnlock();
      return;
    }

    if (isUnlockedSession()) {
      lockModal.hidden = true;
      onUnlock();
      return;
    }

    lockModal.hidden = false;
    document.body.style.overflow = 'hidden';
    setTimeout(function () { input.focus(); }, 60);

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (input.value === APP_PASSCODE) {
        setUnlockedSession(true);
        if (err) err.textContent = '';
        lockModal.hidden = true;
        document.body.style.overflow = '';
        onUnlock();
      } else {
        if (err) err.textContent = '비밀번호가 일치하지 않습니다.';
        input.select();
      }
    });
  }

  /* ── 주기 계산 ─────────────────────────────────────────── */
  function evaluate(item) {
    const cycle = Math.max(1, Number(item.cycle_days) || 1);
    const last = item.last_done_at ? new Date(item.last_done_at) : null;

    if (!last || isNaN(last.getTime())) {
      return {
        item: item, cycle: cycle, last: null,
        due: startOfDay(new Date()), daysLeft: 0, elapsed: cycle,
        progress: 0, state: 'never'
      };
    }

    const due = new Date(startOfDay(last).getTime() + cycle * DAY);
    const daysLeft = dayDiff(due, new Date());
    const elapsed = Math.max(0, dayDiff(new Date(), last));
    const progress = clamp(elapsed / cycle, 0, 1);

    let st;
    if (daysLeft < 0) st = 'overdue';
    else if (daysLeft === 0) st = 'due';
    else if (daysLeft <= Math.max(2, Math.ceil(cycle * 0.2))) st = 'soon';
    else st = 'ok';

    return {
      item: item, cycle: cycle, last: last, due: due,
      daysLeft: daysLeft, elapsed: elapsed, progress: progress, state: st
    };
  }

  function dayLabel(e) {
    if (e.state === 'never') return { big: '—', small: '기록 없음' };
    if (e.state === 'overdue') return { big: 'D+' + (-e.daysLeft), small: '지났어요' };
    if (e.daysLeft === 0) return { big: '오늘', small: '마감' };
    return { big: 'D-' + e.daysLeft, small: '남았어요' };
  }

  function sortEvals(items) {
    return items.map(evaluate).sort(function (a, b) {
      const ka = a.state === 'never' ? 0 : a.daysLeft;
      const kb = b.state === 'never' ? 0 : b.daysLeft;
      if (ka !== kb) return ka - kb;
      return (a.item.sort_order || 0) - (b.item.sort_order || 0);
    });
  }

  function visibleItems() {
    if (state.filter === '전체') return DB.items.slice();
    return DB.items.filter(function (i) { return (i.category || '기타') === state.filter; });
  }

  /* ── render: header status ─────────────────────────────── */
  function renderStatus() {
    const pill = $('#storeStatus');
    const text = $('#storeStatusText');
    const footer = $('#footerMode');

    if (DB.mode === 'supabase' && !DB.lastError) {
      pill.dataset.mode = 'supabase';
      text.textContent = 'Supabase 연결됨';
      footer.textContent = 'Supabase에 자동 저장 중';
    } else if (DB.mode === 'supabase' && DB.lastError) {
      pill.dataset.mode = 'error';
      text.textContent = '동기화 오류';
      footer.textContent = 'Supabase 동기화 오류 · 로컬에 저장됨';
    } else {
      pill.dataset.mode = 'local';
      text.textContent = '로컬 저장';
      footer.textContent = '이 브라우저에만 저장됨 · 설정에서 Supabase 연결';
    }
  }

  /* ── render: summary ───────────────────────────────────── */
  function renderSummary(items) {
    const evals = items.map(evaluate);
    const now = evals.filter(function (e) {
      return e.state === 'overdue' || e.state === 'due' || e.state === 'never';
    }).length;
    const week = evals.filter(function (e) {
      return e.state !== 'never' && e.daysLeft >= 0 && e.daysLeft <= 7;
    }).length;
    const month = evals.filter(function (e) {
      return e.state !== 'never' && e.daysLeft >= 0 && e.daysLeft <= 30;
    }).length;

    $('#summary').innerHTML =
      stat('지금 확인', now, '주기가 지났거나 오늘 마감', now ? 'over' : 'calm', now ? '지금 처리해요' : '모두 여유로워요') +
      stat('이번 주', week, '7일 안에 예정', week ? 'soon' : 'calm', week ? '미리 준비하면 좋아요' : '이번 주는 없어요') +
      stat('이번 달', month, '30일 안에 예정', 'calm', '한 달 계획') +
      stat('전체 항목', items.length, '관리 중인 루틴', 'calm', '주기별로 관리 중');
  }

  function stat(label, value, sub, tone, foot) {
    const bar = tone === 'over' ? 'var(--over)'
      : tone === 'soon' ? 'var(--soon)'
        : tone === 'due' ? 'var(--due)' : 'var(--line-strong)';
    return '<div class="stat" data-tone="' + tone + '" style="--bar:' + bar + '">' +
      '<div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-value">' + value + '<small>개</small></div>' +
      '<div class="stat-sub">' + esc(foot || sub) + '</div>' +
      '</div>';
  }

  /* ── render: alert banner ──────────────────────────────── */
  function renderBanner(items) {
    const banner = $('#alertBanner');
    const urgent = sortEvals(items).filter(function (e) {
      return e.state === 'overdue' || e.state === 'due' || e.state === 'never';
    });

    if (!urgent.length) {
      banner.hidden = true;
      banner.innerHTML = '';
      return;
    }

    const shown = urgent.slice(0, 5);
    banner.hidden = false;
    banner.innerHTML =
      '<span class="ab-icon">🔔</span>' +
      '<span class="ab-text"><span>' + urgent.length + '개</span> 항목이 지금 확인을 기다리고 있어요</span>' +
      '<div class="ab-items">' +
      shown.map(function (e) {
        return '<button class="ab-chip" data-focus="' + esc(e.item.id) + '">' +
          esc(e.item.icon || '🧽') + ' ' + esc(e.item.name) + '</button>';
      }).join('') +
      '</div>';
  }

  /* ── render: filters ───────────────────────────────────── */
  function renderFilters(items) {
    const counts = {};
    items.forEach(function (i) {
      const c = i.category || '기타';
      counts[c] = (counts[c] || 0) + 1;
    });
    const cats = Object.keys(counts).sort();

    if (state.filter !== '전체' && !counts[state.filter]) state.filter = '전체';

    let html = chipHTML('전체', items.length);
    cats.forEach(function (c) { html += chipHTML(c, counts[c]); });
    $('#filters').innerHTML = html;
  }

  function chipHTML(name, count) {
    return '<button class="chip' + (state.filter === name ? ' active' : '') + '" data-filter="' + esc(name) + '">' +
      esc(name) + '<span class="count">' + count + '</span></button>';
  }

  /* ── render: cards ─────────────────────────────────────── */
  function renderCards(items) {
    const list = sortEvals(visibleItems());
    const view = $('#cardsView');

    view.innerHTML = list.map(cardHTML).join('');
  }

  function cardHTML(e) {
    const item = e.item;
    const label = dayLabel(e);
    const offset = RING_C * (1 - e.progress);
    const dueText = e.state === 'never' ? '기록 없음' : fmtDate(e.due);
    const lastText = e.last ? fmtDate(e.last) : '없음';

    return '<article class="card" data-state="' + e.state + '" data-id="' + esc(item.id) + '">' +
      '<div class="card-head">' +
        '<div class="ring" data-state="' + e.state + '">' +
          '<svg viewBox="0 0 100 100" aria-hidden="true">' +
            '<circle class="ring-bg" cx="50" cy="50" r="' + RING_R + '"></circle>' +
            '<circle class="ring-fg" cx="50" cy="50" r="' + RING_R + '" ' +
              'stroke-dasharray="' + RING_C.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '"></circle>' +
          '</svg>' +
          '<div class="ring-label"><strong>' + esc(label.big) + '</strong><span>' + esc(label.small) + '</span></div>' +
        '</div>' +
        '<div class="card-title">' +
          '<div class="name"><span class="emo">' + esc(item.icon || '🧽') + '</span>' + esc(item.name) + '</div>' +
          '<span class="cat"' + (item.category ? '' : ' hidden') + '>' + esc(item.category || '') + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="card-meta">' +
        '<span>주기 <b>' + esc(cycleLabel(item.cycle_days)) + '</b></span>' +
        '<span>마지막 <b>' + esc(lastText) + '</b></span>' +
        '<span>다음 <b class="due-strong">' + esc(dueText) + '</b></span>' +
      '</div>' +
      '<div class="card-actions">' +
        '<button class="done-btn" data-done="' + esc(item.id) + '">' +
          '<span aria-hidden="true">✓</span> 완료했어요</button>' +
        '<button class="menu-btn" data-edit="' + esc(item.id) + '" aria-label="수정" title="수정">⋯</button>' +
      '</div>' +
      '</article>';
  }

  /* ── render: timeline ──────────────────────────────────── */
  function renderTimeline(items) {
    const list = sortEvals(visibleItems());
    const today = startOfDay(new Date());

    const axis = [0, 7, 14, 21, 28].map(function (n) {
      const d = new Date(today.getTime() + n * DAY);
      return '<span>' + (n === 0 ? '오늘' : fmtShort(d)) + '</span>';
    }).join('');

    const rows = list.map(function (e) {
      let width, tone, text, far = false;

      if (e.state === 'never') {
        width = 4; tone = 'overdue'; text = '기록 없음';
      } else if (e.daysLeft < 0) {
        width = 4; tone = 'overdue'; text = '+' + (-e.daysLeft) + '일';
      } else if (e.daysLeft > HORIZON) {
        width = 100; tone = 'far'; text = 'D-' + e.daysLeft; far = true;
      } else {
        width = Math.max(4, (e.daysLeft / HORIZON) * 100);
        tone = e.state;
        text = e.daysLeft === 0 ? '오늘' : 'D-' + e.daysLeft;
      }

      const color = tone === 'far' ? 'var(--muted)'
        : tone === 'overdue' ? 'var(--over)'
          : 'var(--' + tone + ')';

      return '<div class="tl-row" data-edit="' + esc(e.item.id) + '">' +
        '<div class="tl-label"><span class="emo">' + esc(e.item.icon || '🧽') + '</span>' +
          '<span>' + esc(e.item.name) + '</span>' +
          '<span class="sub">' + esc(cycleLabel(e.item.cycle_days)) + '</span></div>' +
        '<div class="tl-track">' +
          '<div class="tl-bar" data-tone="' + tone + '" style="--w:' + width.toFixed(1) + '%;--tone:' + color + '"></div>' +
        '</div>' +
        '<div class="tl-due' + (far ? ' far' : '') + '" style="--tone:' + color + '">' + esc(text) + '</div>' +
        '</div>';
    }).join('');

    $('#timelineView').innerHTML = list.length
      ? '<div class="tl-grid">' +
          '<div class="tl-axis"><span>항목</span><div class="axis-track">' + axis + '</div><span>남은 날</span></div>' +
          rows +
        '</div>'
      : '<p class="history-empty">표시할 항목이 없어요.</p>';
  }

  /* ── render: history ───────────────────────────────────── */
  function renderHistory() {
    const listEl = $('#historyList');
    const countEl = $('#historyCount');
    const all = DB.logs.slice().sort(function (a, b) {
      return new Date(b.done_at) - new Date(a.done_at);
    });
    const limit = state.historyExpanded ? all.length : 8;
    const logs = all.slice(0, limit);

    countEl.textContent = all.length ? '총 ' + all.length + '건' : '';

    if (!logs.length) {
      listEl.innerHTML = '<li class="history-empty">아직 기록이 없어요. 항목을 완료하면 여기에 쌓입니다.</li>';
      return;
    }

    let html = logs.map(function (log) {
      return '<li>' +
        '<div class="h-emo">' + esc(log.icon || '✅') + '</div>' +
        '<div class="h-main">' +
          '<div class="h-name">' + esc(log.item_name || '항목') + '</div>' +
          (log.note ? '<div class="h-note">' + esc(log.note) + '</div>' : '') +
        '</div>' +
        '<span class="h-time" title="' + esc(new Date(log.done_at).toLocaleString('ko-KR')) + '">' +
          esc(relDay(log.done_at)) + ' ' + esc(fmtTime(log.done_at)) + '</span>' +
        '<button class="h-del" data-del-log="' + esc(log.id) + '" aria-label="기록 삭제" title="기록 삭제">✕</button>' +
        '</li>';
    }).join('');

    if (all.length > 8) {
      html += '<li class="history-more"><button data-more="1">' +
        (state.historyExpanded ? '접기' : '기록 더 보기 (' + (all.length - 8) + ')') +
        '</button></li>';
    }

    listEl.innerHTML = html;
  }

  /* ── render: all ───────────────────────────────────────── */
  function renderAll() {
    const items = DB.items;
    const empty = items.length === 0;

    renderStatus();
    renderSummary(items);
    renderBanner(items);
    renderFilters(items);
    renderCards(items);
    renderTimeline(items);
    renderHistory();

    $('#emptyState').hidden = !empty;
    $('#cardsView').hidden = empty || state.view !== 'cards';
    $('#timelineView').hidden = empty || state.view !== 'timeline';

    $$('#viewToggle button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.view === state.view);
    });

    updateNotifyDot(items);
  }

  /* ── 푸시 알림 (Web Push) ──────────────────────────────── */
  const PUSH = {
    supported: function () {
      return 'serviceWorker' in navigator && 'PushManager' in window &&
        (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
    },

    register: async function () {
      if (!('serviceWorker' in navigator)) return null;
      try {
        return await navigator.serviceWorker.register('./sw.js');
      } catch (e) { return null; }
    },

    registration: async function () {
      if (!('serviceWorker' in navigator)) return null;
      try {
        return await navigator.serviceWorker.register('./sw.js');
      } catch (e) { return null; }
    },

    current: async function () {
      if (!('serviceWorker' in navigator)) return null;
      try {
        const reg = await navigator.serviceWorker.getRegistration('./');
        if (!reg) return null;
        return await reg.pushManager.getSubscription();
      } catch (e) { return null; }
    }
  };

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  /* ── 알림 ──────────────────────────────────────────────── */
  function dueNow(items) {
    return items.map(evaluate).filter(function (e) {
      return e.state === 'overdue' || e.state === 'due';
    });
  }

  function updateNotifyDot(items) {
    const urgent = items.map(evaluate).filter(function (e) {
      return e.state === 'overdue' || e.state === 'due' || e.state === 'never';
    }).length;
    const dot = $('#notifyDot');
    dot.hidden = urgent === 0;
    $('#notifyBtn').title = urgent ? '확인이 필요한 항목 ' + urgent + '개' : '알림 설정';
  }

  function notifyDue() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const today = ymd(new Date());
    const map = readJSON(KEYS.notified, {}) || {};
    let changed = false;

    dueNow(DB.items).forEach(function (e) {
      if (map[e.item.id] === today) return;
      const body = e.state === 'overdue'
        ? (-e.daysLeft) + '일 지났어요 · 주기 ' + cycleLabel(e.item.cycle_days)
        : '오늘 마감 · 주기 ' + cycleLabel(e.item.cycle_days);
      try {
        new Notification((e.item.icon || '🔔') + ' ' + e.item.name + ' 할 시간이에요', {
          body: body,
          tag: 'homecare-' + e.item.id,
          silent: false
        });
        map[e.item.id] = today;
        changed = true;
      } catch (err) { /* 알림 미지원 환경 무시 */ }
    });

    if (changed) {
      try { localStorage.setItem(KEYS.notified, JSON.stringify(map)); } catch (e) { /* noop */ }
    }
  }

  function tick() {
    const d = ymd(new Date());
    if (d !== lastDay) {
      lastDay = d;
      renderAll();
    }
    notifyDue();
  }

  /* ── toast ─────────────────────────────────────────────── */
  function toast(message, kind) {
    const el = document.createElement('div');
    el.className = 'toast';
    if (kind) el.dataset.kind = kind;
    el.innerHTML = '<span class="t-emo">' +
      (kind === 'ok' ? '✅' : kind === 'error' ? '⚠️' : '🔔') + '</span>' +
      '<span>' + esc(message) + '</span>';
    $('#toasts').appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { el.remove(); }, 240);
    }, 3400);
  }

  /* ── modal ─────────────────────────────────────────────── */
  function showModal(id) {
    $('#' + id).hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    $('#' + id).hidden = true;
    document.body.style.overflow = '';
  }

  function openItemModal(id) {
    const form = $('#itemForm');
    form.reset();
    const item = id ? DB.getItem(id) : null;

    $('#itemModalTitle').textContent = item ? '항목 수정' : '항목 추가';
    $('#deleteItemBtn').hidden = !item;

    if (item) {
      form.elements.id.value = item.id;
      form.elements.name.value = item.name || '';
      form.elements.icon.value = item.icon || '🧽';
      form.elements.category.value = item.category || '';
      const split = splitCycle(item.cycle_days);
      form.elements.cycleValue.value = split.value;
      form.elements.cycleUnit.value = split.unit;
      form.elements.lastDone.value = item.last_done_at ? ymd(new Date(item.last_done_at)) : '';
      form.elements.note.value = item.note || '';
    } else {
      form.elements.id.value = '';
      form.elements.icon.value = '🧽';
      form.elements.cycleValue.value = 7;
      form.elements.cycleUnit.value = 'day';
      form.elements.lastDone.value = ymd(new Date());
    }

    showModal('itemModal');
    setTimeout(function () { form.elements.name.focus(); }, 60);
  }

  async function handleItemSubmit(ev) {
    ev.preventDefault();
    const form = ev.target;
    const factor = { day: 1, week: 7, month: 30 };
    const value = clamp(parseInt(form.elements.cycleValue.value, 10) || 1, 1, 3650);
    const unit = form.elements.cycleUnit.value || 'day';
    const lastDone = form.elements.lastDone.value;

    const payload = {
      name: form.elements.name.value,
      icon: form.elements.icon.value || '🧽',
      category: form.elements.category.value.trim(),
      cycle_days: value * (factor[unit] || 1),
      note: form.elements.note.value.trim(),
      last_done_at: lastDone ? new Date(lastDone + 'T12:00:00').toISOString() : null
    };

    const id = form.elements.id.value;
    if (id) payload.id = id;

    const row = await DB.saveItem(payload);
    closeModal('itemModal');
    renderAll();
    toast((row.icon || '🧽') + ' ' + row.name + ' 저장했어요', 'ok');
  }

  /* ── actions ───────────────────────────────────────────── */
  async function completeItem(id) {
    const item = DB.getItem(id);
    if (!item) return;
    await DB.markDone(id);
    const e = evaluate(DB.getItem(id));
    renderAll();
    toast(item.icon + ' ' + item.name + ' 완료! 다음은 ' + fmtDate(e.due) + '이에요', 'ok');
    if (DB.lastError) showErrorOnce();
  }

  async function removeItem(id) {
    const item = DB.getItem(id);
    if (!item) return;
    if (!window.confirm('"' + item.name + '" 항목을 삭제할까요?\n이 항목의 완료 기록도 함께 지워집니다.')) return;
    await DB.deleteItem(id);
    closeModal('itemModal');
    renderAll();
    toast(item.name + ' 항목을 삭제했어요');
    if (DB.lastError) showErrorOnce();
  }

  async function removeLog(id) {
    await DB.deleteLog(id);
    renderAll();
    toast('기록을 삭제했어요');
    if (DB.lastError) showErrorOnce();
  }

  function focusCard(id) {
    state.view = 'cards';
    localStorage.setItem(KEYS.view, state.view);
    state.filter = '전체';
    localStorage.setItem(KEYS.filter, state.filter);
    renderAll();

    const card = $('.card[data-id="' + id + '"]');
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('flash');
    setTimeout(function () { card.classList.remove('flash'); }, 1600);
  }

  function showErrorOnce() {
    if (errorShown) return;
    errorShown = true;
    toast('Supabase 동기화 실패 · 로컬에 저장했어요', 'error');
    renderStatus();
    setTimeout(function () { errorShown = false; }, 8000);
  }

  /* ── settings ──────────────────────────────────────────── */
  function openSettings() {
    const cfg = DB.cfg;
    $('#sbUrl').value = cfg ? cfg.url : '';
    $('#sbKey').value = cfg ? cfg.key : '';
    $('#sbDisconnect').hidden = !cfg;
    $('#currentModeLabel').textContent = cfg ? 'Supabase' : '이 브라우저';
    $('#sbState').textContent = DB.lastError ? '⚠ ' + DB.lastError : '';
    updateNotifyState();
    refreshPushState();
    showModal('settingsModal');
  }

  function updateNotifyState() {
    const el = $('#notifyState');
    if (!('Notification' in window)) {
      el.textContent = '이 브라우저는 알림을 지원하지 않아요';
      return;
    }
    const map = { granted: '✅ 허용됨', denied: '차단됨 (브라우저 설정에서 변경)', default: '아직 허용하지 않음' };
    el.textContent = map[Notification.permission] || '';
  }

  async function refreshPushState() {
    const toggle = $('#pushToggle');
    const status = $('#pushStatus');
    const text = $('#pushStatusText');
    if (!toggle || !status) return;

    if (!PUSH.supported()) {
      toggle.disabled = true;
      toggle.textContent = '푸시 알림 사용 불가';
      toggle.dataset.action = '';
      status.dataset.on = 'false';
      text.textContent = 'https 또는 localhost에서만 사용할 수 있어요';
      $('#pushTest').hidden = true;
      return;
    }

    toggle.disabled = false;
    const sub = await PUSH.current();

    if (sub) {
      status.dataset.on = 'true';
      text.textContent = '이 기기에서 푸시 알림 켜짐';
      toggle.textContent = '푸시 알림 끄기';
      toggle.dataset.action = 'off';
      $('#pushTest').hidden = false;
    } else {
      status.dataset.on = 'false';
      text.textContent = DB.mode === 'supabase'
        ? '이 기기 푸시 알림 꺼짐'
        : 'Supabase 연결 후 켤 수 있어요';
      toggle.textContent = '푸시 알림 켜기';
      toggle.dataset.action = 'on';
      $('#pushTest').hidden = true;
    }
  }

  async function sendTestPush() {
    if (!DB.cfg) {
      toast('Supabase를 먼저 연결해 주세요', 'error');
      return;
    }
    const btn = $('#pushTest');
    btn.disabled = true;
    btn.textContent = '보내는 중…';
    try {
      const res = await fetch(DB.cfg.url + '/functions/v1/send-reminders?test=1', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: DB.cfg.key,
          Authorization: 'Bearer ' + DB.cfg.key
        },
        body: '{}'
      });
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
      if (data.reason === 'no-subscriptions') {
        toast('등록된 구독이 없어요. 푸시 알림을 먼저 켜 주세요', 'error');
      } else {
        toast('테스트 알림을 보냈어요 · 잠시 후 도착합니다', 'ok');
      }
    } catch (e) {
      toast('테스트 알림 실패: ' + (e.message || e), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '테스트 알림 보내기';
    }
  }

  async function enablePush() {
    if (!PUSH.supported()) {
      toast('푸시 알림은 https 또는 localhost에서만 동작해요', 'error');
      return;
    }
    if (DB.mode !== 'supabase' || !DB.cfg) {
      toast('먼저 Supabase를 연결해 주세요', 'error');
      return;
    }
    if (!('Notification' in window)) {
      toast('이 브라우저는 알림을 지원하지 않아요', 'error');
      return;
    }

    const perm = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    updateNotifyState();
    if (perm !== 'granted') {
      toast('알림 권한을 허용해야 푸시 알림을 켤 수 있어요', 'error');
      return;
    }

    let key = '';
    try {
      const cfg = await DB.getPushConfig();
      if (cfg && cfg.vapid_public_key) key = String(cfg.vapid_public_key).trim();
    } catch (e) {
      $('#vapidRow').hidden = false;
      toast('push_config 테이블을 읽지 못했어요 · schema.sql을 다시 실행해 주세요', 'error');
      return;
    }

    if (!key) key = (localStorage.getItem(KEYS.vapid) || '').trim();
    if (!key) {
      $('#vapidRow').hidden = false;
      $('#vapidKey').value = localStorage.getItem(KEYS.vapid) || '';
      $('#vapidKey').focus();
      toast('VAPID 공개키를 먼저 저장해 주세요', 'error');
      return;
    }

    try {
      const reg = await PUSH.registration();
      if (!reg) throw new Error('서비스 워커를 등록할 수 없어요');
      await navigator.serviceWorker.ready;

      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(key)
        });
      }

      const json = sub.toJSON();
      await DB.savePushSubscription({
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        user_agent: navigator.userAgent.slice(0, 200)
      });

      $('#vapidRow').hidden = true;
      await refreshPushState();
      toast('푸시 알림을 켰어요. 이제 사이트를 닫아도 알려드려요', 'ok');
    } catch (e) {
      toast('푸시 알림을 켜지 못했어요: ' + (e.message || e), 'error');
    }
  }

  async function disablePush() {
    try {
      const sub = await PUSH.current();
      if (sub) {
        const endpoint = sub.endpoint;
        try { await sub.unsubscribe(); } catch (e) { /* noop */ }
        try { await DB.removePushSubscription(endpoint); } catch (e) { /* noop */ }
      }
      await refreshPushState();
      toast('이 기기에서 푸시 알림을 껐어요');
    } catch (e) {
      toast('푸시 알림을 끄지 못했어요', 'error');
    }
  }

  async function saveVapidKey() {
    const input = $('#vapidKey');
    const key = input.value.trim();

    if (!key) {
      toast('VAPID 공개키를 입력해 주세요', 'error');
      return;
    }
    if (!/^[A-Za-z0-9_-]{80,120}$/.test(key)) {
      toast('VAPID 공개키 형식이 올바르지 않아요', 'error');
      return;
    }

    localStorage.setItem(KEYS.vapid, key);

    if (DB.mode === 'supabase' && DB.cfg) {
      try {
        await DB.savePushConfig(key);
        $('#vapidRow').hidden = true;
        toast('공개키를 Supabase에 저장했어요', 'ok');
        return;
      } catch (e) {
        toast('Supabase 저장 실패 · 이 브라우저에만 저장했어요', 'error');
        return;
      }
    }

    toast('이 브라우저에 공개키를 저장했어요', 'ok');
  }

  async function handleConnect() {
    const btn = $('#sbSave');
    const url = $('#sbUrl').value.trim();
    const key = $('#sbKey').value.trim();

    btn.disabled = true;
    btn.textContent = '연결 중…';
    $('#sbState').textContent = '';

    try {
      const count = await DB.connect({ url: url, key: key });
      $('#sbState').textContent = '✅ 연결 완료 · 항목 ' + count + '개를 동기화했어요';
      $('#sbDisconnect').hidden = false;
      $('#currentModeLabel').textContent = 'Supabase';
      renderAll();
      toast('Supabase에 연결했어요', 'ok');
    } catch (e) {
      $('#sbState').textContent = '⚠ ' + e.message;
      toast('연결하지 못했어요: ' + e.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '저장 후 동기화';
    }
  }

  async function handleTest() {
    const btn = $('#sbTest');
    btn.disabled = true;
    const prev = btn.textContent;
    btn.textContent = '확인 중…';
    $('#sbState').textContent = '';
    try {
      await DB.testConnection({
        url: $('#sbUrl').value.trim().replace(/\/+$/, ''),
        key: $('#sbKey').value.trim()
      });
      $('#sbState').textContent = '✅ 연결 성공 · 테이블이 준비되어 있어요';
    } catch (e) {
      $('#sbState').textContent = '⚠ ' + e.message;
    } finally {
      btn.disabled = false;
      btn.textContent = prev;
    }
  }

  function handleDisconnect() {
    if (!window.confirm('Supabase 연결을 해제할까요?\n현재 목록은 이 브라우저에 그대로 남습니다.')) return;
    DB.disconnect();
    $('#sbUrl').value = DB.cfg ? DB.cfg.url : '';
    $('#sbKey').value = DB.cfg ? DB.cfg.key : '';
    $('#sbDisconnect').hidden = !DB.cfg;
    $('#currentModeLabel').textContent = DB.cfg ? 'Supabase' : '이 브라우저';
    $('#sbState').textContent = '기본 Supabase 연결로 복원했어요.';
    renderAll();
    toast('기본 Supabase 연결로 복원했어요');
  }

  async function handleEnableNotify() {
    if (!('Notification' in window)) {
      toast('이 브라우저는 알림을 지원하지 않아요', 'error');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      updateNotifyState();
      if (perm === 'granted') {
        toast('알림을 허용했어요. 주기가 돌아오면 알려드릴게요', 'ok');
        notifyDue();
      } else {
        toast('알림이 허용되지 않았어요', 'error');
      }
    } catch (e) {
      toast('알림 권한을 요청할 수 없어요', 'error');
    }
  }

  /* ── events ────────────────────────────────────────────── */
  function bind() {
    $('#addBtn').addEventListener('click', function () { openItemModal(null); });
    $('#emptyAddBtn').addEventListener('click', function () { openItemModal(null); });
    $('#settingsBtn').addEventListener('click', openSettings);
    $('#notifyBtn').addEventListener('click', function () {
      openSettings();
      setTimeout(function () { $('#notifyEnable').focus(); }, 80);
    });

    $('#itemForm').addEventListener('submit', handleItemSubmit);
    $('#deleteItemBtn').addEventListener('click', function () {
      const id = $('#itemForm').elements.id.value;
      if (id) removeItem(id);
    });

    $('#emojiQuick').addEventListener('click', function (ev) {
      const b = ev.target.closest('button');
      if (!b) return;
      $('#itemForm').elements.icon.value = b.textContent.trim();
    });

    $('#filters').addEventListener('click', function (ev) {
      const b = ev.target.closest('[data-filter]');
      if (!b) return;
      state.filter = b.dataset.filter;
      localStorage.setItem(KEYS.filter, state.filter);
      renderAll();
    });

    $('#viewToggle').addEventListener('click', function (ev) {
      const b = ev.target.closest('[data-view]');
      if (!b) return;
      state.view = b.dataset.view;
      localStorage.setItem(KEYS.view, state.view);
      renderAll();
    });

    $('#cardsView').addEventListener('click', function (ev) {
      const done = ev.target.closest('[data-done]');
      if (done) { completeItem(done.dataset.done); return; }
      const edit = ev.target.closest('[data-edit]');
      if (edit) { openItemModal(edit.dataset.edit); return; }
      const card = ev.target.closest('.card');
      if (card) openItemModal(card.dataset.id);
    });

    $('#timelineView').addEventListener('click', function (ev) {
      const row = ev.target.closest('[data-edit]');
      if (row) openItemModal(row.dataset.edit);
    });

    $('#alertBanner').addEventListener('click', function (ev) {
      const b = ev.target.closest('[data-focus]');
      if (b) focusCard(b.dataset.focus);
    });

    $('#historyList').addEventListener('click', function (ev) {
      const more = ev.target.closest('[data-more]');
      if (more) {
        state.historyExpanded = !state.historyExpanded;
        renderHistory();
        return;
      }
      const b = ev.target.closest('[data-del-log]');
      if (b) removeLog(b.dataset.delLog);
    });

    $$('[data-close]').forEach(function (el) {
      el.addEventListener('click', function () { closeModal(el.dataset.close); });
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      if (!$('#lockModal').hidden) return;
      $$('.modal').forEach(function (m) {
        if (!m.hidden) closeModal(m.id);
      });
    });

    $('#sbSave').addEventListener('click', handleConnect);
    $('#sbTest').addEventListener('click', handleTest);
    $('#sbDisconnect').addEventListener('click', handleDisconnect);
    $('#notifyEnable').addEventListener('click', handleEnableNotify);

    $('#pushToggle').addEventListener('click', function () {
      if (this.dataset.action === 'off') disablePush();
      else enablePush();
    });
    $('#vapidSave').addEventListener('click', saveVapidKey);
    $('#pushTest').addEventListener('click', sendTestPush);

    $('#seedBtn').addEventListener('click', async function () {
      if (!window.confirm('샘플 데이터로 되돌릴까요?\n현재 항목과 기록이 모두 지워집니다.')) return;
      await DB.resetSample();
      renderAll();
      toast('샘플 데이터를 불러왔어요', 'ok');
    });

    $('#clearBtn').addEventListener('click', async function () {
      if (!window.confirm('모든 항목과 기록을 삭제할까요?\n이 작업은 되돌릴 수 없습니다.')) return;
      await DB.clearAll();
      closeModal('settingsModal');
      renderAll();
      toast('모든 항목을 삭제했어요');
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        renderAll();
        notifyDue();
      }
    });

    window.addEventListener('online', async function () {
      if (!DB.lastError) return;
      const ok = await DB.syncAll();
      if (ok) {
        renderAll();
        toast('다시 연결됐어요 · 변경 사항을 동기화했어요', 'ok');
      }
    });

    DB.onError = function () { showErrorOnce(); };
  }

  /* ── boot ──────────────────────────────────────────────── */
  async function boot() {
    $('#todayLabel').textContent = fmtDate(new Date()) + ' ' + fmtWeekday(new Date());

    bind();
    DB.initLocal();
    renderAll();

    await DB.initRemote();
    renderAll();

    if (DB.lastError) {
      toast('Supabase 연결 실패 · 로컬 저장으로 시작해요', 'error');
    } else if (DB.mode === 'supabase') {
      toast('Supabase 데이터를 불러왔어요', 'ok');
    }

    notifyDue();
    setInterval(tick, 30000);

    if (PUSH.supported()) {
      PUSH.register();
      refreshPushState();
    }
  }

  let booted = false;
  function startOnce() {
    if (booted) return;
    booted = true;
    boot();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { initLockGate(startOnce); });
  } else {
    initLockGate(startOnce);
  }
})();