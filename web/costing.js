// تقارير الوصفات والتكلفة والمخزون — reads the same local data the POS uses (no internet).
;(function () {
  'use strict'

  // ───────── access ─────────
  var staff = null
  try { staff = JSON.parse(sessionStorage.getItem('elfares_staff') || 'null') } catch (e) {}
  var allowed = staff && (staff.role === 'manager' || (staff.permissions && staff.permissions.reports === true))
  var $ = function (id) { return document.getElementById(id) }
  $('cx-back').onclick = function () { location.href = '/reports' }
  if (!allowed) { $('cx-body').innerHTML = '<div class="cx-empty">لا تملك صلاحية التقارير — سجّل الدخول بحساب مدير أو حساب له صلاحية التقارير.</div>'; return }

  function api(method, path, body) {
    var token = localStorage.getItem('base44_access_token') || ''
    // the staff session goes with every request: the server checks who is doing it (electron/permissions.ts)
    return fetch('/api/apps/local/entities/' + path, { method: method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Staff-Token': sessionStorage.getItem('elfares_staff_token') || '' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j && j.message) || 'HTTP ' + r.status); return j }) })
  }
  var RID = ''
  try { RID = JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || '' } catch (e) {}
  function mine(list) { return (list || []).filter(function (x) { return !RID || !x.restaurant_id || x.restaurant_id === RID }) }

  // ───────── formatting ─────────
  function num(n, d) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: d == null ? 2 : d }) }
  function money(n) { return num(n) + ' ج.م' }
  function pct(n) { return isFinite(n) ? num(n, 1) + '%' : '—' }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  function dayOf(iso) { var d = new Date(iso); if (isNaN(d)) return ''; return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
  function today() { return dayOf(new Date().toISOString()) }

  // ───────── data ─────────
  var D = { products: [], recipes: [], materials: [], orders: [], purchases: [], adjustments: [], refunds: [] }
  var matById = {}, prodById = {}, orderById = {}

  function factor(mat, unit) { if (!mat) return 0; if (!unit || unit === mat.base_unit) return 1; return Number((mat.conversions || {})[unit]) || 0 }
  function recipeFor(productId, size) {
    var exact = D.recipes.filter(function (r) { return String(r.product_id) === String(productId) && String(r.size_name || '') === String(size || '') })[0]
    return exact || D.recipes.filter(function (r) { return String(r.product_id) === String(productId) && !r.size_name })[0] || null
  }
  function recipeLines(r) {
    return (r.items || []).map(function (l) {
      var m = matById[l.raw_material_id], f = factor(m, l.unit || (m && m.base_unit)), base = (Number(l.quantity) || 0) * f
      return { mat: m, name: m ? m.name : (l.name || 'خامة محذوفة'), qty: Number(l.quantity) || 0, unit: l.unit || (m && m.base_unit) || '', base: base, baseUnit: m ? m.base_unit : '', avg: m ? Number(m.avg_cost) || 0 : 0, cost: base * (m ? Number(m.avg_cost) || 0 : 0), badUnit: m && f === 0 }
    })
  }
  function recipeTotal(r) { return recipeLines(r).reduce(function (s, l) { return s + l.cost }, 0) }
  function yieldOf(r) { return Number(r.yield_quantity) || 1 }
  function portionCost(productId, size) {
    var cp = prodById[productId]
    if (cp && cp.is_combo && (cp.combo_items || []).length) return cp.combo_items.reduce(function (s, x) { return s + portionCost(x.product_id, x.size_name) * (Number(x.quantity) || 1) }, 0)
    var r = recipeFor(productId, size)
    if (r && (r.items || []).length) return recipeTotal(r) / yieldOf(r)
    var p = prodById[productId]; return p ? Number(p.cost) || 0 : 0
  }

  function recipeUnits(item) {
    var list = item.combo_items && item.combo_items.length ? item.combo_items : (prodById[item.product_id] && prodById[item.product_id].combo_items) || null
    if (list && list.length) return list.map(function (x) { return { product_id: x.product_id, size_name: x.size_name || '', mult: Number(x.quantity) || 1 } })
    return [{ product_id: item.product_id, size_name: item.size_name, mult: 1 }]
  }
  function inRange(iso) { var d = dayOf(iso); return d && d >= $('cx-from').value && d <= $('cx-to').value }
  function soldLines() {
    var pf = $('cx-product').value, out = [], estimated = 0
    D.orders.forEach(function (o) {
      if (o.status !== 'delivered' || o.is_held || !inRange(o.created_date)) return
      ;(o.items || []).forEach(function (it) {
        if (!it || !it.product_id || (pf && String(it.product_id) !== pf)) return
        var q = Number(it.quantity) || 0
        var cost = it.cost_total != null ? Number(it.cost_total) : it.unit_cost != null ? Number(it.unit_cost) * q : null
        if (cost == null) { cost = portionCost(it.product_id, it.size_name) * q; estimated++ }
        out.push({ order: o, item: it, qty: q, revenue: Number(it.total) || (Number(it.price) || 0) * q, cost: cost, day: dayOf(o.created_date) })
      })
    })
    out.estimated = estimated
    return out
  }
  // Returned items (المرتجعات): each line keeps the refund, the product and whether it went back to stock.
  function refundLines() {
    var pf = $('cx-product').value, out = []
    D.refunds.forEach(function (rf) {
      if (!inRange(rf.created_date)) return
      var order = orderById[rf.order_id] || null
      ;(rf.items || []).forEach(function (it) {
        // the sold line of the same invoice holds the cost at sale time
        var src = (order && (order.items || []).filter(function (o) { return it.product_id ? String(o.product_id) === String(it.product_id) && String(o.size_name || '') === String(it.size_name || '') : o.name === it.name })[0]) || it
        var pid = it.product_id || src.product_id
        var q = Number(it.quantity) || 0
        if (!pid || !q || (pf && String(pid) !== pf)) return
        var size = it.size_name || src.size_name || ''
        var unitCost = src.unit_cost != null ? Number(src.unit_cost) : src.cost_total != null && Number(src.quantity) ? Number(src.cost_total) / Number(src.quantity) : portionCost(pid, size)
        var revenue = it.total != null ? Number(it.total) || 0 : (Number(src.total) || 0) / (Number(src.quantity) || 1) * q
        out.push({ refund: rf, order: order || { id: rf.order_id }, item: { product_id: pid, size_name: size, name: it.name || src.name, combo_items: it.combo_items || src.combo_items }, qty: q, revenue: revenue, cost: unitCost * q, day: dayOf(rf.created_date), restocked: rf.stock_action === 'restock' })
      })
    })
    return out
  }
  // Sales minus returns (a returned item takes its quantity, revenue and cost back out)
  function netLines() {
    var out = soldLines(), est = out.estimated
    refundLines().forEach(function (r) { out.push({ refund: r.refund, order: r.order, item: r.item, qty: -r.qty, revenue: -r.revenue, cost: -r.cost, day: r.day, restocked: r.restocked, isRefund: true }) })
    out.estimated = est
    return out
  }
  // Raw materials of a set of lines; returned items count only when they went back to stock
  function materialUse(l, each) {
    if (l.isRefund && !l.restocked) return
    recipeUnits(l.item).forEach(function (u) {
      var r = recipeFor(u.product_id, u.size_name)
      if (!r) return
      recipeLines(r).forEach(function (rl) { if (rl.mat) each(rl, rl.base * l.qty * u.mult / yieldOf(r)) })
    })
  }
  function consumption(lines) {
    var mf = $('cx-material').value, byMat = {}
    lines.forEach(function (l) {
      materialUse(l, function (rl, q) {
        if (mf && String(rl.mat.id) !== mf) return
        var e = byMat[rl.mat.id] || (byMat[rl.mat.id] = { mat: rl.mat, qty: 0, cost: 0, returned: 0, products: {} })
        e.qty += q; e.cost += q * (Number(rl.mat.avg_cost) || 0)
        if (l.isRefund) e.returned -= q
        else e.products[l.item.name] = (e.products[l.item.name] || 0) + l.qty
      })
    })
    return Object.keys(byMat).map(function (k) { return byMat[k] }).sort(function (a, b) { return b.cost - a.cost })
  }
  function purchaseLines() {
    var mf = $('cx-material').value, out = []
    D.purchases.forEach(function (p) {
      var when = p.purchase_date || p.created_date
      if (!inRange(when)) return
      ;(p.items || []).forEach(function (it) {
        if (mf && String(it.raw_material_id) !== mf) return
        var m = matById[it.raw_material_id], base = (Number(it.quantity) || 0) * factor(m, it.unit || (m && m.base_unit))
        out.push({ p: p, it: it, mat: m, base: base, total: Number(it.total) || 0, day: dayOf(when) })
      })
    })
    return out
  }
  var ADJ = { damaged: 'هالك', spoilage: 'تالف', internal: 'استخدام داخلي', adjustment: 'تسوية جرد' }
  function adjustmentLines(onlyCounts) {
    var mf = $('cx-material').value
    return D.adjustments.filter(function (a) {
      return inRange(a.created_date) && (!mf || String(a.raw_material_id) === mf) && (!onlyCounts || a.type === 'adjustment')
    }).map(function (a) {
      var m = matById[a.raw_material_id]
      var delta = a.delta != null ? Number(a.delta) : (a.type === 'adjustment' ? Number(a.quantity) || 0 : -(Number(a.quantity) || 0))
      return { a: a, mat: m, delta: delta, value: delta * (m ? Number(m.avg_cost) || 0 : 0), day: dayOf(a.created_date) }
    })
  }

  // ───────── rendering helpers ─────────
  var current = 'recipes', exportRows = []
  function cards(list) { $('cx-cards').innerHTML = list.map(function (c) { return '<div class="cx-card"><span>' + esc(c[0]) + '</span><strong class="cx-num ' + (c[2] || '') + '">' + c[1] + '</strong></div>' }).join('') }
  function table(head, rows, total) {
    exportRows = [head].concat(rows.map(function (r) { return r.cells.map(function (c) { return typeof c === 'object' && c ? c.text : c }) }))
    if (total) exportRows.push(total.map(function (c) { return typeof c === 'object' && c ? c.text : c }))
    if (!rows.length) { $('cx-body').innerHTML = '<div class="cx-empty">لا توجد بيانات في هذه الفترة</div>'; return }
    var cell = function (c) { return typeof c === 'object' && c ? '<td class="cx-num ' + (c.cls || '') + '">' + (c.html != null ? c.html : esc(c.text)) + '</td>' : '<td>' + esc(c) + '</td>' }
    $('cx-body').innerHTML = '<table><thead><tr>' + head.map(function (h) { return '<th>' + esc(h) + '</th>' }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr class="' + (r.cls || '') + '"' + (r.id ? ' data-id="' + esc(r.id) + '"' : '') + '>' + r.cells.map(cell).join('') + '</tr>' }).join('') +
      (total ? '<tr class="cx-total">' + total.map(cell).join('') + '</tr>' : '') + '</tbody></table>'
  }
  function m(v, cls) { return { text: money(v), cls: cls || '' } }
  function n(v, unit) { return { text: num(v, 3) + (unit ? ' ' + unit : '') } }
  function marginCls(p) { return p < 0 ? 'cx-bad' : p < 30 ? 'cx-warn' : 'cx-good' }

  // ───────── reports ─────────
  var expanded = {}
  var REPORTS = {
    recipes: { title: 'تكلفة الوصفات وهامش الربح', render: function () {
      var pf = $('cx-product').value
      var list = D.recipes.filter(function (r) { return !pf || String(r.product_id) === pf })
      var rows = [], sumCost = 0
      list.forEach(function (r) {
        var p = prodById[r.product_id] || {}, total = recipeTotal(r), y = yieldOf(r), unit = total / y
        var size = (p.sizes || []).filter(function (s) { return s.name === r.size_name })[0]
        var price = size ? Number(size.price) || 0 : Number(p.price) || 0
        var profit = price - unit, margin = price ? profit / price * 100 : NaN
        sumCost += unit
        rows.push({ id: r.id, cls: 'cx-click', cells: [(p.name || r.product_name || '—') + (r.size_name ? ' (' + r.size_name + ')' : ''), n((r.items || []).length), m(total), { text: String(y), html: '<input class="cx-yield" type="number" min="0.01" step="any" value="' + y + '" data-recipe="' + esc(r.id) + '" title="عدد الوحدات الناتجة من الوصفة" />' }, m(unit), m(price), m(profit, profit < 0 ? 'cx-bad' : ''), { text: pct(margin), cls: marginCls(margin) }] })
        if (expanded[r.id]) recipeLines(r).forEach(function (l) {
          rows.push({ cls: 'cx-sub', cells: ['   ↳ ' + l.name, { text: num(l.qty, 3) + ' ' + l.unit + (l.badUnit ? ' ⚠ لا يوجد تحويل لهذه الوحدة' : '') }, { text: num(l.base, 3) + ' ' + l.baseUnit }, '', { text: money(l.avg) + ' / ' + l.baseUnit }, '', m(l.cost), { text: total ? pct(l.cost / total * 100) + ' من الوصفة' : '' }] })
        })
      })
      var withMargin = rows.filter(function (r) { return r.id }).length
      cards([['عدد الوصفات', num(withMargin)], ['متوسط تكلفة الوحدة', money(withMargin ? sumCost / withMargin : 0)]])
      $('cx-note').textContent = 'اضغط على أي وصفة لعرض مكوناتها. «كمية الإنتاج» = عدد الوحدات التي تخرج من الوصفة — تكلفة الوحدة وخصم الخامات يُقسمان عليها. التكلفة بمتوسط سعر شراء الخامات الحالي.'
      table(['الصنف', 'عدد الخامات', 'تكلفة الوصفة', 'كمية الإنتاج', 'تكلفة الوحدة', 'سعر البيع', 'الربح للوحدة', 'هامش الربح'], rows)
    } },
    profits: { title: 'أرباح الأصناف', render: function () {
      var lines = netLines(), by = {}
      lines.forEach(function (l) {
        var k = l.item.product_id + '::' + (l.item.size_name || '')
        var e = by[k] || (by[k] = { name: l.item.name, qty: 0, ret: 0, revenue: 0, cost: 0 })
        e.qty += l.qty; e.revenue += l.revenue; e.cost += l.cost
        if (l.isRefund) e.ret -= l.qty
      })
      var list = Object.keys(by).map(function (k) { return by[k] }).sort(function (a, b) { return (b.revenue - b.cost) - (a.revenue - a.cost) })
      var T = list.reduce(function (s, e) { s.q += e.qty; s.x += e.ret; s.r += e.revenue; s.c += e.cost; return s }, { q: 0, x: 0, r: 0, c: 0 })
      cards([['صافي المبيعات', money(T.r)], ['تكلفة المبيعات', money(T.c)], ['مجمل الربح', money(T.r - T.c), T.r - T.c < 0 ? 'neg' : 'pos'], ['هامش الربح', pct(T.r ? (T.r - T.c) / T.r * 100 : NaN)]])
      $('cx-note').textContent = 'الفواتير المدفوعة داخل الفترة بعد خصم المرتجعات. التكلفة هي تكلفة كل صنف لحظة البيع' + (lines.estimated ? ' — ' + lines.estimated + ' بند من فواتير قديمة بلا تكلفة محفوظة حُسبت بالتكلفة الحالية.' : '.')
      table(['الصنف', 'صافي الكمية', 'مرتجع', 'المبيعات', 'التكلفة', 'الربح', 'هامش الربح'], list.map(function (e) { var p = e.revenue - e.cost, mg = e.revenue ? p / e.revenue * 100 : NaN; return { cells: [e.name, n(e.qty), { text: e.ret ? num(e.ret, 3) : '—', cls: e.ret ? 'cx-warn' : '' }, m(e.revenue), m(e.cost), m(p, p < 0 ? 'cx-bad' : ''), { text: pct(mg), cls: marginCls(mg) }] } }),
        ['الإجمالي', n(T.q), n(T.x), m(T.r), m(T.c), m(T.r - T.c), { text: pct(T.r ? (T.r - T.c) / T.r * 100 : NaN) }])
    } },
    consumption: { title: 'استهلاك الخامات', render: function () {
      var list = consumption(netLines()), total = list.reduce(function (s, e) { return s + e.cost }, 0)
      cards([['تكلفة الخامات المستهلكة', money(total)]].concat(list.slice(0, 3).map(function (e, i) { return ['الأكثر استهلاكاً #' + (i + 1), esc(e.mat.name) + ' — ' + money(e.cost)] })))
      $('cx-note').textContent = 'الاستهلاك المتوقع من المبيعات المدفوعة × الوصفات (مقسومة على كمية الإنتاج)، بعد طرح خامات المرتجعات التي أُعيدت للمخزون، مرتب من الأعلى تكلفة.'
      table(['الخامة', 'صافي الكمية المستهلكة', 'أُعيد من المرتجعات', 'التكلفة', 'النسبة', 'الرصيد الحالي', 'أكثر الأصناف استخداماً لها'], list.map(function (e) {
        var top = Object.keys(e.products).sort(function (a, b) { return e.products[b] - e.products[a] }).slice(0, 3).join('، ')
        var low = Number(e.mat.current_stock) <= Number(e.mat.min_stock || e.mat.reorder_level || 0)
        return { cells: [e.mat.name, n(e.qty, e.mat.base_unit), { text: e.returned ? '+' + num(e.returned, 3) + ' ' + e.mat.base_unit : '—', cls: e.returned ? 'cx-good' : '' }, m(e.cost), { text: total ? pct(e.cost / total * 100) : '—' }, { text: num(e.mat.current_stock, 3) + ' ' + (e.mat.base_unit || ''), cls: low ? 'cx-bad' : '' }, top] }
      }), ['الإجمالي', '', '', m(total), '', '', ''])
    } },
    movements: { title: 'حركة المخزون', render: function () {
      var rows = []
      purchaseLines().forEach(function (l) { rows.push({ day: l.day, t: l.p.purchase_date || l.p.created_date, cells: [l.day, l.mat ? l.mat.name : '—', 'شراء' + (l.p.supplier_name ? ' — ' + l.p.supplier_name : ''), { text: '+' + num(l.base, 3) + ' ' + (l.mat ? l.mat.base_unit : ''), cls: 'cx-good' }, m(l.total), l.p.staff_name || ''] }) })
      var cons = {}
      var mf = $('cx-material').value
      soldLines().forEach(function (l) {
        materialUse(l, function (rl, q) { if (mf && String(rl.mat.id) !== mf) return; var k = l.day + '::' + rl.mat.id; var e = cons[k] || (cons[k] = { day: l.day, mat: rl.mat, q: 0 }); e.q += q })
      })
      refundLines().forEach(function (l) {
        if (!l.restocked) return
        var back = {}
        materialUse(l, function (rl, q) { if (mf && String(rl.mat.id) !== mf) return; var e = back[rl.mat.id] || (back[rl.mat.id] = { mat: rl.mat, q: 0 }); e.q += q })
        Object.keys(back).forEach(function (k) { var e = back[k]; rows.push({ day: l.day, t: l.refund.created_date, cells: [l.day, e.mat.name, 'إعادة مرتجع للمخزون — ' + l.item.name + ' × ' + num(l.qty) + ' (فاتورة ' + (l.refund.order_number || '') + ')', { text: '+' + num(e.q, 3) + ' ' + e.mat.base_unit, cls: 'cx-good' }, m(e.q * (Number(e.mat.avg_cost) || 0)), l.refund.staff_name || ''] }) })
      })
      Object.keys(cons).forEach(function (k) { var e = cons[k]; rows.push({ day: e.day, t: e.day + 'T23:59', cells: [e.day, e.mat.name, 'استهلاك مبيعات (يومي)', { text: '−' + num(e.q, 3) + ' ' + e.mat.base_unit, cls: 'cx-bad' }, m(e.q * (Number(e.mat.avg_cost) || 0)), ''] }) })
      adjustmentLines(false).forEach(function (l) { rows.push({ day: l.day, t: l.a.created_date, cells: [l.day, l.mat ? l.mat.name : '—', (ADJ[l.a.type] || l.a.type) + (l.a.reason || l.a.notes ? ' — ' + (l.a.reason || l.a.notes) : ''), { text: (l.delta >= 0 ? '+' : '−') + num(Math.abs(l.delta), 3) + ' ' + (l.mat ? l.mat.base_unit : ''), cls: l.delta >= 0 ? 'cx-good' : 'cx-bad' }, m(Math.abs(l.value)), l.a.staff_name || ''] }) })
      rows.sort(function (a, b) { return String(b.t).localeCompare(String(a.t)) })
      cards([['عدد الحركات', num(rows.length)]])
      $('cx-note').textContent = 'المشتريات والهالك والتسويات كما سُجلت، والاستهلاك محسوب من المبيعات المدفوعة يومياً، وخامات المرتجعات المُعادة للمخزون تظهر كحركة إضافة.'
      table(['التاريخ', 'الخامة', 'الحركة', 'الكمية', 'القيمة', 'بواسطة'], rows)
    } },
    variance: { title: 'فروقات الجرد', render: function () {
      var list = adjustmentLines(true)
      var plus = list.filter(function (l) { return l.delta > 0 }).reduce(function (s, l) { return s + l.value }, 0)
      var minus = list.filter(function (l) { return l.delta < 0 }).reduce(function (s, l) { return s + l.value }, 0)
      cards([['عدد التسويات', num(list.length)], ['زيادة عن المتوقع', money(plus), 'pos'], ['عجز عن المتوقع', money(Math.abs(minus)), 'neg'], ['صافي الفرق', money(plus + minus), plus + minus < 0 ? 'neg' : 'pos']])
      $('cx-note').textContent = 'كل «تسوية مخزون (±)» من شاشة المواد الخام = فرق بين الرصيد المتوقع في النظام والرصيد الفعلي في الجرد. الرصيد قبل/بعد يظهر للتسويات المسجلة بعد هذا التحديث.'
      table(['التاريخ', 'الخامة', 'المتوقع (قبل)', 'الفعلي (بعد)', 'الفرق', 'قيمة الفرق', 'السبب', 'بواسطة'], list.map(function (l) {
        var u = l.mat ? l.mat.base_unit : ''
        return { cells: [l.day, l.mat ? l.mat.name : '—', l.a.stock_before != null ? n(l.a.stock_before, u) : '—', l.a.stock_after != null ? n(l.a.stock_after, u) : '—', { text: (l.delta >= 0 ? '+' : '−') + num(Math.abs(l.delta), 3) + ' ' + u, cls: l.delta >= 0 ? 'cx-good' : 'cx-bad' }, m(l.value, l.value < 0 ? 'cx-bad' : 'cx-good'), l.a.reason || l.a.notes || '', l.a.staff_name || ''] }
      }), ['الإجمالي', '', '', '', '', m(plus + minus), '', ''])
    } },
    purchases: { title: 'مشتريات الخامات', render: function () {
      var lines = purchaseLines(), by = {}
      lines.forEach(function (l) { var k = l.mat ? l.mat.id : l.it.raw_material_id; var e = by[k] || (by[k] = { mat: l.mat, q: 0, t: 0, n: 0, suppliers: {} }); e.q += l.base; e.t += l.total; e.n++; if (l.p.supplier_name) e.suppliers[l.p.supplier_name] = 1 })
      var list = Object.keys(by).map(function (k) { return by[k] }).sort(function (a, b) { return b.t - a.t })
      var total = list.reduce(function (s, e) { return s + e.t }, 0)
      var invoices = {}; lines.forEach(function (l) { invoices[l.p.id] = 1 })
      cards([['إجمالي المشتريات', money(total)], ['عدد فواتير الشراء', num(Object.keys(invoices).length)]])
      $('cx-note').textContent = 'الكميات محوّلة إلى الوحدة الأساسية لكل خامة.'
      table(['الخامة', 'الكمية المشتراة', 'الإجمالي', 'متوسط سعر الوحدة', 'متوسط التكلفة الحالي', 'عدد المرات', 'الموردون'], list.map(function (e) {
        var u = e.mat ? e.mat.base_unit : ''
        return { cells: [e.mat ? e.mat.name : '—', n(e.q, u), m(e.t), { text: e.q ? money(e.t / e.q) + ' / ' + u : '—' }, { text: e.mat ? money(e.mat.avg_cost) + ' / ' + u : '—' }, n(e.n), Object.keys(e.suppliers).join('، ')] }
      }), ['الإجمالي', '', m(total), '', '', '', ''])
    } },
    returns: { title: 'المرتجعات والمخزون', render: function () {
      var lines = refundLines(), rows = [], T = { q: 0, v: 0, c: 0, back: 0, dmg: 0 }
      lines.sort(function (a, b) { return String(b.refund.created_date).localeCompare(String(a.refund.created_date)) })
      lines.forEach(function (l, i) {
        var p = prodById[l.item.product_id] || {}
        T.q += l.qty; T.v += l.revenue; T.c += l.cost; l.restocked ? T.back++ : T.dmg++
        var what = l.restocked ? (p.stock_type === 'count' ? '+' + num(l.qty) + ' ' + (p.unit || 'قطعة') + ' لمخزون الصنف' : 'أُعيدت خاماته للمخزون') : 'هالك (لم يُعَد للمخزون)'
        rows.push({ cells: [l.day, l.refund.order_number || '—', l.item.name || p.name || '—', n(l.qty), m(l.revenue), m(l.cost), { text: what, cls: l.restocked ? 'cx-good' : 'cx-bad' }, l.refund.reason || '', l.refund.staff_name || ''] })
        if (l.restocked) materialUse(l, function (rl, q) { rows.push({ cls: 'cx-sub', cells: ['', '', '   ↳ ' + rl.mat.name, { text: '+' + num(q, 3) + ' ' + rl.mat.base_unit }, '', m(q * (Number(rl.mat.avg_cost) || 0)), 'أُعيدت للمخزون', '', ''] }) })
      })
      cards([['عدد بنود المرتجع', num(lines.length)], ['قيمة المرتجعات', money(T.v), 'neg'], ['أُعيد للمخزون', num(T.back) + ' بند', 'pos'], ['هالك', num(T.dmg) + ' بند', T.dmg ? 'neg' : '']])
      $('cx-note').textContent = 'كل صنف مرتجع داخل الفترة: هل أُعيد للمخزون أم سُجّل هالكاً، ومقدار كل خامة رجعت للمخزون من وصفته. المرتجعات تُطرح أيضاً من أرباح الأصناف واستهلاك الخامات وتكلفة الإنتاج.'
      table(['التاريخ', 'الفاتورة', 'الصنف / الخامة', 'الكمية', 'القيمة', 'التكلفة', 'المخزون', 'السبب', 'بواسطة'], rows, ['الإجمالي', '', '', n(T.q), m(T.v), m(T.c), '', '', ''])
    } },
    production: { title: 'تكلفة الإنتاج للفترة', render: function () {
      var lines = netLines(), by = {}
      lines.forEach(function (l) { var e = by[l.day] || (by[l.day] = { orders: {}, qty: 0, revenue: 0, cost: 0 }); e.orders[l.order.id] = 1; e.qty += l.qty; e.revenue += l.revenue; e.cost += l.cost })
      var days = Object.keys(by).sort()
      var T = days.reduce(function (s, d) { var e = by[d]; s.o += Object.keys(e.orders).length; s.q += e.qty; s.r += e.revenue; s.c += e.cost; return s }, { o: 0, q: 0, r: 0, c: 0 })
      cards([['تكلفة الإنتاج', money(T.c)], ['المبيعات', money(T.r)], ['نسبة التكلفة من المبيعات', pct(T.r ? T.c / T.r * 100 : NaN)], ['عدد الوحدات المنتجة', num(T.q)]])
      $('cx-note').textContent = 'تكلفة ما تم بيعه يومياً (Food Cost) بالتكلفة المحفوظة لحظة البيع.'
      table(['اليوم', 'عدد الفواتير', 'الوحدات', 'المبيعات', 'تكلفة الإنتاج', 'نسبة التكلفة', 'مجمل الربح'], days.map(function (d) { var e = by[d], fc = e.revenue ? e.cost / e.revenue * 100 : NaN; return { cells: [d, n(Object.keys(e.orders).length), n(e.qty), m(e.revenue), m(e.cost), { text: pct(fc), cls: fc > 40 ? 'cx-bad' : fc > 30 ? 'cx-warn' : 'cx-good' }, m(e.revenue - e.cost)] } }),
        ['الإجمالي', n(T.o), n(T.q), m(T.r), m(T.c), { text: pct(T.r ? T.c / T.r * 100 : NaN) }, m(T.r - T.c)])
    } },
  }

  function render() {
    $('cx-tabs').querySelectorAll('button').forEach(function (b) { b.classList.toggle('active', b.dataset.key === current) })
    $('cx-note').textContent = ''; $('cx-cards').innerHTML = ''
    try { REPORTS[current].render() } catch (e) { console.error(e); $('cx-body').innerHTML = '<div class="cx-empty">تعذّر عرض التقرير: ' + esc(e.message) + '</div>' }
  }

  async function load() {
    $('cx-body').innerHTML = '<div class="cx-empty">جارٍ التحميل…</div>'
    try {
      var r = await Promise.all(['Product', 'Recipe', 'RawMaterial', 'Order', 'RawMaterialPurchase', 'InventoryAdjustment', 'Refund'].map(function (e) { return api('GET', e).then(mine) }))
      D = { products: r[0], recipes: r[1], materials: r[2], orders: r[3], purchases: r[4], adjustments: r[5], refunds: r[6] }
      orderById = {}; D.orders.forEach(function (x) { orderById[x.id] = x })
      matById = {}; D.materials.forEach(function (x) { matById[x.id] = x })
      prodById = {}; D.products.forEach(function (x) { prodById[x.id] = x })
      var keepP = $('cx-product').value, keepM = $('cx-material').value
      $('cx-product').innerHTML = '<option value="">كل الأصناف</option>' + D.products.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar') }).map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>' }).join('')
      $('cx-material').innerHTML = '<option value="">كل الخامات</option>' + D.materials.slice().sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ar') }).map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>' }).join('')
      $('cx-product').value = keepP; $('cx-material').value = keepM
      render()
    } catch (e) { $('cx-body').innerHTML = '<div class="cx-empty">تعذّر تحميل البيانات: ' + esc(e.message) + '</div>' }
  }

  // ───────── wiring ─────────
  $('cx-tabs').innerHTML = Object.keys(REPORTS).map(function (k) { return '<button type="button" class="cx-tab" data-key="' + k + '">' + REPORTS[k].title + '</button>' }).join('')
  $('cx-tabs').addEventListener('click', function (e) { var b = e.target.closest('button'); if (!b) return; current = b.dataset.key; render() })
  var first = new Date(); first.setDate(1)
  $('cx-from').value = dayOf(first.toISOString()); $('cx-to').value = today()
  ;['cx-from', 'cx-to', 'cx-product', 'cx-material'].forEach(function (id) { $(id).addEventListener('change', render) })
  $('cx-refresh').onclick = load
  $('cx-print').onclick = function () { window.print() }
  $('cx-export').onclick = function () {
    var csv = exportRows.map(function (r) { return r.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"' }).join(',') }).join('\r\n')
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = REPORTS[current].title + ' ' + $('cx-from').value + ' - ' + $('cx-to').value + '.csv'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href) }, 2000)
  }
  $('cx-body').addEventListener('click', function (e) {
    if (e.target.closest('input')) return
    var tr = e.target.closest('tr[data-id]'); if (!tr || current !== 'recipes') return
    expanded[tr.dataset.id] = !expanded[tr.dataset.id]; render()
  })
  $('cx-body').addEventListener('change', async function (e) {
    var input = e.target.closest('.cx-yield'); if (!input) return
    var value = Number(input.value)
    if (!(value > 0)) { input.value = 1; return }
    var recipe = D.recipes.filter(function (r) { return r.id === input.dataset.recipe })[0]; if (!recipe) return
    input.disabled = true
    try {
      var saved = await api('PUT', 'Recipe/' + recipe.id, { yield_quantity: value })
      Object.assign(recipe, saved)
      if (!recipe.size_name) await api('PUT', 'Product/' + recipe.product_id, { cost: recipeTotal(recipe) / value })
      render()
    } catch (err) { alert('تعذّر حفظ كمية الإنتاج: ' + err.message); input.disabled = false }
  })
  // stay in step with changes made elsewhere (instant updates)
  if (window.posApi && window.posApi.onLocalChange) window.posApi.onLocalChange(function () { clearTimeout(window.__cxReload); window.__cxReload = setTimeout(load, 400) })
  load()
})()
