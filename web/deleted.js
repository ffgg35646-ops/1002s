// حذف الأصناف والفواتير — deleted lines (DeletedItemLog) and cancelled invoices (Order with status "cancelled").
// Each row shows the original invoice number; clicking it opens the copy of the invoice as it was before the deletion.
// Records are never removed here, so the log stays after the shift is closed.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('dl-back', '/reports')
  if (!(P.can('reports') || P.isManager())) { P.deny($('dl-main'), 'لا تملك صلاحية عرض التقارير — سجّل الدخول بحساب مدير أو حساب له صلاحية التقارير.'); return }

  var D = { logs: [], orders: [], ops: [], shifts: [] }, tab = 'items'
  var byId = {}

  function invoiceOf(log) {
    var o = byId[log.order_id] || null
    return { o: o, no: log.invoice_number || (o && o.invoice_number) || '', order: log.order_number || (o && (o.order_number || o.shift_order_number)) || '' }
  }
  function label(inv) { return inv.no ? inv.no + (inv.order ? ' (طلب ' + inv.order + ')' : '') : inv.order ? 'طلب ' + inv.order : 'سلة لم تُحفظ' }

  function filtered() {
    var from = $('dl-from').value, to = $('dl-to').value, shift = D.shifts.filter(function (s) { return s.id === $('dl-shift').value })[0]
    var user = $('dl-user').value, q = $('dl-q').value.trim()
    if (tab === 'items') {
      return D.logs.filter(function (l) {
        var inv = invoiceOf(l)
        return P.inDays(l.created_date, from, to) && P.inShift({ shift_id: (inv.o && inv.o.shift_id) || l.shift_id, created_date: l.created_date }, shift) &&
          (!user || l.staff_name === user) && (!q || (label(inv) + ' ' + (l.product_name || '')).indexOf(q) >= 0)
      })
    }
    return D.orders.filter(function (o) {
      var who = cancelOp(o)
      return P.inDays(o.updated_date || o.created_date, from, to) && P.inShift(o, shift) &&
        (!user || (who && who.staff_name === user) || o.staff_name === user) &&
        (!q || [o.invoice_number, o.order_number, o.shift_order_number, o.customer_name].join(' ').indexOf(q) >= 0)
    })
  }
  function cancelOp(o) { return D.ops.filter(function (x) { return x.order_id === o.id })[0] || null }

  function render() {
    var rows = filtered(), html
    if (tab === 'items') {
      var qty = rows.reduce(function (a, l) { return a + P.num(l.quantity) }, 0)
      var val = rows.reduce(function (a, l) { return a + (P.num(l.line_total) || P.num(l.price) * P.num(l.quantity)) }, 0)
      $('dl-cards').innerHTML = card('عمليات الحذف', rows.length) + card('الكمية المحذوفة', qty) + card('قيمة المحذوف', P.money(val))
      html = '<table><thead><tr><th>التاريخ والوقت</th><th>رقم الفاتورة</th><th>الصنف</th><th>الكمية</th><th>السعر</th><th>القيمة</th><th>المستخدم</th><th>السبب</th></tr></thead><tbody>' +
        rows.map(function (l) {
          var inv = invoiceOf(l), price = P.num(l.price) || (inv.o ? lineFrom(inv.o, l).price : 0)
          return '<tr class="cx-click" data-log="' + esc(l.id) + '"><td>' + P.when(l.created_date) + '</td><td><span class="pg-link">' + esc(label(inv)) + '</span></td><td>' + esc(l.product_name) + (l.size_name && String(l.product_name || '').indexOf(l.size_name) < 0 ? ' (' + esc(l.size_name) + ')' : '') +
            '</td><td>' + esc(l.quantity) + '</td><td>' + (price ? P.money(price) : '—') + '</td><td>' + (price ? P.money(P.num(l.line_total) || price * P.num(l.quantity)) : '—') + '</td><td>' + esc(l.staff_name || '—') + '</td><td>' + esc(l.reason || '—') + '</td></tr>'
        }).join('') + '</tbody></table>'
    } else {
      var total = rows.reduce(function (a, o) { return a + P.num(o.total) }, 0)
      $('dl-cards').innerHTML = card('فواتير ملغاة', rows.length) + card('قيمتها', P.money(total))
      html = '<table><thead><tr><th>وقت الإلغاء</th><th>رقم الفاتورة</th><th>النوع</th><th>الإجمالي</th><th>ألغاها</th><th>الموافقة</th><th>السبب</th></tr></thead><tbody>' +
        rows.map(function (o) {
          var op = cancelOp(o)
          return '<tr class="cx-click" data-order="' + esc(o.id) + '"><td>' + P.when(op ? op.created_date : o.updated_date) + '</td><td><span class="pg-link">' + esc(o.invoice_number || ('طلب ' + (o.order_number || o.shift_order_number || ''))) + '</span></td><td>' + esc(P.TYPES[o.type] || o.type || '') +
            '</td><td>' + P.money(o.total) + '</td><td>' + esc((op && op.staff_name) || '—') + '</td><td>' + esc((op && op.approver_name) || '—') + '</td><td>' + esc(o.cancelled_reason || (op && op.details) || '—') + '</td></tr>'
        }).join('') + '</tbody></table>'
    }
    $('dl-list').innerHTML = rows.length ? html : '<div class="cx-empty">لا توجد سجلات في هذه الفترة</div>'
    ;[].forEach.call(document.querySelectorAll('tr[data-log]'), function (tr) { tr.onclick = function () { openLog(tr.getAttribute('data-log')) } })
    ;[].forEach.call(document.querySelectorAll('tr[data-order]'), function (tr) { tr.onclick = function () { openOrder(tr.getAttribute('data-order')) } })
  }
  function card(k, v) { return '<div class="cx-card"><span>' + k + '</span><strong>' + esc(v) + '</strong></div>' }
  function lineFrom(o, l) { return (o.items || []).filter(function (x) { return x.name === l.product_name || x.product_id === l.product_id })[0] || {} }

  function openLog(id) {
    var l = D.logs.filter(function (x) { return x.id === id })[0]; if (!l) return
    P.managerGate().then(function (ok) {
      if (!ok) return
      var inv = invoiceOf(l)
      var info = '<h2>صنف محذوف — ' + esc(label(inv)) + '</h2><div class="pg-rhead">' +
        '<div><span>الصنف</span><b>' + esc(l.product_name) + '</b></div><div><span>الكمية</span><b>' + esc(l.quantity) + '</b></div>' +
        '<div><span>السعر</span><b>' + (P.num(l.price) ? P.money(l.price) : '—') + '</b></div><div><span>المستخدم</span><b>' + esc(l.staff_name || '—') + '</b></div>' +
        '<div><span>وقت الحذف</span><b>' + P.when(l.created_date) + '</b></div><div><span>السبب</span><b>' + esc(l.reason || '—') + '</b></div></div>'
      var copy = ''
      if (l.snapshot) copy = P.receipt(Object.assign({}, l.snapshot, { items: (l.snapshot.items || []).map(function (x) { return x.name === l.product_name ? Object.assign({}, x, { op: '← هذا الصنف حُذف' }) : x }) }), { banner: 'نسخة الفاتورة قبل الحذف' })
      else if (inv.o) copy = '<p class="pg-note">هذا السجل أقدم من حفظ النُسخ، فهذه الفاتورة كما هي محفوظة الآن (بعد الحذف).</p>' + P.receipt(inv.o, { banner: 'الفاتورة الحالية' })
      else copy = '<p class="pg-note">الصنف حُذف من سلة لم تُحفظ كفاتورة.</p>'
      P.modal(info + copy + '<div class="pg-actions" style="margin-top:12px"><button class="cx-btn cx-primary" id="dl-print-one">طباعة</button></div>')
      $('dl-print-one').onclick = function () { P.printHtml('صنف محذوف — ' + label(inv), info.replace(/<h2>[\s\S]*?<\/h2>/, '') + copy) }
    })
  }
  function openOrder(id) {
    var o = D.orders.filter(function (x) { return x.id === id })[0]; if (!o) return
    P.managerGate().then(function (ok) {
      if (!ok) return
      var op = cancelOp(o)
      var info = '<h2>فاتورة ملغاة — ' + esc(o.invoice_number || 'طلب ' + (o.order_number || '')) + '</h2><div class="pg-rhead">' +
        '<div><span>ألغاها</span><b>' + esc((op && op.staff_name) || '—') + '</b></div><div><span>الموافقة</span><b>' + esc((op && op.approver_name) || '—') + '</b></div>' +
        '<div><span>وقت الإلغاء</span><b>' + P.when(op ? op.created_date : o.updated_date) + '</b></div><div><span>السبب</span><b>' + esc(o.cancelled_reason || (op && op.details) || '—') + '</b></div></div>'
      var copy = P.receipt(o, { banner: 'نسخة الفاتورة الملغاة' })
      P.modal(info + copy + '<div class="pg-actions" style="margin-top:12px"><button class="cx-btn cx-primary" id="dl-print-one">طباعة</button></div>')
      $('dl-print-one').onclick = function () { P.printHtml('فاتورة ملغاة', info.replace(/<h2>[\s\S]*?<\/h2>/, '') + copy) }
    })
  }

  ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (b) {
    b.onclick = function () {
      tab = b.getAttribute('data-tab')
      ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (x) { x.classList.toggle('active', x === b) })
      render()
    }
  })
  ;['dl-from', 'dl-to', 'dl-shift', 'dl-user'].forEach(function (id) { $(id).onchange = render })
  $('dl-q').oninput = render
  $('dl-print').onclick = function () { P.printHtml(tab === 'items' ? 'تقرير الأصناف المحذوفة' : 'تقرير الفواتير الملغاة', $('dl-cards').outerHTML + $('dl-list').innerHTML) }

  Promise.all([P.list('DeletedItemLog'), P.list('Order'), P.list('ProtectedOpLog'), P.list('Shift')]).then(function (r) {
    D.logs = r[0].sort(function (a, b) { return new Date(b.created_date) - new Date(a.created_date) })
    r[1].forEach(function (o) { byId[o.id] = o })
    D.orders = r[1].filter(function (o) { return o.status === 'cancelled' }).sort(function (a, b) { return new Date(b.updated_date || b.created_date) - new Date(a.updated_date || a.created_date) })
    D.ops = r[2].filter(function (x) { return x.operation === 'delete_order' })
    D.shifts = r[3]
    P.fillShifts($('dl-shift'), D.shifts)
    var users = {}
    D.logs.forEach(function (l) { if (l.staff_name) users[l.staff_name] = 1 })
    D.ops.forEach(function (l) { if (l.staff_name) users[l.staff_name] = 1 })
    $('dl-user').innerHTML = '<option value="">الكل</option>' + Object.keys(users).map(function (u) { return '<option>' + esc(u) + '</option>' }).join('')
    var want = new URLSearchParams(location.search).get('log')
    render()
    if (want) openLog(want)
  })
})()
