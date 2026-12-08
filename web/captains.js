// الكباتن — captains are waiters, separate from the cashier users (entity "Captain").
// تكويد الكباتن: name, phone, other details, active, fixed tables (none = no fixed table).
// حساب الكابتن: per captain, the tables served, the orders served and their totals; a captain opens his orders.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('cp-back', '/halls')
  if (!P.can('captains')) { P.deny($('cp-main'), 'لا تملك صلاحية الكباتن وحساب الكابتن — يمنحها المدير من شاشة المستخدمين.'); return }
  var canManage = P.isManager() || P.can('captains')

  var D = { captains: [], tables: [], orders: [], shifts: [] }, editing = null, tab = 'account'
  $('cp-from').value = $('cp-to').value = P.day(new Date())

  function tableNo(id) { var t = D.tables.filter(function (x) { return x.id === id })[0]; return t ? t.number : '?' }
  // an order belongs to the captain stamped on it; older orders without one go to the table's fixed captain
  function captainOf(o) {
    if (o.captain_name) return o.captain_name
    var c = D.captains.filter(function (x) { return (x.table_ids || []).indexOf(o.table_id) >= 0 })[0]
    return c ? c.name : ''
  }

  function account() {
    var from = $('cp-from').value, to = $('cp-to').value, shift = D.shifts.filter(function (s) { return s.id === $('cp-shift').value })[0]
    var orders = D.orders.filter(function (o) { return o.type === 'dine_in' && o.status !== 'cancelled' && !o.is_held && P.inDays(o.created_date, from, to) && P.inShift(o, shift) })
    var by = {}
    D.captains.forEach(function (c) { by[c.name] = { c: c, orders: [], tables: {} } })
    orders.forEach(function (o) {
      var n = captainOf(o); if (!n) n = '— بدون كابتن —'
      by[n] = by[n] || { c: { name: n }, orders: [], tables: {} }
      by[n].orders.push(o); if (o.table_id) by[n].tables[o.table_id] = 1
    })
    var names = Object.keys(by).filter(function (n) { return by[n].orders.length || by[n].c.id })
    var total = orders.reduce(function (a, o) { return a + P.num(o.total) }, 0)
    $('cp-cards').innerHTML = '<div class="cx-card"><span>طلبات الصالة</span><strong>' + orders.length + '</strong></div><div class="cx-card"><span>إجمالي الصالة</span><strong>' + P.money(total) + '</strong></div>' +
      '<div class="cx-card"><span>الكباتن النشطون</span><strong>' + D.captains.filter(function (c) { return c.active !== false }).length + '</strong></div>'
    $('cp-list').innerHTML = names.length ? '<table><thead><tr><th>الكابتن</th><th>الحالة</th><th>الطاولات الثابتة</th><th>طاولات خدمها</th><th>عدد الطلبات</th><th>الإجمالي</th><th>الخدمة</th><th>متوسط الطلب</th></tr></thead><tbody>' +
      names.map(function (n) {
        var x = by[n], sum = x.orders.reduce(function (a, o) { return a + P.num(o.total) }, 0), svc = x.orders.reduce(function (a, o) { return a + P.num(o.service) }, 0)
        return '<tr class="cx-click" data-cap="' + esc(n) + '"><td><span class="pg-link">' + esc(n) + '</span></td><td>' + (x.c.id ? (x.c.active === false ? '<span class="pg-tag red">غير نشط</span>' : '<span class="pg-tag green">نشط</span>') : '—') +
          '</td><td>' + esc((x.c.table_ids || []).map(tableNo).join('، ') || 'بدون طاولة ثابتة') + '</td><td>' + esc(Object.keys(x.tables).map(tableNo).join('، ') || '—') +
          '</td><td>' + x.orders.length + '</td><td><b>' + P.money(sum) + '</b></td><td>' + P.money(svc) + '</td><td>' + (x.orders.length ? P.money(sum / x.orders.length) : '—') + '</td></tr>'
      }).join('') + '</tbody></table>' : '<div class="cx-empty">لا توجد بيانات — أضف الكباتن من "تكويد الكباتن"</div>'
    ;[].forEach.call(document.querySelectorAll('tr[data-cap]'), function (tr) { tr.onclick = function () { details(by[tr.getAttribute('data-cap')], tr.getAttribute('data-cap')) } })
  }
  function details(x, name) {
    var rows = x.orders.slice().sort(function (a, b) { return new Date(a.created_date) - new Date(b.created_date) })
    var sum = rows.reduce(function (a, o) { return a + P.num(o.total) }, 0)
    var html = '<div class="pg-rhead"><div><span>الكابتن</span><b>' + esc(name) + '</b></div>' + (x.c.phone ? '<div><span>الهاتف</span><b>' + esc(x.c.phone) + '</b></div>' : '') +
      '<div><span>الفترة</span><b>' + esc($('cp-from').value + ' → ' + $('cp-to').value) + '</b></div><div><span>عدد الطلبات</span><b>' + rows.length + '</b></div><div><span>الإجمالي</span><b>' + P.money(sum) + '</b></div></div>' +
      '<table class="pg-rtable"><thead><tr><th>الفاتورة</th><th>الطاولة</th><th>الوقت</th><th>الحالة</th><th>الإجمالي</th></tr></thead><tbody>' +
      rows.map(function (o) { return '<tr><td>' + esc(o.invoice_number || 'طلب ' + (o.order_number || '')) + '</td><td>' + esc(o.table_number || tableNo(o.table_id)) + '</td><td>' + P.when(o.created_date) + '</td><td>' + (o.status === 'delivered' ? 'مدفوع' : 'مفتوح') + '</td><td>' + P.money(o.total) + '</td></tr>' }).join('') + '</tbody></table>'
    P.modal('<h2>حساب الكابتن — ' + esc(name) + '</h2>' + html + '<div class="pg-actions" style="margin-top:12px"><button class="cx-btn cx-primary" id="cp-print-one">طباعة حساب الكابتن</button></div>')
    $('cp-print-one').onclick = function () { P.printHtml('حساب الكابتن — ' + name, html) }
  }

  // ── coding captains ──
  function people() {
    $('cp-people').innerHTML = D.captains.length ? '<table><thead><tr><th>الاسم</th><th>الهاتف</th><th>الطاولات الثابتة</th><th>الحالة</th><th></th></tr></thead><tbody>' +
      D.captains.map(function (c) {
        return '<tr><td><b>' + esc(c.name) + '</b>' + (c.notes ? '<div class="pg-dim">' + esc(c.notes) + '</div>' : '') + '</td><td>' + esc(c.phone || '—') + '</td><td>' + esc((c.table_ids || []).map(tableNo).join('، ') || 'بدون طاولة ثابتة') +
          '</td><td>' + (c.active === false ? '<span class="pg-tag red">غير نشط</span>' : '<span class="pg-tag green">نشط</span>') + '</td><td><button class="pg-mini" data-edit="' + esc(c.id) + '">تعديل</button> <button class="pg-mini" data-toggle="' + esc(c.id) + '">' + (c.active === false ? 'تنشيط' : 'إيقاف') + '</button></td></tr>'
      }).join('') + '</tbody></table>' : '<div class="cx-empty">لا يوجد كباتن بعد</div>'
    ;[].forEach.call(document.querySelectorAll('[data-edit]'), function (b) { b.onclick = function () { fill(D.captains.filter(function (c) { return c.id === b.getAttribute('data-edit') })[0]) } })
    ;[].forEach.call(document.querySelectorAll('[data-toggle]'), function (b) {
      b.onclick = function () { var c = D.captains.filter(function (x) { return x.id === b.getAttribute('data-toggle') })[0]; P.api('PUT', 'Captain/' + c.id, { active: c.active === false }).then(load) }
    })
  }
  function fill(c) {
    editing = c || null
    $('cp-form-title').textContent = c ? 'تعديل الكابتن' : 'كابتن جديد'
    $('cp-name').value = c ? c.name : ''; $('cp-phone').value = c ? c.phone || '' : ''; $('cp-notes').value = c ? c.notes || '' : ''
    $('cp-active').checked = !c || c.active !== false
    var mine = c ? c.table_ids || [] : []
    // a fixed table belongs to one captain only
    var taken = {}; D.captains.forEach(function (x) { if (!c || x.id !== c.id) (x.table_ids || []).forEach(function (t) { taken[t] = x.name }) })
    $('cp-tables').innerHTML = D.tables.map(function (t) {
      return '<label' + (taken[t.id] ? ' title="مع ' + esc(taken[t.id]) + '" style="opacity:.45"' : '') + '><input type="checkbox" value="' + esc(t.id) + '"' + (mine.indexOf(t.id) >= 0 ? ' checked' : '') + (taken[t.id] ? ' disabled' : '') + ' /> طاولة ' + esc(t.number) + (taken[t.id] ? ' (' + esc(taken[t.id]) + ')' : '') + '</label>'
    }).join('') || '<span class="pg-note">لا توجد طاولات</span>'
    $('cp-msg').textContent = ''
  }
  $('cp-form').onsubmit = function (e) {
    e.preventDefault()
    if (!canManage) { $('cp-msg').className = 'pg-msg bad'; $('cp-msg').textContent = 'تكويد الكباتن للمدير أو لمن له صلاحية الكباتن'; return }
    var name = $('cp-name').value.trim()
    if (!name) return
    if (D.captains.some(function (c) { return c.name === name && (!editing || c.id !== editing.id) })) { $('cp-msg').className = 'pg-msg bad'; $('cp-msg').textContent = 'يوجد كابتن بنفس الاسم'; return }
    var body = { name: name, phone: $('cp-phone').value.trim(), notes: $('cp-notes').value.trim(), active: $('cp-active').checked,
      table_ids: [].map.call(document.querySelectorAll('#cp-tables input:checked'), function (i) { return i.value }) }
    var req = editing ? P.api('PUT', 'Captain/' + editing.id, body) : P.api('POST', 'Captain', Object.assign(body, { restaurant_id: JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || undefined }))
    req.then(function () { $('cp-msg').className = 'pg-msg ok'; $('cp-msg').textContent = 'تم الحفظ'; return load() }).then(function () { fill(null) })
      .catch(function (err) { $('cp-msg').className = 'pg-msg bad'; $('cp-msg').textContent = 'تعذّر الحفظ: ' + err.message })
  }
  $('cp-reset').onclick = function () { fill(null) }

  ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (b) {
    b.onclick = function () {
      tab = b.getAttribute('data-tab')
      ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (x) { x.classList.toggle('active', x === b) })
      $('cp-account').style.display = tab === 'account' ? '' : 'none'; $('cp-manage').style.display = tab === 'manage' ? '' : 'none'
    }
  })
  ;['cp-from', 'cp-to', 'cp-shift'].forEach(function (id) { $(id).onchange = account })
  $('cp-print').onclick = function () { P.printHtml('حساب الكباتن', $('cp-cards').outerHTML + $('cp-list').innerHTML) }

  function load() {
    return Promise.all([P.list('Captain'), P.list('Table'), P.list('Order', '&fields=id,type,status,is_held,table_id,table_number,captain_name,total,service,invoice_number,order_number,created_date,shift_id'), P.list('Shift')]).then(function (r) {
      D.captains = r[0].sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar') })
      D.tables = r[1].sort(function (a, b) { return String(a.number).localeCompare(String(b.number), 'ar', { numeric: true }) })
      D.orders = r[2]; D.shifts = r[3]
      if (!$('cp-shift').options.length) P.fillShifts($('cp-shift'), D.shifts)
      account(); people(); if (!editing) fill(null)
    })
  }
  load()
})()
