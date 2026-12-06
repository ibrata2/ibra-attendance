// بصمة IBRA — العملية الرئيسية
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, nativeImage, Notification, screen, shell, session, protocol, net, clipboard } = require('electron');
const { pathToFileURL } = require('url');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const APP_ID = 'com.ibraprogram.attendance';
app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null, tray = null, quitting = false;
const alertWins = new Set();
const DATA_DIR = () => app.getPath('userData');
const DB_FILE = () => path.join(DATA_DIR(), 'data.json');
const PHOTO_DIR = () => path.join(DATA_DIR(), 'photos');
const BACKUP_DIR = () => path.join(DATA_DIR(), 'backups');
const ICON = path.join(__dirname, 'app', 'icon.png');
const startHidden = process.argv.includes('--hidden');

function ensureDirs() {
  for (const d of [DATA_DIR(), PHOTO_DIR(), BACKUP_DIR()]) fs.mkdirSync(d, { recursive: true });
}

// ---------- قاعدة البيانات المحلية (ملف JSON مع كتابة آمنة) ----------
function readDB() {
  for (const f of [DB_FILE(), DB_FILE() + '.bak']) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { /* try next */ }
  }
  return null;
}
function writeDB(obj) {
  const tmp = DB_FILE() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  if (fs.existsSync(DB_FILE())) { try { fs.copyFileSync(DB_FILE(), DB_FILE() + '.bak'); } catch (e) {} }
  fs.renameSync(tmp, DB_FILE());
  dailyBackup();
}
function dailyBackup() {
  try {
    const d = new Date(); const name = `backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
    const target = path.join(BACKUP_DIR(), name);
    if (!fs.existsSync(target)) {
      fs.copyFileSync(DB_FILE(), target);
      const files = fs.readdirSync(BACKUP_DIR()).filter(f => f.startsWith('backup-')).sort();
      while (files.length > 30) fs.unlinkSync(path.join(BACKUP_DIR(), files.shift()));
    }
  } catch (e) {}
}

// ---------- النافذة الرئيسية ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 1000, minHeight: 680,
    backgroundColor: '#0b0b0d', icon: ICON, show: false, autoHideMenuBar: true,
    title: 'بصمة IBRA',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.setMenu(null);
  win.loadURL('app://ibra/index.html');
  win.once('ready-to-show', () => { if (!startHidden) { win.show(); win.focus(); } });
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); trayHint(); }
  });
}
let hinted = false;
function trayHint() {
  if (hinted || !Notification.isSupported()) return; hinted = true;
  new Notification({ title: 'بصمة IBRA', body: 'البرنامج يعمل بجانب الساعة. اضغط على الأيقونة لفتح شاشة البصمة.', icon: ICON }).show();
}
function showMain(route) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  if (route) win.webContents.send('navigate', route);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('بصمة IBRA — حضور وانصراف الموظفين');
  const menu = Menu.buildFromTemplate([
    { label: 'فتح شاشة البصمة', click: () => showMain('punch') },
    { label: 'التقارير 🔒', click: () => showMain('reports') },
    { label: 'الإعدادات 🔒', click: () => showMain('settings') },
    { type: 'separator' },
    { label: 'خروج من البرنامج 🔒', click: () => { showMain(); win.webContents.send('request-quit'); } }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => showMain('punch'));
}

// ---------- نافذة التنبيه الكبيرة ----------
// ---------- أصوات التنبيه المخصصة ----------
const SOUND_DIR = () => path.join(DATA_DIR(), 'sounds');
const SOUND_KINDS = ['alert', 'toast'];
function soundMeta() { try { return JSON.parse(fs.readFileSync(path.join(SOUND_DIR(), 'meta.json'), 'utf8')); } catch (e) { return {}; } }
function soundFile(kind) {
  if (!SOUND_KINDS.includes(kind)) return null;
  try { const f = fs.readdirSync(SOUND_DIR()).find(n => n.startsWith(kind + '.') && n !== 'meta.json'); return f ? path.join(SOUND_DIR(), f) : null; } catch (e) { return null; }
}
function soundUrl(kind) { const f = soundFile(kind); return f ? 'app://ibra/usersound/' + kind + '?v=' + fs.statSync(f).mtimeMs : null; }
ipcMain.handle('sound:info', () => { const m = soundMeta(); const o = { events: m.events || {} }; for (const k of SOUND_KINDS) o[k] = { name: soundFile(k) ? (m[k] || 'صوت مخصص') : null, url: soundUrl(k) }; o.volume = m.volume == null ? 1 : m.volume; return o; });
ipcMain.handle('sound:pick', async (e, kind) => {
  if (!SOUND_KINDS.includes(kind)) return null;
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: 'اختيار صوت التنبيه', properties: ['openFile'], filters: [{ name: 'ملفات الصوت', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus', 'webm'] }] });
  if (res.canceled || !res.filePaths[0]) return null;
  const src = res.filePaths[0], ext = path.extname(src).toLowerCase() || '.mp3';
  if (fs.statSync(src).size > 15 * 1048576) return { error: 'الملف كبير — اختار صوت أقل من 15 ميغا' };
  fs.mkdirSync(SOUND_DIR(), { recursive: true });
  const old = soundFile(kind); if (old) fs.unlinkSync(old);
  fs.copyFileSync(src, path.join(SOUND_DIR(), kind + ext));
  const m = soundMeta(); m[kind] = path.basename(src); fs.writeFileSync(path.join(SOUND_DIR(), 'meta.json'), JSON.stringify(m));
  return { name: m[kind], url: soundUrl(kind) };
});
ipcMain.handle('sound:reset', (e, kind) => { const f = soundFile(kind); if (f) fs.unlinkSync(f); const m = soundMeta(); delete m[kind]; try { fs.writeFileSync(path.join(SOUND_DIR(), 'meta.json'), JSON.stringify(m)); } catch (er) {} return true; });
ipcMain.handle('sound:volume', (e, v) => { fs.mkdirSync(SOUND_DIR(), { recursive: true }); const m = soundMeta(); m.volume = Math.max(0, Math.min(1, Number(v))); fs.writeFileSync(path.join(SOUND_DIR(), 'meta.json'), JSON.stringify(m)); return true; });
// لكل نوع إشعار صوت يختاره المستخدم: default / rec1..rec4 (التسجيلات الجاهزة) / custom1 / custom2 (ملفاته)
const SOUND_EVENTS = ['pre_in', 'start', 'grace', 'late', 'pre_out', 'end', 'auto'];
const BUILTIN = ['rec1', 'rec2', 'rec3', 'rec4'];
function choiceUrl(c) {
  if (BUILTIN.includes(c)) return 'app://ibra/sounds/' + c + '.mp3';
  if (c === 'custom1') return soundUrl('alert');
  if (c === 'custom2') return soundUrl('toast');
  return null;
}
function soundOpts(kind, event) {
  const m = soundMeta(), ev = (m.events || {});
  let url = null;
  if (event && ev[event]) url = choiceUrl(ev[event]);
  else url = soundUrl(kind);   // التوافق مع الإعداد القديم (صوت واحد للتنبيه الكبير وواحد للصغير)
  return { sound: url, volume: m.volume == null ? 1 : m.volume };
}
ipcMain.handle('sound:event', (e, ev, choice) => {
  if (!SOUND_EVENTS.includes(ev)) return false;
  fs.mkdirSync(SOUND_DIR(), { recursive: true });
  const m = soundMeta(); m.events = m.events || {};
  if (!choice || choice === 'auto-legacy') delete m.events[ev]; else m.events[ev] = choice;
  fs.writeFileSync(path.join(SOUND_DIR(), 'meta.json'), JSON.stringify(m)); return true;
});
ipcMain.handle('sound:choiceUrl', (e, c) => choiceUrl(c));

function closeAlertsFor(empId) { for (const w of [...alertWins]) if (w._emp === empId && !w.isDestroyed()) w.close(); }
function showAlert(opts) {
  if (opts.empId) closeAlertsFor(opts.empId);   // التنبيه الجديد يحل محل القديم لنفس الموظف
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const w = Math.min(760, width - 40), h = 430;
  const a = new BrowserWindow({
    width: w, height: h, x: Math.round((width - w) / 2), y: Math.round((height - h) / 2),
    frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: false, show: false,
    backgroundColor: '#0b0b0d', icon: ICON, title: 'تنبيه — بصمة IBRA',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
  });
  a.setAlwaysOnTop(true, 'screen-saver');
  a.loadURL('app://ibra/alert.html?d=' + encodeURIComponent(Buffer.from(JSON.stringify(Object.assign({}, opts, soundOpts('alert', opts.event)))).toString('base64')));
  a.once('ready-to-show', () => { a.show(); a.focus(); a.flashFrame(true); });
  a._emp = opts.empId;
  alertWins.add(a);
  a.on('closed', () => alertWins.delete(a));
}

// ---------- IPC ----------
ipcMain.handle('db:load', () => readDB());
ipcMain.handle('db:save', (e, obj) => { writeDB(obj); return true; });
ipcMain.handle('photo:save', (e, id, dataUrl) => {
  const b64 = String(dataUrl).split(',')[1] || '';
  const file = path.join(PHOTO_DIR(), id.replace(/[^\w-]/g, '') + '.jpg');
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  return true;
});
ipcMain.handle('photo:get', (e, id) => {
  const file = path.join(PHOTO_DIR(), String(id).replace(/[^\w-]/g, '') + '.jpg');
  if (!fs.existsSync(file)) return null;
  return 'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64');
});
ipcMain.handle('photo:delete', (e, id) => {
  const file = path.join(PHOTO_DIR(), String(id).replace(/[^\w-]/g, '') + '.jpg');
  try { fs.unlinkSync(file); } catch (er) {}
  return true;
});
ipcMain.handle('hash', (e, text) => crypto.createHash('sha256').update('ibra-att::' + text).digest('hex'));
ipcMain.handle('alert:show', (e, opts) => { showAlert(opts); return true; });
ipcMain.handle('alert:closeFor', (e, empId) => { closeAlertsFor(empId); return true; });
ipcMain.handle('alert:close', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); return true; });
ipcMain.handle('alert:action', (e, action) => {
  const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close();
  if (action === 'open') { showMain('punch'); return true; }
  if (action && action.startsWith('punch-out:')) { showMain(); win.webContents.send('quick-punch', { type: 'out', empId: action.slice(10) }); }
  if (action && action.startsWith('punch-in:')) { showMain(); win.webContents.send('quick-punch', { type: 'in', empId: action.slice(9) }); }
  return true;
});
// إشعار صغير بزاوية الشاشة جنب الساعة — نافذة من البرنامج نفسه (أضمن من إشعارات ويندوز)
const toastWins = [];
function showToast(title, body, ev) {
  const wa = screen.getPrimaryDisplay().workArea, W = 380, H = 96, gap = 10;
  const idx = toastWins.length;
  const t = new BrowserWindow({
    width: W, height: H, x: wa.x + wa.width - W - 16, y: wa.y + wa.height - (H + gap) * (idx + 1) - 6,
    frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, show: false, focusable: false, transparent: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
  });
  t.setAlwaysOnTop(true, 'screen-saver');
  t.loadURL('app://ibra/toast.html?d=' + encodeURIComponent(Buffer.from(JSON.stringify(Object.assign({ title, body }, soundOpts('toast', ev)))).toString('base64')));
  t.once('ready-to-show', () => t.showInactive());
  toastWins.push(t);
  t.on('closed', () => { const i = toastWins.indexOf(t); if (i >= 0) toastWins.splice(i, 1); });
}
ipcMain.handle('notify', (e, title, body, ev) => { showToast(title, body, ev); return true; });
ipcMain.handle('app:quit', () => { quitting = true; app.quit(); return true; });
ipcMain.handle('app:hide', () => { if (win) win.hide(); return true; });
ipcMain.handle('app:info', () => ({ version: app.getVersion(), dataDir: DATA_DIR(), autostart: app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin }));
ipcMain.handle('app:autostart', (e, on) => {
  app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] });
  return true;
});
ipcMain.handle('open:external', (e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return true; });
ipcMain.handle('clipboard:write', (e, t) => { clipboard.writeText(String(t)); return true; });
ipcMain.handle('qr:make', async (e, text) => require('qrcode').toDataURL(String(text), { errorCorrectionLevel: 'M', margin: 2, width: 420, color: { dark: '#000000', light: '#ffffff' } }));
ipcMain.handle('open:dataDir', () => { shell.openPath(DATA_DIR()); return true; });
// ---------- إذن المايكروفون والكاميرا من الويندوز ----------
const CAP_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\';
function regQuery(hive, key) {
  return new Promise((res) => {
    if (process.platform !== 'win32') return res(null);
    require('child_process').execFile('reg', ['query', hive + '\\' + key, '/v', 'Value'], { windowsHide: true }, (err, out) => {
      if (err) return res(null); const m = /Value\s+REG_SZ\s+(\w+)/i.exec(out || ''); res(m ? m[1] : null);
    });
  });
}
function regSet(hive, key) {
  return new Promise((res) => require('child_process').execFile('reg', ['add', hive + '\\' + key, '/v', 'Value', '/t', 'REG_SZ', '/d', 'Allow', '/f'], { windowsHide: true }, (err) => res(!err)));
}
ipcMain.handle('perm:status', async (e, cap) => {
  cap = cap === 'webcam' ? 'webcam' : 'microphone';
  return { machine: await regQuery('HKLM', CAP_KEY + cap), user: await regQuery('HKCU', CAP_KEY + cap), desktop: await regQuery('HKCU', CAP_KEY + cap + '\\NonPackaged'), win: process.platform === 'win32' };
});
// يفعّل الإذن للمستخدم الحالي بدون صلاحيات أدمن، وإذا كان مقفول على مستوى الجهاز يطلب تأكيد الويندوز (UAC) مرة وحدة
ipcMain.handle('perm:fix', async (e, cap) => {
  cap = cap === 'webcam' ? 'webcam' : 'microphone';
  if (process.platform !== 'win32') return { ok: false };
  await regSet('HKCU', CAP_KEY + cap);
  await regSet('HKCU', CAP_KEY + cap + '\\NonPackaged');
  let elevated = false;
  if ((await regQuery('HKLM', CAP_KEY + cap)) === 'Deny') {
    elevated = true;
    const cmd = `reg add "HKLM\\${CAP_KEY}${cap}" /v Value /t REG_SZ /d Allow /f`;
    await new Promise((res) => require('child_process').execFile('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command',
      `Start-Process -FilePath cmd.exe -ArgumentList '/c ${cmd.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait`], { windowsHide: true }, () => res()));
  }
  return { ok: true, elevated, machine: await regQuery('HKLM', CAP_KEY + cap), user: await regQuery('HKCU', CAP_KEY + cap), desktop: await regQuery('HKCU', CAP_KEY + cap + '\\NonPackaged') };
});
ipcMain.handle('perm:openSettings', (e, cap) => { shell.openExternal(cap === 'webcam' ? 'ms-settings:privacy-webcam' : 'ms-settings:privacy-microphone'); return true; });

// تصدير Excel
ipcMain.handle('excel:export', async (e, payload) => {
  const { filename, sheets } = payload;
  const res = await dialog.showSaveDialog(win, {
    title: 'حفظ التقرير', defaultPath: path.join(app.getPath('documents'), filename),
    filters: [{ name: 'Excel', extensions: ['xlsx'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false, canceled: true };
  try {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'بصمة IBRA';
  for (const sh of sheets) {
    const ws = wb.addWorksheet(sh.name.slice(0, 31), { views: [{ rightToLeft: true, state: 'frozen', ySplit: (sh.title ? 2 : 0) + 1 }] });
    let r = 1;
    if (sh.title) {
      ws.mergeCells(1, 1, 1, sh.headers.length);
      const c = ws.getCell(1, 1); c.value = sh.title;
      c.font = { bold: true, size: 14, color: { argb: 'FFC9A84C' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111111' } };
      c.alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getRow(1).height = 26; r = 3;
    }
    const hr = ws.getRow(r); hr.values = sh.headers;
    hr.eachCell(c => {
      c.font = { bold: true, color: { argb: 'FF111111' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC9A84C' } };
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } };
    });
    hr.height = 22;
    for (const row0 of sh.rows) {
      const imgs = [];
      const row = row0.map((v, i) => { if (v && typeof v === 'object' && v.image) { imgs.push([i, v.image]); return ''; } return v; });
      const rr = ws.addRow(row);
      for (const [ci, data] of imgs) {
        const m = /^data:image\/(png|jpe?g);base64,(.+)$/.exec(data); if (!m) continue;
        const id = wb.addImage({ base64: m[2], extension: m[1] === 'png' ? 'png' : 'jpeg' });
        ws.addImage(id, { tl: { col: ci + 0.1, row: rr.number - 1 + 0.08 }, ext: { width: 52, height: 52 } });
        rr.height = 44;
      }
      rr.eachCell({ includeEmpty: true }, c => {
        c.alignment = { horizontal: 'center', vertical: 'middle' };
        c.border = { top: { style: 'thin', color: { argb: 'FFDDDDDD' } }, bottom: { style: 'thin', color: { argb: 'FFDDDDDD' } }, left: { style: 'thin', color: { argb: 'FFDDDDDD' } }, right: { style: 'thin', color: { argb: 'FFDDDDDD' } } };
        if (typeof c.value === 'number' && Math.abs(c.value) >= 1000) c.numFmt = '#,##0';
      });
    }
    sh.headers.forEach((h, i) => { ws.getColumn(i + 1).width = Math.max(12, String(h).length + 6, ...(sh.widths ? [sh.widths[i] || 0] : [])); });
  }
  await wb.xlsx.writeFile(res.filePath);
  shell.showItemInFolder(res.filePath);
  return { ok: true, path: res.filePath };
  } catch (er) {
    const busy = /EBUSY|EPERM|EACCES/.test(String(er && er.code));
    return { ok: false, error: busy ? 'الملف مفتوح ببرنامج Excel أو المجلد محمي — سد الملف أو اختار مكان ثاني' : 'تعذر حفظ الملف: ' + (er && er.message || er) };
  }
});

// نسخ احتياطي يدوي واستيراد
ipcMain.handle('backup:export', async (e, obj) => {
  const d = new Date();
  const res = await dialog.showSaveDialog(win, { title: 'حفظ نسخة احتياطية', defaultPath: path.join(app.getPath('documents'), `بصمة-IBRA-نسخة-${d.toISOString().slice(0, 10)}.json`), filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (res.canceled) return false;
  fs.writeFileSync(res.filePath, JSON.stringify(obj, null, 1)); return true;
});
ipcMain.handle('backup:import', async () => {
  const res = await dialog.showOpenDialog(win, { title: 'استرجاع نسخة احتياطية', filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
  if (res.canceled || !res.filePaths[0]) return null;
  try { return JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')); } catch (er) { return { __error: true }; }
});


// ---------- التحديث الداخلي ----------
const UPDATE_API = 'https://api.github.com/repos/ibrata2/ibra-attendance/releases/latest';
let updInfo = null, updFile = null;
function verGt(a, b) { const x = String(a).replace(/^v/, '').split('.').map(Number), y = String(b).replace(/^v/, '').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) > (y[i] || 0)) return true; if ((x[i] || 0) < (y[i] || 0)) return false; } return false; }
ipcMain.handle('update:check', async () => {
  try {
    const res = await net.fetch(UPDATE_API, { headers: { 'User-Agent': 'IBRA-Attendance', Accept: 'application/vnd.github+json' } });
    if (!res.ok) return { ok: false, error: 'تعذر الاتصال بخادم التحديثات (' + res.status + ')' };
    const d = await res.json();
    const ver = String(d.tag_name || '').replace(/^v/, '');
    const asset = (d.assets || []).find(a => /Setup.*\.exe$/i.test(a.name));
    updInfo = asset ? { version: ver, url: asset.browser_download_url, size: asset.size, name: asset.name, notes: d.body || '' } : null;
    return { ok: true, current: app.getVersion(), latest: ver, available: !!asset && verGt(ver, app.getVersion()), size: asset ? asset.size : 0, notes: d.body || '' };
  } catch (e) { return { ok: false, error: 'ما كو إنترنت أو الخادم ما يستجيب' }; }
});
ipcMain.handle('update:download', async (e) => {
  if (!updInfo) return { ok: false, error: 'افحص التحديثات أولاً' };
  const target = path.join(app.getPath('temp'), updInfo.name);
  try {
    if (fs.existsSync(target) && fs.statSync(target).size === updInfo.size) { updFile = target; return { ok: true }; }
    const res = await net.fetch(updInfo.url, { headers: { 'User-Agent': 'IBRA-Attendance' } });
    if (!res.ok || !res.body) return { ok: false, error: 'فشل التحميل (' + res.status + ')' };
    const total = Number(res.headers.get('content-length')) || updInfo.size, out = fs.createWriteStream(target + '.part');
    let got = 0, lastSent = 0; const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      got += value.length; if (!out.write(Buffer.from(value))) await new Promise(r => out.once('drain', r));
      if (Date.now() - lastSent > 250) { lastSent = Date.now(); e.sender.send('update-progress', { got, total }); }
    }
    await new Promise(r => out.end(r));
    if (total && fs.statSync(target + '.part').size !== total) return { ok: false, error: 'التحميل ناقص — حاول مرة ثانية' };
    fs.renameSync(target + '.part', target);
    e.sender.send('update-progress', { got: total, total });
    updFile = target; return { ok: true };
  } catch (er) { return { ok: false, error: 'انقطع التحميل — تأكد من الإنترنت وحاول مرة ثانية' }; }
});
ipcMain.handle('update:install', () => {
  if (!updFile || !fs.existsSync(updFile)) return false;
  const { spawn } = require('child_process');
  spawn(updFile, ['/S', '/UPDATE'], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  quitting = true; setTimeout(() => app.quit(), 400);
  return true;
});

// ---------- التشغيل ----------
app.on('second-instance', () => showMain('punch'));
app.whenReady().then(() => {
  ensureDirs();
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    if (rel.startsWith('usersound/')) {
      const f = soundFile(rel.slice(10));
      return f ? net.fetch(pathToFileURL(f).toString()) : new Response('', { status: 404 });
    }
    const full = path.normalize(path.join(__dirname, 'app', rel));
    if (!full.startsWith(path.join(__dirname, 'app'))) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(full).toString());
  });
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(['media', 'notifications'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => ['media', 'notifications'].includes(perm));
  // تشغيل تلقائي مع ويندوز بشكل افتراضي في أول تشغيل
  const flag = path.join(DATA_DIR(), '.autostart-set');
  if (!fs.existsSync(flag)) { app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] }); fs.writeFileSync(flag, '1'); }
  createWindow();
  createTray();
});
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', (e) => { /* يبقى يعمل في شريط المهام */ });
