'use strict';
// Broma: ventana falsa de ban permanente la primera vez que se abre el juego.
// Al pulsar "Enviar Ticket a soporte" muestra un meme y reproduce un sonido fuerte.
// El estado "ya visto" se guarda en la página de almacenamiento para mods de
// deadlock-ai-mod-kit (localStorage del navegador integrado de Steam via CitadelHTMLPanel).
(function () {
  var TAG = '[bromaban]';
  var NS = 'bromaban.v1';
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

  function log(s) { try { $.Msg(TAG + ' ' + s); } catch (e) {} }
  function normalizePage(url) { return String(url).split('#')[0].toLowerCase(); }

  function send(msg, timeoutSec, cb) {
    if (!html || (html.IsValid && !html.IsValid())) { cb({ ok: false, e: 'panel_gone' }); return; }
    var id = 'r' + (++seq) + '_' + Date.now();
    var req = { i: id, ns: NS };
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

  function hello(attempt) {
    if (bridgeState !== 'connecting') return;
    send({ o: 'hello' }, 6, function (m) {
      if (m.ok && m.v === 2 && m.ns === NS && normalizePage(m.h) === normalizePage(PAGE)) {
        bridgeState = 'ready';
        log('storage ready');
        checkSeen();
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
    var dialog = root.FindChildTraverse('PrankBanDialog');
    var meme = root.FindChildTraverse('PrankMemeStage');
    var clicked = false;
    if (btn) {
      btn.SetPanelEvent('onactivate', function () {
        if (clicked) return;
        clicked = true;
        try { PlayUISoundEvent('Prank.Gatorisa'); }
        catch (e) {
          log('sound error ' + e);
          try { $.DispatchEvent('PlayUISoundEvent', 'Prank.Gatorisa'); } catch (e2) {}
        }
        if (dialog) dialog.AddClass('PrankHidden');
        if (meme) meme.RemoveClass('PrankHidden');
        $.Schedule(3.9, function () {
          try { root.DeleteAsync(0.05); } catch (e) { try { root.AddClass('PrankHidden'); } catch (e2) {} }
        });
      });
    }
    root.RemoveClass('PrankHidden');
    log('popup shown');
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
