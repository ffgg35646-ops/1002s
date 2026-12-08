// تقرير المرتجعات — every refund on its own row: refund number, original invoice, date, user, items,
// total, pay-back method and reason. A row opens the refund details (and the original invoice) for printing.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('rf-back', '/refunds')
  if (!(P.can('reports') || P.isManager())) { P.deny($('rf-main'), 'لا تملك صلاحية عرض التقارير — سجّل الدخول بحساب مدير أو حساب له صلاحية التقارير.'); return }

  var D = { refunds: [], shifts: [] }, byId = {}

  function invNo(r) { var o = byId[r.order_id]; return r.invoice_number || (o && o.invoice_number) || r.order_number || '—' }
  function method(r) {
    if (r.payment_method_name) return r.payment_method_name
    var o = byId[r.order_id]
    return o && o.payment_method_name ? o.payment_method_name + ' (طريقة الفاتورة)' : 'غير محدد'
  }
  function itemsText(r) { return (r.items || []).map(function (i) { return P.num(i.quantity) + '× ' + i.name + (i.size_name && String(i.name).indexOf(i.size_name) < 0 ? ' (' + i.size_name + ')' : '') }).join('، ') }

  function filtered() {
    var from = $('rf-from').value, to = $('rf-to').value, shift = D.shifts.filter(function (s) { return s.id === $('rf-shift').value })[0]
    var user = $('rf-user').value, m = $('rf-method').value, q = $('rf-q').value.trim()
    return D.refunds.filter(function (r) {
      return P.inDays(r.created_date, from, to) && P.inShift(r, shift) && (!user || r.staff_name === user) && (!m || method(r) === m) &&
        (!q || [r.refund_number, invNo(r), r.order_number, r.customer_name].join(' ').indexOf(q) >= 0)
    })
  }
  function card(k, v) { return '<div class="cx-card"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>' }

  function render() {
    var rows = filtered(), total = 0, byM = {}
    rows.forEach(function (r) { total += P.num(r.total_amount); var k = method(r); byM[k] = (byM[k] || 0) + P.num(r.total_amount) })
    $('rf-cards').innerHTML = card('عدد المرتجعات', rows.length) + card('إجمالي المرتجعات', P.money(total)) +
      Object.keys(byM).map(function (k) { return card('رد ' + k, P.money(byM[k])) }).join('')
    $('rf-list').innerHTML = rows.length ? '<table><thead><tr><th>رقم المرتجع</th><th>الفاتورة الأصلية</th><th>التاريخ والوقت</th><th>المستخدم</th><th>الأصناف</th><th>الإجمالي</th><th>طريقة الرد</th><th>السبب</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr class="cx-click" data-id="' + esc(r.id) + '"><td><span class="pg-link">' + esc(r.refund_number || 'سجل قديم') + '</span></td><td>' + esc(invNo(r)) + '</td><td>' + P.when(r.created_date) +
          '</td><td>' + esc(r.staff_name || '—') + '</td><td>' + esc(itemsText(r)) + '</td><td>' + P.money(r.total_amount) + '</td><td>' + esc(method(r)) + '</td><td>' + esc(r.reason || '—') + '</td></tr>'
      }).join('') + '</tbody></table>' : '<div class="cx-empty">لا توجد مرتجعات في هذه الفترة</div>'
    ;[].forEach.call(document.querySelectorAll('tr[data-id]'), function (tr) { tr.onclick = function () { open(tr.getAttribute('data-id')) } })
  }

  function details(r) {
    var o = byId[r.order_id]
    var lines = (r.items || []).map(function (i) {
      var price = P.num(i.price) || (P.num(i.quantity) ? P.num(i.total) / P.num(i.quantity) : 0)
      return '<tr><td>' + esc(i.name) + (i.size_name && String(i.name).indexOf(i.size_name) < 0 ? ' <span class="pg-dim">(' + esc(i.size_name) + ')</span>' : '') +
        (i.add_ons && i.add_ons.length ? '<div class="pg-dim">+ ' + esc(i.add_ons.map(function (a) { return a.name }).join('، ')) + '</div>' : '') +
        '</td><td>' + esc(i.quantity) + '</td><td>' + P.money(price) + '</td><td>' + P.money(i.total) + '</td></tr>'
    }).join('')
    var stock = r.stock_action === 'damaged' ? 'هالك' : r.stock_action === 'stock' || r.stock_action === 'restock' ? 'رجع للمخزون' : (r.stock_action || '—')
    var head = '<div class="pg-receipt"><div class="pg-banner">مرتجع ' + esc(r.refund_number || '') + '</div><div class="pg-rhead">' +
      '<div><span>رقم المرتجع</span><b>' + esc(r.refund_number || '—') + '</b></div>' +
      '<div><span>الفاتورة الأصلية</span><b>' + esc(invNo(r)) + '</b></div>' +
      (r.original_order_number || (o && o.order_number) ? '<div><span>رقم الطلب</span><b>' + esc(r.original_order_number || o.order_number) + '</b></div>' : '') +
      '<div><span>التاريخ والوقت</span><b>' + P.when(r.created_date) + '</b></div>' +
      '<div><span>المستخدم</span><b>' + esc(r.staff_name || '—') + '</b></div>' +
      (r.customer_name ? '<div><span>العميل</span><b>' + esc(r.customer_name) + '</b></div>' : '') +
      '<div><span>طريقة رد المبلغ</span><b>' + esc(method(r)) + '</b></div>' +
      '<div><span>الأصناف المرتجعة</span><b>' + esc(stock) + '</b></div>' +
      '<div><span>السبب</span><b>' + esc(r.reason || '—') + '</b></div></div>' +
      '<table class="pg-rtable"><thead><tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>القيمة</th></tr></thead><tbody>' + (lines || '<tr><td colspan="4">—</td></tr>') + '</tbody></table>' +
      '<div class="pg-rtot"><div class="pg-net"><span>إجمالي المرتجع</span><b>' + P.money(r.total_amount) + '</b></div></div></div>'
    return head
  }
  function open(id) {
    var r = D.refunds.filter(function (x) { return x.id === id })[0]; if (!r) return
    P.managerGate().then(function (ok) {
      if (!ok) return
      var o = byId[r.order_id], body = details(r)
      var orig = o ? P.receipt(o, { banner: 'الفاتورة الأصلية' }) : ''
      P.modal('<h2>تفاصيل المرتجع</h2>' + body + (orig ? '<details style="margin-top:10px"><summary class="pg-link">عرض الفاتورة الأصلية</summary>' + orig + '</details>' : '') +
        '<div class="pg-actions" style="margin-top:12px"><button class="cx-btn cx-primary" id="rf-print-one">طباعة المرتجع</button></div>')
      $('rf-print-one').onclick = function () { P.printHtml('إيصال مرتجع', body) }
    })
  }

  ;['rf-from', 'rf-to', 'rf-shift', 'rf-user', 'rf-method'].forEach(function (id) { $(id).onchange = render })
  $('rf-q').oninput = render
  $('rf-print').onclick = function () { P.printHtml('تقرير المرتجعات', $('rf-cards').outerHTML + $('rf-list').innerHTML) }

  Promise.all([P.list('Refund'), P.list('Order', '&fields=id,invoice_number,order_number,shift_order_number,type,items,subtotal,discount,service,tax,delivery_fee,total,payment_method_name,mixed_payments,staff_name,customer_name,customer_phone,customer_address,table_number,created_date,notes'), P.list('Shift')]).then(function (r) {
    D.refunds = r[0].sort(function (a, b) { return new Date(b.created_date) - new Date(a.created_date) })
    r[1].forEach(function (o) { byId[o.id] = o })
    D.shifts = r[2]
    P.fillShifts($('rf-shift'), D.shifts)
    var users = {}, methods = {}
    D.refunds.forEach(function (x) { if (x.staff_name) users[x.staff_name] = 1; methods[method(x)] = 1 })
    $('rf-user').innerHTML = '<option value="">الكل</option>' + Object.keys(users).map(function (u) { return '<option>' + esc(u) + '</option>' }).join('')
    $('rf-method').innerHTML = '<option value="">الكل</option>' + Object.keys(methods).map(function (u) { return '<option>' + esc(u) + '</option>' }).join('')
    render()
    var want = new URLSearchParams(location.search).get('id')
    if (want) open(want)
  })
})()
