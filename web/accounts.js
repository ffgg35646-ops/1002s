// حسابات العملاء والموردين — entity "AccountEntry" (one line of a statement) and "Installment" (a scheduled due).
// AccountEntry: { party_type: customer|supplier, party_id, party_name, kind: opening|sale|purchase|payment|adjust,
//                 amount, effect: +1 (raises what is owed) | -1 (lowers it), date, ref_no, order_id, method_id,
//                 method_name, wallet_tx_id, notes, staff_name }
// Customer balance = what the customer owes us; supplier balance = what we owe the supplier.
// Credit sales in the cashier screen use the payment method "آجل" (type credit): each such invoice becomes one
// sale entry here (once — matched by its order id). A payment moves money once: the chosen payment method and
// one WalletTransaction, linked to the entry.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('pg-back-btn', '/')
  if (!P.can('accounts') && !P.can('supplier_accounts')) { P.deny($('pg-main'), 'لا تملك صلاحية حسابات العملاء أو الموردين — يمنحها المدير من شاشة المستخدمين.'); return }
  // each side only for whoever may see it
  if (!P.can('accounts')) [].forEach.call(document.querySelectorAll('.cx-tab[data-tab=customer]'), function (b) { b.style.display = 'none' })
  if (!P.can('supplier_accounts')) [].forEach.call(document.querySelectorAll('.cx-tab[data-tab=supplier]'), function (b) { b.style.display = 'none' })

  var D = { customer: [], supplier: [], entries: [], inst: [], methods: [], orders: [] }, tab = (/[?&]tab=(supplier|due)/.exec(location.search) || [0, P.can('accounts') ? 'customer' : 'supplier'])[1], sel = null, busy = false
  var KIND = { opening: 'رصيد افتتاحي', sale: 'فاتورة بيع آجل', purchase: 'فاتورة مشتريات', payment: 'سداد', adjust: 'تسوية', refund: 'مرتجع' }
  var ENT = { customer: 'Customer', supplier: 'Supplier' }

  function today() { return P.day(new Date()) }
  function entriesOf(p) { return D.entries.filter(function (e) { return e.party_type === tab && e.party_id === p.id }) }
  function balanceOf(p) { return entriesOf(p).reduce(function (a, e) { return a + P.num(e.amount) * (P.num(e.effect) || 1) }, 0) }
  function creditMethod() { return D.methods.filter(function (m) { return m.type === 'credit' })[0] || null }
  function card(k, v) { return '<div class="cx-card"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>' }

  // ── credit sales from the cashier screen → one entry per invoice ──
  function syncCreditSales() {
    var cm = creditMethod(); if (!cm) return Promise.resolve()
    var have = {}; D.entries.forEach(function (e) { if (e.order_id) have[e.order_id] = 1 })
    var todo = D.orders.filter(function (o) {
      if (have[o.id] || o.status === 'cancelled' || o.is_held) return false
      return o.payment_method_id === cm.id || (o.mixed_payments || []).some(function (m) { return m.method_id === cm.id && P.num(m.amount) > 0 })
    })
    return todo.reduce(function (chain, o) {
      return chain.then(function () {
        var amt = (o.mixed_payments || []).filter(function (m) { return m.method_id === cm.id }).reduce(function (a, m) { return a + P.num(m.amount) }, 0) || P.num(o.total)
        var c = D.customer.filter(function (x) { return (o.customer_phone && x.phone === o.customer_phone) || (o.customer_name && x.name === o.customer_name) })[0]
        var make = c ? Promise.resolve(c) : (o.customer_name || o.customer_phone)
          ? P.api('POST', 'Customer', { name: o.customer_name || o.customer_phone, phone: o.customer_phone || '', address: o.customer_address || '', restaurant_id: P.rid() }).then(function (n) { D.customer.push(n); return n })
          : Promise.resolve(null)
        return make.then(function (cust) {
          return P.api('POST', 'AccountEntry', { party_type: 'customer', party_id: cust ? cust.id : '', party_name: cust ? cust.name : 'عميل غير محدد', kind: 'sale', amount: amt, effect: 1,
            date: P.day(o.created_date), ref_no: o.invoice_number || o.order_number || '', order_id: o.id, notes: 'فاتورة بيع آجل من الكاشير', staff_name: o.staff_name || '', restaurant_id: P.rid() })
        }).then(function (e) { D.entries.push(e) })
      })
    }, Promise.resolve())
  }

  function render() {
    ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (x) { x.classList.toggle('active', x.getAttribute('data-tab') === tab) })
    if (tab === 'due') return renderDue()
    var list = D[tab], q = $('ac-q').value.trim()
    var shown = list.filter(function (p) { return !q || [p.name, p.phone].join(' ').indexOf(q) >= 0 })
      .map(function (p) { return { p: p, b: balanceOf(p) } }).sort(function (a, b) { return b.b - a.b })
    var total = list.reduce(function (a, p) { return a + balanceOf(p) }, 0)
    var unassigned = D.entries.filter(function (e) { return e.party_type === tab && !e.party_id })
    $('ac-cards').innerHTML = card(tab === 'customer' ? 'إجمالي مستحق على العملاء' : 'إجمالي مستحق للموردين', P.money(total)) +
      card('عدد الحسابات', list.length) + card('أقساط مستحقة اليوم أو متأخرة', D.inst.filter(function (i) { return i.party_type === tab && !i.paid && i.due_date <= today() }).length) +
      (unassigned.length ? card('فواتير آجل بلا عميل', unassigned.length) : '')
    $('ac-parties').innerHTML = shown.map(function (x) {
      return '<button type="button" class="ac-party' + (sel && sel.id === x.p.id ? ' on' : '') + '" data-id="' + esc(x.p.id) + '"><span>' + esc(x.p.name) + '<small>' + esc(x.p.phone || '') + '</small></span><b class="' + (x.b > 0.004 ? 'pos' : 'zero') + '">' + P.money(x.b) + '</b></button>'
    }).join('') || '<div class="cx-empty">لا توجد حسابات</div>'
    ;[].forEach.call(document.querySelectorAll('.ac-party'), function (b) { b.onclick = function () { sel = list.filter(function (p) { return p.id === b.getAttribute('data-id') })[0]; render() } })
    detail()
  }

  function detail() {
    var box = $('ac-detail')
    if (!sel) { box.innerHTML = '<div class="cx-empty">اختر ' + (tab === 'customer' ? 'عميلاً' : 'مورداً') + ' من القائمة</div>'; return }
    var bal = balanceOf(sel), isC = tab === 'customer'
    var inst = D.inst.filter(function (i) { return i.party_type === tab && i.party_id === sel.id }).sort(function (a, b) { return a.due_date < b.due_date ? -1 : 1 })
    box.innerHTML = '<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center"><div><h2 style="margin:0;font-size:20px;font-weight:800">' + esc(sel.name) + '</h2><span class="pg-dim">' + esc(sel.phone || '') + (sel.address ? ' • ' + esc(sel.address) : '') + '</span></div>' +
      '<div><span class="pg-dim">' + (isC ? 'المستحق على العميل' : 'المستحق للمورد') + '</span><div class="ac-bal" style="color:' + (bal > 0.004 ? '#ef4444' : '#22c55e') + '">' + P.money(bal) + '</div></div></div>' +
      '<div class="ac-actions"><button class="cx-btn cx-primary" id="ac-debt">' + (isC ? '+ بيع آجل' : '+ شراء آجل') + '</button><button class="cx-btn cx-primary" id="ac-pay">' + (isC ? 'تحصيل دفعة' : 'سداد دفعة') + '</button>' +
      '<button class="cx-btn" id="ac-plan">جدولة أقساط</button><button class="cx-btn" id="ac-open">رصيد افتتاحي</button><button class="cx-btn" id="ac-edit">تعديل البيانات</button></div>' +
      (inst.length ? '<h3 style="margin:12px 0 6px">الأقساط</h3><table class="pg-rtable"><thead><tr><th>تاريخ الاستحقاق</th><th>المبلغ</th><th>المدفوع</th><th>الحالة</th><th>ملاحظات</th></tr></thead><tbody>' + inst.map(function (i) {
        var st = i.paid ? '<span class="pg-tag green">مدفوع</span>' : i.due_date < today() ? '<span class="pg-tag red">متأخر</span>' : i.due_date === today() ? '<span class="pg-tag amber">مستحق اليوم</span>' : '<span class="pg-tag">قادم</span>'
        return '<tr><td>' + esc(i.due_date) + '</td><td>' + P.money(i.amount) + '</td><td>' + P.money(i.paid ? i.amount : i.paid_amount) + '</td><td>' + st + (!i.paid ? ' <button class="pg-mini" data-payinst="' + esc(i.id) + '">' + (isC ? 'تحصيل' : 'سداد') + '</button>' : '') + '</td><td>' + esc(i.notes || '') + '</td></tr>'
      }).join('') + '</tbody></table>' : '') +
      invoicesBlock() +
      '<h3 style="margin:14px 0 6px">كشف الحساب</h3><div class="cx-filters" style="margin-bottom:8px"><label>من<input type="date" id="st-from" /></label><label>إلى<input type="date" id="st-to" value="' + today() + '" /></label><button class="cx-btn" id="st-print">طباعة كشف الحساب</button></div><div id="st-body"></div>'
    $('ac-debt').onclick = function () { entryForm(isC ? 'sale' : 'purchase') }
    $('ac-pay').onclick = function () { payForm(null) }
    $('ac-open').onclick = function () { entryForm('opening') }
    $('ac-plan').onclick = planForm
    $('ac-edit').onclick = function () { partyForm(sel) }
    ;[].forEach.call(document.querySelectorAll('[data-payinst]'), function (b) { b.onclick = function () { payForm(D.inst.filter(function (i) { return i.id === b.getAttribute('data-payinst') })[0]) } })
    $('st-from').onchange = $('st-to').onchange = statement
    $('st-print').onclick = function () { P.printHtml('كشف حساب ' + (isC ? 'عميل' : 'مورد') + ': ' + sel.name, '<div class="pg-rhead"><div><span>الاسم</span><b>' + esc(sel.name) + '</b></div><div><span>الفترة</span><b>' + esc(($('st-from').value || 'البداية') + ' → ' + $('st-to').value) + '</b></div></div>' + $('st-body').innerHTML) }
    statement()
  }

  // the party's invoices, each paid off oldest first by the payments on the account
  function allocation() {
    var all = entriesOf(sel), pool = all.filter(function (e) { return P.num(e.effect) < 0 }).reduce(function (a, e) { return a + P.num(e.amount) }, 0), out = {}
    all.filter(function (e) { return P.num(e.effect) >= 0 }).sort(function (a, b) { return a.date === b.date ? new Date(a.created_date) - new Date(b.created_date) : (a.date < b.date ? -1 : 1) }).forEach(function (e) {
      var take = Math.min(pool, P.num(e.amount)); pool -= take; out[e.id] = take
    })
    return out
  }
  function invoicesBlock() {
    var paid = allocation()
    var inv = entriesOf(sel).filter(function (e) { return e.purchase_id || e.order_id }).filter(function (e) { return e.kind === 'purchase' || e.kind === 'sale' })
    if (!inv.length) return ''
    return '<h3 style="margin:14px 0 6px">الفواتير</h3><table class="pg-rtable"><thead><tr><th>الفاتورة</th><th>التاريخ</th><th>الاستحقاق</th><th>الإجمالي</th><th>المدفوع</th><th>المتبقي</th><th>الحالة</th><th></th></tr></thead><tbody>' +
      inv.sort(function (a, b) { return a.date < b.date ? 1 : -1 }).map(function (e) {
        var p = paid[e.id] || 0, left = Math.max(0, P.num(e.amount) - p)
        var late = D.inst.some(function (i) { return !i.paid && i.due_date < today() && ((e.purchase_id && i.purchase_id === e.purchase_id) || (e.order_id && i.order_id === e.order_id)) })
        var st = left <= 0.004 ? '<span class="pg-tag green">مدفوعة</span>' : late ? '<span class="pg-tag red">متأخرة</span>' : p > 0 ? '<span class="pg-tag amber">جزئي</span>' : '<span class="pg-tag">آجلة</span>'
        var due = e.due_date || (D.inst.filter(function (i) { return (e.order_id && i.order_id === e.order_id) || (e.purchase_id && i.purchase_id === e.purchase_id) }).map(function (i) { return i.due_date }).sort().pop()) || ''
        return '<tr><td>' + esc(e.ref_no || '') + '</td><td>' + esc(e.date) + '</td><td>' + esc(due) + '</td><td>' + P.money(e.amount) + '</td><td>' + P.money(p) + '</td><td><b>' + P.money(left) + '</b></td><td>' + st +
          '</td><td><button class="pg-mini" data-inv="' + esc(e.purchase_id ? 'purchase:' + e.purchase_id : 'sale:' + e.order_id) + '">التفاصيل</button></td></tr>'
      }).join('') + '</tbody></table>'
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-inv]'); if (!b || !window.InvoiceView) return
    var x = b.getAttribute('data-inv').split(':'); window.InvoiceView.open(x[0], x[1])
  })
  // a payment without a chosen instalment goes to the oldest unpaid ones
  function settleInstalments(amount, entryId, date) {
    var left = amount, jobs = []
    D.inst.filter(function (i) { return i.party_type === tab && i.party_id === sel.id && !i.paid }).sort(function (a, b) { return a.due_date < b.due_date ? -1 : 1 }).forEach(function (i) {
      if (left <= 0.004) return
      var open = P.num(i.amount) - P.num(i.paid_amount), take = Math.min(open, left); left -= take
      var full = take >= open - 0.004
      jobs.push(P.api('PUT', 'Installment/' + i.id, full ? { paid: true, paid_amount: P.num(i.amount), paid_entry_id: entryId, paid_date: date } : { paid_amount: Math.round((P.num(i.paid_amount) + take) * 100) / 100 }))
    })
    return Promise.all(jobs)
  }

  // opening balance before "from", then each line with its running balance
  function statement() {
    var from = $('st-from').value, to = $('st-to').value
    var all = entriesOf(sel).sort(function (a, b) { return a.date === b.date ? new Date(a.created_date) - new Date(b.created_date) : (a.date < b.date ? -1 : 1) })
    var open = all.filter(function (e) { return from && e.date < from }).reduce(function (a, e) { return a + P.num(e.amount) * (P.num(e.effect) || 1) }, 0)
    var run = open, isC = tab === 'customer'
    var rows = all.filter(function (e) { return (!from || e.date >= from) && (!to || e.date <= to) }).map(function (e) {
      var up = (P.num(e.effect) || 1) > 0; run += P.num(e.amount) * (up ? 1 : -1)
      var link = (e.kind === 'purchase' && e.purchase_id) ? ' <button class="pg-mini" data-inv="purchase:' + esc(e.purchase_id) + '">عرض</button>' : (e.kind === 'sale' && e.order_id) ? ' <button class="pg-mini" data-inv="sale:' + esc(e.order_id) + '">عرض</button>' : ''
      return '<tr><td>' + esc(e.date) + '</td><td>' + esc(KIND[e.kind] || e.kind) + (e.ref_no ? ' — ' + esc(e.ref_no) : '') + link + (e.method_name ? ' (' + esc(e.method_name) + ')' : '') + (e.notes ? '<div class="pg-dim">' + esc(e.notes) + '</div>' : '') +
        '</td><td>' + (up ? P.money(e.amount) : '') + '</td><td>' + (!up ? P.money(e.amount) : '') + '</td><td><b>' + P.money(run) + '</b></td></tr>'
    }).join('')
    $('st-body').innerHTML = '<table class="pg-rtable"><thead><tr><th>التاريخ</th><th>البيان</th><th>' + (isC ? 'عليه (مدين)' : 'له (دائن)') + '</th><th>' + (isC ? 'سدّد (دائن)' : 'سدّدنا (مدين)') + '</th><th>الرصيد</th></tr></thead><tbody>' +
      '<tr><td colspan="4"><b>الرصيد الافتتاحي للفترة</b></td><td><b>' + P.money(open) + '</b></td></tr>' + rows +
      '<tr><td colspan="4"><b>الرصيد في نهاية الفترة</b></td><td><b>' + P.money(run) + '</b></td></tr></tbody></table>'
  }

  // ── forms ──
  function partyForm(p) {
    var isC = tab === 'customer'
    P.modal('<h2>' + (p ? 'تعديل' : isC ? 'عميل جديد' : 'مورد جديد') + '</h2><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<label>الاسم *<input id="pf-name" value="' + esc(p ? p.name : '') + '" /></label><label>الهاتف<input id="pf-phone" inputmode="tel" value="' + esc(p ? p.phone || '' : '') + '" /></label>' +
      '<label>العنوان<input id="pf-addr" value="' + esc(p ? p.address || '' : '') + '" /></label><div class="pg-msg bad" id="pf-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="pf-save">حفظ</button></div></div>')
    $('pf-save').onclick = function () {
      var body = { name: $('pf-name').value.trim(), phone: $('pf-phone').value.trim(), address: $('pf-addr').value.trim() }
      if (!body.name) { $('pf-msg').textContent = 'الاسم مطلوب'; return }
      ;(p ? P.api('PUT', ENT[tab] + '/' + p.id, body) : P.api('POST', ENT[tab], Object.assign(body, { restaurant_id: P.rid() })))
        .then(function (r) { P.closeModal(true); sel = r; return load() }).catch(function (e) { $('pf-msg').textContent = e.message })
    }
  }
  function entryForm(kind) {
    P.modal('<h2>' + KIND[kind] + ' — ' + esc(sel.name) + '</h2><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<div class="pg-row"><label>المبلغ *<input type="number" step="0.01" min="0" id="ef-amt" /></label><label>التاريخ<input type="date" id="ef-date" value="' + today() + '" /></label></div>' +
      (kind !== 'opening' ? '<label>رقم الفاتورة / المرجع<input id="ef-ref" /></label>' : '') + '<label>ملاحظات<input id="ef-notes" /></label>' +
      '<div class="pg-msg bad" id="ef-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="ef-save">حفظ</button></div></div>')
    $('ef-save').onclick = function () {
      var amt = P.num($('ef-amt').value)
      if (amt <= 0) { $('ef-msg').textContent = 'اكتب المبلغ'; return }
      if (busy) return; busy = true
      P.api('POST', 'AccountEntry', { party_type: tab, party_id: sel.id, party_name: sel.name, kind: kind, amount: amt, effect: 1, date: $('ef-date').value || today(),
        ref_no: $('ef-ref') ? $('ef-ref').value.trim() : '', notes: $('ef-notes').value.trim(), staff_name: P.staff.name, restaurant_id: P.rid() })
        .then(function () {
          // the "آجل" balance = what customers still owe: cashier credit sales raise it there, sales/openings added here raise it too, collections lower it
          var cm = creditMethod()
          if (tab === 'customer' && cm) return P.api('PUT', 'PaymentMethod/' + cm.id, { $inc: { balance: amt } })
        })
        .then(function () { P.closeModal(true); return load() }).catch(function (e) { $('ef-msg').textContent = e.message }).then(function () { busy = false })
    }
  }
  function payForm(inst) {
    var isC = tab === 'customer', bal = balanceOf(sel)
    var methods = D.methods.filter(function (m) { return m.type !== 'credit' })
    P.modal('<h2>' + (isC ? 'تحصيل دفعة من ' : 'سداد دفعة إلى ') + esc(sel.name) + '</h2><p class="pg-note">المستحق الآن: ' + P.money(bal) + (inst ? ' — قسط بتاريخ ' + esc(inst.due_date) : '') + '</p><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<div class="pg-row"><label>المبلغ *<input type="number" step="0.01" min="0" id="pp-amt" value="' + (inst ? Math.round((P.num(inst.amount) - P.num(inst.paid_amount)) * 100) / 100 : bal > 0 ? Math.round(bal * 100) / 100 : '') + '" /></label><label>التاريخ<input type="date" id="pp-date" value="' + today() + '" /></label></div>' +
      '<label>' + (isC ? 'استلام في' : 'الدفع من') + '<select id="pp-method">' + P.methodOptions(methods, (methods.filter(function (m) { return m.type === 'cash' })[0] || {}).id) + '</select></label><label>ملاحظات<input id="pp-notes" /></label>' +
      '<div class="pg-msg bad" id="pp-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="pp-save" style="height:52px;font-size:17px">' + (isC ? 'تسجيل التحصيل' : 'تسجيل السداد') + '</button></div></div>')
    $('pp-save').onclick = function () {
      var amt = P.num($('pp-amt').value), m = methods.filter(function (x) { return x.id === $('pp-method').value })[0]
      if (amt <= 0) { $('pp-msg').textContent = 'اكتب المبلغ'; return }
      if (!m) { $('pp-msg').textContent = 'اختر طريقة الدفع'; return }
      if (busy) return
      var gate = P.isManager() || P.can('accounts') ? Promise.resolve(true) : P.managerGate()
      gate.then(function (ok) {
        if (!ok) return
        busy = true; $('pp-save').disabled = true
        var label = (isC ? 'تحصيل من العميل ' : 'سداد للمورد ') + sel.name
        // 1) the statement line, 2) the money (once), 3) the link between them
        P.api('POST', 'AccountEntry', { party_type: tab, party_id: sel.id, party_name: sel.name, kind: 'payment', amount: amt, effect: -1, date: $('pp-date').value || today(),
          method_id: m.id, method_name: m.name, installment_id: inst ? inst.id : '', notes: $('pp-notes').value.trim(), staff_name: P.staff.name, restaurant_id: P.rid() })
          .then(function (entry) {
            return P.moveMoney(m, isC ? amt : -amt, { description: label, source: 'account', account_entry_id: entry.id, party_type: tab, party_id: sel.id })
              .then(function (tx) {
                var cm = creditMethod()
                // a customer paying off a credit sale also lowers the "آجل" balance (what is still owed)
                var credit = isC && cm ? P.api('PUT', 'PaymentMethod/' + cm.id, { $inc: { balance: -amt } }) : null
                var d0 = $('pp-date').value || today()
                var settle = inst ? (amt >= P.num(inst.amount) - P.num(inst.paid_amount) - 0.004
                  ? P.api('PUT', 'Installment/' + inst.id, { paid: true, paid_amount: P.num(inst.amount), paid_entry_id: entry.id, paid_date: d0 })
                  : P.api('PUT', 'Installment/' + inst.id, { paid_amount: Math.round((P.num(inst.paid_amount) + amt) * 100) / 100 })) : settleInstalments(amt, entry.id, d0)
                return Promise.all([P.api('PUT', 'AccountEntry/' + entry.id, { wallet_tx_id: tx ? tx.id : '' }), credit, settle])
              })
          })
          .then(function () { P.closeModal(true); return load() })
          .catch(function (e) { $('pp-msg').textContent = 'تعذّر التسجيل: ' + e.message })
          .then(function () { busy = false })
      })
    }
  }
  function planForm() {
    var bal = balanceOf(sel)
    P.modal('<h2>جدولة أقساط — ' + esc(sel.name) + '</h2><p class="pg-note">المستحق الآن: ' + P.money(bal) + '</p><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<div class="pg-row"><label>إجمالي المبلغ<input type="number" step="0.01" id="pl-total" value="' + (bal > 0 ? Math.round(bal * 100) / 100 : '') + '" /></label><label>عدد الأقساط<input type="number" min="1" id="pl-n" value="3" /></label></div>' +
      '<div class="pg-row"><label>أول استحقاق<input type="date" id="pl-first" value="' + today() + '" /></label><label>كل<select id="pl-every"><option value="month">شهر</option><option value="week">أسبوع</option><option value="day">يوم</option></select></label></div>' +
      '<label>ملاحظات<input id="pl-notes" /></label><div class="pg-msg bad" id="pl-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="pl-save">إنشاء الجدول</button></div></div>')
    $('pl-save').onclick = function () {
      var total = P.num($('pl-total').value), n = Math.max(1, Math.floor(P.num($('pl-n').value))), first = $('pl-first').value, every = $('pl-every').value
      if (total <= 0 || !first) { $('pl-msg').textContent = 'اكتب المبلغ وتاريخ أول قسط'; return }
      var each = Math.floor(total / n * 100) / 100, jobs = []
      for (var i = 0; i < n; i++) {
        var d = new Date(first + 'T12:00:00')
        if (every === 'month') d.setMonth(d.getMonth() + i); else d.setDate(d.getDate() + i * (every === 'week' ? 7 : 1))
        var amt = i === n - 1 ? Math.round((total - each * (n - 1)) * 100) / 100 : each
        jobs.push({ party_type: tab, party_id: sel.id, party_name: sel.name, due_date: P.day(d), amount: amt, paid: false, notes: $('pl-notes').value.trim(), restaurant_id: P.rid() })
      }
      jobs.reduce(function (c, j) { return c.then(function () { return P.api('POST', 'Installment', j) }) }, Promise.resolve())
        .then(function () { P.closeModal(true); return load() }).catch(function (e) { $('pl-msg').textContent = e.message })
    }
  }

  function renderDue() {
    var list = D.inst.filter(function (i) { return !i.paid && P.can(i.party_type === 'supplier' ? 'supplier_accounts' : 'accounts') }).sort(function (a, b) { return a.due_date < b.due_date ? -1 : 1 })
    $('ac-cards').innerHTML = card('متأخرة', list.filter(function (i) { return i.due_date < today() }).length) + card('مستحقة اليوم', list.filter(function (i) { return i.due_date === today() }).length) +
      card('قادمة خلال 7 أيام', list.filter(function (i) { var d = (new Date(i.due_date) - new Date(today())) / 864e5; return d > 0 && d <= 7 }).length)
    $('ac-parties').innerHTML = ''
    $('ac-detail').innerHTML = list.length ? '<table class="pg-rtable"><thead><tr><th>الاستحقاق</th><th>النوع</th><th>الاسم</th><th>المبلغ</th><th>الحالة</th></tr></thead><tbody>' + list.map(function (i) {
      return '<tr><td>' + esc(i.due_date) + '</td><td>' + (i.party_type === 'customer' ? 'عميل' : 'مورد') + '</td><td>' + esc(i.party_name) + '</td><td>' + P.money(i.amount) + '</td><td>' +
        (i.due_date < today() ? '<span class="pg-tag red">متأخر</span>' : i.due_date === today() ? '<span class="pg-tag amber">اليوم</span>' : '<span class="pg-tag">قادم</span>') + '</td></tr>'
    }).join('') + '</tbody></table>' : '<div class="cx-empty">لا توجد أقساط غير مدفوعة</div>'
  }

  ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (b) { b.onclick = function () { tab = b.getAttribute('data-tab'); sel = null; render() } })
  $('ac-q').oninput = render
  $('ac-add').onclick = function () { if (tab !== 'due') partyForm(null) }

  function load() {
    return Promise.all([P.list('Customer'), P.list('Supplier'), P.list('AccountEntry'), P.list('Installment'), P.methods(),
      P.list('Order', '&fields=id,status,is_held,payment_method_id,mixed_payments,total,customer_name,customer_phone,customer_address,invoice_number,order_number,created_date,staff_name')]).then(function (r) {
      D.customer = r[0]; D.supplier = r[1]; D.entries = r[2]; D.inst = r[3]; D.methods = r[4]; D.orders = r[5]
      return syncCreditSales()
    }).then(function () {
      if (sel) sel = (D[tab] || []).filter(function (p) { return p.id === sel.id })[0] || null
      render()
      if (!creditMethod() && P.isManager() && !document.getElementById('ac-credit-hint')) {
        var hint = document.createElement('p'); hint.id = 'ac-credit-hint'; hint.className = 'pg-note'
        hint.innerHTML = 'لتسجيل البيع الآجل من شاشة الكاشير: <button class="pg-mini" id="ac-mk-credit">إضافة طريقة دفع "آجل"</button>'
        $('ac-cards').parentNode.insertBefore(hint, $('ac-cards'))
        $('ac-mk-credit').onclick = function () { P.api('POST', 'PaymentMethod', { name: 'آجل', type: 'credit', active: true, balance: 0, restaurant_id: P.rid() }).then(function () { hint.remove(); load() }) }
      }
    })
  }
  load()
})()
