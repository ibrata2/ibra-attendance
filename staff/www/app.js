// بصمة IBRA — تطبيق الموظفين (ويب + أندرويد + ايفون)
window.addEventListener('error', (e) => { try { toast('⚠️ ' + (e.message || 'خطأ')); } catch (x) {} });
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const KEY = 'ibra_staff_v1';
const Cap = window.Capacitor, native = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const DL = 'https://github.com/ibrata2/ibra-attendance/releases/latest/download/';
const CHAT_TTL = 3 * 864e5;

function blank() { return { cfg: null, sess: null, since: 0, employees: {}, punches: {}, days: {}, settings: {}, chat: {}, autoplay: true }; }
let db = load(), tab = 'chat', offset = 0, busy = false, lastCount = -1, ym = null;
const heard = new Set(), queue = [], startedAt = Date.now();
let playing = null;

function load() { try { return Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { return blank(); } }
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { // الذاكرة امتلت — نشيل الوسائط القديمة
    for (const m of Object.values(db.chat)) { if (m.ts < now() - 864e5) { delete m.audio; delete m.image; m.lost = true; } }
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e2) {}
  }
}
function now() { return Date.now() + offset; }
function toast(t) { const el = $('toast'); el.textContent = t; el.classList.remove('hidden'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.add('hidden'), 3500); }
const authH = (k) => { const h = { apikey: k, 'Content-Type': 'application/json' }; if (/^eyJ/.test(k)) h.Authorization = 'Bearer ' + k; return h; };
async function rpc(name, body, cfg) {
  cfg = cfg || db.cfg;
  const r = await fetch(cfg.u.replace(/\/+$/, '') + '/rest/v1/rpc/' + name, { method: 'POST', headers: authH(cfg.k), body: JSON.stringify(body) });
  if (r.status === 404) throw new Error('السحابة تحتاج تحديث كود SQL من برنامج البصمة');
  if (!r.ok) throw new Error('فشل الاتصال (' + r.status + ')');
  return r.json();
}

// ---------- قراءة رابط/رمز الدخول ----------
function parseLink(txt) {
  try {
    const h = String(txt).split('#')[1] || ''; const p = new URLSearchParams(h);
    const j = p.get('j'), u = p.get('u'), k = p.get('k');
    if (j && u && k && /^https:\/\//.test(u)) return { j, u, k };
  } catch (e) {}
  return null;
}
function takeHash() {
  const c = parseLink(location.href);
  if (c) { db.pending = c; save(); history.replaceState(null, '', location.pathname); }
}

// ---------- الدخول ----------
function renderLogin(msg) {
  $('nav').classList.add('hidden'); $('autoBtn').classList.add('hidden');
  const p = db.pending;
  $('main').innerHTML = `<div class="page">
    <div class="card about" style="margin-top:6px"><img src="icon.png"><h2 style="color:var(--gold2);margin:10px 0 2px">تطبيق الموظفين</h2>
      <p style="color:var(--muted);margin:0">الدردشة بين الفروع، حضور اليوم، وسجل بصماتك</p></div>
    ${p ? `<div class="card">
      <div style="color:var(--ok);text-align:center;margin-bottom:10px">✅ تم قراءة رمز المحل — اكتب كودك</div>
      <div class="field"><label>كود الموظف (نفس كود البصمة)</label><input id="code" class="code-in" inputmode="numeric" autocomplete="off" maxlength="10"></div>
      <button class="btn" id="go">دخول</button>
      <button class="btn ghost" id="rescan" style="margin-top:8px">مسح رمز ثاني</button></div>`
    : `<div class="card"><button class="btn" id="scan" style="font-size:18px;padding:16px">📷 مسح رمز الدخول</button>
      <div class="row" style="margin-top:8px"><button class="btn ghost" id="pick">🖼️ من صورة</button><button class="btn ghost" id="pasteShow">🔗 لصق الرابط</button></div>
      <div id="pasteBox" class="hidden" style="margin-top:10px"><div class="field"><textarea id="paste" rows="3" dir="ltr" placeholder="https://..."></textarea></div><button class="btn" id="pasteGo">متابعة</button></div></div>
      <div class="card"><b style="color:var(--gold2)">📖 طريقة الدخول</b><ol class="steps">
        <li>اطلب من الإدارة <b>رمز الدخول</b> (يطلع ببرنامج البصمة ← الإعدادات ← تطبيق الموظفين).</li>
        <li>امسحه بكاميرا الموبايل أو بزر <b>📷 مسح رمز الدخول</b>.</li>
        <li>اكتب <b>كودك</b> — مرة وحدة بس، والتطبيق يتذكرك.</li></ol></div>`}
    <div class="err" id="err">${esc(msg || '')}</div>
    ${native ? '' : `<div class="card"><b style="color:var(--gold2)">📲 نزّل التطبيق</b>
      <p style="color:var(--muted);font-size:13px;margin:6px 0 10px">أو استخدم هذا الرابط مباشرة: من قائمة المتصفح اختار <b>إضافة إلى الشاشة الرئيسية</b> ويصير مثل التطبيق.</p>
      <div class="row"><a class="btn ghost sm" style="flex:1;text-align:center;text-decoration:none" href="${DL}IBRA-Attendance-Staff.apk">🤖 أندرويد (APK)</a><a class="btn ghost sm" style="flex:1;text-align:center;text-decoration:none" href="${DL}IBRA-Attendance-Staff.ipa">🍎 ايفون (IPA)</a></div></div>`}
  </div>`;
  if (p) {
    const c = $('code'); setTimeout(() => c.focus(), 100);
    c.onkeydown = (e) => { if (e.key === 'Enter') login(); };
    $('go').onclick = login;
    $('rescan').onclick = () => { delete db.pending; save(); renderLogin(); };
  } else {
    $('scan').onclick = scanQR;
    $('pick').onclick = () => { const f = $('imgFile'); f.onchange = async () => { const file = f.files[0]; f.value = ''; if (!file) return; const im = new Image(); im.src = URL.createObjectURL(file); await im.decode().catch(() => {}); const t = decode(im, im.naturalWidth, im.naturalHeight); gotCode(t); }; f.click(); };
    $('pasteShow').onclick = () => $('pasteBox').classList.toggle('hidden');
    $('pasteGo').onclick = () => gotCode($('paste').value.trim());
  }
}
function gotCode(t) {
  const c = parseLink(t || '');
  if (!c) { $('err').textContent = t ? 'هذا مو رمز دخول بصمة IBRA' : 'ما لكينا رمز QR — صوّره أقرب وبوضوح'; return; }
  db.pending = c; save(); renderLogin();
}
async function login() {
  const code = $('code').value.trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  if (!code) return;
  $('go').disabled = true; $('go').textContent = '⏳ جاري الدخول…'; $('err').textContent = '';
  const p = db.pending;
  try {
    const dev = /iPhone|iPad/.test(navigator.userAgent) ? 'ايفون' : /Android/.test(navigator.userAgent) ? 'أندرويد' : 'متصفح';
    const r = await rpc('emp_login', { p_join: p.j, p_code: code, p_device: dev + (native ? ' (تطبيق)' : ' (رابط)') }, { u: p.u, k: p.k });
    if (r.error) throw new Error(r.error === 'bad_code' ? 'الكود غير صحيح' : r.error === 'blocked' ? 'الإدارة منعت دخولك للتطبيق' : 'رمز الدخول قديم — اطلب رمز جديد من الإدارة');
    db = Object.assign(blank(), { cfg: { u: p.u, k: p.k }, sess: { token: r.token, emp: r.emp, name: r.name }, autoplay: db.autoplay });
    save(); toast('أهلاً ' + r.name + ' 👋');
    startApp();
  } catch (e) {
    $('err').textContent = (e.message || 'فشل الدخول').replace('Failed to fetch', 'ما كو إنترنت');
    $('go').disabled = false; $('go').textContent = 'دخول';
  }
}
function logout(msg) {
  const tok = db.sess && db.sess.token, cfg = db.cfg;
  if (tok && !msg) rpc('emp_logout', { p_token: tok }, cfg).catch(() => {});
  const keep = db.autoplay; db = blank(); db.autoplay = keep; save(); renderLogin(msg);
}

// ---------- مسح QR ----------
function decode(src, w, h) {
  if (!w || !h) return null;
  const k = Math.min(1, 1000 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), r = jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' });
  return r && r.data ? r.data : null;
}
async function scanQR() {
  const ov = document.createElement('div'); ov.className = 'scan';
  ov.innerHTML = `<video playsinline autoplay muted></video><div class="scan-frame"></div><div class="scan-msg">وجّه الكاميرا على رمز الدخول</div><button class="btn ghost scan-x">إلغاء</button>`;
  document.body.appendChild(ov);
  let done = false, stream = null;
  const stop = () => { done = true; if (stream) stream.getTracks().forEach(t => t.stop()); ov.remove(); };
  ov.querySelector('.scan-x').onclick = stop;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
  catch (e) { stop(); $('err').textContent = 'ما كدرنا نفتح الكاميرا — اسمح للتطبيق بالكاميرا من الإعدادات، أو استخدم "من صورة"'; return; }
  const v = ov.querySelector('video'); v.srcObject = stream; await v.play().catch(() => {});
  const loop = () => { if (done) return; if (v.readyState >= 2) { const t = decode(v, v.videoWidth, v.videoHeight); if (t && parseLink(t)) { if (navigator.vibrate) navigator.vibrate(60); stop(); gotCode(t); return; } } setTimeout(loop, 180); };
  loop();
}

// ---------- المزامنة ----------
async function pull() {
  if (!db.sess || busy) return; busy = true;
  try {
    for (let i = 0; i < 10; i++) {
      const r = await rpc('emp_feed', { p_token: db.sess.token, p_since: db.since });
      if (r.error === 'logout') { busy = false; return logout('تم إخراجك من التطبيق — راجع الإدارة'); }
      if (r.now) offset = r.now - Date.now();
      const rows = r.rows || [];
      for (const x of rows) {
        db.since = Math.max(db.since, Number(x.srv));
        const coll = db[x.coll]; if (!coll) continue;
        if (x.deleted) delete coll[x.id]; else coll[x.id] = Object.assign({}, x.data, { _u: Number(x.updated_at) });
      }
      if (rows.length < 400) break;
    }
    const cut = now() - CHAT_TTL; for (const [id, m] of Object.entries(db.chat)) if (!m.ts || m.ts < cut) delete db.chat[id];
    save(); $('hdrSub').textContent = db.sess.name + ' • متصل';
    render(true);
  } catch (e) { $('hdrSub').textContent = db.sess.name + ' • ' + (navigator.onLine ? '⚠️ ' + e.message : '📴 بدون إنترنت'); }
  busy = false;
}

// ---------- الواجهة ----------
const S = () => Object.assign({}, L.DEFAULT_SETTINGS, db.settings.main || {});
const ctx = () => ({ settings: S(), punches: db.punches, days: db.days });
const emps = () => Object.values(db.employees).filter(e => !e._del && e.active !== false).sort((a, b) => String(a.name).localeCompare(b.name, 'ar'));
const money = (n) => `${Math.round(n || 0).toLocaleString('en-US')} ${S().currency || 'د.ع'}`;

function render(fromSync) {
  if (!db.sess) return renderLogin();
  if (tab === 'chat') { if (!$('chatList')) buildChat(); renderPresence(); renderChat(); }
  else if (!fromSync || tab === 'mine') ({ mine: renderMine, about: renderAbout })[tab]();
}
function buildChat() {
  $('main').innerHTML = `<div class="presence" id="presence"></div>
    <div class="chat"><div class="chat-list" id="chatList"></div>
      <div class="rec-bar hidden" id="recBar">🔴 جاري التسجيل… <b id="recTime">0:00</b> — ارفع إصبعك للإرسال</div>
      <div class="compose"><button class="cbtn mic" id="mic">🎤</button><button class="cbtn" id="imgBtn">🖼️</button>
        <input id="msg" maxlength="1000" placeholder="اكتب رسالة…" enterkeyhint="send"><button class="cbtn send" id="send">➤</button></div></div>`;
  lastCount = -1;
  $('send').onclick = sendText;
  $('msg').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); sendText(); } };
  $('imgBtn').onclick = () => { const f = $('imgFile'); f.onchange = () => { const file = f.files[0]; f.value = ''; if (file) sendImage(file); }; f.click(); };
  const b = $('mic');
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch (x) {} recStart(); });
  b.addEventListener('pointerup', () => recStop(false));
  b.addEventListener('pointercancel', () => recStop(true));
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}
function renderPresence() {
  const el = $('presence'); if (!el) return;
  const t = now(), order = { in: 0, out: 1, abs: 2, off: 3 };
  const rows = emps().map(e => {
    let r; try { r = L.dayInfo(e, L.currentShiftDate(e, t, S()), t, ctx()); } catch (x) { r = { status: 'na', adj: {} }; }
    let cls = 'abs', lbl = 'غائب';
    if (r.inP && !r.outP && !(r.adj && r.adj.manualOut)) { cls = 'in'; lbl = 'حاضر'; }
    else if (r.inP) { cls = 'out'; lbl = 'انصرف'; }
    else if (r.off || r.status === 'leave') { cls = 'off'; lbl = r.status === 'leave' ? 'إجازة' : 'عطلة'; }
    return { e, cls, lbl, r };
  }).sort((a, b) => order[a.cls] - order[b.cls]);
  el.innerHTML = rows.map(({ e, cls, lbl, r }) => `<div class="pp ${cls}"><div class="ring"><img src="${e.photo || 'icon.png'}"></div><b>${esc(e.name)}</b><small>${lbl}${cls === 'in' ? ' ' + L.timeText(r.inP.ts).replace(/ [صم]$/, '') : ''}</small></div>`).join('') || '<small style="color:var(--muted)">ما كو موظفين</small>';
}
function fmtDur(s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function dayName(ts) { const d = L.dateStr(ts), today = L.dateStr(now()); return d === today ? 'اليوم' : d === L.addDays(today, -1) ? 'أمس' : L.DAY_NAMES[L.weekday(d)] + ' ' + d; }
function renderChat() {
  const list = $('chatList'); if (!list) return;
  const me = 'emp_' + db.sess.emp;
  const ms = Object.values(db.chat).filter(m => m.ts > now() - CHAT_TTL).sort((a, b) => a.ts - b.ts);
  if (lastCount === ms.length && !list._dirty) return;
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  let html = '', last = '';
  for (const m of ms) {
    const dn = dayName(m.ts); if (dn !== last) { last = dn; html += `<div class="day-sep">${dn}</div>`; }
    const mine = m.dev === me;
    let body;
    if (m.kind === 'image') body = m.image ? `<img class="ci" data-img="${m.id}" src="${m.image}">${m.text ? `<div class="txt">${esc(m.text)}</div>` : ''}` : '<div class="txt" style="color:var(--muted)">🖼️ صورة (انحذفت من الذاكرة)</div>';
    else if (m.kind === 'voice') body = m.audio ? `<div class="voice"><button data-play="${m.id}">${playing && playing.id === m.id ? '⏸' : '▶'}</button><div class="bar"><i id="vb_${m.id}"></i></div><span>${fmtDur(m.dur)}</span></div>` : '<div class="txt" style="color:var(--muted)">🎤 رسالة صوتية</div>';
    else body = `<div class="txt">${esc(m.text)}</div>`;
    html += `<div class="msg ${mine ? 'me' : ''}"><div class="from">${mine ? 'أنا' : esc(m.from || '')}</div>${body}<div class="tm">${L.timeText(m.ts)}${m.pending ? ' ⏳' : ''}</div></div>`;
  }
  list.innerHTML = html || '<div class="day-sep" style="margin:auto">ما كو رسائل بعد</div>';
  list._dirty = false;
  list.querySelectorAll('[data-play]').forEach(b => b.onclick = () => togglePlay(b.dataset.play));
  list.querySelectorAll('[data-img]').forEach(im => { im.onload = () => { if (atBottom) list.scrollTop = list.scrollHeight; }; im.onclick = () => { const o = document.createElement('div'); o.className = 'overlay'; o.innerHTML = `<img src="${im.src}">`; o.onclick = () => o.remove(); document.body.appendChild(o); }; });
  if (atBottom || lastCount !== ms.length) list.scrollTop = list.scrollHeight;
  if (lastCount >= 0 && ms.length > lastCount) {
    for (const m of ms) if (m.dev !== me && m.ts > startedAt - 5000 && !heard.has(m.id)) { heard.add(m.id); if (m.kind === 'voice' && db.autoplay) queue.push(m.id); else ding(); }
    pump();
  } else for (const m of ms) heard.add(m.id);
  lastCount = ms.length;
}
function ding() { try { const ac = new (window.AudioContext || window.webkitAudioContext)(); [880, 1175].forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.connect(g); g.connect(ac.destination); const t = ac.currentTime + i * 0.12; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12); o.start(t); o.stop(t + 0.13); }); } catch (e) {} if (navigator.vibrate) navigator.vibrate(40); }

// تشغيل الصوت
function updBtn(id) { const b = document.querySelector(`[data-play="${id}"]`); if (b) b.textContent = playing && playing.id === id ? '⏸' : '▶'; }
function stopPlay() { if (playing) { playing.a.pause(); const id = playing.id; playing = null; updBtn(id); } }
function play(id, end) {
  const m = db.chat[id]; if (!m || !m.audio) { end && end(); return; }
  stopPlay(); const a = new Audio(m.audio); playing = { id, a }; updBtn(id);
  a.ontimeupdate = () => { const bar = $('vb_' + id); if (bar) bar.style.width = Math.min(100, a.currentTime / ((isFinite(a.duration) && a.duration) || m.dur || 1) * 100) + '%'; };
  const done = () => { if (playing && playing.id === id) { playing = null; updBtn(id); } end && end(); };
  a.onended = done; a.onerror = () => { toast('ما يكدر يشغّل هذا الصوت على هذا الجهاز'); done(); };
  a.play().catch(done);
}
function togglePlay(id) { if (playing && playing.id === id) return stopPlay(); queue.length = 0; play(id); }
function pump() { if (playing || !queue.length) return; play(queue.shift(), () => setTimeout(pump, 300)); }

// الإرسال
async function send(kind, text, media, dur) {
  const id = 'e_' + uid();
  db.chat[id] = { id, kind, text, audio: kind === 'voice' ? media : undefined, image: kind === 'image' ? media : undefined, dur, ts: now(), from: 'أنا', dev: 'emp_' + db.sess.emp, pending: true };
  heard.add(id); $('chatList') && ($('chatList')._dirty = true); renderChat();
  try {
    const r = await rpc('emp_send', { p_token: db.sess.token, p_id: id, p_kind: kind, p_text: text || '', p_media: media || null, p_dur: dur || 0 });
    if (r.error === 'logout') return logout('تم إخراجك من التطبيق — راجع الإدارة');
    if (r.error) throw new Error('الرسالة كبيرة أو غير صالحة');
    delete db.chat[id].pending; db.chat[id].ts = r.ts || db.chat[id].ts; save(); $('chatList')._dirty = true; renderChat(); setTimeout(pull, 300);
  } catch (e) { delete db.chat[id]; $('chatList')._dirty = true; renderChat(); toast('❌ ما انرسلت: ' + (e.message || '').replace('Failed to fetch', 'ما كو إنترنت')); }
}
function sendText() { const i = $('msg'), t = i.value.trim(); if (!t) return; i.value = ''; send('text', t.slice(0, 1000)); }
function shrink(file, max = 1280) {
  return new Promise((res, rej) => { const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => { const k = Math.min(1, max / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url); let q = 0.8, d = c.toDataURL('image/jpeg', q); while (d.length > 600000 && q > 0.4) { q -= 0.1; d = c.toDataURL('image/jpeg', q); } res(d); };
    im.onerror = () => rej(new Error('الملف مو صورة')); im.src = url; });
}
async function sendImage(f) { try { const d = await shrink(f); const t = $('msg').value.trim(); $('msg').value = ''; send('image', t, d); } catch (e) { toast('❌ ' + e.message); } }

// الضغط والتحدث
let rec = null;
async function recStart() {
  if (rec) return; rec = { chunks: [] };
  try { rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { rec = null; toast('🎤 اسمح للتطبيق باستخدام المايكروفون من إعدادات الموبايل'); return; }
  if (!rec) return;
  stopPlay();
  const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/aac', 'audio/webm'];
  const mt = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  rec.mr = new MediaRecorder(rec.stream, mt ? { mimeType: mt, audioBitsPerSecond: 32000 } : undefined);
  rec.mr.ondataavailable = (e) => { if (e.data && e.data.size && rec) rec.chunks.push(e.data); };
  rec.mr.start(250); rec.t0 = performance.now();
  $('mic').classList.add('rec'); $('recBar').classList.remove('hidden');
  rec.tm = setInterval(() => { const s = (performance.now() - rec.t0) / 1000; $('recTime').textContent = fmtDur(s); if (s >= 60) recStop(false); }, 200);
}
function recStop(cancel) {
  if (!rec) return; const r = rec; rec = null;
  clearInterval(r.tm); $('mic').classList.remove('rec'); $('recBar').classList.add('hidden');
  if (!r.mr) { r.stream && r.stream.getTracks().forEach(t => t.stop()); return; }
  const dur = (performance.now() - r.t0) / 1000;
  r.mr.onstop = () => {
    r.stream.getTracks().forEach(t => t.stop());
    if (cancel || dur < 0.6) { if (!cancel) toast('اضغط مطولاً على 🎤 وتكلم'); return; }
    const fr = new FileReader(); fr.onload = () => send('voice', '', fr.result, Math.round(dur * 10) / 10);
    fr.readAsDataURL(new Blob(r.chunks, { type: r.mr.mimeType || 'audio/webm' }));
  };
  r.mr.stop();
}

// بصمتي
function renderMine() {
  const meEmp = db.employees[db.sess.emp];
  const t = now(); ym = ym || L.dateStr(t).slice(0, 7);
  if (!meEmp) { $('main').innerHTML = '<div class="page"><div class="card">جاري التحميل…</div></div>'; return; }
  const s = L.monthSummary(meEmp, ym, t, ctx());
  $('main').innerHTML = `<div class="page">
    <div class="card row"><div style="flex:1"><b style="color:var(--gold2);font-size:17px">${esc(meEmp.name)}</b><br><small style="color:var(--muted)">الدوام ${L.hmText(meEmp.start)} — ${L.hmText(meEmp.end)}</small></div>
      <input type="month" id="ym" value="${ym}" style="background:var(--bg2);border:1px solid var(--line);color:var(--text);border-radius:10px;padding:8px"></div>
    <div class="stats">
      <div class="stat"><b>${s.present}</b><span>أيام حضور</span></div>
      <div class="stat"><b style="color:var(--warn)">${s.lateCount}</b><span>تأخير</span></div>
      <div class="stat"><b class="neg">${s.absentCount}</b><span>غياب</span></div>
      <div class="stat"><b>${s.earlyCount}</b><span>انصراف مبكر</span></div>
      <div class="stat"><b>${(s.workedMin / 60).toFixed(1)}</b><span>ساعات العمل</span></div>
      <div class="stat"><b class="neg" style="font-size:15px">${s.totalDed ? money(s.totalDed) : '—'}</b><span>الخصومات</span></div>
    </div>
    <div class="card" style="padding:4px 12px">${s.days.filter(r => !['na', 'future'].includes(r.status)).reverse().map(r => { const [st, cl] = L.STATUS[r.status] || ['—', 'muted'];
      return `<div class="dl"><span class="d">${L.DAY_NAMES[L.weekday(r.date)]}<br><small>${r.date.slice(5)}</small></span><span class="tag ${cl}">${st}</span><span class="sp"></span>
        <span>${r.inP ? L.timeText(r.inP.ts) : ''}${r.outP ? ' ← ' + L.timeText(r.outP.ts) : ''}${r.lateMin > S().graceIn && !r.off ? `<br><small style="color:var(--warn)">متأخر ${L.durText(r.lateMin)}</small>` : ''}</span>
        ${r.total ? `<span class="neg" style="font-size:12px">-${Math.round(r.total / 1000)} ألف</span>` : ''}</div>`; }).join('') || '<div style="padding:14px;color:var(--muted)">ما كو أيام بهذا الشهر</div>'}</div>
  </div>`;
  $('ym').onchange = () => { ym = $('ym').value || ym; renderMine(); };
}
function renderAbout() {
  $('main').innerHTML = `<div class="page">
    <div class="card"><div class="row"><div style="flex:1"><b>${esc(db.sess.name)}</b><br><small style="color:var(--muted)">داخل كموظف</small></div><button class="btn ghost sm" id="out">تسجيل خروج</button></div></div>
    ${native ? '' : `<div class="card"><b style="color:var(--gold2)">📲 نزّل التطبيق</b><div class="row" style="margin-top:10px"><a class="btn ghost sm" style="flex:1;text-align:center;text-decoration:none" href="${DL}IBRA-Attendance-Staff.apk">🤖 أندرويد</a><a class="btn ghost sm" style="flex:1;text-align:center;text-decoration:none" href="${DL}IBRA-Attendance-Staff.ipa">🍎 ايفون</a></div></div>`}
    <div class="card about"><img src="icon.png"><h3 style="color:var(--gold2)">بصمة IBRA — الموظفين</h3>
      <p>برمجة وتطوير <b style="color:var(--gold2)">ابراهيم الخزرجي</b></p>
      <a href="https://ibraprogram.netlify.app/" target="_blank">🌐 ibraprogram.netlify.app</a>
      <a href="https://t.me/ibraprogram" target="_blank">✈️ t.me/ibraprogram</a>
      <a href="https://www.tiktok.com/@ibraprogram" target="_blank">🎵 TikTok: ibraprogram</a>
      <a href="https://ibraprogram.netlify.app/requests" target="_blank">💡 اطلب تطبيقك</a></div></div>`;
  $('out').onclick = () => { if (confirm('تسجيل خروج من التطبيق؟')) logout(); };
}
function renderAuto() { const b = $('autoBtn'); b.classList.toggle('on', db.autoplay); b.textContent = db.autoplay ? '🔊 تلقائي' : '🔇 مطفي'; }

function startApp() {
  $('nav').classList.remove('hidden'); $('autoBtn').classList.remove('hidden'); renderAuto();
  $('hdrSub').textContent = db.sess.name;
  tab = 'chat'; document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  $('main').innerHTML = ''; render(); pull();
}
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => { tab = b.dataset.tab; document.querySelectorAll('#nav button').forEach(x => x.classList.toggle('active', x === b)); $('main').innerHTML = ''; render(); });
$('autoBtn').onclick = () => { db.autoplay = !db.autoplay; save(); renderAuto(); if (!db.autoplay) queue.length = 0; };
document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });
setInterval(() => { if (!document.hidden) pull(); }, 4000);
setInterval(() => { if (tab === 'chat') renderPresence(); }, 30000);

takeHash();
if (db.sess) startApp(); else renderLogin();
