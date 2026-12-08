// Invoice details window, the same everywhere (purchases screen, customer/supplier accounts, sales and payments reports):
// number, customer or supplier, date and time, payment method, total, paid, remaining, status, then the real lines
// of the invoice (item, quantity, unit price, discount, value) exactly as they were saved when the invoice was made.
// window.InvoiceView.open('sale' | 'purchase', recordOrId)
;(function () {
  'use strict'
  if (window.InvoiceView) return
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  function num(v) { return Number(v) || 0 }
  function money(v) { return (Math.round(num(v) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
  function when(d) { d = new Date(d); return isNaN(d) ? '—' : d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) }
  function api(path) {
    return fetch('/api/apps/local/entities/' + path, { headers: { Authorization: 'Bearer ' + (localStorage.getItem('base44_access_token') || ''), 'X-Staff-Token': sessionStorage.getItem('elfares_staff_token') || '' } })
      .then(function (r) { return r.ok ? r.json() : null }).catch(function () { return null })
  }
  var q = function (o) { return encodeURIComponent(JSON.stringify(o)) }
  var TYPES = { dine_in: 'صالة', takeaway: 'تيك أواي', delivery: 'دليفري' }

  function style() {
    if (document.getElementById('iv-style')) return
    var st = document.createElement('style'); st.id = 'iv-style'
    st.textContent = '.iv-wrap{position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.65);display:flex;align-items:center;justify-content:center;padding:14px;direction:rtl;font-family:Cairo,Tahoma,sans-serif}' +
      '.iv-box{background:hsl(var(--card,0 0% 100%));color:hsl(var(--foreground,0 0% 10%));border:1px solid hsl(var(--border,0 0% 85%));border-radius:16px;width:min(760px,100%);max-height:92vh;overflow:auto;padding:18px}' +
      '.iv-head{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px;margin:10px 0}.iv-head div{background:hsl(var(--secondary,0 0% 95%)/.6);border-radius:10px;padding:8px 10px}.iv-head span{display:block;font-size:12px;opacity:.7}.iv-head b{font-size:15px}' +
      '.iv-box table{width:100%;border-collapse:collapse;font-size:14px}.iv-box th,.iv-box td{padding:8px 6px;border-bottom:1px solid hsl(var(--border,0 0% 85%));text-align:right;vertical-align:top}.iv-box th{font-size:12px;opacity:.75}' +
      '.iv-sub{font-size:12px;opacity:.7}.iv-tag{display:inline-block;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:800;background:#e5e7eb;color:#111}.iv-tag.green{background:#16a34a;color:#fff}.iv-tag.red{background:#dc2626;color:#fff}.iv-tag.amber{background:#f59e0b;color:#111}' +
      '.iv-actions{display:flex;gap:8px;justify-content:flex-start;margin-top:14px}.iv-actions button{height:46px;padding:0 18px;border-radius:10px;border:0;font:800 15px Cairo,Tahoma,sans-serif;cursor:pointer}.iv-print{background:#05a4fa;color:#fff}.iv-close{background:#e5e7eb;color:#111}'
    document.head.appendChild(st)
  }

  function sale(o) {
    return Promise.all([api('PaymentMethod?limit=1000'), api('Refund?limit=100000&q=' + q({ order_id: o.id })), api('AccountEntry?limit=1000&q=' + q({ order_id: o.id }))]).then(function (r) {
      var mine = (r[2] || []).filter(function (e) { return e.kind === 'sale' })[0]
      // a credit invoice is paid off oldest first: the customer's payments cover their oldest debts before this one
      var party = mine && mine.party_id ? api('AccountEntry?limit=100000&q=' + q({ party_type: 'customer', party_id: mine.party_id })) : Promise.resolve([])
      return party.then(function (all) { return r.concat([all || [], mine]) })
    }).then(function (r) {
      var types = {}; (r[0] || []).forEach(function (m) { types[m.id] = m })
      var refunds = r[1] || [], all = r[3], mine = r[4]
      var pays = Array.isArray(o.mixed_payments) && o.mixed_payments.some(function (m) { return num(m.amount) > 0 })
        ? o.mixed_payments.filter(function (m) { return num(m.amount) > 0 }).map(function (m) { return { name: m.method_name || (types[m.method_id] || {}).name || '', id: m.method_id, amount: num(m.amount) } })
        : [{ name: o.payment_method_name || (types[o.payment_method_id] || {}).name || '', id: o.payment_method_id, amount: num(o.total) }]
      var credit = pays.filter(function (p) { return types[p.id] && types[p.id].type === 'credit' }).reduce(function (a, p) { return a + p.amount }, 0)
      var collected = 0
      if (mine) {
        var pool = all.filter(function (e) { return num(e.effect) < 0 }).reduce(function (a, e) { return a + num(e.amount) }, 0)
        all.filter(function (e) { return num(e.effect) >= 0 }).sort(function (a, b) { return a.date === b.date ? new Date(a.created_date) - new Date(b.created_date) : (a.date < b.date ? -1 : 1) }).some(function (e) {
          var take = Math.min(pool, num(e.amount)); pool -= take
          if (e.id === mine.id) { collected = take; return true }
          return false
        })
      }
      var refunded = refunds.reduce(function (a, x) { return a + num(x.total_amount) }, 0)
      var remaining = Math.max(0, credit - collected)
      var status = o.status === 'cancelled' ? ['ملغاة', 'red'] : refunded >= num(o.total) - 0.004 && refunded > 0 ? ['مرتجعة بالكامل', 'red'] : refunded > 0 ? ['مرتجع جزئي', 'amber']
        : o.status !== 'delivered' ? ['مفتوحة / غير مدفوعة', 'amber'] : remaining > 0 ? ['آجل', 'amber'] : ['مدفوعة', 'green']
      var rows = (o.items || []).map(function (l) {
        var name = esc(l.name || '')
        if (l.size_name && String(l.name || '').indexOf('(' + l.size_name + ')') < 0) name += ' (' + esc(l.size_name) + ')'
        var sub = []
        if (l.add_ons && l.add_ons.length) sub.push('+ ' + l.add_ons.map(function (a) { return esc(a.name) }).join('، '))
        if (l.combo_items && l.combo_items.length) sub.push('يشمل: ' + l.combo_items.map(function (c) { return esc(c.name) + (c.quantity > 1 ? ' ×' + c.quantity : '') }).join('، '))
        if (l.notes) sub.push('ملاحظة: ' + esc(l.notes))
        var unit = num(l.price) || (num(l.quantity) ? num(l.total) / num(l.quantity) : 0)
        var disc = num(l.discount) || num(l.discount_amount) || (num(l.original_price) > unit ? (num(l.original_price) - unit) * num(l.quantity) : 0)
        return [name + (sub.length ? '<div class="iv-sub">' + sub.join('<br>') + '</div>' : ''), num(l.quantity), money(unit), disc ? money(disc) : '—', money(l.total)]
      })
      return {
        title: 'فاتورة بيع ' + (o.invoice_number || o.order_number || ''),
        head: [['رقم الفاتورة', o.invoice_number || '—'], ['رقم الطلب', o.order_number || '—'], ['العميل', o.customer_name || 'عميل نقدي'], ['النوع', TYPES[o.type] || o.type || '—'],
          ['التاريخ والوقت', when(o.created_date)], ['الكاشير', o.staff_name || '—'], ['طريقة الدفع', pays.map(function (p) { return p.name + (pays.length > 1 ? ' ' + money(p.amount) : '') }).join(' + ') || '—'],
          ['الإجمالي', money(o.total)], ['المدفوع', money(num(o.total) - remaining)], ['المتبقي', money(remaining)]].concat(o.table_number ? [['الطاولة', o.table_number]] : []).concat(refunded ? [['المرتجع', money(refunded)]] : []),
        status: status, rows: rows,
        totals: [['إجمالي الأصناف', money(o.subtotal)], num(o.discount) ? ['الخصم', money(o.discount)] : null, num(o.service) ? ['الخدمة', money(o.service)] : null, num(o.tax) ? ['الضريبة', money(o.tax)] : null, num(o.delivery_fee) ? ['التوصيل', money(o.delivery_fee)] : null, ['الإجمالي', money(o.total)]].filter(Boolean)
      }
    })
  }

  function purchase(p) {
    return api('Installment?limit=1000&q=' + q({ purchase_id: p.id })).then(function (inst) {
      inst = inst || []
      var today = new Date().toISOString().slice(0, 10)
      var paidNow = num(p.paid_amount)
      var paidLater = inst.reduce(function (a, i) { return a + (i.paid ? num(i.amount) : num(i.paid_amount)) }, 0)
      var known = p.pay_terms != null
      var paid = known ? paidNow + paidLater : num(p.total)
      var remaining = known ? Math.max(0, num(p.total) - paid) : 0
      var late = inst.some(function (i) { return !i.paid && i.due_date < today })
      var status = !known ? ['مسجلة قبل نظام السداد', ''] : remaining <= 0.004 ? ['مدفوعة', 'green'] : late ? ['متأخرة', 'red'] : paid > 0 ? ['مدفوعة جزئياً', 'amber'] : ['آجلة', 'amber']
      var TERMS = { cash: 'نقدي بالكامل', credit: 'آجل بالكامل', partial: 'سداد جزئي', inst: 'آجل على دفعات' }
      var rows = (p.items || []).map(function (l) { return [esc(l.name || '') + (l.unit ? ' <span class="iv-sub">(' + esc(l.unit) + ')</span>' : ''), num(l.quantity), money(l.unit_price), num(l.discount) ? money(l.discount) : '—', money(l.total)] })
      return {
        title: 'فاتورة مشتريات ' + (p.purchase_number || ''),
        head: [['رقم الفاتورة', p.purchase_number || '—'], ['فاتورة المورد', p.invoice_number || '—'], ['المورد', p.supplier_name || '—'], ['التاريخ والوقت', (p.purchase_date || '') + ' — ' + when(p.created_date)],
          ['طريقة الدفع', (TERMS[p.pay_terms] || (known ? p.pay_terms : 'غير محدد')) + (p.pay_method_name ? ' (' + p.pay_method_name + ')' : '')], ['الإجمالي', money(p.total)], ['المدفوع', money(paid)], ['المتبقي', money(remaining)], ['المسجِّل', p.staff_name || '—']],
        status: status, rows: rows,
        extra: inst.length ? '<h3 style="margin:14px 0 6px">الدفعات</h3><table><thead><tr><th>الاستحقاق</th><th>المبلغ</th><th>المدفوع</th><th>الحالة</th></tr></thead><tbody>' + inst.sort(function (a, b) { return a.due_date < b.due_date ? -1 : 1 }).map(function (i) {
          var st = i.paid ? '<span class="iv-tag green">مدفوعة</span>' : i.due_date < today ? '<span class="iv-tag red">متأخرة</span>' : i.due_date === today ? '<span class="iv-tag amber">اليوم</span>' : '<span class="iv-tag">قادمة</span>'
          return '<tr><td>' + esc(i.due_date) + '</td><td>' + money(i.amount) + '</td><td>' + money(i.paid ? i.amount : i.paid_amount) + '</td><td>' + st + '</td></tr>'
        }).join('') + '</tbody></table>' : '',
        totals: [['الإجمالي', money(p.total)]]
      }
    })
  }

  function render(v) {
    style()
    var old = document.getElementById('iv-wrap'); if (old) old.remove()
    var body = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="margin:0;font-size:20px;font-weight:900">' + esc(v.title) + '</h2><span class="iv-tag ' + v.status[1] + '">' + esc(v.status[0]) + '</span></div>' +
      '<div class="iv-head">' + v.head.map(function (h) { return '<div><span>' + esc(h[0]) + '</span><b>' + esc(h[1]) + '</b></div>' }).join('') + '</div>' +
      '<table><thead><tr><th>الصنف</th><th>الكمية</th><th>سعر الوحدة</th><th>الخصم</th><th>القيمة</th></tr></thead><tbody>' +
      (v.rows.length ? v.rows.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td><td>' + r[2] + '</td><td>' + r[3] + '</td><td><b>' + r[4] + '</b></td></tr>' }).join('') : '<tr><td colspan="5">لا توجد أصناف محفوظة في هذه الفاتورة</td></tr>') +
      '</tbody></table><table style="margin-top:8px;max-width:320px;margin-inline-start:auto"><tbody>' + v.totals.map(function (t) { return '<tr><td>' + esc(t[0]) + '</td><td><b>' + esc(t[1]) + '</b></td></tr>' }).join('') + '</tbody></table>' + (v.extra || '')
    var wrap = document.createElement('div')
    wrap.className = 'iv-wrap'; wrap.id = 'iv-wrap'
    wrap.innerHTML = '<div class="iv-box">' + body + '<div class="iv-actions"><button class="iv-print">طباعة</button><button class="iv-close">إغلاق</button></div></div>'
    wrap.addEventListener('click', function (e) { if (e.target === wrap) wrap.remove() })
    wrap.querySelector('.iv-close').onclick = function () { wrap.remove() }
    wrap.querySelector('.iv-print').onclick = function () {
      var w = window.open('', '_blank', 'width=480,height=720'); if (!w) { window.print(); return }
      w.document.write('<!doctype html><html dir="rtl"><head><meta charset="utf-8"><title>' + esc(v.title) + '</title><style>body{font-family:Cairo,Tahoma,sans-serif;margin:10px;color:#000}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border-bottom:1px dashed #999;padding:3px;text-align:right}.iv-head{display:grid;grid-template-columns:1fr 1fr;gap:2px 10px;font-size:12px;margin:8px 0}.iv-head span{opacity:.7;margin-left:6px}.iv-sub{font-size:11px;color:#444}.iv-tag{border:1px solid #000;padding:1px 8px;border-radius:8px}</style></head><body>' + body + '</body></html>')
      w.document.close(); setTimeout(function () { w.focus(); w.print() }, 300)
    }
    document.body.appendChild(wrap)
  }

  window.InvoiceView = {
    open: function (kind, rec) {
      var entity = kind === 'purchase' ? 'RawMaterialPurchase' : 'Order'
      var get = typeof rec === 'string' ? api(entity + '/' + rec) : Promise.resolve(rec)
      return get.then(function (doc) {
        if (!doc) { alert('الفاتورة غير موجودة'); return }
        return (kind === 'purchase' ? purchase(doc) : sale(doc)).then(render)
      })
    }
  }
  window.__posInvoiceView = function (kind, rec) { return window.InvoiceView.open(kind, rec) }
})()
