// تقرير المبيعات بالفواتير — a summary on top, then every invoice on its own row (like today's orders).
// Built from the saved invoices themselves, not from totals. A row opens the invoice (manager password for
// anyone who is not a manager) with its lines, sizes, add-ons and totals, and prints it alone.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('sl-back', '/reports')
  if (!(P.can('reports') || P.isManager())) { P.deny($('sl-main'), 'لا تملك صلاحية عرض التقارير — سجّل الدخول بحساب مدير أو حساب له صلاحية التقارير.'); return }

  var D = { orders: [], shifts: [] }
  $('sl-from').value = $('sl-to').value = P.day(new Date())

  function payOf(o) {
    var mixed = (o.mixed_payments || []).filter(function (p) { return P.num(p.amount) > 0 })
    return mixed.length ? mixed.map(function (p) { return { name: p.method_name || 'أخرى', amount: P.num(p.amount) } }) : [{ name: o.payment_method_name || 'غير محدد', amount: P.num(o.total) }]
  }
  function itemsTotal(o) { return o.subtotal != null ? P.num(o.subtotal) : (o.items || []).reduce(function (a, l) { return a + P.num(l.total) }, 0) }
  function discountOf(o) { return P.num(o.discount) + (o.items || []).reduce(function (a, l) { return a + P.num(l.discount) }, 0) }
  function itemsText(o) {
    return (o.items || []).map(function (l) {
      var t = P.num(l.quantity) + '× ' + l.name
      if (l.size_name && String(l.name || '').indexOf(l.size_name) < 0) t += ' (' + l.size_name + ')'
      if (l.add_ons && l.add_ons.length) t += ' + ' + l.add_ons.map(function (a) { return a.name }).join('، ')
      return t
    }).join(' · ')
  }
  function who(o) { return o.type === 'dine_in' ? (o.table_number ? 'طاولة ' + o.table_number : '—') : (o.customer_name || '—') }

  function filtered() {
    var from = $('sl-from').value, to = $('sl-to').value, shift = D.shifts.filter(function (s) { return s.id === $('sl-shift').value })[0]
    var user = $('sl-user').value, type = $('sl-type').value, m = $('sl-method').value, q = $('sl-q').value.trim()
    return D.orders.filter(function (o) {
      return P.inDays(o.created_date, from, to) && P.inShift(o, shift) && (!user || o.staff_name === user) && (!type || o.type === type) &&
        (!m || payOf(o).some(function (p) { return p.name === m })) &&
        (!q || [o.invoice_number, o.order_number, o.shift_order_number].join(' ').indexOf(q) >= 0)
    })
  }
  function card(k, v) { return '<div class="cx-card"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>' }

  function render() {
    var rows = filtered(), S = { items: 0, disc: 0, service: 0, tax: 0, delivery: 0, net: 0 }, pays = {}, types = {}
    rows.forEach(function (o) {
      S.items += itemsTotal(o); S.disc += discountOf(o); S.service += P.num(o.service); S.tax += P.num(o.tax); S.delivery += P.num(o.delivery_fee); S.net += P.num(o.total)
      payOf(o).forEach(function (p) { pays[p.name] = (pays[p.name] || 0) + p.amount })
      var t = P.TYPES[o.type] || o.type || 'أخرى'; types[t] = (types[t] || 0) + P.num(o.total)
    })
    $('sl-cards').innerHTML = card('عدد الفواتير', rows.length) + card('إجمالي الأصناف', P.money(S.items)) + card('الخصومات', P.money(S.disc)) +
      card('الخدمة', P.money(S.service)) + card('الضريبة', P.money(S.tax)) + card('رسوم التوصيل', P.money(S.delivery)) + card('صافي المبيعات', P.money(S.net)) +
      Object.keys(types).map(function (k) { return card(k, P.money(types[k])) }).join('') +
      Object.keys(pays).map(function (k) { return card('دفع ' + k, P.money(pays[k])) }).join('')
    $('sl-list').innerHTML = rows.length ? '<table><thead><tr><th>الفاتورة</th><th>الطلب</th><th>التاريخ والوقت</th><th>النوع</th><th>الكاشير</th><th>العميل / الطاولة</th><th>الأصناف</th><th>إجمالي الأصناف</th><th>الخصم</th><th>خدمة + ضريبة</th><th>التوصيل</th><th>الدفع</th><th>الصافي</th></tr></thead><tbody>' +
      rows.map(function (o) {
        return '<tr class="cx-click" data-id="' + esc(o.id) + '"><td><span class="pg-link">' + esc(o.invoice_number || '—') + '</span>' + (o.is_refunded ? ' <span class="pg-tag red">مرتجع</span>' : '') + (o.edited ? ' <span class="pg-tag amber">معدّلة</span>' : '') +
          '</td><td>' + esc(o.shift_order_number || o.order_number || '—') + '</td><td>' + P.when(o.created_date) + '</td><td>' + esc(P.TYPES[o.type] || o.type || '') + '</td><td>' + esc(o.staff_name || '—') +
          '</td><td>' + esc(who(o)) + '</td><td class="pg-dim">' + esc(itemsText(o)) + '</td><td>' + P.money(itemsTotal(o)) + '</td><td>' + (discountOf(o) ? P.money(discountOf(o)) : '—') +
          '</td><td>' + (P.num(o.service) + P.num(o.tax) ? P.money(P.num(o.service) + P.num(o.tax)) : '—') + '</td><td>' + (P.num(o.delivery_fee) ? P.money(o.delivery_fee) : '—') +
          '</td><td>' + esc(payOf(o).map(function (p) { return p.name }).join(' + ')) + '</td><td><b>' + P.money(o.total) + '</b></td></tr>'
      }).join('') + '</tbody></table>' : '<div class="cx-empty">لا توجد فواتير بهذه الشروط</div>'
    ;[].forEach.call(document.querySelectorAll('tr[data-id]'), function (tr) { tr.onclick = function () { open(tr.getAttribute('data-id')) } })
  }

  function open(id) {
    var o = D.orders.filter(function (x) { return x.id === id })[0]; if (!o) return
    P.managerGate().then(function (ok) {
      if (!ok) return
      // the same invoice window as everywhere: number, customer, payment, paid / remaining, status and the real lines
      if (window.InvoiceView) { window.InvoiceView.open('sale', o.id); return }
      var body = P.receipt(o, { banner: 'فاتورة ' + (o.invoice_number || '') })
      P.modal('<h2>تفاصيل الفاتورة</h2>' + body + '<div class="pg-actions" style="margin-top:12px"><button class="cx-btn cx-primary" id="sl-print-one">طباعة الفاتورة</button></div>')
      $('sl-print-one').onclick = function () { P.printHtml('فاتورة ' + (o.invoice_number || ''), body) }
    })
  }

  ;['sl-from', 'sl-to', 'sl-shift', 'sl-user', 'sl-type', 'sl-method'].forEach(function (id) { $(id).onchange = render })
  $('sl-q').oninput = render
  $('sl-print').onclick = function () { P.printHtml('تقرير المبيعات بالفواتير', $('sl-cards').outerHTML + $('sl-list').innerHTML) }

  Promise.all([P.list('Order'), P.list('Shift')]).then(function (r) {
    D.orders = r[0].filter(function (o) { return o.status !== 'cancelled' && !o.is_held && o.status !== 'held' })
      .sort(function (a, b) { return new Date(b.created_date) - new Date(a.created_date) })
    D.shifts = r[1]
    P.fillShifts($('sl-shift'), D.shifts)
    var users = {}, methods = {}
    D.orders.forEach(function (o) { if (o.staff_name) users[o.staff_name] = 1; payOf(o).forEach(function (p) { methods[p.name] = 1 }) })
    $('sl-user').innerHTML = '<option value="">الكل</option>' + Object.keys(users).map(function (u) { return '<option>' + esc(u) + '</option>' }).join('')
    $('sl-method').innerHTML = '<option value="">الكل</option>' + Object.keys(methods).map(function (u) { return '<option>' + esc(u) + '</option>' }).join('')
    render()
  })
})()
