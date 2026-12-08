// الخدمة والضريبة حسب نوع الطلب + نوع فاتورة البيع (عادية / مختصرة).
// Saved in AppSettings: "svc_tax_by_type" (JSON) and "receipt_style" ("normal" | "short"). The cashier screen
// reads them through web/offline-shim.js (__posSvcTax, __posReceiptStyle).
;(function () {
  'use strict'
  var P = window.PG, $ = P.$, esc = P.esc
  P.back('xs-back', '/settings')
  if (!(P.can('settings') || P.isManager())) { P.deny($('xs-main'), 'هذه الإعدادات للمدير أو لمن له صلاحية الإعدادات.'); return }

  var TYPES = [['dine_in', 'صالة'], ['takeaway', 'تيك أواي'], ['delivery', 'دليفري']]
  var SVC_BASES = [['after_discount', 'على إجمالي الأصناف بعد الخصم'], ['before_discount', 'على إجمالي الأصناف قبل الخصم']]
  var TAX_BASES = [['after_discount', 'على إجمالي الأصناف بعد الخصم'], ['with_service', 'على الإجمالي بعد إضافة الخدمة'], ['before_discount', 'على إجمالي الأصناف قبل الخصم']]

  function opts(list, v) { return list.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === v ? ' selected' : '') + '>' + esc(o[1]) + '</option>' }).join('') }
  function part(type, kind, label, cfg, bases) {
    var c = cfg || {}
    return '<div class="xs-part"><label class="pg-check"><input type="checkbox" id="xs-' + type + '-' + kind + '-on"' + (c.on ? ' checked' : '') + ' /> ' + label + '</label>' +
      '<label>النسبة %<input type="number" step="0.01" min="0" id="xs-' + type + '-' + kind + '-rate" value="' + esc(c.rate != null ? c.rate : '') + '" /></label>' +
      '<label>طريقة الاحتساب<select id="xs-' + type + '-' + kind + '-base">' + opts(bases, c.base || 'after_discount') + '</select></label></div>'
  }
  function render(cfg, defaults) {
    $('xs-types').innerHTML = TYPES.map(function (t) {
      var c = (cfg && cfg[t[0]]) || { service: { on: defaults.service > 0, rate: defaults.service }, tax: { on: defaults.tax > 0, rate: defaults.tax } }
      return '<div class="xs-type"><h3>' + t[1] + '</h3>' + part(t[0], 'service', 'الخدمة', c.service, SVC_BASES) + part(t[0], 'tax', 'الضريبة', c.tax, TAX_BASES) + '</div>'
    }).join('')
  }
  function read() {
    var out = {}
    TYPES.forEach(function (t) {
      out[t[0]] = {}
      ;['service', 'tax'].forEach(function (k) {
        var p = 'xs-' + t[0] + '-' + k + '-'
        out[t[0]][k] = { on: $(p + 'on').checked, rate: Math.max(0, P.num($(p + 'rate').value)), base: $(p + 'base').value }
      })
    })
    return out
  }

  Promise.all([P.setting('svc_tax_by_type', ''), P.setting('tax_rate', '0'), P.setting('service_rate', '0'), P.setting('receipt_style', 'normal')]).then(function (r) {
    var cfg = null
    try { cfg = r[0] ? (typeof r[0] === 'string' ? JSON.parse(r[0]) : r[0]) : null } catch (e) {}
    $('xs-enabled').checked = !!cfg
    render(cfg, { tax: P.num(r[1]), service: P.num(r[2]) })
    ;[].forEach.call(document.querySelectorAll('input[name="xs-style"]'), function (i) { i.checked = i.value === (r[3] === 'short' ? 'short' : 'normal') })
  })

  $('xs-save').onclick = function () {
    var msg = $('xs-msg'); msg.className = 'pg-msg'; msg.textContent = 'جارٍ الحفظ…'
    var style = (document.querySelector('input[name="xs-style"]:checked') || {}).value || 'normal'
    Promise.all([P.saveSetting('svc_tax_by_type', $('xs-enabled').checked ? JSON.stringify(read()) : ''), P.saveSetting('receipt_style', style)])
      .then(function () { msg.className = 'pg-msg ok'; msg.textContent = 'تم الحفظ — يُطبَّق في شاشة البيع خلال ثوانٍ' })
      .catch(function (e) { msg.className = 'pg-msg bad'; msg.textContent = 'تعذّر الحفظ: ' + e.message })
  }
})()
