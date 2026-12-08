// Backup screen: full encrypted copies of the local database, through the desktop app (electron/main.ts, data-backup:*).
(function () {
  var $ = function (id) { return document.getElementById(id) }
  var pending = null
  function say(text, kind) { var m = $('bk-msg'); m.textContent = text; m.className = 'bk-msg ' + (kind || ''); m.hidden = !text }
  async function call(action, input) {
    if (!window.posApi) throw new Error('النسخ الاحتياطي من جهاز الكاشير نفسه فقط، مش من الموبايل')
    var res = await window.posApi.dataBackup(action, input)
    if (!res.ok) throw new Error(res.message || 'حدث خطأ غير متوقع')
    return res.data
  }
  function manager() {
    var m = { login: $('bk-login').value.trim(), pin: $('bk-pin').value }
    if (!m.login || !m.pin) { $(m.login ? 'bk-pin' : 'bk-login').focus(); throw new Error('اكتب اسم المدير وكلمة السر أولاً') }
    return m
  }
  function newPassword(a, b, optional) {
    var value = $(a).value
    if (optional && !value && !$(b).value) return ''
    if (value.length < 12) throw new Error('كلمة المرور يجب ألا تقل عن 12 حرفاً')
    if (value !== $(b).value) throw new Error('كلمتا المرور غير متطابقتين')
    return value
  }
  function busy(on) { document.querySelectorAll('button').forEach(function (b) { b.disabled = on }) }
  async function run(text, work) {
    say(text, 'busy'); busy(true)
    try { await work() } catch (e) { say(e.message, 'bad') } finally { busy(false) }
  }
  function date(t) { return new Date(t).toLocaleString('ar-EG') }
  function kind(name) { return /-auto-/.test(name) ? 'تلقائية' : /^before-restore/.test(name) ? 'أمان قبل استعادة' : 'يدوية' }

  async function load() {
    var s = await call('status')
    $('bk-folder').value = s.folder
    var hours = String(s.intervalHours)
    if (!$('bk-hours').querySelector('option[value="' + hours + '"]')) $('bk-hours').add(new Option(hours + ' ساعة', hours))
    $('bk-hours').value = hours
    $('bk-auto-state').textContent = 'آخر نسخة تلقائية: ' + (s.latest ? date(s.latest) : 'لا يوجد') + '. ' +
      (s.portable ? 'النسخ محمية بكلمة المرور التي اخترتها، ويمكن استعادتها على أي جهاز.' : 'النسخ التلقائية تُفتح على هذا الجهاز فقط. اكتب كلمة مرور لتتمكن من استعادتها على جهاز آخر، واختر مجلداً على فلاشة أو قرص آخر.') +
      (s.error ? ' ⚠ آخر خطأ: ' + s.error : '')
    var list = $('bk-list'); list.textContent = ''
    if (!s.files.length) { var empty = document.createElement('div'); empty.className = 'cx-empty'; empty.textContent = 'لا توجد نسخ بعد'; list.appendChild(empty); return }
    var table = document.createElement('table'), head = table.createTHead().insertRow()
    ;['التاريخ', 'النوع', 'الحجم', ''].forEach(function (t) { var th = document.createElement('th'); th.textContent = t; head.appendChild(th) })
    var body = table.createTBody()
    s.files.forEach(function (f) {
      var row = body.insertRow(); row.title = f.path
      row.insertCell().textContent = date(f.time)
      row.insertCell().textContent = kind(f.name)
      row.insertCell().textContent = Math.max(1, Math.round(f.size / 1024)).toLocaleString('en-US') + ' ك.ب'
      var b = document.createElement('button'); b.type = 'button'; b.className = 'cx-btn'; b.textContent = 'استعادة'
      b.addEventListener('click', function () { ask(f.path, date(f.time)) })
      row.insertCell().appendChild(b)
    })
    list.appendChild(table)
  }

  function ask(path, label) {
    try { pending = { manager: manager(), path: path, password: $('bk-restore-pass').value } } catch (e) { say(e.message, 'bad'); return }
    $('bk-confirm-text').textContent = 'النسخة: ' + label + '. كل ما سُجّل بعدها (فواتير، مصروفات، ورديات) لن يظهر بعد الاستعادة.'
    $('bk-confirm').showModal()
  }
  $('bk-no').addEventListener('click', function () { $('bk-confirm').close() })
  $('bk-yes').addEventListener('click', function () {
    $('bk-confirm').close()
    run('جارٍ الاستعادة، سيُعاد تشغيل البرنامج…', function () { return call('restore', pending) })
  })
  $('bk-file').addEventListener('click', async function () {
    try { var path = await call('choose-file'); if (path) ask(path, path) } catch (e) { say(e.message, 'bad') }
  })

  function create(elsewhere) {
    run('جارٍ إنشاء النسخة…', async function () {
      var made = await call('create', { manager: manager(), password: newPassword('bk-pass', 'bk-pass2'), elsewhere: elsewhere })
      if (!made) { say(''); return }
      $('bk-pass').value = $('bk-pass2').value = ''
      await load(); say('تم إنشاء النسخة: ' + made.path)
    })
  }
  $('bk-create').addEventListener('click', function () { create(false) })
  $('bk-create-usb').addEventListener('click', function () { create(true) })
  $('bk-choose').addEventListener('click', async function () {
    try { var folder = await call('choose-folder'); if (folder) { $('bk-folder').value = folder; say('اضغط «حفظ وتجربة نسخة» لتثبيت المجلد الجديد', 'busy') } } catch (e) { say(e.message, 'bad') }
  })
  $('bk-save').addEventListener('click', function () {
    run('جارٍ الحفظ وتجربة نسخة…', async function () {
      await call('save-settings', { manager: manager(), folder: $('bk-folder').value, intervalHours: Number($('bk-hours').value), autoPassword: newPassword('bk-auto-pass', 'bk-auto-pass2', true) })
      $('bk-auto-pass').value = $('bk-auto-pass2').value = ''
      await load(); say('تم الحفظ، والنسخة التجريبية تمت بنجاح')
    })
  })
  $('bk-back').addEventListener('click', function () { location.href = '/' })
  load().catch(function (e) { say(e.message, 'bad') })
})()
