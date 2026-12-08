// Runs before the app bundle: adapts the hosted front end to the fully local desktop runtime.
(function () {
  // No e-mail sign-in on the desktop: get a session for the local owner account before the app starts,
  // so it opens straight on the staff login (manager / cashier).
  try {
    var xhr = new XMLHttpRequest()
    xhr.open('GET', '/api/local/session', false)
    xhr.send()
    if (xhr.status === 200) {
      var session = JSON.parse(xhr.responseText), token = session.access_token
      // A backup was restored: drop the screen-side copy of the old data (and any operation still queued
      // in it), so nothing from before the restore is written over the restored data.
      if (session.data_epoch && localStorage.getItem('pos_data_epoch') !== session.data_epoch) {
        indexedDB.deleteDatabase('mastercash_offline')
        ;['elfares_activation', 'elfares_staff', 'elfares_staff_cache', 'elfares_load_order', 'elfares_load_table'].forEach(function (k) { localStorage.removeItem(k) })
        sessionStorage.removeItem('elfares_staff')
        localStorage.setItem('pos_data_epoch', session.data_epoch)
      }
      localStorage.setItem('base44_access_token', token)
      localStorage.setItem('token', token)
    }
  } catch (e) {}
  if (/^\/(login|register|forgot-password|reset-password)(\/|$)/.test(location.pathname)) location.replace('/')

  // Everything is served from this machine, so the app is always "online" from its own point of view.
  try { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: function () { return true } }) } catch (e) {}

  // Opened from a phone over the restaurant Wi-Fi (plain http), the browser leaves out crypto.randomUUID: same thing from random bytes.
  try {
    if (window.crypto && !window.crypto.randomUUID && window.crypto.getRandomValues) {
      window.crypto.randomUUID = function () {
        var b = window.crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128
        var h = [].map.call(b, function (x) { return (x + 256).toString(16).slice(1) }).join('')
        return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20)
      }
    }
  } catch (e) {}
  window.__posRemote = !window.posApi // a phone / another device on the restaurant Wi-Fi, not the PC itself

  // No realtime server locally: a WebSocket that never connects (and never retries in a loop).
  var Dormant = function () { this.readyState = 0; this.url = arguments[0]; this.protocol = ''; this.extensions = ''; this.bufferedAmount = 0; this.binaryType = 'blob' }
  Dormant.CONNECTING = 0; Dormant.OPEN = 1; Dormant.CLOSING = 2; Dormant.CLOSED = 3
  Dormant.prototype.send = function () {}
  Dormant.prototype.close = function () { this.readyState = 3 }
  Dormant.prototype.addEventListener = function () {}
  Dormant.prototype.removeEventListener = function () {}
  window.WebSocket = Dormant

  // Hide sign-in options that need the internet (Google), keep e-mail/password.
  function tidy(root) {
    var buttons = (root || document).querySelectorAll('button')
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i]
      if (b.dataset.offlineChecked) continue
      b.dataset.offlineChecked = '1'
      if (/Continue with Google|Sign up with Google|Google/.test(b.textContent || '') && b.querySelector('svg')) {
        b.style.display = 'none'
        var next = b.nextElementSibling
        if (next && /^\s*(OR|أو)\s*$/i.test(next.textContent || '')) next.style.display = 'none'
      }
    }
  }
  // Takeaway customer name (see tools/patch-web.mjs): reset the box when the cashier starts a new order.
  window.__takeawayName = ''
  window.__clearTakeawayName = function () {
    window.__takeawayName = ''
    var boxes = document.querySelectorAll('.pos-takeaway-name')
    for (var i = 0; i < boxes.length; i++) boxes[i].value = ''
  }

  // Instant updates: the desktop app pushes every saved change (create / update / delete) to all screens.
  // Entity subscriptions in the app (see tools/patch-web.mjs) receive them exactly like the cloud feed,
  // and a "pos-data-changed" DOM event is raised for anything else that wants to refresh.
  // The app keeps its own screen-side store (used by the cashier screen); keep it in step with every save,
  // even while the screen that owns it is closed. Collections come from the app itself (see patch-web).
  var EXTRA_COLLECTIONS = { Order: 'orders', ShiftExpenses: 'shift_expenses', Refund: 'refunds' }
  function mirrorChanges(events) {
    var mirror = window.__posMirror
    if (!mirror) return
    var list = []
    try { list = mirror.collections() || [] } catch (e) { return }
    for (var i = 0; i < events.length; i++) {
      var evt = events[i], target = null, activeOnly = false
      for (var j = 0; j < list.length; j++) if (list[j].entity === evt.entity) { target = list[j].name; activeOnly = !!(list[j].query && list[j].query.active) }
      if (!target) target = EXTRA_COLLECTIONS[evt.entity]
      if (!target) continue
      var gone = evt.type === 'delete' || !evt.data || (activeOnly && evt.data.active === false)
      try { (gone ? mirror.del(target, evt.id) : mirror.put(target, [evt.data])).catch(function () {}) } catch (e) {}
    }
  }

  var subscribers = {}
  window.__localRealtime = function (entity, callback) {
    (subscribers[entity] = subscribers[entity] || []).push(callback)
    return function () { subscribers[entity] = (subscribers[entity] || []).filter(function (cb) { return cb !== callback }) }
  }
  function deliverChanges(events) {
    for (var i = 0; i < events.length; i++) {
      var evt = events[i], list = (subscribers[evt.entity] || []).slice()
      var message = { type: evt.type, id: evt.id, data: evt.data, timestamp: new Date().toISOString() }
      for (var j = 0; j < list.length; j++) { try { list[j](message) } catch (e) { console.error('realtime callback', e) } }
    }
    mirrorChanges(events)
    try { window.dispatchEvent(new CustomEvent('pos-data-changed', { detail: events })) } catch (e) {}
  }
  if (window.posApi && window.posApi.onLocalChange) window.posApi.onLocalChange(deliverChanges)
  else if (window.EventSource) {
    // On a phone: the same live updates through the PC's Wi-Fi server, once someone is signed in (and again after a new sign-in)
    var es = null, esToken = ''
    var watchStream = function () {
      var t = sessionStorage.getItem('elfares_staff_token') || ''
      if (t === esToken && es && es.readyState !== 2) return
      if (es) { try { es.close() } catch (e) {} es = null }
      esToken = t
      if (!t) return
      es = new EventSource('/api/local/events?t=' + encodeURIComponent(t))
      es.onmessage = function (m) { try { deliverChanges(JSON.parse(m.data)) } catch (e) {} }
    }
    watchStream(); setInterval(watchStream, 3000)
  }

  // ───────── Local API helper (same server the app uses) ─────────
  function api(method, path, body) {
    var token = localStorage.getItem('base44_access_token') || ''
    return fetch('/api/apps/local/entities/' + path, { method: method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Staff-Token': sessionStorage.getItem('elfares_staff_token') || '' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j && j.message) || ('HTTP ' + r.status)); return j }) })
  }
  function money(n) { return Math.round((Number(n) || 0) * 100) / 100 }

  // ───────── Staff session and permissions ─────────
  // The password is checked by the local server, which hands back a session token; every request carries it
  // (X-Staff-Token) and the server refuses whatever that person may not do. Same keys/defaults as electron/permissions.ts.
  var ROLE_DEFAULTS = {
    cashier: { pos: true, create_sale: true, sell_takeaway: true, sell_dine_in: true, sell_delivery: true, close_shift: true, refunds: false, expenses: false, delete_cart_item: true, cancel_item_takeaway: true, cancel_item_dine_in: true, cancel_item_delivery: true },
    waiter: { pos: true, halls: true, kitchen: true, create_sale: true, sell_dine_in: true, delete_cart_item: true, cancel_item_dine_in: true },
    kitchen: { pos: true, kitchen: true },
    delivery: { pos: true, delivery: true, create_sale: true, sell_delivery: true, delete_cart_item: true, cancel_item_delivery: true }
  }
  function currentStaff() { try { return JSON.parse(sessionStorage.getItem('elfares_staff') || 'null') } catch (e) { return null } }
  function staffCan(perm) {
    var s = currentStaff(); if (!s) return false
    var p = s.permissions && Object.keys(s.permissions).length ? s.permissions : ROLE_DEFAULTS[s.role] || {}
    if (s.role === 'manager') return perm === 'cashier_only' ? false : p[perm] !== false
    return p[perm] === true
  }
  window.__posCan = staffCan
  function sessionCall(action, body) {
    return fetch('/api/apps/local/staff-session/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Staff-Token': sessionStorage.getItem('elfares_staff_token') || '' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j } }) })
  }
  // Invoice / order / refund / purchase numbers come from the server (electron/local-backend.ts nextNumber):
  // one sequence for takeaway, dine-in and delivery, taken atomically so two devices never get the same number.
  // Returns null when the server cannot be reached, and the screen falls back to its own counter.
  window.__posNextNumber = function (name) {
    return fetch('/api/apps/local/sequence/next', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Staff-Token': sessionStorage.getItem('elfares_staff_token') || '' }, body: JSON.stringify({ name: name }) })
      .then(function (r) { return r.ok ? r.json() : null }).then(function (j) { return (j && j.number) || null }).catch(function () { return null })
  }
  window.__posStaffLogin = function (login, pin) {
    return sessionCall('login', { login: login, pin: pin }).then(function (r) {
      if (!r.ok) return { ok: false, message: (r.body && r.body.message) || 'كلمة السر غير صحيحة' }
      sessionStorage.setItem('elfares_staff_token', r.body.token)
      return { ok: true, staff: r.body.staff }
    }).catch(function () { return { ok: false, message: 'تعذّر الاتصال بالخادم المحلي' } })
  }
  window.__posVerifyManager = function (pin, reason) { return sessionCall('verify-manager', { pin: pin, reason: reason || '' }).then(function (r) { return r.ok ? r.body.name : null }) }
  window.__posLogout = function () {
    sessionCall('logout').catch(function () {}).then(function () {
      ;['elfares_staff', 'elfares_staff_token'].forEach(function (k) { sessionStorage.removeItem(k) })
      localStorage.removeItem('elfares_staff'); localStorage.removeItem('elfares_unlocked')
      location.replace('/')
    })
  }
  // The hidden "Admin" button on the login screen: checked by the server (manager with users + settings), and it opens a
  // manager session so the admin panel can save; leaving the panel ends it.
  window.__posAdminLogin = function (login, pin) {
    return window.__posStaffLogin(login, pin).then(function (r) {
      if (!r.ok) return { ok: false, message: 'بيانات الإدارة غير صحيحة' }
      var p = (r.staff && r.staff.permissions) || {}
      if (r.staff.role !== 'manager' || p.users === false || p.settings === false) {
        return sessionCall('logout').catch(function () {}).then(function () { sessionStorage.removeItem('elfares_staff_token'); return { ok: false, message: 'هذا الحساب ليس مسؤول النظام' } })
      }
      sessionStorage.setItem('elfares_admin_token', '1')
      return { ok: true }
    })
  }
  window.__posAdminOut = function () {
    if (!sessionStorage.getItem('elfares_admin_token')) return
    sessionStorage.removeItem('elfares_admin_token')
    if (sessionStorage.getItem('elfares_staff')) return // someone is signed in to the app as well: keep their session
    sessionCall('logout').catch(function () {})
    sessionStorage.removeItem('elfares_staff_token')
  }

  // ───────── Technical support box under the login screen (title, message, phone numbers) ─────────
  // Saved in AppSettings "support_info" = {title, message, phones[]}; edited from the admin panel at any time.
  var SUPPORT_KEY = 'support_info', SUPPORT_CACHE = 'pos_support_info'
  function supportDefault(phones) { return { title: 'نظام إدارة المطاعم', message: 'للدعم الفني، يُرجى التواصل مع مسؤول النظام', phones: phones || ['01007466197', '01157554462'] } }
  function supportCached(def) {
    try { var v = JSON.parse(localStorage.getItem(SUPPORT_CACHE) || 'null'); if (v && Array.isArray(v.phones)) return v } catch (e) {}
    return supportDefault(def)
  }
  function supportLoad(def) {
    return api('GET', 'AppSettings?limit=50&q=' + encodeURIComponent(JSON.stringify({ key: SUPPORT_KEY }))).then(function (list) {
      var rec = (list || [])[0] || null, v = null
      try { v = rec && JSON.parse(rec.value) } catch (e) {}
      if (v && Array.isArray(v.phones)) { localStorage.setItem(SUPPORT_CACHE, JSON.stringify(v)); return { rec: rec, info: v } }
      return { rec: rec, info: supportCached(def) }
    })
  }
  window.__PosSupport = function (p) {
    var R = p.R, j = p.j, st = R.useState(function () { return supportCached(p.def) }), info = st[0], set = st[1]
    R.useEffect(function () { supportLoad(p.def).then(function (x) { set(x.info) }).catch(function () {}) }, [])
    var phones = (info.phones || []).map(function (x) { return String(x || '').trim() }).filter(Boolean), kids = []
    phones.forEach(function (ph, i) {
      if (i) kids.push(j.jsx('span', { className: 'text-white/50', children: '-' }, 's' + i))
      kids.push(j.jsx('a', { href: 'tel:' + ph.replace(/[^\d+]/g, ''), dir: 'ltr', className: 'px-2 py-1 rounded bg-white/10 hover:bg-white/20 text-[#2ECC71]', children: ph }, 'p' + i))
    })
    return j.jsxs(j.Fragment, { children: [
      info.title ? j.jsx('p', { className: 'text-sm sm:text-base font-extrabold text-[#E67E22]', children: info.title }) : null,
      info.message ? j.jsx('p', { className: 'text-xs sm:text-sm text-white/90 mt-0.5', children: info.message }) : null,
      kids.length ? j.jsx('div', { className: 'mt-2 flex flex-wrap items-center justify-center gap-2 text-xs sm:text-sm font-bold', children: kids }) : null
    ] })
  }
  // the card in the admin panel
  window.__PosSupportEditor = function (p) {
    var R = p.R, j = p.j
    var s1 = R.useState(null), form = s1[0], setForm = s1[1]
    var s2 = R.useState(null), rec = s2[0], setRec = s2[1]
    var s3 = R.useState(''), msg = s3[0], setMsg = s3[1]
    var s4 = R.useState(false), busy = s4[0], setBusy = s4[1]
    R.useEffect(function () {
      supportLoad().then(function (x) { setRec(x.rec); setForm({ title: x.info.title || '', message: x.info.message || '', phones: (x.info.phones || []).slice() }) })
        .catch(function () { setForm(supportDefault()) })
    }, [])
    if (!form) return null
    var box = { background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }
    var inp = { height: 42, padding: '0 12px', borderRadius: 10, border: '1px solid hsl(var(--border))', background: 'hsl(var(--secondary))', color: 'hsl(var(--foreground))', font: 'inherit', fontSize: 15, width: '100%' }
    var btn = function (bg) { return { height: 40, padding: '0 14px', borderRadius: 10, border: 0, background: bg, color: '#fff', fontWeight: 800, cursor: 'pointer', font: 'inherit' } }
    var upd = function (k, v) { setMsg(''); setForm(Object.assign({}, form, (function () { var o = {}; o[k] = v; return o })())) }
    var setPhone = function (i, v) { var l = form.phones.slice(); l[i] = v; upd('phones', l) }
    var save = function () {
      var phones = form.phones.map(function (x) { return String(x || '').trim() }).filter(Boolean)
      var bad = phones.filter(function (x) { return !/^[+\d][\d\s-]{2,19}$/.test(x) })[0]
      if (bad) { setMsg('رقم غير صحيح: ' + bad); return }
      var value = JSON.stringify({ title: form.title.trim(), message: form.message.trim(), phones: phones })
      var rid = ''; try { rid = JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || '' } catch (e) {}
      setBusy(true); setMsg('')
      var req = rec ? api('PUT', 'AppSettings/' + rec.id, { value: value }) : api('POST', 'AppSettings', { key: SUPPORT_KEY, value: value, restaurant_id: rid })
      req.then(function (r) {
        setRec(r || rec); localStorage.setItem(SUPPORT_CACHE, value)
        setForm({ title: form.title.trim(), message: form.message.trim(), phones: phones }); setMsg('✓ تم الحفظ — يظهر في شاشة الدخول')
      }).catch(function (e) {
        setMsg(/سجّل الدخول|صلاحية/.test(e.message) ? 'للتعديل ادخل من زرار Admin في شاشة الدخول بحساب المدير' : 'تعذّر الحفظ: ' + e.message)
      }).then(function () { setBusy(false) })
    }
    var lbl = function (t, el) { return j.jsxs('label', { style: { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: 'hsl(var(--muted-foreground))' }, children: [t, el] }) }
    return j.jsxs('div', { style: box, dir: 'rtl', className: 'pos-support-editor', children: [
      j.jsx('h2', { style: { margin: 0, fontSize: 17, fontWeight: 900, color: 'hsl(var(--foreground))' }, children: '☎ بيانات الدعم الفني (تظهر تحت شاشة الدخول)' }),
      j.jsxs('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 10 }, children: [
        lbl('العنوان', j.jsx('input', { style: inp, value: form.title, onChange: function (e) { upd('title', e.target.value) }, className: 'pos-sup-title' })),
        lbl('الرسالة', j.jsx('input', { style: inp, value: form.message, onChange: function (e) { upd('message', e.target.value) }, className: 'pos-sup-message' }))
      ] }),
      j.jsx('div', { style: { fontSize: 13, color: 'hsl(var(--muted-foreground))' }, children: 'أرقام الدعم الفني' }),
      j.jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 }, children: form.phones.map(function (ph, i) {
        return j.jsxs('div', { style: { display: 'flex', gap: 8 }, children: [
          j.jsx('input', { style: Object.assign({}, inp, { direction: 'ltr', textAlign: 'left' }), value: ph, inputMode: 'tel', placeholder: '01xxxxxxxxx', className: 'pos-sup-phone', onChange: function (e) { setPhone(i, e.target.value) } }),
          j.jsx('button', { type: 'button', style: btn('#dc2626'), title: 'حذف الرقم', onClick: function () { upd('phones', form.phones.filter(function (x, k) { return k !== i })) }, children: 'حذف' })
        ] }, i)
      }) }),
      j.jsxs('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }, children: [
        j.jsx('button', { type: 'button', style: btn('#475569'), className: 'pos-sup-add', onClick: function () { upd('phones', form.phones.concat([''])) }, children: '+ رقم' }),
        j.jsx('button', { type: 'button', style: btn('#16a34a'), className: 'pos-sup-save', disabled: busy, onClick: save, children: busy ? 'جاري الحفظ…' : 'حفظ' }),
        msg ? j.jsx('span', { className: 'pos-sup-msg', style: { fontWeight: 700, color: /^✓/.test(msg) ? '#16a34a' : '#dc2626' }, children: msg }) : null
      ] })
    ] })
  }

  // signed in from before this version (no server session): sign in again
  if (sessionStorage.getItem('elfares_staff') && !sessionStorage.getItem('elfares_staff_token')) sessionStorage.removeItem('elfares_staff')
  // the app signed the person out on its own (its logout button): end the server session too
  var hadStaff = !!sessionStorage.getItem('elfares_staff')
  function watchSignOut() {
    var has = !!sessionStorage.getItem('elfares_staff')
    if (hadStaff && !has && sessionStorage.getItem('elfares_staff_token')) { sessionCall('logout').catch(function () {}); sessionStorage.removeItem('elfares_staff_token') }
    hadStaff = has
  }
  // Cashier mode (permission "الكاشير — شاشة البيع فقط"): the cashier screen only, no menu, a logout button.
  function enforceCashierMode() {
    var on = !!currentStaff() && staffCan('cashier_only')
    document.documentElement.classList.toggle('pos-cashier-only', on)
    if (!on) { var b0 = document.getElementById('pos-logout-btn'); if (b0) b0.remove(); return }
    if (location.pathname === '/refunds' && staffCan('refunds')) return
    if (location.pathname === '/halls' && staffCan('sell_dine_in')) return // the tables (dine-in), from the صالة button
    if (location.pathname !== '/pos') { history.replaceState(null, '', '/pos'); dispatchEvent(new PopStateEvent('popstate')); return }
    if (!document.body) return
    // a tile at the top of the cashier's action column (next to مرتجع / تعليق); a floating button until that column is there
    var main = document.querySelector('main') || document.body
    var ref = [].slice.call(main.querySelectorAll('button')).filter(function (x) { return (x.textContent || '').trim() === 'مرتجع' })[0]
    var old = document.getElementById('pos-logout-btn')
    if (old) { if (old.classList.contains('pos-logout-tile') || !ref) return; old.remove() }
    var b = document.createElement('button')
    b.id = 'pos-logout-btn'; b.type = 'button'
    b.addEventListener('click', function () { if (confirm('تسجيل الخروج من شاشة البيع؟')) window.__posLogout() })
    if (ref && ref.parentElement) {
      b.className = ref.className + ' pos-logout-tile'
      b.innerHTML = '<span style="font-size:22px;line-height:1">⎋</span><span>خروج</span>'
      ref.parentElement.insertBefore(b, ref.parentElement.firstChild)
    } else {
      b.className = 'pos-logout-float'; b.textContent = '⎋ تسجيل خروج'
      document.body.appendChild(b)
    }
  }
  // Screens the person may open (the app's own route guard asks here first): cashier mode = the cashier screen only;
  // the settings screen also opens for "إعدادات الطباعة" alone (only its printing part is shown then).
  window.__posRouteOk = function (staff, path, perm, KA) {
    var p = String(path || '/').split('?')[0]
    // the refund button opens the refunds screen and comes back; صالة opens the tables when dine-in is allowed
    if (staffCan('cashier_only')) return p === '/pos' || (p === '/refunds' && staffCan('refunds')) || (p === '/halls' && staffCan('sell_dine_in'))
    if (p === '/settings') return KA(staff, 'settings') || KA(staff, 'print_settings')
    return KA(staff, perm)
  }
  function printSettingsOnly() {
    if (location.pathname !== '/settings' || !currentStaff() || staffCan('settings') || !staffCan('print_settings')) return
    var main = document.querySelector('main'); if (!main) return
    var tab = [].slice.call(main.querySelectorAll('button')).filter(function (b) { return /الطباعة|الطابعة/.test((b.textContent || '').trim()) && (b.textContent || '').trim().length < 20 })[0]
    if (tab && !tab.dataset.posForced) { tab.dataset.posForced = '1'; tab.click() }
    ;[].forEach.call(main.querySelectorAll('[role=tab], .pos-settings-tab'), function (b) { if (b !== tab && !/الطباعة|الطابعة/.test(b.textContent || '')) b.style.display = 'none' })
  }

  // ───────── Purchases: supplier (required, quick add), how the invoice is paid, the supplier's account ─────────
  // The purchase keeps pay_terms, paid_amount, pay_method, schedule. One AccountEntry "purchase" (+total) on the supplier,
  // one "payment" (−paid now, with one treasury movement) and one Installment per later payment, all linked by purchase_id.
  var supCache = [], payMethods = [], purInst = {}
  function loadSuppliers() { return api('GET', 'Supplier?limit=100000').then(function (l) { supCache = (l || []).filter(function (x) { return x.active !== false }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar') }); return supCache }).catch(function () { return supCache }) }
  function loadPayMethods() { return api('GET', 'PaymentMethod?limit=1000').then(function (l) { payMethods = (l || []).filter(function (m) { return m.active !== false && m.type !== 'credit' }); return payMethods }).catch(function () { return payMethods }) }
  function loadPurInst() { return api('GET', 'Installment?limit=100000&q=' + encodeURIComponent(JSON.stringify({ source: 'purchase' }))).then(function (l) { purInst = {}; (l || []).forEach(function (i) { (purInst[i.purchase_id] = purInst[i.purchase_id] || []).push(i) }) }).catch(function () {}) }
  function dayStr(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
  function escH(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  function smallModal(html) {
    var w = document.createElement('div')
    w.className = 'pos-mini-modal'
    w.innerHTML = '<div class="pos-mini-box" dir="rtl">' + html + '</div>'
    document.body.appendChild(w)
    return w
  }
  function quickSupplier() {
    return new Promise(function (resolve) {
      var w = smallModal('<h3>مورد جديد</h3><label>الاسم *<input data-f="name" /></label><label>الهاتف<input data-f="phone" inputmode="tel" /></label><label>العنوان<input data-f="address" /></label><p class="pos-mini-err"></p><div class="pos-mini-act"><button data-a="save">حفظ واختيار</button><button data-a="cancel">إلغاء</button></div>')
      var f = function (k) { return w.querySelector('[data-f=' + k + ']') }
      setTimeout(function () { f('name').focus() }, 50)
      w.addEventListener('click', function (e) {
        var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return
        if (a === 'cancel') { w.remove(); resolve(null); return }
        var name = f('name').value.trim()
        if (!name) { w.querySelector('.pos-mini-err').textContent = 'اكتب اسم المورد'; return }
        if (supCache.some(function (x) { return x.name === name })) { w.querySelector('.pos-mini-err').textContent = 'يوجد مورد بنفس الاسم'; return }
        e.target.disabled = true
        var rid = ''; try { rid = JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || '' } catch (er) {}
        api('POST', 'Supplier', { name: name, phone: f('phone').value.trim(), address: f('address').value.trim(), active: true, restaurant_id: rid || undefined }).then(function (sup) {
          supCache.push(sup); w.remove(); resolve(sup)
        }).catch(function (er) { e.target.disabled = false; w.querySelector('.pos-mini-err').textContent = er.message })
      })
    })
  }
  window.__PurSupplier = function (props) {
    var R = props.R, j = props.j, f = props.form, set = props.setForm
    var st = R.useState(supCache), list = st[0], setList = st[1]
    R.useEffect(function () { loadSuppliers().then(function (l) { setList(l.slice()) }) }, [])
    var pick = function (sup) { set(function (prev) { return Object.assign({}, prev, { supplier_id: sup ? sup.id : '', supplier_name: sup ? sup.name : '' }) }) }
    return j.jsxs('div', { children: [
      j.jsx('label', { className: 'text-sm text-muted-foreground mb-1 block', children: 'المورد *' }),
      j.jsxs('div', { className: 'flex gap-1', children: [
        j.jsxs('select', { value: f.supplier_id || '', className: 'pos-pur-supplier flex-1 min-w-0 h-10 px-2 rounded-lg bg-secondary border border-border text-foreground focus:outline-none focus:border-primary',
          onChange: function (e) { pick(list.filter(function (x) { return x.id === e.target.value })[0]) },
          children: [j.jsx('option', { value: '', children: 'اختر المورد…' })].concat(list.map(function (x) { return j.jsx('option', { value: x.id, children: x.name }, x.id) })) }),
        j.jsx('button', { type: 'button', title: 'إضافة مورد جديد', className: 'pos-pur-add w-10 h-10 shrink-0 rounded-lg bg-primary text-primary-foreground text-2xl font-bold leading-none',
          onClick: function () { quickSupplier().then(function (sup) { if (sup) { setList(supCache.slice()); pick(sup) } }) }, children: '+' })
      ] })
    ] })
  }
  var TERMS = [['cash', 'نقدي بالكامل'], ['credit', 'آجل بالكامل'], ['partial', 'سداد جزئي'], ['inst2', 'آجل على دفعتين'], ['inst3', 'آجل على ثلاث دفعات'], ['custom', 'عدد دفعات مخصص']]
  function r2(v) { return Math.round((Number(v) || 0) * 100) / 100 }
  // what is paid now and the later payments, from the chosen terms (or as the user edited them)
  function purPlan(f, total) {
    var t = f.pay_terms || 'cash'
    var paidNow = t === 'cash' ? total : t === 'partial' ? Math.min(total, Math.max(0, r2(f.paid_now))) : 0
    var count = t === 'inst2' ? 2 : t === 'inst3' ? 3 : t === 'custom' ? Math.max(1, Math.floor(Number(f.pay_count) || 2)) : t === 'cash' ? 0 : t === 'partial' ? Math.max(1, Math.floor(Number(f.pay_count) || 1)) : 1
    var rest = r2(total - paidNow)
    var sched = []
    if (rest > 0 && count) {
      if (f.schedule_edited && Array.isArray(f.schedule) && f.schedule.length === count) sched = f.schedule.map(function (x) { return { amount: r2(x.amount), due_date: x.due_date } })
      else {
        var each = Math.floor(rest / count * 100) / 100
        for (var i = 0; i < count; i++) { var d = new Date(); d.setMonth(d.getMonth() + i + 1); sched.push({ amount: i === count - 1 ? r2(rest - each * (count - 1)) : each, due_date: dayStr(d) }) }
      }
    }
    return { terms: t, paidNow: paidNow, rest: rest, schedule: sched }
  }
  window.__PurTerms = function (props) {
    var R = props.R, j = props.j, f = props.form, set = props.setForm, total = r2(props.total)
    var st = R.useState(payMethods), methods = st[0], setMethods = st[1]
    R.useEffect(function () { loadPayMethods().then(function (l) { setMethods(l.slice()) }) }, [])
    var upd = function (patch) { set(function (prev) { return Object.assign({}, prev, patch) }) }
    var plan = purPlan(f, total)
    var cls = 'h-10 px-2 rounded-lg bg-secondary border border-border text-foreground focus:outline-none focus:border-primary'
    var editRow = function (i, key, val) {
      var s2 = plan.schedule.map(function (x) { return Object.assign({}, x) }); s2[i][key] = key === 'amount' ? (Number(val) || 0) : val
      upd({ schedule: s2, schedule_edited: true })
    }
    var sum = r2(plan.schedule.reduce(function (a, x) { return a + x.amount }, 0))
    var cashMethod = (methods.filter(function (m) { return m.type === 'cash' })[0] || methods[0] || {}).id || ''
    return j.jsxs('div', { className: 'pos-pur-terms border border-border rounded-lg p-3 space-y-2', children: [
      j.jsx('label', { className: 'text-sm font-medium text-foreground', children: 'طريقة سداد الفاتورة' }),
      j.jsx('div', { className: 'grid grid-cols-3 gap-1.5', children: TERMS.map(function (x) {
        return j.jsx('button', { type: 'button', key: x[0], 'data-terms': x[0], onClick: function () { upd({ pay_terms: x[0], schedule_edited: false }) },
          className: 'h-11 rounded-lg border text-sm font-bold ' + (plan.terms === x[0] ? 'bg-primary text-primary-foreground border-primary' : 'bg-secondary border-border text-foreground'), children: x[1] })
      }) }),
      plan.terms === 'partial' ? j.jsxs('div', { className: 'grid grid-cols-2 gap-2', children: [
        j.jsxs('label', { className: 'text-xs text-muted-foreground', children: ['المدفوع الآن', j.jsx('input', { type: 'number', step: '0.01', className: cls + ' w-full', 'data-f': 'paid_now', value: f.paid_now == null ? '' : f.paid_now, onChange: function (e) { upd({ paid_now: e.target.value, schedule_edited: false }) } })] }),
        j.jsxs('label', { className: 'text-xs text-muted-foreground', children: ['عدد دفعات الباقي', j.jsx('input', { type: 'number', min: '1', className: cls + ' w-full', 'data-f': 'pay_count', value: f.pay_count || 1, onChange: function (e) { upd({ pay_count: e.target.value, schedule_edited: false }) } })] })
      ] }) : null,
      plan.terms === 'custom' ? j.jsxs('label', { className: 'text-xs text-muted-foreground block', children: ['عدد الدفعات', j.jsx('input', { type: 'number', min: '1', className: cls + ' w-full', 'data-f': 'pay_count', value: f.pay_count || 2, onChange: function (e) { upd({ pay_count: e.target.value, schedule_edited: false }) } })] }) : null,
      plan.paidNow > 0 ? j.jsxs('label', { className: 'text-xs text-muted-foreground block', children: ['الدفع الآن من', j.jsx('select', { className: cls + ' w-full', 'data-f': 'pay_method_id', value: f.pay_method_id || cashMethod, onChange: function (e) { upd({ pay_method_id: e.target.value }) },
        children: methods.map(function (m) { return j.jsx('option', { value: m.id, children: m.name + ' (رصيد ' + r2(m.balance) + ')' }, m.id) }) })] }) : null,
      plan.schedule.length ? j.jsxs('div', { className: 'space-y-1', children: [j.jsx('p', { className: 'text-xs text-muted-foreground', children: 'الدفعات المؤجلة (المبلغ وتاريخ الاستحقاق):' })].concat(plan.schedule.map(function (x, i) {
        return j.jsxs('div', { className: 'grid grid-cols-12 gap-1.5 items-center', key: i, children: [
          j.jsx('span', { className: 'col-span-2 text-sm font-bold', children: 'دفعة ' + (i + 1) }),
          j.jsx('input', { type: 'number', step: '0.01', className: cls + ' col-span-4', 'data-f': 'amount' + i, value: x.amount, onChange: function (e) { editRow(i, 'amount', e.target.value) } }),
          j.jsx('input', { type: 'date', className: cls + ' col-span-6', 'data-f': 'due' + i, value: x.due_date, onChange: function (e) { editRow(i, 'due_date', e.target.value) } })
        ] })
      })) }) : null,
      j.jsxs('div', { className: 'flex justify-between text-sm font-bold', children: [
        j.jsx('span', { children: 'المدفوع الآن: ' + plan.paidNow.toFixed(2) }), j.jsx('span', { className: Math.abs(sum - plan.rest) > 0.01 ? 'text-destructive' : '', children: 'المتبقي: ' + plan.rest.toFixed(2) + (plan.schedule.length && Math.abs(sum - plan.rest) > 0.01 ? ' ≠ مجموع الدفعات ' + sum.toFixed(2) : '') })
      ] })
    ] })
  }
  function miniToast(text) {
    var t = document.createElement('div'); t.className = 'pos-mini-toast'; t.textContent = text
    document.body.appendChild(t); setTimeout(function () { t.remove() }, 3500)
  }
  window.__purCheck = function (f, total) {
    total = r2(total)
    if (!f.supplier_id) { miniToast('اختيار المورد إجباري — اختره أو أضفه بزر +'); var s = document.querySelector('.pos-pur-supplier'); if (s) s.focus(); return false }
    var plan = purPlan(f, total)
    if (plan.terms === 'partial' && (plan.paidNow <= 0 || plan.paidNow >= total)) { miniToast('اكتب المبلغ المدفوع الآن (أقل من الإجمالي)'); return false }
    var sum = r2(plan.schedule.reduce(function (a, x) { return a + x.amount }, 0))
    if (plan.rest > 0 && Math.abs(sum - plan.rest) > 0.01) { miniToast('مجموع الدفعات (' + sum + ') لا يساوي المتبقي (' + plan.rest + ')'); return false }
    if (plan.schedule.some(function (x) { return !x.due_date || x.amount <= 0 })) { miniToast('كل دفعة تحتاج مبلغ وتاريخ استحقاق'); return false }
    return true
  }
  window.__purAfterSave = async function (rec, f, total, staff) {
    total = r2(total)
    try {
      var plan = purPlan(f, total)
      var methods = payMethods.length ? payMethods : await loadPayMethods()
      var cashId = (methods.filter(function (m) { return m.type === 'cash' })[0] || methods[0] || {}).id
      var m = plan.paidNow > 0 ? methods.filter(function (x) { return x.id === (f.pay_method_id || cashId) })[0] : null
      var date = f.purchase_date || dayStr(new Date())
      var no = rec.purchase_number + (f.invoice_number ? ' / ' + f.invoice_number : '')
      var base = { party_type: 'supplier', party_id: f.supplier_id, party_name: f.supplier_name, purchase_id: rec.id, source: 'purchase', restaurant_id: rec.restaurant_id, staff_name: staff && staff.name }
      await api('PUT', 'RawMaterialPurchase/' + rec.id, { supplier_id: f.supplier_id, pay_terms: plan.terms === 'inst2' || plan.terms === 'inst3' || plan.terms === 'custom' ? 'inst' : plan.terms, paid_amount: plan.paidNow, remaining: plan.rest,
        pay_method_id: m ? m.id : '', pay_method_name: m ? m.name : '', schedule: plan.schedule })
      await api('POST', 'AccountEntry', Object.assign({ kind: 'purchase', amount: total, effect: 1, date: date, ref_no: no, notes: 'فاتورة مشتريات' }, base))
      if (m && plan.paidNow > 0) {
        var entry = await api('POST', 'AccountEntry', Object.assign({ kind: 'payment', amount: plan.paidNow, effect: -1, date: date, ref_no: no, method_id: m.id, method_name: m.name, notes: 'سداد عند الشراء' }, base))
        var shifts = await api('GET', 'Shift?limit=50&q=' + encodeURIComponent(JSON.stringify({ status: 'open' }))).catch(function () { return [] })
        await api('PUT', 'PaymentMethod/' + m.id, { $inc: { balance: -plan.paidNow } })
        var tx = await api('POST', 'WalletTransaction', { restaurant_id: rec.restaurant_id, shift_id: (shifts && shifts[0] && shifts[0].id) || '', payment_method_id: m.id, payment_method_name: m.name, type: 'withdrawal', amount: plan.paidNow,
          description: 'سداد مشتريات ' + no + ' — ' + f.supplier_name, source: 'account', account_entry_id: entry.id, purchase_id: rec.id, party_type: 'supplier', party_id: f.supplier_id, staff_id: staff && staff.id, staff_name: staff && staff.name })
        await api('PUT', 'AccountEntry/' + entry.id, { wallet_tx_id: tx.id })
      }
      for (var i = 0; i < plan.schedule.length; i++) {
        await api('POST', 'Installment', Object.assign({ due_date: plan.schedule[i].due_date, amount: plan.schedule[i].amount, paid: false, paid_amount: 0, notes: 'فاتورة مشتريات ' + no + ' — دفعة ' + (i + 1) }, base))
      }
      loadPurInst()
    } catch (e) { console.error('purchase payment', e); miniToast('تم حفظ الفاتورة، لكن تعذّر تسجيل السداد: ' + e.message) }
  }
  window.__purStatus = function (k) {
    if (k.pay_terms == null) return '—'
    var inst = purInst[k.id] || [], today = dayStr(new Date())
    var paid = r2(Number(k.paid_amount) || 0) + inst.reduce(function (a, i) { return a + (i.paid ? Number(i.amount) || 0 : Number(i.paid_amount) || 0) }, 0)
    var left = r2((Number(k.total) || 0) - paid)
    if (left <= 0.004) return 'مدفوعة'
    var late = inst.some(function (i) { return !i.paid && i.due_date < today })
    return (late ? 'متأخرة — ' : paid > 0 ? 'جزئي — ' : 'آجلة — ') + 'متبقي ' + left.toFixed(2)
  }
  var purSeen = false
  function watchPurchases() {
    if (location.pathname !== '/raw-material-purchases') { purSeen = false; return }
    if (purSeen) return
    purSeen = true; loadPurInst(); loadSuppliers(); loadPayMethods()
  }

  // ───────── Refund button in the cashier screen → the refunds screen, then back with the cart as it was ─────────
  var DRAFT = 'elfares_refund_return'
  window.__posGoRefunds = function (cart) {
    try { sessionStorage.setItem(DRAFT, JSON.stringify({ type: cart.type, table: cart.table || null, customer: cart.customer || null, items: cart.items || [], name: window.__takeawayName || '' })) } catch (e) {}
    history.pushState(null, '', '/refunds?from=pos'); dispatchEvent(new PopStateEvent('popstate'))
  }
  // the cashier screen opening: the cart left for the refund comes back
  window.__posTakeDraft = function () {
    var raw = sessionStorage.getItem(DRAFT); if (!raw) return
    sessionStorage.removeItem(DRAFT)
    try {
      var d = JSON.parse(raw)
      if (!d.items || !d.items.length) return
      if (d.name && d.type === 'takeaway') d.customer = Object.assign({}, d.customer || {}, { name: d.name })
      localStorage.setItem('elfares_load_cart', JSON.stringify(d))
    } catch (e) {}
  }
  function backToPos() { history.pushState(null, '', '/pos'); dispatchEvent(new PopStateEvent('popstate')) }
  window.__posRefundDone = function (r) {
    // paid back on "آجل": the customer's account goes down by the refund (once, by refund number)
    try {
      api('GET', 'PaymentMethod/' + r.method).then(function (m) {
        if (!m || m.type !== 'credit') return
        return api('GET', 'AccountEntry?limit=1000&q=' + encodeURIComponent(JSON.stringify({ order_id: r.order.id }))).then(function (list) {
          var sale = (list || []).filter(function (e) { return e.kind === 'sale' })[0]
          if (!sale || (list || []).some(function (e) { return e.ref_no === r.no })) return
          return api('POST', 'AccountEntry', { party_type: 'customer', party_id: sale.party_id, party_name: sale.party_name, kind: 'refund', amount: r.amount, effect: -1,
            date: new Date().toISOString().slice(0, 10), ref_no: r.no, order_id: r.order.id, notes: 'مرتجع على فاتورة ' + (r.order.invoice_number || r.order.order_number || ''), restaurant_id: sale.restaurant_id })
        })
      }).catch(function (e) { console.error('refund account', e) })
    } catch (e) {}
    if (sessionStorage.getItem(DRAFT) !== null || /from=pos/.test(location.search)) setTimeout(backToPos, 900)
  }
  // on the refunds screen opened from the cashier: a big way back
  function placeRefundBack() {
    var on = location.pathname === '/refunds' && (sessionStorage.getItem(DRAFT) !== null || /from=pos/.test(location.search))
    var b = document.getElementById('pos-refund-back')
    if (!on) { if (b) b.remove(); return }
    if (b || !document.body) return
    b = document.createElement('button')
    b.id = 'pos-refund-back'; b.type = 'button'; b.textContent = '↩ رجوع لشاشة البيع'
    b.addEventListener('click', backToPos)
    document.body.appendChild(b)
  }

  // On a phone (restaurant Wi-Fi) the buttons that drive this PC itself mean nothing: close the program, Windows keyboard
  function hideDesktopOnly() {
    if (!window.__posRemote || !document.body) return
    ;[].forEach.call(document.querySelectorAll('button'), function (b) {
      if (b.dataset.posRemoteChecked) return
      b.dataset.posRemoteChecked = '1'
      var label = (b.getAttribute('title') || '') + ' ' + (b.getAttribute('aria-label') || '') + ' ' + (b.textContent || '')
      if (/إغلاق البرنامج|لوحة مفاتيح الويندوز/.test(label)) b.style.display = 'none'
    })
  }

  // Order types in the cashier screen: only the ones this person may sell
  var SELL = { 'تيك أواي': 'sell_takeaway', 'صالة': 'sell_dine_in', 'دليفري': 'sell_delivery' }
  function limitSaleTypes() {
    if (location.pathname !== '/pos' || !currentStaff()) return
    var main = document.querySelector('main') || document.body
    if (!main) return
    ;[].forEach.call(main.querySelectorAll('button'), function (b) {
      var text = (b.textContent || '').trim(), perm = SELL[text]
      if (!perm && text !== 'طلبات الدليفري') return
      var allowed = perm ? staffCan(perm) : staffCan('delivery') || staffCan('sell_delivery')
      if (b.style.display === (allowed ? '' : 'none')) return
      b.style.display = allowed ? '' : 'none'
    })
  }

  // ───────── Dine-in: merging tables makes ONE bill ─────────
  // Called by the halls screen (see tools/patch-web.mjs). All open orders of the source table and of the
  // receiving table end up in a single bill on the receiving table: items and kitchen tickets are joined,
  // money fields are added up, and the absorbed bills are cancelled with a "merged into #N" reason so
  // nothing is lost and nothing is counted twice.
  var OPEN = ['new', 'in_kitchen', 'held', 'preparing', 'ready']
  window.__posMergeOrders = async function (sourceOrders, target) {
    var q = encodeURIComponent(JSON.stringify({ table_id: target.id, status: { $in: OPEN } }))
    var targetOrders = await api('GET', 'Order?q=' + q + '&sort=created_date')
    var sourceIds = {}; (sourceOrders || []).forEach(function (o) { sourceIds[o.id] = true })
    var all = targetOrders.filter(function (o) { return !sourceIds[o.id] }).concat(sourceOrders || [])
    if (!all.length) return
    var main = all[0], rest = all.slice(1)
    var merged = {
      table_id: target.id, table_number: target.number, hall_id: target.hall_id, hall_name: target.hall_name,
      items: [].concat(main.items || []), kitchen_sent: [].concat(main.kitchen_sent || []),
      subtotal: money(main.subtotal), discount: money(main.discount), tax: money(main.tax), service: money(main.service),
      delivery_fee: money(main.delivery_fee), total: money(main.total),
      merged_from: [].concat(main.merged_from || []),
    }
    rest.forEach(function (o) {
      merged.items = merged.items.concat(o.items || [])
      merged.kitchen_sent = merged.kitchen_sent.concat(o.kitchen_sent || o.items || [])
      merged.subtotal = money(merged.subtotal + money(o.subtotal))
      merged.discount = money(merged.discount + money(o.discount))
      merged.tax = money(merged.tax + money(o.tax))
      merged.service = money(merged.service + money(o.service))
      merged.delivery_fee = money(merged.delivery_fee + money(o.delivery_fee))
      merged.total = money(merged.total + money(o.total))
      merged.merged_from.push(o.order_number || o.id)
    })
    await api('PUT', 'Order/' + main.id, merged)
    for (var i = 0; i < rest.length; i++) {
      await api('PUT', 'Order/' + rest[i].id, { status: 'cancelled', is_held: false, table_id: target.id, table_number: target.number, merged_into: main.id, cancelled_reason: 'دمج مع الطلب ' + (main.order_number || '') })
    }
  }

  function restaurantId() { try { return JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || '' } catch (e) { return '' } }
  function auditLog(staff, action, details, entityType, entityId) {
    return api('POST', 'AuditLog', { staff_id: (staff && staff.id) || '', staff_name: (staff && staff.name) || '', action: action, details: details, entity_type: entityType, entity_id: entityId || '', restaurant_id: restaurantId() }).catch(function () {})
  }

  // ───────── Dine-in: move a table's bill to another table (same or another hall) ─────────
  async function moveTableOrders(from, to, staff) {
    var q = encodeURIComponent(JSON.stringify({ table_id: from.id, status: { $in: OPEN } }))
    var orders = await api('GET', 'Order?q=' + q)
    for (var i = 0; i < orders.length; i++) {
      await api('PUT', 'Order/' + orders[i].id, { table_id: to.id, table_number: to.number, hall_id: to.hall_id, hall_name: to.hall_name })
    }
    await api('PUT', 'Table/' + to.id, { status: 'occupied', opened_time: from.opened_time || new Date().toISOString(), guests: from.guests || 0, captain_name: from.captain_name || '', customer_name: from.customer_name || '', customer_phone: from.customer_phone || '' })
    await api('PUT', 'Table/' + from.id, { status: 'available', opened_time: '', guests: 0, captain_name: '', customer_name: '', customer_phone: '' })
    await auditLog(staff, 'نقل طاولة', 'طاولة ' + from.number + ' (' + (from.hall_name || '') + ') → طاولة ' + to.number + ' (' + (to.hall_name || '') + ') — ' + orders.length + ' طلب', 'Table', to.id)
    return orders.length
  }
  window.__posMoveTableDialog = async function (table, done, staff) {
    var halls = [], tables = []
    try { halls = await api('GET', 'Hall?sort=sort_order'); tables = await api('GET', 'Table') } catch (e) { alert('تعذّر تحميل الطاولات: ' + e.message); return }
    var overlay = document.createElement('div')
    overlay.className = 'pos-move-overlay'
    overlay.innerHTML = '<div class="pos-move-card" dir="rtl"><div class="pos-move-head"><h2>نقل طلب طاولة ' + table.number + '</h2><button type="button" class="pos-move-x" aria-label="إغلاق">✕</button></div>' +
      '<p class="pos-move-sub">اختر الصالة ثم الطاولة الفارغة التي سينتقل إليها الطلب بكل أصنافه وحسابه.</p>' +
      '<select class="pos-move-hall"></select><div class="pos-move-grid"></div><div class="pos-move-msg"></div></div>'
    document.body.appendChild(overlay)
    var select = overlay.querySelector('.pos-move-hall'), grid = overlay.querySelector('.pos-move-grid'), msg = overlay.querySelector('.pos-move-msg')
    function close() { overlay.remove() }
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close() })
    overlay.querySelector('.pos-move-x').addEventListener('click', close)
    halls.forEach(function (h) { var o = document.createElement('option'); o.value = h.id; o.textContent = h.name; if (h.id === table.hall_id) o.selected = true; select.appendChild(o) })
    function render() {
      grid.innerHTML = ''
      var free = tables.filter(function (t) { return t.hall_id === select.value && t.id !== table.id && (t.status === 'available' || !t.status) })
      if (!free.length) { grid.innerHTML = '<div class="pos-move-empty">لا توجد طاولات فارغة في هذه الصالة</div>'; return }
      free.sort(function (a, b) { return String(a.number).localeCompare(String(b.number), 'ar', { numeric: true }) }).forEach(function (t) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'pos-move-table'; b.textContent = t.number
        b.addEventListener('click', async function () {
          var buttons = grid.querySelectorAll('button'); for (var i = 0; i < buttons.length; i++) buttons[i].disabled = true
          msg.textContent = 'جارٍ النقل…'
          try {
            var n = await moveTableOrders(table, t, staff)
            close(); if (done) done()
            try { window.dispatchEvent(new CustomEvent('pos-toast', { detail: 'تم نقل ' + n + ' طلب إلى طاولة ' + t.number })) } catch (e) {}
          } catch (e) { msg.textContent = 'تعذّر النقل: ' + e.message; for (var j = 0; j < buttons.length; j++) buttons[j].disabled = false }
        })
        grid.appendChild(b)
      })
    }
    select.addEventListener('change', render)
    render()
  }

  // Scroll arrows on the cashier screen (categories and items): one page per press, smooth.
  window.__posScroll = function (el, dir) {
    if (!el) return
    el.scrollBy({ top: dir * Math.max(120, el.clientHeight * 0.8), behavior: 'smooth' })
  }

  // Light / dark mode switch, always reachable: in the sidebar header and on the staff login screen.
  // Uses the app's own setting (localStorage "elfares_theme" + <html class="dark">).
  var SUN = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>'
  var MOON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>'
  function isDark() { return document.documentElement.classList.contains('dark') }
  function paint(btn) {
    var dark = isDark()
    btn.innerHTML = (dark ? SUN : MOON) + '<span>' + (dark ? 'الوضع النهاري' : 'الوضع الليلي') + '</span>'
    btn.title = dark ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'
  }
  function setTheme(dark) {
    document.documentElement.classList.toggle('dark', dark)
    try { localStorage.setItem('elfares_theme', dark ? 'dark' : 'light') } catch (e) {}
    var all = document.querySelectorAll('.pos-theme-toggle')
    for (var i = 0; i < all.length; i++) paint(all[i])
  }
  function makeToggle(extraClass) {
    var btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'pos-theme-toggle ' + extraClass
    btn.dataset.offlineChecked = '1'
    btn.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); setTheme(!isDark()) })
    paint(btn)
    return btn
  }
  function placeToggles() {
    var head = document.querySelector('aside > div:first-child > div.flex.items-center.gap-1')
    if (head && !head.querySelector('.pos-theme-toggle')) head.insertBefore(makeToggle('in-sidebar'), head.firstChild)
    var power = document.querySelector('button[title="إغلاق البرنامج بالكامل"]')
    if (power && power.parentElement && !power.parentElement.querySelector('.pos-theme-toggle')) power.parentElement.appendChild(makeToggle('on-login'))
  }
  // ───────── Readability guard ─────────
  // Some colours only work in one theme (e.g. navy text on navy panels in dark mode, white on green in light).
  // After each render, any text too faint for its background is nudged darker/lighter, keeping its hue,
  // until it reads clearly. Fixes are undone and recomputed when the theme changes.
  var MIN_RATIO = 4.5, TRIGGER = 3
  function parse(c) { var m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; var p = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 } }
  function lum(c) { function f(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) } return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b) }
  function ratio(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  function over(top, under) { return { r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 } }
  function mix(c, t, k) { return { r: c.r + (t.r - c.r) * k, g: c.g + (t.g - c.g) * k, b: c.b + (t.b - c.b) * k, a: 1 } }
  function backgroundOf(el) {
    var layers = []
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) {
      var s = getComputedStyle(e), c = null
      if (s.backgroundImage && s.backgroundImage.indexOf('gradient') >= 0) { var m = /rgba?\([^)]+\)/.exec(s.backgroundImage); if (m) c = parse(m[0]) }
      if (!c || !c.a) c = parse(s.backgroundColor)
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break }
    }
    var out = parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 }
    if (!out.a) out = isDark() ? { r: 5, g: 6, b: 16, a: 1 } : { r: 250, g: 250, b: 248, a: 1 }
    for (var i = layers.length - 1; i >= 0; i--) out = over(layers[i], out)
    return out
  }
  function hasOwnText(el) { for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.textContent.trim()) return true; return false }
  function guard() {
    var nodes = document.body ? document.body.querySelectorAll('*') : []
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i]
      if (el.closest('svg') || !hasOwnText(el) || el.closest('button:disabled')) continue
      var s = getComputedStyle(el)
      if (s.visibility === 'hidden' || s.display === 'none' || parseFloat(s.opacity) < 0.3) continue
      if (parseFloat(s.fontSize) >= 26) continue // brand titles keep their designed colours
      var fg = parse(s.color); if (!fg) continue
      var bg = backgroundOf(el), shown = over(fg, bg)
      if (ratio(shown, bg) >= TRIGGER) continue
      var black = { r: 8, g: 10, b: 20 }, white = { r: 255, g: 255, b: 255 }
      var target = ratio(black, bg) > ratio(white, bg) ? black : white, best = target
      for (var k = 0.1; k <= 1.001; k += 0.1) { var c = mix(shown, target, k); if (ratio(c, bg) >= MIN_RATIO) { best = c; break } }
      if (!el.hasAttribute('data-readable')) el.setAttribute('data-readable', el.style.getPropertyValue('color') || '')
      el.style.setProperty('color', 'rgb(' + Math.round(best.r) + ',' + Math.round(best.g) + ',' + Math.round(best.b) + ')', 'important')
    }
  }
  function resetGuard() {
    var fixed = document.querySelectorAll('[data-readable]')
    for (var i = 0; i < fixed.length; i++) { var v = fixed[i].getAttribute('data-readable'); fixed[i].style.removeProperty('color'); if (v) fixed[i].style.setProperty('color', v); fixed[i].removeAttribute('data-readable') }
  }
  var guardTimer = 0, guarding = false
  function scheduleGuard() { if (guarding) return; clearTimeout(guardTimer); guardTimer = setTimeout(function () { guarding = true; try { guard() } finally { setTimeout(function () { guarding = false }, 0) } }, 120) }
  var applyTheme = setTheme
  setTheme = function (dark) { resetGuard(); applyTheme(dark); scheduleGuard() }
  window.addEventListener('mouseover', scheduleGuard, { passive: true })

  // Sidebar entry for the recipes / stock reports screen (costing.html), under "التقارير".
  function canSeeReports() {
    try { var s = JSON.parse(sessionStorage.getItem('elfares_staff') || 'null'); return !!(s && (s.role === 'manager' || (s.permissions && s.permissions.reports === true))) } catch (e) { return false }
  }
  function placeCostingLink() {
    var aside = document.querySelector('aside')
    if (!aside || aside.querySelector('.pos-costing-link') || !canSeeReports()) return
    var buttons = aside.querySelectorAll('button'), reports = null
    for (var i = 0; i < buttons.length; i++) if ((buttons[i].textContent || '').trim() === 'التقارير') { reports = buttons[i]; break }
    if (!reports) return
    var link = reports.cloneNode(true)
    link.classList.add('pos-costing-link')
    link.dataset.offlineChecked = '1'
    var label = null, walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) if (walker.currentNode.textContent.trim() === 'التقارير') { label = walker.currentNode; break }
    if (label) label.textContent = 'تقارير الوصفات والمخزون'
    link.title = 'تكلفة الوصفات، أرباح الأصناف، استهلاك الخامات، حركة المخزون والجرد'
    link.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); location.href = '/costing.html' })
    reports.parentNode.insertBefore(link, reports.nextSibling)
  }

  // Settings screen: a button to the per-order-type service / tax and the sale receipt type (extra-settings.html)
  function placeSettingsExtraLink() {
    if (location.pathname !== '/settings' || document.querySelector('.pos-extra-settings-link')) return
    var main = document.querySelector('main') || document.body
    if (!main) return
    var h = [].slice.call(main.querySelectorAll('h1')).filter(function (x) { return /الإعدادات/.test(x.textContent || '') })[0]
    if (!h) return
    var a = document.createElement('a')
    a.className = 'pos-extra-settings-link'
    a.href = '/extra-settings.html'
    a.textContent = '⚙ الخدمة والضريبة حسب نوع الطلب • نوع فاتورة البيع (عادية / مختصرة) ←'
    a.setAttribute('style', 'display:block;margin:10px 0;padding:14px;border-radius:12px;background:#05a4fa;color:#fff;font-weight:800;text-align:center;font-size:16px')
    var box = h.closest('div') || h
    box.parentNode.insertBefore(a, box.nextSibling)
    if (!window.__posRemote && staffCan('settings')) {
      var m = document.createElement('a')
      m.className = 'pos-phone-access-link'
      m.href = '/phone-access.html'
      m.textContent = '📱 الدخول من الموبايل (على واي فاي المطعم) ←'
      m.setAttribute('style', 'display:block;margin:0 0 10px;padding:14px;border-radius:12px;background:#16a34a;color:#fff;font-weight:800;text-align:center;font-size:16px')
      a.parentNode.insertBefore(m, a.nextSibling)
    }
  }

  // Sidebar entries for customer/supplier accounts and employees/payroll, just above "الإعدادات", by permission.
  window.__posStaffCan = staffCan
  function placeModuleLinks() {
    var aside = document.querySelector('aside')
    if (!aside) return
    var buttons = aside.querySelectorAll('button'), settings = null
    for (var i = 0; i < buttons.length; i++) if ((buttons[i].textContent || '').trim() === 'الإعدادات') { settings = buttons[i]; break }
    if (!settings) return
    ;[['accounts', 'حسابات العملاء والموردين', '/accounts.html', 'البيع والشراء الآجل، الأقساط، كشف الحساب', ['accounts', 'supplier_accounts']],
      ['payroll', 'الموظفين والمرتبات', '/payroll.html', 'الحضور والتأخير والغياب، السلف والخصومات، صرف المرتبات', ['payroll']],
      ['roles', 'الأدوار والصلاحيات', '/roles.html', 'أدوار بصلاحيات مخصصة لكل شاشة وزر', ['users']]].forEach(function (m) {
      if (aside.querySelector('.pos-mod-' + m[0]) || !m[4].some(staffCan)) return
      var link = settings.cloneNode(true)
      link.classList.add('pos-mod-' + m[0])
      link.classList.remove('bg-primary', 'text-primary-foreground')
      link.dataset.offlineChecked = '1'
      var w = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
      while (w.nextNode()) if (w.currentNode.textContent.trim() === 'الإعدادات') { w.currentNode.textContent = m[1]; break }
      link.title = m[3]
      link.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); location.href = m[2] })
      settings.parentNode.insertBefore(link, settings)
    })
  }

  // Sidebar entry for the backup screen (backup.html), under "الإعدادات", for managers.
  function placeBackupLink() {
    var aside = document.querySelector('aside')
    if (!aside || aside.querySelector('.pos-backup-link')) return
    try { var s = JSON.parse(sessionStorage.getItem('elfares_staff') || 'null'); if (!s || s.role !== 'manager') return } catch (e) { return }
    var buttons = aside.querySelectorAll('button'), settings = null
    for (var i = 0; i < buttons.length; i++) if ((buttons[i].textContent || '').trim() === 'الإعدادات') { settings = buttons[i]; break }
    if (!settings) return
    var link = settings.cloneNode(true)
    link.classList.add('pos-backup-link')
    link.dataset.offlineChecked = '1'
    var walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) if (walker.currentNode.textContent.trim() === 'الإعدادات') { walker.currentNode.textContent = 'النسخ الاحتياطي'; break }
    link.title = 'نسخ احتياطي واستعادة كل البيانات'
    link.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); location.href = '/backup.html' })
    settings.parentNode.insertBefore(link, settings.nextSibling)
  }

  // ───────── Product buttons in the cashier screen: the colour chosen in the coding screen ─────────
  // "#e3a339" is the coding screen's default, so products never given a colour keep the theme colour.
  var DEFAULT_PRODUCT_COLOR = '#e3a339'
  window.__posPalette = ['#ef4444', '#dc2626', '#b91c1c', '#f97316', '#ea580c', '#f59e0b', '#eab308', '#facc15', '#84cc16', '#22c55e', '#16a34a', '#15803d',
    '#10b981', '#14b8a6', '#0d9488', '#06b6d4', '#0ea5e9', '#3b82f6', '#2563eb', '#1d4ed8', '#6366f1', '#8b5cf6', '#7c3aed', '#a855f7',
    '#d946ef', '#ec4899', '#db2777', '#f43f5e', '#78350f', '#a16207', '#64748b', '#334155', '#111827', '#ffffff', '#fde68a', '#bbf7d0']
  function productColor(p) { var c = String((p && p.color) || '').toLowerCase(); return /^#[0-9a-f]{6}$/.test(c) && c !== DEFAULT_PRODUCT_COLOR ? c : '' }
  window.__posProductColor = function (p) { return productColor(p) || 'var(--mc-product)' }
  window.__posProductText = function (p) {
    var c = productColor(p)
    if (!c) return 'var(--mc-button-text)'
    var rgb = { r: parseInt(c.slice(1, 3), 16), g: parseInt(c.slice(3, 5), 16), b: parseInt(c.slice(5, 7), 16) }
    return lum(rgb) > 0.4 ? '#111827' : '#ffffff'
  }
  window.__posHasAddOns = function (p) { return ((p && p.add_ons) || []).some(function (a) { return a && a.active !== false }) }

  // ───────── Automatic discounts (screen: discounts.html) ─────────
  // A discount covers all products, one category or one product, for a period; the cashier screen
  // applies the best one that is running now to the line price, so nobody has to discount by hand.
  var discounts = []
  function loadDiscounts() { return api('GET', 'Discount').then(function (list) { discounts = Array.isArray(list) ? list : [] }).catch(function () {}) }
  loadDiscounts()
  setInterval(loadDiscounts, 60000)
  window.addEventListener('pos-data-changed', function (e) { if ((e.detail || []).some(function (x) { return x.entity === 'Discount' })) loadDiscounts() })
  function runningDiscounts(p, now) {
    var rid = restaurantId()
    return discounts.filter(function (d) {
      if (!d || d.active === false || (rid && d.restaurant_id && d.restaurant_id !== rid)) return false
      if (d.starts_at && new Date(d.starts_at) > now) return false
      if (d.ends_at && new Date(d.ends_at) < now) return false
      if (d.scope === 'product') return String(d.product_id) === String(p.id)
      if (d.scope === 'category') return String(d.category_id) === String(p.category_id)
      return d.scope === 'all'
    })
  }
  function bestDiscount(p, price) {
    if (!p || p.is_combo && p.no_discount) return null
    var best = null, now = new Date()
    runningDiscounts(p, now).forEach(function (d) {
      var v = Number(d.value) || 0, off = d.kind === 'amount' ? v : price * v / 100
      off = Math.max(0, Math.min(price, off))
      if (off > 0 && (!best || off > best.off)) best = { off: money(off), d: d }
    })
    return best
  }
  window.__posDiscountPrice = function (p, price) { var b = bestDiscount(p, Number(price) || 0); return b ? money((Number(price) || 0) - b.off) : price }
  window.__posItemExtras = function (p, size, price) {
    var out = {}, base = size ? Number(size.price) || 0 : Number(p.price) || 0, b = bestDiscount(p, base)
    if (b && money(base - b.off) === money(price)) { out.original_price = base; out.auto_discount = b.d.name || 'خصم'; out.auto_discount_amount = b.off }
    if (p.is_combo && Array.isArray(p.combo_items) && p.combo_items.length) out.combo_items = p.combo_items.map(function (x) { return { product_id: x.product_id, size_name: x.size_name || '', name: x.name || '', quantity: Number(x.quantity) || 1 } })
    return out
  }

  // ───────── Combos (screen: combos.html) ─────────
  // A combo is a product with combo_items. Its kitchen ticket lists what it contains, and the stock of
  // every product inside it moves when the combo is sold or returned.
  window.__posComboNote = function (p, notes) {
    if (!p || !p.is_combo || !Array.isArray(p.combo_items) || !p.combo_items.length) return notes
    var text = 'يشمل: ' + p.combo_items.map(function (x) { return (x.name || '') + (x.size_name ? ' (' + x.size_name + ')' : '') + ' × ' + (Number(x.quantity) || 1) }).join('، ')
    return notes ? text + ' — ' + notes : text
  }
  window.__posExpandCombos = function (items) {
    var out = []
    ;(items || []).forEach(function (it) {
      if (it && Array.isArray(it.combo_items) && it.combo_items.length) {
        var q = Number(it.quantity) || 0
        it.combo_items.forEach(function (x) { out.push({ product_id: x.product_id, size_name: x.size_name || '', name: x.name || '', quantity: (Number(x.quantity) || 1) * q, from_combo: it.name || '' }) })
      } else out.push(it)
    })
    return out
  }

  // ───────── Small notice (for messages raised outside the app's own toasts) ─────────
  function notice(text, bad) {
    var el = document.createElement('div')
    el.textContent = text
    el.setAttribute('dir', 'rtl')
    el.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:9999;padding:10px 18px;border-radius:10px;font:600 15px Cairo,Tahoma,sans-serif;color:#fff;box-shadow:0 6px 20px rgba(0,0,0,.3);background:' + (bad ? '#b91c1c' : '#0f766e')
    document.body.appendChild(el)
    setTimeout(function () { el.remove() }, 3500)
  }
  function go(path) { try { history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate')) } catch (e) { location.href = path } }

  // ───────── Invoice edit through the cashier screen ─────────
  // "إضافة" in the invoice-edit screen opens the invoice in the cashier screen (tools/patch-web.mjs).
  // Paying it there keeps its order and invoice numbers, settles only the difference, moves only the
  // stock that changed, prints the invoice with a "تعديل فاتورة" banner and a kitchen ticket of the changes.
  var EDIT_KEY = 'pos_edit_order', editSeenPos = false
  function readEdit() { try { return JSON.parse(sessionStorage.getItem(EDIT_KEY) || 'null') } catch (e) { return null } }
  function clearEdit() { sessionStorage.removeItem(EDIT_KEY); editSeenPos = false; showEditBanner() }
  // The edit screen lists invoices from the screen-side store, whose id can differ from the saved
  // record's id; the cashier screen loads from the database, so the saved record is looked up first.
  async function savedOrder(order) {
    try { var direct = await api('GET', 'Order/' + order.id); if (direct && direct.id) return direct } catch (e) {}
    var tries = []
    if (order.invoice_number) tries.push({ invoice_number: order.invoice_number })
    if (order.order_number) tries.push({ order_number: order.order_number, created_date: order.created_date }, { order_number: order.order_number, shift_id: order.shift_id || '' })
    for (var i = 0; i < tries.length; i++) {
      try { var list = await api('GET', 'Order?q=' + encodeURIComponent(JSON.stringify(tries[i])) + '&sort=-created_date'); if (list && list.length === 1) return list[0] } catch (e) {}
    }
    return null
  }
  window.__posEditInvoice = async function (cached, staff) {
    if (!cached || !cached.id) return
    var order = await savedOrder(cached)
    if (!order) { notice('لم يتم العثور على الفاتورة في قاعدة البيانات — أعد البحث بعد لحظات', true); return }
    if (order.status === 'held' || order.is_held) { notice('هذه الفاتورة معلّقة — افتحها من شاشة البيع', true); return }
    sessionStorage.setItem(EDIT_KEY, JSON.stringify({
      id: order.id, order_number: order.order_number || '', invoice_number: order.invoice_number || '',
      shift_invoice_number: order.shift_invoice_number || 0, total: money(order.total), items: order.items || [],
      edit_count: order.edit_count || 0,
      keep: { shift_id: order.shift_id || '', staff_id: order.staff_id || '', staff_name: order.staff_name || '' },
      by: (staff && staff.name) || '',
    }))
    localStorage.setItem('elfares_load_order', order.id)
    editSeenPos = false
    go('/pos')
  }
  window.__posEditFor = function (orderId) { var e = readEdit(); return e && orderId && e.id === orderId ? e : null }
  window.__posEditWarn = function (text) { notice(text, true) }
  // Items in `next` beyond what `prev` had, per product and size: [{product_id, size_name, name, quantity}]
  window.__posItemDelta = function (prev, next) {
    function sum(list) { var m = {}; (list || []).forEach(function (it) { if (!it || !it.product_id) return; var k = it.product_id + '|' + (it.size_name || ''); if (!m[k]) m[k] = { product_id: it.product_id, size_name: it.size_name || '', name: it.name || '', quantity: 0 }; m[k].quantity += Number(it.quantity) || 0 }); return m }
    var a = sum(prev), b = sum(next), out = []
    Object.keys(b).forEach(function (k) { var d = b[k].quantity - (a[k] ? a[k].quantity : 0); if (d > 0) out.push(Object.assign({}, b[k], { quantity: d })) })
    return out
  }
  // The money of an edit: only the difference goes into (or out of) the chosen payment method.
  window.__posEditPayment = async function (p) {
    var diff = money(p.diff)
    if (!diff || !p.methodId) return
    var method = await api('GET', 'PaymentMethod/' + p.methodId)
    await api('PUT', 'PaymentMethod/' + p.methodId, { balance: money((Number(method.balance) || 0) + diff) })
    var shiftId = p.shiftId
    try { var open = await api('GET', 'Shift?q=' + encodeURIComponent(JSON.stringify({ status: 'open' }))); if (open && open[0]) shiftId = open[0].id } catch (e) {}
    await api('POST', 'WalletTransaction', {
      restaurant_id: restaurantId(), shift_id: shiftId || '', payment_method_id: method.id, payment_method_name: method.name || '',
      type: diff > 0 ? 'deposit' : 'withdrawal', amount: Math.abs(diff), order_id: p.order && p.order.id || p.edit.id,
      description: (diff > 0 ? 'فرق زيادة تعديل فاتورة ' : 'فرق نقص تعديل فاتورة ') + (p.edit.invoice_number || p.edit.order_number),
      staff_id: (p.staff && p.staff.id) || '', staff_name: (p.staff && p.staff.name) || '',
    })
    await auditLog(p.staff, 'تعديل فاتورة', 'فاتورة ' + (p.edit.invoice_number || p.edit.order_number) + ' — قبل: ' + p.edit.total + ' بعد: ' + money(p.order && p.order.total) + ' — الفرق: ' + diff, 'Order', p.edit.id)
  }
  // After every payment in the cashier screen: kitchen ticket for an edit, or for takeaway when enabled.
  window.__posAfterPay = function (o) {
    try { if (o && o.order && nz(o.order.credit_amount) > 0) window.__posCreditBook(o.order).catch(function (e) { console.error('credit book', e) }) } catch (e) {}
    try {
      if (o.edit) {
        var d = o.delta(o.edit.items || [], o.order.items || [])
        if (o.hasDelta(d)) o.printKitchen(Object.assign({}, o.order, { kitchen_delta: d, edited_invoice: true })).catch(function (e) { console.error('edit kitchen print', e) })
        clearEdit()
        return
      }
      if (o.order.type !== 'takeaway') return
      o.config().then(function (r) {
        if (!r || !r.config || !r.config.takeawayKitchen) return
        // where the takeaway kitchen ticket goes: the invoice's printer, or the kitchen printer (default)
        var to = r.config.takeawayKitchenTarget === 'same' ? { __printer: r.config.cashierPrinter || '' } : {}
        var sent = o.kitchenSent || []
        if (!sent.length) return o.printKitchen(Object.assign({}, o.order, to))
        var delta = o.delta(sent, o.order.items || [])
        if (o.hasDelta(delta)) return o.printKitchen(Object.assign({}, o.order, to, { kitchen_delta: delta }))
      }).catch(function (e) { console.error('takeaway kitchen print', e) })
    } catch (e) { console.error('after pay', e) }
  }
  // Kitchen ticket with prices (print settings "إظهار الأسعار في تذكرة المطبخ"): item, quantity, price, value.
  // Only for a full ticket; a ticket of changes to an order keeps its own layout. The customer's invoice never changes.
  window.__posKitchenItems = function (lines, cfg, n, isDelta) {
    if (!cfg || !cfg.kitchenShowPrices || isDelta) return null
    var f = function (v) { return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) }
    return { t: 'items', head: ['الصنف', 'الكمية', 'السعر', 'القيمة'], rows: (lines || []).map(function (l) {
      var name = l.name || '', mods = []
      if (l.size_name && String(name).indexOf('(' + l.size_name + ')') < 0) name += ' (' + l.size_name + ')'
      if (l.add_ons && l.add_ons.length) mods.push('+ ' + l.add_ons.map(function (a) { return a.name }).join('، '))
      if (l.notes) mods.push('ملاحظة: ' + l.notes)
      var q = Number(l.quantity) || 0, price = Number(l.price) || (q ? (Number(l.total) || 0) / q : 0)
      return { name: name, mods: mods, qty: f(q), price: f(price), total: f(l.total != null ? l.total : price * q) }
    }) }
  }
  // turning the takeaway kitchen ticket on: which printer
  window.__posAskTakeawayPrinter = function (cfg, done) {
    var w = smallModal('<h3>تذكرة المطبخ للتيك أواي</h3><p style="margin:0 0 6px">تُطبع فين؟</p><div class="pos-mini-act" style="flex-direction:column">' +
      '<button data-v="same" style="background:#05a4fa;color:#fff">نفس الطابعة (طابعة الفاتورة)</button>' +
      '<button data-v="kitchen" style="background:#16a34a;color:#fff">طابعة أخرى — طابعة المطبخ' + (cfg && cfg.kitchenPrinter ? ' (' + escH(cfg.kitchenPrinter) + ')' : '') + '</button></div>' +
      (cfg && !cfg.kitchenPrinter ? '<p class="pos-mini-err">لم تُحدَّد طابعة المطبخ بعد — اخترها من "طابعة المطبخ" في نفس الشاشة ثم احفظ.</p>' : '') + '<p style="font-size:12px;opacity:.7;margin:0">لا تنسَ الضغط على حفظ الإعدادات.</p>')
    w.addEventListener('click', function (e) { var v = e.target.getAttribute && e.target.getAttribute('data-v'); if (!v) return; w.remove(); done(v) })
  }

  // While an invoice is being edited the cashier screen shows it, with a way out.
  function showEditBanner() {
    var edit = readEdit(), onPos = location.pathname === '/pos', bar = document.getElementById('pos-edit-banner')
    if (edit && onPos) editSeenPos = true
    if (edit && !onPos && editSeenPos) { sessionStorage.removeItem(EDIT_KEY); edit = null; editSeenPos = false }
    if (!edit || !onPos) { if (bar) bar.remove(); return }
    if (bar) return
    bar = document.createElement('div')
    bar.id = 'pos-edit-banner'
    bar.setAttribute('dir', 'rtl')
    bar.style.cssText = 'position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:45;display:flex;gap:12px;align-items:center;padding:8px 14px;border-radius:12px;background:#b45309;color:#fff;font:700 14px Cairo,Tahoma,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35)'
    var text = document.createElement('span')
    text.textContent = 'تعديل فاتورة رقم ' + (edit.invoice_number || edit.order_number) + ' (طلب ' + edit.order_number + ') — المدفوع سابقاً ' + edit.total + ' — عند الدفع يُحصَّل الفرق فقط'
    var cancel = document.createElement('button')
    cancel.textContent = 'إلغاء التعديل'
    cancel.style.cssText = 'background:#fff;color:#b45309;border:0;border-radius:8px;padding:4px 10px;font:700 13px Cairo,Tahoma,sans-serif;cursor:pointer'
    cancel.onclick = function () { clearEdit(); go('/invoice-edit') }
    bar.appendChild(text); bar.appendChild(cancel)
    document.body.appendChild(bar)
  }

  // ───────── Shift close: once the shift report (and the items report) are printed the program closes ─────────
  window.__posQuitAfterShift = function () {
    notice('تم إغلاق الوردية — تسجيل الخروج والعودة لشاشة الدخول')
    // a short pause lets the last print job reach the printer service; then the session ends and the login screen opens
    setTimeout(function () { window.__posLogout() }, 1500)
  }

  // ───────── Deleted items: the real invoice number and a copy of the invoice as it was before the deletion ─────────
  // Every "deleted item" record keeps the order / invoice number, the line's price, size and add-ons, and a
  // snapshot of the whole invoice at that moment, so the deletions report (deleted.html) can show it later.
  window.__posDeletedExtra = function (ctx) {
    try {
      var it = ctx.item || {}, order = ctx.order || null
      var items = order ? order.items || [] : ctx.items || []
      var head = order || {}
      var sub = items.reduce(function (a, l) { return a + (Number(l.total) || 0) }, 0)
      return {
        order_number: String(head.order_number || ctx.orderNumber || ''),
        invoice_number: String(head.invoice_number || ''),
        price: Number(it.price) || 0,
        line_total: Number(it.total) || 0,
        size_name: it.size_name || '',
        add_ons: it.add_ons || [],
        item_notes: it.notes || '',
        snapshot: {
          order_number: String(head.order_number || ctx.orderNumber || ''), invoice_number: String(head.invoice_number || ''),
          type: head.type || ctx.type || '', table_number: head.table_number || '', customer_name: head.customer_name || '',
          staff_name: head.staff_name || '', created_date: head.created_date || new Date().toISOString(),
          items: items.map(function (l) { return { name: l.name, size_name: l.size_name || '', quantity: l.quantity, price: l.price, total: l.total, add_ons: l.add_ons || [], notes: l.notes || '' } }),
          subtotal: head.subtotal != null ? head.subtotal : sub, discount: head.discount || 0, service: head.service || 0, tax: head.tax || 0,
          delivery_fee: head.delivery_fee || 0, total: head.total != null ? head.total : sub
        }
      }
    } catch (e) { console.error('deleted item extra:', e); return {} }
  }
  // Older records only kept the internal order id: show that order's number instead of the id.
  var orderNumbers = {}, orderNumbersAt = 0
  function loadOrderNumbers() {
    if (Date.now() - orderNumbersAt < 30000) return
    orderNumbersAt = Date.now()
    api('GET', 'Order?limit=100000&fields=id,order_number,invoice_number').then(function (list) {
      (list || []).forEach(function (o) { orderNumbers[o.id] = o.invoice_number || (o.order_number ? 'طلب ' + o.order_number : '') })
    }).catch(function () {})
  }
  setTimeout(loadOrderNumbers, 4000)
  window.__posDelNo = function (log) {
    if (!log) return '-'
    if (log.invoice_number) return log.invoice_number
    if (log.order_number) return 'طلب ' + log.order_number
    loadOrderNumbers()
    if (log.order_id && orderNumbers[log.order_id]) return orderNumbers[log.order_id]
    return log.order_id ? '…' : 'سلة غير محفوظة'
  }

  // ───────── Refunds: pay-back method, quantities already refunded, refund numbers, cash drawer ─────────
  // Used by the refund window (tools/patch-web.mjs → refund-method patch). Every refund line keeps the index of
  // the invoice line it came from, so the same quantity can never be refunded twice; older refunds are matched
  // by the item name (and size).
  function nz(v) { return Number(v) || 0 }
  function refundsOf(order, cached) {
    var q = encodeURIComponent(JSON.stringify({ order_id: order.id }))
    return Promise.all([
      api('GET', 'Refund?limit=100000&q=' + q).catch(function () { return [] }),
      Promise.resolve(typeof cached === 'function' ? cached() : []).catch(function () { return [] })
    ]).then(function (r) {
      // the app's local copy and the saved record of one refund carry different ids: match them by content too
      var seen = {}, out = []
      r[0].concat(r[1] || []).forEach(function (x) {
        if (!x || x.order_id !== order.id) return
        var key = x.refund_number || JSON.stringify([x.total_amount, x.reason, (x.items || []).map(function (i) { return [i.name, i.quantity] })])
        if (seen[x.id] || seen[key]) return
        seen[x.id] = seen[key] = 1; out.push(x)
      })
      return out
    })
  }
  function doneQty(order, refunds) {
    var lines = order.items || [], done = lines.map(function () { return 0 })
    refunds.forEach(function (rf) {
      (rf.items || []).forEach(function (it) {
        var i = it.line_index != null && lines[it.line_index] ? Number(it.line_index) : -1
        for (var k = 0; i < 0 && k < lines.length; k++) {
          if (lines[k].name === it.name && (!it.size_name || (lines[k].size_name || '') === it.size_name) && done[k] < nz(lines[k].quantity)) i = k
        }
        if (i >= 0) done[i] += nz(it.quantity)
      })
    })
    return done
  }
  function activeMethods() {
    return api('GET', 'PaymentMethod?limit=1000').then(function (l) {
      return (l || []).filter(function (m) { return m.active !== false && m.is_active !== false }).sort(function (a, b) { return nz(a.sort_order) - nz(b.sort_order) })
    }).catch(function () { return [] })
  }
  window.__posRefundHook = function (R, order, cached) {
    var st = R.useState(null), ctx = st[0], setCtx = st[1]
    var ms = R.useState(order.payment_method_id || ''), method = ms[0], setMethod = ms[1]
    R.useEffect(function () {
      var alive = true
      Promise.all([activeMethods(), refundsOf(order, cached)]).then(function (r) {
        if (!alive) return
        setCtx({ methods: r[0], done: doneQty(order, r[1]), count: r[1].length })
        if (!method && r[0][0]) setMethod((r[0].filter(function (m) { return m.type === 'cash' })[0] || r[0][0]).id)
      })
      return function () { alive = false }
    }, [order && order.id])
    var c = ctx || { methods: [], done: [], count: 0 }
    var m = c.methods.filter(function (x) { return x.id === method })[0]
    return {
      ready: !!ctx, methods: c.methods, done: c.done, count: c.count, method: method, setMethod: setMethod,
      methodName: m ? m.name : (method === order.payment_method_id ? order.payment_method_name || '' : ''),
      methodType: m ? m.type || '' : '',
      // checked again right before saving, against the refunds saved so far (another screen may have refunded meanwhile)
      check: function (qty) {
        return refundsOf(order, cached).then(function (list) {
          var done = doneQty(order, list)
          var over = (order.items || []).filter(function (l, i) { return nz(qty[i]) > 0 && nz(qty[i]) + done[i] > nz(l.quantity) })
          if (over.length) alert('لا يمكن استرجاع كمية أكبر من المباع أو استرجاع نفس الكمية مرتين:\n' + over.map(function (l) { return l.name }).join('، '))
          return !over.length
        })
      }
    }
  }
  // the method buttons inside the refund window (jsx = the app's own React runtime)
  window.__posRefundMethods = function (jsx, R) {
    try {
      if (!R.ready) return jsx.jsx('p', { className: 'text-xs text-muted-foreground mt-2', children: 'جارٍ تحميل طرق الدفع…' })
      return jsx.jsxs('div', { className: 'mt-3', children: [
        jsx.jsx('label', { className: 'text-sm text-muted-foreground mb-1 block', children: 'طريقة رد المبلغ للعميل *' }),
        jsx.jsx('div', { className: 'grid grid-cols-2 gap-2', children: R.methods.map(function (m) {
          var on = m.id === R.method
          return jsx.jsx('button', { type: 'button', onClick: function () { R.setMethod(m.id) },
            className: 'min-h-[52px] rounded-lg border-2 px-2 text-sm font-bold ' + (on ? 'bg-[#05a4fa] text-white border-amber-300 ring-2 ring-amber-300' : 'bg-secondary text-foreground border-border'),
            children: (on ? '✓ ' : '') + m.name }, m.id)
        }) })
      ] })
    } catch (e) { console.error('refund methods:', e); return null }
  }
  // R-000001, R-000002 … one number per refund
  window.__posRefundNo = function () {
    return api('GET', 'Refund?limit=100000&fields=refund_number').then(function (l) {
      var max = 0
      ;(l || []).forEach(function (x) { var n = parseInt(String(x.refund_number || '').replace(/\D/g, ''), 10); if (n > max) max = n })
      return 'R-' + String(Math.max(max, (l || []).length) + 1).padStart(6, '0')
    }).catch(function () { return 'R-' + Date.now() })
  }
  // cash refunds of a shift leave the drawer: loaded when the shift-close window opens, read by its expected cash
  var shiftRefunds = {}, methodInfo = {}
  var REVIEW = 'تحتاج مراجعة (بدون طريقة دفع)', UNPAID = 'طلبات مفتوحة لم تُدفع بعد'
  var when = function (x) { try { return new Date(x.created_date || x.date).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) } catch (e) { return '' } }
  window.__posLoadRefunds = function (shift) {
    if (!shift) return Promise.resolve()
    // the screen's shift can be the device's own copy: its id differs from the server's (server_id), and the refunds
    // and treasury movements carry the server's — both are the same shift
    var ids = [shift.id, shift.server_id].filter(Boolean).map(String)
    return Promise.all([api('GET', 'Refund?limit=100000').catch(function () { return [] }), api('GET', 'PaymentMethod?limit=1000').catch(function () { return [] }),
      api('GET', 'WalletTransaction?limit=100000&q=' + encodeURIComponent(JSON.stringify({ shift_id: { $in: ids }, source: 'account' }))).catch(function () { return [] }),
      api('GET', 'Order?limit=100000&fields=id,invoice_number,order_number,payment_method_id,payment_method_name').catch(function () { return [] }),
      api('GET', 'WalletTransaction?limit=100000&q=' + encodeURIComponent(JSON.stringify({ shift_id: { $in: ids }, source: 'driver_cash' }))).catch(function () { return [] })]).then(function (r) {
      var types = {}; r[1].forEach(function (m) { types[m.id] = m.type; methodInfo[m.id] = { name: m.name, type: m.type } })
      var orders = {}; (r[3] || []).forEach(function (o) { orders[o.id] = o })
      var from = new Date(shift.open_time || shift.created_date).getTime()
      var list = r[0].filter(function (x) { return x.shift_id ? ids.indexOf(String(x.shift_id)) >= 0 : new Date(x.created_date).getTime() >= from })
      var cash = 0, byMethod = {}, review = []
      list.forEach(function (x) {
        if (x.payment_method_id && types[x.payment_method_id] === 'cash') cash += nz(x.total_amount)
        // the refund's own method; an old refund without one is listed for review (not counted as cash)
        var k = x.payment_method_name || (methodInfo[x.payment_method_id] || {}).name
        if (!k) {
          var o = orders[x.order_id] || {}
          review.push({ label: 'مرتجع ' + (x.refund_number || '') + ' — فاتورة ' + (x.invoice_number || x.order_number || '') + (o.payment_method_name ? ' (الفاتورة كانت ' + o.payment_method_name + ')' : '') + ' — ' + (x.staff_name || '') + ' ' + when(x), amount: nz(x.total_amount) })
          k = REVIEW
        }
        byMethod[k] = (byMethod[k] || 0) + nz(x.total_amount)
      })
      // customer collections / supplier payments in cash during the shift (accounts screen) also go through the drawer
      var accIn = 0, accOut = 0, accInList = [], accOutList = []
      ;(r[2] || []).forEach(function (t) {
        if (types[t.payment_method_id] !== 'cash') return
        var line = { label: (t.description || (t.type === 'deposit' ? 'تحصيل' : 'سداد')) + ' — ' + (t.staff_name || '') + ' ' + when(t), amount: nz(t.amount) }
        if (t.type === 'deposit') { accIn += nz(t.amount); accInList.push(line) } else { accOut += nz(t.amount); accOutList.push(line) }
      })
      var sr = { cash: cash, byMethod: byMethod, list: list, review: review, accIn: accIn, accOut: accOut, accInList: accInList, accOutList: accOutList, driverCash: r[4] || [], ids: ids }
      ids.forEach(function (id) { shiftRefunds[id] = sr })
      loadShiftPurchases(shift).catch(function () {})
    })
  }
  // what leaves the drawer besides sales and expenses: cash refunds and cash paid to suppliers, less cash collected from customers
  window.__posCashRefunds = function (shift) { var x = shift && shiftRefunds[shift.id]; return x ? x.cash + x.accOut - x.accIn : 0 }

  // Where a sale's money went: one part per payment (a mixed payment has several). Known method → its name and type;
  // an order not paid yet (still open) → "unpaid"; paid with no method on record (old data) → "review". Never guessed as cash.
  function salePartsOf(o, methods) {
    methods = methods || methodInfo
    var num = function (v) { return Number(v) || 0 }
    var mixed = (o.mixed_payments || []).filter(function (m) { return num(m.amount) > 0 })
    if (mixed.length) return mixed.map(function (m) { var k = methods[m.method_id]; return { name: (k && k.name) || m.method_name || REVIEW, type: k ? k.type : (m.method_name ? 'other' : 'review'), amount: num(m.amount) } })
    var k = methods[o.payment_method_id]
    if (k) return [{ name: k.name, type: k.type, amount: num(o.total) }]
    if (o.payment_method_name) return [{ name: o.payment_method_name, type: 'other', amount: num(o.total) }]
    return [{ name: o.status === 'delivered' ? REVIEW : UNPAID, type: o.status === 'delivered' ? 'review' : 'unpaid', amount: num(o.total) }]
  }
  window.__posSaleParts = salePartsOf
  // the method names are needed by the shift report too (it can print before the shift-close window has loaded them)
  function loadMethodInfo() {
    if (!currentStaff()) return
    api('GET', 'PaymentMethod?limit=1000').then(function (l) { (l || []).forEach(function (m) { methodInfo[m.id] = { name: m.name, type: m.type } }) }).catch(function () {})
  }
  setTimeout(loadMethodInfo, 3000); setInterval(loadMethodInfo, 120000)

  // ───────── The cash drawer at shift close ─────────
  // expected = opening + cash sales + other cash in (customer collections) − cash expenses − cash refunds
  //            − cash paid to suppliers − delivery fees the drivers kept (cash delivery orders).
  // A delivery fee already written as an expense (طيار / توصيل) is not taken off twice. Card and wallet money never counts.
  // Every figure keeps the movements behind it (src), shown when the figure is clicked.
  var CASH_NAME = /نقد|كاش|cash|خزين/i, DRIVER_EXP = /طيار|توصيل|دليفري|سائق/
  window.__posDrawer = function (shift, d) {
    try {
      var num = function (v) { return Number(v) || 0 }, methods = d.methods || {}
      var isCashId = function (id) { return methods[id] && methods[id].type === 'cash' }
      var cashNames = {}; Object.keys(methods).forEach(function (k) { if (methods[k].type === 'cash') cashNames[methods[k].name] = 1 })
      var expCash = [], expOther = [], expNoMethod = []
      ;(d.expenses || []).forEach(function (x) {
        var pm = String(x.payment_method || '')
        if (!pm) expNoMethod.push(x)
        ;(!pm || cashNames[pm] || CASH_NAME.test(pm) ? expCash : expOther).push(x)
      })
      var sr = shiftRefunds[shift.id] || { cash: 0, list: [], review: [], accIn: 0, accOut: 0, accInList: [], accOutList: [] }
      var src = { cash: [], card: [], wallet: [], credit: [], review: [], unpaid: [], total: [] }
      ;(d.orders || []).forEach(function (o) {
        var no = 'فاتورة ' + (o.invoice_number || ('طلب ' + (o.order_number || ''))) + ' — ' + ({ dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }[o.type] || o.type || '') + ' ' + when(o)
        salePartsOf(o, methods).forEach(function (p) {
          var bucket = p.type === 'cash' ? 'cash' : p.type === 'visa' || p.type === 'card' ? 'card' : p.type === 'credit' ? 'credit' : p.type === 'review' ? 'review' : p.type === 'unpaid' ? 'unpaid' : 'wallet'
          src[bucket].push({ label: no + (bucket === 'cash' || bucket === 'unpaid' ? '' : ' — ' + p.name), amount: p.amount })
          if (bucket !== 'unpaid') src.total.push({ label: no + ' — ' + p.name, amount: p.amount })
        })
      })
      var sum = function (l) { return Math.round(l.reduce(function (a, x) { return a + num(x.amount) }, 0) * 100) / 100 }
      var driverFees = [], recorded = 0
      ;(d.orders || []).forEach(function (o) {
        if (o.type !== 'delivery' || !num(o.delivery_fee)) return
        var mixed = (o.mixed_payments || []).filter(function (m) { return num(m.amount) > 0 })
        var cash = mixed.length ? mixed.filter(function (m) { return isCashId(m.method_id) }).reduce(function (a, m) { return a + num(m.amount) }, 0) : (isCashId(o.payment_method_id) ? num(o.total) : 0)
        var fee = Math.min(o.cash_flow === 'collect' ? num(o.driver_fee_share) : num(o.delivery_fee), cash)
        if (fee > 0) driverFees.push({ no: o.invoice_number || o.order_number || '', driver: o.delivery_driver_name || '', fee: fee })
      })
      // orders sent out with «إنهاء البون»: their cash stays with the driver until «استلام النقدية» (in this shift or later)
      var sids = sr.ids || [String(shift.id)], pendingList = [], inList = [], mine = {}
      ;(d.orders || []).forEach(function (o) {
        mine[o.id] = 1
        if (o.type !== 'delivery' || o.cash_flow !== 'collect' || !(num(o.cash_due) > 0)) return
        if (o.cash_collected && sids.indexOf(String(o.cash_collect_shift_id || '')) >= 0) {
          // received in this shift by card / wallet (settlement): that part never came into the drawer
          var nonCash = (sr.driverCash || []).filter(function (t) { return t.order_id === o.id && t.type === 'deposit' && !isCashId(t.payment_method_id) }).reduce(function (a, t) { return a + num(t.amount) }, 0)
          if (nonCash > 0) pendingList.push({ label: 'فاتورة ' + (o.invoice_number || o.order_number || '') + ' — استُلمت من الطيار بغير النقدي', amount: Math.round(nonCash * 100) / 100 })
          return
        }
        pendingList.push({ label: 'فاتورة ' + (o.invoice_number || o.order_number || '') + (o.cash_collected ? ' — استُلمت في وردية أخرى' : ' — لم تُستلم بعد'), amount: num(o.cash_due) })
      })
      ;(sr.driverCash || []).forEach(function (t) { if (!mine[t.order_id] && t.type === 'deposit' && isCashId(t.payment_method_id)) inList.push({ label: (t.description || 'استلام نقدية من طيار') + ' ' + when(t), amount: num(t.amount) }) })
      var driverPending = Math.round(pendingList.reduce(function (a, x) { return a + x.amount }, 0) * 100) / 100, driverIn = Math.round(inList.reduce(function (a, x) { return a + x.amount }, 0) * 100) / 100
      var deliveryService = 0, restaurantFeeShare = 0
      ;(d.orders || []).forEach(function (o) { if (o.type === 'delivery') { deliveryService += num(o.delivery_fee); restaurantFeeShare += num(o.restaurant_fee_share) } })
      expCash.forEach(function (x) { if (DRIVER_EXP.test(String(x.expense_type || '') + ' ' + String(x.description || ''))) recorded += num(x.amount) })
      var fees = driverFees.reduce(function (a, x) { return a + x.fee }, 0)
      var driverDue = Math.max(0, fees - recorded)
      var cashExp = expCash.reduce(function (a, x) { return a + num(x.amount) }, 0)
      var refundsCash = num(sr.cash), otherIn = num(sr.accIn), suppliersOut = num(sr.accOut), opening = num(shift.opening_cash)
      var expected = Math.round((opening + num(d.cashSales) + otherIn + driverIn - cashExp - refundsCash - suppliersOut - driverDue - driverPending) * 100) / 100
      var expLine = function (x) { return { label: ([x.expense_type, x.description].filter(Boolean).join(' - ') || 'مصروف') + (x.payment_method ? ' — ' + x.payment_method : ' — بدون طريقة (حُسب من الدرج كما كان)') + ' — ' + (x.staff_name || '') + ' ' + when(x), amount: num(x.amount) } }
      var refundLines = (sr.list || []).filter(function (x) { return isCashId(x.payment_method_id) }).map(function (x) { return { label: (x.refund_number || 'مرتجع') + ' — فاتورة ' + (x.invoice_number || x.order_number || '') + ' — ' + (x.staff_name || '') + ' ' + when(x), amount: num(x.total_amount) } })
      var review = src.review.concat(sr.review || [])
      src.opening = [{ label: 'الرصيد الافتتاحي المسجل عند فتح الوردية' + (shift.staff_name ? ' — ' + shift.staff_name : ''), amount: opening }]
      src.otherIn = sr.accInList || []; src.suppliersOut = sr.accOutList || []
      src.cashExpenses = expCash.map(expLine); src.refundsCash = refundLines
      src.driverDue = driverFees.map(function (x) { return { label: (x.driver ? x.driver + ' — ' : '') + 'فاتورة ' + x.no, amount: x.fee } }).concat(recorded ? [{ label: 'مسجل كمصروف بالفعل (يُطرح)', amount: -Math.min(fees, recorded) }] : [])
      src.review = review
      src.driverPending = pendingList; src.driverIn = inList
      return { opening: opening, totalSales: sum(src.total), cashSales: num(d.cashSales), cardSales: sum(src.card), walletSales: sum(src.wallet), creditSales: sum(src.credit), otherIn: otherIn,
        review: sum(review), unpaid: sum(src.unpaid), reviewExpenses: expNoMethod.length,
        cashExpenses: cashExp, otherExpenses: expOther.reduce(function (a, x) { return a + num(x.amount) }, 0), refundsCash: refundsCash, suppliersOut: suppliersOut,
        driverFees: fees, driverRecorded: Math.min(fees, recorded), driverDue: driverDue, drivers: driverFees, driverPending: driverPending, driverIn: driverIn,
        deliveryService: Math.round(deliveryService * 100) / 100, restaurantFeeShare: Math.round(restaurantFeeShare * 100) / 100,
        expenseLines: expCash.map(function (x) { return { label: [x.expense_type, x.description].filter(Boolean).join(' - ') || 'مصروف', amount: num(x.amount) } }),
        refundLines: refundLines, src: src, expected: expected }
    } catch (e) { console.error('drawer', e); return null }
  }
  // [label, amount, sign ('' = for information, not in the drawer), source key]
  function drawerLines(d) {
    return [['إجمالي المبيعات المدفوعة (كل الطرق)', d.totalSales, '', 'total'], ['فيزا / بطاقات (خارج الدرج)', d.cardSales, '', 'card'], ['محافظ وأخرى (خارج الدرج)', d.walletSales, '', 'wallet'], ['مبيعات آجل (دين على العملاء)', d.creditSales, '', 'credit'],
      [REVIEW, d.review, '', 'review'], [UNPAID + ' (ليست مبيعات)', d.unpaid, '', 'unpaid'],
      ['الرصيد الافتتاحي', d.opening, '+', 'opening'], ['المبيعات النقدية', d.cashSales, '+', 'cash'], ['نقدية واردة أخرى (تحصيل عملاء)', d.otherIn, '+', 'otherIn'], ['نقدية مستلمة من الطيارين (طلبات سابقة)', d.driverIn, '+', 'driverIn'],
      ['المصاريف النقدية', d.cashExpenses, '−', 'cashExpenses'], ['المرتجعات النقدية', d.refundsCash, '−', 'refundsCash'], ['سداد نقدي للموردين', d.suppliersOut, '−', 'suppliersOut'],
      ['حصة الطيارين من خدمة التوصيل', d.driverDue, '−', 'driverDue'], ['نقدية دليفري لم تُستلم من الطيارين', d.driverPending, '−', 'driverPending']].filter(function (x) { return (x[2] === '' && x[3] !== 'review' && x[3] !== 'unpaid') || x[1] || x[0] === 'المبيعات النقدية' || x[0] === 'الرصيد الافتتاحي' })
  }
  // the movements behind one figure, in a small window over the shift-close screen
  function showSource(title, list) {
    var old = document.querySelector('.pos-src-pop'); if (old) old.remove()
    var f = function (v) { return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) }
    var esc2 = function (t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
    var box = document.createElement('div')
    box.className = 'pos-src-pop'
    box.innerHTML = '<div class="pos-src-card" dir="rtl"><div class="pos-src-head"><b>' + esc2(title) + '</b><button type="button" data-x>✕</button></div>' +
      (list && list.length ? '<table>' + list.map(function (x) { return '<tr><td>' + esc2(x.label) + '</td><td class="n">' + f(x.amount) + '</td></tr>' }).join('') +
        '<tr class="t"><td>الإجمالي (' + list.length + ')</td><td class="n">' + f(list.reduce(function (a, x) { return a + (Number(x.amount) || 0) }, 0)) + '</td></tr></table>' : '<p>لا توجد حركات.</p>') +
      (title === REVIEW ? '<p class="pos-src-note">مبالغ مدفوعة سُجّلت بدون طريقة دفع (بيانات قديمة). لم تُحسب نقدية ولم تدخل الدرج — راجعها وعدّل طريقة الدفع من الفاتورة.</p>' : '') + '</div>'
    box.addEventListener('click', function (e) { if (e.target === box || e.target.hasAttribute('data-x')) box.remove() })
    document.body.appendChild(box)
  }
  window.__posDrawerRows = function (j, d) {
    if (!d) return []
    var f = function (v) { return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) }
    return drawerLines(d).map(function (x, i) {
      var warn = x[3] === 'review'
      return j.jsxs('button', { type: 'button', title: 'اضغط لعرض مصدر المبلغ', onClick: function () { showSource(x[0], (d.src && d.src[x[3]]) || []) },
        className: 'pos-src-row w-full flex justify-between text-xs' + (x[2] === '' && !warn ? ' opacity-70' : '') + (warn ? ' pos-src-warn' : ''),
        children: [j.jsx('span', { className: 'text-muted-foreground', children: (x[2] ? x[2] + ' ' : '') + x[0] }), j.jsx('span', { className: 'font-bold ' + (x[2] === '−' ? 'text-destructive' : 'text-foreground'), children: f(x[1]) })] }, 'drw' + i)
    }).concat(d.driverRecorded ? [j.jsx('p', { className: 'text-[11px] text-muted-foreground', children: 'رسوم توصيل ' + f(d.driverRecorded) + ' مسجلة كمصروف بالفعل — لم تُخصم مرتين' }, 'drw-rec')] : [])
      .concat([j.jsx('p', { className: 'text-[11px] text-muted-foreground', children: 'اضغط على أي مبلغ لعرض الفواتير والحركات التي كوّنته' }, 'drw-hint'), j.jsx('div', { className: 'border-t border-border my-1' }, 'drw-line')])
  }
  function drawerReport(d, head, box, f) {
    if (!d) return []
    var out = [head('حساب الدرج النقدي'), box(drawerLines(d).map(function (x) { return [(x[2] ? x[2] + ' ' : '') + x[0], f(x[1])] }).concat([['= النقدية المتوقعة في الدرج', f(d.expected)]]))]
    // delivery: the total of the delivery service only (no driver names or per-driver dues on the shift report)
    if (d.deliveryService) out.push(head('خدمة التوصيل'), box([['إجمالي خدمة التوصيل', f(d.deliveryService)]].concat(d.restaurantFeeShare ? [['منها حصة المطعم', f(d.restaurantFeeShare)]] : [])))
    // the printed shift report shows refunds as one amount only (no per-refund lines)
    var review = d.src ? d.src.review.filter(function (x) { return !/^مرتجع/.test(x.label) }) : []
    if (review.length) out.push(head(REVIEW), box(review.map(function (x) { return [x.label, f(x.amount)] })))
    return out
  }

  // ───────── Reservations: the full screen (reservations.html) and alerts on every screen ─────────
  function routeReservations() {
    if (location.pathname === '/reservations' && !/old=1/.test(location.search)) location.replace('/reservations.html')
  }
  // a reservation near its time (lead minutes, set on the reservations screen) or at its time shows a box that
  // stays until it is acknowledged; each stage alerts once per reservation
  var resAlerted = {}
  try { resAlerted = JSON.parse(localStorage.getItem('res_alerted') || '{}') } catch (e) {}
  function beep() {
    try { var a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = 0.15; o.start(); setTimeout(function () { o.stop(); a.close() }, 450) } catch (e) {}
  }
  function showResAlert(r, stage, m) {
    if (document.querySelector('.pos-res-alert')) return false
    var types = { dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }
    var box = document.createElement('div')
    box.className = 'pos-res-alert' + (stage === 'due' ? ' due' : '')
    var esc2 = function (t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
    box.innerHTML = '<b>' + (stage === 'due' ? '⏰ حان موعد حجز' : '🔔 حجز بعد ' + m + ' دقيقة') + ' — ' + esc2(types[r.type || 'dine_in']) + '</b>' +
      '<p>' + esc2(r.customer_name || '') + (r.customer_phone ? ' • ' + esc2(r.customer_phone) : '') + ' — الساعة ' + esc2(r.time || '') + (r.table_number ? ' — طاولة ' + esc2(r.table_number) : '') + '</p>' +
      (r.notes ? '<p>' + esc2(r.notes) + '</p>' : '') +
      '<div><button style="background:#05a4fa;color:#fff" data-a="open">فتح الحجوزات</button><button style="background:#e5e7eb;color:#111" data-a="ok">حسناً</button></div>'
    box.addEventListener('click', function (e) {
      var a = e.target && e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return
      box.remove(); if (a === 'open') location.href = '/reservations.html'
    })
    document.body.appendChild(box); beep()
    return true
  }
  function checkReservations() {
    if (!localStorage.getItem('base44_access_token') || !sessionStorage.getItem('elfares_staff')) return
    var today = new Date(), d = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0')
    api('GET', 'Reservation?limit=1000&q=' + encodeURIComponent(JSON.stringify({ date: d }))).then(function (list) {
      var lead = Number(localStorage.getItem('res_alert_lead')) || 30
      ;(list || []).filter(function (r) { return !r.status || r.status === 'pending' || r.status === 'confirmed' }).some(function (r) {
        var m = Math.round((new Date(r.date + 'T' + (r.time || '00:00')) - Date.now()) / 60000)
        var stage = m <= 0 && m > -60 ? 'due' : m > 0 && m <= lead ? 'near' : ''
        var key = r.id + ':' + stage + ':' + r.date + r.time
        if (!stage || resAlerted[key]) return false
        if (showResAlert(r, stage, m)) { resAlerted[key] = Date.now(); try { localStorage.setItem('res_alerted', JSON.stringify(resAlerted)) } catch (e) {} return true }
        return false
      })
    }).catch(function () {})
  }
  setTimeout(checkReservations, 5000); setInterval(checkReservations, 60000)

  // Instalments due today or overdue (accounts screen): one box a day for people allowed to see accounts
  function checkInstallments() {
    if (!localStorage.getItem('base44_access_token') || !staffCan('accounts') || document.querySelector('.pos-res-alert') || /accounts\.html/.test(location.pathname)) return
    var now = new Date(), d = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0')
    if (localStorage.getItem('inst_alerted') === d) return
    api('GET', 'Installment?limit=100000&q=' + encodeURIComponent(JSON.stringify({ paid: false }))).then(function (list) {
      var due = (list || []).filter(function (i) { return i.due_date && i.due_date <= d })
      if (!due.length || document.querySelector('.pos-res-alert')) return
      var late = due.filter(function (i) { return i.due_date < d }).length, sum = due.reduce(function (a, i) { return a + nz(i.amount) }, 0)
      var box = document.createElement('div')
      box.className = 'pos-res-alert due'
      box.innerHTML = '<b>💰 أقساط مستحقة: ' + due.length + (late ? ' (منها ' + late + ' متأخرة)' : '') + '</b><p>الإجمالي ' + sum.toFixed(2) + '</p>' +
        '<div><button style="background:#05a4fa;color:#fff" data-a="open">عرض الأقساط</button><button style="background:#e5e7eb;color:#111" data-a="ok">حسناً</button></div>'
      box.addEventListener('click', function (e) {
        var a = e.target && e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return
        box.remove(); localStorage.setItem('inst_alerted', d); if (a === 'open') location.href = '/accounts.html?tab=due'
      })
      document.body.appendChild(box); beep()
    }).catch(function () {})
  }
  setTimeout(checkInstallments, 9000); setInterval(checkInstallments, 300000)

  // ───────── Tables screen: each table drawn as a table with chairs, coloured by its state ─────────
  // available (green) • occupied (red) • reserved (blue: marked reserved, or a dine-in reservation within the hour)
  // • ready / open bill (amber: its open order is ready, or a check was printed). Tiles refresh every 15 s.
  var tblOrders = {}, tblRes = {}, tblAt = 0
  function loadTableInfo() {
    if (Date.now() - tblAt < 10000 || !localStorage.getItem('base44_access_token')) return
    tblAt = Date.now()
    var d = new Date(), day = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    Promise.all([
      api('GET', 'Order?limit=1000&fields=id,table_id,status,total,is_held,guest_check_printed,captain_name&q=' + encodeURIComponent(JSON.stringify({ type: 'dine_in', status: { $in: ['new', 'in_kitchen', 'preparing', 'ready', 'held'] } }))).catch(function () { return [] }),
      api('GET', 'Reservation?limit=1000&q=' + encodeURIComponent(JSON.stringify({ date: day }))).catch(function () { return [] })
    ]).then(function (r) {
      tblOrders = {}; r[0].forEach(function (o) { if (o.table_id) (tblOrders[o.table_id] = tblOrders[o.table_id] || []).push(o) })
      tblRes = {}; r[1].forEach(function (x) {
        if ((x.type || 'dine_in') !== 'dine_in' || !x.table_id || !(x.status === 'pending' || x.status === 'confirmed' || !x.status)) return
        var m = (new Date(x.date + 'T' + (x.time || '00:00')) - Date.now()) / 60000
        if (m > -30 && m <= 60 && (!tblRes[x.table_id] || tblRes[x.table_id].time > x.time)) tblRes[x.table_id] = x
      })
      refreshTableTiles()
    })
  }
  var TSTATE = {
    available: { c: '#22c55e', l: 'متاحة' }, occupied: { c: '#ef4444', l: 'مشغولة' }, reserved: { c: '#3b82f6', l: 'محجوزة' },
    ready: { c: '#f59e0b', l: 'جاهزة / حساب مفتوح' }, cleaning: { c: '#94a3b8', l: 'تنظيف' }
  }
  window.__posTableState = function (t) {
    var orders = tblOrders[t.id] || [], res = tblRes[t.id]
    var key = t.status === 'cleaning' ? 'cleaning' : t.status === 'occupied' || orders.length ? 'occupied' : t.status === 'reserved' || res ? 'reserved' : 'available'
    if (key === 'occupied' && (t.status === 'waiting_bill' || orders.some(function (o) { return o.status === 'ready' || o.guest_check_printed }))) key = 'ready'
    var total = orders.reduce(function (a, o) { return a + (Number(o.total) || 0) }, 0)
    return { key: key, label: TSTATE[key].l, color: TSTATE[key].c, total: total, res: res }
  }
  function escT(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  window.__posTableTile = function (t) {
    loadTableInfo()
    var st = window.__posTableState(t), c = st.color, seats = Math.min(Number(t.chairs || t.capacity) || 4, 8)
    var chairs = ''
    for (var i = 0; i < seats; i++) {
      var a = (i / seats) * Math.PI * 2 - Math.PI / 2, x = 60 + Math.cos(a) * 46, y = 60 + Math.sin(a) * 46
      chairs += '<rect x="' + (x - 9).toFixed(1) + '" y="' + (y - 9).toFixed(1) + '" width="18" height="18" rx="5" fill="' + c + '" opacity=".55" transform="rotate(' + (a * 180 / Math.PI + 90).toFixed(0) + ' ' + x.toFixed(1) + ' ' + y.toFixed(1) + ')"/>'
    }
    var shape = t.shape === 'square' || t.shape === 'rectangle'
      ? '<rect x="27" y="27" width="66" height="66" rx="12" fill="' + c + '" stroke="#fff" stroke-width="3"/>'
      : '<circle cx="60" cy="60" r="34" fill="' + c + '" stroke="#fff" stroke-width="3"/>'
    var extra = st.key === 'occupied' || st.key === 'ready' ? (st.total ? (Math.round(st.total * 100) / 100) + ' ج.م' : '') + (t.captain_name ? ' • ' + t.captain_name : '')
      : st.key === 'reserved' && st.res ? (st.res.time + ' • ' + (st.res.customer_name || '')) : ''
    return '<svg viewBox="0 0 120 120" width="104" height="104" aria-hidden="true">' + chairs + shape +
      '<text x="60" y="68" text-anchor="middle" font-size="26" font-weight="800" fill="#fff" font-family="Cairo,Tahoma">' + escT(t.number) + '</text></svg>' +
      '<span class="pos-table-state" style="background:' + c + '">' + escT(st.label) + '</span>' + (extra ? '<span class="pos-table-extra">' + escT(extra) + '</span>' : '')
  }
  function refreshTableTiles() {
    var tiles = document.querySelectorAll('.pos-table-tile[data-table]')
    for (var i = 0; i < tiles.length; i++) {
      try { var t = JSON.parse(tiles[i].getAttribute('data-table')); var html = window.__posTableTile(t); if (tiles[i].innerHTML !== html) tiles[i].innerHTML = html } catch (e) {}
    }
  }
  setInterval(function () { if (document.querySelector('.pos-table-tile')) { tblAt = 0; loadTableInfo() } }, 15000)

  // ───────── Captains (waiters — not system users; captains.html) ─────────
  // Captain = { name, phone, notes, active, table_ids: [] }  — table_ids empty means "no fixed table".
  // A table opened for service gets its fixed captain; "تغيير كابتن" picks any active captain; every dine-in
  // order is stamped with the captain of its table when it is saved, so the captain's account is exact.
  var captains = [], tableCaptain = {}, capAt = 0
  try { captains = JSON.parse(localStorage.getItem('captains_cache') || '[]') } catch (e) {}
  function loadCaptains() {
    if (Date.now() - capAt < 10000 || !localStorage.getItem('base44_access_token')) return
    capAt = Date.now()
    Promise.all([api('GET', 'Captain?limit=1000').catch(function () { return captains }), api('GET', 'Table?limit=1000&fields=id,captain_name').catch(function () { return [] })]).then(function (r) {
      captains = r[0] || []
      try { localStorage.setItem('captains_cache', JSON.stringify(captains)) } catch (e) {}
      tableCaptain = {}; r[1].forEach(function (t) { if (t.captain_name) tableCaptain[t.id] = t.captain_name })
    })
  }
  loadCaptains(); setInterval(loadCaptains, 15000)
  function activeCaptains() { return captains.filter(function (c) { return c.active !== false }) }
  function fixedCaptain(tableId) { var c = activeCaptains().filter(function (x) { return (x.table_ids || []).indexOf(tableId) >= 0 })[0]; return c ? c.name : '' }
  window.__posCaptainFor = function (tableId) { return fixedCaptain(tableId) }
  window.__posStampCaptain = function (order) {
    try {
      if (!order || order.type !== 'dine_in' || !order.table_id || order.captain_name) return order
      var names = activeCaptains().map(function (c) { return c.name })
      var onTable = tableCaptain[order.table_id]
      var name = onTable && names.indexOf(onTable) >= 0 ? onTable : fixedCaptain(order.table_id)
      return name ? Object.assign({}, order, { captain_name: name }) : order
    } catch (e) { return order }
  }
  // "تغيير كابتن" on a table: choose from the active captains (big buttons)
  window.__posPickCaptain = function (current) {
    return new Promise(function (resolve) {
      var list = activeCaptains()
      if (!list.length) { alert('لا يوجد كباتن مسجلين — أضفهم من شاشة "حساب الكابتن" في الصالات والطاولات.'); resolve(null); return }
      var wrap = document.createElement('div')
      wrap.className = 'pos-cap-pick'
      wrap.innerHTML = '<div class="pos-cap-box"><b>اختر الكابتن</b><div class="pos-cap-grid">' + list.map(function (c, i) {
        return '<button data-i="' + i + '"' + (c.name === current ? ' class="on"' : '') + '>' + escT(c.name) + '</button>'
      }).join('') + '</div><button class="pos-cap-cancel" data-i="-1">إلغاء</button></div>'
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('button'); if (!b) return
        e.stopPropagation(); var i = +b.getAttribute('data-i'); wrap.remove(); resolve(i >= 0 ? list[i].name : null)
      })
      document.body.appendChild(wrap)
    })
  }
  window.__posSetCaptain = function (table, name) {
    tableCaptain[table.id] = name
    var q = encodeURIComponent(JSON.stringify({ table_id: table.id, status: { $in: ['new', 'in_kitchen', 'preparing', 'ready', 'held'] } }))
    return api('PUT', 'Table/' + table.id, { captain_name: name }).then(function () { return api('GET', 'Order?q=' + q) })
      .then(function (orders) { return Promise.all((orders || []).map(function (o) { return api('PUT', 'Order/' + o.id, { captain_name: name }) })) })
  }
  // tables screen: the "حساب الكابتن" button at the top
  function placeCaptainButton() {
    if (location.pathname !== '/halls' || document.querySelector('.pos-captain-btn') || !staffCan('captains')) return
    var main = document.querySelector('main') || document.body
    if (!main) return
    var tabs = [].slice.call(main.querySelectorAll('button')).filter(function (b) { return /الصالات$/.test((b.textContent || '').trim()) })[0]
    if (!tabs || !tabs.parentNode) return
    var a = document.createElement('a')
    a.className = 'pos-captain-btn'
    a.href = '/captains.html'
    a.textContent = '🧑‍🍳 حساب الكابتن'
    tabs.parentNode.insertBefore(a, tabs.parentNode.firstChild)
  }

  // ───────── Service and tax by order type (settings page /extra-settings.html) ─────────
  // AppSettings "svc_tax_by_type" = { dine_in|takeaway|delivery: { service:{on,rate,base}, tax:{on,rate,base} } }
  // base: "after_discount" (default), "before_discount", and for tax also "with_service" (tax on items + service).
  // Without that setting the app keeps its single tax / service rate for every order type, exactly as before.
  // kept in localStorage too, so the cashier screen has it from its very first draw
  var svcCfg = null
  try { svcCfg = JSON.parse(localStorage.getItem('svc_tax_cache') || 'null') } catch (e) {}
  function loadSvcCfg() {
    api('GET', 'AppSettings?q=' + encodeURIComponent(JSON.stringify({ key: 'svc_tax_by_type' }))).then(function (l) {
      var next = null
      try { next = l && l[0] && l[0].value ? (typeof l[0].value === 'string' ? JSON.parse(l[0].value) : l[0].value) : null } catch (e) { next = null }
      svcCfg = next   // an open cart picks it up at its next change
      try { localStorage.setItem('svc_tax_cache', JSON.stringify(next)) } catch (e) {}
    }).catch(function () {})
  }
  loadSvcCfg(); setInterval(loadSvcCfg, 15000); window.addEventListener('focus', loadSvcCfg)
  window.addEventListener('pos-data-changed', function (e) {
    try { if ((e.detail || []).some(function (x) { return /AppSettings/.test(JSON.stringify(x).slice(0, 300)) })) loadSvcCfg() } catch (err) {}
  })
  // ───────── Sale receipt type (normal / short) and the unpaid "شيك حساب" ─────────
  var receiptStyle = localStorage.getItem('receipt_style_cache') === 'short' ? 'short' : 'normal'
  function loadReceiptStyle() {
    api('GET', 'AppSettings?q=' + encodeURIComponent(JSON.stringify({ key: 'receipt_style' }))).then(function (l) {
      receiptStyle = l && l[0] && l[0].value === 'short' ? 'short' : 'normal'
      try { localStorage.setItem('receipt_style_cache', receiptStyle) } catch (e) {}
    }).catch(function () {})
  }
  loadReceiptStyle(); setInterval(loadReceiptStyle, 15000); window.addEventListener('focus', loadReceiptStyle)
  window.__posReceiptStyle = function (blocks, order, cfg, info, n) {
    try {
      blocks = blocks.filter(Boolean)
      var at = blocks.findIndex(function (b) { return b.t === 'bar' && b.k === 'رقم الفاتورة' })
      if (at < 0) return blocks
      if (order && order.__check) {
        // the same blocks as the dine-in invoice; titled "شيك حساب", no payment lines, clearly not paid
        var out = blocks.slice()
        out.splice(at, 0, { t: 'banner', text: 'شيك حساب', size: n.base + 6 })
        if (!order.invoice_number) out[at + 1] = { t: 'bar', k: 'رقم الطلب', v: String(order.order_number || order.shift_order_number || '') }
        var due = out.findIndex(function (b) { return b.t === 'bar' && b.k === 'المطلوب' })
        if (due >= 0 && out[due + 1] && out[due + 1].t === 'rows') {
          out[due + 1] = { t: 'rows', rows: [['حالة الحساب', 'غير مدفوع'], order.notes ? ['ملاحظات', order.notes] : null].filter(Boolean) }
        }
        var thanks = out.length - 1
        out.splice(thanks, 0, { t: 'text', text: '*** شيك حساب — لم يتم الدفع بعد ***', size: n.base + 1, bold: true, align: 'center' }, { t: 'text', text: 'هذا ليس إيصال دفع', size: n.small || n.base, align: 'center' })
        return out
      }
      if (receiptStyle !== 'short') return blocks
      // short receipt: a separate compact design (the normal receipt above is untouched)
      var o = order || {}, num = function (v) { return Number(v) || 0 }, f = function (v) { return num(v).toFixed(2) }
      var d = new Date(o.created_date || Date.now())
      var types = { dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }
      var head = [String(o.order_number || o.shift_order_number || ''), types[o.type] || '', o.type === 'dine_in' && o.table_number ? 'طاولة ' + o.table_number : ''].filter(Boolean).join(' • ')
      var lines = []
      ;(o.items || []).forEach(function (l) {
        lines.push([num(l.quantity) + '× ' + l.name, f(l.total)])
        if (l.add_ons && l.add_ons.length) lines.push(['  + ' + l.add_ons.map(function (a) { return a.name }).join('، '), ''])
      })
      var pays = (o.mixed_payments || []).filter(function (p) { return num(p.amount) > 0 }).map(function (p) { return p.method_name }).join(' + ') || o.payment_method_name || ''
      var extras = [num(o.discount) > 0 ? ['خصم', '- ' + f(o.discount)] : null, num(o.service) > 0 ? ['خدمة', f(o.service)] : null, num(o.tax) > 0 ? ['ضريبة', f(o.tax)] : null, num(o.delivery_fee) > 0 ? ['توصيل', f(o.delivery_fee)] : null].filter(Boolean)
      return blocks.slice(0, at).concat([
        { t: 'bar', k: 'فاتورة ' + String(o.invoice_number || o.order_number || ''), v: d.toLocaleDateString('ar-EG') + ' ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) },
        head ? { t: 'text', text: head, size: n.base, bold: true, align: 'center' } : null,
        o.customer_name && o.type !== 'dine_in' ? { t: 'text', text: 'العميل: ' + o.customer_name, size: n.base, align: 'center' } : null,
        { t: 'dash' },
        { t: 'rows', rows: lines },
        { t: 'dash' },
        extras.length ? { t: 'rows', rows: extras } : null,
        { t: 'bar', k: 'الإجمالي', v: f(o.total) },
        pays ? { t: 'text', text: 'الدفع: ' + pays, size: n.small || n.base, align: 'center' } : null,
        { t: 'text', text: 'شكراً لزيارتكم', size: n.small || n.base, align: 'center' }
      ]).filter(Boolean)
    } catch (e) { console.error('receipt style:', e); return blocks }
  }

  window.__posSvcTax = function (type, after, before, taxRate, svcRate) {
    var c = svcCfg && type && svcCfg[type]
    if (!c) return null
    var r2 = function (v) { return Math.round(v * 100) / 100 }
    var s = c.service || {}, t = c.tax || {}
    var sRate = s.on ? nz(s.rate) : 0, tRate = t.on ? nz(t.rate) : 0
    var service = r2((s.base === 'before_discount' ? nz(before) : nz(after)) * sRate / 100)
    var taxBase = t.base === 'before_discount' ? nz(before) : t.base === 'with_service' ? nz(after) + service : nz(after)
    return { service: service, tax: r2(taxBase * tRate / 100), serviceRate: sRate, taxRate: tRate }
  }

  // ───────── Shift report: every figure of the shift (services, discounts, tax, types, payments, expenses) ─────────
  var TYPE_NAMES = { dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }
  window.__posShiftExtra = function (shift, r, o, fmt) {
    try {
      var f = typeof fmt === 'function' ? fmt : function (v) { return money(v).toFixed(2) }
      var orders = (r && r.shiftOrders) || [], num = function (v) { return Number(v) || 0 }
      var itemsTotal = 0, invoiceDisc = 0, lineDisc = 0, autoDisc = 0, service = 0, tax = 0, delivery = 0, net = 0, edited = 0
      var types = {}, pays = {}
      orders.forEach(function (ord) {
        var lines = ord.items || []
        var sub = ord.subtotal != null ? num(ord.subtotal) : lines.reduce(function (a, l) { return a + num(l.total) }, 0)
        itemsTotal += sub; invoiceDisc += num(ord.discount); service += num(ord.service); tax += num(ord.tax); delivery += num(ord.delivery_fee); net += num(ord.total)
        if (ord.edited) edited++
        lines.forEach(function (l) { lineDisc += num(l.discount); autoDisc += num(l.auto_discount_amount) * num(l.quantity) })
        var t = TYPE_NAMES[ord.type] || ord.type || 'أخرى'
        types[t] = types[t] || { n: 0, v: 0 }; types[t].n++; types[t].v += num(ord.total)
        // by the real method (looked up by id when the name is missing); open orders and old ones without a method are named as such
        salePartsOf(ord).forEach(function (p) { pays[p.name] = (pays[p.name] || 0) + p.amount })
      })
      var discTotal = invoiceDisc + lineDisc + autoDisc
      var head = function (text) { return { t: 'text', text: text, size: o.base + 2, bold: true, align: 'center' } }
      var box = function (rows) { return { t: 'box', rows: rows.filter(Boolean), size: o.base + 1 } }
      var out = [
        head('تفاصيل المبيعات'),
        box([
          ['إجمالي الأصناف', f(itemsTotal)],
          invoiceDisc > 0 ? ['خصم الفواتير', '- ' + f(invoiceDisc)] : null,
          lineDisc > 0 ? ['خصم الأصناف', '- ' + f(lineDisc)] : null,
          autoDisc > 0 ? ['خصومات تلقائية', '- ' + f(autoDisc)] : null,
          ['إجمالي الخصومات', f(discTotal)],
          ['الخدمة', f(service)],
          tax > 0 ? ['إجمالي الضريبة', f(tax)] : null,
          delivery > 0 ? ['رسوم التوصيل', f(delivery)] : null,
          ['صافي المبيعات', f(net)],
          edited > 0 ? ['فواتير معدّلة', String(edited)] : null
        ]),
        head('حسب نوع الطلب'),
        box(Object.keys(types).map(function (k) { return [k + ' (' + types[k].n + ')', f(types[k].v)] })),
        head('حسب طريقة الدفع'),
        box(Object.keys(pays).map(function (k) { return [k, f(pays[k])] }))
      ]
      var exps = (r && r.expensesList) || []
      if (exps.length) {
        out.push(head('المصروفات (' + exps.length + ')'))
        out.push(box(exps.map(function (x) { return [[x.expense_type, x.description].filter(Boolean).join(' - ') || 'مصروف', f(x.amount)] }).concat([['إجمالي المصروفات', f(exps.reduce(function (a, x) { return a + num(x.amount) }, 0))]])))
      }
      var sr = shift && shiftRefunds[shift.id]
      if (num(r && r.refunds) > 0 || (sr && sr.list.length)) {
        out.push(head('المرتجعات'))
        out.push(box([['إجمالي المرتجعات', f(sr ? sr.list.reduce(function (a, x) { return a + num(x.total_amount) }, 0) : r.refunds)]]))
      }
      var purRows = window.__posShiftPurchaseRows(shift, f)
      if (purRows) { out.push(head('المشتريات')); out.push(box(purRows)) }
      if (sr && (sr.accIn || sr.accOut)) {
        out.push(head('حسابات العملاء والموردين (نقدي)'))
        out.push(box([['تحصيل من العملاء', f(sr.accIn)], ['سداد للموردين', f(sr.accOut)]]))
      }
      out = out.concat(drawerReport(r && r.drawer, head, box, f))
      return out
    } catch (e) { console.error('shift report extra:', e); return [] }
  }

  // ───────── Add windows stay open: after "إضافة/حفظ" a new empty window opens again until it is cancelled ─────────
  // The app closes an add window once the record is saved. When a window that was opened by an "add / new"
  // button closes right after its save button (and not by إلغاء, × or Esc), the same button is pressed again,
  // so the next entry starts at once on an empty form.
  var ADD_OPENER = /إضافة|اضافة|جديد|جديدة|تسجيل|^\+/
  // (the payment window is "الدفع"; "إضافة طريقة دفع" is still an add window)
  var NOT_REOPEN = /تعديل|^الدفع|^دفع|شاشة الدفع|إتمام الدفع|إغلاق|فتح|حذف|تأكيد|استرجاع|مرتجع|نقل|دمج|طباعة|معاينة|بدء|تسوية|استعادة|كلمة|دخول|تحويل/
  var SAVE_BTN = /حفظ|إضافة|اضافة|تسجيل|إنشاء|save/i
  var CANCEL_BTN = /^(إلغاء|الغاء|إغلاق|رجوع|×|✕|لا)$/
  var lastOpener = null, lastOpenerAt = 0, addWin = null
  function modalOf(el) { return el && el.closest ? el.closest('div.fixed.inset-0, [role="dialog"]') : null }
  function btnText(b) { return (b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim() }
  window.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null
    if (!b) return
    var m = modalOf(b)
    if (!m) { lastOpener = b; lastOpenerAt = Date.now(); return }
    if (addWin && addWin.el === m) {
      var t = btnText(b)
      if (CANCEL_BTN.test(t) || (!t && b.querySelector('svg'))) addWin.cancel = true
      else if (b.type === 'submit' || SAVE_BTN.test(t)) addWin.saved = Date.now()
    }
  }, true)
  window.addEventListener('submit', function (e) { if (addWin && addWin.el.contains(e.target)) addWin.saved = Date.now() }, true)
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && addWin) addWin.cancel = true }, true)
  function watchAddWindows() {
    if (addWin && !addWin.el.isConnected) {
      var w = addWin; addWin = null
      if (w.saved && !w.cancel && Date.now() - w.saved < 8000 && location.pathname === w.path) {
        setTimeout(function () {
          if (modalOf(document.activeElement) || document.querySelector('div.fixed.inset-0 h2, [role="dialog"]')) return
          var b = w.opener && w.opener.isConnected ? w.opener : [].slice.call(document.querySelectorAll('button')).filter(function (x) { return !modalOf(x) && btnText(x) === w.openerText })[0]
          if (b && !b.disabled) b.click()
        }, 200)
      }
    }
    if (addWin || !lastOpener || Date.now() - lastOpenerAt > 1500) return
    var wins = document.querySelectorAll('div.fixed.inset-0, [role="dialog"]')
    for (var i = wins.length - 1; i >= 0; i--) {
      var el = wins[i]
      if (el.classList.contains('lg:hidden')) continue
      var title = el.querySelector('h1, h2, h3')
      var titleText = title ? btnText(title) : ''
      var openerText = btnText(lastOpener)
      if (!titleText) continue
      if (NOT_REOPEN.test(titleText) || NOT_REOPEN.test(openerText)) { lastOpener = null; return }
      if (!(ADD_OPENER.test(openerText) || ADD_OPENER.test(titleText))) { lastOpener = null; return }
      addWin = { el: el, opener: lastOpener, openerText: openerText, path: location.pathname, saved: 0, cancel: false }
      lastOpener = null
      return
    }
  }

  // ───────── Windows (add / edit / payment …) stay open until their × or a button closes them ─────────
  // Every window in the app sits on a full-screen dimmed layer ("fixed inset-0") that closed it on a click
  // outside. A click that lands on that layer itself is stopped here, before the app sees it.
  // The phone menu overlay (lg:hidden) still closes on tap.
  function isBackdrop(el) {
    if (!el || el.nodeType !== 1 || !el.classList) return false
    var cl = el.classList
    return cl.contains('fixed') && cl.contains('inset-0') && !cl.contains('lg:hidden') && el.children.length > 0 || (el.getAttribute('data-state') === 'open' && cl.contains('fixed') && cl.contains('inset-0'))
  }
  ;['pointerdown', 'mousedown', 'click'].forEach(function (type) {
    window.addEventListener(type, function (e) { if (isBackdrop(e.target)) e.stopPropagation() }, true)
  })

  // ───────── Delivery: running order alert, cash by default, drivers (assign several / switch) ─────────
  var DL_ACTIVE = ['new', 'in_kitchen', 'preparing', 'ready', 'out_for_delivery']
  function digitsOf(p) { return String(p || '').replace(/\D/g, '') }
  function samePhone(a, b) {
    a = digitsOf(a); b = digitsOf(b)
    if (a.length < 7 || b.length < 7) return false
    return a === b || a.slice(-10) === b.slice(-10)
  }
  function dlStage(o) {
    if (o.status === 'out_for_delivery') return 'خرج للتوصيل'
    var s = o.status === 'ready' ? 'جاهز' : 'قيد التجهيز'
    return o.delivery_driver_id ? s + ' — تم إسناده لطيار' : s
  }
  function fmtMoney(v) { return money(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) }
  function dlOrderHtml(o) {
    var items = (o.items || []).map(function (it) {
      var name = it.name || ''
      if (it.size_name && name.indexOf('(' + it.size_name + ')') < 0) name += ' (' + it.size_name + ')'
      return '<tr><td>' + escH(name) + (it.add_ons && it.add_ons.length ? '<div class="pos-dl-mod">+ ' + escH(it.add_ons.map(function (a) { return a.name }).join('، ')) + '</div>' : '') + '</td><td>' + escH(it.quantity) + '</td><td>' + fmtMoney(it.total != null ? it.total : (it.price || 0) * (it.quantity || 0)) + '</td></tr>'
    }).join('')
    return '<div class="pos-dl-order"><div class="pos-dl-head"><b>طلب رقم ' + escH(o.shift_order_number || o.order_number || '') + '</b>' + (o.invoice_number ? '<span>فاتورة ' + escH(o.invoice_number) + '</span>' : '') + '<span class="pos-dl-stage">' + escH(dlStage(o)) + '</span></div>' +
      '<div class="pos-dl-meta"><span>الطيار: <b>' + escH(o.delivery_driver_name || 'لم يُحدَّد بعد') + '</b></span><span>الوقت: ' + escH(o.created_date ? new Date(o.created_date).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : '') + '</span></div>' +
      '<table class="pos-dl-items"><thead><tr><th>الصنف</th><th>الكمية</th><th>القيمة</th></tr></thead><tbody>' + (items || '<tr><td colspan="3">—</td></tr>') + '</tbody></table>' +
      (o.delivery_fee ? '<div class="pos-dl-row"><span>رسوم التوصيل</span><span>' + fmtMoney(o.delivery_fee) + '</span></div>' : '') +
      '<div class="pos-dl-row pos-dl-total"><span>الإجمالي</span><span>' + fmtMoney(o.total) + '</span></div>' +
      '<div class="pos-dl-row"><span>طريقة الدفع</span><span>' + escH(o.payment_method_name || 'نقدي') + '</span></div></div>'
  }
  function askYesNo(text, yes, no) {
    return new Promise(function (resolve) {
      var w = smallModal('<p class="pos-dl-q">' + escH(text) + '</p><div class="pos-mini-act"><button data-a="save">' + escH(yes || 'موافق') + '</button><button data-a="cancel">' + escH(no || 'إلغاء') + '</button></div>')
      w.classList.add('pos-dl-modal')
      setTimeout(function () { var b = w.querySelector('[data-a=save]'); b && b.focus() }, 30)
      w.addEventListener('click', function (e) {
        var a = e.target.getAttribute && e.target.getAttribute('data-a')
        if (!a && e.target !== w) return
        w.remove(); resolve(a === 'save')
      })
    })
  }
  // the phone typed in the delivery customer window: a customer with a delivery order still running is asked
  // «هذا العميل لديه طلب دليفري قائم حاليًا، هل تريد الاطلاع عليه؟» — موافق shows it, إلغاء goes on with a new order
  var dlAsked = {}, dlTimer = null
  window.__posCheckActiveDelivery = function (phone) {
    clearTimeout(dlTimer)
    var d = digitsOf(phone)
    if (d.length < 7) return
    dlTimer = setTimeout(function () {
      if (dlAsked[d] && Date.now() - dlAsked[d] < 60000) return
      dlAsked[d] = Date.now()
      var q = encodeURIComponent(JSON.stringify({ type: 'delivery', status: { $in: DL_ACTIVE } }))
      api('GET', 'Order?sort=-created_date&limit=500&q=' + q).then(function (list) {
        var mine = (list || []).filter(function (o) { return samePhone(o.customer_phone, phone) })
        if (!mine.length) { delete dlAsked[d]; return }
        askYesNo('هذا العميل لديه طلب دليفري قائم حاليًا، هل تريد الاطلاع عليه؟', 'موافق', 'إلغاء').then(function (yes) {
          if (!yes) { refocusPhone(); return }
          var w = smallModal('<h3>طلبات الدليفري القائمة — ' + escH(mine[0].customer_name || phone) + '</h3>' + mine.map(dlOrderHtml).join('') + '<div class="pos-mini-act"><button data-a="cancel">إغلاق ومتابعة طلب جديد</button></div>')
          w.classList.add('pos-dl-modal', 'pos-dl-details')
          w.addEventListener('click', function (e) { if ((e.target.getAttribute && e.target.getAttribute('data-a')) || e.target === w) { w.remove(); refocusPhone() } })
        })
      }).catch(function (e) { delete dlAsked[d]; console.error('active delivery check', e) })
    }, 350)
  }
  function refocusPhone() { setTimeout(function () { var i = document.querySelector('.pos-dl-phone'); i && i.focus() }, 30) }
  // delivery orders screen: the payment method starts on the order's own method, else cash («نقدي»)
  window.__posDefaultPay = function (order, methods) {
    methods = methods || []
    if (order && order.payment_method_id && methods.some(function (m) { return m.id === order.payment_method_id })) return order.payment_method_id
    var cash = methods.filter(function (m) { return m.type === 'cash' })
    var pick = cash.find(function (m) { return /نقد|كاش|cash/i.test(m.name || '') }) || cash[0] || methods.find(function (m) { return /نقد|كاش|cash/i.test(m.name || '') })
    return pick ? pick.id : null
  }
  // invoice numbers: a saved order keeps the number it got when it was sent to the kitchen
  window.__posInvoiceFor = function (id) {
    if (!id) return Promise.resolve(null)
    return api('GET', 'Order/' + id).then(function (o) { return (o && o.invoice_number) || null }).catch(function () { return null })
  }
  window.__posFillInvoice = function (e) {
    var id = e && (e.__order_id || e.id)
    if (!id) return Promise.resolve(e)
    return window.__posInvoiceFor(id).then(function (n) { return n ? Object.assign({}, e, { invoice_number: n }) : e })
  }
  // the registered (active) drivers to choose from
  window.__posPickDriver = function (drivers, title, exceptId) {
    return new Promise(function (resolve) {
      var list = (drivers || []).filter(function (d) { return d.id !== exceptId })
      var w = smallModal('<h3>' + escH(title || 'اختر الطيار') + '</h3>' + (list.length ? '<div class="pos-dl-drivers">' + list.map(function (d) {
        return '<button data-d="' + escH(d.id) + '"><b>' + escH(d.name) + '</b>' + (d.phone ? '<small>' + escH(d.phone) + '</small>' : '') + '</button>'
      }).join('') + '</div>' : '<p class="pos-mini-err">لا يوجد طيارين مسجلين — أضفهم من شاشة الدليفري.</p>') + '<div class="pos-mini-act"><button data-a="cancel">إلغاء</button></div>')
      w.classList.add('pos-dl-modal')
      w.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('[data-d],[data-a]')
        if (!b && e.target !== w) return
        w.remove()
        resolve(b && b.getAttribute('data-d') ? list.find(function (d) { return d.id === b.getAttribute('data-d') }) : null)
      })
    })
  }
  function toast(text, ok) {
    var t = document.createElement('div'); t.className = 'pos-mini-toast'; if (ok) t.style.background = '#16a34a'
    t.textContent = text; document.body.appendChild(t); setTimeout(function () { t.remove() }, 3500)
  }
  function driverCount(id, delta) {
    if (!id || !delta) return Promise.resolve()
    return api('GET', 'DeliveryDriver/' + id).then(function (d) {
      return api('PUT', 'DeliveryDriver/' + id, { total_orders: Math.max(0, (Number(d.total_orders) || 0) + delta) })
    }).catch(function (e) { console.error('driver counter', e) })
  }
  function nowStamp() { return new Date().toLocaleString('ar-EG') }
  // puts orders on a driver: each order keeps who assigned it and when; an order that already has a driver is only
  // moved after a confirmation (and counts as a driver switch); settled / delivered orders are left alone
  async function moveToDriver(order, driver, staff, kind, noPrint) {
    var fresh = await api('GET', 'Order/' + order.id)
    var from = fresh.delivery_driver_id ? { id: fresh.delivery_driver_id, name: fresh.delivery_driver_name || '' } : null
    var at = new Date().toISOString()
    var history = Array.isArray(fresh.driver_history) ? fresh.driver_history.slice(-20) : []
    history.push({ from_id: from ? from.id : '', from_name: from ? from.name : '', to_id: driver.id, to_name: driver.name, at: at, staff_id: (staff && staff.id) || '', staff_name: (staff && staff.name) || '', kind: kind })
    var saved = await api('PUT', 'Order/' + order.id, { delivery_driver_id: driver.id, delivery_driver_name: driver.name, driver_assigned_at: at, driver_assigned_by: (staff && staff.name) || '', driver_history: history })
    // a driver switch prints the invoice at once for the new driver (same invoice and order number)
    if (from && !noPrint && window.__posPrintInvoice) window.__posPrintInvoice(Object.assign({}, fresh, saved || {}, { delivery_driver_id: driver.id, delivery_driver_name: driver.name }), { dedupe: false })
      .then(function (r) { if (r && r.ok === false && !r.duplicate) toast('لم تُطبع فاتورة الطيار الجديد: ' + (r.error || '')) }).catch(function (e) { toast('لم تُطبع فاتورة الطيار الجديد: ' + (e.message || e)) })
    if (from) await driverCount(from.id, -1)
    await driverCount(driver.id, 1)
    var no = fresh.shift_order_number || fresh.order_number || ''
    if (from) await auditLog(staff, 'تبديل الطيار', 'طلب ' + no + ': من ' + from.name + ' إلى ' + driver.name + ' — بواسطة ' + ((staff && staff.name) || '') + ' — ' + nowStamp(), 'Order', order.id)
    else await auditLog(staff, 'توزيع طيار', 'طلب ' + no + ' → ' + driver.name + ' — بواسطة ' + ((staff && staff.name) || '') + ' — ' + nowStamp(), 'Order', order.id)
  }
  function blocked(o) {
    if (o.driver_settled) return 'تمت تسويته مع الطيار'
    if (o.status === 'delivered' || o.status === 'completed') return 'تم توصيله'
    if (o.status === 'cancelled') return 'ملغي'
    return ''
  }
  window.__posAssignDrivers = async function (orders, driver, staff) {
    staff = staff || currentStaff()
    if (!driver || !orders || !orders.length) return false
    if (!staffCan('delivery')) { toast('لا تملك صلاحية الدليفري'); return false }
    var skip = [], same = [], other = [], fresh = []
    orders.forEach(function (o) {
      var why = blocked(o)
      if (why) skip.push(o); else if (o.delivery_driver_id === driver.id) same.push(o); else if (o.delivery_driver_id) other.push(o); else fresh.push(o)
    })
    var no = function (o) { return o.shift_order_number || o.order_number }
    if (other.length) {
      var ok = await askYesNo('الطلبات ' + other.map(function (o) { return no(o) + ' (مع ' + (o.delivery_driver_name || 'طيار') + ')' }).join('، ') + ' مسندة بالفعل لطيار. نقلها إلى ' + driver.name + '؟', 'نعم، انقلها', 'لا')
      if (!ok) other = []
    }
    var todo = fresh.concat(other), done = 0, errors = []
    for (var i = 0; i < todo.length; i++) {
      try { await moveToDriver(todo[i], driver, staff, todo[i].delivery_driver_id ? 'switch' : 'assign'); done++ } catch (e) { errors.push(no(todo[i]) + ': ' + (e.message || e)) }
    }
    var notes = []
    if (same.length) notes.push(same.map(no).join('، ') + ' مع ' + driver.name + ' بالفعل')
    if (skip.length) notes.push(skip.map(function (o) { return no(o) + ' (' + blocked(o) + ')' }).join('، ') + ' لم تُنقل')
    if (errors.length) notes.push('تعذّر: ' + errors.join(' | '))
    toast((done ? 'تم توزيع ' + done + ' طلب على ' + driver.name : 'لم يتم توزيع أي طلب') + (notes.length ? ' — ' + notes.join(' — ') : ''), done > 0 && !errors.length)
    return done > 0
  }
  // «تبديل الطيار»: the order moves from one driver's list to the other's; its delivery dues follow it (they are
  // worked out from the order's driver at settlement), so nothing is counted twice
  window.__posSwitchDriver = async function (order, drivers, staff) {
    staff = staff || currentStaff()
    if (!order) return false
    if (!staffCan('delivery')) { toast('لا تملك صلاحية الدليفري'); return false }
    var fresh = await api('GET', 'Order/' + order.id).catch(function () { return order })
    if (!fresh.delivery_driver_id) { toast('هذا الطلب غير مسند لطيار — استخدم «توزيع على طيار»'); return false }
    var why = blocked(fresh)
    if (why) { toast('لا يمكن تبديل الطيار: الطلب ' + why); return false }
    var to = await window.__posPickDriver(drivers, 'تبديل الطيار — طلب ' + (fresh.shift_order_number || fresh.order_number) + ' (الحالي: ' + (fresh.delivery_driver_name || '') + ')', fresh.delivery_driver_id)
    if (!to) return false
    if (!(await askYesNo('تبديل طيار الطلب ' + (fresh.shift_order_number || fresh.order_number) + ' من ' + (fresh.delivery_driver_name || '') + ' إلى ' + to.name + '؟', 'تأكيد التبديل', 'إلغاء'))) return false
    try { await moveToDriver(fresh, to, staff, 'switch') } catch (e) { toast('تعذّر تبديل الطيار: ' + (e.message || e)); return false }
    toast('تم تبديل الطيار إلى ' + to.name, true)
    return true
  }

  // ───────── Print ports («المنافذ»): user-made printer outlets for categories and items ─────────
  // AppSettings "print_ports" = [{ id, name, printer }]. An item prints on its own port, else its category's port,
  // else the kitchen printer of the print settings. The kitchen ticket is split into one ticket per port.
  var ports = null, portsRec = null, catalog = { at: 0, products: {}, categories: {} }
  try { ports = JSON.parse(localStorage.getItem('print_ports_cache') || 'null') } catch (e) {}
  function parsePorts(v) { try { var x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x.filter(function (p) { return p && p.id && p.name }) : [] } catch (e) { return [] } }
  function loadPorts() {
    return api('GET', 'AppSettings?q=' + encodeURIComponent(JSON.stringify({ key: 'print_ports' }))).then(function (l) {
      portsRec = l && l[0] || null
      ports = parsePorts(portsRec && portsRec.value)
      try { localStorage.setItem('print_ports_cache', JSON.stringify(ports)) } catch (e) {}
      return ports
    }).catch(function () { return ports || [] })
  }
  function loadCatalog(force) {
    if (!force && Date.now() - catalog.at < 20000) return Promise.resolve(catalog)
    return Promise.all([api('GET', 'Product?limit=100000'), api('GET', 'Category?limit=100000')]).then(function (r) {
      var p = {}, c = {}
      ;(r[0] || []).forEach(function (x) { p[x.id] = x }); (r[1] || []).forEach(function (x) { c[x.id] = x })
      catalog = { at: Date.now(), products: p, categories: c }
      return catalog
    }).catch(function () { return catalog })
  }
  if (localStorage.getItem('base44_access_token')) loadPorts()
  window.addEventListener('pos-data-changed', function (e) {
    try {
      var ents = (e.detail || []).map(function (x) { return x.entity })
      if (ents.indexOf('AppSettings') >= 0) loadPorts()
      if (ents.indexOf('Product') >= 0 || ents.indexOf('Category') >= 0) catalog.at = 0
    } catch (err) {}
  })
  function portById(id) { return (ports || []).find(function (p) { return p.id === id }) || null }
  // the port select in the item and category forms
  window.__posPortField = function (t, o) {
    if (ports === null) loadPorts()
    var list = ports || [], cat = o.category && o.category.print_port_id ? portById(o.category.print_port_id) : null
    var first = o.isCategory ? 'طابعة المطبخ (الافتراضي)' : (cat ? 'حسب القسم: ' + cat.name : 'حسب القسم (طابعة المطبخ)')
    var opts = [t.jsx('option', { value: '', children: first }, '')]
    list.forEach(function (p) { opts.push(t.jsx('option', { value: p.id, children: p.name + (p.printer ? ' — ' + p.printer : '') }, p.id)) })
    if (o.value && !portById(o.value)) opts.push(t.jsx('option', { value: o.value, children: 'منفذ محذوف (يُطبع على ' + (o.isCategory ? 'طابعة المطبخ' : 'منفذ القسم') + ')' }, o.value))
    return t.jsxs('div', { className: 'pos-port-field', children: [
      t.jsx('label', { className: 'text-sm text-muted-foreground mb-1 block', children: 'منفذ الطباعة' + (o.isCategory ? ' (لكل أصناف القسم)' : '') }),
      t.jsx('select', { value: o.value || '', onChange: function (e) { o.onChange(e.target.value) }, className: 'w-full h-9 px-2 rounded-lg bg-secondary border border-border text-foreground text-sm focus:outline-none focus:border-primary', children: opts }),
      !list.length ? t.jsx('p', { className: 'text-xs text-muted-foreground mt-1', children: 'لا توجد منافذ بعد — أضفها من الإعدادات ← المنافذ' }) : null
    ] })
  }
  function portOfItem(it) {
    var p = catalog.products[it.product_id] || null
    var own = p ? p.print_port_id : it.print_port_id
    if (own && portById(own)) return own
    var cid = (p && p.category_id) || it.category_id
    var c = cid ? catalog.categories[cid] : null
    if (c && c.print_port_id && portById(c.print_port_id)) return c.print_port_id
    return ''
  }
  // kitchen ticket → one ticket per port (same order data, invoice number, table/customer on each)
  window.__posKitchenSplit = async function (e) {
    if (!e || e.__printer !== undefined) return null   // a ticket sent to a chosen printer stays whole
    if (ports === null) await loadPorts()
    if (!ports || !ports.length) return null
    await loadCatalog(false)
    var groups = {}, order = []
    function put(key, kind, it) {
      if (!groups[key]) { groups[key] = { items: [], added: [], changed: [], removed: [] }; order.push(key) }
      groups[key][kind].push(it)
    }
    var delta = e.kitchen_delta || null
    if (delta) ['added', 'changed', 'removed'].forEach(function (k) { (delta[k] || []).forEach(function (it) { put(portOfItem(it), k, it) }) })
    else (e.items || []).forEach(function (it) { put(portOfItem(it), 'items', it) })
    if (!order.length || (order.length === 1 && order[0] === '')) return null
    order.sort(function (a, b) { return a === '' ? -1 : b === '' ? 1 : 0 })
    return order.map(function (key) {
      var g = groups[key], p = key ? portById(key) : null
      var part = Object.assign({}, e, { __portSplit: 1 })
      if (delta) { part.kitchen_delta = { added: g.added, changed: g.changed, removed: g.removed }; part.items = g.added.concat(g.changed) }
      else part.items = g.items
      if (p) { part.__port = p.name; if (p.printer) part.__printer = p.printer }
      return part
    })
  }
  function systemPrinters() {
    if (window.__posListPrinters) return window.__posListPrinters().then(function (l) { return (l || []).map(function (p) { return p.name || p }).filter(Boolean) }).catch(function () { return [] })
    if (window.posApi && window.posApi.listPrinters) return window.posApi.listPrinters().then(function (l) { return (l || []).map(function (p) { return p.name }) }).catch(function () { return [] })
    return Promise.resolve([])
  }
  // Settings → «المنافذ»
  window.__posPortsPanel = function (host) {
    if (host.dataset.ready) return
    host.dataset.ready = '1'
    var canEdit = staffCan('print_settings') || staffCan('settings')
    var rows = [], printers = [], usage = {}, msg = '', seeded = false
    host.innerHTML = '<div class="pos-ports"><p>جارٍ التحميل…</p></div>'
    Promise.all([loadPorts(), systemPrinters(), loadCatalog(true), api('GET', 'AppSettings?q=' + encodeURIComponent(JSON.stringify({ key: 'print_config' }))).catch(function () { return [] })]).then(function (r) {
      rows = (r[0] || []).map(function (p) { return { id: p.id, name: p.name, printer: p.printer || '' } })
      printers = r[1] || []
      var cfg = {}; try { cfg = JSON.parse((r[3] && r[3][0] && r[3][0].value) || '{}') } catch (e) {}
      if (!rows.length) [['بار', cfg.barPrinter], ['مشويات', cfg.grillPrinter], ['بيتزا', cfg.pizzaPrinter]].forEach(function (x) { if (x[1]) { rows.push({ id: newId(), name: x[0], printer: x[1] }); seeded = true } })
      Object.keys(catalog.categories).forEach(function (k) { var c = catalog.categories[k]; if (c.print_port_id) (usage[c.print_port_id] = usage[c.print_port_id] || { c: 0, p: 0 }).c++ })
      Object.keys(catalog.products).forEach(function (k) { var p = catalog.products[k]; if (p.print_port_id) (usage[p.print_port_id] = usage[p.print_port_id] || { c: 0, p: 0 }).p++ })
      if (seeded) msg = 'أُضيفت منافذ من طابعات البار/المشويات/البيتزا القديمة — راجعها واضغط «حفظ المنافذ».'
      draw()
    })
    function newId() { return 'port_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }
    function printerSelect(i, val) {
      var list = printers.slice(); if (val && list.indexOf(val) < 0) list.unshift(val)
      return '<select data-f="printer" data-i="' + i + '"' + (canEdit ? '' : ' disabled') + '><option value="">— طابعة المطبخ الافتراضية —</option>' + list.map(function (p) { return '<option value="' + escH(p) + '"' + (p === val ? ' selected' : '') + '>' + escH(p) + '</option>' }).join('') + '</select>'
    }
    function draw() {
      host.innerHTML = '<div class="pos-ports" dir="rtl"><h2>منافذ الطباعة</h2>' +
        '<p class="pos-ports-help">كل منفذ = طابعة (مطبخ، بار، مشويات، حلويات…). اربط المنفذ بالقسم من شاشة الأقسام، أو بالصنف نفسه من شاشة الأصناف (منفذ الصنف يغلب منفذ القسم). عند إرسال الطلب للمطبخ تُطبع لكل منفذ تذكرة بأصنافه فقط، والأصناف بدون منفذ على طابعة المطبخ.</p>' +
        (canEdit ? '' : '<p class="pos-mini-err">للعرض فقط — تعديل المنافذ لمن له صلاحية إعدادات الطباعة.</p>') +
        '<table class="pos-ports-table"><thead><tr><th>اسم المنفذ</th><th>الطابعة</th><th>مستخدم في</th><th></th></tr></thead><tbody>' +
        (rows.length ? rows.map(function (r, i) {
          var u = usage[r.id] || { c: 0, p: 0 }
          return '<tr><td><input data-f="name" data-i="' + i + '" value="' + escH(r.name) + '"' + (canEdit ? '' : ' disabled') + ' placeholder="مثال: البار" /></td><td>' + printerSelect(i, r.printer) + '</td><td>' + u.c + ' قسم، ' + u.p + ' صنف</td>' +
            '<td class="pos-ports-act"><button data-a="test" data-i="' + i + '">طباعة تجربة</button>' + (canEdit ? '<button data-a="del" data-i="' + i + '" class="pos-ports-del">حذف</button>' : '') + '</td></tr>'
        }).join('') : '<tr><td colspan="4" class="pos-ports-empty">لا توجد منافذ — كل الأصناف تُطبع على طابعة المطبخ</td></tr>') +
        '</tbody></table>' +
        (canEdit ? '<div class="pos-ports-bar"><button data-a="add">+ إضافة منفذ</button><button data-a="save" class="pos-ports-save">حفظ المنافذ</button></div>' : '') +
        '<p class="pos-ports-msg">' + escH(msg) + '</p>' +
        (printers.length ? '' : '<p class="pos-ports-help">لم تظهر طابعات النظام هنا؟ تأكد أن الطابعة مُعرّفة في الويندوز ثم أعد فتح التبويب.</p>') + '</div>'
    }
    host.addEventListener('input', function (e) { var i = e.target.getAttribute('data-i'); if (i == null) return; rows[+i][e.target.getAttribute('data-f')] = e.target.value })
    host.addEventListener('change', function (e) { var i = e.target.getAttribute('data-i'); if (i == null) return; rows[+i][e.target.getAttribute('data-f')] = e.target.value })
    host.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return
      var i = +e.target.getAttribute('data-i')
      if (a === 'add') { rows.push({ id: newId(), name: '', printer: '' }); msg = ''; draw(); var ins = host.querySelectorAll('[data-f=name]'); ins[ins.length - 1] && ins[ins.length - 1].focus(); return }
      if (a === 'del') {
        var u = usage[rows[i].id]
        askYesNo('حذف المنفذ «' + (rows[i].name || '') + '»؟' + (u && (u.c || u.p) ? ' مربوط بـ ' + u.c + ' قسم و' + u.p + ' صنف — ستُطبع على منفذ القسم أو طابعة المطبخ.' : '') + ' (يُحذف نهائيًا عند الحفظ)', 'حذف', 'إلغاء').then(function (y) { if (y) { rows.splice(i, 1); msg = 'اضغط «حفظ المنافذ» لتأكيد الحذف.'; draw() } })
        return
      }
      if (a === 'test') {
        var r = rows[i]
        if (!window.__posKitchenPrint) { msg = 'الطباعة غير متاحة'; draw(); return }
        msg = 'جارٍ طباعة تجربة على ' + (r.printer || 'طابعة المطبخ') + '…'; draw()
        window.__posKitchenPrint({ __portSplit: 1, __port: r.name || 'منفذ', __printer: r.printer || undefined, type: 'takeaway', order_number: 'تجربة', items: [{ name: 'تجربة طباعة منفذ ' + (r.name || ''), quantity: 1, price: 0, total: 0 }] })
          .then(function (res) { msg = res && res.ok ? 'تمت طباعة التجربة على ' + (r.printer || 'طابعة المطبخ') : 'تعذّرت الطباعة: ' + ((res && res.error) || ''); draw() })
          .catch(function (err) { msg = 'تعذّرت الطباعة: ' + (err.message || err); draw() })
        return
      }
      if (a === 'save') {
        var names = {}, bad = ''
        rows.forEach(function (r) { r.name = String(r.name || '').trim(); if (!r.name) bad = 'اكتب اسم كل منفذ'; else if (names[r.name]) bad = 'اسم المنفذ «' + r.name + '» مكرر'; names[r.name] = 1 })
        if (bad) { msg = bad; draw(); return }
        var value = JSON.stringify(rows.map(function (r) { return { id: r.id, name: r.name, printer: r.printer || '' } }))
        e.target.disabled = true
        var req = portsRec ? api('PUT', 'AppSettings/' + portsRec.id, { value: value }) : api('POST', 'AppSettings', { key: 'print_ports', value: value, restaurant_id: restaurantId() })
        req.then(function (rec) {
          portsRec = rec; ports = parsePorts(value); seeded = false
          try { localStorage.setItem('print_ports_cache', JSON.stringify(ports)) } catch (er) {}
          auditLog(currentStaff(), 'تعديل منافذ الطباعة', rows.map(function (r) { return r.name + (r.printer ? ' → ' + r.printer : '') }).join('، ') || 'بدون منافذ', 'AppSettings', rec && rec.id)
          msg = 'تم حفظ المنافذ ✓'; draw()
        }).catch(function (err) { msg = 'تعذّر الحفظ: ' + (err.message || err); draw() })
      }
    })
  }

  // ───────── Delivery money: driver fee split, «إنهاء البون» for many orders, cash handed over by drivers ─────────
  // Each driver has «نظام احتساب خدمة التوصيل»: full (all of the fee to the driver), percent (driver % / restaurant %),
  // or fixed (a fixed restaurant amount per order, the rest to the driver). When an order leaves with its driver the
  // split is worked out on the order's own fee and kept on the order (driver_fee_share / restaurant_fee_share), so a
  // later change to the driver's settings never changes old orders.
  // Orders finished this way have cash_flow 'collect': cash paid by the customer stays with the driver until
  // «استلام النقدية» (cash_due = cash − the driver's share goes into the treasury once, the server refuses a second time).
  var DL_CASH = /نقد|كاش|cash/i
  function feeSplit(driver, fee) {
    fee = money(fee)
    var mode = (driver && driver.fee_mode) || 'full', drv = fee, rest = 0
    if (mode === 'percent') { var p = Math.min(100, Math.max(0, nz(driver.fee_driver_pct))); drv = money(fee * p / 100); rest = money(fee - drv) }
    else if (mode === 'fixed') { rest = money(Math.min(fee, Math.max(0, nz(driver.fee_restaurant_amount)))); drv = money(fee - rest) }
    else mode = 'full'
    return { mode: mode, driver: drv, restaurant: rest }
  }
  window.__posFeeSplit = feeSplit
  function feeModeText(d) {
    var m = (d && d.fee_mode) || 'full'
    if (m === 'percent') return 'نسبة: الطيار ' + nz(d.fee_driver_pct) + '% / المطعم ' + money(100 - nz(d.fee_driver_pct)) + '%'
    if (m === 'fixed') return 'مبلغ ثابت للمطعم ' + money(d.fee_restaurant_amount) + ' لكل طلب'
    return 'كامل الخدمة للطيار'
  }
  window.__posFeeModeText = feeModeText
  async function openShiftId() {
    try { var open = await api('GET', 'Shift?q=' + encodeURIComponent(JSON.stringify({ status: 'open' }))); return (open && open[0] && open[0].id) || '' } catch (e) { return '' }
  }
  var DL_OPEN = ['new', 'in_kitchen', 'preparing', 'ready']
  var dlNo = function (o) { return o.shift_order_number || o.order_number || '' }
  // «إنهاء البون»: every selected order goes to the chosen driver with the chosen payment method, one invoice each, in order
  window.__posFinishBons = async function (orders, driver, method, staff) {
    staff = staff || currentStaff()
    if (!staffCan('delivery')) { toast('لا تملك صلاحية الدليفري'); return [] }
    if (!driver || !method || !orders || !orders.length) return []
    var isCash = method.type === 'cash' || (!method.type && DL_CASH.test(method.name || ''))
    var done = [], skipped = [], errors = [], at = new Date().toISOString()
    for (var i = 0; i < orders.length; i++) {
      try {
        var fresh = await api('GET', 'Order/' + orders[i].id)
        if (DL_OPEN.indexOf(fresh.status) < 0) { skipped.push(dlNo(fresh)); continue }
        if (fresh.delivery_driver_id !== driver.id) await moveToDriver(fresh, driver, staff, fresh.delivery_driver_id ? 'switch' : 'assign', true)
        var split = feeSplit(driver, fresh.delivery_fee)
        var cash = isCash ? money(fresh.total) : 0
        var patch = { payment_method_id: method.id, payment_method_name: method.name, status: 'out_for_delivery', delivery_driver_id: driver.id, delivery_driver_name: driver.name,
          out_for_delivery_at: at, bon_finished_by: (staff && staff.name) || '', bon_finished_by_id: (staff && staff.id) || '',
          fee_mode: split.mode, driver_fee_share: split.driver, restaurant_fee_share: split.restaurant,
          cash_flow: 'collect', cash_amount: cash, cash_due: money(Math.max(0, cash - split.driver)), cash_collected: false }
        var saved = await api('PUT', 'Order/' + fresh.id, patch)
        var full = Object.assign({}, fresh, saved || {}, patch)
        // the order leaves the restaurant: its stock is deducted now (once)
        if (!fresh.stock_deducted && window.__posStockDeduct) { try { await window.__posStockDeduct(full); await api('PUT', 'Order/' + fresh.id, { stock_deducted: true }) } catch (e) { console.error('bon stock', e) } }
        // card / wallet money is in its account now (as before); cash comes in when the driver hands it over
        if (!isCash) {
          try {
            var m = await api('GET', 'PaymentMethod/' + method.id)
            await api('POST', 'WalletTransaction', { restaurant_id: restaurantId(), shift_id: fresh.shift_id || await openShiftId(), payment_method_id: method.id, payment_method_name: method.name, type: 'deposit', amount: money(fresh.total), order_id: fresh.id, source: 'delivery_bon',
              description: 'دفعة فاتورة دليفري ' + (fresh.invoice_number || fresh.order_number), staff_id: (staff && staff.id) || '', staff_name: (staff && staff.name) || '' })
            await api('PUT', 'PaymentMethod/' + method.id, { balance: money(nz(m.balance) + nz(fresh.total)) })
          } catch (e) { console.error('bon wallet', e) }
        }
        if (window.__posPrintInvoice) {
          try { var r = await window.__posPrintInvoice(full, { dedupe: false }); if (r && r.ok === false && !r.duplicate) toast('لم تُطبع فاتورة الطلب ' + dlNo(full) + ': ' + (r.error || '')) } catch (e) { toast('لم تُطبع فاتورة الطلب ' + dlNo(full) + ': ' + (e.message || e)) }
        }
        await auditLog(staff, 'إنهاء بون دليفري', 'طلب ' + dlNo(full) + ' فاتورة ' + (full.invoice_number || '') + ' - طيار: ' + driver.name + ' - ' + method.name + ' - خدمة التوصيل ' + money(fresh.delivery_fee) + ' (الطيار ' + split.driver + ' / المطعم ' + split.restaurant + ')', 'Order', fresh.id)
        done.push(full)
      } catch (e) { errors.push(dlNo(orders[i]) + ': ' + (e.message || e)) }
    }
    toast((done.length ? 'تم إنهاء ' + done.length + ' بون على ' + driver.name : 'لم يتم إنهاء أي بون') + (skipped.length ? ' — ' + skipped.join('، ') + ' خرجت بالفعل' : '') + (errors.length ? ' — تعذّر: ' + errors.join(' | ') : ''), done.length > 0 && !errors.length)
    return done
  }
  // what a driver holds / is owed on unsettled orders (used by the driver account and the settlement)
  window.__posDriverAccount = function (orders) {
    var r = { collected: 0, driverShare: 0, restaurantShare: 0, owed: 0, received: 0, fees: 0 }
    ;(orders || []).forEach(function (o) {
      var fee = nz(o.delivery_fee); r.fees += fee
      if (o.cash_flow === 'collect') {
        var cash = nz(o.cash_amount), share = nz(o.driver_fee_share), got = o.cash_collected ? nz(o.cash_collected_amount) : 0
        r.collected += cash; r.driverShare += share; r.restaurantShare += nz(o.restaurant_fee_share); r.received += got
        r.owed += cash - share - got
      } else {
        var c = !o.payment_method_name || DL_CASH.test(o.payment_method_name) ? nz(o.total) : 0
        r.collected += c; r.driverShare += fee; r.owed += c - fee
      }
    })
    Object.keys(r).forEach(function (k) { r[k] = money(r[k]) })
    return r
  }
  function cashMethodFor(o, methods) {
    var m = methods.find(function (x) { return x.id === o.payment_method_id && x.type === 'cash' })
    return m || methods.find(function (x) { return x.type === 'cash' && x.active !== false }) || methods.find(function (x) { return x.type === 'cash' }) || null
  }
  // «استلام النقدية»: the cash of each order goes into the treasury once (this shift), linked to the order
  window.__posCollectCash = async function (orders, staff, opts) {
    opts = opts || {}
    staff = staff || currentStaff()
    if (!staffCan('delivery')) { toast('لا تملك صلاحية الدليفري'); return 0 }
    var list = [], already = [], none = []
    for (var i = 0; i < (orders || []).length; i++) {
      var o = await api('GET', 'Order/' + orders[i].id).catch(function () { return null })
      if (!o) continue
      if (o.cash_collected) already.push(dlNo(o))
      else if (o.cash_flow !== 'collect') none.push(dlNo(o) + ' (سُجلت في الخزينة عند إنهاء البون)')
      else if (!(nz(o.cash_due) > 0)) none.push(dlNo(o) + ' (لا توجد نقدية)')
      else list.push(o)
    }
    if (!list.length) {
      if (!opts.silent) toast('لا توجد نقدية للاستلام' + (already.length ? ' — ' + already.join('، ') + ' تم استلامها من قبل' : '') + (none.length ? ' — ' + none.join('، ') : ''))
      return 0
    }
    var total = money(list.reduce(function (a, o) { return a + nz(o.cash_due) }, 0))
    var drivers = list.map(function (o) { return o.delivery_driver_name || '' }).filter(function (v, i, a) { return v && a.indexOf(v) === i })
    if (!opts.silent && !(await askYesNo('استلام نقدية ' + total.toFixed(2) + ' من ' + (drivers.join(' و ') || 'الطيار') + ' عن ' + list.length + ' طلب (' + list.map(dlNo).join('، ') + ')؟', 'تأكيد الاستلام', 'إلغاء'))) return 0
    var methods = await api('GET', 'PaymentMethod?limit=1000').catch(function () { return [] })
    var shiftId = await openShiftId(), at = new Date().toISOString(), got = 0, errors = []
    for (var j = 0; j < list.length; j++) {
      var x = list[j], amt = money(x.cash_due), m = cashMethodFor(x, methods)
      // a settlement paid by card / wallet / mixed: this order's amount is taken from those methods in order
      var segs = [{ m: m, amount: amt }]
      if (opts.split && opts.split.length) {
        segs = []; var left = amt
        while (left > 0.0001 && opts.split.length) {
          var q = opts.split[0], take = money(Math.min(left, q.amount))
          segs.push({ m: methods.find(function (pm) { return pm.id === q.method_id }) || { id: q.method_id, name: q.method_name }, amount: take })
          q.amount = money(q.amount - take); left = money(left - take); if (q.amount <= 0.0001) opts.split.shift()
        }
        if (left > 0.0001) segs.push({ m: m, amount: left })
      }
      try {
        // the order is marked first: the server refuses it if the cash was already taken, so nothing is counted twice
        await api('PUT', 'Order/' + x.id, { cash_collected: true, cash_collected_amount: amt, cash_collected_at: at, cash_collected_by: (staff && staff.name) || '', cash_collected_by_id: (staff && staff.id) || '', cash_collect_shift_id: shiftId, cash_collected_via: opts.via || 'manual' })
        for (var g = 0; g < segs.length; g++) {
          var sm = segs[g].m, sa = segs[g].amount
          await api('POST', 'WalletTransaction', { restaurant_id: restaurantId(), shift_id: shiftId, payment_method_id: sm ? sm.id : '', payment_method_name: sm ? sm.name : 'نقدي', type: 'deposit', amount: sa, order_id: x.id, source: 'driver_cash', driver_id: x.delivery_driver_id || '', driver_name: x.delivery_driver_name || '',
            split_group: segs.length > 1 ? (opts.group || at) : undefined,
            description: 'استلام من الطيار ' + (x.delivery_driver_name || '') + ' — فاتورة ' + (x.invoice_number || x.order_number || '') + (sm && sm.name ? ' — ' + sm.name : ''), staff_id: (staff && staff.id) || '', staff_name: (staff && staff.name) || '' })
          if (sm && sm.id) { var fm = await api('GET', 'PaymentMethod/' + sm.id); await api('PUT', 'PaymentMethod/' + sm.id, { balance: money(nz(fm.balance) + sa) }) }
        }
        got += amt
        await auditLog(staff, 'استلام نقدية من طيار', 'طلب ' + dlNo(x) + ' فاتورة ' + (x.invoice_number || '') + ' — ' + (x.delivery_driver_name || '') + ' — ' + amt + (opts.via === 'settlement' ? ' (مع التسوية)' : ''), 'Order', x.id)
      } catch (e) { errors.push(dlNo(x) + ': ' + (e.message || e)) }
    }
    if (!opts.silent || errors.length) toast((got ? 'تم استلام ' + money(got).toFixed(2) + ' نقدًا' : 'لم يتم استلام نقدية') + (already.length ? ' — ' + already.join('، ') + ' مستلمة من قبل' : '') + (errors.length ? ' — تعذّر: ' + errors.join(' | ') : ''), got > 0 && !errors.length)
    return money(got)
  }
  // «تم التسليم»: delivered to the customer (separate from the cash hand-over)
  window.__posMarkDelivered = async function (orders, staff) {
    staff = staff || currentStaff()
    if (!staffCan('delivery')) { toast('لا تملك صلاحية الدليفري'); return 0 }
    var done = 0, skip = [], at = new Date().toISOString()
    for (var i = 0; i < (orders || []).length; i++) {
      try {
        var o = await api('GET', 'Order/' + orders[i].id)
        if (o.status !== 'out_for_delivery') { skip.push(dlNo(o)); continue }
        await api('PUT', 'Order/' + o.id, { status: 'delivered', delivery_delivered_at: at, delivered_by: (staff && staff.name) || '', delivered_by_id: (staff && staff.id) || '' })
        if (o.delivery_driver_id) {
          var d = await api('GET', 'DeliveryDriver/' + o.delivery_driver_id).catch(function () { return null })
          if (d) {
            var cash = o.cash_flow === 'collect' ? nz(o.cash_amount) : (o.payment_method_name && !DL_CASH.test(o.payment_method_name) ? 0 : nz(o.total))
            await api('PUT', 'DeliveryDriver/' + d.id, { total_collected: money(nz(d.total_collected) + cash), total_commission: money(nz(d.total_commission) + nz(o.total) * nz(d.commission) / 100) })
          }
        }
        await auditLog(staff, 'تأكيد توصيل', 'طلب ' + dlNo(o) + ' فاتورة ' + (o.invoice_number || '') + ' — ' + (o.delivery_driver_name || '') + ' — بواسطة ' + ((staff && staff.name) || '') + ' — ' + nowStamp(), 'Order', o.id)
        done++
      } catch (e) { toast('تعذّر: ' + (e.message || e)) }
    }
    toast((done ? 'تم تسليم ' + done + ' طلب' : 'لم يتغير شيء') + (skip.length ? ' — ' + skip.join('، ') + ' مسلّمة من قبل' : ''), done > 0)
    return done
  }
  // «تبديل الطيار» for one or many orders (the delivery screen of orders already with a driver)
  window.__posSwitchMany = async function (orders, drivers, staff) {
    staff = staff || currentStaff()
    if (!orders || !orders.length) { toast('حدد طلبًا أولاً'); return false }
    if (orders.length === 1) return window.__posSwitchDriver(orders[0], drivers, staff)
    if (!staffCan('delivery')) { toast('لا تملك صلاحية الدليفري'); return false }
    var to = await window.__posPickDriver(drivers, 'تبديل الطيار — ' + orders.length + ' طلب')
    if (!to) return false
    if (!(await askYesNo('نقل ' + orders.length + ' طلب إلى ' + to.name + '؟', 'تأكيد التبديل', 'إلغاء'))) return false
    var done = 0, errs = []
    for (var i = 0; i < orders.length; i++) {
      var o = await api('GET', 'Order/' + orders[i].id).catch(function () { return null })
      if (!o || o.delivery_driver_id === to.id) continue
      var why = blocked(o); if (why) { errs.push(dlNo(o) + ' ' + why); continue }
      try { await moveToDriver(o, to, staff, 'switch'); done++ } catch (e) { errs.push(dlNo(o) + ': ' + (e.message || e)) }
    }
    toast((done ? 'تم نقل ' + done + ' طلب إلى ' + to.name : 'لم يُنقل أي طلب') + (errs.length ? ' — ' + errs.join(' | ') : ''), done > 0 && !errs.length)
    return done > 0
  }
  // the settlement takes the cash still with the driver into the treasury (marked per order, never twice)
  window.__posSettleCollect = function (orders, staff, group) {
    var open = (orders || []).filter(function (o) { return o.cash_flow === 'collect' && !o.cash_collected && nz(o.cash_due) > 0 })
    var split = settle.mode === 'cash' ? null : settle.payments.map(function (p) { return Object.assign({}, p) })
    return open.length ? window.__posCollectCash(open, staff, { silent: true, via: 'settlement', split: split, group: group }) : Promise.resolve(0)
  }
  // ── settlement: how the money is received from the driver — نقدي / بطاقة / محفظة إلكترونية / دفع مختلط ──
  var settle = { mode: 'cash', methodId: '', parts: {}, methods: [], payments: [] }
  var SETTLE_MODES = [['cash', 'نقدي'], ['card', 'بطاقة'], ['wallet', 'محفظة إلكترونية'], ['mixed', 'دفع مختلط']]
  function settleKind(m) { return m.type === 'cash' ? 'cash' : m.type === 'visa' || m.type === 'card' ? 'card' : m.type === 'credit' ? 'credit' : 'wallet' }
  function settleRender(el, setReceived) {
    var ms = settle.methods
    var h = '<label class="pos-settle-lbl">طريقة الاستلام من الطيار</label><div class="pos-settle-modes">' + SETTLE_MODES.map(function (x) { return '<button type="button" data-sm="' + x[0] + '" class="' + (settle.mode === x[0] ? 'on' : '') + '">' + x[1] + '</button>' }).join('') + '</div>'
    if (settle.mode === 'card' || settle.mode === 'wallet') {
      var list = ms.filter(function (m) { return settleKind(m) === settle.mode })
      h += list.length ? '<select data-sf="method"><option value="">اختر ' + (settle.mode === 'card' ? 'البطاقة / الفيزا' : 'المحفظة') + '</option>' + list.map(function (m) { return '<option value="' + escH(m.id) + '"' + (settle.methodId === m.id ? ' selected' : '') + '>' + escH(m.name) + '</option>' }).join('') + '</select>' : '<p class="pos-settle-note">لا توجد طريقة دفع من هذا النوع في «طرق الدفع»</p>'
    }
    if (settle.mode === 'mixed') h += '<div class="pos-settle-parts">' + ms.filter(function (m) { return settleKind(m) !== 'credit' }).map(function (m) { return '<label>' + escH(m.name) + '<input type="number" min="0" step="0.01" data-part="' + escH(m.id) + '" value="' + (settle.parts[m.id] || '') + '" /></label>' }).join('') + '</div><p class="pos-settle-note">مجموع المبالغ = المبلغ المستلم من الطيار</p>'
    el.innerHTML = h
    el.onclick = function (e) { var b = e.target.closest && e.target.closest('[data-sm]'); if (!b) return; settle.mode = b.getAttribute('data-sm'); settle.methodId = ''; settleRender(el, setReceived) }
    el.onchange = function (e) { if (e.target.getAttribute('data-sf') === 'method') settle.methodId = e.target.value }
    el.oninput = function (e) {
      var id = e.target.getAttribute('data-part'); if (!id) return
      settle.parts[id] = e.target.value
      var sum = Object.keys(settle.parts).reduce(function (a, k) { return a + nz(settle.parts[k]) }, 0)
      setReceived && setReceived(String(money(sum)))
    }
  }
  window.__posSettleMethodFields = function (t, setReceived) {
    return t.jsx('div', { className: 'pos-settle-pay', ref: function (el) {
      if (!el || el.__b) return
      el.__b = 1; settle = { mode: 'cash', methodId: '', parts: {}, methods: [], payments: [] }
      settleRender(el, setReceived)
      api('GET', 'PaymentMethod?limit=1000').then(function (r) { settle.methods = (r || []).filter(function (m) { return m.active !== false }); settleRender(el, setReceived) }).catch(function () {})
    } }, 'pos-settle-pay')
  }
  // checked before the settlement is saved; it also fixes the list of payments used for the treasury
  window.__posSettleCheck = function (received) {
    var ms = settle.methods
    if (settle.mode === 'cash') { var c = ms.find(function (m) { return m.type === 'cash' }); settle.payments = [{ method_id: c ? c.id : '', method_name: c ? c.name : 'نقدي', method_type: 'cash', amount: money(received) }]; return null }
    if (settle.mode === 'mixed') {
      var parts = Object.keys(settle.parts).filter(function (k) { return nz(settle.parts[k]) > 0 }).map(function (k) { var m = ms.find(function (x) { return x.id === k }) || {}; return { method_id: k, method_name: m.name || '', method_type: settleKind(m), amount: money(settle.parts[k]) } })
      var sum = money(parts.reduce(function (a, p) { return a + p.amount }, 0))
      if (!parts.length) return 'اكتب المبلغ المستلم بكل وسيلة في الدفع المختلط'
      if (Math.abs(sum - money(received)) > 0.009) return 'مجموع الدفع المختلط (' + sum.toFixed(2) + ') لا يساوي المبلغ المستلم (' + money(received).toFixed(2) + ')'
      settle.payments = parts; return null
    }
    var m = ms.find(function (x) { return x.id === settle.methodId })
    if (!m) return 'اختر ' + (settle.mode === 'card' ? 'البطاقة' : 'المحفظة') + ' المستلم بها'
    settle.payments = [{ method_id: m.id, method_name: m.name, method_type: settleKind(m), amount: money(received) }]; return null
  }
  window.__posSettleMethodLabel = function () {
    if (settle.mode === 'mixed') return 'مختلط: ' + settle.payments.map(function (p) { return p.method_name + ' ' + p.amount.toFixed(2) }).join(' + ')
    return settle.mode === 'cash' ? 'نقدي' : (settle.payments[0] && settle.payments[0].method_name) || 'نقدي'
  }
  window.__posSettlePayments = function () { return settle.payments.map(function (p) { return Object.assign({}, p) }) }
  // a cash status shown on each order row
  window.__posStockDone = function (id) { return api('GET', 'Order/' + id).then(function (o) { return !!(o && o.stock_deducted) }).catch(function () { return false }) }
  window.__posCashState = function (o) {
    if (o.cash_flow !== 'collect') return ''
    if (!(nz(o.cash_due) > 0)) return 'لا نقدية'
    return o.cash_collected ? 'تم استلام النقدية' : 'النقدية مع الطيار'
  }

  // the add / edit driver form: «نظام احتساب خدمة التوصيل»
  window.__posDriverFeeFields = function (t, w, set) {
    var mode = w.fee_mode || 'full', pct = w.fee_driver_pct == null || w.fee_driver_pct === '' ? '' : w.fee_driver_pct
    var inp = 'w-full h-10 px-3 rounded-lg bg-secondary border border-border text-foreground focus:outline-none focus:border-primary'
    var up = function (patch) { set(Object.assign({}, w, patch)) }
    var rows = [t.jsx('label', { className: 'text-sm text-muted-foreground mb-1 block', children: 'نظام احتساب خدمة التوصيل' }, 'l'),
      t.jsxs('select', { value: mode, 'data-f': 'fee_mode', onChange: function (e) { up({ fee_mode: e.target.value }) }, className: inp, children: [
        t.jsx('option', { value: 'full', children: 'كامل الخدمة للطيار (100%)' }, 'f'), t.jsx('option', { value: 'percent', children: 'نسبة بين الطيار والمطعم' }, 'p'), t.jsx('option', { value: 'fixed', children: 'مبلغ ثابت للمطعم من كل طلب' }, 'x')] }, 's')]
    if (mode === 'percent') rows.push(t.jsxs('div', { className: 'grid grid-cols-2 gap-2 mt-2', children: [
      t.jsxs('label', { className: 'text-xs text-muted-foreground', children: ['نسبة الطيار %', t.jsx('input', { type: 'number', min: 0, max: 100, step: '0.01', 'data-f': 'fee_driver_pct', value: pct, onChange: function (e) { up({ fee_driver_pct: e.target.value === '' ? '' : Number(e.target.value) }) }, className: inp })] }, 'd'),
      t.jsxs('label', { className: 'text-xs text-muted-foreground', children: ['نسبة المطعم %', t.jsx('input', { type: 'number', min: 0, max: 100, step: '0.01', 'data-f': 'fee_restaurant_pct', value: pct === '' ? '' : money(100 - Number(pct)), onChange: function (e) { up({ fee_driver_pct: e.target.value === '' ? '' : money(100 - Number(e.target.value)) }) }, className: inp })] }, 'r')] }, 'pp'))
    if (mode === 'fixed') rows.push(t.jsxs('label', { className: 'text-xs text-muted-foreground block mt-2', children: ['مبلغ المطعم من كل طلب (والباقي للطيار)', t.jsx('input', { type: 'number', min: 0, step: '0.01', 'data-f': 'fee_restaurant_amount', value: w.fee_restaurant_amount == null ? '' : w.fee_restaurant_amount, onChange: function (e) { up({ fee_restaurant_amount: e.target.value === '' ? '' : Number(e.target.value) }) }, className: inp })] }, 'fx'))
    rows.push(t.jsx('p', { className: 'text-[11px] text-muted-foreground mt-1', children: 'يُحسب لكل طلب على قيمة خدمة التوصيل الفعلية ويُحفظ مع الطلب عند خروجه، فلا تتغير الطلبات القديمة عند تعديل النظام.' }, 'h'))
    return t.jsx('div', { className: 'pos-drv-fee', children: rows }, 'pos-drv-fee')
  }
  window.__posDriverFeeCheck = function (w) {
    var mode = w.fee_mode || 'full'
    if (mode === 'percent') {
      var p = Number(w.fee_driver_pct)
      if (w.fee_driver_pct === '' || w.fee_driver_pct == null || !(p >= 0 && p <= 100)) { toast('نسبة الطيار يجب أن تكون بين 0 و 100، ومجموع النسبتين لا يزيد عن 100%'); return false }
    }
    if (mode === 'fixed') {
      var a = Number(w.fee_restaurant_amount)
      if (w.fee_restaurant_amount === '' || w.fee_restaurant_amount == null || !(a >= 0)) { toast('اكتب مبلغ المطعم من كل طلب (صفر أو أكثر)'); return false }
    }
    return true
  }
  // «طباعة الحساب»: a driver statement for a period (one driver or all), for receipt and normal printers
  function dayInput(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
  window.__posDriverStatement = function (drivers) {
    drivers = drivers || []
    var today = dayInput(new Date())
    var w = smallModal('<h3>طباعة كشف حساب طيار</h3><label>الطيار<select data-f="d"><option value="">كل الطيارين</option>' + drivers.map(function (d) { return '<option value="' + escH(d.id) + '">' + escH(d.name) + '</option>' }).join('') + '</select></label>' +
      '<label>من تاريخ<input type="date" data-f="from" value="' + today + '" /></label><label>إلى تاريخ<input type="date" data-f="to" value="' + today + '" /></label><p class="pos-mini-err"></p>' +
      '<div class="pos-mini-act"><button data-a="save">طباعة الحساب</button><button data-a="cancel">إلغاء</button></div>')
    w.classList.add('pos-drv-stmt-dlg')
    w.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return
      if (a === 'cancel') { w.remove(); return }
      var f = function (k) { return w.querySelector('[data-f=' + k + ']').value }
      if (!f('from') || !f('to') || f('from') > f('to')) { w.querySelector('.pos-mini-err').textContent = 'اختر فترة صحيحة'; return }
      e.target.disabled = true
      printDriverStatement(f('d') ? drivers.filter(function (d) { return d.id === f('d') }) : drivers, f('from'), f('to')).then(function (r) {
        if (r && r.ok === false) { w.querySelector('.pos-mini-err').textContent = 'تعذّرت الطباعة: ' + (r.error || ''); e.target.disabled = false; return }
        w.remove(); toast('تم إرسال كشف الحساب للطابعة', true)
      }).catch(function (err) { w.querySelector('.pos-mini-err').textContent = 'تعذّرت الطباعة: ' + (err.message || err); e.target.disabled = false })
    })
  }
  window.__posDriverStatementData = statementData
  async function statementData(drivers, from, to) {
    var start = new Date(from + 'T00:00:00').getTime(), end = new Date(to + 'T23:59:59.999').getTime()
    var inP = function (x) { var t = new Date(x).getTime(); return t >= start && t <= end }
    var orders = await api('GET', 'Order?limit=100000&q=' + encodeURIComponent(JSON.stringify({ type: 'delivery' })))
    var setts = await api('GET', 'DriverSettlement?limit=100000').catch(function () { return [] })
    return drivers.map(function (d) {
      var list = (orders || []).filter(function (o) { return o.delivery_driver_id === d.id && inP(o.out_for_delivery_at || o.created_date) }).sort(function (a, b) { return new Date(a.out_for_delivery_at || a.created_date) - new Date(b.out_for_delivery_at || b.created_date) })
      var live = list.filter(function (o) { return o.status !== 'cancelled' })
      var acc = window.__posDriverAccount(live)
      var open = window.__posDriverAccount(live.filter(function (o) { return !o.driver_settled }))
      var st = (setts || []).filter(function (s) { return s.driver_id === d.id && inP(s.settled_at || s.created_date) }).sort(function (a, b) { return new Date(a.settled_at || a.created_date) - new Date(b.settled_at || b.created_date) })
      var settled = money(st.reduce(function (a, s) { return a + nz(s.received) }, 0))
      return { driver: d, orders: list, live: live, acc: acc, open: open, setts: st, settled: settled,
        total: money(live.reduce(function (a, o) { return a + nz(o.total) }, 0)), finalBalance: money(open.owed + nz(d.balance)) }
    })
  }
  function stText(o) { return o.status === 'cancelled' ? (/مرتجع|return/i.test(o.cancelled_reason || '') ? 'مرتجع' : 'ملغي') : o.status === 'delivered' ? 'تم التسليم' : o.status === 'out_for_delivery' ? 'في الطريق' : 'تحت التجهيز' }
  async function printDriverStatement(drivers, from, to) {
    if (!window.__posPrintReport) throw new Error('الطباعة غير متاحة')
    var data = await statementData(drivers, from, to)
    var f2 = function (v) { return money(v).toFixed(2) }
    var tm = function (x) { try { return new Date(x).toLocaleString('ar-EG', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) } catch (e) { return '' } }
    return window.__posPrintReport('كشف حساب طيار', function (sz) {
      var out = [{ t: 'banner', text: 'كشف حساب طيار', size: sz.name }, { t: 'rows', rows: [['الفترة من', from], ['إلى', to], ['وقت الطباعة', new Date().toLocaleString('ar-EG')]] }]
      data.forEach(function (x) {
        var d = x.driver
        out.push({ t: 'banner', text: d.name + (d.phone ? ' — ' + d.phone : ''), size: sz.base + 2 }, { t: 'text', text: 'نظام الخدمة: ' + feeModeText(d), size: sz.small, align: 'center' })
        if (x.orders.length) out.push({ t: 'items', head: ['الطلب', 'القيمة', 'التوصيل', 'للطيار'], rows: x.orders.map(function (o) {
          var cs = window.__posCashState(o)
          return { name: '#' + (o.shift_order_number || o.order_number || '') + (o.invoice_number ? ' • ' + o.invoice_number : ''),
            mods: ['خروج ' + tm(o.out_for_delivery_at || o.created_date) + ' • ' + stText(o) + (cs ? ' • ' + cs : ''), [o.customer_name, o.customer_phone].filter(Boolean).join(' • '), o.customer_address ? 'العنوان: ' + o.customer_address : '', o.cash_flow === 'collect' ? 'حصة المطعم: ' + f2(o.restaurant_fee_share) : ''].filter(Boolean),
            qty: f2(o.total), price: f2(o.delivery_fee), total: f2(o.cash_flow === 'collect' ? o.driver_fee_share : o.delivery_fee) }
        }) })
        else out.push({ t: 'text', text: 'لا توجد طلبات في هذه الفترة', size: sz.base, align: 'center' })
        out.push({ t: 'text', text: 'الملخص', size: sz.base + 2, bold: true, align: 'center' }, { t: 'box', rows: [
          ['عدد الطلبات', String(x.live.length) + (x.orders.length > x.live.length ? ' (+' + (x.orders.length - x.live.length) + ' ملغي)' : '')], ['إجمالي قيمة الطلبات', f2(x.total)], ['إجمالي خدمة التوصيل', f2(x.acc.fees)],
          ['مستحقات الطيار', f2(x.acc.driverShare)], ['حصة المطعم', f2(x.acc.restaurantShare)], ['النقدية المحصلة مع الطيار', f2(x.acc.collected)], ['المستلم منه (استلام النقدية)', f2(x.acc.received)],
          ['التسويات السابقة', f2(x.settled)], ['المتبقي (طلبات غير مسواة)', f2(x.open.owed)], nz(d.balance) ? ['عهدة / سلف', f2(d.balance)] : null, ['الرصيد النهائي ' + (x.finalBalance >= 0 ? '(على الطيار)' : '(للطيار)'), f2(Math.abs(x.finalBalance))]].filter(Boolean), size: sz.base + 1 })
        if (x.setts.length) out.push({ t: 'text', text: 'تفاصيل التسويات', size: sz.base + 2, bold: true, align: 'center' }, { t: 'items', head: ['التاريخ', 'المستلم', 'الطريقة', 'الرصيد بعد'], rows: x.setts.map(function (s) {
          return { name: tm(s.settled_at || s.created_date), mods: [s.staff_name ? 'الموظف: ' + s.staff_name : '', s.orders_count ? s.orders_count + ' طلب' : ''].filter(Boolean), qty: f2(s.received), price: s.method || 'نقدي', total: f2(-nz(s.difference)) }
        }) })
        out.push({ t: 'dash' })
      })
      return out
    })
  }

  // ───────── Kitchen ticket (bitmap printers) ─────────
  // Top: a box of two columns — نوع الطلب | رقم الطلب, العميل | الكاشير, التاريخ | الوقت. Then the items: big bold name,
  // big quantity. A ticket for changes to an order shows «التغييرات المطلوبة» only (إضافة / إلغاء / تعديل), never the
  // whole order again; each change is also logged with the order (KitchenTicket records, made by the cashier screen).
  function kQty(v) { var q = Math.round((Number(v) || 0) * 1000) / 1000; return String(q) }
  function kName(l) {
    var name = l.name || ''
    if (l.size_name && String(name).indexOf('(' + l.size_name + ')') < 0) name += ' (' + l.size_name + ')'
    return name
  }
  function kMods(l) {
    var mods = []
    if (l.add_ons && l.add_ons.length) mods.push('+ ' + l.add_ons.map(function (a) { return a.name }).join('، '))
    if (l.notes) mods.push('ملاحظة: ' + l.notes)
    return mods
  }
  window.__posKitchenBlocks = function (e, cfg, info, n, x) {
    cfg = cfg || {}
    var now = new Date(), lines = x.lines || []
    var out = [{ t: 'banner', text: x.title, size: n.name },
      { t: 'grid', size: n.base + 1, rows: [['نوع الطلب', x.type || '-', 'رقم الطلب', String(e.order_number || '-')], ['العميل', e.customer_name || '-', 'الكاشير', (cfg.showCashier !== false && e.staff_name) || '-'],
        ['التاريخ', now.toLocaleDateString('ar-EG'), 'الوقت', now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })]] }]
    var extra = [e.invoice_number ? ['رقم الفاتورة', e.invoice_number] : null, cfg.showTable !== false && e.table_number ? ['الطاولة', String(e.table_number) + (e.hall_name ? ' — ' + e.hall_name : '')] : null,
      e.notes && cfg.showNotes !== false ? ['ملاحظات', e.notes] : null].filter(Boolean)
    if (extra.length) out.push({ t: 'rows', rows: extra, size: n.base })
    if (x.isDelta) {
      out.push({ t: 'banner', text: 'التغييرات المطلوبة', size: n.base + 2 })
      out.push({ t: 'klist', size: n.items + 2, rows: lines.map(function (l) {
        var nm = kName(l), mods = kMods(l)
        if (l.op === 'remove') return { name: 'إلغاء: ' + nm, qty: kQty(l.quantity), mods: mods }
        if (l.op === 'change') {
          var d = (Number(l.quantity) || 0) - (Number(l.prev_quantity) || 0)
          return { name: (d > 0 ? 'إضافة: ' : 'إلغاء: ') + nm, qty: kQty(Math.abs(d)), mods: ['تعديل الكمية من ' + kQty(l.prev_quantity) + ' إلى ' + kQty(l.quantity)].concat(mods) }
        }
        return { name: 'إضافة: ' + nm, qty: kQty(l.quantity), mods: mods }
      }) })
    } else {
      var priced = window.__posKitchenItems && window.__posKitchenItems(lines, cfg, n, false)
      out.push(priced || { t: 'klist', size: n.items + 2, rows: lines.map(function (l) { return { name: kName(l), qty: kQty(l.quantity), mods: kMods(l) } }) })
    }
    var total = lines.reduce(function (a, l) { return a + (Number(l.quantity) || 0) }, 0)
    out.push({ t: 'text', text: (x.isDelta ? 'تعديل على طلب قائم' : 'عدد الأصناف: ' + kQty(total)), size: n.small + 2, bold: true, align: 'center' })
    return out
  }

  // ───────── Deleting items: cart (before saving) vs cancelling an item of a saved order (by sale type) ─────────
  var ITEM_PERM_LABEL = { delete_cart_item: 'حذف صنف من السلة قبل الحفظ', cancel_item_takeaway: 'إلغاء صنف من طلب تيك أواي محفوظ', cancel_item_dine_in: 'إلغاء صنف من طلب صالة محفوظ', cancel_item_delivery: 'إلغاء صنف من طلب دليفري محفوظ' }
  function itemKey(l) { return String((l && (l.product_id || l.name)) || '') + '|' + String((l && l.size_name) || '') }
  function sentQty(sent, item) { var k = itemKey(item); return (sent || []).reduce(function (a, s) { return a + (itemKey(s) === k ? Number(s.quantity) || 0 : 0) }, 0) }
  function itemPermKey(p) { return p.orderId && sentQty(p.sent, p.item) > 0 ? 'cancel_item_' + (p.type || 'takeaway') : 'delete_cart_item' }
  // returns the reason to log, or null when refused / cancelled
  window.__posItemDelPerm = function (p) {
    var key = itemPermKey(p)
    if (!staffCan(key)) { toast('لا تملك صلاحية: ' + ITEM_PERM_LABEL[key]); return Promise.resolve(null) }
    if (key === 'delete_cart_item') return Promise.resolve('حذف من السلة')
    return new Promise(function (resolve) {
      var w = smallModal('<h3>إلغاء صنف من طلب محفوظ</h3><p style="margin:0 0 6px">' + escH((p.item && p.item.name) || '') + ' × ' + escH(p.item && p.item.quantity) + (p.orderNumber ? ' — طلب ' + escH(p.orderNumber) : '') + '</p>' +
        '<label>سبب الإلغاء *<input data-f="why" /></label><p class="pos-mini-err"></p><div class="pos-mini-act"><button data-a="save">تأكيد الإلغاء</button><button data-a="cancel">رجوع</button></div>')
      w.classList.add('pos-item-cancel')
      var inp = w.querySelector('[data-f=why]'); setTimeout(function () { inp.focus() }, 30)
      w.addEventListener('click', function (e) {
        var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return
        if (a === 'cancel') { w.remove(); resolve(null); return }
        var why = inp.value.trim()
        if (!why) { w.querySelector('.pos-mini-err').textContent = 'اكتب سبب الإلغاء'; return }
        w.remove()
        auditLog(currentStaff(), ITEM_PERM_LABEL[key], 'طلب ' + (p.orderNumber || '') + ': ' + ((p.item && p.item.name) || '') + ' × ' + (p.item && p.item.quantity) + ' — السبب: ' + why + ' — ' + nowStamp(), 'Order', p.orderId)
        resolve('إلغاء من طلب محفوظ: ' + why)
      })
    })
  }
  // lowering the quantity of an item already saved below what was saved = cancelling part of it
  window.__posItemDecOk = function (p) {
    if (!p.orderId || !p.item) return true
    var saved = sentQty(p.sent, p.item)
    if (!saved || (Number(p.item.quantity) || 0) - 1 >= saved) return true
    var key = 'cancel_item_' + (p.type || 'takeaway')
    if (staffCan(key)) return true
    toast('لا تملك صلاحية: ' + ITEM_PERM_LABEL[key])
    return false
  }

  // ───────── Credit sale («آجل») from the cashier screen ─────────
  // Paying with a method of type "credit" (whole or part of a mixed payment) needs a customer and a due date. The
  // credit part is not cash: it becomes the customer's debt — one AccountEntry (sale) and one Installment (due date)
  // linked to the invoice, so the customer statement shows it with paid / remaining / status, and part or all of it
  // is collected later from «حسابات العملاء».
  function creditPart(pay, total) {
    var types = {}; Object.keys(methodInfo).forEach(function (k) { types[k] = methodInfo[k].type })
    var mixed = (pay && pay.mixed_payments || []).filter(function (m) { return nz(m.amount) > 0 })
    if (mixed.length) return money(mixed.filter(function (m) { return types[m.method_id] === 'credit' || /آجل|اجل/.test(m.method_name || '') }).reduce(function (a, m) { return a + nz(m.amount) }, 0))
    if (pay && (types[pay.payment_method_id] === 'credit' || /^آجل|^اجل/.test(pay.payment_method_name || ''))) return money(total)
    return 0
  }
  function plusDays(n) { var d = new Date(); d.setDate(d.getDate() + n); return dayInput(d) }
  window.__posCreditGate = async function (pay, cust, total) {
    if (!Object.keys(methodInfo).length) await api('GET', 'PaymentMethod?limit=1000').then(function (l) { (l || []).forEach(function (m) { methodInfo[m.id] = { name: m.name, type: m.type } }) }).catch(function () {})
    var amt = creditPart(pay, total)
    if (!(amt > 0)) return pay
    var list = await api('GET', 'Customer?limit=100000').catch(function () { return [] })
    return new Promise(function (resolve) {
      var pre = cust && (cust.phone || cust.name) ? (list || []).find(function (c) { return (cust.phone && c.phone === cust.phone) || (cust.name && c.name === cust.name) }) : null
      var chosen = pre || null
      var w = smallModal('<h3>بيع آجل — ' + escH(money(amt).toFixed(2)) + '</h3><p style="margin:0 0 6px">المبلغ يُسجَّل دَينًا على العميل ولا يدخل الخزينة.</p>' +
        '<label>بحث عن عميل (اسم أو هاتف)<input data-f="q" value="' + escH(pre ? pre.name : (cust && (cust.phone || cust.name)) || '') + '" /></label><div class="pos-cr-list"></div>' +
        '<details class="pos-cr-new"' + (pre ? '' : '') + '><summary>+ عميل جديد</summary><label>الاسم *<input data-f="name" value="' + escH((!pre && cust && cust.name) || '') + '" /></label><label>الهاتف<input data-f="phone" inputmode="tel" value="' + escH((!pre && cust && cust.phone) || '') + '" /></label></details>' +
        '<label>تاريخ الاستحقاق *<input type="date" data-f="due" value="' + plusDays(30) + '" /></label><p class="pos-cr-pick"></p><p class="pos-mini-err"></p>' +
        '<div class="pos-mini-act"><button data-a="save">تأكيد البيع الآجل</button><button data-a="cancel">رجوع</button></div>')
      w.classList.add('pos-credit-dlg')
      var f = function (k) { return w.querySelector('[data-f=' + k + ']') }
      function draw() {
        var q = f('q').value.trim()
        var hits = q ? (list || []).filter(function (c) { return (c.name || '').indexOf(q) >= 0 || (c.phone || '').indexOf(q) >= 0 }).slice(0, 8) : []
        w.querySelector('.pos-cr-list').innerHTML = hits.map(function (c) { return '<button type="button" data-c="' + escH(c.id) + '"' + (chosen && chosen.id === c.id ? ' class="on"' : '') + '>' + escH(c.name) + (c.phone ? ' — ' + escH(c.phone) : '') + '</button>' }).join('')
        w.querySelector('.pos-cr-pick').textContent = chosen ? 'العميل: ' + chosen.name + (chosen.phone ? ' — ' + chosen.phone : '') : ''
      }
      f('q').addEventListener('input', function () { draw() })
      draw(); setTimeout(function () { f('q').focus() }, 30)
      w.addEventListener('click', function (e) {
        var c = e.target.closest && e.target.closest('[data-c]')
        if (c) { chosen = list.find(function (x) { return x.id === c.getAttribute('data-c') }); w.querySelector('.pos-cr-new').open = false; draw(); return }
        var a = e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return
        if (a === 'cancel') { w.remove(); resolve(null); return }
        var err = w.querySelector('.pos-mini-err'), due = f('due').value
        if (!due) { err.textContent = 'اختر تاريخ الاستحقاق'; return }
        var nm = f('name').value.trim(), ph = f('phone').value.trim()
        var make = !chosen || w.querySelector('.pos-cr-new').open && nm
        if (make && !nm) { err.textContent = 'اختر عميلًا من البحث أو أضف عميلًا جديدًا'; w.querySelector('.pos-cr-new').open = true; return }
        e.target.disabled = true
        var get = make ? api('POST', 'Customer', { name: nm, phone: ph, active: true, restaurant_id: restaurantId() || undefined }) : Promise.resolve(chosen)
        get.then(function (cu) {
          w.remove()
          resolve(Object.assign({}, pay, { customer_id: cu.id, customer_name: cu.name, customer_phone: cu.phone || '', credit_amount: amt, credit_due_date: due, credit_status: 'unpaid' }))
        }).catch(function (er) { e.target.disabled = false; err.textContent = 'تعذّر حفظ العميل: ' + (er.message || er) })
      })
    })
  }
  // after the invoice is saved: the debt on the customer's account (once per invoice)
  window.__posCreditBook = async function (o) {
    if (!o || !(nz(o.credit_amount) > 0) || !o.customer_id) return
    // the cashier screen saves through its sync queue: the invoice can take a moment to reach the server
    var saved = o.id ? o : null
    for (var t = 0; !saved && t < 12; t++) {
      if (t) await new Promise(function (r) { setTimeout(r, 1000) })
      saved = ((await api('GET', 'Order?limit=5&q=' + encodeURIComponent(JSON.stringify({ invoice_number: o.invoice_number }))).catch(function () { return [] })) || [])[0] || null
    }
    if (!saved || !saved.id) return
    var have = await api('GET', 'AccountEntry?q=' + encodeURIComponent(JSON.stringify({ order_id: saved.id }))).catch(function () { return [] })
    if (have && have.length) return
    var staff = currentStaff(), today = dayInput(new Date())
    var entry = await api('POST', 'AccountEntry', { party_type: 'customer', party_id: o.customer_id, party_name: o.customer_name || '', kind: 'sale', amount: money(o.credit_amount), effect: 1, date: today, due_date: o.credit_due_date || '',
      ref_no: saved.invoice_number || saved.order_number || '', order_id: saved.id, notes: 'فاتورة بيع آجل من الكاشير', staff_name: (staff && staff.name) || '', restaurant_id: restaurantId() })
    await api('POST', 'Installment', { party_type: 'customer', party_id: o.customer_id, party_name: o.customer_name || '', amount: money(o.credit_amount), paid_amount: 0, paid: false, due_date: o.credit_due_date || today,
      source: 'credit_sale', order_id: saved.id, entry_id: entry && entry.id, notes: 'فاتورة ' + (saved.invoice_number || saved.order_number || ''), restaurant_id: restaurantId() }).catch(function (e) { console.error('credit instalment', e) })
    await auditLog(staff, 'بيع آجل', 'فاتورة ' + (saved.invoice_number || '') + ' — ' + (o.customer_name || '') + ' — ' + money(o.credit_amount) + ' — استحقاق ' + (o.credit_due_date || ''), 'Order', saved.id)
  }

  // ───────── Shift close: summary or detailed report, items by category, raw materials, then the login screen ─────────
  var shiftPurch = {}
  // purchase invoices recorded during the shift (by time; RawMaterialPurchase has no shift id) — never counted twice
  function loadShiftPurchases(shift) {
    if (!shift) return Promise.resolve(null)
    var from = new Date(shift.open_time || shift.created_date).getTime(), to = shift.close_time ? new Date(shift.close_time).getTime() : Date.now()
    return Promise.all([api('GET', 'RawMaterialPurchase?limit=100000').catch(function () { return [] }), api('GET', 'PaymentMethod?limit=1000').catch(function () { return [] })]).then(function (r) {
      var types = {}; (r[1] || []).forEach(function (m) { types[m.id] = m.type; methodInfo[m.id] = { name: m.name, type: m.type } })
      var list = (r[0] || []).filter(function (p) { var t = new Date(p.created_date).getTime(); return t >= from && t <= to + 60000 })
      var x = { count: list.length, total: 0, cash: 0, other: 0, credit: 0, remaining: 0 }
      list.forEach(function (p) {
        var total = nz(p.total), paid = p.pay_terms == null ? total : nz(p.paid_amount)
        x.total += total
        if (paid > 0) { if (types[p.pay_method_id] === 'cash' || (!p.pay_method_id && p.pay_terms == null)) x.cash += paid; else x.other += paid }
        x.credit += Math.max(0, total - paid)
      })
      x.remaining = x.credit
      Object.keys(x).forEach(function (k) { if (k !== 'count') x[k] = money(x[k]) })
      ;[shift.id, shift.server_id].filter(Boolean).forEach(function (id) { shiftPurch[id] = x })
      return x
    })
  }
  function purchaseRows(x, f) {
    return [['عدد فواتير المشتريات', String(x.count)], ['إجمالي قيمة المشتريات', f(x.total)], ['المدفوع نقدًا', f(x.cash)], ['المدفوع بطرق أخرى', f(x.other)], ['مشتريات آجلة (لا تُخصم من النقدية)', f(x.credit)], ['المتبقي للموردين', f(x.remaining)]]
  }
  window.__posShiftPurchaseRows = function (shift, f) { var x = shift && shiftPurch[shift.id]; return x && x.count ? purchaseRows(x, f) : null }
  var typeSales = function (orders) {
    var t = { takeaway: 0, dine_in: 0, delivery: 0 }
    ;(orders || []).forEach(function (o) { if (t[o.type] != null) t[o.type] += nz(o.total) })
    return t
  }
  function methodSummary(orders) {
    var pays = {}
    ;(orders || []).forEach(function (o) { salePartsOf(o).forEach(function (p) { pays[p.name] = (pays[p.name] || 0) + p.amount }) })
    return pays
  }
  function fmt2(v) { return money(v).toFixed(2) }
  function shiftHead(shift) {
    var t = function (x) { return x ? new Date(x).toLocaleString('ar-EG') : '-' }
    return [['رقم الوردية', String(shift.shift_number || 1)], ['الكاشير', shift.staff_name || ''], ['بداية الوردية', t(shift.open_time)], ['نهاية الوردية', t(shift.close_time || new Date())]]
  }
  // the compact summary for the receipt printer
  function printShiftSummary(shift, r) {
    var d = (r && r.drawer) || {}, orders = (r && r.shiftOrders) || [], ts = typeSales(orders), pays = methodSummary(orders), pur = shiftPurch[shift.id]
    var expected = r.expectedCash != null ? r.expectedCash : nz(shift.expected_cash), actual = nz(shift.closing_cash), diff = money(actual - expected)
    var sr = shiftRefunds[shift.id], refunds = sr ? sr.list.reduce(function (a, x) { return a + nz(x.total_amount) }, 0) : nz(r.refunds)
    return window.__posPrintReport('تقرير ملخص إغلاق الوردية', function (sz) {
      return [{ t: 'banner', text: 'تقرير ملخص إغلاق الوردية', size: sz.name },
        { t: 'rows', rows: shiftHead(shift), size: sz.base },
        { t: 'box', size: sz.base + 1, rows: [['إجمالي المبيعات', fmt2(r.totalSales)], ['مبيعات التيك أواي', fmt2(ts.takeaway)], ['مبيعات الصالة', fmt2(ts.dine_in)], ['مبيعات الدليفري', fmt2(ts.delivery)]] },
        { t: 'box', size: sz.base + 1, rows: [['المصروفات', fmt2(r.expensesTotal)], ['المرتجعات', fmt2(refunds)], ['المشتريات', fmt2(pur ? pur.total : 0)], ['إجمالي خدمة التوصيل', fmt2(d.deliveryService || 0)]] },
        { t: 'box', size: sz.base + 1, rows: [['النقدية المتوقعة', fmt2(expected)], ['النقدية الفعلية', fmt2(actual)], [diff < 0 ? 'العجز' : diff > 0 ? 'الزيادة' : 'العجز / الزيادة', diff ? fmt2(Math.abs(diff)) : 'مطابق']] },
        { t: 'text', text: 'ملخص طرق الدفع', size: sz.base + 1, bold: true, align: 'center' },
        { t: 'rows', rows: Object.keys(pays).map(function (k) { return [k, fmt2(pays[k])] }), size: sz.base },
        { t: 'dash' }]
    })
  }
  // items sold, grouped by category: net of refunds (refunds listed on their own), cancelled items never counted
  async function printItemsByCategory(shift, r) {
    var cat = await loadCatalog(true)
    var groups = {}, byKey = {}
    var keyOf = function (l) { return String(l.product_id || l.name || '') + '|' + String(l.size_name || '') }
    var nameOf = function (l) { var n = l.name || ''; if (l.size_name && n.indexOf('(' + l.size_name + ')') < 0) n += ' (' + l.size_name + ')'; return n }
    ;((r && r.shiftOrders) || []).forEach(function (o) {
      if (o.status === 'cancelled' || o.is_held) return
      ;(o.items || []).forEach(function (l) {
        if (l.cancelled || l.status === 'cancelled' || !(nz(l.quantity) > 0)) return
        var k = keyOf(l), it = byKey[k]
        if (!it) {
          var p = cat.products[l.product_id] || {}, c = cat.categories[p.category_id] || {}
          it = byKey[k] = { name: nameOf(l), cat: c.name || p.category_name || 'بدون قسم', qty: 0, total: 0, rq: 0, rt: 0 }
        }
        it.qty += nz(l.quantity); it.total += nz(l.total)
      })
    })
    var sr = shiftRefunds[shift.id], refundItems = []
    ;((sr && sr.list) || []).forEach(function (x) {
      ;(x.items || []).forEach(function (l) {
        var k = keyOf(l), it = byKey[k], q = nz(l.quantity), v = nz(l.total != null ? l.total : nz(l.price) * q)
        if (it) { it.rq += q; it.rt += v }
        refundItems.push({ name: nameOf(l), qty: q, total: v })
      })
    })
    Object.keys(byKey).forEach(function (k) { var it = byKey[k]; (groups[it.cat] = groups[it.cat] || []).push(it) })
    var refundsTotal = sr ? sr.list.reduce(function (a, x) { return a + nz(x.total_amount) }, 0) : nz(r && r.refunds)
    var gross = Object.keys(byKey).reduce(function (a, k) { return a + byKey[k].total }, 0)
    return window.__posPrintReport('تقرير الأصناف', function (sz) {
      var out = [{ t: 'banner', text: 'تقرير الأصناف حسب القسم', size: sz.name }, { t: 'rows', rows: shiftHead(shift), size: sz.base }]
      Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, 'ar') }).forEach(function (g) {
        var list = groups[g].sort(function (a, b) { return b.qty - a.qty }), sum = list.reduce(function (a, it) { return a + it.total - it.rt }, 0)
        out.push({ t: 'bar', k: g, v: fmt2(sum) })
        out.push({ t: 'items', head: ['الصنف', 'الكمية', 'مرتجع', 'الإجمالي'], rows: list.map(function (it) { return { name: it.name, mods: [], qty: kQty(it.qty - it.rq), price: it.rq ? kQty(it.rq) : '-', total: fmt2(it.total - it.rt) } }) })
      })
      if (refundItems.length || refundsTotal) {
        out.push({ t: 'text', text: 'المرتجعات', size: sz.base + 2, bold: true, align: 'center' })
        if (refundItems.length) out.push({ t: 'rows', rows: refundItems.map(function (x) { return [x.name + ' × ' + kQty(x.qty), fmt2(x.total)] }), size: sz.base })
        out.push({ t: 'box', rows: [['إجمالي المرتجعات', fmt2(refundsTotal)]], size: sz.base + 1 })
      }
      out.push({ t: 'bar', k: 'الإجمالي العام (بعد المرتجعات)', v: fmt2(gross - refundsTotal) }, { t: 'dash' })
      return out
    })
  }
  // raw materials: (a) used in the shift — from the recipes of what was sold (the same calculation the stock deduction
  // uses), plus manual adjustments / waste in the shift; (b) what is left in stock now
  async function rawMaterialData(shift, r) {
    var lines = []
    ;((r && r.shiftOrders) || []).forEach(function (o) { if (o.status !== 'cancelled' && !o.is_held) lines = lines.concat(o.items || []) })
    var res = window.__posRecipeDeltas ? await window.__posRecipeDeltas(lines) : { deltas: new Map(), matById: new Map() }
    var mats = await api('GET', 'RawMaterial?limit=100000').catch(function () { return [] })
    var from = new Date(shift.open_time || shift.created_date).getTime(), to = shift.close_time ? new Date(shift.close_time).getTime() : Date.now()
    var adj = (await api('GET', 'InventoryAdjustment?limit=100000').catch(function () { return [] })).filter(function (a) { var t = new Date(a.created_date).getTime(); return t >= from && t <= to + 60000 })
    var byId = {}; (mats || []).forEach(function (m) { byId[m.id] = m })
    var used = []
    res.deltas.forEach(function (q, id) { var m = byId[id] || res.matById.get(String(id)) || {}; used.push({ name: m.name || '', qty: q, unit: m.base_unit || m.unit || '', cost: nz(m.avg_cost), src: 'مبيعات' }) })
    adj.forEach(function (a) { if (nz(a.delta) < 0) { var m = byId[a.raw_material_id] || {}; used.push({ name: m.name || a.raw_material_name || '', qty: -nz(a.delta), unit: m.base_unit || a.unit || '', cost: nz(m.avg_cost), src: a.type === 'waste' ? 'هالك' : 'تسوية' }) } })
    var stock = (mats || []).filter(function (m) { return m.active !== false }).map(function (m) { return { name: m.name, qty: nz(m.current_stock), unit: m.base_unit || '', cost: nz(m.avg_cost) } })
    return { used: used, stock: stock }
  }
  async function printRawMaterials(shift, r) {
    var x = await rawMaterialData(shift, r)
    var q3 = function (v) { return String(Math.round(nz(v) * 1000) / 1000) }
    return window.__posPrintReport('تقرير حركة واستهلاك المواد الخام', function (sz) {
      var usedVal = x.used.reduce(function (a, u) { return a + u.qty * u.cost }, 0), stockVal = x.stock.reduce(function (a, s) { return a + s.qty * s.cost }, 0)
      return [{ t: 'banner', text: 'تقرير حركة واستهلاك المواد الخام', size: sz.name }, { t: 'rows', rows: shiftHead(shift), size: sz.base },
        { t: 'text', text: 'أ) المواد المستهلكة', size: sz.base + 2, bold: true, align: 'center' },
        x.used.length ? { t: 'items', head: ['المادة', 'الكمية', 'الوحدة', 'القيمة'], rows: x.used.map(function (u) { return { name: u.name, mods: u.src !== 'مبيعات' ? [u.src] : [], qty: q3(u.qty), price: u.unit, total: u.cost ? fmt2(u.qty * u.cost) : '-' } }) } : { t: 'text', text: 'لا يوجد استهلاك', size: sz.base, align: 'center' },
        { t: 'bar', k: 'إجمالي قيمة المستهلك', v: fmt2(usedVal) },
        { t: 'text', text: 'ب) الرصيد المتبقي', size: sz.base + 2, bold: true, align: 'center' },
        x.stock.length ? { t: 'items', head: ['المادة', 'الرصيد', 'الوحدة', 'القيمة'], rows: x.stock.map(function (s) { return { name: s.name, mods: [], qty: q3(s.qty), price: s.unit, total: s.cost ? fmt2(s.qty * s.cost) : '-' } }) } : { t: 'text', text: 'لا توجد مواد خام', size: sz.base, align: 'center' },
        { t: 'bar', k: 'إجمالي قيمة المخزون', v: fmt2(stockVal) }, { t: 'dash' }]
    })
  }
  window.__posRawMaterialsReport = printRawMaterials
  window.__posItemsByCategory = printItemsByCategory
  window.__posShiftSummary = printShiftSummary
  function chooseShiftReport() {
    return new Promise(function (resolve) {
      var w = smallModal('<h3>طباعة تقرير إغلاق الوردية</h3><div class="pos-mini-act" style="flex-direction:column">' +
        '<button data-k="summary" style="background:#05a4fa;color:#fff">طباعة تقرير ملخص</button><button data-k="detailed" style="background:#16a34a;color:#fff">طباعة تقرير تفصيلي</button></div>' +
        '<label style="display:flex;gap:6px;align-items:center;margin-top:8px"><input type="checkbox" data-f="raw" /> طباعة تقرير حركة واستهلاك المواد الخام أيضًا</label>')
      w.classList.add('pos-shift-choice')
      w.addEventListener('click', function (e) {
        var k = e.target.getAttribute && e.target.getAttribute('data-k'); if (!k) return
        var raw = w.querySelector('[data-f=raw]').checked
        w.remove(); resolve({ kind: k, raw: raw })
      })
    })
  }
  window.__posShiftPrintFlow = async function (shift, r, fns) {
    try { await Promise.all([window.__posLoadRefunds ? window.__posLoadRefunds(shift).catch(function () {}) : 0, loadShiftPurchases(shift).catch(function () {})]) } catch (e) {}
    var c = await chooseShiftReport()
    try { if (c.kind === 'summary') await printShiftSummary(shift, r); else await fns.detailed() } catch (e) { console.error('shift report', e); toast('تعذّرت طباعة تقرير الوردية: ' + (e.message || e)) }
    if (c.raw) { try { await printRawMaterials(shift, r) } catch (e) { console.error('raw report', e); toast('تعذّرت طباعة تقرير المواد الخام: ' + (e.message || e)) } }
    if (await askYesNo('هل تريد طباعة تقرير الأصناف؟', 'نعم، طباعة تقرير الأصناف', 'لا، إنهاء إغلاق الوردية')) {
      try { await printItemsByCategory(shift, r) } catch (e) { console.error('items report', e); toast('تعذّرت طباعة تقرير الأصناف: ' + (e.message || e)) }
    }
  }
  // the raw materials report on its own (raw materials screen): for the open shift, or today
  async function rawReportNow() {
    var open = await api('GET', 'Shift?q=' + encodeURIComponent(JSON.stringify({ status: 'open' }))).catch(function () { return [] })
    var shift = open && open[0]
    if (!shift) { var d = new Date(); d.setHours(0, 0, 0, 0); shift = { shift_number: '-', staff_name: (currentStaff() || {}).name || '', open_time: d.toISOString() } }
    var orders = await api('GET', 'Order?limit=100000').catch(function () { return [] })
    var from = new Date(shift.open_time).getTime()
    var mine = (orders || []).filter(function (o) { return shift.id ? o.shift_id === shift.id || o.shift_id === shift.server_id : new Date(o.created_date).getTime() >= from })
    return printRawMaterials(shift, { shiftOrders: mine.filter(function (o) { return o.status !== 'cancelled' && !o.is_held }) })
  }
  function placeRawReportBtn() {
    if (location.pathname !== '/raw-materials' || document.getElementById('pos-raw-report')) return
    var h = document.querySelector('main h1'); if (!h) return
    var b = document.createElement('button')
    b.id = 'pos-raw-report'; b.type = 'button'; b.textContent = 'تقرير حركة واستهلاك المواد الخام'
    b.className = 'pos-raw-report-btn'
    b.onclick = function () { b.disabled = true; rawReportNow().then(function (r) { if (r && r.ok === false) toast('تعذّرت الطباعة: ' + (r.error || '')); else toast('تم إرسال التقرير للطابعة', true) }).catch(function (e) { toast('تعذّرت الطباعة: ' + (e.message || e)) }).then(function () { b.disabled = false }) }
    h.parentElement.appendChild(b)
  }

  // Keyboard shortcut: Ctrl+Shift+L
  window.addEventListener('keydown', function (e) { if (e.ctrlKey && e.shiftKey && (e.key === 'L' || e.key === 'l')) { e.preventDefault(); setTheme(!isDark()) } })

  new MutationObserver(function () { if (document.body && document.body.getAttribute("data-route") !== location.pathname) document.body.setAttribute("data-route", location.pathname); tidy(); placeToggles(); placeCostingLink(); placeBackupLink(); placeModuleLinks(); placeSettingsExtraLink(); watchSignOut(); enforceCashierMode(); limitSaleTypes(); printSettingsOnly(); placeRefundBack(); hideDesktopOnly(); watchPurchases(); placeRawReportBtn(); routeReservations(); placeCaptainButton(); showEditBanner(); watchAddWindows(); scheduleGuard() }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] })
})()
