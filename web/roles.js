// الأدوار والصلاحيات — entity "Role": { name, permissions: { key: true|false } }.
// A role is a saved set of permissions; applying it copies the set onto the chosen users (Staff.permissions, Staff.role_name).
// Each user still has a name and their own password (users screen). The server checks every request against these.
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('pg-back-btn', '/users')
  if (!P.can('users')) { P.deny($('pg-main'), 'إدارة الأدوار والصلاحيات للمدير أو لمن له صلاحية المستخدمين.'); return }

  // grouped like the screens they open (same keys as electron/permissions.ts and the users screen)
  var GROUPS = [
    // the three sale types sit under "شاشة البيع فقط": for a cashier-only role they are exactly what it may sell
    ['شاشة البيع', [['pos', 'عرض شاشة البيع'], ['create_sale', 'إنشاء فاتورة بيع'], ['cashier_only', 'الكاشير — شاشة البيع فقط (بدون القائمة الرئيسية)'], ['sell_takeaway', '↳ البيع تيك أواي'], ['sell_dine_in', '↳ البيع صالة (الطاولات)'], ['sell_delivery', '↳ البيع دليفري']]],
    ['الفواتير', [['invoices', 'الفواتير'], ['edit_invoices', 'تعديل فاتورة'], ['delete_invoices', 'حذف / إلغاء فاتورة'], ['delete_cart_item', 'حذف صنف من السلة قبل الحفظ'], ['cancel_item_takeaway', 'إلغاء صنف من طلب تيك أواي محفوظ'], ['cancel_item_dine_in', 'إلغاء صنف من طلب صالة محفوظ'], ['cancel_item_delivery', 'إلغاء صنف من طلب دليفري محفوظ'], ['delete_order_takeaway', 'حذف / إلغاء طلب تيك أواي'], ['delete_order_dine_in', 'حذف / إلغاء طلب صالة'], ['delete_order_delivery', 'حذف / إلغاء طلب دليفري'], ['refunds', 'تنفيذ مرتجع'], ['discounts', 'الخصومات'], ['edit_prices', 'تعديل الأسعار']]],
    ['الورديات والتقارير', [['shifts', 'الورديات'], ['shift_report', 'عرض تقرير الوردية'], ['close_shift', 'إغلاق الوردية'], ['reports', 'التقارير']]],
    ['الحسابات', [['accounts', 'حسابات العملاء'], ['supplier_accounts', 'حسابات الموردين'], ['purchases', 'تسجيل المشتريات'], ['expenses', 'تسجيل المصروفات'], ['payment_methods', 'الخزينة وطرق الدفع'], ['payroll', 'الموظفين والمرتبات']]],
    ['التشغيل', [['products', 'الأصناف والمخزون'], ['kitchen', 'المطبخ'], ['halls', 'الصالات والطاولات'], ['captains', 'الكباتن'], ['reservations', 'الحجوزات'], ['delivery', 'الدليفري']]],
    ['الإدارة', [['print_settings', 'إعدادات الطباعة'], ['settings', 'إعدادات النظام'], ['users', 'إدارة المستخدمين والصلاحيات']]]
  ]
  var KEYS = []; GROUPS.forEach(function (g) { g[1].forEach(function (k) { KEYS.push(k[0]) }) })
  var PRESETS = {
    'كاشير — شاشة البيع فقط': ['pos', 'create_sale', 'sell_takeaway', 'sell_dine_in', 'sell_delivery', 'cashier_only', 'close_shift', 'delete_cart_item'],
    'كاشير': ['pos', 'create_sale', 'sell_takeaway', 'sell_dine_in', 'sell_delivery', 'close_shift', 'refunds', 'expenses', 'invoices', 'delete_cart_item', 'cancel_item_takeaway', 'cancel_item_dine_in', 'cancel_item_delivery'],
    'مشرف صالة': ['pos', 'create_sale', 'sell_dine_in', 'sell_takeaway', 'halls', 'captains', 'reservations', 'kitchen', 'invoices', 'edit_invoices', 'refunds', 'discounts', 'shift_report', 'close_shift', 'delete_cart_item', 'cancel_item_takeaway', 'cancel_item_dine_in'],
    'محاسب': ['reports', 'shifts', 'shift_report', 'accounts', 'supplier_accounts', 'purchases', 'expenses', 'payment_methods', 'payroll', 'invoices']
  }
  var D = { roles: [], staff: [] }, editing = null, box = $('rl-body')

  function permsFrom(list) { var o = {}; KEYS.forEach(function (k) { o[k] = list.indexOf(k) >= 0 }); return o }
  function render() {
    box.innerHTML = '<div class="pg-actions" style="margin-bottom:10px;flex-wrap:wrap;gap:8px"><button class="cx-btn cx-primary" id="rl-new">+ دور جديد</button>' +
      Object.keys(PRESETS).filter(function (n) { return !D.roles.some(function (r) { return r.name === n }) }).map(function (n) { return '<button class="cx-btn" data-preset="' + esc(n) + '">+ ' + esc(n) + '</button>' }).join('') + '</div>' +
      (D.roles.length ? '<div class="cx-table"><table><thead><tr><th>الدور</th><th>الصلاحيات</th><th>المستخدمون</th><th></th></tr></thead><tbody>' + D.roles.map(function (r) {
        var on = KEYS.filter(function (k) { return r.permissions && r.permissions[k] })
        var users = D.staff.filter(function (s) { return s.role_id === r.id }).map(function (s) { return s.name })
        return '<tr><td><b>' + esc(r.name) + '</b></td><td style="max-width:420px">' + on.length + ' من ' + KEYS.length + (r.permissions && r.permissions.cashier_only ? ' <span class="pg-tag amber">شاشة البيع فقط: ' + esc([['sell_takeaway', 'تيك أواي'], ['sell_dine_in', 'صالة'], ['sell_delivery', 'دليفري']].filter(function (x) { return r.permissions[x[0]] }).map(function (x) { return x[1] }).join(' + ') || 'بدون نوع بيع!') + '</span>' : '') + '</td><td>' + esc(users.join('، ') || '—') +
          '</td><td><button class="pg-mini" data-edit="' + esc(r.id) + '">تعديل</button> <button class="pg-mini" data-apply="' + esc(r.id) + '">تطبيق على مستخدمين</button></td></tr>'
      }).join('') + '</tbody></table></div>' : '<div class="cx-empty">لا توجد أدوار بعد — ابدأ بدور جاهز أو دور جديد</div>')
    $('rl-new').onclick = function () { form(null, []) }
    ;[].forEach.call(box.querySelectorAll('[data-preset]'), function (b) { b.onclick = function () { form(null, PRESETS[b.getAttribute('data-preset')], b.getAttribute('data-preset')) } })
    ;[].forEach.call(box.querySelectorAll('[data-edit]'), function (b) { b.onclick = function () { var r = D.roles.filter(function (x) { return x.id === b.getAttribute('data-edit') })[0]; form(r, KEYS.filter(function (k) { return r.permissions && r.permissions[k] })) } })
    ;[].forEach.call(box.querySelectorAll('[data-apply]'), function (b) { b.onclick = function () { apply(D.roles.filter(function (x) { return x.id === b.getAttribute('data-apply') })[0]) } })
  }
  function form(role, on, name) {
    editing = role
    P.modal('<h2>' + (role ? 'تعديل الدور' : 'دور جديد') + '</h2><div class="pg-form" style="border:0;padding:0;background:none"><label>اسم الدور *<input id="rf-name" value="' + esc(role ? role.name : name || '') + '" /></label>' +
      GROUPS.map(function (g) {
        return '<fieldset style="border:1px solid hsl(var(--border));border-radius:12px;padding:8px 12px;margin:8px 0"><legend style="font-weight:800;padding:0 6px">' + esc(g[0]) + '</legend><div class="rl-perms">' +
          g[1].map(function (k) { return '<label class="rl-perm"><input type="checkbox" value="' + k[0] + '"' + (on.indexOf(k[0]) >= 0 ? ' checked' : '') + ' /> ' + esc(k[1]) + '</label>' }).join('') + '</div></fieldset>'
      }).join('') +
      '<div class="pg-msg bad" id="rf-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="rf-save">حفظ الدور</button></div></div>')
    $('rf-save').onclick = function () {
      var nm = $('rf-name').value.trim()
      if (!nm) { $('rf-msg').textContent = 'اكتب اسم الدور'; return }
      var perms = permsFrom([].map.call(document.querySelectorAll('.rl-perm input:checked'), function (i) { return i.value }))
      var req = editing ? P.api('PUT', 'Role/' + editing.id, { name: nm, permissions: perms }) : P.api('POST', 'Role', { name: nm, permissions: perms, restaurant_id: P.rid() })
      req.then(function (r) {
        // users already on this role follow the change
        var on2 = D.staff.filter(function (s) { return editing && s.role_id === editing.id })
        return Promise.all(on2.map(function (s) { return P.api('PUT', 'Staff/' + s.id, { permissions: perms, role_name: nm }) })).then(function () { return r })
      }).then(function () { P.closeModal(true); load() }).catch(function (e) { $('rf-msg').textContent = 'تعذّر الحفظ: ' + e.message })
    }
  }
  function apply(role) {
    var list = D.staff.filter(function (s) { return s.role !== 'manager' })
    P.modal('<h2>تطبيق "' + esc(role.name) + '"</h2><p class="pg-note">صلاحيات المستخدمين المختارين تبقى صلاحيات هذا الدور. المدير لا يتغير.</p><div class="rl-perms">' +
      list.map(function (s) { return '<label class="rl-perm"><input type="checkbox" value="' + esc(s.id) + '"' + (s.role_id === role.id ? ' checked' : '') + ' /> ' + esc(s.name) + (s.role_name ? ' <span class="pg-dim">(' + esc(s.role_name) + ')</span>' : '') + '</label>' }).join('') +
      '</div><div class="pg-msg bad" id="ra-msg"></div><div class="pg-actions"><button class="cx-btn cx-primary" id="ra-save">تطبيق</button></div>')
    $('ra-save').onclick = function () {
      var ids = [].map.call(document.querySelectorAll('.rl-perm input:checked'), function (i) { return i.value })
      Promise.all(ids.map(function (id) { return P.api('PUT', 'Staff/' + id, { permissions: role.permissions, role_id: role.id, role_name: role.name }) }))
        .then(function () { P.closeModal(true); load() }).catch(function (e) { $('ra-msg').textContent = 'تعذّر التطبيق: ' + e.message })
    }
  }
  function load() {
    return Promise.all([P.list('Role'), P.list('Staff')]).then(function (r) { D.roles = r[0]; D.staff = r[1].filter(function (s) { return s.active !== false }); render() })
  }
  load()
})()
