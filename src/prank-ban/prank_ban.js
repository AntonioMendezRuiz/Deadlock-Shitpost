'use strict';
// Broma: ventana falsa de ban permanente la primera vez que se abre el juego.
// Al pulsar "Enviar Ticket a soporte" muestra un meme y reproduce un sonido fuerte.
// El estado "ya visto" se guarda en la página de almacenamiento para mods de
// deadlock-ai-mod-kit (localStorage del navegador integrado de Steam via CitadelHTMLPanel).
(function () {
  var TAG = '[bromaban]';
  var NS = 'bromaban.v1';
  var LEGACY_NS = ['bromaban.v2', 'bromaban.v3', 'bromaban.v4', 'bromaban.v5'];
  var KEY = NS + '/seen';
  var PAGE = 'https://unexploration.github.io/deadlock-mod-storage/';
  var PREFIX = 'KV1:';
  var ROOT_ID = 'PrankBanRoot';

  var ctx = null;
  var root = null;
  var html = null;
  var inflight = null;
  var seq = 0;
  var bridgeState = 'idle';
  var cursorTimer = null;
  var popupActive = false;

  function log(s) { try { $.Msg(TAG + ' ' + s); } catch (e) {} }
  function normalizePage(url) { return String(url).split('#')[0].toLowerCase(); }

  function send(msg, timeoutSec, cb, nsOverride) {
    if (!html || (html.IsValid && !html.IsValid())) { cb({ ok: false, e: 'panel_gone' }); return; }
    var id = 'r' + (++seq) + '_' + Date.now();
    var req = { i: id, ns: nsOverride || NS };
    for (var k in msg) req[k] = msg[k];
    var timer = $.Schedule(timeoutSec || 6, function () {
      if (!inflight || inflight.id !== id) return;
      inflight = null;
      cb({ i: id, ok: false, e: 'timeout' });
    });
    inflight = { id: id, cb: cb, timer: timer };
    try {
      html.SetURL(PAGE + '#' + encodeURIComponent(JSON.stringify(req)));
    } catch (e) {
      try { $.CancelScheduled(timer); } catch (e2) {}
      inflight = null;
      cb({ i: id, ok: false, e: 'seturl_failed' });
    }
  }

  function onTitle(title) {
    if (typeof title !== 'string' || title.indexOf(PREFIX) !== 0) return;
    var m;
    try { m = JSON.parse(title.slice(PREFIX.length)); } catch (e) { return; }
    if (!inflight || !m || m.i !== inflight.id) return;
    var f = inflight;
    inflight = null;
    try { $.CancelScheduled(f.timer); } catch (e) {}
    try { f.cb(m); } catch (e) { log('callback error ' + e); }
  }

  function cleanupBridge() {
    if (!html) return;
    var p = html;
    html = null;
    try { p.DeleteAsync(1.0); } catch (e) {}
  }

  function setFreeCursor(on) {
    try {
      $.DispatchEvent('CitadelConCommand', on ? 'hud_free_cursor 1' : 'hud_free_cursor -1');
    } catch (e) {}
  }

  function enforceCursor() {
    if (!popupActive) return;
    setFreeCursor(true);
    cursorTimer = $.Schedule(0.2, enforceCursor);
  }

  function hello(attempt) {
    if (bridgeState !== 'connecting') return;
    send({ o: 'hello' }, 6, function (m) {
      if (m.ok && m.v === 2 && m.ns === NS && normalizePage(m.h) === normalizePage(PAGE)) {
        bridgeState = 'ready';
        log('storage ready');
        migrateAndCheck();
        return;
      }
      if (attempt >= 4 || m.e === 'panel_gone' || m.e === 'bad_ns') {
        bridgeState = 'offline';
        log('storage offline (' + (m.e || 'bad_hello') + ')');
        cleanupBridge();
        return;
      }
      $.Schedule(2, function () { hello(attempt + 1); });
    });
  }

  // Migracion de marcas de versiones anteriores (v2..v5) a la clave canonica unica
  // bromaban.v1/seen. Si existe cualquier marca antigua, se conserva como "ya visto"
  // y se borran las antiguas para dejar una sola.
  function cleanupLegacy(idx, found, next) {
    if (idx >= LEGACY_NS.length) { next(found); return; }
    var legacy = LEGACY_NS[idx];
    var legacyKey = legacy + '/seen';
    send({ o: 'get', k: legacyKey }, 6, function (m) {
      if (!m.ok) {
        // Si no se puede comprobar una marca antigua, ser conservador y no repetir.
        log('legacy get failed ' + legacy + ' ' + (m.e || ''));
        cleanupLegacy(idx + 1, true, next);
        return;
      }
      if (m.x !== 1) { cleanupLegacy(idx + 1, found, next); return; }
      log('migrating legacy marker ' + legacy);
      send({ o: 'del', k: legacyKey }, 6, function () {
        cleanupLegacy(idx + 1, true, next);
      }, legacy);
    }, legacy);
  }

  function migrateAndCheck() {
    cleanupLegacy(0, false, function (foundLegacy) {
      if (!foundLegacy) { checkSeen(); return; }
      send({ o: 'set', k: KEY, v: '1' }, 6, function (m) {
        if (!m.ok) { log('migration set failed ' + (m.e || '')); cleanupBridge(); return; }
        log('legacy markers migrated');
        checkSeen();
      });
    });
  }

  function checkSeen() {
    send({ o: 'get', k: KEY }, 6, function (m) {
      if (!m.ok) { log('get failed ' + (m.e || '')); cleanupBridge(); return; }
      if (m.x === 1) { log('already shown'); cleanupBridge(); return; }
      claim();
    });
  }

  function claim() {
    var token = 'pending:' + Date.now() + ':' + Math.floor(Math.random() * 1000000);
    send({ o: 'set', k: KEY, v: token }, 6, function (m) {
      if (!m.ok) { log('claim set failed ' + (m.e || '')); cleanupBridge(); return; }
      $.Schedule(1.5, function () {
        send({ o: 'get', k: KEY }, 6, function (m2) {
          if (m2.ok && m2.x === 1 && m2.v === token) {
            send({ o: 'set', k: KEY, v: '1' }, 6, function () { showPopup(); });
            try { $.Schedule(2.0, cleanupBridge); } catch (e) {}
          } else {
            log('claim lost to another instance');
            cleanupBridge();
          }
        });
      });
    });
  }

  function showPopup() {
    if (!root || (root.IsValid && !root.IsValid())) return;
    var btn = root.FindChildTraverse('PrankTicketButton');
    var exitBtn = root.FindChildTraverse('PrankExitButton');
    var dialog = root.FindChildTraverse('PrankBanDialog');
    var meme = root.FindChildTraverse('PrankMemeStage');
    var clicked = false;
    var onActivate = function () {
      if (clicked) return;
      clicked = true;
      try { PlayUISoundEvent('Prank.Gatorisa'); }
      catch (e) {
        log('sound error ' + e);
        try { $.DispatchEvent('PlayUISoundEvent', 'Prank.Gatorisa'); } catch (e2) {}
      }
      if (dialog) dialog.AddClass('PrankHidden');
      if (meme) meme.RemoveClass('PrankHidden');
      $.Schedule(3.9, finishPopup);
    };
    if (btn) { btn.SetPanelEvent('onactivate', onActivate); }
    if (exitBtn) { exitBtn.SetPanelEvent('onactivate', onActivate); }
    // El juego puede volver a bloquear el cursor al entrar al lobby/hideout,
    // asi que mantenemos hud_free_cursor en 1 mientras el aviso sigue en pantalla.
    popupActive = true;
    setFreeCursor(true);
    if (cursorTimer) { try { $.CancelScheduled(cursorTimer); } catch (e) {} cursorTimer = null; }
    cursorTimer = $.Schedule(0.2, enforceCursor);
    if (btn) {
      try { btn.SetFocus(); } catch (e) {}
      try { $.DispatchEvent('SetInputFocus', btn); } catch (e) {}
    }
    root.RemoveClass('PrankHidden');
    $.Msg(TAG + ' popup shown');
  }

  function finishPopup() {
    popupActive = false;
    if (cursorTimer) { try { $.CancelScheduled(cursorTimer); } catch (e) {} cursorTimer = null; }
    setFreeCursor(false);
    try { $.DispatchEvent('DropInputFocus'); } catch (e) {}
    try { root.DeleteAsync(0.05); } catch (e) { try { root.AddClass('PrankHidden'); } catch (e2) {} }
  }

  function init() {
    ctx = $.GetContextPanel();
    if (!ctx) return;
    root = ctx.FindChildTraverse(ROOT_ID);
    if (!root) { log('root panel missing'); return; }
    try {
      if (globalThis && globalThis.__bromabanStarted) return;
      if (globalThis) globalThis.__bromabanStarted = true;
    } catch (e) {}
    try {
      html = ctx.FindChildTraverse('PrankStorageBridge');
      if (!html) {
        html = $.CreatePanel('CitadelHTMLPanel', ctx, 'PrankStorageBridge');
        html.hittest = false;
        html.style.width = '2px';
        html.style.height = '2px';
        html.style.opacity = '0.01';
      }
      $.RegisterEventHandler('HTMLTitle', html, function (a, b) {
        onTitle(typeof b === 'string' ? b : a);
      });
    } catch (e) { log('bridge init failed ' + e); return; }
    log('init');
    bridgeState = 'connecting';
    hello(1);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { normalizePage: normalizePage };
  } else {
    try { init(); } catch (e) { try { $.Msg(TAG + ' init error ' + e); } catch (e2) {} }
  }
})();
