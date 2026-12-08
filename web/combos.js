// تكويد الكومبو — a combo is a Product with is_combo and combo_items [{product_id, size_name, name, quantity}].
// The cashier screen sells it like any product; offline-shim.js adds its contents to the kitchen ticket and
// moves the stock / recipes of every product inside it.
;(function () {
  'use strict'
  var $ = function (id) { return document.getElementById(id) }
  var staff = null
  try { staff = JSON.parse(sessionStorage.getItem('elfares_staff') || 'null') } catch (e) {}
  var allowed = staff && (staff.role === 'manager' || (staff.permissions && staff.permissions.products === true))
  $('cb-back').onclick = function () { location.href = '/coding' }
  if (!allowed) { $('cb-main').innerHTML = '<div class="cx-body"><div class="cx-empty">لا تملك صلاحية الأصناف — سجّل الدخول بحساب مدير أو حساب له صلاحية الأصناف.</div></div>'; return }

  function api(method, path, body) {
    var token = localStorage.getItem('base44_access_token') || ''
    // the staff session goes with every request: the server checks who is doing it (electron/permissions.ts)
    return fetch('/api/apps/local/entities/' + path, { method: method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'X-Staff-Token': sessionStorage.getItem('elfares_staff_token') || '' }, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j && j.message) || 'HTTP ' + r.status); return j }) })
  }
  var RID = ''
  try { RID = JSON.parse(localStorage.getItem('elfares_activation') || '{}').restaurant_id || '' } catch (e) {}
  function mine(list) { return (list || []).filter(function (x) { return !RID || !x.restaurant_id || x.restaurant_id === RID }) }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }
  function num(n) { return (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) }
  function msg(text, ok) { var m = $('cb-msg'); m.textContent = text || ''; m.className = 'pg-msg ' + (ok ? 'ok' : 'bad') }

  var PALETTE = ['#ef4444', '#dc2626', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#15803d', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6',
    '#1d4ed8', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#78350f', '#64748b', '#334155', '#111827', '#ffffff']
  var D = { combos: [], products: [], categories: [] }, editing = null, items = []

  function paintSwatches() {
    var cur = $('cb-color').value.toLowerCase()
    $('cb-swatches').innerHTML = PALETTE.map(function (c) { return '<button type="button" data-c="' + c + '" title="' + c + '" style="background:' + c + '"' + (c === cur ? ' class="sel"' : '') + '></button>' }).join('')
  }
  $('cb-swatches').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; $('cb-color').value = b.dataset.c; paintSwatches() }
  $('cb-color').oninput = paintSwatches

  // each product appears once per size (a combo can hold a specific size)
  function options() {
    var out = []
    D.products.forEach(function (p) {
      if ((p.sizes || []).length) p.sizes.forEach(function (s) { out.push({ key: p.id + '|' + s.name, product_id: p.id, size_name: s.name, name: p.name, label: p.name + ' (' + s.name + ')', price: Number(s.price) || 0 }) })
      else out.push({ key: p.id + '|', product_id: p.id, size_name: '', name: p.name, label: p.name, price: Number(p.price) || 0 })
    })
    return out
  }
  function priceOf(it) { var o = options().filter(function (x) { return x.key === it.product_id + '|' + (it.size_name || '') })[0]; return o ? o.price : 0 }
  function renderItems() {
    $('cb-items').innerHTML = items.length ? items.map(function (it, i) {
      return '<div class="pg-item"><span>' + esc(it.name + (it.size_name ? ' (' + it.size_name + ')' : '')) + '</span><input type="number" min="1" step="1" value="' + esc(it.quantity) + '" data-q="' + i + '" /><button type="button" class="pg-mini danger" data-rm="' + i + '">✕</button></div>'
    }).join('') : '<div style="font-size:13px;color:hsl(var(--muted-foreground))">أضف الأصناف التي يضمها الكومبو</div>'
    var worth = items.reduce(function (s, it) { return s + priceOf(it) * (Number(it.quantity) || 0) }, 0)
    $('cb-worth').textContent = items.length ? 'قيمتها منفصلة: ' + num(worth) + ' ج.م' : ''
  }
  $('cb-items').oninput = function (e) { var i = e.target.dataset.q; if (i != null) { items[i].quantity = Math.max(1, Math.round(Number(e.target.value) || 1)); renderItems() } }
  $('cb-items').onclick = function (e) { var b = e.target.closest('button'); if (b && b.dataset.rm != null) { items.splice(Number(b.dataset.rm), 1); renderItems() } }
  $('cb-add').onclick = function () {
    var key = $('cb-add-product').value, o = options().filter(function (x) { return x.key === key })[0]
    if (!o) return
    var same = items.filter(function (it) { return it.product_id === o.product_id && (it.size_name || '') === o.size_name })[0]
    if (same) same.quantity += 1
    else items.push({ product_id: o.product_id, size_name: o.size_name, name: o.name, quantity: 1 })
    renderItems()
  }

  function fillSelects() {
    $('cb-category').innerHTML = D.categories.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>' }).join('') || '<option value="">لا توجد أقسام</option>'
    $('cb-add-product').innerHTML = options().map(function (o) { return '<option value="' + esc(o.key) + '">' + esc(o.label) + ' — ' + num(o.price) + '</option>' }).join('')
  }
  function resetForm() {
    editing = null; items = []
    $('cb-title').textContent = 'كومبو جديد'
    $('cb-form').reset(); $('cb-color').value = '#e3a339'; $('cb-active').checked = true
    paintSwatches(); renderItems(); msg('')
  }
  $('cb-new').onclick = resetForm

  function render() {
    if (!D.combos.length) { $('cb-list').innerHTML = '<div class="cx-empty">لا توجد عروض كومبو بعد.</div>'; return }
    var cat = {}; D.categories.forEach(function (c) { cat[c.id] = c.name })
    $('cb-list').innerHTML = '<table><thead><tr><th>الكومبو</th><th>القسم</th><th>السعر</th><th>المكونات</th><th>الحالة</th><th></th></tr></thead><tbody>' + D.combos.map(function (p) {
      var parts = (p.combo_items || []).map(function (x) { return esc(x.name + (x.size_name ? ' (' + x.size_name + ')' : '') + ' × ' + x.quantity) }).join('<br>')
      return '<tr><td><span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:' + esc(p.color || '#e3a339') + ';margin-left:6px"></span>' + esc(p.name) + '</td><td>' + esc(cat[p.category_id] || '—') + '</td><td class="cx-num">' + num(p.price) + '</td><td style="white-space:normal">' + parts + '</td>' +
        '<td>' + (p.active === false ? '<span class="pg-status off">مخفي</span>' : '<span class="pg-status on">ظاهر</span>') + '</td>' +
        '<td><button class="pg-mini" data-edit="' + esc(p.id) + '">تعديل</button> <button class="pg-mini" data-toggle="' + esc(p.id) + '">' + (p.active === false ? 'تفعيل' : 'إيقاف') + '</button> <button class="pg-mini danger" data-del="' + esc(p.id) + '">حذف</button></td></tr>'
    }).join('') + '</tbody></table>'
  }
  $('cb-list').onclick = function (e) {
    var b = e.target.closest('button'); if (!b) return
    var p = D.combos.filter(function (x) { return String(x.id) === String(b.dataset.edit || b.dataset.toggle || b.dataset.del) })[0]; if (!p) return
    if (b.dataset.edit) {
      editing = p; items = (p.combo_items || []).map(function (x) { return { product_id: x.product_id, size_name: x.size_name || '', name: x.name, quantity: Number(x.quantity) || 1 } })
      $('cb-title').textContent = 'تعديل: ' + p.name
      $('cb-name').value = p.name || ''; $('cb-category').value = p.category_id || ''; $('cb-price').value = p.price || 0
      $('cb-color').value = /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#e3a339'
      $('cb-active').checked = p.active !== false; $('cb-nodisc').checked = !!p.no_discount
      paintSwatches(); renderItems(); msg('')
    } else if (b.dataset.toggle) {
      // only the visibility changes (no price or name), so no price permission is needed for it
      var on = p.active === false
      api('PUT', 'Product/' + p.id, { active: on }).then(function () { msg((on ? 'تم تفعيل' : 'تم إيقاف') + ' الكومبو «' + p.name + '»' + (on ? ' — يظهر في شاشة البيع' : ' — اختفى من شاشة البيع'), true); return load() })
        .catch(function (err) { msg('تعذّر ' + (on ? 'التفعيل' : 'الإيقاف') + ': ' + err.message) })
    } else if (b.dataset.del && confirm('حذف الكومبو «' + p.name + '»؟')) {
      api('DELETE', 'Product/' + p.id).then(function () { if (editing && editing.id === p.id) resetForm(); msg('تم حذف الكومبو «' + p.name + '»', true); return load() })
        .catch(function (err) { msg('تعذّر الحذف: ' + err.message) })
    }
  }

  $('cb-form').onsubmit = function (e) {
    e.preventDefault()
    var name = $('cb-name').value.trim(), price = Number($('cb-price').value)
    if (!name) return msg('اكتب اسم الكومبو')
    if (!(price >= 0)) return msg('اكتب السعر')
    if (items.length < 1) return msg('أضف صنفاً واحداً على الأقل للكومبو')
    var rec = {
      name: name, price: price, category_id: $('cb-category').value || '', color: $('cb-color').value, active: $('cb-active').checked,
      is_combo: true, no_discount: $('cb-nodisc').checked, combo_items: items, stock_type: 'none', sizes: [], add_ons: [], restaurant_id: RID,
    }
    $('cb-save').disabled = true
    ;(editing ? api('PUT', 'Product/' + editing.id, rec) : api('POST', 'Product', Object.assign({ barcode: '', cost: 0, stock: 0, min_stock: 0, unit: 'قطعة', image: '', gallery: [] }, rec)))
      .then(function () { resetForm(); msg('تم حفظ الكومبو — يظهر في شاشة البيع', true); return load() })
      .catch(function (err) { msg('تعذّر الحفظ: ' + err.message) })
      .then(function () { $('cb-save').disabled = false })
  }

  function load() {
    return Promise.all([api('GET', 'Product?sort=name'), api('GET', 'Category?sort=sort_order')]).then(function (r) {
      var all = mine(r[0])
      D.combos = all.filter(function (p) { return p.is_combo })
      D.products = all.filter(function (p) { return !p.is_combo && p.active !== false })
      D.categories = mine(r[1])
      var keep = $('cb-category').value
      fillSelects(); if (keep) $('cb-category').value = keep
      render(); renderItems()
    }).catch(function (err) { $('cb-list').innerHTML = '<div class="cx-empty">تعذّر التحميل: ' + esc(err.message) + '</div>' })
  }
  resetForm()
  load()
})()
