// الدخول من الموبايل: turns the restaurant-Wi-Fi server on/off (electron/lan-server.ts, lan:* in electron/main.ts).
// The desktop app checks the signed-in person's session (settings permission) itself.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('pa-back', '/settings')
  if (!window.posApi || !window.posApi.lanAccess) { P.deny($('pa-main'), 'الإعداد ده من جهاز الكاشير نفسه بس.'); return }
  if (!P.can('settings')) { P.deny($('pa-main'), 'الإعداد ده للمدير بس.'); return }
  var token = function () { return sessionStorage.getItem('elfares_staff_token') || '' }
  function say(t, ok) { var m = $('pa-msg'); m.textContent = t; m.className = 'pg-msg ' + (ok ? 'ok' : 'bad') }
  function call(action, extra) {
    return window.posApi.lanAccess(action, Object.assign({ token: token() }, extra || {})).then(function (r) { if (!r.ok) throw new Error(r.message || 'حدث خطأ'); return r.data })
  }
  function show(st) {
    $('pa-on').checked = st.enabled
    $('pa-port').value = st.port
    var box = $('pa-info')
    if (!st.enabled) { box.innerHTML = '<div class="cx-empty">الدخول من الموبايل متوقف. شغّله واضغط حفظ.</div>'; return }
    if (!st.running) { box.innerHTML = '<div class="pg-msg bad">مش شغّال: ' + esc(st.error || 'تعذّر التشغيل') + '</div>'; return }
    if (!st.urls.length) { box.innerHTML = '<div class="pg-msg bad">الكمبيوتر مش متوصل بأي شبكة دلوقتي. وصّله بالواي فاي أو الراوتر.</div>'; return }
    box.innerHTML = '<h2 style="margin:0 0 6px;font-size:17px;font-weight:800">✓ شغّال — اكتب العنوان ده في متصفح الموبايل</h2>' +
      '<div class="pa-url" dir="ltr">' + esc(st.urls[0]) + '</div>' +
      (st.urls.length > 1 ? '<p class="pg-note" style="margin-top:8px">لو مفتحش، جرّب: ' + st.urls.slice(1).map(function (u) { return '<b dir="ltr">' + esc(u) + '</b>' }).join(' أو ') + '</p>' : '')
  }
  function load() { call('status').then(show).catch(function (e) { say(e.message) }) }
  $('pa-save').onclick = function () {
    var port = Number($('pa-port').value)
    $('pa-save').disabled = true; say('')
    call('save', { enabled: $('pa-on').checked, port: port }).then(function (st) {
      show(st); say(st.enabled ? (st.running ? 'تم التشغيل' : 'تم الحفظ لكن ما اشتغلش — شوف السبب تحت') : 'تم الإيقاف', !st.enabled || st.running)
    }).catch(function (e) { say(e.message) }).then(function () { $('pa-save').disabled = false })
  }
  load()
})()
