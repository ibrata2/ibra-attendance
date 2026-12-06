// واجهة البصمة: حضور اليوم + دردشة الحاسبات (نص وصوت) — مفتوحة للجميع بدون كلمة مرور
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const MAX_REC = 60;            // أقصى مدة للرسالة الصوتية (ثانية)
  const startedAt = Date.now();  // الرسائل الأقدم من فتح البرنامج ما تشتغل تلقائياً
  const heard = new Set(), queue = [];
  let playing = null, lastCount = -1;

  const C = {
    db: () => App.db,
    me: () => App.db.local.deviceId,
    label: () => [App.db.local.branch || 'الفرع الرئيسي', App.db.local.deviceName || 'حاسبة'].join(' — ')
  };

  // ---------- حضور اليوم ----------
  function renderPresence() {
    const el = $('presence'); if (!el) return;
    const t = Sync.now(), S = App.db.settings.main;
    const ctx = { settings: S, punches: App.db.punches, days: App.db.days };
    const list = Object.values(App.db.employees).filter(e => !e._del && e.active !== false).sort((a, b) => String(a.name).localeCompare(b.name, 'ar'));
    let inN = 0;
    const order = { in: 0, out: 1, abs: 2, wait: 2, off: 3 };
    const rows = list.map(e => {
      const r = L.dayInfo(e, L.currentShiftDate(e, t, S), t, ctx);
      let cls, lbl;
      if (r.inP && !r.outP && !r.adj.manualOut) { cls = 'in'; lbl = 'حاضر'; inN++; }
      else if (r.inP) { cls = 'out'; lbl = 'انصرف'; }
      else if (r.off || r.status === 'leave') { cls = 'off'; lbl = r.status === 'leave' ? 'إجازة' : 'عطلة'; }
      else if (r.status === 'future' || r.status === 'waiting') { cls = 'abs'; lbl = 'غائب'; }
      else { cls = 'abs'; lbl = 'غائب'; }
      return { e, cls, lbl, r };
    }).sort((a, b) => order[a.cls] - order[b.cls]);
    el.innerHTML = rows.length ? rows.map(({ e, cls, lbl, r }) => `<div class="pp ${cls}" title="${esc(e.name)} — ${lbl}${r.inP ? ' • حضور ' + L.timeText(r.inP.ts) : ''}">
      <div class="ring"><img src="${e.photo || 'icon.png'}"></div><b>${esc(e.name)}</b><small>${lbl}${r.inP && cls === 'in' ? ' ' + L.timeText(r.inP.ts).replace(/ [صم]$/, '') : ''}</small></div>`).join('')
      : '<div style="color:var(--muted);padding:14px">ما كو موظفين بعد</div>';
    $('presenceCount').textContent = rows.length ? `${inN} حاضر من ${rows.filter(x => x.cls !== 'off').length}` : '';
  }

  // ---------- الدردشة ----------
  function messages() {
    const cut = Sync.now() - Sync.CHAT_TTL;
    return Object.values(App.db.chat || {}).filter(m => !m._del && m.ts > cut).sort((a, b) => a.ts - b.ts);
  }
  function fmtDur(s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function dayName(ts) { const d = L.dateStr(ts), today = L.dateStr(Sync.now()); return d === today ? 'اليوم' : d === L.addDays(today, -1) ? 'أمس' : L.DAY_NAMES[L.weekday(d)] + ' ' + d; }

  function renderChat() {
    const list = $('chatList'); if (!list) return;
    const linked = Sync.linked();
    $('chatHint').textContent = linked ? 'تنمسح الرسائل تلقائياً بعد 3 أيام' : '⚠️ الحاسبة مو مربوطة بالسحابة — الرسائل تبقى على هذي الحاسبة بس';
    const ms = messages();
    const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    let html = '', lastDay = '';
    for (const m of ms) {
      const dn = dayName(m.ts); if (dn !== lastDay) { lastDay = dn; html += `<div class="day-sep">${dn}</div>`; }
      const me = m.dev === C.me();
      html += `<div class="msg ${me ? 'me' : ''}" data-id="${m.id}"><div class="from">${me ? 'أنا' : '📍 ' + esc(m.from)}</div>
        ${m.kind === 'voice' ? `<div class="voice"><button data-play="${m.id}">${playing && playing.id === m.id ? '⏸' : '▶'}</button><div class="bar"><i id="vb_${m.id}"></i></div><span>${fmtDur(m.dur)}</span></div>` : `<div class="txt">${esc(m.text)}</div>`}
        <div class="tm">${L.timeText(m.ts)}</div></div>`;
    }
    list.innerHTML = html || '<div class="day-sep" style="margin:auto">ما كو رسائل — اكتب أو اضغط 🎤 مطولاً وتكلم</div>';
    list.querySelectorAll('[data-play]').forEach(b => b.onclick = () => togglePlay(b.dataset.play));
    if (atBottom || lastCount !== ms.length) list.scrollTop = list.scrollHeight;
    // رسائل جديدة من حاسبات ثانية
    if (lastCount >= 0 && ms.length > lastCount) {
      const fresh = ms.filter(m => m.dev !== C.me() && m.ts > startedAt && !heard.has(m.id));
      for (const m of fresh) {
        heard.add(m.id);
        if (m.kind === 'voice' && autoOn()) queue.push(m.id);
        else ding();
      }
      pump();
    }
    lastCount = ms.length;
  }
  function ding() { try { const ac = new AudioContext(); [880, 1175].forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.connect(g); g.connect(ac.destination); const t = ac.currentTime + i * 0.12; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12); o.start(t); o.stop(t + 0.13); }); } catch (e) {} }

  // ---------- تشغيل الصوت ----------
  function autoOn() { return App.db.local.chatAutoplay !== false; }
  function renderAutoBtn() { const b = $('chatAuto'); b.classList.toggle('on', autoOn()); b.textContent = autoOn() ? '🔊 تشغيل تلقائي' : '🔇 التشغيل التلقائي مطفي'; }
  function stopPlaying() { if (playing) { playing.audio.pause(); const id = playing.id; playing = null; updateBtn(id); } }
  function updateBtn(id) { const b = document.querySelector(`[data-play="${id}"]`); if (b) b.textContent = playing && playing.id === id ? '⏸' : '▶'; if (!playing || playing.id !== id) { const bar = $('vb_' + id); if (bar) bar.style.width = '0'; } }
  function play(id, onEnd) {
    const m = (App.db.chat || {})[id]; if (!m || !m.audio) { onEnd && onEnd(); return; }
    stopPlaying();
    const a = new Audio(m.audio); playing = { id, audio: a }; updateBtn(id);
    a.ontimeupdate = () => { const bar = $('vb_' + id); if (bar && a.duration && isFinite(a.duration)) bar.style.width = (a.currentTime / a.duration * 100) + '%'; else if (bar && m.dur) bar.style.width = Math.min(100, a.currentTime / m.dur * 100) + '%'; };
    const done = () => { if (playing && playing.id === id) { playing = null; updateBtn(id); } onEnd && onEnd(); };
    a.onended = done; a.onerror = done;
    a.play().then(() => { window.__lastPlayed = id; }).catch(done);
  }
  function togglePlay(id) { if (playing && playing.id === id) { stopPlaying(); return; } queue.length = 0; play(id); }
  function pump() { if (playing || !queue.length) return; const id = queue.shift(); play(id, () => setTimeout(pump, 300)); }

  // ---------- الإرسال ----------
  function send(rec) {
    rec = Object.assign({ id: 'm_' + uid(), ts: Sync.now(), from: C.label(), dev: C.me() }, rec);
    rec._u = rec.ts;
    App.db.chat[rec.id] = rec; heard.add(rec.id);
    Sync.markDirty('chat', rec.id); App.saveSoon();
    renderChat(); setTimeout(() => Sync.run(), 150);
  }
  function sendText() {
    const inp = $('chatInput'), t = inp.value.trim(); if (!t) return;
    send({ kind: 'text', text: t.slice(0, 1000) }); inp.value = ''; inp.focus();
  }

  // ---------- الضغط والتحدث ----------
  let rec = null;
  async function recStart(ev) {
    ev.preventDefault(); if (rec) return;
    const btn = $('pttBtn');
    rec = { cancelled: false, chunks: [], t0: 0 };
    try {
      rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (e) { rec = null; return alertMic(); }
    if (!rec) return;   // انرفع الزر قبل ما تشتغل المايك
    stopPlaying();
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    rec.mr = new MediaRecorder(rec.stream, mime ? { mimeType: mime, audioBitsPerSecond: 24000 } : undefined);
    rec.mr.ondataavailable = (e) => { if (e.data && e.data.size) rec && rec.chunks.push(e.data); };
    rec.mr.start(250); rec.t0 = performance.now();
    btn.classList.add('rec'); $('recBar').classList.remove('hidden');
    rec.timer = setInterval(() => {
      const s = (performance.now() - rec.t0) / 1000; $('recTime').textContent = fmtDur(s);
      if (s >= MAX_REC) recStop();
    }, 200);
  }
  function recStop(cancel) {
    if (!rec) return;
    const r = rec; rec = null;
    clearInterval(r.timer); $('pttBtn').classList.remove('rec'); $('recBar').classList.add('hidden');
    if (!r.mr) { r.stream && r.stream.getTracks().forEach(t => t.stop()); return; }
    const dur = (performance.now() - r.t0) / 1000;
    r.mr.onstop = () => {
      r.stream.getTracks().forEach(t => t.stop());
      if (cancel || dur < 0.6) { if (!cancel) App.toast && App.toast('اضغط مطولاً على 🎤 وتكلم'); return; }
      const blob = new Blob(r.chunks, { type: r.mr.mimeType || 'audio/webm' });
      const fr = new FileReader();
      fr.onload = () => send({ kind: 'voice', audio: fr.result, dur: Math.round(dur * 10) / 10 });
      fr.readAsDataURL(blob);
    };
    r.mr.stop();
  }
  function alertMic() { const b = $('recBar'); b.classList.remove('hidden'); b.innerHTML = '⚠️ ما كدرنا نشغّل المايكروفون — تأكد أنه موصول ومسموح بإعدادات الخصوصية بالويندوز'; setTimeout(() => { b.classList.add('hidden'); b.innerHTML = '<i></i> جاري التسجيل… <b id="recTime">0:00</b> — ارفع للإرسال، أو اسحب بعيد للإلغاء'; }, 5000); }

  // ---------- التنظيف (3 أيام) ----------
  function pruneLocal() {
    const cut = Sync.now() - Sync.CHAT_TTL; let n = 0;
    for (const [id, m] of Object.entries(App.db.chat || {})) if (!m.ts || m.ts < cut) { delete App.db.chat[id]; if (App.db.meta.dirty) delete App.db.meta.dirty['chat:' + id]; n++; }
    if (n) App.saveSoon();
  }

  function init() {
    App.db.chat = App.db.chat || {};
    if (!App.db.local.deviceId) { App.db.local.deviceId = 'd_' + uid(); App.saveSoon(); }
    pruneLocal();
    for (const m of messages()) heard.add(m.id);
    $('chatSend').onclick = sendText;
    $('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendText(); } e.stopPropagation(); });
    $('chatAuto').onclick = () => { App.db.local.chatAutoplay = !autoOn(); App.saveSoon(); renderAutoBtn(); if (!autoOn()) { queue.length = 0; } };
    const b = $('pttBtn');
    b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); recStart(e); });
    b.addEventListener('pointerup', (e) => { const r = b.getBoundingClientRect(); const far = e.clientX < r.left - 90 || e.clientX > r.right + 90 || e.clientY < r.top - 90; recStop(far); });
    b.addEventListener('pointercancel', () => recStop(true));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    renderAutoBtn(); renderPresence(); renderChat();
    setInterval(() => { if (Sync.linked() && !document.hidden) Sync.run(); }, 4000);   // الدردشة تتحدث كل 4 ثواني
    setInterval(() => { pruneLocal(); Sync.purgeChat(); renderChat(); }, 3600e3);
    setTimeout(() => Sync.purgeChat(), 15000);
    setInterval(renderPresence, 30000);
  }
  window.Board = { init, renderPresence, renderChat };
})();
