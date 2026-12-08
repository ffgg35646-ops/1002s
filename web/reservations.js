// الحجوزات — dine-in (table), takeaway (pickup time) and delivery (time + address) reservations with the
// customer, the order lines and notes. Edit, cancel, or turn a reservation into a real order: the cashier
// screen opens with the type, table, customer and lines filled in, and the order is saved there as usual.
// Near / due alerts on every screen come from web/offline-shim.js (reservation alerts).
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('rs-back', '/')
  if (!P.can('reservations')) { P.deny($('rs-main'), 'لا تملك صلاحية الحجوزات — يمنحها المدير من شاشة المستخدمين.'); return }

  var D = { list: [], tables: [], products: [] }
  var STATUS = { pending: ['في الانتظار', 'amber'], confirmed: ['مؤكد', 'green'], converted: ['تحوّل لطلب', 'green'], cancelled: ['ملغي', 'red'], seated: ['حضر', 'green'], completed: ['منتهي', 'green'] }
  var OPEN = { pending: 1, confirmed: 1 }
  $('rs-day').value = ''
  $('rs-lead').value = localStorage.getItem('res_alert_lead') || '30'

  function when(r) { return new Date((r.date || P.day(new Date())) + 'T' + (r.time || '00:00')) }
  function typeOf(r) { return r.type || 'dine_in' }
  function mins(r) { return Math.round((when(r) - Date.now()) / 60000) }
  function timing(r) {
    if (!OPEN[r.status || 'pending']) return ''
    var m = mins(r), lead = P.num($('rs-lead').value) || 30
    if (m < -15) return '<span class="pg-tag red">متأخر ' + (-m) + ' دقيقة</span>'
    if (m <= 0) return '<span class="pg-tag red">حان الموعد</span>'
    if (m <= lead) return '<span class="pg-tag amber">بعد ' + m + ' دقيقة</span>'
    return ''
  }
  function itemsTotal(r) { return (r.items || []).reduce(function (a, i) { return a + P.num(i.total) }, 0) }

  function filtered() {
    var day = $('rs-day').value, type = $('rs-type').value, st = $('rs-status').value, q = $('rs-q').value.trim()
    return D.list.filter(function (r) {
      var s = r.status || 'pending'
      return (!day || r.date === day) && (!type || typeOf(r) === type) && (st === 'open' ? OPEN[s] : !st || s === st) &&
        (!q || [r.customer_name, r.customer_phone].join(' ').indexOf(q) >= 0)
    }).sort(function (a, b) { return when(a) - when(b) })
  }
  function card(k, v) { return '<div class="cx-card"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>' }

  function render() {
    var rows = filtered(), today = P.day(new Date())
    var open = D.list.filter(function (r) { return OPEN[r.status || 'pending'] })
    $('rs-cards').innerHTML = card('حجوزات اليوم', open.filter(function (r) { return r.date === today }).length) +
      card('صالة', open.filter(function (r) { return typeOf(r) === 'dine_in' }).length) + card('تيك أواي', open.filter(function (r) { return typeOf(r) === 'takeaway' }).length) +
      card('دليفري', open.filter(function (r) { return typeOf(r) === 'delivery' }).length)
    $('rs-list').innerHTML = rows.length ? rows.map(function (r) {
      var s = STATUS[r.status || 'pending'] || [r.status, 'amber'], t = typeOf(r)
      return '<div class="rs-card rs-' + t + '"><div class="rs-head"><b>' + esc(P.TYPES[t]) + '</b> <span class="pg-tag ' + s[1] + '">' + esc(s[0]) + '</span> ' + timing(r) +
        '<span class="rs-when">' + esc(r.date || '') + ' — ' + esc(r.time || '') + '</span></div>' +
        '<div class="rs-who">' + esc(r.customer_name || 'بدون اسم') + (r.customer_phone ? ' • ' + esc(r.customer_phone) : '') + '</div>' +
        (t === 'dine_in' ? '<div class="pg-dim">طاولة ' + esc(r.table_number || '—') + (r.guests ? ' • ' + esc(r.guests) + ' أفراد' : '') + '</div>' : '') +
        (t === 'delivery' && r.customer_address ? '<div class="pg-dim">العنوان: ' + esc(r.customer_address) + '</div>' : '') +
        ((r.items || []).length ? '<div class="pg-dim">الطلب: ' + esc(r.items.map(function (i) { return i.quantity + '× ' + i.name }).join('، ')) + ' — ' + P.money(itemsTotal(r)) + '</div>' : '') +
        (r.notes ? '<div class="pg-dim">ملاحظات: ' + esc(r.notes) + '</div>' : '') +
        (OPEN[r.status || 'pending'] ? '<div class="rs-actions"><button class="cx-btn cx-primary" data-conv="' + esc(r.id) + '">تحويل إلى طلب</button><button class="cx-btn" data-edit="' + esc(r.id) + '">تعديل</button>' +
          (r.status !== 'confirmed' ? '<button class="cx-btn" data-ok="' + esc(r.id) + '">تأكيد</button>' : '') + '<button class="cx-btn rs-danger" data-cancel="' + esc(r.id) + '">إلغاء الحجز</button></div>' : '') + '</div>'
    }).join('') : '<div class="cx-body"><div class="cx-empty">لا توجد حجوزات بهذه الشروط</div></div>'
    bind('data-edit', function (r) { form(r) })
    bind('data-ok', function (r) { save(r.id, { status: 'confirmed' }) })
    bind('data-cancel', function (r) {
      var why = prompt('سبب إلغاء الحجز:', '')
      if (why === null) return
      save(r.id, { status: 'cancelled', cancel_reason: why, cancelled_by: P.staff.name, cancelled_at: new Date().toISOString() })
    })
    bind('data-conv', convert)
  }
  function bind(attr, fn) {
    ;[].forEach.call(document.querySelectorAll('[' + attr + ']'), function (b) {
      b.onclick = function () { var r = D.list.filter(function (x) { return x.id === b.getAttribute(attr) })[0]; if (r) fn(r) }
    })
  }
  function save(id, patch) { return P.api('PUT', 'Reservation/' + id, patch).then(load).catch(function (e) { alert('تعذّر الحفظ: ' + e.message) }) }

  // ── the reservation form ──
  var cur = null
  function form(r) {
    cur = JSON.parse(JSON.stringify(r || { type: 'dine_in', date: P.day(new Date()), time: '', guests: 2, items: [], status: 'pending' }))
    cur.items = cur.items || []
    var tableOpts = '<option value="">— اختر —</option>' + D.tables.map(function (t) { return '<option value="' + esc(t.id) + '"' + (t.id === cur.table_id ? ' selected' : '') + '>طاولة ' + esc(t.number) + (t.hall_name ? ' — ' + esc(t.hall_name) : '') + '</option>' }).join('')
    P.modal('<h2>' + (r ? 'تعديل الحجز' : 'حجز جديد') + '</h2><div class="rs-types">' +
      [['dine_in', 'صالة'], ['takeaway', 'تيك أواي'], ['delivery', 'دليفري']].map(function (t) { return '<button type="button" class="rs-type' + (cur.type === t[0] ? ' on' : '') + '" data-t="' + t[0] + '">' + t[1] + '</button>' }).join('') + '</div>' +
      '<div class="pg-form" style="border:0;padding:0;background:none">' +
      '<div class="pg-row"><label>اسم العميل<input id="rf-name" value="' + esc(cur.customer_name || '') + '" /></label><label>الهاتف<input id="rf-phone" inputmode="tel" value="' + esc(cur.customer_phone || '') + '" /></label></div>' +
      '<div class="pg-row"><label>التاريخ<input type="date" id="rf-date" value="' + esc(cur.date || '') + '" /></label><label id="rf-time-l">الوقت<input type="time" id="rf-time" value="' + esc(cur.time || '') + '" /></label></div>' +
      '<div class="pg-row rs-only-dine"><label>الطاولة<select id="rf-table">' + tableOpts + '</select></label><label>عدد الأفراد<input type="number" min="1" id="rf-guests" value="' + esc(cur.guests || 2) + '" /></label></div>' +
      '<label class="rs-only-delivery">العنوان<input id="rf-address" value="' + esc(cur.customer_address || '') + '" /></label>' +
      '<label>تفاصيل الطلب (اختياري)<input id="rf-search" placeholder="ابحث عن صنف لإضافته…" /></label><div id="rf-found" class="rs-found"></div><div id="rf-items"></div>' +
      '<label>ملاحظات<input id="rf-notes" value="' + esc(cur.notes || '') + '" /></label>' +
      '<div class="pg-msg bad" id="rf-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="rf-save" style="height:52px;font-size:17px">حفظ الحجز</button></div></div>')
    ;[].forEach.call(document.querySelectorAll('.rs-type'), function (b) {
      b.onclick = function () { cur.type = b.getAttribute('data-t'); [].forEach.call(document.querySelectorAll('.rs-type'), function (x) { x.classList.toggle('on', x === b) }); showType() }
    })
    $('rf-search').oninput = found
    $('rf-save').onclick = submit
    showType(); drawItems()
  }
  function showType() {
    ;[].forEach.call(document.querySelectorAll('.rs-only-dine'), function (e) { e.style.display = cur.type === 'dine_in' ? '' : 'none' })
    ;[].forEach.call(document.querySelectorAll('.rs-only-delivery'), function (e) { e.style.display = cur.type === 'delivery' ? '' : 'none' })
    $('rf-time-l').firstChild.textContent = cur.type === 'takeaway' ? 'وقت الاستلام' : cur.type === 'delivery' ? 'وقت التوصيل' : 'وقت الحجز'
  }
  function found() {
    var q = $('rf-search').value.trim()
    var list = q ? D.products.filter(function (p) { return (p.name || '').indexOf(q) >= 0 }).slice(0, 12) : []
    $('rf-found').innerHTML = list.map(function (p) {
      var sizes = p.sizes || []
      return sizes.length ? sizes.map(function (s, i) { return '<button type="button" class="rs-prod" data-p="' + esc(p.id) + '" data-s="' + i + '">' + esc(p.name) + ' (' + esc(s.name) + ')<small>' + P.money(s.price) + '</small></button>' }).join('')
        : '<button type="button" class="rs-prod" data-p="' + esc(p.id) + '">' + esc(p.name) + '<small>' + P.money(p.price) + '</small></button>'
    }).join('')
    ;[].forEach.call(document.querySelectorAll('.rs-prod'), function (b) {
      b.onclick = function () {
        var p = D.products.filter(function (x) { return x.id === b.getAttribute('data-p') })[0], si = b.getAttribute('data-s')
        var size = si != null ? (p.sizes || [])[+si] : null, price = size ? P.num(size.price) : P.num(p.price)
        var name = size ? p.name + ' (' + size.name + ')' : p.name
        var have = cur.items.filter(function (i) { return i.product_id === p.id && (i.size_name || '') === (size ? size.name : '') })[0]
        if (have) { have.quantity++; have.total = have.quantity * have.price } else cur.items.push({ product_id: p.id, name: name, price: price, quantity: 1, discount: 0, total: price, add_ons: [], notes: '', size_name: size ? size.name : '' })
        drawItems()
      }
    })
  }
  function drawItems() {
    $('rf-items').innerHTML = cur.items.length ? '<table class="pg-rtable"><tbody>' + cur.items.map(function (i, k) {
      return '<tr><td>' + esc(i.name) + '</td><td><button type="button" class="pg-mini" data-dec="' + k + '">−</button> <b>' + i.quantity + '</b> <button type="button" class="pg-mini" data-inc="' + k + '">+</button></td><td>' + P.money(i.total) + '</td></tr>'
    }).join('') + '<tr><td><b>الإجمالي</b></td><td></td><td><b>' + P.money(itemsTotal(cur)) + '</b></td></tr></tbody></table>' : ''
    ;[].forEach.call(document.querySelectorAll('[data-inc],[data-dec]'), function (b) {
      b.onclick = function () {
        var k = +(b.getAttribute('data-inc') || b.getAttribute('data-dec')), it = cur.items[k]
        it.quantity += b.hasAttribute('data-inc') ? 1 : -1
        if (it.quantity <= 0) cur.items.splice(k, 1); else it.total = it.quantity * it.price
        drawItems()
      }
    })
  }
  function submit() {
    var msg = $('rf-msg')
    cur.customer_name = $('rf-name').value.trim(); cur.customer_phone = $('rf-phone').value.trim()
    cur.date = $('rf-date').value; cur.time = $('rf-time').value; cur.notes = $('rf-notes').value.trim()
    if (cur.type === 'dine_in') {
      cur.table_id = $('rf-table').value; cur.guests = P.num($('rf-guests').value) || 1
      var t = D.tables.filter(function (x) { return x.id === cur.table_id })[0]; cur.table_number = t ? t.number : ''
    } else { cur.table_id = ''; cur.table_number = '' }
    cur.customer_address = cur.type === 'delivery' ? $('rf-address').value.trim() : ''
    if (!cur.customer_name && !cur.customer_phone) { msg.textContent = 'اكتب اسم العميل أو رقم الهاتف'; return }
    if (!cur.date || !cur.time) { msg.textContent = 'حدد التاريخ والوقت'; return }
    if (cur.type === 'dine_in' && !cur.table_id) { msg.textContent = 'اختر الطاولة'; return }
    if (cur.type === 'delivery' && !cur.customer_address) { msg.textContent = 'اكتب عنوان التوصيل'; return }
    if (cur.type === 'dine_in') {
      var clash = D.list.filter(function (r) { return r.id !== cur.id && OPEN[r.status || 'pending'] && r.table_id === cur.table_id && Math.abs(when(r) - when(cur)) < 90 * 60000 })[0]
      if (clash && !confirm('الطاولة محجوزة لـ ' + (clash.customer_name || '') + ' الساعة ' + clash.time + '. حفظ على أي حال؟')) return
    }
    var body = {}
    ;['type', 'customer_name', 'customer_phone', 'customer_address', 'date', 'time', 'table_id', 'table_number', 'guests', 'items', 'notes', 'status'].forEach(function (k) { body[k] = cur[k] })
    body.alerted = ''
    var req = cur.id ? P.api('PUT', 'Reservation/' + cur.id, body)
      : P.api('POST', 'Reservation', Object.assign(body, { restaurant_id: JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || undefined, created_by: P.staff.name }))
    req.then(function () { P.closeModal(true); load() }).catch(function (e) { msg.textContent = 'تعذّر الحفظ: ' + e.message })
  }

  // ── reservation → real order: the cashier screen opens with everything filled in ──
  function convert(r) {
    var t = typeOf(r), table = t === 'dine_in' ? D.tables.filter(function (x) { return x.id === r.table_id })[0] : null
    var cart = {
      type: t,
      table: table ? { id: table.id, number: table.number, hall_id: table.hall_id, hall_name: table.hall_name } : null,
      customer: t === 'dine_in' ? null : { name: r.customer_name || '', phone: r.customer_phone || '', address: r.customer_address || '', delivery_fee: 0, notes: r.notes || '' },
      items: r.items || []
    }
    P.api('PUT', 'Reservation/' + r.id, { status: 'converted', converted_at: new Date().toISOString(), converted_by: P.staff.name })
      .then(function () { return table ? P.api('PUT', 'Table/' + table.id, { status: 'occupied', opened_time: new Date().toISOString(), guests: r.guests || 0, customer_name: r.customer_name || '', customer_phone: r.customer_phone || '' }) : null })
      .then(function () { localStorage.setItem('elfares_load_cart', JSON.stringify(cart)); location.href = '/pos' })
      .catch(function (e) { alert('تعذّر التحويل: ' + e.message) })
  }

  function load() {
    return Promise.all([P.list('Reservation'), P.list('Table'), P.list('Product')]).then(function (r) {
      D.list = r[0]; D.tables = r[1].sort(function (a, b) { return String(a.number).localeCompare(String(b.number), 'ar', { numeric: true }) })
      D.products = r[2].filter(function (p) { return p.active !== false && p.is_active !== false })
      render()
    })
  }
  ;['rs-day', 'rs-type', 'rs-status'].forEach(function (id) { $(id).onchange = render })
  $('rs-q').oninput = render
  $('rs-lead').onchange = function () { localStorage.setItem('res_alert_lead', String(P.num($('rs-lead').value) || 30)); render() }
  $('rs-new').onclick = function () { form(null) }
  load()
  setInterval(render, 30000)
})()
