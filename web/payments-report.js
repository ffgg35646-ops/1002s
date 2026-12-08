// تقرير طرق الدفع — built from the payments actually recorded on paid invoices, not from invoice totals:
// an invoice paid with several methods counts each part under its own method. Refunds paid back from a method are
// listed against it, so the net per method is what really came in. Filters: date, shift, cashier, method, invoice.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('pm-back', '/reports')
  if (!P.can('reports')) { P.deny($('pm-main'), 'لا تملك صلاحية عرض التقارير.'); return }

  var D = { orders: [], refunds: [], methods: [], shifts: [] }
  var KIND = { cash: 'نقدي', visa: 'فيزا', card: 'فيزا / بطاقة', wallet: 'محفظة إلكترونية', instapay: 'تحويل (إنستا باي)', transfer: 'تحويل', bank: 'تحويل بنكي', credit: 'آجل' }
  $('pm-from').value = $('pm-to').value = P.day(new Date())

  function methodOf(id, name) {
    var m = D.methods.filter(function (x) { return x.id === id })[0] || D.methods.filter(function (x) { return x.name === name })[0]
    return m || { id: id || name || '?', name: name || 'غير محدد', type: '' }
  }
  // one line per payment part
  function paymentsOf(o) {
    var mixed = (o.mixed_payments || []).filter(function (p) { return P.num(p.amount) > 0 })
    var parts = mixed.length ? mixed.map(function (p) { return { m: methodOf(p.method_id, p.method_name), amount: P.num(p.amount) } }) : [{ m: methodOf(o.payment_method_id, o.payment_method_name), amount: P.num(o.total) }]
    return parts.map(function (x) { return { kind: 'sale', order: o, method: x.m, amount: x.amount, mixed: parts.length > 1, when: o.created_date, staff: o.staff_name || '', no: o.invoice_number || o.order_number || '' } })
  }
  function lines() {
    var from = $('pm-from').value, to = $('pm-to').value, shift = D.shifts.filter(function (s) { return s.id === $('pm-shift').value })[0]
    var user = $('pm-user').value, mid = $('pm-method').value, q = $('pm-q').value.trim()
    var out = []
    D.orders.forEach(function (o) { if (P.inDays(o.created_date, from, to) && P.inShift(o, shift)) out = out.concat(paymentsOf(o)) })
    D.refunds.forEach(function (r) {
      if (!r.payment_method_id || !P.inDays(r.created_date, from, to) || !P.inShift(r, shift)) return
      out.push({ kind: 'refund', method: methodOf(r.payment_method_id, r.payment_method_name), amount: -P.num(r.total_amount), when: r.created_date, staff: r.staff_name || '', no: r.refund_number || '', ref: r.invoice_number || r.order_number || '', orderId: r.order_id })
    })
    return out.filter(function (l) { return (!user || l.staff === user) && (!mid || l.method.id === mid) && (!q || String(l.no + ' ' + (l.ref || '')).indexOf(q) >= 0) })
      .sort(function (a, b) { return new Date(b.when) - new Date(a.when) })
  }
  function card(k, v, sub) { return '<div class="cx-card"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong>' + (sub ? '<small class="pg-dim">' + esc(sub) + '</small>' : '') + '</div>' }

  function render() {
    var L = lines(), by = {}, kinds = {}
    L.forEach(function (l) {
      var k = l.method.id
      by[k] = by[k] || { m: l.method, in: 0, out: 0, n: 0, r: 0 }
      if (l.kind === 'sale') { by[k].in += l.amount; by[k].n++ } else { by[k].out += -l.amount; by[k].r++ }
      var kind = KIND[l.method.type] || 'أخرى'
      kinds[kind] = (kinds[kind] || 0) + l.amount
    })
    var sales = L.filter(function (l) { return l.kind === 'sale' }).reduce(function (a, l) { return a + l.amount }, 0)
    var refunds = L.filter(function (l) { return l.kind === 'refund' }).reduce(function (a, l) { return a - l.amount }, 0)
    $('pm-cards').innerHTML = card('إجمالي المدفوعات', P.money(sales), L.filter(function (l) { return l.kind === 'sale' }).length + ' عملية') + card('المرتجعات المردودة', P.money(refunds)) + card('الصافي', P.money(sales - refunds)) +
      ['نقدي', 'فيزا', 'فيزا / بطاقة', 'محفظة إلكترونية', 'تحويل (إنستا باي)', 'تحويل', 'تحويل بنكي', 'آجل', 'أخرى'].filter(function (k) { return kinds[k] }).map(function (k) { return card('إجمالي ' + k, P.money(kinds[k])) }).join('')
    var keys = Object.keys(by)
    $('pm-sum').innerHTML = keys.length ? '<h3 style="margin:0 0 8px">حسب طريقة الدفع</h3><table><thead><tr><th>طريقة الدفع</th><th>النوع</th><th>عدد العمليات</th><th>المدفوع</th><th>المرتجع</th><th>الصافي</th></tr></thead><tbody>' +
      keys.map(function (k) { var x = by[k]; return '<tr><td><b>' + esc(x.m.name) + '</b></td><td>' + esc(KIND[x.m.type] || x.m.type || '—') + '</td><td>' + x.n + (x.r ? ' + ' + x.r + ' مرتجع' : '') + '</td><td>' + P.money(x.in) + '</td><td>' + (x.out ? P.money(x.out) : '—') + '</td><td><b>' + P.money(x.in - x.out) + '</b></td></tr>' }).join('') + '</tbody></table>' : ''
    $('pm-list').innerHTML = L.length ? '<h3 style="margin:0 0 8px">تفاصيل العمليات</h3><table><thead><tr><th>العملية</th><th>رقم الفاتورة</th><th>طريقة الدفع</th><th>المبلغ</th><th>الكاشير</th><th>التاريخ والوقت</th></tr></thead><tbody>' +
      L.map(function (l) {
        var inv = l.kind === 'sale' ? l.order.id : l.orderId
        return '<tr class="cx-click" data-order="' + esc(inv || '') + '"><td>' + (l.kind === 'sale' ? 'دفع فاتورة' + (l.mixed ? ' <span class="pg-tag amber">مقسوم</span>' : '') : '<span class="pg-tag red">مرتجع ' + esc(l.no) + '</span>') +
          '</td><td><span class="pg-link">' + esc(l.kind === 'sale' ? l.no : l.ref) + '</span></td><td>' + esc(l.method.name) + '</td><td><b>' + P.money(l.amount) + '</b></td><td>' + esc(l.staff || '—') + '</td><td>' + P.when(l.when) + '</td></tr>'
      }).join('') + '</tbody></table>' : '<div class="cx-empty">لا توجد مدفوعات بهذه الشروط</div>'
    ;[].forEach.call(document.querySelectorAll('tr[data-order]'), function (tr) { tr.onclick = function () { var id = tr.getAttribute('data-order'); if (id && window.InvoiceView) window.InvoiceView.open('sale', id) } })
  }

  ;['pm-from', 'pm-to', 'pm-shift', 'pm-user', 'pm-method'].forEach(function (id) { $(id).onchange = render })
  $('pm-q').oninput = render
  $('pm-print').onclick = function () { P.printHtml('تقرير طرق الدفع', $('pm-cards').outerHTML + $('pm-sum').innerHTML + $('pm-list').innerHTML) }

  Promise.all([P.list('Order', '&fields=id,status,is_held,total,mixed_payments,payment_method_id,payment_method_name,invoice_number,order_number,staff_name,created_date,shift_id'), P.list('Refund'), P.list('PaymentMethod'), P.list('Shift')]).then(function (r) {
    D.orders = r[0].filter(function (o) { return o.status === 'delivered' && !o.is_held })
    D.refunds = r[1]; D.methods = r[2]; D.shifts = r[3]
    P.fillShifts($('pm-shift'), D.shifts)
    var users = {}
    D.orders.forEach(function (o) { if (o.staff_name) users[o.staff_name] = 1 })
    $('pm-user').innerHTML = '<option value="">الكل</option>' + Object.keys(users).map(function (u) { return '<option>' + esc(u) + '</option>' }).join('')
    $('pm-method').innerHTML = '<option value="">الكل</option>' + D.methods.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>' }).join('')
    render()
  })
})()
