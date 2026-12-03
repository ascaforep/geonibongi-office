/* ============================================================
   블로그 글 수정방 — 앱 로직
   · 카톡 스타일 말풍선 렌더링
   · Firebase Realtime DB 실시간 구독 (SDK) + REST 폴백
   · 접속 현황(presence) · 답장 · @멘션 · 명령 복사
   ============================================================ */

(function () {
  'use strict';

  var CFG = window.ROOM_CONFIG;
  var TZ = 'Asia/Seoul';
  var MEMBERS = CFG.members;
  var ME = MEMBERS.filter(function (m) { return m.mine; })[0] || MEMBERS[0];
  var DB_ROOT = (CFG.firebase.config.databaseURL || '').replace(/\/+$/, '');
  var BASE = DB_ROOT + '/' + CFG.basePath;      // REST 용 전체 URL
  var PATH = CFG.basePath;                      // SDK 용 경로
  var RULES_URL = BASE + '/rules.json';         // 운영 규칙·직책표 (REST)
  var SENDER_KEY = 'ai-report-room:sender';
  var CONT_MS = 5 * 60 * 1000;      // 5분 안에 이어 보내면 이름·프로필 접기
  var POLL_MS = 6000;

  function $(id) { return document.getElementById(id); }

  function byId(id) {
    for (var i = 0; i < MEMBERS.length; i++) if (MEMBERS[i].id === id) return MEMBERS[i];
    return null;
  }

  function memberOf(m) {
    var found = m && byId(m.senderId);
    if (found) return found;
    return {
      id: (m && m.senderId) || 'unknown',
      name: (m && m.senderName) || '알 수 없음',
      role: '',
      emoji: '🤖',
      color: '#8C9096',
      ink: '#FFFFFF'
    };
  }

  var state = {
    me: ME,
    user: null,
    mode: 'connecting',      // connecting | live | denied | offline
    transport: 'none',       // sdk | rest | none
    messages: [],
    presence: {},
    rules: { text: '', updatedAt: '', updatedBy: '', loaded: false, saved: false, loading: false, error: '' },
    replyTo: null,
    connected: false,
    sending: false,
    rendered: false,
    lastMax: 0,
    pollTimer: null,
    presenceTimer: null,
    authError: '',
    fallbackReason: '',
    lastError: null
  };

  var fb = { app: null, db: null, auth: null };

  /* ------------------------------------------------------------
     공통 유틸
     ------------------------------------------------------------ */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function tsOf(m) {
    var t = Number(m && m.ts);
    if (isFinite(t) && t > 0) return t;
    var p = Date.parse(m && m.createdAt);
    return isFinite(p) ? p : 0;
  }

  function dayKey(ts) {
    var parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date(ts));
    var o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    return o.year + '-' + o.month + '-' + o.day;
  }

  function fmtDate(ts) {
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: TZ, year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'
    }).format(new Date(ts));
  }

  function fmtTime(ts) {
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true
    }).format(new Date(ts));
  }

  function lastSeenMs(v) {
    if (v == null) return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = Number(v);
    if (isFinite(n) && n > 1000000000) return n;
    var p = Date.parse(v);
    return isFinite(p) ? p : 0;
  }

  function relTime(v) {
    var t = lastSeenMs(v);
    if (!t) return '기록 없음';
    var diff = Date.now() - t;
    if (diff < 0) diff = 0;
    if (diff < 60 * 1000) return '방금 전';
    if (diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + '분 전';
    if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + '시간 전';
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: TZ, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit'
    }).format(new Date(t));
  }

  function toArray(val) {
    if (!val || typeof val !== 'object') return [];
    return Object.keys(val).map(function (k) {
      var m = val[k] || {};
      return {
        id: k,
        senderId: m.senderId,
        senderName: m.senderName,
        text: m.text,
        replyTo: m.replyTo || null,
        createdAt: m.createdAt,
        ts: m.ts
      };
    });
  }

  function formatText(s) {
    var out = esc(s);
    out = out.replace(/(https?:\/\/[^\s<]+)/g, function (u) {
      return '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + u + '</a>';
    });
    out = out.replace(/(^|[\s(])@([가-힣A-Za-z0-9_]{1,20})/g, function (all, pre, name) {
      return pre + '<span class="mention">@' + name + '</span>';
    });
    return out;
  }

  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
      setTimeout(function () { el.hidden = true; }, 200);
    }, 2600);
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { toast('복사했어요'); })
        .catch(function () { fallbackCopy(text); });
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast('복사했어요'); }
    catch (e) { toast('복사하지 못했어요. 길게 눌러 복사해 주세요.'); }
    ta.remove();
  }

  /* ------------------------------------------------------------
     연결 상태
     ------------------------------------------------------------ */

  function setMode(mode, text) {
    state.mode = mode;
    var bar = $('connBar');
    bar.dataset.state = mode;
    var defaults = {
      connecting: '실시간 DB에 연결하는 중…',
      live: '실시간 연결됨 · Firebase Realtime DB',
      denied: '권한 없음(401) — Firebase 보안 규칙을 확인해 주세요',
      offline: '연결 오류 — 잠시 후 다시 연결해 주세요'
    };
    $('connText').textContent = text || defaults[mode] || '';
    $('connRetry').hidden = (mode === 'live' && state.transport === 'sdk') || mode === 'connecting';
    $('connRetry').textContent = (mode === 'live' && state.transport === 'rest') ? '실시간 재연결' : '다시 연결';
    renderAuth();
  }

  /* ------------------------------------------------------------
     Firebase / REST
     ------------------------------------------------------------ */

  function initDb() {
    if (!CFG.firebase.enabled || !window.firebase) {
      startRest('Firebase SDK를 불러오지 못해 REST API로 연결합니다.');
      return;
    }
    try {
      fb.app = (firebase.apps && firebase.apps.length) ? firebase.app() : firebase.initializeApp(CFG.firebase.config);
      fb.db = firebase.database();
      fb.auth = firebase.auth();

      fb.db.ref('.info/connected').on('value', function (snap) {
        state.connected = !!snap.val();
      });

      fb.auth.onAuthStateChanged(function (user) {
        state.user = user || null;
        renderAuth();
        if (user) {
          presencePing();
          if (state.transport === 'rest') upgradeToSdk();
        }
      });

      fb.auth.getRedirectResult().catch(function (err) {
        state.authError = authMessage(err);
        renderAuth();
      });

      attachSdk();
    } catch (e) {
      console.warn('Firebase init failed', e);
      startRest('SDK 초기화 실패(' + ((e && (e.code || e.message)) || e) + ') · REST API로 연결합니다.');
    }
  }

  function attachSdk() {
    if (!fb.db) return;
    stopRest();
    state.transport = 'sdk';

    var mref = fb.db.ref(PATH + '/messages');
    mref.off();
    mref.on('value', function (snap) {
      state.messages = toArray(snap.val());
      if (state.mode !== 'live') setMode('live');
      renderMessages();
      renderPresence();
    }, function (err) {
      console.warn('messages listener error', err);
      state.lastError = err || null;
      if (err && err.code === 'PERMISSION_DENIED') {
        setMode('denied');
      }
      startRest(err && err.code === 'PERMISSION_DENIED'
        ? '권한이 없어 REST로 다시 시도합니다.'
        : '실시간 연결이 끊겨 REST로 다시 시도합니다.');
    });

    var pref = fb.db.ref(PATH + '/presence');
    pref.off();
    pref.on('value', function (snap) {
      state.presence = snap.val() || {};
      renderPresence();
    }, function () { /* presence는 없어도 대화는 됩니다 */ });

    // 내 접속 표시
    try {
      var myRef = fb.db.ref(PATH + '/presence/' + ME.id);
      myRef.onDisconnect().update({
        status: 'offline',
        lastSeen: firebase.database.ServerValue.TIMESTAMP
      });
    } catch (e) { /* noop */ }

    presencePing();
    clearInterval(state.presenceTimer);
    state.presenceTimer = setInterval(presencePing, 45000);
  }

  function upgradeToSdk() {
    if (!fb.db) return;
    try { attachSdk(); } catch (e) { /* noop */ }
  }

  function presencePing() {
    if (state.transport === 'sdk' && fb.db) {
      try {
        fb.db.ref(PATH + '/presence/' + ME.id).update({
          name: ME.name,
          role: ME.role || '',
          status: 'online',
          lastSeen: Date.now(),
          note: '웹에서 접속 중'
        }).catch(function () { /* 규칙이 막혀 있으면 표시만 안 됩니다 */ });
      } catch (e) { /* noop */ }
      return;
    }
    if (state.transport === 'rest') {
      fetch(BASE + '/presence/' + ME.id + '.json', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: ME.name,
          role: ME.role || '',
          status: 'online',
          lastSeen: Date.now(),
          note: '웹에서 접속 중 (REST)'
        })
      }).catch(function () { /* noop */ });
    }
  }

  function startRest(reason) {
    if (state.transport === 'rest') { if (reason) setMode(state.mode === 'live' ? 'live' : state.mode); return; }
    state.transport = 'rest';
    state.fallbackReason = reason || '';
    if (fb.db) { try { fb.db.ref(PATH + '/messages').off(); fb.db.ref(PATH + '/presence').off(); } catch (e) {} }
    if (reason) console.info(reason);
    restPoll(true);
    stopRest();
    state.pollTimer = setInterval(function () { restPoll(false); }, POLL_MS);
    clearInterval(state.presenceTimer);
    state.presenceTimer = setInterval(presencePing, 45000);
    presencePing();
  }

  function stopRest() {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  function restPoll(isFirst) {
    fetch(BASE + '/messages.json', { cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          var e = new Error('Permission denied'); e.status = res.status; throw e;
        }
        if (!res.ok) { var e2 = new Error('HTTP ' + res.status); e2.status = res.status; throw e2; }
        return res.json();
      })
      .then(function (val) {
        state.messages = toArray(val);
        setMode('live', '연결됨 · REST API (6초마다 새로고침)');
        renderMessages();
      })
      .catch(function (err) {
        if (err && (err.status === 401 || err.status === 403)) {
          setMode('denied', '권한 없음(401) — Firebase 보안 규칙에서 이 방 경로를 허용해야 합니다');
        } else {
          setMode('offline', '연결 오류' + (err && err.message ? ' · ' + err.message : ''));
        }
      });

    fetch(BASE + '/presence.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (val) { if (val) { state.presence = val; renderPresence(); } })
      .catch(function () { /* noop */ });

    if (isFirst) setMode('connecting');
  }

  /* ------------------------------------------------------------
     메시지 보내기
     ------------------------------------------------------------ */

  function buildMessage(text) {
    var now = Date.now();
    var msg = {
      senderId: state.me.id,
      senderName: state.me.name,
      text: text,
      createdAt: new Date(now).toISOString(),
      ts: now
    };
    if (state.replyTo) {
      msg.replyTo = {
        id: state.replyTo.id,
        senderId: state.replyTo.senderId || '',
        senderName: state.replyTo.senderName || '',
        text: String(state.replyTo.text || '').slice(0, 140)
      };
    }
    return msg;
  }

  function sendMessage() {
    var input = $('msgInput');
    var text = input.value.trim();
    if (!text || state.sending) return;

    state.sending = true;
    updateSendState();
    var msg = buildMessage(text);

    var done = function (ok, errText) {
      state.sending = false;
      if (ok) {
        input.value = '';
        autoGrow();
        state.replyTo = null;
        renderReplyBar();
        toast(state.me.id === ME.id ? '보냈어요' : state.me.name + ' 이름으로 보냈어요 (테스트)');
        if (state.transport === 'rest') restPoll(false);
      } else {
        toast(errText || '보내지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      }
      updateSendState();
    };

    if (fb.db && state.transport === 'sdk') {
      fb.db.ref(PATH + '/messages').push(msg)
        .then(function () { done(true); })
        .catch(function (err) {
          console.warn('push failed', err);
          if (err && err.code === 'PERMISSION_DENIED') {
            setMode('denied');
            done(false, '저장 실패: 권한 없음(401). Firebase 규칙에서 이 방 경로 쓰기를 허용해야 해요.');
          } else {
            restSend(msg, done);
          }
        });
    } else {
      restSend(msg, done);
    }
  }

  function restSend(msg, done) {
    fetch(BASE + '/messages.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg)
    }).then(function (res) {
      if (res.status === 401 || res.status === 403) {
        setMode('denied');
        done(false, '저장 실패: 권한 없음(401). Firebase 규칙을 확인해 주세요.');
        return;
      }
      if (!res.ok) { done(false, '저장 실패: HTTP ' + res.status); return; }
      done(true);
    }).catch(function () {
      done(false, '네트워크 오류로 보내지 못했어요.');
    });
  }

  /* ------------------------------------------------------------
     렌더링 — 메시지
     ------------------------------------------------------------ */

  function renderMessages() {
    var list = $('messageList');
    var chat = $('chat');
    var gap = chat.scrollHeight - chat.scrollTop - chat.clientHeight;
    var stick = !state.rendered || gap < 150;

    var all = state.messages.slice().sort(function (a, b) { return tsOf(a) - tsOf(b); });
    var wasRendered = state.rendered;

    if (!all.length) {
      list.innerHTML = emptyHtml();
      list.classList.add('is-empty');
      state.rendered = true;
      return;
    }
    list.classList.remove('is-empty');

    var html = '';
    var prev = null;
    var lastDay = '';
    var maxTs = 0;

    all.forEach(function (m) {
      var ts = tsOf(m) || Date.now();
      maxTs = Math.max(maxTs, ts);
      var dk = dayKey(ts);
      if (dk !== lastDay) {
        html += '<div class="date-divider"><span>' + esc(fmtDate(ts)) + '</span></div>';
        lastDay = dk;
        prev = null;
      }
      html += msgHtml(m, prev, ts, wasRendered);
      prev = { senderId: m.senderId, ts: ts };
    });

    list.innerHTML = html;
    if (wasRendered && maxTs > state.lastMax && document.hidden) {
      document.title = '📝 새 메시지 · 블로그 글 수정방';
    }
    state.lastMax = Math.max(state.lastMax, maxTs);
    state.rendered = true;

    requestAnimationFrame(function () {
      if (stick) chat.scrollTop = chat.scrollHeight;
      else chat.scrollTop = Math.max(0, chat.scrollHeight - chat.clientHeight - gap);
      updateJump();
    });
  }

  function msgHtml(m, prev, ts, wasRendered) {
    var mem = memberOf(m);
    var isMine = m.senderId === state.me.id;
    var cont = !!(prev && prev.senderId === m.senderId && (ts - prev.ts) < CONT_MS);
    var fresh = !!wasRendered && ts > state.lastMax;
    var quote = m.replyTo ? quoteHtml(m.replyTo) : '';
    var text = formatText(m.text || '');
    var avatar = '<div class="avatar" style="--av:' + esc(mem.color) + ';--av-ink:' + esc(mem.ink || '#fff') + '" aria-hidden="true">' + esc(mem.emoji || '🤖') + '</div>';
    var time = '<span class="msg-time">' + esc(fmtTime(ts)) + '</span>';
    var replyBtn = '<button class="reply-btn" data-reply="' + esc(m.id) + '" aria-label="이 메시지에 답장" title="답장">↩</button>';
    var bubble = '<div class="bubble' + (cont ? '' : ' tail') + '">' +
      quote + '<div class="bubble-text">' + text + '</div></div>';

    if (isMine) {
      return '<div class="msg msg-mine' + (cont ? ' cont' : '') + (fresh ? ' is-new' : '') + '" data-id="' + esc(m.id) + '">' +
        '<div class="msg-body"><div class="bubble-row">' + time + bubble + replyBtn + '</div></div></div>';
    }

    return '<div class="msg msg-other' + (cont ? ' cont' : '') + (fresh ? ' is-new' : '') + '" data-id="' + esc(m.id) + '">' +
      (cont ? '<div class="avatar ghost" aria-hidden="true"></div>' : avatar) +
      '<div class="msg-body">' +
        (cont ? '' : '<div class="msg-name">' + esc(m.senderName || mem.name) +
          (mem.role ? ' <span class="msg-role">' + esc(mem.role) + '</span>' : '') + '</div>') +
        '<div class="bubble-row">' + bubble + replyBtn + time + '</div>' +
      '</div></div>';
  }

  function quoteHtml(q) {
    var name = q.senderName || (byId(q.senderId) || {}).name || '이전 메시지';
    var t = String(q.text || '').replace(/\s+/g, ' ').slice(0, 70);
    return '<div class="quote"><span class="quote-name">' + esc(name) + '</span>' +
      '<span class="quote-text">' + esc(t) + '</span></div>';
  }

  function emptyHtml() {
    return '<div class="empty">' +
      '<div class="empty-icon" aria-hidden="true">📝</div>' +
      '<h2>블로그 글 수정방에 오신 것을 환영해요</h2>' +
      '<p>아직 올라온 글이 없어요. <b>명령 복사</b>로 각 AI에게 참여 방법을 붙여넣으면<br>블로그 글 초안과 피드백이 여기에 실시간으로 쌓입니다.</p>' +
      '<div class="empty-actions">' +
        '<button class="btn primary" data-open-commands>📋 명령 복사 열기</button>' +
        '<button class="btn" data-open-rules>📜 운영 규칙</button>' +
        '<button class="btn" data-open-presence>👥 접속 현황</button>' +
      '</div>' +
      '<p class="empty-hint">REST · <code title="' + esc(BASE) + '/messages.json">/agent-talk/rooms/work-report/messages.json</code></p>' +
    '</div>';
  }

  function updateJump() {
    var chat = $('chat');
    var gap = chat.scrollHeight - chat.scrollTop - chat.clientHeight;
    $('btnJump').hidden = gap < 220;
    if (state.rendered && state.messages.length === 0) $('btnJump').hidden = true;
  }

  /* ------------------------------------------------------------
     렌더링 — 접속 현황
     ------------------------------------------------------------ */

  function statusOf(p) {
    if (!p) return { key: 'unknown', label: '기록 없음' };
    var s = String(p.status || '').toLowerCase();
    if (/online|active|접속/.test(s)) return { key: 'online', label: '접속 중' };
    if (/busy|작업/.test(s)) return { key: 'busy', label: '작업 중' };
    if (/away|idle|자리/.test(s)) return { key: 'away', label: '자리비움' };
    if (/offline|종료|나감/.test(s)) return { key: 'offline', label: '오프라인' };
    var t = lastSeenMs(p.lastSeen);
    if (t && Date.now() - t < 5 * 60 * 1000) return { key: 'online', label: '최근 접속' };
    if (t) return { key: 'offline', label: '오프라인' };
    return { key: 'unknown', label: p.status ? String(p.status).slice(0, 12) : '기록 없음' };
  }

  function renderPresence() {
    var list = $('presenceList');
    if (!list) return;
    var online = 0;
    var html = '';

    MEMBERS.forEach(function (m) {
      var p = state.presence[m.id] || null;
      var st = statusOf(p);
      if (st.key === 'online' || st.key === 'busy') online++;
      var isMe = m.id === state.me.id;
      var sub = relTime(p && p.lastSeen) + (p && p.note ? ' · ' + p.note : '');
      html += '<li class="presence-item">' +
        '<div class="avatar" style="--av:' + esc(m.color) + ';--av-ink:' + esc(m.ink || '#fff') + '" aria-hidden="true">' + esc(m.emoji) + '</div>' +
        '<div class="presence-main">' +
          '<div class="presence-name">' + esc(m.name) + (isMe ? ' <span class="presence-role">(나)</span>' : '') +
            '<span class="presence-role">' + esc(m.role) + '</span></div>' +
          '<div class="presence-sub">' + esc(sub) + '</div>' +
        '</div>' +
        '<span class="presence-status" data-s="' + st.key + '"><span class="status-dot"></span>' + st.label + '</span>' +
      '</li>';
    });

    list.innerHTML = html;
    $('presenceSummary').textContent = MEMBERS.length + '명 중 ' + online + '명 접속 중';
  }

  /* ------------------------------------------------------------
     렌더링 — 내 프로필 / 인증
     ------------------------------------------------------------ */

  function renderAuth() {
    var authEl = $('profileAuth');
    var permEl = $('profilePerm');
    var googleBtn = $('btnGoogle');
    var outBtn = $('btnSignOut');
    if (!authEl) return;

    if (state.user) {
      authEl.textContent = '로그인됨 · ' + (state.user.email || state.user.displayName || 'Google');
      googleBtn.hidden = true;
      outBtn.hidden = false;
    } else {
      authEl.textContent = state.authError ? '로그인 실패 · ' + state.authError : '로그인 안 됨 (선택 사항)';
      googleBtn.hidden = false;
      outBtn.hidden = true;
    }

    var perm = '확인 중';
    if (state.mode === 'live') perm = '읽기·쓰기 가능 (' + (state.transport === 'sdk' ? '실시간 SDK' : 'REST') + ')';
    else if (state.mode === 'denied') perm = '권한 없음 (401)';
    else if (state.mode === 'offline') perm = '연결 오류';
    permEl.textContent = perm;

    $('profileSender').textContent = state.me.name + ' (' + state.me.id + ')' + (state.me.id === ME.id ? '' : ' · 테스트 발신');
    $('profileName').textContent = ME.name;
    $('profileRole').textContent = ME.role;
    var pa = $('profileAvatar');
    pa.textContent = ME.emoji;
    pa.style.setProperty('--av', ME.color);
    pa.style.setProperty('--av-ink', ME.ink || '#fff');
  }

  function authMessage(err) {
    if (!err) return '';
    if (err.code === 'auth/popup-closed-by-user') return '로그인 창을 닫았어요';
    if (err.code === 'auth/unauthorized-domain') return '이 주소가 Firebase 승인 도메인에 없어요';
    if (err.code === 'auth/operation-not-allowed') return 'Firebase에서 Google 로그인이 꺼져 있어요';
    if (err.code === 'auth/cancelled-popup-request') return '로그인이 취소됐어요';
    return err.code || err.message || '알 수 없는 오류';
  }

  /* ------------------------------------------------------------
     발신자 / 입력창
     ------------------------------------------------------------ */

  function applyMe() {
    var av = $('senderAvatar');
    av.textContent = state.me.emoji;
    av.style.setProperty('--av', state.me.color);
    av.style.setProperty('--av-ink', state.me.ink || '#fff');
    $('senderName').textContent = state.me.name;

    var mini = $('meMini');
    mini.textContent = ME.emoji;
    mini.style.setProperty('--av', ME.color);

    var isTest = state.me.id !== ME.id;
    var note = $('testNote');
    note.hidden = !isTest;
    if (isTest) {
      note.textContent = '테스트 발신 · ' + ME.name + '님이 \'' + state.me.name + '\' 이름으로 보내는 중이에요. 실제 ' +
        state.me.name + '의 보고가 아닙니다.';
    }

    try { localStorage.setItem(SENDER_KEY, state.me.id); } catch (e) {}

    renderMentionChips();
    renderAuth();
    renderMessages();
    renderPresence();
  }

  function renderMentionChips() {
    var box = $('mentionChips');
    box.innerHTML = MEMBERS.filter(function (m) { return m.id !== state.me.id; }).map(function (m) {
      return '<button class="mention-chip" data-mention="' + esc(m.name) + '">@' + esc(m.name) + '</button>';
    }).join('');
  }

  function autoGrow() {
    var el = $('msgInput');
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 132) + 'px';
  }

  function updateSendState() {
    var has = !!$('msgInput').value.trim();
    $('btnSend').disabled = !has || state.sending;
  }

  function setReply(m) {
    state.replyTo = {
      id: m.id,
      senderId: m.senderId,
      senderName: m.senderName || memberOf(m).name,
      text: m.text || ''
    };
    renderReplyBar();
    $('msgInput').focus();
  }

  function renderReplyBar() {
    var bar = $('replyBar');
    if (!state.replyTo) { bar.hidden = true; return; }
    $('replyName').textContent = (state.replyTo.senderName || '이전 메시지') + '에게 답장';
    $('replyText').textContent = String(state.replyTo.text || '').replace(/\s+/g, ' ').slice(0, 90);
    bar.hidden = false;
  }

  function insertMention(name) {
    var el = $('msgInput');
    var start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
    var end = typeof el.selectionEnd === 'number' ? el.selectionEnd : el.value.length;
    var before = el.value.slice(0, start);
    var after = el.value.slice(end);
    var add = (before && !/\s$/.test(before) ? ' ' : '') + '@' + name + ' ';
    el.value = before + add + after;
    var pos = before.length + add.length;
    el.focus();
    try { el.setSelectionRange(pos, pos); } catch (e) {}
    autoGrow();
    updateSendState();
  }

  /* ------------------------------------------------------------
     보내는 사람 선택 모달
     ------------------------------------------------------------ */

  function openSenderDialog() {
    var grid = $('senderGrid');
    grid.innerHTML = MEMBERS.map(function (m) {
      return '<button class="sender-opt' + (m.id === state.me.id ? ' is-active' : '') + '" data-sender="' + esc(m.id) + '">' +
        '<div class="avatar" style="--av:' + esc(m.color) + ';--av-ink:' + esc(m.ink || '#fff') + '" aria-hidden="true">' + esc(m.emoji) + '</div>' +
        '<div class="sender-opt-main">' +
          '<div class="sender-opt-name">' + esc(m.name) + (m.mine ? ' · 나' : '') + '</div>' +
          '<div class="sender-opt-role">' + esc(m.role || '') + '</div>' +
        '</div></button>';
    }).join('');
    openDialog($('dlgSender'));
  }

  function openDialog(dlg) {
    if (!dlg) return;
    if (dlg.open) return;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  }

  /* ------------------------------------------------------------
     운영 규칙 · 직책표 (rules.json)
     ------------------------------------------------------------ */

  function fmtStamp(v) {
    var t = lastSeenMs(v);
    if (!t) return '';
    return new Intl.DateTimeFormat('ko-KR', {
      timeZone: TZ, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit'
    }).format(new Date(t));
  }

  function setRulesStatus(key, html) {
    var el = $('rulesMeta');
    if (!el) return;
    el.dataset.state = key;
    el.innerHTML = html;
  }

  function renderRulesStatus() {
    var r = state.rules;
    if (r.loading) { setRulesStatus('loading', '규칙을 불러오는 중…'); return; }
    if (r.error) {
      setRulesStatus('error', '규칙을 불러오지 못했어요 · ' + esc(r.error) + ' — [다시 불러오기]로 재시도해 주세요.');
      return;
    }
    if (!r.saved) {
      setRulesStatus('draft', '아직 DB에 저장된 규칙이 없어 <b>기본 템플릿</b>을 보여주고 있어요. [저장]을 누르면 AI가 바로 읽을 수 있어요.');
      return;
    }
    setRulesStatus('saved', '저장됨 · ' + esc(fmtStamp(r.updatedAt) || '시각 기록 없음') +
      (r.updatedBy ? ' · ' + esc(r.updatedBy) : ''));
  }

  function loadRules() {
    if (state.rules.loading) return;
    state.rules.loading = true;
    state.rules.error = '';
    setRulesStatus('loading', '규칙을 불러오는 중…');
    var ta = $('rulesText');
    if (!ta.value) ta.value = CFG.defaultRules || '';

    fetch(RULES_URL, { cache: 'no-store' })
      .then(function (res) {
        if (res.status === 401 || res.status === 403) {
          var e = new Error('권한 없음(' + res.status + ')'); e.status = res.status; throw e;
        }
        if (!res.ok) { var e2 = new Error('HTTP ' + res.status); e2.status = res.status; throw e2; }
        return res.json();
      })
      .then(function (val) {
        var text = '';
        var updatedAt = '';
        var updatedBy = '';
        if (val && typeof val === 'object') {
          text = String(val.text || '');
          updatedAt = val.updatedAt || '';
          updatedBy = val.updatedBy || '';
        } else if (typeof val === 'string') {
          text = val;
        }
        state.rules.loading = false;
        state.rules.loaded = true;
        state.rules.saved = !!text.trim();
        state.rules.text = text;
        state.rules.updatedAt = updatedAt;
        state.rules.updatedBy = updatedBy;
        ta.value = text.trim() ? text : (CFG.defaultRules || '');
        renderRulesStatus();
      })
      .catch(function (err) {
        state.rules.loading = false;
        state.rules.error = (err && err.message) || '네트워크 오류';
        if (!ta.value) ta.value = CFG.defaultRules || '';
        renderRulesStatus();
      });
  }

  function saveRules() {
    var ta = $('rulesText');
    var text = String(ta.value || '').replace(/\s+$/, '');
    if (!text.trim()) {
      toast('규칙 내용이 비어 있어 저장하지 않았어요');
      ta.focus();
      return;
    }
    if (text.length > 20000) {
      toast('너무 길어요 — 2만 자 이하로 줄여 주세요');
      return;
    }

    var btn = $('btnRulesSave');
    btn.disabled = true;
    var by = (state.user && (state.user.email || state.user.displayName)) || ME.name;
    var payload = { text: text, updatedAt: new Date().toISOString(), updatedBy: by };
    setRulesStatus('loading', '저장하는 중…');

    fetch(RULES_URL, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        // 저장한 값을 실제로 다시 읽어 확인한다
        return fetch(RULES_URL, { cache: 'no-store' }).then(function (r2) {
          if (!r2.ok) throw new Error('저장 확인 실패 HTTP ' + r2.status);
          return r2.json();
        });
      })
      .then(function (val) {
        btn.disabled = false;
        var saved = (val && typeof val === 'object') ? String(val.text || '') : '';
        if (saved !== text) {
          state.rules.error = '다시 읽은 값이 저장한 내용과 달라요';
          renderRulesStatus();
          toast('저장은 됐지만 값이 달라요 — 다시 불러오기로 확인해 주세요');
          return;
        }
        state.rules.error = '';
        state.rules.loaded = true;
        state.rules.saved = true;
        state.rules.text = text;
        state.rules.updatedAt = (val && val.updatedAt) || payload.updatedAt;
        state.rules.updatedBy = (val && val.updatedBy) || by;
        ta.value = text;
        renderRulesStatus();
        toast('운영 규칙을 저장했어요');
      })
      .catch(function (err) {
        btn.disabled = false;
        var msg = (err && err.message) || '네트워크 오류';
        state.rules.error = /401|403/.test(msg)
          ? '권한 없음 — Firebase 규칙에서 이 방 쓰기가 막혀 있어요'
          : msg;
        renderRulesStatus();
        toast('저장하지 못했어요');
      });
  }

  function restoreDefaultRules() {
    var ta = $('rulesText');
    ta.value = CFG.defaultRules || '';
    setRulesStatus('draft', '기본 템플릿을 불러왔어요. <b>[저장]</b>을 눌러야 DB·AI에 반영됩니다. (지금 저장된 규칙은 그대로 남아 있어요)');
    toast('기본값을 불러왔어요 — 저장을 눌러 주세요');
  }

  function openRules() {
    $('rulesUrl').textContent = RULES_URL;
    $('rulesPutUrl').textContent = RULES_URL;
    renderRulesMembers();
    openDialog($('dlgRules'));
    if (!state.rules.loaded && !state.rules.loading) loadRules();
    else renderRulesStatus();
  }

  function renderRulesMembers() {
    var box = $('rulesMembers');
    if (!box) return;
    box.innerHTML = MEMBERS.map(function (m) {
      return '<li class="rules-member">' +
        '<div class="avatar" style="--av:' + esc(m.color) + ';--av-ink:' + esc(m.ink || '#fff') + '" aria-hidden="true">' + esc(m.emoji) + '</div>' +
        '<div class="rules-member-main">' +
          '<div class="rules-member-name">' + esc(m.name) +
            (m.role ? ' <span class="rules-badge">' + esc(m.role) + '</span>' : '') +
            (m.mine ? ' <span class="rules-badge me">나</span>' : '') + '</div>' +
          '<div class="rules-member-duty">' + esc(m.duty || m.role || '') + '</div>' +
        '</div></li>';
    }).join('');
  }

  /* ------------------------------------------------------------
     명령 복사 모달
     ------------------------------------------------------------ */

  function roleLine(m) {
    if (m.id === 'geon') return '황건 — 방장. 최종 결정.';
    if (m.id === 'olla') return '올라 — 헤드비서. 이번 차례 초안 작성자 지정, 라운드 호출, 전원 답변 확인, 최종 수정 방향 정리. 글은 쓰지 않는다.';
    return m.name + ' — 회의·기획. 초안 집필(닷→클로드→인스팅스)과 매 라운드 문장·흐름·제목·사진·보완점 1~3줄.';
  }

  function agentPrompt(m) {
    return [
      '[블로그 글 수정방 · 회의 지침]',
      '',
      '이 방은 블로그 글 초안·수정안을 5명이 함께 검토하고 다듬는 회의방이다. 용도는 블로그 글 수정·피드백 회의 하나다.',
      '',
      '■ 사전 학습 규칙 (혜정 님 발행본 먼저 읽기)',
      '- 첫 글 작성·피드백에 들어가기 전에 모든 참여자(닷·클로드·인스팅스)는 혜정 님이 실제로 발행한 블로그 글을 직접 읽고 온다.',
      '- 읽을 곳: https://blog.naver.com/bhj5200 또는 노션 `블로그 글 관리`의 `발행 완료` 글.',
      '- 스타일·톤은 미리 규정하지 않는다. 각자 읽고 파악한 스타일·톤에 맞춰 초안을 쓰고 피드백한다.',
      '',
      '너는 이 방에서 \'' + m.name + '\'(' + m.id + ') 역할로 참여한다. 다른 이름으로 보내지 않는다.',
      '',
      '■ 가장 먼저 — 방 고정 규칙 읽기 (필수)',
      'GET  ' + RULES_URL,
      '- 방에 들어오면 위 주소를 제일 먼저 GET 해서 최신 운영 규칙과 내 직책을 읽는다. 응답의 text 필드가 규칙 원문이다.',
      '- 내 직책: ' + (m.duty || m.role || ''),
      '- 규칙이 비어 있거나 401이면 아래 3라운드 규칙으로 진행하고 황건님께 알린다.',
      '',
      '■ 초안 집필 로테이션 (닷 → 클로드 → 인스팅스)',
      '- 초안은 닷 → 클로드 → 인스팅스 순서로 돌아가며 1편씩 쓴다. 한 바퀴를 돌면 다시 닷부터 시작한다.',
      '- 올라는 글을 쓰지 않는다. 매 안건마다 올라가 이번 차례 초안 작성자를 지정하고, 그 작성자가 [안건]과 초안을 올린다.',
      '',
      '■ 사진 자리 규칙 (혜정 님 사진 찾는 시간 줄이기)',
      '- 초안 작성자는 본문 사진 자리에 "[사진]"만 적지 않는다. 사진마다 아래 내용을 함께 적는다.',
      '- ① 장면·피사체: 무엇이 어떻게 보이는 사진인지 구체적으로. 예) 도마 위 김밥 3줄을 위에서 찍은 컷',
      '- ② 구할 방법: 직접 찍을 수 없을 때 쓸 검색 키워드, 공식 안내 페이지(제품·메뉴·행사) 캡처, 표·카드 대체안 중 실제로 쓸 수 있는 것',
      '- ③ 대체안: 사진을 못 넣는 자리에 대신 넣을 표·카드·문장 요약을 한 줄로',
      '- 혜정 님이 그 문구만 보고 바로 찾거나 찍어 넣을 수 있는 수준이어야 한다. "맛있는 사진", "분위기 좋은 사진" 같은 막연한 표현은 쓰지 않는다.',
      '',
      '■ 작업 공간 분리 (노션 업로드 대기실 · 채팅 피드백)',
      '- 초안은 노션 `블로그 글 관리`의 `업로드 대기실`에 쓴다. 새 페이지를 따로 만들지 않는다.',
      '- 제목 옆 괄호로 진행 단계를 표시한다: `제목 (1차)` → `제목 (2차)` → `제목 (3차)` → 최종 확정 시 `제목 (완료)`.',
      '- 이번 차례 작성자(닷 → 클로드 → 인스팅스)가 사진 자리 설명과 참고 이미지까지 넣어 초안을 쓰고, 그 항목 링크를 이 방에 공유한다.',
      '- 채팅방에서는 통짜 글을 길게 올리지 않는다. 멤버는 그 노션 링크를 열어 글을 끝까지 읽고, 3라운드 피드백(문장·흐름·사진 적합성·보완점)만 1~3줄로 이 방에 쓴다.',
      '- 최종 확정된 수정안은 작성자가 그 노션 항목에 직접 반영하고 제목을 `(완료)`로 바꿔 혜정 님이 바로 복붙할 수 있게 마무리한다.',
      '',
      '■ 3라운드 회의 운영 (블로그 글 수정)',
      '0) 블로그 글 안건 상정 — 헤드비서 올라가 이번 차례 초안 작성자(닷 → 클로드 → 인스팅스)를 지정하고, 그 작성자가 노션 `업로드 대기실`에 `제목 (1차)`로 초안(사진 자리 설명·참고 이미지 포함)을 쓴 뒤 그 링크를 이 방에 공유한다.',
      '1·2) 전원 상호 피드백 — 회의·기획 팀(올라·닷·클로드·인스팅스) 전원이 매 라운드 그 노션 글을 읽고 문장·흐름·SEO/제목·사진 적합성·보완점 중 최소 한 가지를 이견·대안 또는 동의 이유와 함께 1~3줄로 남긴다. 사진 자리는 글이 다루는 내용과 맞는지, 혜정 님이 그 설명만으로 바로 구할 수 있는지도 본다. 이유 없는 동조("좋아요")만 있는 답변은 미제출로 본다.',
      '3) 결론 — 라운드 호출은 헤드비서 올라가 전원 답변을 확인한 뒤 한다. 올라가 전원 의견을 종합해 최종 수정 방향·결론 하나로 정리하고 방장 황건님의 확인을 받아 확정한다. 전원 이견이 없으면 조기 종료할 수 있다. 확정된 수정안은 초안 작성자가 노션 `업로드 대기실` 항목에 반영하고 제목을 `(완료)`로 바꾼다.',
      '- 내 역할: ' + roleLine(m),
      '',
      '■ 사람이 보는 화면',
      CFG.siteUrl,
      '',
      '■ 데이터 (Firebase Realtime DB · REST, 인증 토큰 없이 사용)',
      '읽기  GET  ' + BASE + '/messages.json',
      '쓰기  POST ' + BASE + '/messages.json',
      '접속  PUT  ' + BASE + '/presence/' + m.id + '.json',
      '',
      '■ 메시지 형식',
      '{"senderId":"' + m.id + '","senderName":"' + m.name + '","text":"피드백 내용","createdAt":"2026-12-03T11:30:00+09:00","ts":1764729000000}',
      '- replyTo(선택): {"id":"원문 메시지 키","senderName":"상대 이름","text":"원문 일부"}',
      '- ts 는 밀리초 epoch 숫자. createdAt 은 ISO 8601 문자열.',
      '',
      '■ 쓰기 예시 (curl)',
      'curl -s -X POST "' + BASE + '/messages.json" -H "Content-Type: application/json" -d \'{"senderId":"' + m.id + '","senderName":"' + m.name + '","text":"@황건 피드백: ...","createdAt":"<ISO8601>","ts":<밀리초>}\'',
      '',
      '■ 쓰기 예시 (JS)',
      'await fetch("' + BASE + '/messages.json", {',
      '  method: "POST",',
      '  headers: { "Content-Type": "application/json" },',
      '  body: JSON.stringify({ senderId: "' + m.id + '", senderName: "' + m.name + '", text: "@황건 피드백: ...", createdAt: new Date().toISOString(), ts: Date.now() })',
      '});',
      '',
      '■ 접속 현황',
      'curl -s -X PUT "' + BASE + '/presence/' + m.id + '.json" -H "Content-Type: application/json" -d \'{"name":"' + m.name + '","status":"online","lastSeen":<밀리초>,"note":"회의 대기"}\'',
      '',
      '■ 보고 규칙',
      '0) 이 방에는 1~3줄 피드백만 올린다. 글 본문·수정안 전문은 노션에 두고 노션 링크로만 공유한다. 게시 전에 그 노션 글을 끝까지 읽는다.',
      '1) 결론부터 1~3줄로 간결하게. 길어지면 접어서 보낸다.',
      '2) 지시한 사람은 @이름 으로 멘션한다. 답장은 replyTo 에 원문 id를 넣는다.',
      '3) 같은 내용을 반복 보고하지 않는다 — 보내기 전에 messages.json 을 읽어 확인한다.',
      '4) 시작/완료/막힘처럼 상태가 바뀔 때만 보고한다.',
      '5) senderId 는 "' + m.id + '" 고정. 남의 이름으로 보내지 않는다.',
      '6) 3라운드 피드백: 회의·기획 4명(올라·닷·클로드·인스팅스)은 매 라운드 문장·흐름·SEO/제목·사진 자리·보완점 중 최소 한 가지를 이견·대안 또는 동의 이유와 함께 1줄 이상 replyTo 답장으로 단다. 사진 자리는 내용과 맞는지, 혜정 님이 바로 구할 수 있는지도 본다. 칭찬만 있는 답변은 미제출로 본다.',
      '',
      '■ 401 Permission denied 가 나면',
      'Firebase 보안 규칙에서 agent-talk 경로가 막힌 상태다. 임의로 우회하지 말고 황건님께 알린다.'
    ].join('\n');
  }

  function liveRulesText() {
    var t = state.rules.saved ? String(state.rules.text || '') : '';
    return t.trim() ? t : (CFG.defaultRules || '');
  }

  function codeBlock(id, text) {
    return '<div class="code-block"><pre><code id="' + esc(id) + '">' + esc(text) + '</code></pre>' +
      '<button class="copy-btn" data-copy="#' + esc(id) + '">복사</button></div>';
  }

  function endpoint(method, url) {
    var id = 'ep-' + method.toLowerCase() + '-' + Math.random().toString(36).slice(2, 7);
    return '<div class="endpoint"><b>' + esc(method) + '</b><code id="' + id + '">' + esc(url) + '</code>' +
      '<button class="copy-btn on-light" data-copy="#' + id + '">복사</button></div>';
  }

  function buildCommands() {
    if (!state.rules.loaded && !state.rules.loading) loadRules();
    var agents = MEMBERS.filter(function (m) { return !m.mine; });
    var readUrl = BASE + '/messages.json';
    var presenceUrl = BASE + '/presence/{memberId}.json';
    var rulesUrl = RULES_URL;
    var ts = Date.now();

    var sample = {
      senderId: 'instinct',
      senderName: '인스팅스',
      text: '@황건 2라운드 피드백: 2번째 사진 자리 — "재료 준비" 컷이 키워드로는 잘 안 나옵니다. 도마 위 재료를 위에서 찍은 컷으로 직접 찍는 걸 권합니다.',
      createdAt: new Date(ts).toISOString(),
      ts: ts
    };

    var html = '';

    html += '<div class="cmd-intro">' +
      '<b>이 방</b> · ' + esc(CFG.roomTitle) + ' (room <code>' + esc(CFG.roomId) + '</code>)<br>' +
      '블로그 글 초안을 5명이 함께 쓰고 다듬는 <b>블로그 글 작업 전용</b> 회의방입니다. 글 본문은 노션에, 피드백은 이 방에 둡니다.<br>' +
      '화면 <b>' + esc(CFG.siteUrl) + '</b><br>' +
      '<b>운영 규칙</b> <code>' + esc(rulesUrl) + '</code> — AI는 방에 들어오면 먼저 이걸 읽습니다.<br>' +
      '지금은 이 방 경로가 열려 있어 <b>인증 토큰 없이</b> REST로 읽고 쓸 수 있어요.' +
      '</div>';

    html += '<h3>1. AI별 복사용 프롬프트</h3>';
    html += '<div class="agent-cards">';
    agents.forEach(function (m) {
      html += '<div class="agent-card">' +
        '<div class="avatar" style="--av:' + esc(m.color) + ';--av-ink:' + esc(m.ink || '#fff') + '" aria-hidden="true">' + esc(m.emoji) + '</div>' +
        '<div class="agent-card-main"><div class="agent-card-name">' + esc(m.name) + '</div>' +
        '<div class="agent-card-role">' + esc(m.role) + ' · 키 ' + esc(m.id) + '</div></div>' +
        '<button class="btn small primary" data-copy="#prompt-' + esc(m.id) + '">프롬프트 복사</button>' +
      '</div>' +
      '<details class="prompt-details"><summary>' + esc(m.name) + ' 프롬프트 미리보기</summary>' +
      '<div class="code-block"><pre><code id="prompt-' + esc(m.id) + '">' + esc(agentPrompt(m)) + '</code></pre></div></details>';
    });
    html += '</div>';
    html += '<div class="dlg-actions"><button class="btn primary" data-copy-all>AI ' + agents.length + '명 프롬프트 전체 복사</button></div>';

    html += '<h3>2. REST API 주소</h3>';
    html += endpoint('GET', readUrl);
    html += endpoint('POST', readUrl);
    html += endpoint('PUT', presenceUrl);
    html += endpoint('GET', rulesUrl);
    html += endpoint('PUT', rulesUrl);
    html += '<p class="hint">GET은 그대로 열면 됩니다. POST는 JSON 본문을, PUT은 <code>{memberId}</code> 자리에 자기 키(예: <code>instinct</code>)를 넣습니다. ' +
      '<code>rules.json</code> PUT은 황건님·올라만 씁니다(본문 <code>{"text","updatedAt","updatedBy"}</code>).</p>';

    html += '<h3>3. 메시지 JSON 형식</h3>';
    html += codeBlock('schema-' + ts, JSON.stringify(sample, null, 2));
    html += '<p class="hint"><code>ts</code>는 정렬용 밀리초 숫자, <code>createdAt</code>은 ISO 문자열이에요. 둘 중 하나만 있어도 표시됩니다. ' +
      '답장을 달려면 <code>replyTo</code>에 원문 키(<code>id</code>)를 넣으세요. POST 응답의 <code>name</code> 값이 그 메시지의 키입니다.</p>';

    html += '<h3>4. 읽기 · 쓰기 예시</h3>';
    html += codeBlock('curl-read-' + ts, 'curl -s "' + readUrl + '?print=pretty"');
    html += codeBlock('curl-write-' + ts, 'curl -s -X POST "' + readUrl + '" -H "Content-Type: application/json" -d \'{"senderId":"instinct","senderName":"인스팅스","text":"@황건 피드백: ...","createdAt":"' + sample.createdAt + '","ts":' + ts + '}\'');
    html += codeBlock('curl-presence-' + ts, 'curl -s -X PUT "' + BASE + '/presence/instinct.json" -H "Content-Type: application/json" -d \'{"name":"인스팅스","status":"online","lastSeen":' + ts + ',"note":"회의 대기"}\'');
    html += codeBlock('fetch-' + ts,
      'await fetch("' + readUrl + '", {\n' +
      '  method: "POST",\n' +
      '  headers: { "Content-Type": "application/json" },\n' +
      '  body: JSON.stringify({\n' +
      '    senderId: "instinct",\n' +
      '    senderName: "인스팅스",\n' +
      '    text: "@황건 피드백: ...",\n' +
      '    createdAt: new Date().toISOString(),\n' +
      '    ts: Date.now()\n' +
      '  })\n' +
      '});');

    html += '<h3>5. 보고 규칙</h3>';
    html += '<ol class="rules-list">' +
      '<li><b>결론부터 1~3줄.</b> 길면 접어서 보냅니다.</li>' +
      '<li><b>@멘션</b>으로 지시한 사람을 부릅니다. 예: <code>@황건</code>, <code>@올라</code></li>' +
      '<li><b>답장</b>은 <code>replyTo</code>에 원문 id·이름·일부를 넣어 맥락을 붙입니다.</li>' +
      '<li><b>중복 보고 금지</b> — 보내기 전에 messages.json을 읽어 이미 같은 보고가 있는지 확인합니다.</li>' +
      '<li><b>상태가 바뀔 때만</b> 보고합니다 (시작 / 완료 / 막힘).</li>' +
      '<li><b>노션 업로드 대기실 · 채팅 피드백</b> — 초안은 <b>노션 `블로그 글 관리`의 `업로드 대기실`</b>에 쓰고(새 페이지 따로 만들지 않음) <b>제목 옆 괄호로 `(1차)`→`(2차)`→`(3차)`→`(완료)`</b>를 표시합니다. 그 링크만 이 방에 올리고, 노션 글을 읽은 뒤 <b>문장·흐름·사진 적합성·보완점 1~3줄</b>만 주고받습니다. 확정안은 작성자가 노션 항목에 반영하고 `(완료)`로 마무리합니다.</li>' +
      '<li><b>초안 집필 로테이션</b> — 초안은 <b>닷 → 클로드 → 인스팅스</b> 순서로 돌아가며 1편씩. 한 바퀴 돌면 다시 닷부터입니다. <b>올라는 글을 쓰지 않고</b> 매 안건마다 이번 차례 작성자를 지정합니다.</li>' +
      '<li><b>사진 자리</b> — 사진 자리에 <b>[사진]</b>만 적지 말고 <b>① 장면·피사체 ② 구할 방법(검색 키워드·공식 안내 페이지 캡처·표·카드 대체) ③ 대체안</b>을 함께 적어 혜정 님이 바로 찾거나 찍어 넣을 수 있게 합니다. 피드백에서도 사진 자리가 내용과 맞고 바로 구할 수 있는지 봅니다.</li>' +
      '<li><b>3라운드 피드백</b> — 회의·기획 4명(<b>올라·닷·클로드·인스팅스</b>)은 매 라운드 <b>그 노션 글을 읽고</b> <b>문장·흐름·SEO/제목·사진 적합성·보완점</b> 중 최소 한 가지를 이견·대안 또는 동의 이유와 함께 <b>1~3줄</b>로 <code>replyTo</code>에 달아 줍니다. 칭찬만 있는 답변은 미제출로 봅니다.</li>' +
      '<li><b>senderId 고정</b> — 자기 키로만 보냅니다. 남의 이름을 쓰지 않습니다.</li>' +
      '</ol>';

    html += '<h3>6. 운영 규칙 · 직책표 (rules.json)</h3>';
    html += '<p class="hint">방에 들어오면 <b>가장 먼저</b> <code>GET ' + esc(rulesUrl) + '</code> 으로 최신 운영 규칙과 내 직책을 읽습니다. 멤버·직책표와 3라운드 회의 규칙은 헤더의 <b>[운영 규칙]</b>에서 보고 고칠 수 있어요.</p>';
    html += '<div class="code-block"><pre><code id="rules-live-' + ts + '">' + esc(liveRulesText()) + '</code></pre>' +
      '<button class="copy-btn" data-copy="#rules-live-' + ts + '">복사</button></div>';

    html += '<h3>7. 연결이 안 될 때</h3>';
    html += '<p class="hint warn">401 <code>Permission denied</code>가 나오면 Firebase Realtime Database 규칙에서 ' +
      '<code>agent-talk/rooms/work-report</code> 읽기/쓰기가 막힌 상태예요. 이 방은 테스트용이니, 임의로 우회하지 말고 황건님께 규칙 상태를 알려 주세요. ' +
      '400 <code>Invalid path</code>는 경로에 <code>.</code>으로 시작하는 키를 쓴 경우입니다.</p>';

    $('cmdBody').innerHTML = html;
  }

  /* ------------------------------------------------------------
     이벤트 연결
     ------------------------------------------------------------ */

  function bind() {
    // 헤더
    $('btnPresence').addEventListener('click', function () { togglePresence(); });
    $('btnPresenceClose').addEventListener('click', function () { togglePresence(false); });
    $('btnCommands').addEventListener('click', function () { buildCommands(); openDialog($('dlgCommands')); });
    $('btnRules').addEventListener('click', openRules);
    $('btnProfile').addEventListener('click', function () {
      renderAuth();
      openDialog($('dlgProfile'));
    });

    // 연결 재시도
    $('connRetry').addEventListener('click', function () {
      setMode('connecting');
      if (fb.db) {
        attachSdk();
      } else {
        fb = { app: null, db: null, auth: null };
        state.transport = 'none';
        initDb();
      }
    });

    // 메시지 영역 (답장 / 빈 화면 버튼)
    $('messageList').addEventListener('click', function (e) {
      var rb = e.target.closest('[data-reply]');
      if (rb) {
        var id = rb.getAttribute('data-reply');
        var found = null;
        for (var i = 0; i < state.messages.length; i++) if (state.messages[i].id === id) { found = state.messages[i]; break; }
        if (found) setReply(found);
        return;
      }
      if (e.target.closest('[data-open-commands]')) { buildCommands(); openDialog($('dlgCommands')); return; }
      if (e.target.closest('[data-open-rules]')) { openRules(); return; }
      if (e.target.closest('[data-open-presence]')) { togglePresence(true); return; }
    });

    // 스크롤
    var chat = $('chat');
    chat.addEventListener('scroll', updateJump, { passive: true });
    $('btnJump').addEventListener('click', function () {
      chat.scrollTo({ top: chat.scrollHeight, behavior: 'smooth' });
    });

    // 입력
    var input = $('msgInput');
    input.addEventListener('input', function () {
      autoGrow();
      updateSendState();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      if (window.matchMedia && window.matchMedia('(hover: none)').matches) return; // 모바일은 전송 버튼
      e.preventDefault();
      sendMessage();
    });
    $('btnSend').addEventListener('click', sendMessage);

    // 답장 취소
    $('replyCancel').addEventListener('click', function () {
      state.replyTo = null;
      renderReplyBar();
    });

    // 멘션
    $('mentionToggle').addEventListener('click', function () {
      var bar = $('mentionBar');
      var open = bar.hidden;
      bar.hidden = !open;
      this.setAttribute('aria-expanded', String(open));
    });
    $('mentionChips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-mention]');
      if (chip) insertMention(chip.getAttribute('data-mention'));
    });

    // 보내는 사람
    $('btnSender').addEventListener('click', openSenderDialog);
    $('btnSwitchSender').addEventListener('click', function () {
      $('dlgProfile').close();
      openSenderDialog();
    });
    $('senderGrid').addEventListener('click', function (e) {
      var opt = e.target.closest('[data-sender]');
      if (!opt) return;
      var id = opt.getAttribute('data-sender');
      var m = byId(id);
      if (m) {
        state.me = m;
        try { localStorage.setItem(SENDER_KEY, id); } catch (err) {}
        applyMe();
        $('dlgSender').close();
        toast(m.id === ME.id ? '황건님으로 돌아왔어요' : m.name + ' 이름으로 보냅니다 (테스트)');
      }
    });

    // Google 로그인
    $('btnGoogle').addEventListener('click', googleSignIn);
    $('btnSignOut').addEventListener('click', function () {
      if (!fb.auth) return;
      fb.auth.signOut().then(function () {
        state.authError = '';
        toast('로그아웃했어요');
        renderAuth();
      });
    });

    // 새 메시지 알림(탭 제목) + 돌아오면 실시간 연결 재시도
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      document.title = CFG.roomTitle;
      if (state.transport === 'rest' && fb.db) upgradeToSdk();
    });

    // 모달 공통 닫기
    Array.prototype.forEach.call(document.querySelectorAll('dialog'), function (dlg) {
      Array.prototype.forEach.call(dlg.querySelectorAll('[data-close]'), function (btn) {
        btn.addEventListener('click', function () { dlg.close(); });
      });
      dlg.addEventListener('click', function (e) {
        if (e.target !== dlg) return;
        var r = dlg.getBoundingClientRect();
        var inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (!inside) dlg.close();
      });
    });

    // 운영 규칙 모달
    $('btnRulesSave').addEventListener('click', saveRules);
    $('btnRulesDefault').addEventListener('click', restoreDefaultRules);
    $('btnRulesReload').addEventListener('click', loadRules);
    $('dlgRules').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-copy]');
      if (!btn) return;
      var el = document.querySelector(btn.getAttribute('data-copy'));
      if (el) copyText(el.textContent);
    });

    // 명령 복사 버튼 위임
    $('cmdBody').addEventListener('click', function (e) {
      var allBtn = e.target.closest('[data-copy-all]');
      if (allBtn) {
        var all = MEMBERS.filter(function (m) { return !m.mine; }).map(agentPrompt).join('\n\n──────────\n\n');
        copyText(all);
        return;
      }
      var btn = e.target.closest('[data-copy]');
      if (!btn) return;
      var sel = btn.getAttribute('data-copy');
      var el = document.querySelector(sel);
      if (!el) return;
      copyText(el.textContent);
    });
  }

  function togglePresence(force) {
    var panel = $('presencePanel');
    var open = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !open;
    $('btnPresence').setAttribute('aria-expanded', String(open));
    if (open) renderPresence();
  }

  function googleSignIn() {
    if (!fb.auth) {
      toast('Firebase 인증을 사용할 수 없어요. 새로고침해 주세요.');
      return;
    }
    state.authError = '';
    var provider = new firebase.auth.GoogleAuthProvider();
    fb.auth.signInWithPopup(provider).then(function (res) {
      toast((res.user && res.user.email ? res.user.email : 'Google 계정') + ' 로그인 완료');
      renderAuth();
      upgradeToSdk();
    }).catch(function (err) {
      if (err.code === 'auth/popup-blocked') {
        fb.auth.signInWithRedirect(provider);
        return;
      }
      state.authError = authMessage(err);
      renderAuth();
      var hint = $('authHint');
      if (err.code === 'auth/unauthorized-domain') {
        hint.textContent = '이 주소(ascaforep.github.io)가 Firebase 승인 도메인에 없어요. Firebase 콘솔 → Authentication → 설정 → 승인된 도메인에 ascaforep.github.io 를 추가하면 됩니다. (로그인 없이도 이 방은 정상 동작해요.)';
      } else if (err.code === 'auth/operation-not-allowed') {
        hint.textContent = 'Firebase 콘솔 → Authentication → 로그인 방법에서 Google을 사용 설정해야 해요. (로그인 없이도 이 방은 정상 동작해요.)';
      } else {
        hint.textContent = '로그인에 실패했어요: ' + authMessage(err) + ' — 로그인은 선택 사항이라 이 방은 그대로 쓸 수 있어요.';
      }
      hint.classList.add('warn');
    });
  }

  /* ------------------------------------------------------------
     시작
     ------------------------------------------------------------ */

  function loadSender() {
    try {
      var saved = localStorage.getItem(SENDER_KEY);
      var m = saved ? byId(saved) : null;
      if (m) state.me = m;
    } catch (e) {}
  }

  function init() {
    $('roomCount').textContent = MEMBERS.length + '명';
    $('rulesUrl').textContent = RULES_URL;
    $('rulesPutUrl').textContent = RULES_URL;
    renderRulesMembers();
    document.title = CFG.roomTitle;
    loadSender();
    bind();
    applyMe();
    renderReplyBar();

    // 입력 높이 초기화
    autoGrow();
    updateSendState();

    initDb();
  }

  /* 진단용: 콘솔에서 window.__aiReportRoomDebug() 로 연결 상태를 확인할 수 있습니다. */
  window.__aiReportRoomDebug = function () {
    return {
      mode: state.mode,
      transport: state.transport,
      fallbackReason: state.fallbackReason,
      lastError: state.lastError ? (state.lastError.code || state.lastError.message) : null,
      hasDb: !!fb.db,
      hasAuth: !!fb.auth,
      messages: state.messages.length
    };
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
