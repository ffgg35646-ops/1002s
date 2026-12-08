// الموظفين والمرتبات
// Employee:   name, job, phone, salary (monthly), shift_start "HH:MM", grace_minutes, late_per_minute, absence_day_value, active, notes
// Attendance: employee_id, employee_name, date, check_in, check_out, status present|late|absent|leave, late_minutes, notes
// EmpAdvance: employee_id, employee_name, kind advance|deduction|bonus, amount, date, month "YYYY-MM" (the payroll it applies to), notes
//             (an advance is money paid out now — recorded once as an expense + treasury movement — and taken back from that month's salary)
// SalaryPayment: employee_id, employee_name, month, net, amount (paid now), method, date, receipt_no, expense_id, wallet_tx_id
// Every payment out is ONE ShiftExpenses record (type "رواتب" or "سلفة موظف") + ONE treasury movement on the chosen method.
// The expense carries the open shift only when paid in cash, so the shift's expected cash drops once and card/wallet payments don't touch it.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('pg-back-btn', '/')
  if (!P.can('payroll')) { P.deny($('pg-main'), 'لا تملك صلاحية الموظفين والمرتبات — يمنحها المدير من شاشة المستخدمين.'); return }

  var D = { emp: [], att: [], adv: [], pay: [], methods: [] }, tab = 'attendance', busy = false
  var KIND = { advance: 'سلفة', deduction: 'خصم', bonus: 'مكافأة' }
  var ST = { present: ['حاضر', 'green'], late: ['متأخر', 'amber'], absent: ['غائب', 'red'], leave: ['إجازة', ''] }
  var box = $('py-body')

  function today() { return P.day(new Date()) }
  function month(d) { return String(d || today()).slice(0, 7) }
  function hm(d) { d = d || new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) }
  function mins(t) { var p = String(t || '').split(':'); return p.length < 2 ? null : +p[0] * 60 + +p[1] }
  function emp(id) { return D.emp.filter(function (e) { return e.id === id })[0] }
  function active() { return D.emp.filter(function (e) { return e.active !== false }) }
  function card(k, v) { return '<div class="cx-card"><span>' + esc(k) + '</span><strong>' + esc(v) + '</strong></div>' }
  function tag(st) { var s = ST[st] || [st || '—', '']; return '<span class="pg-tag ' + s[1] + '">' + esc(s[0]) + '</span>' }
  function attOf(id, date) { return D.att.filter(function (a) { return a.employee_id === id && a.date === date })[0] }
  function empOptions(sel, all) { return (all ? '<option value="">كل الموظفين</option>' : '') + active().map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === sel ? ' selected' : '') + '>' + esc(e.name) + '</option>' }).join('') }
  function gate() { return P.isManager() ? Promise.resolve(true) : P.managerGate() }

  // one expense + one treasury movement
  function payOut(method, amount, type, desc, extra) {
    return P.openShift().then(function (shift) {
      var now = new Date()
      return P.api('POST', 'ShiftExpenses', Object.assign({ restaurant_id: P.rid(), shift_id: shift && method.type === 'cash' ? shift.id : '', expense_type: type, description: desc, amount: amount,
        payment_method: method.name, payment_method_id: method.id, staff_id: P.staff.id, staff_name: P.staff.name, expense_date: P.day(now), expense_time: now.toLocaleTimeString('ar-EG'), source: 'payroll' }, extra || {}))
        .then(function (ex) {
          return P.moveMoney(method, -amount, Object.assign({ description: desc, source: 'payroll', expense_id: ex.id }, extra || {})).then(function (tx) {
            if (tx) P.api('PUT', 'ShiftExpenses/' + ex.id, { wallet_tx_id: tx.id }).catch(function () {})
            return { expense: ex, tx: tx }
          })
        })
    })
  }

  // ── payroll maths for one employee and month ──
  function calc(e, m) {
    var adv = D.adv.filter(function (a) { return a.employee_id === e.id && a.month === m })
    var sum = function (k) { return adv.filter(function (a) { return a.kind === k }).reduce(function (s, a) { return s + P.num(a.amount) }, 0) }
    var att = D.att.filter(function (a) { return a.employee_id === e.id && month(a.date) === m })
    var absent = att.filter(function (a) { return a.status === 'absent' }).length
    var lateMin = att.reduce(function (s, a) { return s + P.num(a.late_minutes) }, 0)
    var dayValue = P.num(e.absence_day_value) || P.num(e.salary) / 30
    var r = { salary: P.num(e.salary), bonus: sum('bonus'), deduction: sum('deduction'), advance: sum('advance'), absent: absent, absenceDed: Math.round(absent * dayValue * 100) / 100,
      lateMin: lateMin, lateDed: Math.round(lateMin * P.num(e.late_per_minute) * 100) / 100 }
    r.net = Math.round((r.salary + r.bonus - r.deduction - r.advance - r.absenceDed - r.lateDed) * 100) / 100
    r.paid = D.pay.filter(function (p) { return p.employee_id === e.id && p.month === m }).reduce(function (s, p) { return s + P.num(p.amount) }, 0)
    r.left = Math.round((r.net - r.paid) * 100) / 100
    return r
  }

  function render() {
    ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (x) { x.classList.toggle('active', x.getAttribute('data-tab') === tab) })
    ;({ attendance: attendance, employees: employees, advances: advances, payroll: payroll, reports: reports })[tab]()
  }

  // ── today's attendance (big touch buttons) ──
  function attendance() {
    var d = today(), list = active()
    var counts = { present: 0, late: 0, absent: 0, leave: 0 }
    list.forEach(function (e) { var a = attOf(e.id, d); if (a) counts[a.status] = (counts[a.status] || 0) + 1 })
    box.innerHTML = '<div class="cx-cards">' + card('الموظفون', list.length) + card('حاضر', counts.present) + card('متأخر', counts.late) + card('غائب', counts.absent) + card('إجازة', counts.leave) + '</div>' +
      (list.length ? '<div class="py-att">' + list.map(function (e) {
        var a = attOf(e.id, d)
        return '<div class="py-att-row"><div><b>' + esc(e.name) + '</b><div class="pg-dim">' + esc(e.job || '') + (e.shift_start ? ' • يبدأ ' + esc(e.shift_start) : '') + '</div></div>' +
          '<div>' + (a ? tag(a.status) + (a.check_in ? ' حضور ' + esc(a.check_in) : '') + (a.late_minutes ? ' (تأخير ' + a.late_minutes + ' د)' : '') + (a.check_out ? ' • انصراف ' + esc(a.check_out) : '') : '<span class="pg-dim">لم يُسجَّل</span>') + '</div>' +
          '<div class="py-att-btns"><button class="cx-btn cx-primary" data-in="' + esc(e.id) + '"' + (a && a.check_in ? ' disabled' : '') + '>حضور</button><button class="cx-btn" data-out="' + esc(e.id) + '"' + (!a || !a.check_in || a.check_out ? ' disabled' : '') + '>انصراف</button>' +
          '<button class="cx-btn" data-abs="' + esc(e.id) + '">غياب</button><button class="cx-btn" data-leave="' + esc(e.id) + '">إجازة</button></div></div>'
      }).join('') + '</div>' : '<div class="cx-empty">أضف الموظفين من تبويب "الموظفون"</div>')
    function on(attr, fn) { [].forEach.call(box.querySelectorAll('[' + attr + ']'), function (b) { b.onclick = function () { if (!busy) fn(emp(b.getAttribute(attr))) } }) }
    on('data-in', function (e) {
      var t = hm(), late = 0, s = mins(e.shift_start)
      if (s != null) late = Math.max(0, mins(t) - s - P.num(e.grace_minutes))
      mark(e, { check_in: t, status: late > 0 ? 'late' : 'present', late_minutes: late })
    })
    on('data-out', function (e) { mark(e, { check_out: hm() }) })
    on('data-abs', function (e) { mark(e, { status: 'absent', check_in: '', check_out: '', late_minutes: 0 }) })
    on('data-leave', function (e) { mark(e, { status: 'leave', check_in: '', check_out: '', late_minutes: 0 }) })
  }
  function mark(e, body, date) {
    date = date || today(); busy = true
    var a = attOf(e.id, date)
    var req = a ? P.api('PUT', 'Attendance/' + a.id, body) : P.api('POST', 'Attendance', Object.assign({ employee_id: e.id, employee_name: e.name, date: date, status: 'present', late_minutes: 0, staff_name: P.staff.name, restaurant_id: P.rid() }, body))
    return req.then(load).catch(function (err) { alert('تعذّر الحفظ: ' + err.message) }).then(function () { busy = false })
  }

  // ── employees ──
  function employees() {
    box.innerHTML = '<div class="pg-actions" style="margin-bottom:10px"><button class="cx-btn cx-primary" id="py-new">+ موظف جديد</button></div>' +
      (D.emp.length ? '<div class="cx-table"><table><thead><tr><th>الاسم</th><th>الوظيفة</th><th>الهاتف</th><th>المرتب</th><th>بداية الدوام</th><th>الحالة</th><th></th></tr></thead><tbody>' + D.emp.map(function (e) {
        return '<tr><td><b>' + esc(e.name) + '</b>' + (e.notes ? '<div class="pg-dim">' + esc(e.notes) + '</div>' : '') + '</td><td>' + esc(e.job || '—') + '</td><td>' + esc(e.phone || '—') + '</td><td>' + P.money(e.salary) + '</td><td>' + esc(e.shift_start || '—') +
          '</td><td>' + (e.active === false ? '<span class="pg-tag red">موقوف</span>' : '<span class="pg-tag green">نشط</span>') + '</td><td><button class="pg-mini" data-edit="' + esc(e.id) + '">تعديل</button></td></tr>'
      }).join('') + '</tbody></table></div>' : '<div class="cx-empty">لا يوجد موظفون بعد</div>')
    $('py-new').onclick = function () { empForm(null) }
    ;[].forEach.call(box.querySelectorAll('[data-edit]'), function (b) { b.onclick = function () { empForm(emp(b.getAttribute('data-edit'))) } })
  }
  function empForm(e) {
    var v = function (k, d) { return esc(e && e[k] != null ? e[k] : d == null ? '' : d) }
    P.modal('<h2>' + (e ? 'تعديل موظف' : 'موظف جديد') + '</h2><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<div class="pg-row"><label>الاسم *<input id="ef-name" value="' + v('name') + '" /></label><label>الوظيفة<input id="ef-job" value="' + v('job') + '" /></label></div>' +
      '<div class="pg-row"><label>الهاتف<input id="ef-phone" inputmode="tel" value="' + v('phone') + '" /></label><label>تاريخ التعيين<input type="date" id="ef-hire" value="' + v('hire_date') + '" /></label></div>' +
      '<div class="pg-row"><label>المرتب الشهري *<input type="number" step="0.01" id="ef-salary" value="' + v('salary') + '" /></label><label>بداية الدوام<input type="time" id="ef-start" value="' + v('shift_start', '09:00') + '" /></label></div>' +
      '<div class="pg-row"><label>سماح التأخير (دقائق)<input type="number" id="ef-grace" value="' + v('grace_minutes', 10) + '" /></label><label>خصم دقيقة التأخير<input type="number" step="0.01" id="ef-lpm" value="' + v('late_per_minute', 0) + '" /></label></div>' +
      '<div class="pg-row"><label>خصم يوم الغياب (فارغ = المرتب ÷ 30)<input type="number" step="0.01" id="ef-day" value="' + v('absence_day_value') + '" /></label><label style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" id="ef-active"' + (!e || e.active !== false ? ' checked' : '') + ' /> نشط</label></div>' +
      '<label>ملاحظات<input id="ef-notes" value="' + v('notes') + '" /></label><div class="pg-msg bad" id="ef-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="ef-save">حفظ</button></div></div>')
    $('ef-save').onclick = function () {
      var body = { name: $('ef-name').value.trim(), job: $('ef-job').value.trim(), phone: $('ef-phone').value.trim(), hire_date: $('ef-hire').value, salary: P.num($('ef-salary').value),
        shift_start: $('ef-start').value, grace_minutes: P.num($('ef-grace').value), late_per_minute: P.num($('ef-lpm').value), absence_day_value: $('ef-day').value === '' ? '' : P.num($('ef-day').value),
        active: $('ef-active').checked, notes: $('ef-notes').value.trim() }
      if (!body.name) { $('ef-msg').textContent = 'الاسم مطلوب'; return }
      ;(e ? P.api('PUT', 'Employee/' + e.id, body) : P.api('POST', 'Employee', Object.assign(body, { restaurant_id: P.rid() })))
        .then(function () { P.closeModal(true); return load() }).catch(function (err) { $('ef-msg').textContent = err.message })
    }
  }

  // ── advances, deductions, bonuses ──
  function advances() {
    var m = $('py-adv-m') ? $('py-adv-m').value : month()
    var rows = D.adv.filter(function (a) { return a.month === m }).sort(function (a, b) { return a.date < b.date ? 1 : -1 })
    var sum = function (k) { return rows.filter(function (a) { return a.kind === k }).reduce(function (s, a) { return s + P.num(a.amount) }, 0) }
    box.innerHTML = '<div class="cx-filters"><label>شهر المرتب<input type="month" id="py-adv-m" value="' + m + '" /></label><button class="cx-btn cx-primary" id="py-adv-new">+ سلفة / خصم / مكافأة</button></div>' +
      '<div class="cx-cards">' + card('السلف', P.money(sum('advance'))) + card('الخصومات', P.money(sum('deduction'))) + card('المكافآت', P.money(sum('bonus'))) + '</div>' +
      (rows.length ? '<div class="cx-table"><table><thead><tr><th>التاريخ</th><th>الموظف</th><th>النوع</th><th>المبلغ</th><th>طريقة الصرف</th><th>ملاحظات</th></tr></thead><tbody>' + rows.map(function (a) {
        return '<tr><td>' + esc(a.date) + '</td><td>' + esc(a.employee_name) + '</td><td>' + esc(KIND[a.kind] || a.kind) + '</td><td>' + P.money(a.amount) + '</td><td>' + esc(a.method_name || '—') + '</td><td>' + esc(a.notes || '') + '</td></tr>'
      }).join('') + '</tbody></table></div>' : '<div class="cx-empty">لا توجد حركات في هذا الشهر</div>')
    $('py-adv-m').onchange = advances
    $('py-adv-new').onclick = advForm
  }
  function advForm() {
    var methods = D.methods.filter(function (m) { return m.type !== 'credit' })
    P.modal('<h2>سلفة / خصم / مكافأة</h2><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<label>الموظف<select id="af-emp">' + empOptions() + '</select></label>' +
      '<div class="pg-row"><label>النوع<select id="af-kind"><option value="advance">سلفة (تُصرف الآن وتُخصم من المرتب)</option><option value="deduction">خصم / جزاء</option><option value="bonus">مكافأة / حافز</option></select></label><label>المبلغ *<input type="number" step="0.01" id="af-amt" /></label></div>' +
      '<div class="pg-row"><label>التاريخ<input type="date" id="af-date" value="' + today() + '" /></label><label>يُحسب على مرتب شهر<input type="month" id="af-month" value="' + month() + '" /></label></div>' +
      '<label id="af-mwrap">الصرف من<select id="af-method">' + P.methodOptions(methods, (methods.filter(function (m) { return m.type === 'cash' })[0] || {}).id) + '</select></label>' +
      '<label>السبب / ملاحظات<input id="af-notes" /></label><div class="pg-msg bad" id="af-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="af-save">حفظ</button></div></div>')
    $('af-kind').onchange = function () { $('af-mwrap').style.display = $('af-kind').value === 'advance' ? '' : 'none' }
    $('af-save').onclick = function () {
      var e = emp($('af-emp').value), kind = $('af-kind').value, amt = P.num($('af-amt').value), m = methods.filter(function (x) { return x.id === $('af-method').value })[0]
      if (!e || amt <= 0) { $('af-msg').textContent = 'اختر الموظف واكتب المبلغ'; return }
      if (kind === 'advance' && !m) { $('af-msg').textContent = 'اختر طريقة الصرف'; return }
      gate().then(function (ok) {
        if (!ok || busy) return
        busy = true; $('af-save').disabled = true
        var rec = { employee_id: e.id, employee_name: e.name, kind: kind, amount: amt, date: $('af-date').value || today(), month: $('af-month').value || month(), notes: $('af-notes').value.trim(), staff_name: P.staff.name, restaurant_id: P.rid() }
        if (kind === 'advance') { rec.method_id = m.id; rec.method_name = m.name }
        P.api('POST', 'EmpAdvance', rec).then(function (a) {
          if (kind !== 'advance') return
          return payOut(m, amt, 'سلفة موظف', 'سلفة للموظف ' + e.name, { employee_id: e.id, advance_id: a.id }).then(function (r) { return P.api('PUT', 'EmpAdvance/' + a.id, { expense_id: r.expense.id, wallet_tx_id: r.tx ? r.tx.id : '' }) })
        }).then(function () { P.closeModal(true); return load() }).catch(function (err) { $('af-msg').textContent = 'تعذّر الحفظ: ' + err.message }).then(function () { busy = false })
      })
    }
  }

  // ── monthly payroll ──
  function payroll() {
    var m = $('py-pay-m') ? $('py-pay-m').value : month()
    var rows = D.emp.filter(function (e) { return e.active !== false || D.pay.some(function (p) { return p.employee_id === e.id && p.month === m }) }).map(function (e) { return { e: e, r: calc(e, m) } })
    var tot = function (k) { return rows.reduce(function (s, x) { return s + x.r[k] }, 0) }
    box.innerHTML = '<div class="cx-filters"><label>الشهر<input type="month" id="py-pay-m" value="' + m + '" /></label><button class="cx-btn" id="py-pay-print">طباعة كشف المرتبات</button></div>' +
      '<div class="cx-cards">' + card('إجمالي الصافي', P.money(tot('net'))) + card('المصروف', P.money(tot('paid'))) + card('المتبقي', P.money(tot('left'))) + '</div>' +
      '<div class="cx-table" id="py-sheet"><table><thead><tr><th>الموظف</th><th>المرتب</th><th>مكافآت</th><th>خصومات</th><th>سلف</th><th>غياب</th><th>تأخير</th><th>الصافي</th><th>المصروف</th><th>المتبقي</th><th class="no-print"></th></tr></thead><tbody>' +
      rows.map(function (x) {
        var r = x.r
        return '<tr><td><b>' + esc(x.e.name) + '</b></td><td>' + P.money(r.salary) + '</td><td>' + P.money(r.bonus) + '</td><td>' + P.money(r.deduction) + '</td><td>' + P.money(r.advance) + '</td><td>' + P.money(r.absenceDed) + (r.absent ? ' <span class="pg-dim">(' + r.absent + ' يوم)</span>' : '') +
          '</td><td>' + P.money(r.lateDed) + (r.lateMin ? ' <span class="pg-dim">(' + r.lateMin + ' د)</span>' : '') + '</td><td><b>' + P.money(r.net) + '</b></td><td>' + P.money(r.paid) + '</td><td>' + (r.left > 0.004 ? '<b style="color:#ef4444">' + P.money(r.left) + '</b>' : '<span class="pg-tag green">تم الصرف</span>') +
          '</td><td class="no-print">' + (r.left > 0.004 ? '<button class="pg-mini" data-pay="' + esc(x.e.id) + '">صرف</button> ' : '') + (r.paid ? '<button class="pg-mini" data-rcpt="' + esc(x.e.id) + '">الإيصالات</button>' : '') + '</td></tr>'
      }).join('') + '</tbody></table></div>'
    $('py-pay-m').onchange = payroll
    $('py-pay-print').onclick = function () { P.printHtml('كشف مرتبات شهر ' + m, $('py-sheet').innerHTML.replace(/<t[hd] class="no-print">[\s\S]*?<\/t[hd]>/g, '')) }
    ;[].forEach.call(box.querySelectorAll('[data-pay]'), function (b) { b.onclick = function () { payForm(emp(b.getAttribute('data-pay')), m) } })
    ;[].forEach.call(box.querySelectorAll('[data-rcpt]'), function (b) { b.onclick = function () { receipts(emp(b.getAttribute('data-rcpt')), m) } })
  }
  function payForm(e, m) {
    var r = calc(e, m), methods = D.methods.filter(function (x) { return x.type !== 'credit' })
    P.modal('<h2>صرف مرتب ' + esc(e.name) + ' — ' + esc(m) + '</h2><p class="pg-note">الصافي ' + P.money(r.net) + ' • المصروف قبل ذلك ' + P.money(r.paid) + ' • المتبقي <b>' + P.money(r.left) + '</b></p><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<div class="pg-row"><label>المبلغ (كامل أو جزء)<input type="number" step="0.01" id="sp-amt" value="' + r.left + '" /></label><label>الصرف من<select id="sp-method">' + P.methodOptions(methods, (methods.filter(function (x) { return x.type === 'cash' })[0] || {}).id) + '</select></label></div>' +
      '<label>ملاحظات<input id="sp-notes" /></label><div class="pg-msg bad" id="sp-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="sp-save" style="height:52px;font-size:17px">صرف وطباعة الإيصال</button></div></div>')
    $('sp-save').onclick = function () {
      var amt = Math.round(P.num($('sp-amt').value) * 100) / 100, meth = methods.filter(function (x) { return x.id === $('sp-method').value })[0]
      if (amt <= 0) { $('sp-msg').textContent = 'اكتب المبلغ'; return }
      if (amt > r.left + 0.004) { $('sp-msg').textContent = 'المبلغ أكبر من المتبقي (' + P.money(r.left) + ')'; return }
      if (!meth) { $('sp-msg').textContent = 'اختر طريقة الصرف'; return }
      gate().then(function (ok) {
        if (!ok || busy) return
        busy = true; $('sp-save').disabled = true
        var no = 'S-' + String(D.pay.length + 1).padStart(5, '0')
        P.api('POST', 'SalaryPayment', { employee_id: e.id, employee_name: e.name, month: m, net: r.net, amount: amt, before_paid: r.paid, method_id: meth.id, method_name: meth.name, date: today(), receipt_no: no,
          breakdown: r, notes: $('sp-notes').value.trim(), staff_name: P.staff.name, restaurant_id: P.rid() })
          .then(function (p) {
            return payOut(meth, amt, 'رواتب', 'مرتب ' + e.name + ' عن شهر ' + m + (amt < r.left ? ' (دفعة)' : ''), { employee_id: e.id, salary_payment_id: p.id })
              .then(function (x) { return P.api('PUT', 'SalaryPayment/' + p.id, { expense_id: x.expense.id, wallet_tx_id: x.tx ? x.tx.id : '' }) })
              .then(function () { P.closeModal(true); printReceipt(Object.assign(p, { amount: amt }), e); return load() })
          })
          .catch(function (err) { $('sp-msg').textContent = 'تعذّر الصرف: ' + err.message })
          .then(function () { busy = false })
      })
    }
  }
  function receiptHtml(p, e) {
    var b = p.breakdown || {}
    var line = function (k, v) { return '<tr><td>' + esc(k) + '</td><td>' + v + '</td></tr>' }
    return '<div class="pg-rhead"><div><span>رقم الإيصال</span><b>' + esc(p.receipt_no || '') + '</b></div><div><span>الموظف</span><b>' + esc(e ? e.name : p.employee_name) + '</b></div><div><span>عن شهر</span><b>' + esc(p.month) + '</b></div><div><span>التاريخ</span><b>' + esc(p.date) + '</b></div></div>' +
      '<table class="pg-rtable"><tbody>' + line('المرتب الأساسي', P.money(b.salary)) + line('مكافآت', P.money(b.bonus)) + line('خصومات', P.money(b.deduction)) + line('سلف', P.money(b.advance)) +
      line('خصم الغياب' + (b.absent ? ' (' + b.absent + ' يوم)' : ''), P.money(b.absenceDed)) + line('خصم التأخير' + (b.lateMin ? ' (' + b.lateMin + ' دقيقة)' : ''), P.money(b.lateDed)) +
      line('صافي المرتب', '<b>' + P.money(p.net) + '</b>') + line('مصروف قبل هذا الإيصال', P.money(p.before_paid)) + line('المبلغ المصروف بهذا الإيصال', '<b>' + P.money(p.amount) + '</b> (' + esc(p.method_name || '') + ')') +
      line('المتبقي بعد الصرف', P.money(P.num(p.net) - P.num(p.before_paid) - P.num(p.amount))) + '</tbody></table>' +
      '<div style="display:flex;justify-content:space-between;margin-top:30px"><span>توقيع المستلم: ..................</span><span>المسؤول: ' + esc(p.staff_name || '') + '</span></div>'
  }
  function printReceipt(p, e) { P.printHtml('إيصال صرف مرتب', receiptHtml(p, e)) }
  function receipts(e, m) {
    var list = D.pay.filter(function (p) { return p.employee_id === e.id && p.month === m })
    P.modal('<h2>إيصالات ' + esc(e.name) + ' — ' + esc(m) + '</h2>' + list.map(function (p) { return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border,#333)"><span>' + esc(p.receipt_no) + ' • ' + esc(p.date) + ' • ' + P.money(p.amount) + '</span><button class="pg-mini" data-pr="' + esc(p.id) + '">طباعة</button></div>' }).join(''))
    ;[].forEach.call(document.querySelectorAll('[data-pr]'), function (b) { b.onclick = function () { printReceipt(list.filter(function (p) { return p.id === b.getAttribute('data-pr') })[0], e) } })
  }

  // ── attendance reports: daily and monthly ──
  function reports() {
    var mode = $('py-r-mode') ? $('py-r-mode').value : 'month', d = $('py-r-day') ? $('py-r-day').value : today(), m = $('py-r-m') ? $('py-r-m').value : month(), who = $('py-r-emp') ? $('py-r-emp').value : ''
    var html = '<div class="cx-filters"><label>التقرير<select id="py-r-mode"><option value="month"' + (mode === 'month' ? ' selected' : '') + '>شهري</option><option value="day"' + (mode === 'day' ? ' selected' : '') + '>يومي</option></select></label>' +
      (mode === 'day' ? '<label>اليوم<input type="date" id="py-r-day" value="' + d + '" /></label>' : '<label>الشهر<input type="month" id="py-r-m" value="' + m + '" /></label><label>الموظف<select id="py-r-emp">' + empOptions(who, true) + '</select></label>') +
      '<button class="cx-btn" id="py-r-print">طباعة</button></div><div class="cx-table" id="py-r-out">'
    if (mode === 'day') {
      html += '<table><thead><tr><th>الموظف</th><th>الحالة</th><th>الحضور</th><th>الانصراف</th><th>التأخير (دقيقة)</th><th class="no-print">تعديل</th></tr></thead><tbody>' + active().map(function (e) {
        var a = attOf(e.id, d)
        return '<tr><td>' + esc(e.name) + '</td><td>' + (a ? tag(a.status) : '<span class="pg-dim">غير مسجل</span>') + '</td><td>' + esc(a && a.check_in || '—') + '</td><td>' + esc(a && a.check_out || '—') + '</td><td>' + (a ? P.num(a.late_minutes) : 0) +
          '</td><td class="no-print"><button class="pg-mini" data-fix="' + esc(e.id) + '">تعديل</button></td></tr>'
      }).join('') + '</tbody></table>'
    } else {
      var list = active().filter(function (e) { return !who || e.id === who })
      html += '<table><thead><tr><th>الموظف</th><th>أيام الحضور</th><th>مرات التأخير</th><th>دقائق التأخير</th><th>أيام الغياب</th><th>الإجازات</th></tr></thead><tbody>' + list.map(function (e) {
        var a = D.att.filter(function (x) { return x.employee_id === e.id && month(x.date) === m })
        var c = function (s) { return a.filter(function (x) { return x.status === s }).length }
        return '<tr><td>' + esc(e.name) + '</td><td>' + (c('present') + c('late')) + '</td><td>' + c('late') + '</td><td>' + a.reduce(function (s, x) { return s + P.num(x.late_minutes) }, 0) + '</td><td>' + c('absent') + '</td><td>' + c('leave') + '</td></tr>'
      }).join('') + '</tbody></table>'
      if (who) {
        var rows = D.att.filter(function (x) { return x.employee_id === who && month(x.date) === m }).sort(function (a, b) { return a.date < b.date ? -1 : 1 })
        html += '<h3 style="margin:12px 0 6px">التفاصيل اليومية</h3><table><thead><tr><th>اليوم</th><th>الحالة</th><th>الحضور</th><th>الانصراف</th><th>التأخير</th></tr></thead><tbody>' + rows.map(function (a) {
          return '<tr><td>' + esc(a.date) + '</td><td>' + tag(a.status) + '</td><td>' + esc(a.check_in || '—') + '</td><td>' + esc(a.check_out || '—') + '</td><td>' + P.num(a.late_minutes) + '</td></tr>'
        }).join('') + '</tbody></table>'
      }
    }
    box.innerHTML = html + '</div>'
    ;['py-r-mode', 'py-r-day', 'py-r-m', 'py-r-emp'].forEach(function (id) { if ($(id)) $(id).onchange = reports })
    $('py-r-print').onclick = function () { P.printHtml('تقرير الحضور ' + (mode === 'day' ? d : m), $('py-r-out').innerHTML.replace(/<t[hd] class="no-print">[\s\S]*?<\/t[hd]>/g, '')) }
    ;[].forEach.call(box.querySelectorAll('[data-fix]'), function (b) { b.onclick = function () { fixForm(emp(b.getAttribute('data-fix')), d) } })
  }
  function fixForm(e, d) {
    var a = attOf(e.id, d) || {}
    P.modal('<h2>تعديل حضور ' + esc(e.name) + ' — ' + esc(d) + '</h2><div class="pg-form" style="border:0;padding:0;background:none">' +
      '<label>الحالة<select id="fx-st">' + Object.keys(ST).map(function (k) { return '<option value="' + k + '"' + (a.status === k ? ' selected' : '') + '>' + ST[k][0] + '</option>' }).join('') + '</select></label>' +
      '<div class="pg-row"><label>الحضور<input type="time" id="fx-in" value="' + esc(a.check_in || '') + '" /></label><label>الانصراف<input type="time" id="fx-out" value="' + esc(a.check_out || '') + '" /></label></div>' +
      '<div class="pg-actions"><button class="cx-btn cx-primary" id="fx-save">حفظ</button></div></div>')
    $('fx-save').onclick = function () {
      gate().then(function (ok) {
        if (!ok) return
        var st = $('fx-st').value, cin = $('fx-in').value, late = 0, s = mins(e.shift_start)
        if (cin && s != null && (st === 'present' || st === 'late')) { late = Math.max(0, mins(cin) - s - P.num(e.grace_minutes)); st = late > 0 ? 'late' : 'present' }
        if (st === 'absent' || st === 'leave') cin = ''
        P.closeModal(true)
        mark(e, { status: st, check_in: cin, check_out: st === 'absent' || st === 'leave' ? '' : $('fx-out').value, late_minutes: late, edited_by: P.staff.name }, d)
      })
    }
  }

  ;[].forEach.call(document.querySelectorAll('.cx-tab'), function (b) { b.onclick = function () { tab = b.getAttribute('data-tab'); render() } })
  function load() {
    return Promise.all([P.list('Employee'), P.list('Attendance'), P.list('EmpAdvance'), P.list('SalaryPayment'), P.methods()]).then(function (r) {
      D.emp = r[0].sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar') }); D.att = r[1]; D.adv = r[2]; D.pay = r[3]; D.methods = r[4]
      render()
    })
  }
  load()
})()
