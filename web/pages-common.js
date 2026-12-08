// Shared helpers for the extra report screens (deleted.html, sales.html, refunds.html):
// REST access, staff/permissions, shifts, filters, the invoice view and the details window.
;(function () {
  'use strict'
  var P = (window.PG = {})
  P.$ = function (id) { return document.getElementById(id) }
  P.esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  P.num = function (v) { return Number(v) || 0 }
  P.money = function (v) { return (Math.round(P.num(v) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
  P.when = function (d) { d = new Date(d); return isNaN(d) ? '—' : d.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) }
  P.day = function (d) { d = new Date(d); if (isNaN(d)) return ''; return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
  P.TYPES = { dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }

  P.api = function (method, path, body) {
    var token = localStorage.getItem('base44_access_token') || ''
    return fetch('/api/apps/local/entities/' + path, { method: method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Staff-Token': sessionStorage.getItem('elfares_staff_token') || '' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j && j.message) || 'HTTP ' + r.status); return j }) })
  }
  P.list = function (entity, extra) { return P.api('GET', entity + '?limit=100000' + (extra || '')).then(mine).catch(function () { return [] }) }
  P.setting = function (key, fallback) {
    return P.api('GET', 'AppSettings?q=' + encodeURIComponent(JSON.stringify({ key: key }))).then(function (l) {
      return l && l[0] && l[0].value != null ? l[0].value : fallback
    }).catch(function () { return fallback })
  }
  // one AppSettings record per key: updated in place, created the first time
  P.saveSetting = function (key, value) {
    return P.api('GET', 'AppSettings?q=' + encodeURIComponent(JSON.stringify({ key: key }))).then(function (l) {
      if (l && l[0]) return P.api('PUT', 'AppSettings/' + l[0].id, { value: value })
      return P.api('POST', 'AppSettings', { key: key, value: value, restaurant_id: RID || undefined })
    })
  }
  // ── treasury: one movement = the payment method's balance ($inc, atomic) + one WalletTransaction ──
  P.methods = function () {
    return P.list('PaymentMethod').then(function (l) { return l.filter(function (m) { return m.active !== false && m.is_active !== false }).sort(function (a, b) { return P.num(a.sort_order) - P.num(b.sort_order) }) })
  }
  P.openShift = function () { return P.list('Shift').then(function (l) { return l.filter(function (s) { return s.status === 'open' })[0] || null }) }
  // amount > 0 = money in (deposit), < 0 = money out (withdrawal). extra: source, ref fields, description.
  P.moveMoney = function (method, amount, extra) {
    amount = Math.round(P.num(amount) * 100) / 100
    if (!method || !amount) return Promise.resolve(null)
    return P.openShift().then(function (shift) {
      return P.api('PUT', 'PaymentMethod/' + method.id, { $inc: { balance: amount } }).then(function () {
        return P.api('POST', 'WalletTransaction', Object.assign({
          restaurant_id: RID || undefined, shift_id: shift ? shift.id : '', payment_method_id: method.id, payment_method_name: method.name,
          type: amount > 0 ? 'deposit' : 'withdrawal', amount: Math.abs(amount), staff_id: P.staff && P.staff.id, staff_name: P.staff && P.staff.name
        }, extra || {}))
      })
    })
  }
  P.methodOptions = function (methods, selected) {
    return methods.map(function (m) { return '<option value="' + P.esc(m.id) + '"' + (m.id === selected ? ' selected' : '') + '>' + P.esc(m.name) + '</option>' }).join('')
  }
  P.rid = function () { return RID || undefined }
  var RID = ''
  try { RID = JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || '' } catch (e) {}
  function mine(list) { return (list || []).filter(function (x) { return !RID || !x.restaurant_id || x.restaurant_id === RID }) }

  // ── who is signed in, and what they may see ──
  P.staff = null
  try { P.staff = JSON.parse(sessionStorage.getItem('elfares_staff') || 'null') } catch (e) {}
  // same rule as the app: saved permissions, else the role's defaults; a manager has all unless one is switched off
  // same keys and defaults as electron/permissions.ts (the server checks every request too)
  var ROLE_DEFAULTS = {
    cashier: { pos: true, create_sale: true, sell_takeaway: true, sell_dine_in: true, sell_delivery: true, close_shift: true, refunds: false, expenses: false, delete_cart_item: true, cancel_item_takeaway: true, cancel_item_dine_in: true, cancel_item_delivery: true },
    waiter: { pos: true, halls: true, kitchen: true, create_sale: true, sell_dine_in: true, delete_cart_item: true, cancel_item_dine_in: true },
    kitchen: { pos: true, kitchen: true },
    delivery: { pos: true, delivery: true, create_sale: true, sell_delivery: true, delete_cart_item: true, cancel_item_delivery: true }
  }
  P.can = function (perm) {
    var s = P.staff; if (!s) return false
    var p = s.permissions && Object.keys(s.permissions).length ? s.permissions : ROLE_DEFAULTS[s.role] || {}
    if (s.role === 'manager') return perm === 'cashier_only' ? false : p[perm] !== false
    return p[perm] === true
  }
  // no server session, or cashier mode: these screens are not for this person
  if (!sessionStorage.getItem('elfares_staff_token')) P.staff = null
  if (P.staff && P.can('cashier_only')) location.replace('/pos')
  P.isManager = function () { return !!P.staff && P.staff.role === 'manager' }
  P.deny = function (el, text) { el.innerHTML = '<div class="cx-body"><div class="cx-empty">' + P.esc(text) + '</div></div>' }

  // A manager password unlocks sensitive details once per screen (a manager signed in passes directly).
  var unlocked = false
  P.managerGate = function () {
    if (unlocked || P.isManager()) return Promise.resolve(true)
    return new Promise(function (resolve) {
      P.modal('<h2>صلاحية المدير</h2><p class="pg-note">تفاصيل الفواتير تحتاج كلمة سر مدير.</p>' +
        '<input id="pg-gate-pass" type="password" inputmode="numeric" class="pg-gate-input" placeholder="كلمة سر المدير" autofocus />' +
        '<div class="pg-msg bad" id="pg-gate-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="pg-gate-ok">تأكيد</button></div>', function () { resolve(false) })
      var go = function () {
        var pass = P.$('pg-gate-pass').value
        // the same password as the system's protected operations (Settings → حماية العمليات), 1234 by default
        P.setting('protected_ops_password', '1234').then(function (want) {
          if (pass && pass === String(want)) { unlocked = true; P.closeModal(true); resolve(true) } else P.$('pg-gate-msg').textContent = 'كلمة السر غير صحيحة'
        })
      }
      P.$('pg-gate-ok').onclick = go
      P.$('pg-gate-pass').onkeydown = function (e) { if (e.key === 'Enter') go() }
    })
  }

  // ── shifts and date filters ──
  P.shiftLabel = function (s) { return 'وردية ' + (s.shift_number || '') + ' — ' + (s.staff_name || '') + ' — ' + P.when(s.open_time || s.created_date) }
  P.fillShifts = function (select, shifts) {
    var sorted = shifts.slice().sort(function (a, b) { return new Date(b.open_time || b.created_date) - new Date(a.open_time || a.created_date) })
    select.innerHTML = '<option value="">كل الورديات</option>' + sorted.map(function (s) { return '<option value="' + P.esc(s.id) + '">' + P.esc(P.shiftLabel(s)) + '</option>' }).join('')
  }
  // the shift a record belongs to: its shift_id, or the shift that was open at that time
  P.inShift = function (rec, shift, when) {
    if (!shift) return true
    if (rec.shift_id) return String(rec.shift_id) === String(shift.id)
    var t = new Date(when || rec.created_date).getTime(), a = new Date(shift.open_time || shift.created_date).getTime()
    var b = shift.close_time ? new Date(shift.close_time).getTime() : Infinity
    return t >= a && t <= b
  }
  P.inDays = function (when, from, to) {
    var d = P.day(when)
    return (!from || d >= from) && (!to || d <= to)
  }

  // ── the invoice as printed: lines, sizes, add-ons and totals ──
  P.receipt = function (o, opts) {
    opts = opts || {}
    var rows = (o.items || []).map(function (l) {
      var name = P.esc(l.name || '')
      if (l.size_name && String(l.name || '').indexOf('(' + l.size_name + ')') < 0) name += ' <span class="pg-dim">(' + P.esc(l.size_name) + ')</span>'
      var extra = []
      if (l.add_ons && l.add_ons.length) extra.push('+ ' + l.add_ons.map(function (a) { return P.esc(a.name) + (a.price ? ' (' + P.money(a.price) + ')' : '') }).join('، '))
      if (l.notes) extra.push('ملاحظة: ' + P.esc(l.notes))
      if (P.num(l.discount) > 0) extra.push('خصم: ' + P.money(l.discount))
      if (l.auto_discount) extra.push('خصم تلقائي: ' + P.esc(l.auto_discount))
      if (l.op) extra.push('<b>' + P.esc(l.op) + '</b>')
      return '<tr><td>' + name + (extra.length ? '<div class="pg-dim">' + extra.join('<br>') + '</div>' : '') + '</td><td>' + P.esc(l.quantity) + '</td><td>' + P.money(l.price) + '</td><td>' + P.money(l.total) + '</td></tr>'
    }).join('')
    var pays = (o.mixed_payments || []).filter(function (p) { return P.num(p.amount) > 0 }).map(function (p) { return P.esc(p.method_name) + ' ' + P.money(p.amount) }).join(' + ') || P.esc(o.payment_method_name || '')
    var tot = function (k, v, neg) { return P.num(v) ? '<div><span>' + k + '</span><b>' + (neg ? '- ' : '') + P.money(v) + '</b></div>' : '' }
    return '<div class="pg-receipt">' +
      (opts.banner ? '<div class="pg-banner">' + P.esc(opts.banner) + '</div>' : '') +
      '<div class="pg-rhead">' +
        '<div><span>رقم الفاتورة</span><b>' + P.esc(o.invoice_number || '—') + '</b></div>' +
        '<div><span>رقم الطلب</span><b>' + P.esc(o.order_number || o.shift_order_number || '—') + '</b></div>' +
        '<div><span>النوع</span><b>' + P.esc(P.TYPES[o.type] || o.type || '—') + (o.table_number ? ' — طاولة ' + P.esc(o.table_number) : '') + '</b></div>' +
        '<div><span>التاريخ</span><b>' + P.when(o.created_date) + '</b></div>' +
        '<div><span>الكاشير</span><b>' + P.esc(o.staff_name || '—') + '</b></div>' +
        (o.customer_name ? '<div><span>العميل</span><b>' + P.esc(o.customer_name) + (o.customer_phone ? ' — ' + P.esc(o.customer_phone) : '') + '</b></div>' : '') +
        (o.customer_address ? '<div><span>العنوان</span><b>' + P.esc(o.customer_address) + '</b></div>' : '') +
      '</div>' +
      '<table class="pg-rtable"><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>القيمة</th></tr></thead><tbody>' + (rows || '<tr><td colspan="4">لا توجد أصناف</td></tr>') + '</tbody></table>' +
      '<div class="pg-rtot">' +
        '<div><span>إجمالي الأصناف</span><b>' + P.money(o.subtotal != null ? o.subtotal : (o.items || []).reduce(function (a, l) { return a + P.num(l.total) }, 0)) + '</b></div>' +
        tot('الخصم', o.discount, true) + tot('الخدمة', o.service) + tot('الضريبة', o.tax) + tot('رسوم التوصيل', o.delivery_fee) +
        '<div class="pg-net"><span>الصافي</span><b>' + P.money(o.total) + '</b></div>' +
        (pays ? '<div><span>طريقة الدفع</span><b>' + pays + '</b></div>' : '') +
        (o.notes ? '<div><span>ملاحظات</span><b>' + P.esc(o.notes) + '</b></div>' : '') +
      '</div></div>'
  }

  // ── the details window (stays open until × / إغلاق) and printing just its content ──
  var onClose = null
  P.modal = function (html, closeCb) {
    P.closeModal(true)
    onClose = closeCb || null
    var wrap = document.createElement('div')
    wrap.className = 'pg-modal-wrap'
    wrap.id = 'pg-modal'
    wrap.innerHTML = '<div class="pg-modal"><button class="pg-x" id="pg-x" title="إغلاق">×</button><div id="pg-modal-body">' + html + '</div></div>'
    document.body.appendChild(wrap)
    P.$('pg-x').onclick = function () { P.closeModal() }
  }
  P.closeModal = function (silent) {
    var m = P.$('pg-modal'); if (m) m.remove()
    var cb = onClose; onClose = null
    if (!silent && cb) cb()
  }
  P.printHtml = function (title, html) {
    var w = window.open('', '_blank', 'width=420,height=700')
    if (!w) { window.print(); return }
    var css = '<style>body{font-family:Cairo,Tahoma,sans-serif;direction:rtl;margin:8px;color:#000}h1{font-size:16px;text-align:center;margin:4px 0}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px dashed #999;padding:3px;text-align:right;vertical-align:top}.pg-dim{color:#444;font-size:11px}.pg-rhead div,.pg-rtot div{display:flex;justify-content:space-between;font-size:12px;padding:1px 0}.pg-net{font-size:15px!important;font-weight:800;border-top:1px solid #000}.pg-banner{text-align:center;font-weight:800;border:2px solid #000;padding:3px;margin-bottom:6px}.pg-receipt{margin-bottom:14px;page-break-inside:avoid}</style>'
    w.document.write('<!doctype html><html dir="rtl"><head><meta charset="utf-8"><title>' + P.esc(title) + '</title>' + css + '</head><body><h1>' + P.esc(title) + '</h1>' + html + '</body></html>')
    w.document.close()
    setTimeout(function () { w.focus(); w.print() }, 300)
  }
  P.back = function (id, path) { var b = P.$(id); if (b) b.onclick = function () { location.href = path || '/' } }
})()
