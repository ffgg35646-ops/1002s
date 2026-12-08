// الخصومات — time-bound discounts on all products, a category or one product.
// Stored as "Discount" records; the cashier screen applies the best running one automatically (offline-shim.js).
;(function () {
  'use strict'
  var $ = function (id) { return document.getElementById(id) }
  var staff = null
  try { staff = JSON.parse(sessionStorage.getItem('elfares_staff') || 'null') } catch (e) {}
  var allowed = staff && (staff.role === 'manager' || (staff.permissions && (staff.permissions.products === true || staff.permissions.discounts === true)))
  $('dc-back').onclick = function () { location.href = '/coding' }
  if (!allowed) { $('dc-main').innerHTML = '<div class="cx-body"><div class="cx-empty">لا تملك صلاحية الخصومات — سجّل الدخول بحساب مدير أو حساب له صلاحية الأصناف.</div></div>'; return }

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
  function pad(n) { return String(n).padStart(2, '0') }
  function toLocalInput(d) { d = new Date(d); if (isNaN(d)) return ''; return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) }
  function show(d) { d = new Date(d); return isNaN(d) ? '—' : d.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' }) }
  function msg(text, ok) { var m = $('dc-msg'); m.textContent = text || ''; m.className = 'pg-msg ' + (ok ? 'ok' : 'bad') }

  var D = { discounts: [], categories: [], products: [] }, editing = null

  function fillSelects() {
    $('dc-category').innerHTML = D.categories.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>' }).join('') || '<option value="">لا توجد أقسام</option>'
    $('dc-product').innerHTML = D.products.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>' }).join('') || '<option value="">لا توجد أصناف</option>'
  }
  function scopeChanged() {
    var s = $('dc-scope').value
    $('dc-category-wrap').hidden = s !== 'category'
    $('dc-product-wrap').hidden = s !== 'product'
  }
  $('dc-scope').onchange = scopeChanged

  function resetForm() {
    editing = null
    $('dc-title').textContent = 'خصم جديد'
    $('dc-form').reset()
    var now = new Date(), end = new Date(now.getTime() + 7 * 864e5)
    now.setSeconds(0, 0)
    $('dc-start').value = toLocalInput(now)
    $('dc-end').value = toLocalInput(end)
    $('dc-active').checked = true
    scopeChanged(); msg('')
  }
  $('dc-new').onclick = resetForm

  function target(d) {
    if (d.scope === 'category') { var c = D.categories.filter(function (x) { return String(x.id) === String(d.category_id) })[0]; return 'قسم: ' + (c ? c.name : 'محذوف') }
    if (d.scope === 'product') { var p = D.products.filter(function (x) { return String(x.id) === String(d.product_id) })[0]; return 'صنف: ' + (p ? p.name : 'محذوف') }
    return 'كل الأصناف'
  }
  function status(d) {
    var now = new Date()
    if (d.active === false) return '<span class="pg-status off">موقوف</span>'
    if (d.starts_at && new Date(d.starts_at) > now) return '<span class="pg-status wait">لم يبدأ</span>'
    if (d.ends_at && new Date(d.ends_at) < now) return '<span class="pg-status off">انتهى</span>'
    return '<span class="pg-status on">ساري الآن</span>'
  }
  function render() {
    if (!D.discounts.length) { $('dc-list').innerHTML = '<div class="cx-empty">لا توجد خصومات بعد — أضف خصماً من النموذج.</div>'; return }
    var rows = D.discounts.slice().sort(function (a, b) { return String(b.starts_at || '').localeCompare(String(a.starts_at || '')) }).map(function (d) {
      var val = d.kind === 'amount' ? (Number(d.value) || 0) + ' ج.م' : (Number(d.value) || 0) + '%'
      return '<tr><td>' + esc(d.name) + '</td><td>' + esc(target(d)) + '</td><td class="cx-num">' + esc(val) + '</td><td>' + esc(show(d.starts_at)) + '</td><td>' + esc(show(d.ends_at)) + '</td><td>' + status(d) + '</td>' +
        '<td><button class="pg-mini" data-edit="' + esc(d.id) + '">تعديل</button> <button class="pg-mini" data-toggle="' + esc(d.id) + '">' + (d.active === false ? 'تفعيل' : 'إيقاف') + '</button> <button class="pg-mini danger" data-del="' + esc(d.id) + '">حذف</button></td></tr>'
    }).join('')
    $('dc-list').innerHTML = '<table><thead><tr><th>الخصم</th><th>على</th><th>القيمة</th><th>من</th><th>إلى</th><th>الحالة</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>'
  }
  $('dc-list').onclick = function (e) {
    var b = e.target.closest('button'); if (!b) return
    var id = b.dataset.edit || b.dataset.toggle || b.dataset.del
    var d = D.discounts.filter(function (x) { return String(x.id) === String(id) })[0]; if (!d) return
    if (b.dataset.edit) {
      editing = d
      $('dc-title').textContent = 'تعديل: ' + d.name
      $('dc-name').value = d.name || ''; $('dc-scope').value = d.scope || 'all'
      $('dc-category').value = d.category_id || ''; $('dc-product').value = d.product_id || ''
      $('dc-kind').value = d.kind || 'percent'; $('dc-value').value = d.value || 0
      $('dc-start').value = toLocalInput(d.starts_at); $('dc-end').value = toLocalInput(d.ends_at)
      $('dc-active').checked = d.active !== false
      scopeChanged(); msg('')
    } else if (b.dataset.toggle) {
      var on = d.active === false
      api('PUT', 'Discount/' + d.id, { active: on }).then(function () { msg((on ? 'تم تفعيل' : 'تم إيقاف') + ' الخصم «' + d.name + '»', true); return load() })
        .catch(function (err) { msg('تعذّر ' + (on ? 'التفعيل' : 'الإيقاف') + ': ' + err.message) })
    } else if (b.dataset.del) {
      if (!confirm('حذف الخصم «' + d.name + '»؟')) return
      api('DELETE', 'Discount/' + d.id).then(function () { if (editing && editing.id === d.id) resetForm(); msg('تم حذف الخصم «' + d.name + '»', true); return load() })
        .catch(function (err) { msg('تعذّر الحذف: ' + err.message) })
    }
  }

  $('dc-form').onsubmit = function (e) {
    e.preventDefault()
    var scope = $('dc-scope').value, kind = $('dc-kind').value, value = Number($('dc-value').value)
    var start = new Date($('dc-start').value), end = new Date($('dc-end').value)
    if (!$('dc-name').value.trim()) return msg('اكتب اسم الخصم')
    if (!(value > 0)) return msg('القيمة يجب أن تكون أكبر من صفر')
    if (kind === 'percent' && value > 100) return msg('النسبة لا تتجاوز 100%')
    if (isNaN(start) || isNaN(end) || end <= start) return msg('تاريخ النهاية يجب أن يكون بعد البداية')
    if (scope === 'category' && !$('dc-category').value) return msg('اختر القسم')
    if (scope === 'product' && !$('dc-product').value) return msg('اختر الصنف')
    var rec = {
      name: $('dc-name').value.trim(), scope: scope, kind: kind, value: value,
      category_id: scope === 'category' ? $('dc-category').value : '', product_id: scope === 'product' ? $('dc-product').value : '',
      starts_at: start.toISOString(), ends_at: end.toISOString(), active: $('dc-active').checked,
      restaurant_id: RID, updated_by: staff.name || '',
    }
    $('dc-save').disabled = true
    ;(editing ? api('PUT', 'Discount/' + editing.id, rec) : api('POST', 'Discount', rec))
      .then(function () { resetForm(); msg('تم حفظ الخصم — يُطبَّق في شاشة البيع تلقائياً', true); return load() })
      .catch(function (err) { msg('تعذّر الحفظ: ' + err.message) })
      .then(function () { $('dc-save').disabled = false })
  }

  function load() {
    return Promise.all([api('GET', 'Discount'), api('GET', 'Category?sort=sort_order'), api('GET', 'Product?sort=name')]).then(function (r) {
      D.discounts = mine(r[0]); D.categories = mine(r[1]); D.products = mine(r[2]).filter(function (p) { return p.active !== false })
      var keepCat = $('dc-category').value, keepProd = $('dc-product').value
      fillSelects()
      if (keepCat) $('dc-category').value = keepCat
      if (keepProd) $('dc-product').value = keepProd
      render()
    }).catch(function (err) { $('dc-list').innerHTML = '<div class="cx-empty">تعذّر التحميل: ' + esc(err.message) + '</div>' })
  }
  resetForm()
  load()
})()
