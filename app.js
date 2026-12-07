(function () {
'use strict';
var KEY = 'hesabati-v1', APP_V = 22, APP_DATE = '2026-12-07';
var MONTHS = ['كانون الثاني','شباط','آذار','نيسان','أيار','حزيران','تموز','آب','أيلول','تشرين الأول','تشرين الثاني','كانون الأول'];
var WEEK = ['سبت','أحد','اثنين','ثلاثاء','أربعاء','خميس','جمعة'];
var SOURCES = ['راتب الشغل','فريلانس','أخرى'];
var CATS = ['أكل','مواصلات','إيجار','اشتراكات','ملابس','صحة','ترفيه','فواتير'];

/* ---------- state ---------- */
function blank() { return { v: 1, settings: { openUSD: 0, openSYP: 0, lastBackup: '' }, rates: {}, tx: [], jobs: [], wexp: [], saves: [], rec: [], debts: [], trash: [] }; }
var ENC = { on: false, locked: false, raw: null, key: null, wraps: null, chain: Promise.resolve(), booted: false };
var S = load();
function load() {
  try { var r = localStorage.getItem(KEY); if (r && r.slice(0, 300).indexOf('"hesabati_enc"') >= 0) { ENC.on = true; ENC.locked = true; return blank(); } if (r) { return normalize(JSON.parse(r)); } } catch (e) {}
  return blank();
}
function save() {
  if (ENC.locked) return;
  persistLocal();
  if (FS.handle && FS.status !== 'ok') setDirty(true);
  fsQueue();
  driveQueue();
}

/* ---------- save to a file on the laptop (File System Access API) ---------- */
var FS = { supported: typeof window.showSaveFilePicker === 'function', handle: null, status: 'none', name: '', err: '', last: '' };
function idb(mode, fn) {
  return new Promise(function (res, rej) {
    var rq = indexedDB.open('hesabati-fs', 1);
    rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
    rq.onerror = function () { rej(rq.error); };
    rq.onsuccess = function () {
      var tx = rq.result.transaction('kv', mode), st = tx.objectStore('kv'), r = fn(st);
      tx.oncomplete = function () { res(r && r.result); }; tx.onerror = function () { rej(tx.error); };
    };
  });
}
function setDirty(v) { try { if (v) localStorage.setItem(KEY + '-dirty', '1'); else localStorage.removeItem(KEY + '-dirty'); } catch (e) {} }
function isDirty() { try { return localStorage.getItem(KEY + '-dirty') === '1'; } catch (e) { return false; } }
var FSHASH = 'hesabati-fs-hash';
function fsPill() {
  if (!FS.supported || !FS.handle) return '';
  var ok = FS.status === 'ok';
  return '<button class="ratepill ' + (ok ? 'drv-ok' : 'drv-signedout') + '" id="fspill" data-act="' + (ok ? 'nav' : 'fsgrant') + '"' + (ok ? ' data-v="set"' : '') + '>' + fsPillText() + '</button>';
}
function fsPillText() { return FS.status === 'ok' ? '💾 انحفظ باللابتوب' + (FS.last ? ' ' + FS.last : '') : FS.status === 'conflict' ? '💾 بانتظار قرارك' : '💾 دوس لتحديث ملف اللابتوب'; }
function fsPillUpdate() { var e = document.getElementById('fspill'); if (e) { e.textContent = fsPillText(); e.className = 'ratepill ' + (FS.status === 'ok' ? 'drv-ok' : 'drv-signedout'); } }
var fsGestureArmed = false;
function armFsGesture() {
  if (fsGestureArmed || FS.status !== 'needperm' || !FS.handle) return; fsGestureArmed = true;
  var h = function (e) { document.removeEventListener('click', h, true); document.removeEventListener('keydown', h, true); fsGestureArmed = false; if (FS.status === 'needperm' && FS.handle && !(e.target && e.target.closest && e.target.closest('[data-act=fsgrant]'))) fsGrant(); };
  document.addEventListener('click', h, true); document.addEventListener('keydown', h, true);
}
var fsTimer = null, fsBusy = Promise.resolve();
function fsQueue() {
  if (ENC.locked || FS.status !== 'ok' || !FS.handle) return;
  clearTimeout(fsTimer);
  fsTimer = setTimeout(function () { fsBusy = fsBusy.then(fsWrite); }, 250);
}
function fsWrite() {
  if (ENC.locked || FS.status !== 'ok' || !FS.handle) return Promise.resolve();
  var wh = dhash(S);
  return packData(S).then(function (data) { return FS.handle.createWritable().then(function (w) { return w.write(data).then(function () { return w.close(); }); }); }).then(function () {
    setDirty(false); try { localStorage.setItem(FSHASH, wh); } catch (e) {} FS.last = new Date().toTimeString().slice(0, 5); var el = document.getElementById('fslast'); if (el) el.textContent = FS.last; fsPillUpdate();
    if (FS.note) { FS.note = false; toast('اتحدّث ملف اللابتوب بآخر بيانات من غوغل درايف ' + FS.last); }
  }).catch(function (e) { setDirty(true); FS.status = 'needperm'; FS.err = String(e && e.message || e); render(); });
}
/* every load path (localStorage, import, file, Drive) passes through normalize: unknown fields get defaults and every value is coerced to a safe shape, so a hand-crafted backup cannot inject HTML or break rendering */
function cleanDate(s) { s = String(s == null ? '' : s).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }
function cleanId(s) { s = String(s == null ? '' : s); return /^[\w-]{1,80}$/.test(s) ? s : uid(); }
function cleanStr(s) { return String(s == null ? '' : s).slice(0, 500); }
function cleanCur(c) { return c === 'SYP' ? 'SYP' : 'USD'; }
function cleanHex(x) { return /^#[0-9a-fA-F]{6}$/.test(x) ? x : ''; }
function cleanPay(p) { p = p && typeof p === 'object' ? p : {}; return { id: cleanId(p.id), amt: num(p.amt), date: cleanDate(p.date) || today() }; }
function cleanMove(m) { m = m && typeof m === 'object' ? m : {}; return { id: cleanId(m.id), type: m.type === 'wd' ? 'wd' : 'dep', amt: num(m.amt), date: cleanDate(m.date) || today(), note: cleanStr(m.note) }; }
function cleanTx(t) {
  t = t && typeof t === 'object' ? t : {};
  var r = { id: cleanId(t.id), type: t.type === 'in' ? 'in' : 'out', title: cleanStr(t.title), amt: num(t.amt), cur: cleanCur(t.cur), date: cleanDate(t.date) || today(), cat: cleanStr(t.cat) };
  if (Array.isArray(t.tags)) { var tg = t.tags.map(cleanStr).filter(Boolean).slice(0, 20); if (tg.length) r.tags = tg; }
  if (t.recId) r.recId = cleanId(t.recId); if (t.jobId) r.jobId = cleanId(t.jobId); if (t.payId) r.payId = cleanId(t.payId);
  return r;
}
function cleanJob(j) {
  j = j && typeof j === 'object' ? j : {};
  return { id: cleanId(j.id), kind: { job: 1, group: 1, task: 1 }[j.kind] ? j.kind : 'job', title: cleanStr(j.title), client: cleanStr(j.client), due: cleanStr(j.due), price: num(j.price), cur: cleanCur(j.cur), status: j.status === 'done' ? 'done' : 'active', groupId: j.groupId ? cleanId(j.groupId) : '', createdAt: cleanDate(j.createdAt) || today(), doneAt: cleanDate(j.doneAt), payments: Array.isArray(j.payments) ? j.payments.map(cleanPay) : [] };
}
function cleanWexp(x) { x = x && typeof x === 'object' ? x : {}; return { id: cleanId(x.id), title: cleanStr(x.title), amt: num(x.amt), cur: cleanCur(x.cur), date: cleanDate(x.date) || today() }; }
function cleanSave(g) { g = g && typeof g === 'object' ? g : {}; return { id: cleanId(g.id), name: cleanStr(g.name), target: num(g.target), cur: cleanCur(g.cur), createdAt: cleanDate(g.createdAt) || today(), moves: Array.isArray(g.moves) ? g.moves.map(cleanMove) : [] }; }
function cleanRec(r) {
  r = r && typeof r === 'object' ? r : {};
  return { id: cleanId(r.id), type: r.type === 'in' ? 'in' : 'out', title: cleanStr(r.title), amt: num(r.amt), cur: cleanCur(r.cur), cat: cleanStr(r.cat), day: Math.min(31, Math.max(1, Math.round(num(r.day)) || 1)), start: cleanDate(r.start) || today(), end: cleanDate(r.end), active: r.active !== false, done: Array.isArray(r.done) ? r.done.map(function (x) { return /^\d{4}-\d{2}$/.test(x) ? x : ''; }).filter(Boolean) : [] };
}
function cleanDebt(d) {
  d = d && typeof d === 'object' ? d : {};
  return { id: cleanId(d.id), dir: d.dir === 'owe' ? 'owe' : 'owed', person: cleanStr(d.person), amt: num(d.amt), cur: cleanCur(d.cur), date: cleanDate(d.date) || today(), due: cleanDate(d.due), note: cleanStr(d.note), pays: Array.isArray(d.pays) ? d.pays.map(cleanPay) : [] };
}
function cleanTrashItem(it) {
  it = it && typeof it === 'object' ? it : {};
  var coll = { tx: 1, jobs: 1, wexp: 1, saves: 1, rec: 1, debts: 1, jobpay: 1, savemove: 1, debtpay: 1 }[it.coll] ? it.coll : '';
  if (!coll) return null;
  var fn = { tx: cleanTx, jobs: cleanJob, wexp: cleanWexp, saves: cleanSave, rec: cleanRec, debts: cleanDebt, jobpay: cleanPay, savemove: cleanMove, debtpay: cleanPay }[coll];
  return { coll: coll, parent: it.parent ? cleanId(it.parent) : '', rec: fn(it.rec) };
}
function normalize(d) {
  d = d && typeof d === 'object' ? d : {};
  var b = blank(); for (var k in b) if (!(k in d)) d[k] = b[k];
  var st = d.settings && typeof d.settings === 'object' ? d.settings : {};
  d.settings = { openUSD: num(st.openUSD), openSYP: num(st.openSYP), lastBackup: cleanDate(st.lastBackup) };
  if (st.theme && typeof st.theme === 'object') d.settings.theme = { mode: st.theme.mode === 'light' ? 'light' : 'dark', a1: cleanHex(st.theme.a1) || '#5fd6b8', a2: cleanHex(st.theme.a2) || '#7da4ff' };
  var rates = {}, src = d.rates && typeof d.rates === 'object' ? d.rates : {};
  for (var dk in src) { var kd = cleanDate(dk), rv = num(src[dk]); if (kd && rv > 0) rates[kd] = rv; }
  d.rates = rates;
  d.tx = (Array.isArray(d.tx) ? d.tx : []).map(cleanTx);
  d.jobs = (Array.isArray(d.jobs) ? d.jobs : []).map(cleanJob);
  d.wexp = (Array.isArray(d.wexp) ? d.wexp : []).map(cleanWexp);
  d.saves = (Array.isArray(d.saves) ? d.saves : []).map(cleanSave);
  d.rec = (Array.isArray(d.rec) ? d.rec : []).map(cleanRec);
  d.debts = (Array.isArray(d.debts) ? d.debts : []).map(cleanDebt);
  d.trash = (Array.isArray(d.trash) ? d.trash : []).map(function (e) { e = e && typeof e === 'object' ? e : {}; return { id: cleanId(e.id), kind: cleanStr(e.kind), label: cleanStr(e.label), at: cleanStr(e.at), items: (Array.isArray(e.items) ? e.items : []).map(cleanTrashItem).filter(Boolean) }; });
  return d;
}
function parseData(txt) { try { var d = JSON.parse(txt); return d && d.tx && d.jobs ? normalize(d) : null; } catch (e) { return null; } }
function stable(d) { return JSON.stringify([d.settings && d.settings.openUSD, d.settings && d.settings.openSYP, d.rates, d.tx, d.jobs, d.wexp, d.saves, d.rec, d.debts, d.trash]); }
function byId(arr) { var m = {}; (arr || []).forEach(function (x) { m[x.id] = x; }); return m; }
function mergeLists(fileArr, localArr) {
  var out = (fileArr || []).map(function (x) { return x; }), idx = {};
  out.forEach(function (x, i) { idx[x.id] = i; });
  (localArr || []).forEach(function (x) { if (x.id in idx) out[idx[x.id]] = x; else out.push(x); });
  return out;
}
function mergeData(file, local) {
  var d = normalize(JSON.parse(JSON.stringify(file)));
  d.tx = mergeLists(file.tx, local.tx); d.jobs = mergeLists(file.jobs, local.jobs); d.wexp = mergeLists(file.wexp, local.wexp); d.saves = mergeLists(file.saves, local.saves); d.rec = mergeLists(file.rec, local.rec); d.debts = mergeLists(file.debts, local.debts); d.trash = mergeLists(file.trash, local.trash);
  /* a record deleted (moved to trash) on one side must not come back from the other side's older copy */
  function trashed(tr) { var m = {}; (tr || []).forEach(function (e) { (e.items || []).forEach(function (it) { if (!it.parent && it.rec) (m[it.coll] = m[it.coll] || {})[it.rec.id] = 1; }); }); return m; }
  var ft = trashed(file.trash), lt = trashed(local.trash);
  ['tx', 'jobs', 'wexp', 'saves', 'rec', 'debts'].forEach(function (c) {
    var fl = byId(file[c]), ll = byId(local[c]);
    d[c] = d[c].filter(function (x) { return !((x.id in ll) && !(x.id in fl) && ft[c] && ft[c][x.id]) && !((x.id in fl) && !(x.id in ll) && lt[c] && lt[c][x.id]); });
  });
  d.rates = {}; var k; for (k in file.rates) d.rates[k] = file.rates[k]; for (k in local.rates) d.rates[k] = local.rates[k];
  d.settings = JSON.parse(JSON.stringify(local.settings || file.settings));
  var lbs = [file.settings && file.settings.lastBackup, local.settings && local.settings.lastBackup].filter(Boolean).sort();
  d.settings.lastBackup = lbs.length ? lbs[lbs.length - 1] : '';
  return d;
}
function countsLine(d) { return d.tx.length + ' عملية، ' + d.jobs.length + ' شغلات/مجموعات، ' + d.wexp.length + ' مصروف شغل، ' + (d.saves || []).length + ' أهداف ادخار، ' + (d.rec || []).length + ' عمليات متكررة، ' + (d.debts || []).length + ' ديون، ' + (d.trash || []).length + ' بالسلة'; }
var SAFEKEY = 'hesabati-safety', SAFEMAX = 2;
function safeList() { try { return JSON.parse(localStorage.getItem(SAFEKEY)) || []; } catch (e) { return []; } }
function safeStore(entry) {
  var l = safeList(); l.unshift(entry); l = l.slice(0, SAFEMAX);
  while (l.length) { try { localStorage.setItem(SAFEKEY, JSON.stringify(l)); return true; } catch (e) { if (l.length === 1) break; l.pop(); } }
  return false;
}
function downloadSnapshot(d, tag) {
  /* keeps only the latest SAFEMAX safety copies inside the browser; encrypted when encryption is on */
  var at = new Date().toISOString();
  if (ENC.on && ENC.key) { var js = JSON.stringify(d); encPack(js).then(function (e) { safeStore({ at: at, tag: tag, enc: e }); }); return; }
  if (!safeStore({ at: at, tag: tag, data: d })) download('hesabati-' + tag + '-' + today() + '.json', JSON.stringify(d, null, 1), 'application/json');
}
function safeSection() {
  var l = safeList(); if (!l.length) return '';
  return '<h2 class="h">نسخ الأمان</h2><div class="card"><div class="sub">قبل أي دمج أو استبدال بنحفظ نسخة أمان لللي رح ينشال. بنحتفظ بآخر ' + SAFEMAX + ' بس عشان ما يكبر الحجم.</div>' + l.map(function (x, i) { return '<div class="tx"><div class="main"><div class="t">' + esc(x.tag) + '</div><div class="sub"><bdi>' + esc(x.at.slice(0, 16).replace('T', ' ')) + '</bdi> · ' + (x.data ? esc(countsLine(x.data)) : 'مشفّرة') + '</div></div><button class="btn sm" data-act="safedl" data-v="' + i + '">نزّل</button></div>'; }).join('') + '</div>';
}
function applyData(handle, d) {
  S = d; persistLocal();
  FS.handle = handle; FS.name = handle.name; FS.status = 'ok';
  return fsWrite().then(function () { runRec(); render(); });
}
function fsReadAndUse(handle) {
  return handle.getFile().then(function (f) { return f.text(); }).then(function (txt) {
    FS.handle = handle; FS.name = handle.name;
    if (!txt.trim()) { FS.status = 'ok'; return fsWrite(); }
    return decryptAny(txt).then(function (d) {
    if (!d) { FS.status = 'bad'; FS.err = 'الملف مشفّر بعبارة تانية أو مو بصيغة بيانات التطبيق'; return; }
    var local = S, same = stable(d) === stable(local);
    var localEmpty = !local.tx.length && !local.jobs.length && !local.wexp.length && !(local.saves || []).length && !(local.rec || []).length && !(local.debts || []).length && !Object.keys(local.rates).length;
    if (same || (localEmpty && !isDirty())) { S = d; persistLocal(); try { localStorage.setItem(FSHASH, dhash(d)); } catch (e) {} FS.status = 'ok'; setDirty(false); return; }
    /* the file is exactly what this laptop wrote last time (nobody edited it), so it is only stale: bring it up to date, no question asked */
    if (!same && !localEmpty && localStorage.getItem(FSHASH) === dhash(d)) { FS.status = 'ok'; FS.note = true; return fsWrite(); }
    /* two different copies: never choose silently */
    FS.status = 'conflict'; FS.fileData = d;
    var dirty = isDirty();
    choiceBox('في نسختين مختلفتين من بياناتك',
      (dirty ? 'سجّلت تغييرات بالمتصفح وقت ما كان الحفظ بالملف موقوف. ' : 'بيانات المتصفح غير بيانات الملف. ') +
      'بالملف: ' + countsLine(d) + '. بالمتصفح: ' + countsLine(local) + '. الأفضل تدمجهم. اللي بيتشال بتنحفظ منه نسخة أمان (آخر نسختين بس) تلقاها بالإعدادات. ملاحظة: الدمج بيرجّع أي عملية حذفتها بنسخة وحدة من الاتنين.',
      [
        { label: 'دمج الاثنين (مفضّل)', cls: 'primary', fn: function () { downloadSnapshot(d, 'file-before-merge'); downloadSnapshot(local, 'browser-before-merge'); applyData(handle, mergeData(d, local)).then(function () { toast('تم الدمج وانحفظت نسخة قبله'); }); } },
        { label: 'استخدم الملف فقط', cls: '', fn: function () { downloadSnapshot(local, 'browser-discarded'); applyData(handle, d).then(function () { toast('استخدمت الملف، وانحفظت نسخة أمان'); }); } },
        { label: 'استخدم المتصفح فقط', cls: 'danger', fn: function () { downloadSnapshot(d, 'file-discarded'); applyData(handle, local).then(function () { toast('استخدمت المتصفح، وانحفظت نسخة أمان'); }); } },
        { label: 'قرر لاحقا (ما يتغير شي)', cls: 'ghost', fn: function () { FS.status = 'needperm'; render(); } }
      ]);
    });
  });
}
function fsInit() {
  if (!FS.supported || !window.indexedDB) return;
  idb('readonly', function (st) { return st.get('handle'); }).then(function (h) {
    if (!h) return;
    FS.handle = h; FS.name = h.name;
    return h.queryPermission({ mode: 'readwrite' }).then(function (p) {
      if (p === 'granted') return fsReadAndUse(h); FS.status = 'needperm';
    });
  }).catch(function (e) { FS.err = String(e && e.message || e); }).then(function () { if (FS.status !== 'conflict') runRec(); render(); armFsGesture(); });
}
function fsGrant() {
  var h = FS.handle; if (!h) return fsPick();
  h.requestPermission({ mode: 'readwrite' }).then(function (p) {
    if (p !== 'granted') { toast('ما انسمح بالوصول للملف'); return; }
    return fsReadAndUse(h).then(function () { if (FS.status !== 'conflict') runRec();
    if (FS.status === 'ok') toast('رجع الحفظ بالملف'); else if (FS.status === 'bad') toast(FS.err); render(); });
  }).catch(function (e) { toast('تعذر الوصول للملف'); });
}
function fsPick() {
  window.showSaveFilePicker({ suggestedName: 'hesabati-data.json', types: [{ description: 'ملف بيانات حساباتي (JSON)', accept: { 'application/json': ['.json'] } }] }).then(function (h) {
    return h.getFile().then(function (f) { return f.text(); }).then(function (txt) {
      var done = function () { return idb('readwrite', function (st) { return st.put(h, 'handle'); }).catch(function () { toast('انحفظ الملف بس ما قدرت أتذكر مكانه للمرة الجاية'); }).then(function () { render(); toast('تم. البيانات بتنحفظ بالملف: ' + h.name); }); };
      if (txt.trim() && (parseData(txt) || isEnv(txt))) {
        fsReadAndUse(h).then(done);
      } else if (txt.trim()) { toast('هالملف مو ملف بيانات التطبيق. اختار ملف جديد أو فاضي.'); }
      else { FS.handle = h; FS.name = h.name; FS.status = 'ok'; fsWrite().then(done); }
    });
  }).catch(function (e) { if (!e || e.name !== 'AbortError') toast('تعذر اختيار الملف'); });
}
function choiceBox(title, msg, btns) {
  var root = document.getElementById('modal-root');
  root.innerHTML = '<div class="ov"><div class="modal"><h3>' + esc(title) + '</h3><p class="sub">' + esc(msg) + '</p><div class="actions">' + btns.map(function (b, i) { return '<button class="btn ' + b.cls + '" data-i="' + i + '">' + esc(b.label) + '</button>'; }).join('') + '</div></div></div>';
  Array.prototype.forEach.call(root.querySelectorAll('button[data-i]'), function (el) { el.onclick = function () { root.innerHTML = ''; btns[+el.getAttribute('data-i')].fn(); }; });
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

/* ---------- helpers ---------- */
function pad(n) { return String(n).padStart(2, '0'); }
function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function today() { return iso(new Date()); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).replace(/,/g, '').replace(/[^\d.\-]/g, '')); return isFinite(n) ? n : 0; }
function fmt(n, d) { return Number(n).toLocaleString('en-US', { maximumFractionDigits: d == null ? 2 : d }); }
function usd(n, p) { return '<bdi>' + (p || '') + (n < 0 ? '-' : '') + '$' + fmt(Math.abs(n)) + '</bdi>'; }
function syp(n, p) { return '<bdi>' + (p || '') + (n < 0 ? '-' : '') + fmt(Math.abs(n), 0) + ' ل.س</bdi>'; }
function money(n, cur, p) { return cur === 'SYP' ? syp(n, p) : usd(n, p); }
function curName(c) { return c === 'SYP' ? 'ل.س' : '$'; }
function dayName(ds) { var d = new Date(ds + 'T12:00:00'); return WEEK[(d.getDay() + 1) % 7] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; }
function mkey(y, m) { return y + '-' + pad(m + 1); }
function toastUndo(msg, fn) {
  var e = document.getElementById('toast'); e.innerHTML = esc(msg) + ' <button class="btn sm" id="undoBtn">تراجع</button>'; e.className = 'show act';
  document.getElementById('undoBtn').onclick = function () { e.className = ''; fn(); };
  clearTimeout(toastUndo.t); toastUndo.t = setTimeout(function () { e.className = ''; }, 9000);
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function trashPut(kind, label, items) {
  var id = uid(); S.trash.push({ id: id, kind: kind, label: label, at: new Date().toISOString().slice(0, 16).replace('T', ' '), items: clone(items) });
  return id;
}
var TOP = { tx: 'tx', jobs: 'jobs', wexp: 'wexp', saves: 'saves', rec: 'rec', debts: 'debts' };
function restoreTrash(id) {
  var e = find(S.trash, id); if (!e) return;
  for (var i = 0; i < e.items.length; i++) {
    var it = e.items[i];
    if (TOP[it.coll]) continue;
    var par = find({ jobpay: S.jobs, savemove: S.saves, debtpay: S.debts }[it.coll], it.parent);
    if (!par) { toast('الأصل محذوف. استرجعه أول'); return; }
  }
  e.items.forEach(function (it) {
    if (TOP[it.coll]) { if (!find(S[it.coll], it.rec.id)) S[it.coll].push(it.rec); return; }
    if (it.coll === 'jobpay') { var j = find(S.jobs, it.parent); j.payments = j.payments || []; if (!find(j.payments, it.rec.id)) j.payments.push(it.rec); }
    if (it.coll === 'savemove') { var g = find(S.saves, it.parent); g.moves = g.moves || []; if (!find(g.moves, it.rec.id)) g.moves.push(it.rec); }
    if (it.coll === 'debtpay') { var d = find(S.debts, it.parent); d.pays = d.pays || []; if (!find(d.pays, it.rec.id)) d.pays.push(it.rec); }
  });
  S.trash = S.trash.filter(function (x) { return x.id !== id; });
  save(); render(); toast('انسترجع');
}
function afterDelete(label, tid) { save(); render(); toastUndo('انحذف: ' + label, function () { restoreTrash(tid); }); }
function toast(t) { var e = document.getElementById('toast'); e.textContent = t; e.className = 'show'; setTimeout(function () { e.className = ''; }, 2400); }

/* ---------- rates & conversion ---------- */
function rateFor(date) {
  if (S.rates[date]) return S.rates[date];
  var ks = Object.keys(S.rates).sort(), prev = null, next = null, i;
  for (i = 0; i < ks.length; i++) { if (ks[i] < date) prev = ks[i]; else if (ks[i] > date && !next) next = ks[i]; }
  var k = prev || next; return k ? S.rates[k] : 0;
}
function hasExact(date) { return !!S.rates[date]; }
function toUSD(a, cur, date) { if (cur === 'USD') return a; var r = rateFor(date); return r ? a / r : 0; }
function toSYP(a, cur, date) { if (cur === 'SYP') return a; var r = rateFor(date); return r ? a * r : 0; }
function noRateNeeded() { return S.tx.some(function (t) { return t.cur !== 'USD' && !rateFor(t.date); }); }

/* ---------- encryption (AES-256-GCM, key wrapped by passphrase and by a recovery key) ---------- */
var ENCOK = !!(window.crypto && crypto.subtle && window.TextEncoder);
var TE = window.TextEncoder ? new TextEncoder() : null, TD = window.TextDecoder ? new TextDecoder() : null;
function b64(u) { var s = '', i; for (i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); }
function unb64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
function rbytes(n) { var u = new Uint8Array(n); crypto.getRandomValues(u); return u; }
function isEnv(txt) { return typeof txt === 'string' && txt.slice(0, 300).indexOf('"hesabati_enc"') >= 0; }
function kekOf(secret, salt, iter) {
  if (!(iter >= 1000 && iter <= 5000000)) return Promise.reject(new Error('bad kdf'));
  return crypto.subtle.importKey('raw', TE.encode(String(secret).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']).then(function (base) {
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  });
}
function wrapRaw(raw, secret, iter) {
  var s = rbytes(16), iv = rbytes(12);
  return kekOf(secret, s, iter).then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, raw); }).then(function (c) { return { s: b64(s), i: iter, iv: b64(iv), c: b64(new Uint8Array(c)) }; });
}
function unwrapRaw(w, secret) {
  return kekOf(secret, unb64(w.s), w.i).then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(w.iv) }, k, unb64(w.c)); }).then(function (r) { return new Uint8Array(r); });
}
function dekKey(raw) { return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']); }
function sameRaw(a, b) { if (!a || !b || a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; }
function encPack(obj) {
  var iv = rbytes(12), txt = typeof obj === 'string' ? obj : JSON.stringify(obj);
  return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, ENC.key, TE.encode(txt)).then(function (c) {
    return JSON.stringify({ hesabati_enc: 1, v: 1, alg: 'AES-256-GCM+PBKDF2-SHA256', wraps: ENC.wraps, iv: b64(iv), ct: b64(new Uint8Array(c)) });
  });
}
function envDecrypt(env, key) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv) }, key, unb64(env.ct)).then(function (p) { return JSON.parse(TD.decode(p)); }); }
function packData(obj) { return ENC.on && ENC.key ? encPack(obj) : Promise.resolve(JSON.stringify(obj, null, 1)); }
/* unwrap with passphrase, or with the recovery key typed in the same box */
function unwrapEither(env, secret) {
  return unwrapRaw(env.wraps.p, secret).then(function (r) { return { raw: r, how: 'p' }; }, function () {
    return unwrapRaw(env.wraps.r, String(secret).trim().toUpperCase()).then(function (r) { return { raw: r, how: 'r' }; });
  });
}
function askPass(env, msg) {
  return new Promise(function (res) {
    openForm({ title: msg || 'الملف مشفّر. اكتب عبارة التشفير', fields: [{ k: 'p', label: 'عبارة التشفير (أو مفتاح الاسترجاع)', type: 'password' }], ok: 'فتح',
      onSave: function (v) { unwrapEither(env, v.p).then(function (r) { res(r); }, function () { res(askPass(env, 'العبارة غلط، جرّب مرة تانية')); }); },
      onCancel: function () { res(null); } });
  });
}
/* text of a data file (plain or encrypted) -> data object, or null */
function decryptAny(txt, info) {
  var j; try { j = JSON.parse(txt); } catch (e) { return Promise.resolve(null); }
  if (!j) return Promise.resolve(null);
  if (!j.hesabati_enc) return Promise.resolve(j.tx && j.jobs ? normalize(j) : null);
  var first = ENC.key ? envDecrypt(j, ENC.key).catch(function () { return null; }) : Promise.resolve(null);
  return first.then(function (d) {
    if (d) return normalize(d);
    return askPass(j).then(function (r) {
      if (!r) { if (info) info.cancel = true; return null; }
      if (info) { info.raw = r.raw; info.wraps = j.wraps; }
      return dekKey(r.raw).then(function (k) { return envDecrypt(j, k); }).then(normalize);
    });
  }).catch(function () { return null; });
}
function encAdopt(raw, wraps) {
  return dekKey(raw).then(function (k) { ENC.raw = raw; ENC.key = k; ENC.wraps = wraps; ENC.on = true; ENC.locked = false; try { localStorage.removeItem(LKEY); } catch (e) {} persistLocal(); toast('هالجهاز صار يستعمل نفس عبارة تشفير غوغل درايف'); });
}
function persistLocal() {
  if (ENC.locked) return;
  if (ENC.on && ENC.key) {
    ENC.chain = ENC.chain.then(function () { return encPack(S); }).then(function (t) { localStorage.setItem(KEY, t); }).catch(function () { toast('تعذر حفظ البيانات المشفرة: مساحة المتصفح'); });
  } else {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { if (FS.status !== 'ok') toast('تعذر الحفظ: مساحة المتصفح ممتلئة أو ممنوعة'); }
  }
}
function showEncLock() {
  var el = document.getElementById('elock');
  if (!ENC.locked) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'elock'; document.body.appendChild(el); }
  el.innerHTML = '<form class="lockbox"><h1>حساباتي<span class="spark"></span></h1><p class="sub">بياناتك مشفّرة. اكتب عبارة التشفير لتفتحها</p><div class="field"><input id="epass" type="password" autocomplete="off" aria-label="عبارة التشفير" style="letter-spacing:0;font-size:18px"></div><div class="actions" style="justify-content:center"><button class="btn primary" type="submit">فتح</button><button class="btn ghost" type="button" id="eforgot">نسيت العبارة؟</button></div><div id="emsg" class="sub" style="color:var(--bad)"></div></form>';
  var inp = el.querySelector('#epass'); inp.focus();
  var busy = false;
  el.querySelector('form').onsubmit = function (e) {
    e.preventDefault(); if (busy || !inp.value) return; busy = true; el.querySelector('#emsg').textContent = 'عم أفتح…';
    encUnlock(inp.value).then(function () { busy = false; }, function (er) { busy = false; el.querySelector('#emsg').textContent = er && er.message === 'nodata' ? 'ما لقيت البيانات المشفرة بهالمتصفح' : 'العبارة غلط'; inp.value = ''; });
  };
  el.querySelector('#eforgot').onclick = function () {
    var v = prompt('اكتب مفتاح الاسترجاع (الموزّع بمجموعات 4 أحرف) واللي حفظته أول مرة:'); if (!v) return;
    el.querySelector('#emsg').textContent = 'عم أفتح…';
    encUnlock(v, true).then(function () { }, function () { el.querySelector('#emsg').textContent = 'مفتاح الاسترجاع غلط'; });
  };
}
function encUnlock(secret, viaRec) {
  var r = localStorage.getItem(KEY), env; try { env = JSON.parse(r); } catch (e) {}
  if (!env || !env.hesabati_enc) return Promise.reject(new Error('nodata'));
  return unwrapRaw(viaRec ? env.wraps.r : env.wraps.p, viaRec ? String(secret).trim().toUpperCase() : secret).then(function (raw) {
    return dekKey(raw).then(function (k) { return envDecrypt(env, k).then(function (d) { return { raw: raw, k: k, d: d }; }); });
  }).then(function (o) {
    ENC.raw = o.raw; ENC.key = o.k; ENC.wraps = env.wraps; ENC.on = true; ENC.locked = false;
    S = normalize(o.d); showEncLock(); afterUnlock();
    if (viaRec) setTimeout(function () { encChangePass(true); }, 300);
  });
}
function afterUnlock() { if (!ENC.booted) bootApp(); else { runRec(); render(); showLock(); fsQueue(); } }
function encLockNow() {
  ENC.chain.then(function () {
    ENC.key = null; ENC.raw = null; S = blank(); ENC.locked = true;
    document.getElementById('app').innerHTML = ''; document.getElementById('modal-root').innerHTML = ''; showEncLock();
  });
}
function recoveryScreen(code, title, extra) {
  var root = document.getElementById('modal-root');
  root.innerHTML = '<div class="ov"><div class="modal"><h3>' + esc(title) + '</h3><p class="sub">مفتاح الاسترجاع هو الطريقة الوحيدة لفتح بياناتك إذا نسيت العبارة. بيظهر هلق بس. اكتبه على ورقة أو احفظه بمكان آمن خارج هالجهاز.</p><div class="reckey" dir="ltr">' + esc(code) + '</div>' + (extra ? '<p class="sub">' + extra + '</p>' : '') +
    '<div class="actions"><button type="button" class="btn sm" id="rkprint">طباعة</button><button type="button" class="btn sm" id="rkfile">حفظ كملف نصي</button><button type="button" class="btn sm" id="rkcopy">نسخ</button></div>' +
    '<div class="field check"><label><input type="checkbox" id="rkok"> حفظت مفتاح الاسترجاع بمكان آمن</label></div><div class="actions"><button type="button" class="btn primary" id="rkdone" disabled>تم</button></div></div></div>';
  var txt = 'مفتاح استرجاع تطبيق حساباتي\n' + code + '\nمين بيملك هالمفتاح بيقدر يفتح بياناتك. خبّيه.\nأنشئ بتاريخ ' + today() + '\n';
  root.querySelector('#rkprint').onclick = function () { var w = window.open('', '_blank'); if (!w) { toast('المتصفح منع النافذة. استعمل حفظ كملف'); return; } w.document.write('<meta charset="utf-8"><body dir="rtl" style="font-family:sans-serif;padding:40px"><h2>مفتاح استرجاع حساباتي</h2><p style="font-size:26px;letter-spacing:3px;direction:ltr;font-family:monospace">' + esc(code) + '</p><p>مين بيملك هالمفتاح بيقدر يفتح بياناتك. خبّيه بمكان آمن.</p><p>' + today() + '</p></body>'); w.document.close(); w.focus(); w.print(); };
  root.querySelector('#rkfile').onclick = function () { download('hesabati-recovery-key.txt', txt, 'text/plain'); };
  root.querySelector('#rkcopy').onclick = function () { try { navigator.clipboard.writeText(code).then(function () { toast('اننسخ'); }); } catch (e) { toast('تعذر النسخ'); } };
  var ok = root.querySelector('#rkok'), dn = root.querySelector('#rkdone');
  ok.onchange = function () { dn.disabled = !ok.checked; };
  dn.onclick = function () { root.innerHTML = ''; render(); };
}
function encEnable() {
  if (!ENCOK) { toast('هالمتصفح ما بيدعم التشفير'); return; }
  encPrecheck(encForm);
}
function encForm() {
  openForm({ title: 'تفعيل تشفير كل البيانات', ok: 'شفّر بياناتي',
    fields: [
      { k: 'p1', label: 'عبارة التشفير (8 خانات على الأقل، جملة طويلة أحسن)', type: 'password', hint: 'مهم: العبارة ما بتنحفظ بأي مكان. إذا نسيتها وضاع مفتاح الاسترجاع، بياناتك ما بتنفتح أبدا ولا حدا بيقدر يساعدك، ولا حتى أنا.' },
      { k: 'p2', label: 'أعد كتابة العبارة', type: 'password' },
      { k: 'ack', label: 'فهمت إنو نسيان العبارة مع ضياع مفتاح الاسترجاع بيعني ضياع البيانات', type: 'check', value: false }],
    validate: function (v) { return v.p1.length < 8 ? 'العبارة لازم 8 خانات على الأقل' : v.p1 !== v.p2 ? 'العبارتين مو متطابقتين' : !v.ack ? 'لازم تأكد إنك فهمت التحذير' : ''; },
    onSave: function (v) { encSetup(v.p1); } });
}
function encSetup(pass) {
  toast('عم أشفّر بياناتك، لحظة…');
  var snap = JSON.parse(JSON.stringify(S)), old = localStorage.getItem(KEY), code = randCode(24), raw = rbytes(32), wp, wr, key;
  return wrapRaw(raw, pass, 600000).then(function (w) { wp = w; return wrapRaw(raw, code, 100000); }).then(function (w) {
    wr = w; return dekKey(raw);
  }).then(function (k) {
    key = k; ENC.raw = raw; ENC.key = k; ENC.wraps = { p: wp, r: wr };
    return encPack(snap);
  }).then(function (env) {
    /* verify: open it again from the passphrase alone and compare */
    return unwrapRaw(wp, pass).then(dekKey).then(function (k2) { return envDecrypt(JSON.parse(env), k2); }).then(function (back) {
      if (stable(back) !== stable(snap)) throw new Error('verify');
      download('hesabati-backup-before-encryption-' + today() + '.json', JSON.stringify(snap, null, 1), 'application/json');
      localStorage.setItem(KEY, env);
      return envDecrypt(JSON.parse(localStorage.getItem(KEY)), key);
    });
  }).then(function (rb) {
    if (stable(rb) !== stable(snap)) throw new Error('verify2');
    ENC.on = true; try { localStorage.removeItem(LKEY); } catch (e) {}
    return convertSafety(true);
  }).then(function () {
    fsQueue(); if (DST.cid && DST.on && DR.ready) driveQueue();
    recoveryScreen(code, 'حفظ مفتاح الاسترجاع', 'نزّلنا نسخة غير مشفّرة من بياناتك قبل التشفير (hesabati-backup-before-encryption). احفظها بمكان آمن، أو احذفها بعد ما تتأكد إنو كل شي زابط، لأنها مقروءة لأي حدا.');
  }).catch(function () {
    ENC.on = false; ENC.key = null; ENC.raw = null; ENC.wraps = null;
    if (old !== null) try { localStorage.setItem(KEY, old); } catch (e) {}
    toast('فشل التشفير. بياناتك ما تغيّرت.');
  });
}
function encChangePass(forced) {
  openForm({ title: forced ? 'اختار عبارة تشفير جديدة' : 'تغيير عبارة التشفير', ok: 'حفظ',
    fields: (forced ? [] : [{ k: 'cur', label: 'العبارة الحالية', type: 'password' }]).concat([{ k: 'p1', label: 'العبارة الجديدة (8 خانات على الأقل)', type: 'password' }, { k: 'p2', label: 'أعد كتابتها', type: 'password' }]),
    validate: function (v) { return v.p1.length < 8 ? 'العبارة لازم 8 خانات على الأقل' : v.p1 !== v.p2 ? 'العبارتين مو متطابقتين' : ''; },
    onSave: function (v) {
      var chk = forced ? Promise.resolve() : unwrapRaw(ENC.wraps.p, v.cur);
      chk.then(function () { return wrapRaw(ENC.raw, v.p1, 600000); }).then(function (w) { ENC.wraps = { p: w, r: ENC.wraps.r }; persistLocal(); fsQueue(); driveQueue(); toast('تغيّرت العبارة'); }, function () { toast('العبارة الحالية غلط'); });
    }, onCancel: function () { if (forced) setTimeout(function () { encChangePass(true); }, 50); } });
}
function encNewRec() {
  openForm({ title: 'مفتاح استرجاع جديد', ok: 'أنشئ', fields: [{ k: 'cur', label: 'اكتب عبارة التشفير للتأكيد', type: 'password' }],
    onSave: function (v) {
      var code = randCode(24);
      unwrapRaw(ENC.wraps.p, v.cur).then(function () { return wrapRaw(ENC.raw, code, 100000); }).then(function (w) { ENC.wraps = { p: ENC.wraps.p, r: w }; persistLocal(); fsQueue(); driveQueue(); recoveryScreen(code, 'مفتاح الاسترجاع الجديد', 'المفتاح القديم ما عاد يفتح البيانات الجديدة.'); }, function () { toast('العبارة غلط'); });
    } });
}
function encDisable() {
  openForm({ title: 'إلغاء التشفير', ok: 'إلغاء التشفير', fields: [{ k: 'cur', label: 'اكتب عبارة التشفير', type: 'password', hint: 'بتصير بياناتك (بالمتصفح وبغوغل درايف وبالملف) غير مشفّرة.' }],
    onSave: function (v) {
      unwrapRaw(ENC.wraps.p, v.cur).then(function () { return ENC.chain; }).then(function () { return convertSafety(false); }).then(function () {
        ENC.on = false; persistLocal(); fsQueue(); driveQueue(); render(); toast('انلغى التشفير');
      }, function () { toast('العبارة غلط'); });
    } });
}
function convertSafety(toEnc) {
  var l = safeList(), out = [];
  return l.reduce(function (p, x) {
    return p.then(function () {
      if (toEnc && x.data) return encPack(x.data).then(function (e) { out.push({ at: x.at, tag: x.tag, enc: e }); });
      if (!toEnc && x.enc) return decryptAny(x.enc).then(function (d) { if (d) out.push({ at: x.at, tag: x.tag, data: d }); });
      out.push(x);
    });
  }, Promise.resolve()).then(function () { try { localStorage.setItem(SAFEKEY, JSON.stringify(out)); } catch (e) {} });
}
function encSection() {
  var h = '<h2 class="h">تشفير البيانات</h2><div class="card">';
  if (!ENCOK) return h + '<div class="sub">هالمتصفح ما بيدعم التشفير (لازم https أو localhost أو متصفح حديث).</div></div>';
  if (ENC.on) {
    h += '<div class="sub">🔐 <b>بياناتك مشفّرة</b> (AES-256) بالمتصفح، وبغوغل درايف، وبملف الحفظ، وبنسخ الأمان والنسخ الاحتياطية. بيتطلب عبارة التشفير كل ما تفتح التطبيق. ما بتنحفظ العبارة بأي مكان.</div><div class="actions"><button class="btn sm" data-act="lockNow">قفل هلق</button><button class="btn sm" data-act="encpass">غيّر العبارة</button><button class="btn sm" data-act="encrec">مفتاح استرجاع جديد</button><button class="btn sm" data-act="encplain">نزّل نسخة غير مشفّرة</button><button class="btn sm danger" data-act="encoff">إلغاء التشفير</button></div>';
  } else {
    h += '<div class="sub">شفّر كل بياناتك بعبارة بتختارها. بتتشفر البيانات بالمتصفح وبغوغل درايف وبملف الحفظ والنسخ الاحتياطية. بنحفظ نسخة غير مشفرة تلقائيا قبل البدء، وبنتأكد إنو الفك زابط قبل ما نبدّل.</div><div class="actions"><button class="btn sm primary" data-act="encon">فعّل التشفير</button></div>';
  }
  h += '<div class="sub"><b>تحذير:</b> إذا نسيت العبارة وضاع مفتاح الاسترجاع، ما في أي طريقة لاسترجاع البيانات. الأشياء اللي ما بتتشفر: ملف CSV والتقرير المطبوع واللي بتصدّره بإيدك كنص، وإعدادات الألوان وغوغل Client ID. وبما إنو Claude Code ما بيقدر يقرأ ملف مشفّر، استعمل "نزّل نسخة غير مشفّرة" لما تحتاجه (واحذفها بعدين).</div></div>';
  return h;
}
/* ---------- Google Drive sync (drive.appdata only) ---------- */
var DKEY = 'hesabati-drive', DNAME = 'hesabati-data.json', DSCOPE = 'https://www.googleapis.com/auth/drive.appdata';
var DST = (function () { try { return JSON.parse(localStorage.getItem(DKEY)) || {}; } catch (e) { return {}; } })();
/* DST: { cid, on, fileId, mod, hash } kept outside the data file on purpose */
var DR = { status: DST.cid && DST.on ? 'signedout' : (DST.cid ? 'off' : 'nocid'), last: '', err: '', token: '', exp: 0, ready: false, tc: null, busy: Promise.resolve(), again: false, log: [], remote: null, lastErr: '', email: '' };
(function () { /* setup link: ?cid=<client id>[&email=<gmail>] only prefills the Google settings (a client id is not secret) */
  try { var q = new URLSearchParams(location.search), c = (q.get('cid') || '').trim();
    if (/^[\w.-]+\.apps\.googleusercontent\.com$/.test(c) && !DST.cid) { DST.cid = c; var em = (q.get('email') || '').trim(); if (/^[^@\s]+@[^@\s]+$/.test(em)) DST.hint = em; DR.status = 'off'; try { localStorage.setItem(DKEY, JSON.stringify(DST)); } catch (e2) {} }
  } catch (e) {}
})();
function dlog(m) { DR.log.push(new Date().toTimeString().slice(0, 8) + ' ' + m); if (DR.log.length > 14) DR.log.shift(); var e = document.getElementById('drvdiag'); if (e) e.innerHTML = diagHtml(); }
function inAppBrowser() { var ua = navigator.userAgent || ''; return /FBAN|FBAV|Instagram|Line\/|MicroMessenger|Snapchat|TikTok|Telegram|WhatsApp|; wv\)/i.test(ua) || (/(iPhone|iPad|iPod)/.test(ua) && /AppleWebKit/.test(ua) && !/Safari\//.test(ua)); }
function diagHtml() {
  var r = DR.remote, row = function (k, v, bad) { return '<div class="drow"><span>' + k + '</span><b' + (bad ? ' style="color:var(--amber)"' : '') + '><bdi>' + esc(v) + '</bdi></b></div>'; };
  var tokOk = DR.token && Date.now() < DR.exp;
  return row('العنوان', location.origin, location.protocol === 'file:') +
    row('Client ID', DST.cid ? DST.cid.slice(0, 10) + '…' + DST.cid.slice(-26, -20) : 'فاضي', !DST.cid) +
    (inAppBrowser() ? row('المتصفح', 'داخل تطبيق (غوغل بتمنع الدخول من هون): افتح الرابط بـ Chrome أو Safari', true) : row('المتصفح', 'عادي')) +
    row('غوغل', tokOk ? 'متصل (الإذن ساري لحد ' + new Date(DR.exp).toTimeString().slice(0, 5) + ')' : (DST.on ? 'موافق سابقا، بدو إذن جديد' : 'ما اتصلت'), !tokOk) +
    row('إيميل الحساب', DR.email || 'غير معروف (اضغط افحص)') +
    row('ملف السحابة', r ? (r.found ? 'موجود، آخر تعديل ' + r.mod : 'ما لقيت ملف بمجلد التطبيق') : 'لسا ما فحصت', r && !r.found) +
    row('الملف مشفّر؟', r && r.found ? (r.enc ? 'نعم' : 'لا (غير مشفّر)') : '-', r && r.found && !r.enc && ENC.on) +
    row('هالجهاز مشفّر؟', ENC.on ? 'نعم' : 'لا') +
    row('آخر خطأ', DR.lastErr || DR.err || 'ما في') +
    '<div class="dlog" dir="ltr">' + DR.log.map(esc).join('<br>') + '</div>';
}
function driveDiagRun() {
  if (!DST.cid) { toast('اكتب الـ Client ID أول'); return; }
  dlog('diagnostic start'); var e = document.getElementById('drvdiag'); if (e) e.innerHTML = diagHtml();
  driveToken(true).then(function () {
    return dfetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)').then(function (r) { return r.json(); }).then(function (j) { DR.email = (j.user && j.user.emailAddress) || ''; dlog('account ' + (DR.email || 'unknown')); }, function (er) { dlog('about failed ' + String(er.message).slice(0, 80)); });
  }).then(function () { return driveFind(); }).then(function (f) {
    if (!f) { DR.remote = { found: false }; return; }
    return driveDownload(f.id).then(function (txt) { DR.remote = { found: true, id: f.id, mod: f.modifiedTime, enc: isEnv(txt) }; dlog('cloud file ' + (DR.remote.enc ? 'encrypted' : 'PLAIN') + ', ' + txt.length + ' bytes'); });
  }).catch(function (er) { DR.lastErr = String(er && er.message || er); dlog('diag error ' + DR.lastErr.slice(0, 120)); }).then(function () { var e2 = document.getElementById('drvdiag'); if (e2) e2.innerHTML = diagHtml(); });
}
function dstSave() { try { localStorage.setItem(DKEY, JSON.stringify(DST)); } catch (e) {} }
function dhash(d) { var s = stable(d), h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h + ':' + s.length; }
function dIsEmpty(l) { return !l.tx.length && !l.jobs.length && !l.wexp.length && !(l.saves || []).length && !(l.rec || []).length && !(l.debts || []).length && !Object.keys(l.rates).length; }
var DLABEL = { nocid: 'غير مفعّل', off: 'غير متصل', signedout: 'اضغط للاتصال', connecting: 'عم يتصل…', syncing: 'عم يزامن…', ok: 'متزامن', error: 'خطأ بالمزامنة', offline: 'ما في إنترنت', conflict: 'بانتظار قرارك' };
function driveSet(st, err) {
  DR.status = st; DR.err = err || '';
  if (st === 'ok') DR.last = new Date().toTimeString().slice(0, 5);
  var t = DLABEL[st] || st, e1 = document.getElementById('drvpill'), e2 = document.getElementById('drvstat');
  if (e1) { e1.textContent = '☁ ' + t; e1.className = 'ratepill drv-' + st; }
  if (e2) e2.innerHTML = esc(t) + (DR.last && st === 'ok' ? ' · آخر مزامنة <bdi>' + DR.last + '</bdi>' : '') + (DR.err ? '<br><small>' + esc(DR.err) + '</small>' : '');
}
function drivePill() {
  if (!DST.cid) return '';
  return '<button class="ratepill drv-' + DR.status + '" id="drvpill" data-act="drvpill">☁ ' + (DLABEL[DR.status] || '') + '</button>';
}
function loadGIS() {
  return new Promise(function (res, rej) {
    if (window.google && google.accounts && google.accounts.oauth2) return res();
    var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = function () { res(); }; s.onerror = function () { rej(new Error('offline')); };
    document.head.appendChild(s);
  });
}
var TOKKEY = 'hesabati-drive-tok';
function tokLoad() { if (DR.token) return; try { var t = JSON.parse(localStorage.getItem(TOKKEY)); if (t && t.cid === DST.cid && t.exp > Date.now() + 120000) { DR.token = t.token; DR.exp = t.exp; } } catch (e) {} }
function tokSave() { try { localStorage.setItem(TOKKEY, JSON.stringify({ token: DR.token, exp: DR.exp, cid: DST.cid })); } catch (e) {} }
function tokClear() { DR.token = ''; DR.exp = 0; try { localStorage.removeItem(TOKKEY); } catch (e) {} }
var drvRefT = null, gestureArmed = false;
/* A browser only lets a popup open from a real click or key press. If the silent attempt is blocked we retry on the user's next interaction anywhere in the app. */
function armGesture() {
  if (gestureArmed || !DST.cid || !DST.on) return; gestureArmed = true;
  var h = function () { document.removeEventListener('pointerdown', h, true); document.removeEventListener('keydown', h, true); gestureArmed = false; if (DR.status !== 'ok' || !(DR.token && Date.now() < DR.exp - 60000)) driveSyncNow(true); };
  document.addEventListener('pointerdown', h, true); document.addEventListener('keydown', h, true);
}
function scheduleRefresh() {
  clearTimeout(drvRefT); if (!DR.exp) return;
  drvRefT = setTimeout(function () { if (ENC.locked || !DST.on) return; tokClear(); driveToken(false).then(function () { if (DR.status !== 'conflict') driveSyncNow(false); }, function () { armGesture(); }); }, Math.max(30000, DR.exp - Date.now() - 300000));
}
function driveToken(interactive) {
  tokLoad();
  if (DR.token && Date.now() < DR.exp - 60000) return Promise.resolve(DR.token);
  if (location.protocol === 'file:') return Promise.reject(new Error('origin'));
  return loadGIS().then(function () {
    return new Promise(function (res, rej) {
      DR.tc = google.accounts.oauth2.initTokenClient({
        client_id: DST.cid, scope: DSCOPE,
        callback: function (r) {
          if (r && r.access_token) { dlog('token ok'); DR.token = r.access_token; DR.exp = Date.now() + (r.expires_in || 3600) * 1000; DST.on = true; dstSave(); tokSave(); scheduleRefresh(); res(DR.token); }
          else { dlog('token error ' + ((r && (r.error_description || r.error)) || 'denied')); rej(new Error((r && (r.error_description || r.error)) || 'denied')); }
        },
        error_callback: function (e) { dlog('popup error ' + ((e && e.type) || '?')); rej(new Error((e && e.type) || 'popup')); }
      });
      DR.tc.requestAccessToken(DST.hint ? { prompt: DST.on ? '' : 'consent', login_hint: DST.hint } : { prompt: DST.on ? '' : 'consent' });
    });
  });
}
function dfetch(url, opt, retried) {
  opt = opt || {}; opt.headers = opt.headers || {};
  return driveToken(false).then(function (tk) {
    opt.headers.Authorization = 'Bearer ' + tk;
    return fetch(url, opt);
  }).then(function (r) {
    if (r.status === 401 && !retried) { tokClear(); return dfetch(url, opt, true); }
    if (!r.ok) return r.text().then(function (t) { var e = new Error('HTTP ' + r.status + ' ' + t.slice(0, 160)); e.status = r.status; throw e; });
    return r;
  });
}
function driveFind() {
  return dfetch('https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=' + encodeURIComponent("name='" + DNAME + "'") + '&fields=files(id,modifiedTime)&pageSize=1').then(function (r) { return r.json(); }).then(function (j) { var f = (j.files || [])[0] || null; dlog(f ? 'file found ' + f.id + ' ' + f.modifiedTime : 'no file in appDataFolder'); return f; });
}
function driveDownload(id) { return dfetch('https://www.googleapis.com/drive/v3/files/' + id + '?alt=media').then(function (r) { return r.text(); }); }
function driveUpload(id) {
  var h = dhash(S);
  return packData(S).then(function (body) {
  var p;
  if (id) p = dfetch('https://www.googleapis.com/upload/drive/v3/files/' + id + '?uploadType=media&fields=id,modifiedTime', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: body });
  else {
    var bd = '----hesabati' + Date.now();
    var multi = '--' + bd + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify({ name: DNAME, parents: ['appDataFolder'] }) + '\r\n--' + bd + '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + bd + '--';
    p = dfetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + bd }, body: multi });
  }
  return p.then(function (r) { return r.json(); }).then(function (j) { DST.fileId = j.id; DST.mod = j.modifiedTime; DST.hash = h; DST.enc = !!(ENC.on && ENC.key); dstSave(); dlog('uploaded ' + (DST.enc ? 'encrypted' : 'plain')); });
  });
}
function driveAdopt(d, f) { if (ENC.on) setTimeout(function () { driveSyncNow(false); }, 800); FS.note = true; S = d; persistLocal(); DST.fileId = f.id; DST.mod = f.modifiedTime; DST.hash = dhash(d); dstSave(); runRec(); fsQueue(); render(); }
/* one reconcile pass: decides upload / adopt / ask. Never overwrites a different copy silently. */
function driveReconcile() {
  return driveFind().then(function (f) {
    if (!f) { DR.remote = { found: false }; return driveUpload(null); }
    var lh = dhash(S);
    if (f.modifiedTime === DST.mod && f.id === DST.fileId) { return lh !== DST.hash ? driveUpload(f.id) : null; }
    return driveDownload(f.id).then(function (txt) {
      var info = {}; DST.enc = isEnv(txt); DR.remote = { found: true, id: f.id, mod: f.modifiedTime, enc: DST.enc }; dlog('remote file ' + (DST.enc ? 'encrypted' : 'plain'));
      return decryptAny(txt, info).then(function (d) {
      if (!d) throw new Error(info.cancel ? 'ملف درايف مشفّر ولازم عبارة التشفير لفتحه' : 'ملف غوغل درايف مو بصيغة التطبيق أو العبارة غلط');
      return ((info.raw && (!ENC.on || !sameRaw(ENC.raw, info.raw))) ? encAdopt(info.raw, info.wraps) : Promise.resolve()).then(function () {
      var rh = dhash(d);
      if (rh === lh) { DST.fileId = f.id; DST.mod = f.modifiedTime; DST.hash = rh; dstSave(); return null; }
      if (DST.hash && rh === DST.hash) { DST.mod = f.modifiedTime; dstSave(); return driveUpload(f.id); }   /* only I changed */
      if (dIsEmpty(S) || (DST.hash && lh === DST.hash)) { driveAdopt(d, f); toast('رجعت بياناتك من غوغل درايف'); return null; } /* only the cloud changed */
      /* both changed (or first connect with data on both sides) */
      driveSet('conflict');
      return new Promise(function (res) {
        choiceBox('بياناتك بغوغل درايف غير بيانات هالجهاز',
          'بغوغل درايف: ' + countsLine(d) + '. بهالجهاز: ' + countsLine(S) + '. الأفضل تدمجهم. قبل أي اختيار بتنحفظ نسخة أمان من اللي رح ينشال (آخر نسختين بس، بالإعدادات).',
          [
            { label: 'دمج الاثنين (مفضّل)', cls: 'primary', fn: function () { downloadSnapshot(d, 'drive-before-merge'); downloadSnapshot(S, 'device-before-merge'); var m = mergeData(d, S); FS.note = true; S = m; persistLocal(); runRec(); fsQueue(); driveUpload(f.id).then(function () { driveSet('ok'); toast('تم الدمج والمزامنة'); render(); }, function (e) { driveFail(e); }); res(); } },
            { label: 'استخدم نسخة درايف', cls: '', fn: function () { downloadSnapshot(S, 'device-discarded'); driveAdopt(d, f); driveSet('ok'); res(); } },
            { label: 'استخدم نسخة الجهاز', cls: 'danger', fn: function () { downloadSnapshot(d, 'drive-discarded'); driveUpload(f.id).then(function () { driveSet('ok'); }, driveFail); res(); } },
            { label: 'قرر لاحقا (ما يتغير شي)', cls: 'ghost', fn: function () { DR.ready = false; driveSet('signedout', 'القرار معلّق. دوس زامن لما تصير جاهز.'); res(); } }
          ]);
      });
      });
      });
    });
  });
}
function driveFail(e) {
  var m = String(e && e.message || e); DR.lastErr = m; dlog('FAIL ' + m.slice(0, 140));
  if (/origin/.test(m)) driveSet('error', 'غوغل ما بيشتغل من ملف مفتوح بالدبل كليك. شغّل التطبيق من العنوان المحلي أو من رابط https (شوف الشرح).');
  else if (/offline|Failed to fetch|NetworkError/i.test(m)) driveSet('offline', 'التغييرات محفوظة هون وبتنرفع لما يرجع الإنترنت.');
  else if (/popup|denied|access_denied|immediate|interaction|user_logged_out/i.test(m)) { driveSet('signedout', 'المتصفح منع الاتصال التلقائي. اضغط أي مكان بالتطبيق أو دوس زر الاتصال.'); armGesture(); }
  else driveSet('error', m);
}
function driveSyncNow(interactive) {
  if (!DST.cid || ENC.locked) return Promise.resolve();
  DR.busy = DR.busy.then(function () {
    if (DR.status === 'conflict') return;
    driveSet(interactive ? 'connecting' : 'syncing');
    return driveToken(!!interactive).then(function () { driveSet('syncing'); DR.ready = true; return driveReconcile(); }).then(function () { if (ENC.on && ENC.key && DST.fileId && DST.enc !== true && DR.status !== 'conflict') { dlog('cloud copy not encrypted: re-uploading encrypted'); return driveUpload(DST.fileId); } }).then(function () { if (DR.status !== 'conflict' && DR.status !== 'error') driveSet(DR.ready ? 'ok' : 'signedout'); }).catch(driveFail);
  });
  return DR.busy;
}
var drvTimer = null;
function driveQueue() {
  if (!DST.cid || !DST.on || !DR.ready || ENC.locked) return;
  clearTimeout(drvTimer);
  drvTimer = setTimeout(function () { driveSyncNow(false); }, 3000);
}
function driveInit() {
  if (!DST.cid || !DST.on) return;
  tokLoad(); if (DR.token) scheduleRefresh(); setTimeout(function () { driveSyncNow(false); }, 600);   /* silent re-sign-in; if the browser blocks the popup, the next click retries */
  document.addEventListener('visibilitychange', function () { if (!document.hidden && DR.ready) driveSyncNow(false); });
  window.addEventListener('focus', function () { if (DR.ready) driveSyncNow(false); });
  window.addEventListener('online', function () { if (DR.ready) driveSyncNow(false); });
}
function driveSection() {
  var onFile = location.protocol === 'file:';
  var h = '<h2 class="h">حسابك على غوغل (نسخة دائمة بغوغل درايف)</h2><div class="card">';
  h += '<div class="sub">بتتخزن بياناتك بمساحة خاصة بالتطبيق بحسابك على غوغل درايف (ما بتظهر بين ملفاتك، ولا بيقدر التطبيق يقرأ أي ملف تاني). تسجّل دخول من أي جهاز وبترجع بياناتك. الصلاحية الوحيدة: drive.appdata.</div>';
  if (onFile) h += '<div class="banner" style="margin-top:10px"><span>أنت فاتح التطبيق بالدبل كليك (file://) وغوغل ما بيسمح بتسجيل الدخول من هيك. شغّل التطبيق من العنوان المحلي <bdi>http://localhost:8765</bdi> (ملف التشغيل بالمجلد) أو من رابط https. الشرح بملف <b>إعداد_غوغل.txt</b>.</span></div>';
  h += '<div class="field"><label for="drvcid">Client ID (من Google Cloud)</label><input id="drvcid" dir="ltr" placeholder="xxxxxxxx.apps.googleusercontent.com" value="' + esc(DST.cid || '') + '"></div>';
  h += '<div class="field"><label for="drvhint">إيميل غوغل (اختياري، بيسرّع الدخول التلقائي)</label><input id="drvhint" dir="ltr" type="email" placeholder="you@gmail.com" value="' + esc(DST.hint || '') + '"></div>';
  if (DST.cid && !onFile) h += '<div class="field"><label for="drvlink">رابط إعداد جهاز تاني (بيعبّي الـ Client ID لحاله، مو سر)</label><input id="drvlink" dir="ltr" readonly value="' + esc(location.origin + location.pathname + '?cid=' + DST.cid) + '" onclick="this.select()"></div>';
  h += '<div class="actions"><button class="btn sm" data-act="drvsavecid">احفظ</button>';
  if (DST.cid) h += '<button class="btn sm primary" data-act="drvconnect">' + (DST.on ? 'زامن هلق' : 'سجّل دخول بغوغل واتصل') + '</button>';
  if (DST.on) h += '<button class="btn sm danger" data-act="drvoff">افصل الاتصال</button>';
  h += '</div>';
  if (DST.cid) h += '<div class="sub">الحالة: <b id="drvstat">' + esc(DLABEL[DR.status] || '') + (DR.last && DR.status === 'ok' ? ' · آخر مزامنة <bdi>' + DR.last + '</bdi>' : '') + (DR.err ? '<br><small>' + esc(DR.err) + '</small>' : '') + '</b></div>';
  if (DST.cid) h += '<div class="actions"><button class="btn sm" data-act="drvdiag">افحص الاتصال</button></div><div class="diag" id="drvdiag">' + diagHtml() + '</div>';
  h += '<div class="sub">الاتصال التلقائي: بعد ما توافق مرة، التطبيق بيحاول يرجع يتصل لحاله كل ما تفتحه وبيجدّد الإذن قبل ما ينتهي. بدون سيرفر، غوغل ما بتعطي إذن دائم، فإذا المتصفح منع النافذة التلقائية بيكفي تضغط أي مكان بالتطبيق مرة. الإذن المؤقت (ساعة) محفوظ بهالمتصفح.</div>';
  h += '<div class="sub">كل تغيير بيترفع تلقائيا بعد ثواني. إذا اختلفت نسختين (جهازين) بسألك قبل ما يتغير شي وبتنحفظ نسخة أمان (آخر نسختين بس). الـ Client ID محفوظ بهالجهاز بس، مو بملف البيانات.</div></div>';
  return h;
}

/* ---------- first run on a new device ---------- */
var WKEY = 'hesabati-welcome';
function welcomeNeeded() {
  if (ENC.locked || ENC.on) return false;
  try { if (localStorage.getItem(WKEY) || DST.on) return false; } catch (e) {}
  return dIsEmpty(S);
}
function closeWelcome() { var w = document.getElementById('welcome'); if (w) w.remove(); try { localStorage.setItem(WKEY, '1'); } catch (e) {} render(); }
function showWelcome() {
  if (!welcomeNeeded() || document.getElementById('welcome')) return;
  var w = document.createElement('div'); w.id = 'welcome';
  w.innerHTML = '<div class="wbox"><h1>حساباتي<span class="spark"></span></h1><p class="sub">أهلا. هاد أول فتح على هالجهاز.</p>' + (inAppBrowser() ? '<div class="banner"><span>شكلك فاتح الرابط من داخل تطبيق (تيليغرام/واتساب/…). غوغل بتمنع تسجيل الدخول من هيك. دوس على ⋯ واختار "افتح بالمتصفح" (Chrome أو Safari).</span></div>' : '') +
    '<div class="card"><h3>عندي حساباتي على جهاز تاني</h3><p class="sub">اربط حساب غوغل تبعك وبترجع بياناتك. إذا كانت مشفّرة بنسألك عن عبارة التشفير القديمة (ما تعمل تشفير جديد).</p>' +
    '<div class="field"><label for="wcid">Client ID (نفسه تبع الجهاز التاني)</label><input id="wcid" dir="ltr" placeholder="xxxx.apps.googleusercontent.com" value="' + esc(DST.cid || '') + '"></div>' +
    '<div class="field"><label for="whint">إيميل غوغل (اختياري)</label><input id="whint" dir="ltr" type="email" value="' + esc(DST.hint || '') + '"></div>' +
    '<div class="actions"><button class="btn primary" id="wconnect">اتصل بغوغل واسترجع بياناتي</button><button class="btn" id="wimport">استورد ملف نسخة احتياطية</button></div><input type="file" id="wfile" accept=".json,application/json" hidden><div id="wmsg" class="sub" style="color:var(--amber)"></div></div>' +
    '<div class="card"><h3>أنا جديد</h3><p class="sub">ابدأ بدون بيانات. بتقدر تفعّل غوغل والتشفير بعدين من الإعدادات.</p><div class="actions"><button class="btn" id="wnew">ابدأ جديد</button></div></div></div>';
  document.body.appendChild(w);
  var msg = function (t) { w.querySelector('#wmsg').textContent = t || ''; };
  w.querySelector('#wnew').onclick = closeWelcome;
  w.querySelector('#wconnect').onclick = function () {
    var c = w.querySelector('#wcid').value.trim(), hn = w.querySelector('#whint').value.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(c)) { msg('الـ Client ID لازم ينتهي بـ apps.googleusercontent.com'); return; }
    if (location.protocol === 'file:') { msg('غوغل ما بيشتغل من ملف مفتوح بالدبل كليك. افتح التطبيق من رابط https أو localhost.'); return; }
    if (c !== DST.cid) { DST.cid = c; DST.on = false; DST.fileId = ''; DST.mod = ''; DST.hash = ''; tokClear(); }
    DST.hint = hn; dstSave(); msg('عم أتصل…');
    driveSyncNow(true).then(function () {
      if (DR.status === 'ok' && DST.on) { closeWelcome(); toast('تم الاتصال'); }
      else msg(DR.err || 'ما تم الاتصال. جرّب مرة تانية.');
    });
  };
  w.querySelector('#wimport').onclick = function () { w.querySelector('#wfile').click(); };
  w.querySelector('#wfile').onchange = function () {
    var f = this.files[0]; if (!f) return; var rd = new FileReader();
    rd.onload = function () {
      var info = {};
      decryptAny(rd.result, info).then(function (d) {
        if (!d) { msg('الملف مو نسخة صالحة (أو العبارة غلط).'); return; }
        var b = blank(); for (var k in b) if (!(k in d)) d[k] = b[k];
        var go = (info.raw ? encAdopt(info.raw, info.wraps) : Promise.resolve()).then(function () { S = d; save(); closeWelcome(); toast('تم الاسترجاع'); });
        return go;
      });
    }; rd.readAsText(f);
  };
}
/* before enabling encryption: never overwrite an existing encrypted cloud copy by accident */
function encPrecheck(next) {
  var ask = function () {
    choiceBox('قبل ما تشفّر: عندك حساباتي على جهاز تاني؟',
      'التشفير الجديد بيعمل مفتاح وعبارة جديدة. إذا بياناتك أصلا مشفّرة بغوغل درايف من جهاز تاني، الأفضل ترجّعها أول وتستعمل نفس العبارة، مو تبدأ تشفير جديد.',
      [{ label: 'اربط غوغل واسترجع أول', cls: 'primary', fn: function () { UI.view = 'set'; render(); toast('اكتب الـ Client ID ودوس اتصل'); } },
       { label: 'لا، جهاز جديد، كمّل التشفير', cls: '', fn: next }, { label: 'إلغاء', cls: 'ghost', fn: function () {} }]);
  };
  if (!(DST.cid && DST.on)) { if (dIsEmpty(S)) ask(); else next(); return; }
  driveToken(false).then(driveFind).then(function (f) {
    if (!f) return next();
    choiceBox('تحذير: في نسخة موجودة بغوغل درايف',
      'لقيت ملف بياناتك بغوغل درايف. إذا فعّلت تشفير جديد هلق، النسخة المحفوظة رح تنستبدل ونسخ الأجهزة التانية ما رح تنفتح بعبارتها القديمة. الأفضل تزامن أول (بيسألك عن عبارتك القديمة إذا كانت مشفّرة وبيتبنّى مفتاحها).',
      [{ label: 'زامن مع درايف أول (مفضّل)', cls: 'primary', fn: function () { driveSyncNow(true); } },
       { label: 'كمّل وشفّر بمفتاح جديد (بيستبدل درايف)', cls: 'danger', fn: next }, { label: 'إلغاء', cls: 'ghost', fn: function () {} }]);
  }).catch(function () { ask(); });
}
/* ---------- theme ---------- */
var PRESETS = [['أخضر', '#5fd6b8', '#7da4ff'], ['بنفسجي', '#a58bff', '#ff8bd1'], ['أزرق', '#5aa9ff', '#5fe0d0'], ['برتقالي', '#ffa04d', '#ff6b8b'], ['وردي', '#ff7eb6', '#b48bff']];
function themeOf() { var t = (S.settings && S.settings.theme) || {}; if (!t.mode) { try { t = JSON.parse(localStorage.getItem('hesabati-theme')) || {}; } catch (e) { t = {}; } } return { mode: t.mode === 'light' ? 'light' : 'dark', a1: cleanHex(t.a1) || '#5fd6b8', a2: cleanHex(t.a2) || '#7da4ff' }; }
function lum(hex) { var n = parseInt(hex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255; return (0.299 * r + 0.587 * g + 0.114 * b) / 255; }
function applyTheme() {
  var t = themeOf(), r = document.documentElement;
  r.setAttribute('data-theme', t.mode); r.style.setProperty('--a1', t.a1); r.style.setProperty('--a2', t.a2);
  r.style.setProperty('--onacc', (lum(t.a1) + lum(t.a2)) / 2 > 0.55 ? '#10101a' : '#ffffff');
}
function setTheme(p, persist) {
  var t = themeOf(); for (var k in p) t[k] = p[k];
  S.settings.theme = t; try { localStorage.setItem('hesabati-theme', JSON.stringify(t)); } catch (e) {}
  applyTheme(); if (persist) save();
}
/* ---------- local lock (PIN) ---------- */
var LKEY = 'hesabati-lock', unlocked = false;
function lockInfo() { try { return JSON.parse(localStorage.getItem(LKEY)); } catch (e) { return null; } }
function hashStr(str, salt) {
  var data = salt + '|' + str;
  if (window.crypto && crypto.subtle && window.TextEncoder) return crypto.subtle.digest('SHA-256', new TextEncoder().encode(data)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); });
  var h = 5381; for (var i = 0; i < data.length; i++) h = ((h << 5) + h + data.charCodeAt(i)) | 0; return Promise.resolve('f' + (h >>> 0).toString(16));
}
function randCode(n) { var a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', o = ''; var u = new Uint32Array(n); (window.crypto || {}).getRandomValues ? crypto.getRandomValues(u) : u.forEach(function (_, i) { u[i] = Math.random() * 4e9; }); for (var i = 0; i < n; i++) o += a[u[i] % a.length]; return o.replace(/(.{4})(?=.)/g, '$1-'); }
function showLock() {
  var el = document.getElementById('lock'), L = lockInfo();
  if (!L || unlocked) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'lock'; document.body.appendChild(el); }
  el.innerHTML = '<form class="lockbox"><h1>حساباتي<span class="spark"></span></h1><p class="sub">اكتب الرمز لتفتح التطبيق</p><div class="field"><input id="lpin" type="password" inputmode="numeric" autocomplete="off" aria-label="الرمز"></div><div class="actions" style="justify-content:center"><button class="btn primary" type="submit">فتح</button><button class="btn ghost" type="button" id="lforgot">نسيت الرمز</button></div><p class="sub" id="lmsg"></p><p class="sub" style="font-size:12px">هذا قفل محلي بس لإخفاء الشاشة. ما بيشفّر ملف البيانات.</p></form>';
  var pin = el.querySelector('#lpin'); pin.focus();
  el.querySelector('form').onsubmit = function (e) { e.preventDefault(); hashStr(pin.value, L.salt).then(function (h) { if (h === L.hash) { unlocked = true; showLock(); render(); } else { el.querySelector('#lmsg').textContent = 'الرمز غلط'; pin.value = ''; } }); };
  el.querySelector('#lforgot').onclick = function () {
    var root = document.getElementById('modal-root'); root.innerHTML = '';
    var box = document.createElement('div'); box.className = 'ov'; box.style.zIndex = 200;
    box.innerHTML = '<form class="modal"><h3>نسيت الرمز</h3><p class="sub">اكتب كود الاسترجاع يلي انعطاك لما فعّلت القفل. بيتشال القفل وبياناتك ما بتتأثر.</p><div class="field"><label for="rcode">كود الاسترجاع</label><input id="rcode" autocomplete="off" dir="ltr"></div><p class="sub" style="font-size:12px">إذا ضاع الكود كمان: امسح بيانات الموقع من إعدادات المتصفح (بيروح القفل، وبيروح ما هو محفوظ بالمتصفح بس). بياناتك بتضل بملف JSON اللي اخترته وبالنسخ الاحتياطية، وبترجعها بعد ما تختار الملف من جديد أو تسترجع نسخة.</p><div class="actions"><button class="btn primary" type="submit">إزالة القفل</button><button class="btn ghost" type="button" id="rcancel">إلغاء</button></div></form>';
    document.body.appendChild(box);
    box.querySelector('#rcancel').onclick = function () { box.remove(); };
    box.querySelector('form').onsubmit = function (e) { e.preventDefault(); hashStr(box.querySelector('#rcode').value.trim().toUpperCase(), L.salt + 'r').then(function (h) { if (h === L.rhash) { localStorage.removeItem(LKEY); unlocked = true; box.remove(); showLock(); render(); toast('انشال القفل. فعّله من جديد من الإعدادات'); } else toast('الكود غلط'); }); };
  };
}
function enableLock() {
  openForm({ title: 'تفعيل قفل التطبيق', fields: [{ k: 'p1', label: 'الرمز (4 أرقام أو أكثر)', type: 'password', inputmode: 'numeric' }, { k: 'p2', label: 'أعد كتابة الرمز', type: 'password', inputmode: 'numeric' }],
    validate: function (v) { return v.p1.length < 4 ? 'الرمز لازم 4 خانات على الأقل' : v.p1 !== v.p2 ? 'الرمزين مو متطابقين' : ''; },
    onSave: function (v) {
      var salt = randCode(8), code = randCode(12);
      hashStr(v.p1, salt).then(function (h) { return hashStr(code, salt + 'r').then(function (rh) { localStorage.setItem(LKEY, JSON.stringify({ salt: salt, hash: h, rhash: rh })); unlocked = true; render();
        choiceBox('كود الاسترجاع: ' + code, 'اكتبه على ورقة هلق. بيظهر مرة وحدة بس. إذا نسيت الرمز هو الطريقة لتشيل القفل. القفل محلي ولإخفاء الشاشة فقط: أي حدا بيفتح ملفات اللابتوب بيقدر يقرأ ملف البيانات، لأنه مو مشفّر.', [{ label: 'كتبته', cls: 'primary', fn: function () {} }]); }); });
    } });
}
function disableLock() {
  var L = lockInfo(); if (!L) return;
  openForm({ title: 'إزالة القفل', fields: [{ k: 'p', label: 'اكتب الرمز الحالي', type: 'password', inputmode: 'numeric' }], ok: 'إزالة',
    onSave: function (v) { hashStr(v.p, L.salt).then(function (h) { if (h === L.hash) { localStorage.removeItem(LKEY); render(); toast('انشال القفل'); } else toast('الرمز غلط'); }); } });
}
/* ---------- recurring ---------- */
function runRec() {
  var td = today(), ty = new Date().getFullYear(), tm = new Date().getMonth(), changed = false;
  S.rec.forEach(function (r) {
    if (!r.active) return;
    r.done = r.done || [];
    var sd = new Date(r.start + 'T12:00:00'), y = sd.getFullYear(), m = sd.getMonth(), guard = 0;
    while ((y < ty || (y === ty && m <= tm)) && guard++ < 600) {
      var ym = mkey(y, m), dim = new Date(y, m + 1, 0).getDate(), day = Math.min(r.day, dim), ds = ym + '-' + pad(day);
      if (ds >= r.start && ds <= td && (!r.end || ds <= r.end) && r.done.indexOf(ym) < 0) {
        r.done.push(ym);
        var id = 'r_' + r.id + '_' + ym;
        if (!find(S.tx, id)) S.tx.push({ id: id, type: r.type, title: r.title, amt: r.amt, cur: r.cur, date: ds, cat: r.cat || '', recId: r.id });
        changed = true;
      }
      m++; if (m > 11) { m = 0; y++; }
    }
  });
  if (changed) save();
  return changed;
}
/* ---------- UI state ---------- */
var now = new Date();
var UI = { f: { q: '', cat: '', cur: '', from: '', to: '', tag: '' }, openSave: '', view: 'dash', y: now.getFullYear(), m: now.getMonth(), txf: 'all', wtab: 'active', openJob: '', day: today(), wmode: 'month' };

/* ---------- aggregation ---------- */
function monthTx(y, m) { var k = mkey(y, m); return S.tx.filter(function (t) { return t.date.indexOf(k) === 0; }); }
function sumTx(list, type) {
  var u = 0, s = 0;
  list.forEach(function (t) { if (t.type === type) { u += toUSD(t.amt, t.cur, t.date); s += toSYP(t.amt, t.cur, t.date); } });
  return { usd: u, syp: s };
}
function balance() {
  var oU = S.settings.openUSD || 0, oS = S.settings.openSYP || 0, r = rateFor(today());
  var u = oU, s = oS, rawU = oU, rawS = oS;
  S.tx.forEach(function (t) {
    var sg = t.type === 'in' ? 1 : -1;
    u += sg * toUSD(t.amt, t.cur, t.date); s += sg * toSYP(t.amt, t.cur, t.date);
    if (t.cur === 'USD') rawU += sg * t.amt; else rawS += sg * t.amt;
  });
  if (oS && r) u += oS / r; if (oU && r) s += oU * r;
  return { usd: u, syp: s, rawU: rawU, rawS: rawS };
}

/* ---------- modal forms ---------- */
function openForm(o) {
  var root = document.getElementById('modal-root');
  var html = '<div class="ov"><form class="modal"><h3>' + esc(o.title) + '</h3>';
  o.fields.forEach(function (f) {
    var id = 'f_' + f.k, v = f.value == null ? '' : f.value;
    if (f.type === 'check') { html += '<div class="field check"><label><input type="checkbox" id="' + id + '"' + (v ? ' checked' : '') + '> ' + esc(f.label) + '</label></div>'; return; }
    html += '<div class="field"><label for="' + id + '">' + esc(f.label) + '</label>';
    if (f.type === 'select') {
      html += '<select id="' + id + '">' + f.options.map(function (op) { return '<option value="' + esc(op[0]) + '"' + (op[0] === v ? ' selected' : '') + '>' + esc(op[1]) + '</option>'; }).join('') + '</select>';
    } else {
      html += '<input id="' + id + '" type="' + (f.type || 'text') + '" value="' + esc(v) + '"' + (f.step ? ' step="' + f.step + '"' : '') + (f.inputmode ? ' inputmode="' + f.inputmode + '"' : '') + ' autocomplete="off">';
      if (f.list && f.list.length) html += '<div class="pick">' + uniq(f.list).slice(0, 30).map(function (x) { return '<button type="button" class="pk" data-into="' + id + '" data-tag="' + (f.tagmode ? 1 : '') + '" data-val="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') + '</div>';
    }
    if (f.hint) html += '<div class="hint">' + esc(f.hint) + '</div>';
    html += '</div>';
  });
  html += '<div class="actions"><button type="submit" class="btn primary">' + esc(o.ok || 'حفظ') + '</button><button type="button" class="btn ghost" id="mcancel">إلغاء</button></div></form></div>';
  root.innerHTML = html;
  var form = root.querySelector('form');
  form.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('.pk'); if (!b) return;
    var inp = document.getElementById(b.getAttribute('data-into')), v = b.getAttribute('data-val');
    if (b.getAttribute('data-tag')) { var cur = parseTags(inp.value); if (cur.indexOf(v) < 0) cur.push(v); inp.value = cur.join('، '); } else inp.value = v;
    inp.focus();
  });
  function close() { root.innerHTML = ''; }
  function cancel() { close(); if (o.onCancel) o.onCancel(); }
  root.querySelector('#mcancel').onclick = cancel;
  root.querySelector('.ov').addEventListener('mousedown', function (e) { if (e.target.className === 'ov') cancel(); });
  form.onsubmit = function (e) {
    e.preventDefault();
    var vals = {};
    o.fields.forEach(function (f) { var el = document.getElementById('f_' + f.k); vals[f.k] = f.type === 'check' ? el.checked : el.value; });
    var err = o.validate ? o.validate(vals) : '';
    if (err) { toast(err); return; }
    close(); o.onSave(vals);
  };
  var first = root.querySelector('input,select'); if (first) first.focus();
}
function confirmBox(msg, fn) { openForm({ title: msg, fields: [], ok: 'تأكيد', onSave: fn }); }

var CUR_OPT = [['USD', 'دولار ($)'], ['SYP', 'ليرة سورية (ل.س)']];
function askRate(date, then) {
  openForm({
    title: 'سعر الصرف ليوم ' + dayName(date),
    fields: [{ k: 'r', label: 'كم ليرة سورية بالدولار الواحد؟', value: S.rates[date] || rateFor(date) || '', inputmode: 'decimal', hint: 'كل عمليات هاليوم بتنحسب على هالسعر' }],
    validate: function (v) { return num(v.r) > 0 ? '' : 'اكتب سعر صرف صحيح'; },
    onSave: function (v) { S.rates[date] = num(v.r); save(); toast('انحفظ سعر الصرف'); if (then) then(); render(); }
  });
}
function uniq(a) { var m = {}, o = []; a.forEach(function (x) { x = String(x).trim(); if (x && !m[x]) { m[x] = 1; o.push(x); } }); return o; }
function parseTags(str) { var seen = {}, out = []; String(str || '').split(/[,،]/).forEach(function (x) { x = x.trim().replace(/^#/, ''); if (x && !seen[x]) { seen[x] = 1; out.push(x); } }); return out; }
function allTags() { var m = {}; S.tx.forEach(function (t) { (t.tags || []).forEach(function (x) { m[x] = 1; }); }); return Object.keys(m).sort(); }
function txForm(type, t) {
  var d = t ? t.date : (UI.view === 'cal' && UI.day ? UI.day : today());
  var f = [
    { k: 'title', label: type === 'in' ? 'وصف الدخل (اختياري)' : 'على شو صرفت؟', value: t ? t.title : '' },
    { k: 'amt', label: 'المبلغ', value: t ? t.amt : '', inputmode: 'decimal' },
    { k: 'cur', label: 'العملة', type: 'select', options: CUR_OPT, value: t ? t.cur : 'USD' },
    { k: 'date', label: 'التاريخ', type: 'date', value: d },
    { k: 'tags', label: 'وسوم (اختياري، افصل بفاصلة)', value: t && t.tags ? t.tags.join('، ') : '', list: uniq(allTags()), tagmode: 1, hint: 'مثلا: سفر، عمل، هدية' }
  ];
  if (type === 'in') f.splice(1, 0, { k: 'cat', label: 'مصدر الدخل', type: 'select', options: SOURCES.map(function (x) { return [x, x]; }), value: t ? t.cat : 'راتب الشغل' });
  else f.push({ k: 'cat', label: 'التصنيف (اختياري)', value: t ? t.cat : '', list: uniq(CATS.concat(S.tx.filter(function (x) { return x.type === 'out' && x.cat; }).map(function (x) { return x.cat; }))) });
  openForm({
    title: (t ? 'تعديل ' : 'تسجيل ') + (type === 'in' ? 'دخل' : 'مصروف'), fields: f,
    validate: function (v) { if (num(v.amt) <= 0) return 'اكتب مبلغ صحيح'; if (!v.date) return 'اختار التاريخ'; if (type === 'out' && !v.title.trim()) return 'اكتب على شو صرفت'; return ''; },
    onSave: function (v) {
      var rec = { id: t ? t.id : uid(), type: type, title: v.title.trim(), amt: num(v.amt), cur: v.cur, date: v.date, cat: (v.cat || '').trim() };
      var tg = parseTags(v.tags); if (tg.length) rec.tags = tg;
      if (t && t.recId) rec.recId = t.recId;
      if (t && t.jobId) { rec.jobId = t.jobId; rec.payId = t.payId; }
      if (t) S.tx[S.tx.indexOf(t)] = rec; else S.tx.push(rec);
      save();
      var need = v.cur !== 'USD';
      render();
      if (!rateFor(v.date) && need) askRate(v.date);
      else if (!hasExact(v.date) && v.date === today()) askRate(v.date);
    }
  });
}

/* ---------- charts ---------- */
function barChart(months) {
  var W = 640, H = 220, pl = 10, pb = 28, pt = 12, max = 1;
  months.forEach(function (m) { max = Math.max(max, m.i, m.o); });
  var bw = (W - pl * 2) / months.length, h = H - pb - pt, out = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="رسم بياني للدخل والمصروف">';
  [0.25, 0.5, 0.75, 1].forEach(function (g) { var y = pt + h - h * g; out += '<line x1="0" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke="currentColor" stroke-opacity=".12"/>'; });
  months.forEach(function (m, i) {
    var x = pl + i * bw, w = bw * 0.28, hi = h * m.i / max, ho = h * m.o / max;
    out += '<rect x="' + (x + bw * 0.2) + '" y="' + (pt + h - hi) + '" width="' + w + '" height="' + Math.max(hi, 1) + '" rx="5" fill="#5fd6b8"/>';
    out += '<rect x="' + (x + bw * 0.2 + w + 4) + '" y="' + (pt + h - ho) + '" width="' + w + '" height="' + Math.max(ho, 1) + '" rx="5" fill="#ff7a8a"/>';
    out += '<text x="' + (x + bw / 2) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(m.l) + '</text>';
    if (m.i > 0) out += '<text x="' + (x + bw * 0.2 + w / 2) + '" y="' + (pt + h - hi - 4) + '" text-anchor="middle">' + fmt(m.i, 0) + '</text>';
    if (m.o > 0) out += '<text x="' + (x + bw * 0.2 + w * 1.5 + 4) + '" y="' + (pt + h - ho - 4) + '" text-anchor="middle">' + fmt(m.o, 0) + '</text>';
  });
  return out + '</svg>';
}

/* ---------- views: personal ---------- */
function monthBar() {
  return '<div class="monthbar noprint"><button class="nbtn" data-act="mprev" aria-label="الشهر اللي قبله">›</button><div class="m">' + MONTHS[UI.m] + ' <bdi>' + UI.y + '</bdi></div><button class="nbtn" data-act="mnext" aria-label="الشهر اللي بعده">‹</button></div>';
}
function txRow(t, editable) {
  var inn = t.type === 'in';
  var other = t.cur === 'USD' ? (rateFor(t.date) ? syp(toSYP(t.amt, t.cur, t.date), '≈ ') : '') : (rateFor(t.date) ? usd(toUSD(t.amt, t.cur, t.date), '≈ ') : '');
  return '<div class="tx"><span class="ico ' + (inn ? 'in' : 'out') + '">' + (inn ? '↓' : '↑') + '</span><div class="main"><div class="t">' + esc(t.title || t.cat || (inn ? 'دخل' : 'مصروف')) + '</div><div class="sub">' + (t.cat && t.title ? esc(t.cat) + ' · ' : '') + '<bdi>' + t.date + '</bdi>' + (t.jobId ? ' · من صفحة شغلي' : '') + '</div>' + ((t.tags || []).length ? '<div class="tags">' + t.tags.map(function (x) { return '<span class="tag" data-act="tagf" data-v="' + esc(x) + '">#' + esc(x) + '</span>'; }).join('') + '</div>' : '') + '</div><div class="amt ' + t.type + '">' + money(t.amt, t.cur, inn ? '+' : '-') + (other ? '<small>' + other + '</small>' : '') + '</div>' +
    (editable ? '<div class="actions" style="margin:0"><button class="btn sm ghost" data-act="txedit" data-id="' + t.id + '">تعديل</button><button class="btn sm ghost danger" data-act="txdel" data-id="' + t.id + '">حذف</button></div>' : '') + '</div>';
}
function owedCard() {
  var jobs = S.jobs.filter(function (j) { return j.kind !== 'task' && leftOf(j) > 0; });
  var h = '<div class="card"><div class="stat"><div class="lab">مدفوعات لسا ما استلمتها</div><div class="v" style="color:var(--amber)">' + sumByCur(jobs.map(function (j) { return { amt: leftOf(j), cur: j.cur }; })) + '</div></div>';
  if (!jobs.length) return h + '<div class="sub" style="margin-top:6px">كل شغلك مقبوض.</div></div>';
  h += '<div style="margin-top:8px">' + jobs.map(function (j) { return '<div class="tx" style="cursor:pointer" data-act="owedopen" data-id="' + j.id + '"><div class="main"><div class="t">' + esc(j.title) + '</div><div class="sub">' + (j.kind === 'group' ? 'مجموعة' : esc(j.client || 'بدون عميل')) + ' · مقبوض ' + money(paidOf(j), j.cur) + ' من ' + money(j.price, j.cur) + '</div></div><div class="amt" style="color:var(--amber)">' + money(leftOf(j), j.cur) + '<small>باقي</small></div></div>'; }).join('') + '</div></div>';
  return h;
}
function savedOf(g) { return (g.moves || []).reduce(function (a, m) { return a + (m.type === 'dep' ? m.amt : -m.amt); }, 0); }
function savedTotals() { return sumByCur(S.saves.map(function (g) { return { amt: savedOf(g), cur: g.cur }; })); }
function saveBar(g) { var p = g.target > 0 ? Math.max(0, Math.min(100, savedOf(g) / g.target * 100)) : 0; return '<div class="bar"><span style="width:' + p + '%"></span></div><div class="money"><span>مدخّر <b>' + money(savedOf(g), g.cur) + '</b></span><span>' + (g.target > 0 ? (savedOf(g) >= g.target ? 'وصلت للهدف 🎉' : 'باقي <b>' + money(g.target - savedOf(g), g.cur) + '</b>') : 'بدون هدف') + (g.target > 0 ? ' · <bdi>' + fmt(p, 0) + '%</bdi>' : '') + '</span></div>'; }
function saveCard() {
  var h = '<div class="card"><div class="stat"><div class="lab">مدخراتي</div><div class="v" style="color:var(--a2)">' + savedTotals() + '</div></div>';
  if (!S.saves.length) return h + '<div class="sub" style="margin-top:6px">لسا ما في أهداف ادخار. ضيف هدف من تبويب المدخرات.</div></div>';
  h += S.saves.slice(0, 4).map(function (g) { return '<div style="margin-top:12px;cursor:pointer" data-act="saveopen" data-id="' + g.id + '"><div class="top" style="display:flex;justify-content:space-between"><b>' + esc(g.name) + '</b><span class="sub">' + (g.target > 0 ? money(g.target, g.cur) : '') + '</span></div>' + saveBar(g) + '</div>'; }).join('');
  return h + '</div>';
}
function paidDebt(d) { return (d.pays || []).reduce(function (a, p) { return a + p.amt; }, 0); }
function leftDebt(d) { return Math.max(0, d.amt - paidDebt(d)); }
function debtCard() {
  var owe = S.debts.filter(function (d) { return d.dir === 'owe' && leftDebt(d) > 0; }), owed = S.debts.filter(function (d) { return d.dir === 'owed' && leftDebt(d) > 0; });
  if (!owe.length && !owed.length) return '';
  var t = function (l) { return sumByCur(l.map(function (d) { return { amt: leftDebt(d), cur: d.cur }; })); };
  return '<div class="card" style="cursor:pointer" data-act="nav" data-v="debts"><div class="grid2" style="margin:0"><div class="stat"><div class="lab">عليّ للناس</div><div class="v" style="color:var(--bad)">' + t(owe) + '</div></div><div class="stat"><div class="lab">إلي عند الناس</div><div class="v" style="color:var(--good)">' + t(owed) + '</div></div></div></div>';
}
function agg(list, keyFn) {
  var m = {}; list.forEach(function (t) { var k = keyFn(t); m[k] = m[k] || { usd: 0, syp: 0 }; m[k].usd += toUSD(t.amt, t.cur, t.date); m[k].syp += toSYP(t.amt, t.cur, t.date); }); return m;
}
function monthReport() {
  var mt = monthTx(UI.y, UI.m).sort(function (a, b) { return a.date.localeCompare(b.date); }), inn = sumTx(mt, 'in'), out = sumTx(mt, 'out');
  var h = '<div class="actions noprint"><button class="btn primary" data-act="print">طباعة / حفظ PDF</button></div><div class="card"><div style="font-size:20px;font-weight:600">تقرير ' + MONTHS[UI.m] + ' <bdi>' + UI.y + '</bdi></div><div class="sub">صدر بتاريخ <bdi>' + today() + '</bdi>. التحويل بسعر صرف كل يوم.</div></div>';
  h += '<div class="grid3"><div class="card stat in"><div class="lab">الدخل</div><div class="v">' + usd(inn.usd) + '</div><div class="v2">' + syp(inn.syp) + '</div></div><div class="card stat out"><div class="lab">المصروف</div><div class="v">' + usd(out.usd) + '</div><div class="v2">' + syp(out.syp) + '</div></div><div class="card stat"><div class="lab">الصافي</div><div class="v">' + usd(inn.usd - out.usd) + '</div><div class="v2">' + syp(inn.syp - out.syp) + '</div></div></div>';
  var blk = function (title, m, tot) { var ks = Object.keys(m).sort(function (a, b) { return m[b].usd - m[a].usd; }); return '<h2 class="h">' + title + '</h2><div class="card">' + (ks.length ? ks.map(function (k) { return '<div class="money" style="padding:5px 0"><span>' + esc(k) + (tot ? ' <small class="sub"><bdi>' + fmt(m[k].usd / tot * 100, 0) + '%</bdi></small>' : '') + '</span><b>' + usd(m[k].usd) + ' · ' + syp(m[k].syp) + '</b></div>'; }).join('') : '<div class="sub">لا شي.</div>') + '</div>'; };
  h += blk('الدخل حسب المصدر', agg(mt.filter(function (t) { return t.type === 'in'; }), function (t) { return t.cat || 'بدون مصدر'; }), inn.usd);
  h += blk('المصاريف حسب التصنيف', agg(mt.filter(function (t) { return t.type === 'out'; }), function (t) { return t.cat || 'بدون تصنيف'; }), out.usd);
  h += '<h2 class="h">كل العمليات</h2><div class="card">' + (mt.length ? mt.map(function (t) { return txRow(t, false); }).join('') : '<div class="sub">لا عمليات.</div>') + '</div>';
  var k = mkey(UI.y, UI.m), wev = workEvents().filter(function (e) { return e.date.indexOf(k) === 0; }), wi = wev.filter(function (e) { return e.type === 'in'; }), wo = wev.filter(function (e) { return e.type === 'out'; });
  h += '<h2 class="h">الشغل بهالشهر</h2><div class="card"><div class="money"><span>دخل الشغل <b>' + sumByCur(wi) + '</b></span><span>مصاريف الشغل <b>' + sumByCur(wo) + '</b></span></div><div class="money" style="margin-top:6px"><span>شغلات أضفتها <b>' + wev.filter(function (e) { return e.type === 'added'; }).length + '</b></span><span>خلصت <b>' + wev.filter(function (e) { return e.type === 'done'; }).length + '</b></span></div></div>';
  h += '<h2 class="h">الوضع الحالي</h2><div class="card"><div class="money"><span>مدفوعات لسا ما استلمتها <b>' + sumByCur(S.jobs.filter(function (j) { return j.kind !== 'task'; }).map(function (j) { return { amt: leftOf(j), cur: j.cur }; })) + '</b></span></div><div class="money" style="margin-top:6px"><span>المدخرات <b>' + savedTotals() + '</b></span></div><div class="money" style="margin-top:6px"><span>عليّ للناس <b>' + sumByCur(S.debts.filter(function (d) { return d.dir === 'owe'; }).map(function (d) { return { amt: leftDebt(d), cur: d.cur }; })) + '</b></span><span>إلي عند الناس <b>' + sumByCur(S.debts.filter(function (d) { return d.dir === 'owed'; }).map(function (d) { return { amt: leftDebt(d), cur: d.cur }; })) + '</b></span></div></div>';
  return h;
}
function yearReport() {
  var rows = [], ti = 0, to = 0, tis = 0, tos = 0;
  for (var m = 0; m < 12; m++) { var l = monthTx(UI.y, m), i = sumTx(l, 'in'), o = sumTx(l, 'out'); rows.push({ m: m, i: i, o: o, n: l.length }); ti += i.usd; to += o.usd; tis += i.syp; tos += o.syp; }
  var h = '<div class="actions noprint"><button class="btn primary" data-act="print">طباعة / حفظ PDF</button></div><div class="card"><div style="font-size:20px;font-weight:600">سنة <bdi>' + UI.y + '</bdi></div><div class="sub">دخل ومصروف كل شهر. التحويل بسعر صرف كل يوم.</div></div>';
  h += '<div class="grid3"><div class="card stat in"><div class="lab">دخل السنة</div><div class="v">' + usd(ti) + '</div><div class="v2">' + syp(tis) + '</div></div><div class="card stat out"><div class="lab">مصروف السنة</div><div class="v">' + usd(to) + '</div><div class="v2">' + syp(tos) + '</div></div><div class="card stat"><div class="lab">الصافي</div><div class="v">' + usd(ti - to) + '</div><div class="v2">' + syp(tis - tos) + '</div></div></div>';
  h += '<div class="card">' + barChart(rows.map(function (r) { return { l: MONTHS[r.m].slice(0, 5), i: r.i.usd, o: r.o.usd }; })) + '</div>';
  h += '<div class="card">' + rows.map(function (r) { return '<div class="tx" style="cursor:pointer" data-act="gomonth" data-v="' + r.m + '"><div class="main"><div class="t">' + MONTHS[r.m] + '</div><div class="sub"><bdi>' + r.n + '</bdi> عملية</div></div><div class="amt in">' + usd(r.i.usd) + '<small>' + syp(r.i.syp) + '</small></div><div class="amt out">' + usd(r.o.usd) + '<small>' + syp(r.o.syp) + '</small></div><div class="amt" style="min-width:90px">' + usd(r.i.usd - r.o.usd) + '<small>الصافي</small></div></div>'; }).join('') + '</div>';
  return h;
}
function viewRep() {
  var yr = UI.rmode === 'year';
  var h = '<div class="chips noprint"><button data-act="rmode" data-v="month" class="' + (yr ? '' : 'on') + '">تقرير شهري</button><button data-act="rmode" data-v="year" class="' + (yr ? 'on' : '') + '">صفحة سنوية</button></div>';
  if (yr) h += '<div class="monthbar noprint"><button class="nbtn" data-act="yprev" aria-label="السنة اللي قبلها">›</button><div class="m"><bdi>' + UI.y + '</bdi></div><button class="nbtn" data-act="ynext" aria-label="السنة اللي بعدها">‹</button></div>';
  else h += monthBar();
  return h + (yr ? yearReport() : monthReport());
}
function viewDebts() {
  var owe = S.debts.filter(function (d) { return d.dir === 'owe'; }), owed = S.debts.filter(function (d) { return d.dir === 'owed'; });
  var t = function (l) { return sumByCur(l.map(function (d) { return { amt: leftDebt(d), cur: d.cur }; })); };
  var h = '<div class="grid2"><div class="card stat"><div class="lab">عليّ للناس (الباقي)</div><div class="v" style="color:var(--bad)">' + t(owe) + '</div></div><div class="card stat"><div class="lab">إلي عند الناس (الباقي)</div><div class="v" style="color:var(--good)">' + t(owed) + '</div></div></div>';
  h += '<div class="actions"><button class="btn primary" data-act="adddebt" data-v="owed">+ حدا مديون إلي</button><button class="btn" data-act="adddebt" data-v="owe">+ أنا مديون لحدا</button></div><div class="sub">الديون منفصلة عن الرصيد الرئيسي.</div>';
  var card = function (d) {
    var p = paidDebt(d), l = leftDebt(d), full = d.amt > 0 && l === 0;
    return '<div class="card"><div class="top" style="display:flex;justify-content:space-between;gap:10px"><div><div style="font-weight:600;font-size:17px">' + esc(d.person) + '</div><div class="sub">' + (d.dir === 'owe' ? 'أنا مديونله' : 'مديون إلي') + ' · <bdi>' + d.date + '</bdi>' + (d.due ? ' · استحقاق <bdi' + (d.due < today() && leftDebt(d) > 0 ? ' style="color:var(--bad)"' : '') + '>' + d.due + '</bdi>' : '') + (d.note ? ' · ' + esc(d.note) : '') + '</div></div><div style="font-weight:600">' + money(d.amt, d.cur) + '</div></div><div class="bar"><span style="width:' + (d.amt > 0 ? Math.min(100, p / d.amt * 100) : 0) + '%"></span></div><div class="money"><span>' + (d.dir === 'owe' ? 'سدّدت' : 'استلمت') + ' <b>' + money(p, d.cur) + '</b></span><span>' + (full ? 'مسدّد كامل ✓' : 'باقي <b>' + money(l, d.cur) + '</b>') + '</span></div>' +
      (d.pays || []).map(function (x) { return '<div class="task"><div class="tt sub"><bdi>' + x.date + '</bdi> · ' + money(x.amt, d.cur) + '</div><button class="btn sm ghost danger" data-act="debtpaydel" data-id="' + d.id + '" data-v="' + x.id + '">حذف</button></div>'; }).join('') +
      '<div class="actions"><button class="btn sm primary" data-act="debtpay" data-id="' + d.id + '">' + (d.dir === 'owe' ? 'سجّل تسديد' : 'سجّل استلام') + '</button><button class="btn sm ghost" data-act="debtedit" data-id="' + d.id + '">تعديل</button><button class="btn sm ghost danger" data-act="debtdel" data-id="' + d.id + '">حذف</button></div></div>';
  };
  h += '<h2 class="h">عليّ للناس</h2>' + (owe.length ? owe.map(card).join('') : '<div class="empty">ما عليك شي.</div>');
  h += '<h2 class="h">إلي عند الناس</h2>' + (owed.length ? owed.map(card).join('') : '<div class="empty">ما حدا مديونلك.</div>');
  return h;
}
function viewSave() {
  if (UI.openSave) {
    var g = find(S.saves, UI.openSave);
    if (g) {
      var mv = (g.moves || []).slice().sort(function (a, b) { return b.date.localeCompare(a.date); });
      return '<div class="actions"><button class="btn ghost" data-act="saveclose">→ رجوع للمدخرات</button></div><div class="card"><div class="title" style="font-size:18px;font-weight:600">' + esc(g.name) + '</div>' + saveBar(g) +
        '<div class="actions"><button class="btn sm primary" data-act="savedep" data-id="' + g.id + '">+ إيداع</button><button class="btn sm" data-act="savewd" data-id="' + g.id + '">سحب</button><button class="btn sm ghost" data-act="saveedit" data-id="' + g.id + '">تعديل</button><button class="btn sm ghost danger" data-act="savedel" data-id="' + g.id + '">حذف الهدف</button></div></div>' +
        '<h2 class="h">الحركات</h2><div class="card">' + (mv.length ? mv.map(function (m) { var d = m.type === 'dep'; return '<div class="tx"><span class="ico ' + (d ? 'in' : 'out') + '">' + (d ? '↓' : '↑') + '</span><div class="main"><div class="t">' + (d ? 'إيداع' : 'سحب') + (m.note ? ' · ' + esc(m.note) : '') + '</div><div class="sub"><bdi>' + m.date + '</bdi></div></div><div class="amt ' + (d ? 'in' : 'out') + '">' + money(m.amt, g.cur, d ? '+' : '-') + '</div><button class="btn sm ghost danger" data-act="savemvdel" data-id="' + g.id + '" data-v="' + m.id + '">حذف</button></div>'; }).join('') : '<div class="sub">ما في حركات لسا.</div>') + '</div>';
    }
    UI.openSave = '';
  }
  var h = '<div class="hero"><div class="lab">إجمالي المدخرات</div><div class="big" style="font-size:34px">' + savedTotals() + '</div></div>';
  h += '<div class="actions"><button class="btn primary" data-act="saveadd">+ هدف ادخار</button></div>';
  if (!S.saves.length) return h + '<div class="empty">ما في أهداف لسا. مثلا "سفر" أو "لابتوب" أو "احتياطي". حدد المبلغ المطلوب والعملة وبلّش حوّش.</div>';
  return h + S.saves.map(function (g) {
    return '<div class="card"><div class="top" style="display:flex;justify-content:space-between;gap:10px"><div style="cursor:pointer;font-weight:600;font-size:17px" data-act="saveopen" data-id="' + g.id + '">' + esc(g.name) + '</div><div>' + (g.target > 0 ? money(g.target, g.cur) : '') + '</div></div>' + saveBar(g) +
      '<div class="actions"><button class="btn sm primary" data-act="savedep" data-id="' + g.id + '">+ إيداع</button><button class="btn sm" data-act="savewd" data-id="' + g.id + '">سحب</button><button class="btn sm ghost" data-act="saveopen" data-id="' + g.id + '">الحركات</button></div></div>';
  }).join('');
}
function rateChart() {
  var ks = Object.keys(S.rates).sort().slice(-60);
  if (ks.length < 2) return '<div class="card"><div class="sub">سجّل سعر الصرف يومين على الأقل ليظهر الرسم.</div></div>';
  var vals = ks.map(function (k) { return S.rates[k]; }), mn = Math.min.apply(null, vals), mx = Math.max.apply(null, vals), W = 640, H = 200, pl = 8, pr = 8, pt = 16, pb = 26, rg = (mx - mn) || 1;
  var X = function (i) { return pl + (W - pl - pr) * i / (ks.length - 1); }, Y = function (v) { return pt + (H - pt - pb) * (1 - (v - mn) / rg); };
  var pts = ks.map(function (k, i) { return X(i) + ',' + Y(S.rates[k]); }).join(' ');
  var o = '<svg class="chart" style="direction:ltr" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="سعر الصرف">';
  [0, 0.5, 1].forEach(function (g) { var y = pt + (H - pt - pb) * g; o += '<line x1="0" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke="currentColor" stroke-opacity=".12"/>'; });
  o += '<polyline points="' + pts + '" fill="none" stroke="#ffc46b" stroke-width="2.5" stroke-linejoin="round"/>';
  ks.forEach(function (k, i) { o += '<circle cx="' + X(i) + '" cy="' + Y(S.rates[k]) + '" r="3.5" fill="#ffc46b"><title>' + k + ': ' + S.rates[k] + '</title></circle>'; });
  o += '<text x="' + pl + '" y="' + (H - 6) + '" text-anchor="start">' + ks[0].slice(5) + '</text><text x="' + (W - pr) + '" y="' + (H - 6) + '" text-anchor="end">' + ks[ks.length - 1].slice(5) + '</text>';
  o += '<text x="' + (W - pr) + '" y="11" text-anchor="end">' + fmt(mx, 0) + '</text><text x="' + (W - pr) + '" y="' + (H - pb - 3) + '" text-anchor="end">' + fmt(mn, 0) + '</text></svg>';
  var last = vals[vals.length - 1], first = vals[0], ch = (last - first) / first * 100;
  return '<div class="card">' + o + '<div class="money" style="margin-top:6px"><span>آخر سعر <b><bdi>' + fmt(last, 0) + '</bdi></b></span><span>التغير <b><bdi>' + (ch >= 0 ? '+' : '') + fmt(ch, 1) + '%</bdi></b> خلال <bdi>' + ks.length + '</bdi> يوم مسجّل</span></div></div>';
}
function viewDash() {
  var b = balance(), mt = monthTx(UI.y, UI.m), inn = sumTx(mt, 'in'), out = sumTx(mt, 'out');
  var h = monthBar();
  h += '<div class="hero"><div class="lab">الرصيد الحالي</div><div class="big">' + usd(b.usd) + '</div><div class="big2">' + syp(b.syp) + '</div>' +
    '<div class="row"><div><span>بعملته الأصلية: دولار</span><b>' + usd(b.rawU) + '</b></div><div><span>بعملته الأصلية: ليرة</span><b>' + syp(b.rawS) + '</b></div></div></div>';
  h += '<div class="quick"><button class="btn primary" data-act="addin">+ دخل</button><button class="btn" data-act="addout">+ مصروف</button><button class="btn ghost" data-act="rate">سعر صرف اليوم</button></div>';
  h += '<div class="grid2"><div class="card stat in"><div class="lab">دخل ' + MONTHS[UI.m] + '</div><div class="v">' + usd(inn.usd) + '</div><div class="v2">' + syp(inn.syp) + '</div></div>' +
    '<div class="card stat out"><div class="lab">مصروف ' + MONTHS[UI.m] + '</div><div class="v">' + usd(out.usd) + '</div><div class="v2">' + syp(out.syp) + '</div></div></div>';
  var rec = S.tx.slice().sort(function (a, c) { return c.date.localeCompare(a.date); }).slice(0, 6);
  h += '<h2 class="h">آخر العمليات</h2><div class="card">' + (rec.length ? rec.map(function (t) { return txRow(t, false); }).join('') : '<div class="sub">ما في عمليات لسا. دوس + دخل أو + مصروف.</div>') + '</div>';
  if (S.jobs.some(function (j) { return j.kind !== 'task' && leftOf(j) > 0; })) h += owedCard();
  if (S.saves.length) h += saveCard();
  h += debtCard();
  h += '<details class="fold" data-g="dashmore"' + (UI.openG && UI.openG.dashmore ? ' open' : '') + '><summary>رسوم وتفاصيل أكثر<small>آخر 6 شهور، سعر الصرف، التصنيفات</small></summary>\n'; 
  var months = [];
  for (var i = 5; i >= 0; i--) { var d = new Date(UI.y, UI.m - i, 1), l = monthTx(d.getFullYear(), d.getMonth()); months.push({ l: MONTHS[d.getMonth()], i: sumTx(l, 'in').usd, o: sumTx(l, 'out').usd }); }
  h += '<h2 class="h">آخر 6 شهور (بالدولار)</h2><div class="card">' + barChart(months) + '<div class="legend" style="margin:8px 0 0"><span><em class="in" style="display:inline-block;width:9px;height:9px;border-radius:50%"></em> دخل</span><span><em class="out" style="display:inline-block;width:9px;height:9px;border-radius:50%"></em> مصروف</span></div></div>';
  h += '<h2 class="h">سعر الصرف عبر الأيام</h2>' + rateChart();
  var cats = {}; mt.forEach(function (t) { if (t.type === 'out') { var c = t.cat || 'بدون تصنيف'; cats[c] = (cats[c] || 0) + toUSD(t.amt, t.cur, t.date); } });
  var ck = Object.keys(cats).sort(function (a, c) { return cats[c] - cats[a]; });
  if (ck.length) {
    h += '<h2 class="h">مصاريف ' + MONTHS[UI.m] + ' حسب التصنيف</h2><div class="card">';
    ck.forEach(function (c) { h += '<div class="catrow"><div class="top"><span>' + esc(c) + '</span><span>' + usd(cats[c]) + '</span></div><div class="bar"><span style="width:' + (out.usd ? cats[c] / out.usd * 100 : 0) + '%;background:linear-gradient(90deg,#ff7a8a,#ffc46b)"></span></div></div>'; });
    h += '</div>';
  }
  h += '</details>';
  return h;
}
function fActive() { var f = UI.f; return !!(f.q || f.cat || f.cur || f.from || f.to || f.tag); }
function filteredTx() {
  var f = UI.f, base = fActive() ? S.tx.slice() : monthTx(UI.y, UI.m), q = f.q.trim().toLowerCase();
  return base.filter(function (t) {
    if (UI.txf !== 'all' && t.type !== UI.txf) return false;
    if (f.cat && (t.cat || '') !== f.cat) return false;
    if (f.cur && t.cur !== f.cur) return false;
    if (f.tag && (t.tags || []).indexOf(f.tag) < 0) return false;
    if (f.from && t.date < f.from) return false;
    if (f.to && t.date > f.to) return false;
    if (q && (t.title + ' ' + (t.cat || '') + ' ' + (t.tags || []).join(' ')).toLowerCase().indexOf(q) < 0) return false;
    return true;
  }).sort(function (a, c) { return c.date.localeCompare(a.date); });
}
function txListHtml() {
  var list = filteredTx(), h = '';
  if (fActive()) {
    var tin = {}, tout = {}; list.forEach(function (t) { var m = t.type === 'in' ? tin : tout; m[t.cur] = (m[t.cur] || 0) + t.amt; });
    var line = function (m) { var k = Object.keys(m); return k.length ? k.map(function (c) { return money(m[c], c); }).join(' + ') : '<bdi>0</bdi>'; };
    h += '<div class="card"><div class="sub">نتائج البحث بكل الشهور: <b><bdi>' + list.length + '</bdi></b> عملية</div><div class="money" style="margin-top:6px"><span>دخل <b>' + line(tin) + '</b></span><span>مصروف <b>' + line(tout) + '</b></span></div></div>';
  }
  return h + '<div class="card">' + (list.length ? list.map(function (t) { return txRow(t, true); }).join('') : '<div class="sub">ما في عمليات مطابقة.</div>') + '</div>';
}
function viewTx() {
  var mt = monthTx(UI.y, UI.m), f = UI.f;
  var cats = {}; S.tx.forEach(function (t) { if (t.cat) cats[t.cat] = 1; });
  var h = fActive() ? '' : monthBar();
  h += '<div class="actions"><button class="btn primary" data-act="addin">+ دخل</button><button class="btn" data-act="addout">+ مصروف</button></div>';
  var fn = ['q', 'cat', 'cur', 'from', 'to', 'tag'].filter(function (k) { return f[k]; }).length;
  h += '<div class="fbar"><button class="btn' + (UI.fopen ? ' primary' : '') + '" data-act="ftoggle" aria-expanded="' + (UI.fopen ? 'true' : 'false') + '">🔎 فلترة' + (fn ? ' <span class="fbadge"><bdi>' + fn + '</bdi></span>' : '') + '</button>' + (fn ? '<button class="btn ghost sm" data-act="fclear">مسح الفلاتر</button>' : '') + '</div>';
  var fh = '<div class="card"><div class="grid2" style="margin-bottom:0"><div class="field" style="margin:0"><label for="fq">بحث (وصف أو تصنيف)</label><input id="fq" type="search" value="' + esc(f.q) + '"></div><div class="field" style="margin:0"><label for="fcat">التصنيف</label><select id="fcat"><option value="">الكل</option>' + Object.keys(cats).map(function (c) { return '<option value="' + esc(c) + '"' + (f.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div><div class="field" style="margin:0"><label for="ffrom">من تاريخ</label><input id="ffrom" type="date" value="' + esc(f.from) + '"></div><div class="field" style="margin:0"><label for="fto">إلى تاريخ</label><input id="fto" type="date" value="' + esc(f.to) + '"></div><div class="field" style="margin:0"><label for="ftag">الوسم</label><select id="ftag"><option value="">الكل</option>' + allTags().map(function (x) { return '<option value="' + esc(x) + '"' + (f.tag === x ? ' selected' : '') + '>#' + esc(x) + '</option>'; }).join('') + '</select></div><div class="field" style="margin:0"><label for="fcur">العملة</label><select id="fcur"><option value="">الكل</option><option value="USD"' + (f.cur === 'USD' ? ' selected' : '') + '>دولار</option><option value="SYP"' + (f.cur === 'SYP' ? ' selected' : '') + '>ليرة</option></select></div></div>' + (fActive() ? '<div class="actions"><button class="btn sm ghost" data-act="fclear">مسح الفلاتر</button></div>' : '') + '</div>';
  if (UI.fopen) h += fh;
  h += '<div class="chips">' + [['all', 'الكل'], ['in', 'دخل'], ['out', 'مصروف']].map(function (c) { return '<button data-act="txf" data-v="' + c[0] + '" class="' + (UI.txf === c[0] ? 'on' : '') + '">' + c[1] + '</button>'; }).join('') + '</div>';
  h += '<div id="txlist">' + txListHtml() + '</div>';
  // recurring
  h += '<h2 class="h">العمليات المتكررة (تنضاف لحالها)</h2><div class="actions"><button class="btn sm" data-act="addrec">+ عملية متكررة</button></div>';
  h += S.rec.length ? '<div class="card">' + S.rec.map(function (r) { var inn = r.type === 'in'; return '<div class="tx"><span class="ico ' + (inn ? 'in' : 'out') + '">⟳</span><div class="main"><div class="t">' + esc(r.title) + (r.active ? '' : ' <span class="sub">(موقوفة)</span>') + '</div><div class="sub">كل شهر يوم <bdi>' + r.day + '</bdi> · من <bdi>' + r.start + '</bdi>' + (r.end ? ' إلى <bdi>' + r.end + '</bdi>' : '') + (r.cat ? ' · ' + esc(r.cat) : '') + '</div></div><div class="amt ' + r.type + '">' + money(r.amt, r.cur, inn ? '+' : '-') + '</div><div class="actions" style="margin:0"><button class="btn sm ghost" data-act="rectoggle" data-id="' + r.id + '">' + (r.active ? 'إيقاف' : 'تشغيل') + '</button><button class="btn sm ghost" data-act="recedit" data-id="' + r.id + '">تعديل</button><button class="btn sm ghost danger" data-act="recdel" data-id="' + r.id + '">حذف</button></div></div>'; }).join('') + '<div class="sub" style="margin-top:8px">كل عملية بتنضاف بتاريخها وبسعر صرف يومها. إذا حذفت وحدة منهم ما برجع تنضاف. بحذف المتكررة بتضل العمليات يلي انضافت.</div></div>' : '<div class="empty">مثلا الراتب كل شهر يوم 1، أو اشتراك الانترنت. ضيفها مرة وبتنضاف كل شهر لحالها.</div>';
  return h;
}

function calGrid(evByDay, kinds) {
  var first = new Date(UI.y, UI.m, 1), off = (first.getDay() + 1) % 7, dim = new Date(UI.y, UI.m + 1, 0).getDate();
  var h = '<div class="cal">' + WEEK.map(function (w) { return '<div class="wd">' + w + '</div>'; }).join('');
  for (var i = 0; i < off; i++) h += '<div></div>';
  for (var d = 1; d <= dim; d++) {
    var ds = mkey(UI.y, UI.m) + '-' + pad(d), ev = evByDay[ds] || {};
    h += '<button class="day' + (UI.day === ds ? ' sel' : '') + (today() === ds ? ' today' : '') + '" data-act="day" data-v="' + ds + '"><span>' + d + '</span><i>' + kinds.map(function (k) { return ev[k] ? '<em class="' + k + '"></em>' : ''; }).join('') + '</i></button>';
  }
  return h + '</div>';
}
function viewCal() {
  var ev = {};
  monthTx(UI.y, UI.m).forEach(function (t) { (ev[t.date] = ev[t.date] || {})[t.type] = 1; });
  Object.keys(S.rates).forEach(function (d) { if (d.indexOf(mkey(UI.y, UI.m)) === 0) (ev[d] = ev[d] || {}).rate = 1; });
  var h = monthBar() + '<div class="legend"><span><em class="in" style="display:inline-block;width:9px;height:9px;border-radius:50%"></em> دخل</span><span><em class="out" style="display:inline-block;width:9px;height:9px;border-radius:50%"></em> مصروف</span><span><em class="rate" style="display:inline-block;width:9px;height:9px;border-radius:50%"></em> سعر صرف مسجّل</span></div>' + calGrid(ev, ['in', 'out', 'rate']);
  if (UI.day) {
    var dt = S.tx.filter(function (t) { return t.date === UI.day; });
    var r = S.rates[UI.day];
    h += '<h2 class="h">' + dayName(UI.day) + '</h2><div class="card"><div class="money"><span>سعر الصرف: <b>' + (r ? '<bdi>' + fmt(r, 2) + '</bdi> ل.س للدولار' : 'غير مسجّل' + (rateFor(UI.day) ? ' (بينحسب على ' + fmt(rateFor(UI.day)) + ')' : '')) + '</b></span><button class="btn sm" data-act="dayrate">' + (r ? 'تعديل' : 'سجّل السعر') + '</button></div></div>';
    h += '<div class="actions"><button class="btn primary sm" data-act="addin">+ دخل</button><button class="btn sm" data-act="addout">+ مصروف</button></div>';
    h += '<div class="card">' + (dt.length ? dt.map(function (t) { return txRow(t, true); }).join('') : '<div class="sub">ما صار شي بهاليوم.</div>') + '</div>';
  }
  return h;
}

/* ---------- views: work ---------- */
function jobKind(j) { return j.kind; }
function paidOf(j) { return (j.payments || []).reduce(function (s, p) { return s + p.amt; }, 0); }
function leftOf(j) { return Math.max(0, j.price - paidOf(j)); }
function tasksOf(id) { return S.jobs.filter(function (t) { return t.kind === 'task' && t.groupId === id; }); }
function sumByCur(rows) {
  var m = {}; rows.forEach(function (r) { if (r.amt) m[r.cur] = (m[r.cur] || 0) + r.amt; });
  var k = Object.keys(m); return k.length ? k.map(function (c) { return money(m[c], c); }).join(' + ') : '<bdi>0</bdi>';
}
function netByCur(a, b) {
  var m = {}; a.forEach(function (r) { m[r.cur] = (m[r.cur] || 0) + r.amt; }); b.forEach(function (r) { m[r.cur] = (m[r.cur] || 0) - r.amt; });
  var k = Object.keys(m); return k.length ? k.map(function (c) { return money(m[c], c); }).join(' + ') : '<bdi>0</bdi>';
}
function workEvents() {
  var out = [];
  S.jobs.forEach(function (j) {
    var parent = j.kind === 'task' ? S.jobs.filter(function (g) { return g.id === j.groupId; })[0] : null;
    var sub = parent ? parent.title : (j.client || '');
    var jid = parent ? parent.id : j.id;
    if (j.createdAt) out.push({ k: 'a' + j.id, date: j.createdAt, type: 'added', title: j.title, sub: sub, jid: jid });
    if (j.status === 'done' && j.doneAt) out.push({ k: 'd' + j.id, date: j.doneAt, type: 'done', title: j.title, sub: sub, jid: jid });
    (j.payments || []).forEach(function (p) { out.push({ k: 'p' + p.id, date: p.date, type: 'in', title: j.title, sub: j.client || '', jid: j.id, amt: p.amt, cur: j.cur }); });
  });
  S.wexp.forEach(function (x) { out.push({ k: 'x' + x.id, date: x.date, type: 'out', title: x.title, sub: '', jid: '', amt: x.amt, cur: x.cur, xid: x.id }); });
  return out.sort(function (a, b) { return b.date.localeCompare(a.date); });
}
var TL = { added: 'أضفت', done: 'خلصت', 'in': 'دخل', out: 'طلع' }, TI = { added: '+', done: '✓', 'in': '↓', out: '↑' };
function evRow(e, del) {
  var m = e.type === 'in' || e.type === 'out';
  return '<div class="tx"><span class="ico ' + e.type + '">' + TI[e.type] + '</span><div class="main">' + (e.jid ? '<div class="t" style="cursor:pointer" data-act="openjob" data-id="' + e.jid + '">' + esc(e.title) + '</div>' : '<div class="t">' + esc(e.title) + '</div>') +
    '<div class="sub">' + TL[e.type] + (e.sub ? ' · ' + esc(e.sub) : '') + ' · <bdi>' + e.date + '</bdi></div></div>' +
    (m ? '<div class="amt ' + e.type + '">' + money(e.amt, e.cur, e.type === 'in' ? '+' : '-') + '</div>' : '') +
    (del && e.xid ? '<button class="btn sm ghost danger" data-act="wxdel" data-id="' + e.xid + '">حذف</button>' : '') + '</div>';
}
function jobCard(j, open) {
  var isG = j.kind === 'group', ts = tasksOf(j.id), paid = paidOf(j), left = leftOf(j), full = j.price > 0 && left === 0;
  var h = '<div class="card job"><div class="top"><div>' + (open ? '<div class="title">' : '<div class="title" style="cursor:pointer" data-act="openjob" data-id="' + j.id + '">') + (isG ? '<span class="badge">مجموعة</span>' : '') + esc(j.title) + '</div>' +
    '<div class="sub">' + (isG ? ts.filter(function (t) { return t.status === 'done'; }).length + ' من ' + ts.length + ' شغلات خلصت' : esc(j.client || 'بدون عميل')) + (j.due ? ' · تسليم <bdi>' + esc(j.due) + '</bdi>' : '') + ' · أضفتها <bdi>' + j.createdAt + '</bdi>' + (j.status === 'done' && j.doneAt ? ' · خلصت <bdi>' + j.doneAt + '</bdi>' : '') + '</div></div><div class="title">' + money(j.price, j.cur) + '</div></div>' +
    '<div class="bar"><span style="width:' + (j.price > 0 ? Math.min(100, paid / j.price * 100) : 0) + '%"></span></div>' +
    '<div class="money"><span>مقبوض <b>' + money(paid, j.cur) + '</b></span><span>' + (full ? 'مدفوع كامل' : 'باقي <b>' + money(left, j.cur) + '</b>') + '</span></div>';
  if (isG) {
    h += '<div style="margin-top:10px">' + (ts.length ? '' : '<div class="sub">لسا ما في شغلات تحت هالمجموعة.</div>');
    ts.forEach(function (t) { var d = t.status === 'done'; h += '<div class="task' + (d ? ' done' : '') + '"><div class="tt">' + esc(t.title) + (t.due ? ' <span class="sub">· تسليم <bdi>' + esc(t.due) + '</bdi></span>' : '') + '</div><button class="btn sm ' + (d ? '' : 'primary') + '" data-act="tdone" data-id="' + t.id + '">' + (d ? 'خلصت ✓' : 'خلّصتها') + '</button><button class="btn sm ghost danger" data-act="jdel" data-id="' + t.id + '">حذف</button></div>'; });
    h += '</div><div class="actions"><button class="btn sm" data-act="addtask" data-id="' + j.id + '">+ شغلة تحت المجموعة</button></div>';
  }
  h += '<div class="actions"><button class="btn sm" data-act="pay" data-id="' + j.id + '">سجّل دفعة</button><button class="btn sm" data-act="jdone" data-id="' + j.id + '">' + (j.status === 'done' ? 'رجّعها للباقي' : 'خلّصتها') + '</button><button class="btn sm ghost" data-act="jedit" data-id="' + j.id + '">تعديل</button><button class="btn sm ghost danger" data-act="jdel" data-id="' + j.id + '">حذف</button></div>';
  if (open && (j.payments || []).length) {
    h += '<h2 class="h" style="margin-top:6px">الدفعات</h2>' + j.payments.map(function (p) { return '<div class="tx"><span class="ico in">↓</span><div class="main"><div class="t">' + money(p.amt, j.cur) + '</div><div class="sub"><bdi>' + p.date + '</bdi></div></div><button class="btn sm ghost danger" data-act="paydel" data-id="' + j.id + '" data-v="' + p.id + '">حذف</button></div>'; }).join('');
  }
  return h + '</div>';
}
function viewWork() {
  var h = '';
  if (UI.openJob) {
    var oj = S.jobs.filter(function (j) { return j.id === UI.openJob; })[0];
    if (oj) return '<div class="actions"><button class="btn ghost" data-act="closejob">→ رجوع للشغل</button></div>' + jobCard(oj, true);
    UI.openJob = '';
  }
  var ev = workEvents(), k = mkey(UI.y, UI.m), pd = new Date(UI.y, UI.m - 1, 1), pk = mkey(pd.getFullYear(), pd.getMonth());
  var mEv = ev.filter(function (e) { return e.date.indexOf(k) === 0; });
  var mIn = mEv.filter(function (e) { return e.type === 'in'; }), mOut = mEv.filter(function (e) { return e.type === 'out'; });
  var pIn = ev.filter(function (e) { return e.type === 'in' && e.date.indexOf(pk) === 0; });
  var jobs = S.jobs.filter(function (j) { return j.kind !== 'task'; });
  var active = jobs.filter(function (j) { return j.status === 'active'; }), done = jobs.filter(function (j) { return j.status === 'done'; });
  var owing = jobs.filter(function (j) { return leftOf(j) > 0; });
  var payments = ev.filter(function (e) { return e.type === 'in'; });
  var xs = ev.filter(function (e) { return e.type === 'out'; });
  h += monthBar();
  h += '<div class="hero"><div class="lab">المتبقي لك تصرفه من شغلك في ' + MONTHS[UI.m] + '</div><div class="big">' + netByCur(pIn, mOut) + '</div>' +
    '<div class="row"><div><span>ميزانية الشهر (دخل ' + MONTHS[pd.getMonth()] + ')</span><b>' + sumByCur(pIn) + '</b></div><div><span>مصروف الشغل ' + MONTHS[UI.m] + '</span><b>' + sumByCur(mOut) + '</b></div></div></div>';
  h += '<div class="card stat in"><div class="lab">دخل شغل ' + MONTHS[UI.m] + ' (بينصرف بـ' + MONTHS[(UI.m + 1) % 12] + ')</div><div class="v">' + sumByCur(mIn) + '</div></div>';
  h += '<div class="grid3"><div class="card stat"><div class="lab">أضفت</div><div class="v">' + mEv.filter(function (e) { return e.type === 'added'; }).length + '</div></div><div class="card stat"><div class="lab">خلصت</div><div class="v">' + mEv.filter(function (e) { return e.type === 'done'; }).length + '</div></div><div class="card stat"><div class="lab">باقي الآن</div><div class="v">' + active.length + '</div></div></div>';
  h += owedCard();
  h += '<div class="actions"><button class="btn primary" data-act="addjob">+ شغلة</button><button class="btn" data-act="addgroup">+ مجموعة</button><button class="btn" data-act="addwexp">+ مصروف شغل</button></div>';
  var tabs = [['active', 'شغل باقي', active.length], ['done', 'شغل خلص', done.length], ['in', 'مبالغ داخلة', payments.length], ['left', 'مبالغ باقية', owing.length], ['exp', 'مصاريف الشغل', xs.length], ['cal', 'تقويم الشغل', '']];
  h += '<div class="chips">' + tabs.map(function (t) { return '<button data-act="wtab" data-v="' + t[0] + '" class="' + (UI.wtab === t[0] ? 'on' : '') + '">' + t[1] + (t[2] !== '' ? ' <small>' + t[2] + '</small>' : '') + '</button>'; }).join('') + '</div>';
  var emp = function (t) { return '<div class="empty">' + t + '</div>'; };
  var byClient = function (list) {
    if (UI.wflat) return list.map(function (j) { return jobCard(j); }).join('');
    var g = {}, order = []; list.forEach(function (j) { var c = (j.client || '').trim() || 'بدون عميل'; if (!g[c]) { g[c] = []; order.push(c); } g[c].push(j); });
    order.sort(function (a, b) { return a === 'بدون عميل' ? 1 : b === 'بدون عميل' ? -1 : a.localeCompare(b, 'ar'); });
    return order.map(function (c) { var l = g[c]; return '<div class="clhead"><div class="clname">' + esc(c) + ' <small>' + l.length + ' شغلات</small></div><div class="cltot"><span>الإجمالي <b>' + sumByCur(l.map(function (j) { return { amt: j.price, cur: j.cur }; })) + '</b></span><span>المقبوض <b>' + sumByCur(l.map(function (j) { return { amt: paidOf(j), cur: j.cur }; })) + '</b></span><span>الباقي <b style="color:var(--amber)">' + sumByCur(l.map(function (j) { return { amt: leftOf(j), cur: j.cur }; })) + '</b></span></div></div>' + l.map(function (j) { return jobCard(j); }).join(''); }).join('');
  };
  if (UI.wtab === 'active' || UI.wtab === 'done') h += '<div class="chips"><button data-act="wflat" class="' + (UI.wflat ? '' : 'on') + '">تجميع حسب العميل</button></div>';
  if (UI.wtab === 'active') h += active.length ? byClient(active) : emp('ما في شغل باقي. ضيف شغلة أو مجموعة من الأزرار فوق.');
  if (UI.wtab === 'done') h += done.length ? byClient(done) : emp('لسا ما في شغل خلص.');
  if (UI.wtab === 'in') h += payments.length ? '<div class="card">' + payments.map(function (e) { return evRow(e); }).join('') + '</div>' : emp('سجّل دفعة على أي شغلة وبتظهر هون.');
  if (UI.wtab === 'left') h += owing.length ? owing.map(function (j) { return '<button class="mini" data-act="openjob" data-id="' + j.id + '"><span><b>' + esc(j.title) + '</b><small>' + (j.kind === 'group' ? 'مجموعة' : esc(j.client || 'بدون عميل')) + '</small></span><span>' + money(leftOf(j), j.cur) + '<small>باقي</small></span></button>'; }).join('') : emp('كل شغلاتك مقبوضة.');
  if (UI.wtab === 'exp') h += xs.length ? '<div class="card">' + xs.map(function (e) { return evRow(e, true); }).join('') + '</div>' : emp('ما في مصاريف شغل مسجّلة. هي مفصولة عن دخلك الشخصي.');
  if (UI.wtab === 'cal') {
    var byDay = {}; mEv.forEach(function (e) { (byDay[e.date] = byDay[e.date] || {})[e.type] = 1; });
    h += '<div class="legend"><span>+ أضفت</span><span>✓ خلصت</span><span>↓ دخل</span><span>↑ طلع</span></div>' + calGrid(byDay, ['added', 'done', 'in', 'out']);
    if (UI.day) { var de = mEv.filter(function (e) { return e.date === UI.day; }); h += '<h2 class="h">' + dayName(UI.day) + '</h2><div class="card">' + (de.length ? de.map(function (e) { return evRow(e, true); }).join('') : '<div class="sub">ما صار شي بهاليوم.</div>') + '</div>'; }
  }
  return h;
}

/* ---------- views: settings ---------- */
function ccPrompt() {
  return 'I have a personal income/expense tracker web app called "Hesabati" (Arabic, RTL). It is static files only (index.html, app.js, style.css): no server, no libraries. It runs by double-clicking index.html in Chrome/Edge.\n\n' +
  'My data is saved in this JSON file: [PATH]\n\n' +
  'File structure:\n' +
  '- settings: { openUSD, openSYP, lastBackup }  (opening balances in USD and SYP, date of last backup)\n' +
  '- rates: { "YYYY-MM-DD": number }  (daily exchange rate: Syrian pounds per 1 USD)\n' +
  '- tx: [ { id, type: "in"|"out", title, amt, cur: "USD"|"SYP", date: "YYYY-MM-DD", cat, tags?: string[], jobId?, payId?, recId? } ]  (personal transactions; each is converted at its own day\'s rate)\n' +
  '- jobs: [ { id, kind: "job"|"group"|"task", title, client, due, price, cur, status: "active"|"done", groupId, createdAt, doneAt, payments: [ { id, amt, date } ] } ]  (my freelance work page; the price is on the group, not on its tasks; owed = price - sum(payments))\n' +
  '- wexp: [ { id, title, amt, cur, date } ]  (work expenses, kept separate from personal income)\n' +
  '- saves: [ { id, name, target, cur, createdAt, moves: [ { id, type: "dep"|"wd", amt, date, note } ] } ]  (savings goals; saved = sum of deposits - withdrawals; kept separate from the balance)\n' +
  '- rec: [ { id, type: "in"|"out", title, amt, cur, cat, day, start, end, active, done: ["YYYY-MM"] } ]  (recurring rules; the app auto-creates a tx with id "r_<recId>_<YYYY-MM>" and recId per month)\n' +
  '- debts: [ { id, dir: "owe"|"owed", person, amt, cur, date, due?, note, pays: [ { id, amt, date } ] } ]  ("owe" = I owe them, "owed" = they owe me; separate from the balance)\n\n' +
  '- trash: [ { id, kind, label, at, items: [ { coll, parent?, rec } ] } ]  (deleted records that can be restored; leave it alone)\n' +
  'Please read the data file and the app files, then: (1) summarise my finances this month, (2) help me add a new feature to the app. Do not edit the data file unless I ask, and make a copy of it before any change. Reply to me in Arabic.';
}
function viewSettings() {
  var drvHtml = driveSection();
  var h = '\u0001data\u0001<h2 class="h">مكان حفظ البيانات</h2><div class="card">';
  if (!FS.supported) h += '<div class="sub">هالمتصفح ما بيدعم الحفظ بملف من اختيارك (بيشتغل بـ Chrome و Edge). بياناتك محفوظة بالمتصفح بس، فاستعمل النسخة الاحتياطية تحت بشكل دوري، أو افتح التطبيق بـ Chrome أو Edge.</div>';
  else if (FS.status === 'ok') h += '<div class="sub">كل تغيير بينكتب تلقائيا بالملف: <b><bdi>' + esc(FS.name) + '</bdi></b>' + (FS.last ? ' · آخر حفظ <bdi id="fslast">' + FS.last + '</bdi>' : '') + '</div><div class="actions"><button class="btn sm" data-act="fspick">غيّر الملف</button></div>';
  else if (FS.status === 'needperm') h += '<div class="sub">الملف المختار: <bdi>' + esc(FS.name) + '</bdi>. المتصفح بدو إذنك من جديد.</div><div class="actions"><button class="btn sm primary" data-act="fsgrant">اسمح بالوصول للملف</button><button class="btn sm" data-act="fspick">اختار ملف تاني</button></div>';
  else h += '<div class="sub">اختار مرة وحدة وين تنحفظ البيانات (ملف JSON بمكان من اختيارك على اللابتوب). بعدها بتنحفظ لحالها مع كل تغيير. بالمرة الجاية ممكن المتصفح يسألك تسمح بالوصول للملف.</div><div class="actions"><button class="btn sm primary" data-act="fspick">اختار مكان الحفظ</button></div>';
  h += '</div>';
  h += '\u0001google\u0001' + drvHtml + '\u0001data\u0001' + safeSection();
  var th = themeOf();
  h += '\u0001look\u0001<h2 class="h">جودة المؤثرات</h2><div class="card"><div class="sub">إذا حسيت التطبيق بطيء، قلّل المؤثرات. "تلقائي" بيخففها لحاله إذا انكشف بطء.' + (FXQ === 'auto' && FXA ? ' (هلق: ' + ['عالية', 'متوسطة', 'منخفضة'][FXA] + ')' : '') + '</div><div class="chips" style="margin:10px 0 0">' + [['auto', 'تلقائي'], ['0', 'عالية'], ['1', 'متوسطة'], ['2', 'منخفضة']].map(function (q) { return '<button data-act="fxq" data-v="' + q[0] + '" class="' + (FXQ === q[0] ? 'on' : '') + '">' + q[1] + '</button>'; }).join('') + '</div></div><h2 class="h">المظهر والألوان</h2><div class="card"><div class="chips"><button data-act="themetoggle" class="' + (th.mode === 'dark' ? 'on' : '') + '">داكن</button><button data-act="themetoggle" class="' + (th.mode === 'light' ? 'on' : '') + '">فاتح</button></div>' +
    '<div class="grid2" style="margin-bottom:0"><div class="field"><label for="ca1">لون التمييز الأساسي</label><input id="ca1" type="color" value="' + th.a1 + '" style="padding:2px;height:44px"></div><div class="field"><label for="ca2">لون التمييز الثاني (تدرّج)</label><input id="ca2" type="color" value="' + th.a2 + '" style="padding:2px;height:44px"></div></div>' +
    '<div class="sub">ألوان جاهزة:</div><div class="actions">' + PRESETS.map(function (p, i) { return '<button class="btn sm" data-act="preset" data-v="' + i + '"><span class="sw" style="background:linear-gradient(135deg,' + p[1] + ',' + p[2] + ')"></span> ' + p[0] + '</button>'; }).join('') + '<button class="btn sm ghost" data-act="themereset">رجوع للأصلي</button></div><div class="sub">ألوان الدخل (أخضر) والمصروف (أحمر) ثابتة عشان تضل واضحة.</div></div>';
  h += '\u0001data\u0001<h2 class="h">سلة المحذوفات</h2><div class="card">' + (S.trash.length ? '<div class="sub">كل شي بتحذفه بينحط هون وبتقدر ترجّعه. ما بينمسح لحاله. <bdi>' + S.trash.length + '</bdi> عنصر.</div>' + S.trash.slice().reverse().map(function (t) { return '<div class="tx"><div class="main"><div class="t">' + esc(t.label) + '</div><div class="sub">' + esc(t.kind) + ' · حُذف <bdi>' + esc(t.at) + '</bdi></div></div><button class="btn sm primary" data-act="trestore" data-id="' + t.id + '">استرجاع</button><button class="btn sm ghost danger" data-act="tpurge" data-id="' + t.id + '">حذف نهائي</button></div>'; }).join('') + '<div class="actions"><button class="btn sm danger" data-act="tempty">إفراغ السلة</button></div>' : '<div class="sub">السلة فاضية. اللي بتحذفه بيجي هون وبتقدر ترجّعه.</div>') + '</div>';
  h += '\u0001adv\u0001<h2 class="h">عن التطبيق</h2><div class="card"><div class="sub">رقم النسخة: <b><bdi>v' + APP_V + '</bdi></b> · <bdi>' + APP_DATE + '</bdi> · ملف الصفحة: <bdi>' + (window.INDEX_V ? 'v' + window.INDEX_V : 'غير محدد') + '</bdi>' + (window.INDEX_V && window.INDEX_V !== APP_V ? ' <b style="color:var(--amber)">(مو متطابق: حدّث الصفحة بـ Ctrl+F5)</b>' : '') + '</div></div>';
  h += '\u0001sec\u0001' + encSection();
  if (!ENC.on) h += '\u0001sec\u0001<h2 class="h">قفل التطبيق</h2><div class="card"><div class="sub">' + (lockInfo() ? 'القفل شغّال. بيطلب الرمز كل ما تفتح التطبيق.' : 'رمز بيطلبه التطبيق عند الفتح.') + ' <b>هو قفل محلي بس:</b> بيخبّي الشاشة وما بيشفّر ملف البيانات، فأي حدا بيفتح ملفات اللابتوب بيقدر يقرأه. عند التفعيل بتاخد كود استرجاع تكتبه، وبياناتك ما بتنحذف أبدا بسبب القفل.</div><div class="actions">' + (lockInfo() ? '<button class="btn sm" data-act="lockNow">قفل هلق</button><button class="btn sm danger" data-act="lockOff">إزالة القفل</button>' : '<button class="btn sm primary" data-act="lockOn">تفعيل القفل</button>') + '</div></div>';
  h += '\u0001adv\u0001<h2 class="h">ربط التطبيق مع Claude Code</h2><div class="card"><div class="sub">ما في ربط مباشر. Claude Code بيشتغل على لابتوبك وبيقرأ ملف البيانات والتطبيق نفسه، وبتقدر تطلب منه يعدّل أو يضيف ميزات. هيك بيشتغل الربط: الملف هو نقطة الاتصال.</div>' +
    '<div class="money" style="margin:10px 0"><span>ملف البيانات: <b><bdi>' + (FS.status === 'ok' || FS.name ? esc(FS.name) : 'لسا ما اخترت') + '</bdi></b></span></div>' +
    (FS.name ? '<div class="sub">المتصفح ما بيعرض المسار الكامل. دور على هالاسم بمجلد اللي اخترته، أو انسخ مساره من مستكشف الملفات (Shift + كليك يمين، نسخ كمسار) وحطه مكان [PATH] بالنص تحت.</div>' : '<div class="sub">اختار مكان الحفظ من القسم فوق أول شي، بعدين انسخ مسار الملف وحطه مكان [PATH] بالنص.</div>') +
    '<div class="field" style="margin-top:12px"><label for="ccprompt">نص جاهز تلصقه بـ Claude Code</label><textarea id="ccprompt" dir="ltr" readonly rows="12">' + esc(ccPrompt()) + '</textarea></div><div class="actions"><button class="btn primary sm" data-act="cccopy">نسخ النص</button></div></div>';
  h += '\u0001data\u0001<h2 class="h">نسخة احتياطية</h2><div class="card"><div class="sub">بياناتك محفوظة بمتصفح اللابتوب بس. إذا مسحت بيانات المتصفح أو غيرت المتصفح بتروح، فخد نسخة بين فترة وفترة.' + (S.settings.lastBackup ? ' آخر نسخة: <bdi>' + esc(S.settings.lastBackup) + '</bdi>' : ' ما أخدت نسخة لسا.') + '</div><div class="actions"><button class="btn primary" data-act="export">تنزيل نسخة (JSON)</button><button class="btn" data-act="import">استرجاع من نسخة</button><button class="btn" data-act="csv">تنزيل العمليات (CSV)</button></div><input type="file" id="impfile" accept=".json,application/json" style="display:none"></div>';
  h += '\u0001data\u0001<h2 class="h">رصيد البداية</h2><div class="card"><div class="sub">إذا كان معك مصاري قبل ما تبدأ تسجّل، حطها هون.</div><div class="money" style="margin-top:8px"><span>دولار <b>' + usd(S.settings.openUSD) + '</b></span><span>ليرة <b>' + syp(S.settings.openSYP) + '</b></span></div><div class="actions"><button class="btn sm" data-act="opening">تعديل</button></div></div>';
  var rk = Object.keys(S.rates).sort().reverse().slice(0, 10);
  h += '\u0001adv\u0001<h2 class="h">آخر أسعار الصرف</h2><div class="card">' + (rk.length ? rk.map(function (d) { return '<div class="money" style="padding:5px 0"><span>' + dayName(d) + '</span><b><bdi>' + fmt(S.rates[d], 2) + '</bdi> ل.س</b></div>'; }).join('') : '<div class="sub">لسا ما سجّلت أي سعر.</div>') + '</div>';
  h += '\u0001adv\u0001<h2 class="h">مسح كل البيانات</h2><div class="card"><div class="sub">بيمسح كل شي من هالمتصفح. خد نسخة قبل.</div><div class="actions"><button class="btn danger sm" data-act="wipe">مسح الكل</button></div></div>';
  var G = { data: ['💾', 'البيانات والنسخ الاحتياطي', 'مكان الحفظ، النسخ، رصيد البداية، السلة'], google: ['☁', 'غوغل درايف', 'مزامنة بين الأجهزة'], sec: ['🔒', 'التشفير والقفل', 'حماية بياناتك'], look: ['🎨', 'المظهر', 'داكن/فاتح والألوان'], adv: ['🧰', 'متقدم', 'Claude Code، أسعار الصرف، عن التطبيق، مسح الكل'] };
  var parts = h.split('\u0001'), acc = {};
  for (var pi = 1; pi < parts.length; pi += 2) acc[parts[pi]] = (acc[parts[pi]] || '') + parts[pi + 1];
  var out = '<div class="sgroups">';
  ['data', 'google', 'sec', 'look', 'adv'].forEach(function (g) { if (!acc[g]) return; out += '<details class="fold sg" data-g="s_' + g + '"' + (((UI.openG || {})['s_' + g] === undefined ? g === 'data' : UI.openG['s_' + g]) ? ' open' : '') + '><summary><span class="gi">' + G[g][0] + '</span><span class="gt">' + G[g][1] + '<small>' + G[g][2] + '</small></span></summary><div class="fbody">' + acc[g] + '</div></details>'; });
  return out + '</div>';
}

/* ---------- render ---------- */
// v17-19: visual effects only (count-up, tilt, entrance, adaptive quality)
var FXV = null, RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
var FXQ = (function () { try { return localStorage.getItem('hesabati-fxq') || 'auto'; } catch (e) { return 'auto'; } })();
var FXA = (function () { try { return +localStorage.getItem('hesabati-fxauto') || 0; } catch (e) { return 0; } })();
function fxLevel() { return RM ? 2 : (FXQ === 'auto' ? FXA : +FXQ); }
function fxApply() { document.documentElement.setAttribute('data-q', fxLevel()); }
fxApply();
function fxSetAuto(l) { if (l <= FXA) return; FXA = l; try { localStorage.setItem('hesabati-fxauto', l); } catch (e) {} if (FXQ === 'auto') fxApply(); }
// fps watch: sample frame times while the page is busy (load, scroll, tab change); drop one level after 2 slow windows
(function () {
  var slow = 0, t0 = 0, n = 0, run = false, until = 0;
  function loop(ts) {
    if (!run) return;
    if (!t0) { t0 = ts; n = 0; }
    n++;
    if (ts - t0 >= 1000) { var fps = n * 1000 / (ts - t0); t0 = 0; if (fps < 42 && !document.hidden) { if (++slow >= 2) { slow = 0; fxSetAuto(Math.min(2, fxLevel() + 1)); } } else slow = 0; }
    if (ts < until) requestAnimationFrame(loop); else { run = false; t0 = 0; }
  }
  window.fxWatch = function (ms) { if (RM || FXQ !== 'auto' || FXA >= 2) return; until = performance.now() + ms; if (!run) { run = true; requestAnimationFrame(loop); } };
  fxWatch(3500);
  var st = 0; window.addEventListener('scroll', function () { document.documentElement.classList.add('scrolling'); clearTimeout(st); st = setTimeout(function () { document.documentElement.classList.remove('scrolling'); }, 160); fxWatch(1500); }, { passive: true });
  document.addEventListener('visibilitychange', function () { document.documentElement.classList.toggle('hidden', document.hidden); });
})();
// scroll-driven reveal: blocks below the first screen fade/rise in when they enter the viewport
var REV = null;
function revealInit(app, lv) {
  if (REV) { REV.disconnect(); REV = null; }
  if (RM || lv >= 2 || !window.IntersectionObserver) return;
  var vh = window.innerHeight || 800, ch = app.children;
  REV = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); REV.unobserve(e.target); } }); }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
  for (var i = 0; i < ch.length; i++) { var c = ch[i]; if (c.getBoundingClientRect().top > vh * 0.92) { c.classList.add('reveal'); REV.observe(c); } }
}
function fabInit() {
  if (document.getElementById('fab')) return;
  var f = document.createElement('div'); f.id = 'fab'; f.className = 'noprint';
  f.innerHTML = '<div class="fabmenu"><button class="btn primary" data-act="addin">+ دخل</button><button class="btn" data-act="addout">+ مصروف</button></div><button class="fabbtn" aria-label="إضافة سريعة" aria-expanded="false"><span>+</span></button>';
  document.body.appendChild(f);
  var b = f.querySelector('.fabbtn');
  b.addEventListener('click', function (e) { e.stopPropagation(); var o = f.classList.toggle('open'); b.setAttribute('aria-expanded', o ? 'true' : 'false'); });
  f.querySelector('.fabmenu').addEventListener('click', function () { f.classList.remove('open'); b.setAttribute('aria-expanded', 'false'); });
  document.addEventListener('click', function (e) { if (!f.contains(e.target)) f.classList.remove('open'); });
}
function fx() {
  var app = document.getElementById('app'); if (!app) return;
  fabInit();
  var lv = fxLevel();
  Array.prototype.forEach.call(app.querySelectorAll('.hero'), function (hr) {
    if (hr.parentNode.className !== 'hero-wrap') { var w = document.createElement('div'); w.className = 'hero-wrap'; hr.parentNode.insertBefore(w, hr); w.appendChild(hr); }
    if (lv < 2 && !hr.querySelector('.orb')) { hr.insertAdjacentHTML('beforeend', '<i class="orb o1"></i><i class="orb o2"></i>'); }
  });
  if (!RM) Array.prototype.forEach.call(app.querySelectorAll('.hero-wrap,.stat'), tiltOn);
  var key = UI.view + '|' + UI.m + '|' + UI.y;
  revealInit(app, lv);
  if (key === FXV) return; FXV = key;
  fxWatch(2500);
  if (lv < 2 && !RM) { app.classList.remove('enter'); void app.offsetWidth; app.classList.add('enter'); clearTimeout(app._et); app._et = setTimeout(function () { app.classList.remove('enter'); }, 1100); }
  if (RM || lv >= 2) return;
  Array.prototype.forEach.call(app.querySelectorAll('.hero .big bdi,.hero .big2 bdi,.stat .v bdi'), function (el) {
    var t = el.textContent, m = t.match(/[\d,]+(\.\d+)?/); if (!m) return;
    var tgt = parseFloat(m[0].replace(/,/g, '')), dec = m[1] ? m[1].length - 1 : 0, pre = t.slice(0, m.index), post = t.slice(m.index + m[0].length);
    if (!(tgt > 0)) return; var t0 = null;
    function step(ts) { if (t0 === null) t0 = ts; var p = Math.min(1, (ts - t0) / 700), e = 1 - Math.pow(1 - p, 3); el.textContent = pre + Number(tgt * e).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + post; if (p < 1) requestAnimationFrame(step); else el.textContent = t; }
    requestAnimationFrame(step);
  });
}
// 3D tilt: one rAF-throttled pointer handler per element, writes CSS vars only
function tiltOn(el) {
  if (el._tilt) return; el._tilt = 1;
  var tgt = el.classList.contains('hero-wrap') ? el.firstChild : el, amp = tgt.classList.contains('hero') ? 1 : .55, raf = 0, ex = 0, ey = 0, rect = null;
  function apply() { raf = 0; if (fxLevel() >= 2 || !rect) return; var x = (ex - rect.left) / rect.width, y = (ey - rect.top) / rect.height; tgt.style.setProperty('--ry', ((x - .5) * -12 * amp).toFixed(2) + 'deg'); tgt.style.setProperty('--rx', ((y - .5) * 9 * amp).toFixed(2) + 'deg'); tgt.style.setProperty('--mx', (x * 100).toFixed(0) + '%'); tgt.style.setProperty('--my', (y * 100).toFixed(0) + '%'); tgt.style.setProperty('--px', ((x - .5) * 10).toFixed(1) + 'px'); tgt.style.setProperty('--py', ((y - .5) * 8).toFixed(1) + 'px'); }
  el.addEventListener('pointerenter', function () { rect = tgt.getBoundingClientRect(); }, { passive: true });
  el.addEventListener('pointermove', function (e) { if (!rect) rect = tgt.getBoundingClientRect(); ex = e.clientX; ey = e.clientY; if (!raf) raf = requestAnimationFrame(apply); }, { passive: true });
  function rest() { rect = null; tgt.style.setProperty('--rx', '0deg'); tgt.style.setProperty('--ry', '0deg'); tgt.style.setProperty('--px', '0px'); tgt.style.setProperty('--py', '0px'); }
  el.addEventListener('pointerleave', rest, { passive: true }); el.addEventListener('pointerup', rest, { passive: true }); el.addEventListener('pointercancel', rest, { passive: true });
}

document.addEventListener('toggle', function (ev) { var d = ev.target; if (!d || !d.getAttribute) return; var g = d.getAttribute('data-g'); if (!g) return; if (!UI.openG) UI.openG = {}; UI.openG[g] = d.open; }, true);
function render() {
  if (ENC.locked) return;
  applyTheme();
  showLock();
  if (lockInfo() && !unlocked) return;
  var r = rateFor(today()), ex = hasExact(today());
  var themeBtn = '<button class="ratepill" data-act="themetoggle" aria-label="تبديل الوضع الفاتح والداكن">' + (themeOf().mode === 'dark' ? '☀' : '🌙') + '</button>';
  var lockBtn = (lockInfo() || ENC.on) ? '<button class="ratepill" data-act="lockNow">🔒 قفل</button>' : '';
  var lb = S.settings.lastBackup, stale = !lb || (new Date(today()) - new Date(lb)) > 7 * 864e5;
  var h = '<header class="top"><h1>حساباتي<span class="spark"></span></h1><div class="actions" style="margin:0">' + fsPill() + drivePill() + themeBtn + lockBtn + '<button class="ratepill' + (stale ? ' warn' : '') + '" data-act="export" title="' + (lb ? 'آخر نسخة ' + esc(lb) : 'ما أخدت نسخة لسا') + '">⬇ نسخة احتياطية' + (lb ? ' <small><bdi>' + esc(lb) + '</bdi></small>' : '') + '</button><button class="ratepill' + (ex ? '' : ' warn') + '" data-act="rate">' + (ex ? 'سعر اليوم: <b><bdi>' + fmt(r, 2) + '</bdi></b> ل.س' : 'اكتب سعر صرف اليوم' + (r ? ' (آخر سعر <bdi>' + fmt(r, 2) + '</bdi>)' : '')) + '</button></div></header>';
  var MAIN = [['dash', 'الرئيسية'], ['tx', 'العمليات'], ['work', 'شغلي']], MORE = [['cal', 'التقويم', '📅'], ['save', 'المدخرات', '🐖'], ['debts', 'الديون', '🤝'], ['rep', 'التقارير', '📊'], ['set', 'الإعدادات', '⚙']];
  var inMore = MORE.some(function (t) { return t[0] === UI.view; });
  h += '<nav class="tabs">' + MAIN.map(function (t) { return '<button data-act="nav" data-v="' + t[0] + '" class="' + (UI.view === t[0] ? 'on' : '') + '">' + t[1] + '</button>'; }).join('') + '<button data-act="more" aria-expanded="' + (UI.more ? 'true' : 'false') + '" class="' + (inMore || UI.more ? 'on' : '') + '">' + (inMore ? MORE.filter(function (t) { return t[0] === UI.view; })[0][1] : 'المزيد') + ' ▾</button></nav>';
  if (UI.more) h += '<div class="morepanel">' + MORE.map(function (t) { return '<button data-act="nav" data-v="' + t[0] + '" class="' + (UI.view === t[0] ? 'on' : '') + '"><span class="mi">' + t[2] + '</span>' + t[1] + '</button>'; }).join('') + '</div>';
  var bn = [];
  if (!ex && UI.view !== 'set') bn.push('<div class="banner"><span>ما كتبت سعر الصرف لليوم. العمليات بين العملات بتنحسب على ' + (r ? 'آخر سعر (' + fmt(r, 2) + ')' : 'سعر غير موجود، فالتحويل مو ظاهر') + '.</span><button class="btn sm primary" data-act="rate">اكتب السعر</button></div>');
  if (FS.status === 'needperm') bn.push('<div class="banner"><span>المتصفح بدو إذنك من جديد ليكمل الحفظ بملف البيانات (' + esc(FS.name) + '). لحد ما تسمح، التغييرات بتنحفظ بالمتصفح بس. نصيحة: نزّل نسخة احتياطية أول، بعدين اسمح. إذا النسختين اختلفوا رح أسألك قبل ما أغيّر أي شي.</span><span class="actions" style="margin:0"><button class="btn sm" data-act="export">نزّل نسخة أول</button><button class="btn sm primary" data-act="fsgrant">اسمح بالوصول للملف</button></span></div>');
  else if (FS.status === 'bad') bn.push('<div class="banner"><span>' + esc(FS.err) + '. ما انكتب شي بالملف. اختار ملف تاني من الإعدادات.</span></div>');
  else if (FS.supported && FS.status === 'none' && UI.view !== 'set') bn.push('<div class="banner"><span>بياناتك هلق محفوظة بالمتصفح بس. اختار مكان على اللابتوب تنحفظ فيه كملف.</span><button class="btn sm primary" data-act="fspick">اختار مكان الحفظ</button></div>');
  if (stale && !UI.bkHide && UI.view !== 'set') bn.push('<div class="banner"><span><b>تذكير النسخة الاحتياطية:</b> ' + (lb ? 'آخر نسخة كانت قبل أكثر من أسبوع (<bdi>' + esc(lb) + '</bdi>).' : 'ما أخدت نسخة احتياطية لسا.') + ' نزّل نسخة هلق.</span><span class="actions" style="margin:0"><button class="btn sm primary" data-act="export">نزّل نسخة</button><button class="btn sm ghost" data-act="bkhide">لاحقا</button></span></div>');
  var dueList = S.debts.filter(function (d) { return d.due && leftDebt(d) > 0 && d.due <= iso(new Date(Date.now() + 3 * 864e5)); }).sort(function (a, b) { return a.due.localeCompare(b.due); });
  if (dueList.length && !UI.dueHide) bn.push('<div class="banner"><span><b>تذكير بالديون:</b> ' + dueList.slice(0, 4).map(function (d) { var od = d.due < today(); return esc(d.person) + ' (' + (d.dir === 'owe' ? 'عليك ' : 'إلك ') + money(leftDebt(d), d.cur) + ' · ' + (od ? 'متأخر منذ ' : 'استحقاق ') + '<bdi>' + d.due + '</bdi>)'; }).join('، ') + (dueList.length > 4 ? ' و' + (dueList.length - 4) + ' كمان' : '') + '</span><span class="actions" style="margin:0"><button class="btn sm primary" data-act="nav" data-v="debts">الديون</button><button class="btn sm ghost" data-act="duehide">إخفاء</button></span></div>');
  if (noRateNeeded()) bn.push('<div class="banner"><span>في عمليات بدون سعر صرف، فالأرقام المحوّلة ناقصة.</span></div>');
  if (bn.length && !UI.bnHide) h += (bn.length === 1 ? bn[0] : '<details class="bnbox"' + (UI.openG && UI.openG.bn ? ' open' : '') + ' data-g="bn"><summary><span>⚠ عندك <bdi>' + bn.length + '</bdi> تنبيهات</span></summary>' + bn.join('') + '</details>') + (bn.length > 1 ? '<div class="bnx"><button class="btn sm ghost" data-act="bnhide">إخفاء التنبيهات</button></div>' : '');
  h += ({ dash: viewDash, tx: viewTx, cal: viewCal, work: viewWork, save: viewSave, debts: viewDebts, rep: viewRep, set: viewSettings })[UI.view]();
  document.getElementById('app').innerHTML = h; fx();
  var bind = function (id, k) { var el = document.getElementById(id); if (!el) return; el.oninput = el.onchange = function () { UI.f[k] = el.value; var l = document.getElementById('txlist'); if (l) l.innerHTML = txListHtml(); }; };
  bind('fq', 'q'); bind('fcat', 'cat'); bind('ffrom', 'from'); bind('fto', 'to'); bind('fcur', 'cur'); bind('ftag', 'tag');
  var ca1 = document.getElementById('ca1'), ca2 = document.getElementById('ca2');
  if (ca1) { ca1.oninput = function () { setTheme({ a1: ca1.value }, false); }; ca1.onchange = function () { setTheme({ a1: ca1.value }, true); render(); }; }
  if (ca2) { ca2.oninput = function () { setTheme({ a2: ca2.value }, false); }; ca2.onchange = function () { setTheme({ a2: ca2.value }, true); render(); }; }
  var f = document.getElementById('impfile');
  if (f) f.onchange = function () {
    var file = f.files[0]; if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      decryptAny(rd.result).then(function (d) { if (!d) throw 0; confirmBox('الاسترجاع بيستبدل البيانات الحالية. متأكد؟ (بتنحفظ نسخة أمان من الحالية أول)', function () { downloadSnapshot(S, 'before-import'); var b = blank(); for (var k in b) if (!(k in d)) d[k] = b[k]; S = d; save(); toast('تم الاسترجاع'); render(); }); }).catch(function () { toast('الملف مو نسخة صالحة (أو العبارة غلط)'); });
    }; rd.readAsText(file);
  };
}

/* ---------- actions ---------- */
function find(arr, id) { return arr.filter(function (x) { return x.id === id; })[0]; }
function download(name, text, type) {
  var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function jobForm(kind, j) {
  var g = kind === 'group';
  openForm({
    title: (j ? 'تعديل ' : 'إضافة ') + (g ? 'مجموعة' : 'شغلة'),
    fields: [
      { k: 'title', label: g ? 'اسم المجموعة (مثلا اسم الشركة)' : 'اسم الشغلة', value: j ? j.title : '' },
      g ? null : { k: 'client', label: 'العميل', value: j ? j.client : '' },
      { k: 'due', label: g ? 'موعد الاستلام (اختياري)' : 'تاريخ التسليم', value: j ? j.due : '' },
      { k: 'price', label: g ? 'المبلغ الواحد للمجموعة كلها' : 'السعر', value: j ? j.price : '', inputmode: 'decimal' },
      { k: 'cur', label: 'العملة', type: 'select', options: CUR_OPT, value: j ? j.cur : 'USD' }
    ].filter(Boolean),
    validate: function (v) { return v.title.trim() ? '' : 'اكتب الاسم'; },
    onSave: function (v) {
      if (j) { j.title = v.title.trim(); j.client = (v.client || '').trim(); j.due = v.due.trim(); j.price = num(v.price); j.cur = v.cur; }
      else S.jobs.push({ id: uid(), kind: kind, title: v.title.trim(), client: (v.client || '').trim(), due: v.due.trim(), price: num(v.price), cur: v.cur, status: 'active', groupId: '', createdAt: today(), doneAt: '', payments: [] });
      save(); UI.wtab = 'active'; render();
    }
  });
}
function removePayTx(payId) { S.tx = S.tx.filter(function (t) { return t.payId !== payId; }); }
function saveForm(g) {
  openForm({ title: g ? 'تعديل هدف الادخار' : 'هدف ادخار جديد', fields: [{ k: 'name', label: 'اسم الهدف', value: g ? g.name : '' }, { k: 'target', label: 'المبلغ المطلوب (اختياري)', value: g ? g.target || '' : '', inputmode: 'decimal' }, { k: 'cur', label: 'العملة', type: 'select', options: CUR_OPT, value: g ? g.cur : 'USD' }],
    validate: function (v) { return v.name.trim() ? '' : 'اكتب اسم الهدف'; },
    onSave: function (v) { if (g) { g.name = v.name.trim(); g.target = num(v.target); g.cur = v.cur; } else S.saves.push({ id: uid(), name: v.name.trim(), target: num(v.target), cur: v.cur, createdAt: today(), moves: [] }); save(); render(); } });
}
function moveForm(g, type) {
  openForm({ title: (type === 'dep' ? 'إيداع في: ' : 'سحب من: ') + g.name, fields: [{ k: 'amt', label: 'المبلغ (' + curName(g.cur) + ')', inputmode: 'decimal' }, { k: 'date', label: 'التاريخ', type: 'date', value: today() }, { k: 'note', label: 'ملاحظة (اختياري)' }],
    validate: function (v) { var a = num(v.amt); if (a <= 0) return 'اكتب مبلغ صحيح'; if (type === 'wd' && a > savedOf(g)) return 'المبلغ أكبر من المدخّر (' + fmt(savedOf(g)) + ')'; return ''; },
    onSave: function (v) { g.moves = g.moves || []; g.moves.push({ id: uid(), type: type, amt: num(v.amt), date: v.date || today(), note: v.note.trim() }); save(); render(); } });
}
function recForm(r) {
  openForm({ title: r ? 'تعديل عملية متكررة' : 'عملية متكررة جديدة', fields: [
    { k: 'type', label: 'النوع', type: 'select', options: [['in', 'دخل'], ['out', 'مصروف']], value: r ? r.type : 'in' },
    { k: 'title', label: 'الوصف (مثلا راتب، اشتراك)', value: r ? r.title : '' },
    { k: 'amt', label: 'المبلغ', value: r ? r.amt : '', inputmode: 'decimal' },
    { k: 'cur', label: 'العملة', type: 'select', options: CUR_OPT, value: r ? r.cur : 'USD' },
    { k: 'cat', label: 'التصنيف / المصدر (اختياري)', value: r ? r.cat : '' },
    { k: 'day', label: 'يوم الشهر (1 إلى 31)', value: r ? r.day : '1', inputmode: 'numeric', hint: 'إذا الشهر أقصر بينحسب آخر يوم فيه' },
    { k: 'start', label: 'يبدأ من تاريخ', type: 'date', value: r ? r.start : today(), hint: 'إذا حطيت تاريخ قديم رح تنضاف الشهور الماضية كمان' },
    { k: 'end', label: 'ينتهي بتاريخ (اختياري)', type: 'date', value: r ? r.end : '' }],
    validate: function (v) { var d = num(v.day); return !v.title.trim() ? 'اكتب الوصف' : num(v.amt) <= 0 ? 'اكتب مبلغ صحيح' : (d < 1 || d > 31) ? 'اليوم من 1 لـ 31' : !v.start ? 'اختار تاريخ البداية' : ''; },
    onSave: function (v) {
      var rec = { id: r ? r.id : uid(), type: v.type, title: v.title.trim(), amt: num(v.amt), cur: v.cur, cat: v.cat.trim(), day: Math.round(num(v.day)), start: v.start, end: v.end || '', active: r ? r.active : true, done: r ? r.done : [] };
      if (r) S.rec[S.rec.indexOf(r)] = rec; else S.rec.push(rec);
      save(); runRec(); render();
    } });
}
function debtForm(d, dir) {
  openForm({ title: d ? 'تعديل الدين' : (dir === 'owe' ? 'دين عليّ' : 'دين إلي'), fields: [{ k: 'person', label: 'اسم الشخص', value: d ? d.person : '' }, { k: 'amt', label: 'المبلغ', value: d ? d.amt : '', inputmode: 'decimal' }, { k: 'cur', label: 'العملة', type: 'select', options: CUR_OPT, value: d ? d.cur : 'USD' }, { k: 'date', label: 'التاريخ', type: 'date', value: d ? d.date : today() }, { k: 'due', label: 'موعد الاستحقاق (اختياري)', type: 'date', value: d ? d.due || '' : '', hint: 'بيطلعلك تذكير بالأعلى قبل الموعد بـ 3 أيام' }, { k: 'note', label: 'ملاحظة (اختياري)', value: d ? d.note : '' }],
    validate: function (v) { return !v.person.trim() ? 'اكتب اسم الشخص' : num(v.amt) <= 0 ? 'اكتب مبلغ صحيح' : ''; },
    onSave: function (v) {
      if (d) { d.person = v.person.trim(); d.amt = num(v.amt); d.cur = v.cur; d.date = v.date; d.due = v.due || ''; d.note = v.note.trim(); }
      else S.debts.push({ id: uid(), dir: dir, person: v.person.trim(), amt: num(v.amt), cur: v.cur, date: v.date || today(), due: v.due || '', note: v.note.trim(), pays: [] });
      save(); render();
    } });
}
var A = {
  ftoggle: function () { UI.fopen = !UI.fopen; },
  wflat: function () { UI.wflat = !UI.wflat; },
  more: function () { UI.more = !UI.more; },
  fxq: function (e) { FXQ = e.v; try { localStorage.setItem('hesabati-fxq', FXQ); if (FXQ === 'auto') { FXA = 0; localStorage.removeItem('hesabati-fxauto'); } } catch (x) {} fxApply(); fxWatch(3500); },
  bnhide: function () { UI.bnHide = true; },
  nav: function (e) { UI.more = false; UI.view = e.v; UI.openJob = ''; if (e.v === 'cal') UI.day = UI.day || today(); },
  mprev: function () { var d = new Date(UI.y, UI.m - 1, 1); UI.y = d.getFullYear(); UI.m = d.getMonth(); UI.day = ''; },
  mnext: function () { var d = new Date(UI.y, UI.m + 1, 1); UI.y = d.getFullYear(); UI.m = d.getMonth(); UI.day = ''; },
  day: function (e) { UI.day = e.v; },
  txf: function (e) { UI.txf = e.v; },
  wtab: function (e) { UI.wtab = e.v; },
  rate: function () { askRate(today()); return 1; },
  dayrate: function () { askRate(UI.day); return 1; },
  addin: function () { txForm('in'); return 1; },
  addout: function () { txForm('out'); return 1; },
  txedit: function (e) { txForm(find(S.tx, e.id).type, find(S.tx, e.id)); return 1; },
  txdel: function (e) { confirmBox('تحذف هالعملية؟', function () { var t = find(S.tx, e.id); if (!t) return; var items = [{ coll: 'tx', rec: t }]; if (t.jobId) { var j = find(S.jobs, t.jobId); var p = j && find(j.payments, t.payId); if (p) { items.push({ coll: 'jobpay', parent: j.id, rec: p }); j.payments = j.payments.filter(function (x) { return x.id !== t.payId; }); } } var lb = (t.title || t.cat || 'عملية') + ' ' + fmt(t.amt) + ' ' + curName(t.cur); var tid = trashPut('عملية', lb, items); S.tx = S.tx.filter(function (x) { return x.id !== e.id; }); afterDelete(lb, tid); }); return 1; },
  addjob: function () { jobForm('job'); return 1; },
  addgroup: function () { jobForm('group'); return 1; },
  jedit: function (e) { jobForm(find(S.jobs, e.id).kind === 'group' ? 'group' : 'job', find(S.jobs, e.id)); return 1; },
  trestore: function (e) { restoreTrash(e.id); return 1; },
  tpurge: function (e) { confirmBox('تحذف هالعنصر نهائيا؟ ما بيرجع', function () { S.trash = S.trash.filter(function (x) { return x.id !== e.id; }); save(); render(); }); return 1; },
  tempty: function () { confirmBox('تفرّغ السلة نهائيا؟ ما بترجع', function () { S.trash = []; save(); render(); }); return 1; },
  bkhide: function () { UI.bkHide = true; },
  lockNow: function () { if (ENC.on) { encLockNow(); return 1; } unlocked = false; showLock(); return 1; },
  lockOn: function () { enableLock(); return 1; },
  lockOff: function () { disableLock(); return 1; },
  duehide: function () { UI.dueHide = true; },
  print: function () { window.print(); return 1; },
  rmode: function (e) { UI.rmode = e.v; },
  yprev: function () { UI.y--; },
  ynext: function () { UI.y++; },
  gomonth: function (e) { UI.m = +e.v; UI.view = 'tx'; UI.f = { q: '', cat: '', cur: '', from: '', to: '', tag: '' }; },
  themetoggle: function () { setTheme({ mode: themeOf().mode === 'dark' ? 'light' : 'dark' }, true); },
  preset: function (e) { var p = PRESETS[+e.v]; setTheme({ a1: p[1], a2: p[2] }, true); },
  themereset: function () { setTheme({ a1: '#5fd6b8', a2: '#7da4ff' }, true); },
  tagf: function (e) { UI.f = { q: '', cat: '', cur: '', from: '', to: '', tag: e.v }; UI.view = 'tx'; window.scrollTo(0, 0); },
  fclear: function () { UI.f = { q: '', cat: '', cur: '', from: '', to: '', tag: '' }; },
  addrec: function () { recForm(); return 1; },
  recedit: function (e) { recForm(find(S.rec, e.id)); return 1; },
  rectoggle: function (e) { var r = find(S.rec, e.id); r.active = !r.active; save(); runRec(); },
  recdel: function (e) { confirmBox('تحذف العملية المتكررة؟ (العمليات يلي انضافت قبل بتضل)', function () { var r = find(S.rec, e.id); var tid = trashPut('عملية متكررة', r.title, [{ coll: 'rec', rec: r }]); S.rec = S.rec.filter(function (x) { return x.id !== e.id; }); afterDelete(r.title, tid); }); return 1; },
  adddebt: function (e) { debtForm(null, e.v); return 1; },
  debtedit: function (e) { var d = find(S.debts, e.id); debtForm(d, d.dir); return 1; },
  debtdel: function (e) { confirmBox('تحذف هالدين مع تسديداته؟', function () { var d = find(S.debts, e.id); var tid = trashPut('دين', d.person, [{ coll: 'debts', rec: d }]); S.debts = S.debts.filter(function (x) { return x.id !== e.id; }); afterDelete(d.person, tid); }); return 1; },
  debtpay: function (e) {
    var d = find(S.debts, e.id);
    openForm({ title: (d.dir === 'owe' ? 'تسديد لـ ' : 'استلام من ') + d.person, fields: [{ k: 'amt', label: 'المبلغ (' + curName(d.cur) + ')', inputmode: 'decimal', hint: 'الباقي: ' + fmt(leftDebt(d)) }, { k: 'date', label: 'التاريخ', type: 'date', value: today() }],
      validate: function (v) { var a = num(v.amt); return a <= 0 ? 'اكتب مبلغ صحيح' : a > leftDebt(d) + 1e-9 ? 'المبلغ أكبر من الباقي' : ''; },
      onSave: function (v) { d.pays = d.pays || []; d.pays.push({ id: uid(), amt: num(v.amt), date: v.date || today() }); save(); render(); } }); return 1;
  },
  debtpaydel: function (e) { confirmBox('تحذف هالدفعة؟', function () { var d = find(S.debts, e.id), p = find(d.pays, e.v); var lb = 'دفعة ' + fmt(p.amt) + ' ' + curName(d.cur) + ' (' + d.person + ')'; var tid = trashPut('دفعة دين', lb, [{ coll: 'debtpay', parent: d.id, rec: p }]); d.pays = d.pays.filter(function (x) { return x.id !== e.v; }); afterDelete(lb, tid); }); return 1; },
  saveopen: function (e) { UI.view = 'save'; UI.openSave = e.id; window.scrollTo(0, 0); },
  saveclose: function () { UI.openSave = ''; },
  saveadd: function () { saveForm(); return 1; },
  saveedit: function (e) { saveForm(find(S.saves, e.id)); return 1; },
  savedel: function (e) { confirmBox('تحذف هدف الادخار مع كل حركاته؟', function () { var g = find(S.saves, e.id); var tid = trashPut('هدف ادخار', g.name, [{ coll: 'saves', rec: g }]); S.saves = S.saves.filter(function (x) { return x.id !== e.id; }); UI.openSave = ''; afterDelete(g.name, tid); }); return 1; },
  savedep: function (e) { moveForm(find(S.saves, e.id), 'dep'); return 1; },
  savewd: function (e) { moveForm(find(S.saves, e.id), 'wd'); return 1; },
  savemvdel: function (e) { confirmBox('تحذف هالحركة؟', function () { var g = find(S.saves, e.id), m = find(g.moves, e.v); var lb = (m.type === 'dep' ? 'إيداع ' : 'سحب ') + fmt(m.amt) + ' ' + curName(g.cur) + ' (' + g.name + ')'; var tid = trashPut('حركة ادخار', lb, [{ coll: 'savemove', parent: g.id, rec: m }]); g.moves = g.moves.filter(function (x) { return x.id !== e.v; }); afterDelete(lb, tid); }); return 1; },
  owedopen: function (e) { UI.view = 'work'; UI.openJob = e.id; window.scrollTo(0, 0); },
  openjob: function (e) { UI.openJob = e.id; window.scrollTo(0, 0); },
  closejob: function () { UI.openJob = ''; },
  jdone: function (e) { var j = find(S.jobs, e.id); var d = j.status === 'done'; j.status = d ? 'active' : 'done'; j.doneAt = d ? '' : today(); save(); },
  tdone: function (e) { var j = find(S.jobs, e.id); var d = j.status === 'done'; j.status = d ? 'active' : 'done'; j.doneAt = d ? '' : today(); save(); },
  jdel: function (e) {
    var j = find(S.jobs, e.id);
    confirmBox(j.kind === 'group' ? 'تحذف المجموعة مع كل شغلاتها؟' : 'تحذف هالشغلة؟', function () {
      var ids = [j.id].concat(j.kind === 'group' ? tasksOf(j.id).map(function (t) { return t.id; }) : []);
      var items = S.jobs.filter(function (x) { return ids.indexOf(x.id) >= 0; }).map(function (x) { return { coll: 'jobs', rec: x }; }), pids = [];
      items.forEach(function (it) { (it.rec.payments || []).forEach(function (p) { pids.push(p.id); }); });
      S.tx.filter(function (t) { return pids.indexOf(t.payId) >= 0; }).forEach(function (t) { items.push({ coll: 'tx', rec: t }); });
      var tid = trashPut(j.kind === 'group' ? 'مجموعة' : j.kind === 'task' ? 'شغلة' : 'شغلة', j.title, items);
      pids.forEach(function (p) { removePayTx(p); });
      S.jobs = S.jobs.filter(function (x) { return ids.indexOf(x.id) < 0; }); if (UI.openJob === j.id) UI.openJob = ''; afterDelete(j.title, tid);
    }); return 1;
  },
  addtask: function (e) {
    openForm({ title: 'شغلة جديدة تحت المجموعة', fields: [{ k: 'title', label: 'اسم الشغلة' }, { k: 'due', label: 'تاريخ التسليم (اختياري)' }], validate: function (v) { return v.title.trim() ? '' : 'اكتب الاسم'; },
      onSave: function (v) { S.jobs.push({ id: uid(), kind: 'task', title: v.title.trim(), client: '', due: v.due.trim(), price: 0, cur: 'USD', status: 'active', groupId: e.id, createdAt: today(), doneAt: '', payments: [] }); save(); render(); } }); return 1;
  },
  pay: function (e) {
    var j = find(S.jobs, e.id);
    openForm({ title: 'دفعة على: ' + j.title, fields: [{ k: 'amt', label: 'المبلغ اللي قبضته (' + curName(j.cur) + ')', inputmode: 'decimal' }, { k: 'date', label: 'تاريخ القبض', type: 'date', value: today() }, { k: 'personal', label: 'سجّلها كمان كدخل فريلانس بحسابي الشخصي', type: 'check', value: true }],
      validate: function (v) { return num(v.amt) > 0 ? '' : 'اكتب مبلغ صحيح'; },
      onSave: function (v) {
        var pid = uid(); j.payments = j.payments || []; j.payments.push({ id: pid, amt: num(v.amt), date: v.date || today() });
        if (v.personal) S.tx.push({ id: uid(), type: 'in', title: j.title, amt: num(v.amt), cur: j.cur, date: v.date || today(), cat: 'فريلانس', jobId: j.id, payId: pid });
        save(); render(); if (v.personal && j.cur !== 'USD' && !rateFor(v.date)) askRate(v.date);
      } }); return 1;
  },
  paydel: function (e) { confirmBox('تحذف هالدفعة؟ (بتنحذف كمان من الدخل الشخصي إذا كانت مسجلة فيه)', function () { var j = find(S.jobs, e.id), p = find(j.payments, e.v); var items = [{ coll: 'jobpay', parent: j.id, rec: p }]; S.tx.filter(function (t) { return t.payId === e.v; }).forEach(function (t) { items.push({ coll: 'tx', rec: t }); }); var lb = 'دفعة ' + fmt(p.amt) + ' ' + curName(j.cur) + ' (' + j.title + ')'; var tid = trashPut('دفعة', lb, items); j.payments = j.payments.filter(function (x) { return x.id !== e.v; }); removePayTx(e.v); afterDelete(lb, tid); }); return 1; },
  addwexp: function () {
    openForm({ title: 'مصروف شغل', fields: [{ k: 'title', label: 'على شو صرفت؟' }, { k: 'amt', label: 'المبلغ', inputmode: 'decimal' }, { k: 'cur', label: 'العملة', type: 'select', options: CUR_OPT, value: 'USD' }, { k: 'date', label: 'التاريخ', type: 'date', value: today() }],
      validate: function (v) { return v.title.trim() && num(v.amt) > 0 ? '' : 'اكتب الوصف والمبلغ'; },
      onSave: function (v) { S.wexp.push({ id: uid(), title: v.title.trim(), amt: num(v.amt), cur: v.cur, date: v.date || today() }); save(); UI.wtab = 'exp'; render(); } }); return 1;
  },
  wxdel: function (e) { confirmBox('تحذف هالمصروف؟', function () { var x = find(S.wexp, e.id); var tid = trashPut('مصروف شغل', x.title, [{ coll: 'wexp', rec: x }]); S.wexp = S.wexp.filter(function (y) { return y.id !== e.id; }); afterDelete(x.title, tid); }); return 1; },
  export: function () { S.settings.lastBackup = today(); save(); packData(S).then(function (t) { download('hesabati-backup-' + today() + (ENC.on ? '-enc' : '') + '.json', t, 'application/json'); toast(ENC.on ? 'تم تنزيل نسخة مشفّرة' : 'تم تنزيل النسخة'); }); return 1; },
  encon: function () { encEnable(); return 1; },
  encoff: function () { encDisable(); return 1; },
  encpass: function () { encChangePass(false); return 1; },
  encrec: function () { encNewRec(); return 1; },
  encplain: function () { confirmBox('بينزل ملف غير مشفّر ومقروء لأي حدا. تنزّل؟ احذفه بعد ما تخلص.', function () { download('hesabati-PLAIN-' + today() + '.json', JSON.stringify(S, null, 1), 'application/json'); }); return 1; },
  import: function () { document.getElementById('impfile').click(); return 1; },
  csv: function () {
    var rows = [['date', 'type', 'title', 'category', 'tags', 'amount', 'currency', 'rate_syp_per_usd', 'usd', 'syp']];
    S.tx.slice().sort(function (a, b) { return a.date.localeCompare(b.date); }).forEach(function (t) { rows.push([t.date, t.type, t.title, t.cat, (t.tags || []).join(' '), t.amt, t.cur, rateFor(t.date) || '', toUSD(t.amt, t.cur, t.date).toFixed(2), Math.round(toSYP(t.amt, t.cur, t.date))]); });
    download('hesabati-transactions.csv', '\ufeff' + rows.map(function (r) { return r.map(function (c) { c = String(c == null ? '' : c); if (/^[=+\-@]/.test(c)) c = "'" + c; return '"' + c.replace(/"/g, '""') + '"'; }).join(','); }).join('\n'), 'text/csv'); return 1;
  },
  opening: function () {
    openForm({ title: 'رصيد البداية', fields: [{ k: 'u', label: 'دولار', value: S.settings.openUSD || '', inputmode: 'decimal' }, { k: 's', label: 'ليرة سورية', value: S.settings.openSYP || '', inputmode: 'decimal' }],
      onSave: function (v) { S.settings.openUSD = num(v.u); S.settings.openSYP = num(v.s); save(); render(); } }); return 1;
  },
  cccopy: function () {
    var el = document.getElementById('ccprompt'); var done = function () { toast('اننسخ النص'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(el.value).then(done, function () { el.select(); document.execCommand('copy'); done(); });
    else { el.select(); document.execCommand('copy'); done(); }
    return 1;
  },
  fspick: function () { fsPick(); return 1; },
  safedl: function (e) { var x = safeList()[+e.v]; if (x) download('hesabati-' + x.tag + '-' + x.at.slice(0, 10) + (x.enc ? '-enc' : '') + '.json', x.enc || JSON.stringify(x.data, null, 1), 'application/json'); return 1; },
  drvsavecid: function () { var v = (document.getElementById('drvcid').value || '').trim(); if (v && !/\.apps\.googleusercontent\.com$/.test(v)) { toast('الـ Client ID لازم ينتهي بـ apps.googleusercontent.com'); return 1; } if (v !== DST.cid) { DST.cid = v; DST.on = false; DST.fileId = ''; DST.mod = ''; DST.hash = ''; tokClear(); DR.ready = false; dstSave(); DR.status = v ? 'off' : 'nocid'; } var hv = ((document.getElementById('drvhint') || {}).value || '').trim(); DST.hint = hv; dstSave(); toast('انحفظ'); return; },
  drvconnect: function () { var v = (document.getElementById('drvcid') || {}).value; if (v && v.trim() !== DST.cid) { A.drvsavecid(); } driveSyncNow(true); return 1; },
  drvpill: function () { if (DR.status === 'conflict') { toast('في قرار معلّق، دوس زامن من الإعدادات'); } DR.status = DR.status === 'conflict' ? 'ok' : DR.status; driveSyncNow(true); return 1; },
  drvdiag: function () { driveDiagRun(); return 1; },
  drvoff: function () { DST.on = false; DR.ready = false; tokClear(); clearTimeout(drvRefT); dstSave(); driveSet('off'); render(); return 1; },
  fsgrant: function () { fsGrant(); return 1; },
  wipe: function () { confirmBox('متأكد بدك تمسح كل البيانات؟ المسح بينتقل لملف الحفظ ولغوغل درايف كمان. بتنحفظ نسخة أمان قبل (آخر نسختين، قسم نسخ الأمان بالإعدادات).', function () { downloadSnapshot(S, 'before-wipe'); S = blank(); save(); render(); }); return 1; }
};
document.addEventListener('click', function (ev) {
  var el = ev.target.closest('[data-act]'); if (!el) return;
  var fn = A[el.getAttribute('data-act')]; if (!fn) return;
  var r = fn({ id: el.getAttribute('data-id'), v: el.getAttribute('data-v') });
  if (!r) { save(); render(); }
});
window.__hesabati = { get: function () { return S; }, fs: FS, dhash: dhash, dst: DST };
function bootApp() { ENC.booted = true; applyTheme(); runRec(); render(); fsInit(); driveInit(); showLock(); showWelcome(); }
if (ENC.locked) { applyTheme(); showEncLock(); } else bootApp();
})();
