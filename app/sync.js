// المزامنة مع السحابة (Supabase) + ضبط الوقت من السيرفر
(function () {
  const COLLS = ['employees', 'punches', 'days', 'settings', 'audit', 'chat'];
  const CHAT_TTL = 3 * 864e5;   // الدردشة تنمسح بعد 3 أيام
  let timeBase = null;   // { server, perf } — وقت السيرفر مع عداد لا يتأثر بتغيير ساعة الحاسبة
  let busy = false, lastWall = Date.now(), lastPerf = performance.now();
  const S = { status: 'local', lastOk: 0, error: '', pending: 0 };

  const SQL = `-- انسخ هذا الكود والصقه في Supabase > SQL Editor ثم اضغط Run (مرة واحدة فقط)
create sequence if not exists att_seq;
create table if not exists att_sync (
  workspace text not null,
  coll text not null,
  id text not null,
  data jsonb,
  updated_at bigint not null default 0,
  deleted boolean not null default false,
  srv bigint not null default nextval('att_seq'),
  primary key (workspace, coll, id)
);
create index if not exists att_sync_srv on att_sync (workspace, srv);
create or replace function att_bump() returns trigger language plpgsql security definer as $$
begin new.srv := nextval('att_seq'); return new; end $$;
drop trigger if exists att_bump_t on att_sync;
create trigger att_bump_t before insert or update on att_sync for each row execute function att_bump();
create or replace function att_now() returns bigint language sql stable as $$
  select (extract(epoch from now()) * 1000)::bigint $$;
grant usage, select on sequence att_seq to anon, authenticated;
grant select, insert, update, delete on att_sync to anon, authenticated;
grant execute on function att_now() to anon, authenticated;
alter table att_sync enable row level security;
-- ===== الإصدار 2: حماية البيانات + تطبيق الموظفين =====
-- كل حاسبة لازم ترسل كود المحل حتى تقرأ أو تكتب بياناته، والموظفين يدخلون بس من خلال دوال محمية
create or replace function att_hdr_ws() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.headers', true), '')::json->>'x-ibra-ws', '') $$;
drop policy if exists att_all on att_sync;
create policy att_all on att_sync for all to anon, authenticated using (workspace = att_hdr_ws()) with check (workspace = att_hdr_ws());
create table if not exists att_join (id text primary key, workspace text not null, created bigint not null default 0);
alter table att_join enable row level security;
drop policy if exists att_join_all on att_join;
create policy att_join_all on att_join for all to anon, authenticated using (workspace = att_hdr_ws()) with check (workspace = att_hdr_ws());
grant select, insert, update, delete on att_join to anon, authenticated;
create table if not exists att_sess (token text primary key, workspace text not null, emp text not null, created bigint not null, epoch int not null default 0, device text);
alter table att_sess enable row level security;
drop policy if exists att_sess_all on att_sess;
create policy att_sess_all on att_sess for all to anon, authenticated using (workspace = att_hdr_ws()) with check (workspace = att_hdr_ws());
grant select, insert, update, delete on att_sess to anon, authenticated;
create or replace function att_version() returns int language sql stable as $$ select 2 $$;
create or replace function emp_ctx(p_token text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s att_sess; d jsonb;
begin
  select * into s from att_sess where token = p_token;
  if s.token is null then return null; end if;
  select data into d from att_sync where workspace = s.workspace and coll = 'employees' and id = s.emp and not deleted;
  if d is null or not coalesce((d->>'active')::boolean, true) or coalesce((d->>'appBlocked')::boolean, false) or coalesce((d->>'appEpoch')::int, 0) > s.epoch then return null; end if;
  return jsonb_build_object('ws', s.workspace, 'emp', s.emp, 'name', d->>'name');
end $$;
create or replace function emp_login(p_join text, p_code text, p_device text) returns jsonb language plpgsql security definer set search_path = public as $$
declare w text; eid text; d jsonb; tok text;
begin
  select workspace into w from att_join where id = p_join;
  if w is null then return jsonb_build_object('error', 'bad_join'); end if;
  select id, data into eid, d from att_sync where workspace = w and coll = 'employees' and not deleted and data->>'code' = trim(p_code) limit 1;
  if eid is null or not coalesce((d->>'active')::boolean, true) then return jsonb_build_object('error', 'bad_code'); end if;
  if coalesce((d->>'appBlocked')::boolean, false) then return jsonb_build_object('error', 'blocked'); end if;
  tok := md5(random()::text || clock_timestamp()::text || eid) || md5(random()::text || p_join);
  insert into att_sess (token, workspace, emp, created, epoch, device) values (tok, w, eid, (extract(epoch from now()) * 1000)::bigint, coalesce((d->>'appEpoch')::int, 0), left(coalesce(p_device, ''), 80));
  return jsonb_build_object('token', tok, 'emp', eid, 'name', d->>'name');
end $$;
create or replace function emp_feed(p_token text, p_since bigint) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c jsonb; w text; me text; nowms bigint := (extract(epoch from now()) * 1000)::bigint; rows jsonb;
begin
  c := emp_ctx(p_token);
  if c is null then return jsonb_build_object('error', 'logout'); end if;
  w := c->>'ws'; me := c->>'emp';
  select coalesce(jsonb_agg(x order by x.srv), '[]'::jsonb) into rows from (
    select coll, id, updated_at, deleted, srv,
      case when coll = 'employees' then data - 'descriptors' - 'salary' - 'code'
           when coll = 'settings' then data - 'adminHash'
           when coll = 'punches' and data->>'empId' <> me then data - 'thumb' - 'reason'
           else data end as data
    from att_sync
    where workspace = w and srv > coalesce(p_since, 0)
      and (coll in ('chat', 'employees', 'settings')
        or (coll = 'punches' and (data->>'empId' = me or coalesce((data->>'ts')::bigint, 0) > nowms - 2 * 86400000::bigint))
        or (coll = 'days' and data->>'empId' = me))
      and (coll <> 'punches' or p_since > 0 or coalesce((data->>'ts')::bigint, 0) > nowms - 62 * 86400000::bigint)
      and (coll <> 'chat' or updated_at > nowms - 3 * 86400000::bigint)
    order by srv limit 400) x;
  return jsonb_build_object('me', c, 'now', nowms, 'rows', rows);
end $$;
create or replace function emp_send(p_token text, p_id text, p_kind text, p_text text, p_media text, p_dur real) returns jsonb language plpgsql security definer set search_path = public as $$
declare c jsonb; nowms bigint := (extract(epoch from now()) * 1000)::bigint; d jsonb;
begin
  c := emp_ctx(p_token);
  if c is null then return jsonb_build_object('error', 'logout'); end if;
  if p_kind not in ('text', 'voice', 'image') or length(coalesce(p_media, '')) > 2000000 or length(coalesce(p_text, '')) > 1000 then return jsonb_build_object('error', 'bad'); end if;
  d := jsonb_build_object('id', p_id, 'kind', p_kind, 'ts', nowms, 'from', '👤 ' || (c->>'name'), 'dev', 'emp_' || (c->>'emp'), 'emp', c->>'emp');
  if p_kind = 'text' then d := d || jsonb_build_object('text', p_text);
  elsif p_kind = 'voice' then d := d || jsonb_build_object('audio', p_media, 'dur', p_dur);
  else d := d || jsonb_build_object('image', p_media, 'text', coalesce(p_text, '')); end if;
  insert into att_sync (workspace, coll, id, data, updated_at) values (c->>'ws', 'chat', left(p_id, 60), d, nowms)
    on conflict (workspace, coll, id) do nothing;
  return jsonb_build_object('ok', true, 'ts', nowms);
end $$;
create or replace function emp_logout(p_token text) returns boolean language sql security definer set search_path = public as $$
  delete from att_sess where token = p_token returning true $$;
grant execute on function att_hdr_ws(), att_version(), emp_ctx(text), emp_login(text, text, text), emp_feed(text, bigint), emp_send(text, text, text, text, text, real), emp_logout(text) to anon, authenticated;`;

  function cfg() { const c = (App.db.local && App.db.local.cloud) || {}; return c.url && c.key && c.ws ? c : null; }
  // المفاتيح الجديدة (sb_publishable_) تنرسل بـ apikey فقط، والقديمة (JWT) بالاثنين
  function authH(key) { const h = { apikey: key }; if (/^eyJ/.test(key)) h.Authorization = 'Bearer ' + key; return h; }
  // كود المحل ينرسل مع كل طلب — قاعدة الحماية بالسحابة ما تعطي بيانات أي محل إلا لمن يعرف كوده
  function headers(c, extra) { return Object.assign(authH(c.key), { 'Content-Type': 'application/json', 'x-ibra-ws': c.ws }, extra || {}); }
  const base = (c) => c.url.replace(/\/+$/, '');

  function now() {
    if (timeBase) return Math.round(timeBase.server + (performance.now() - timeBase.perf));
    return Date.now() + ((App.db.meta && App.db.meta.offset) || 0);
  }

  // كشف تغيير ساعة الحاسبة
  function checkClock() {
    const w = Date.now(), p = performance.now();
    const drift = Math.abs((w - lastWall) - (p - lastPerf));
    lastWall = w; lastPerf = p;
    if (drift > 120000) {
      App.db.meta.clockSuspect = true;
      timeBase = null;   // نعيد الضبط من السيرفر عند أول اتصال
      App.saveSoon();
    }
    return App.db.meta.clockSuspect;
  }

  async function syncTime(c) {
    const t1 = performance.now();
    const res = await fetch(base(c) + '/rest/v1/rpc/att_now', { method: 'POST', headers: headers(c), body: '{}' });
    if (!res.ok) throw new Error('time ' + res.status);
    const server = Number(await res.json());
    const t2 = performance.now();
    const mid = server + (t2 - t1) / 2;
    timeBase = { server: mid, perf: t2 };
    App.db.meta.offset = Math.round(mid - Date.now());
    App.db.meta.clockSuspect = false;
    App.db.meta.lastWallSeen = Date.now();
  }

  function markDirty(coll, id) {
    App.db.meta.dirty = App.db.meta.dirty || {};
    App.db.meta.dirty[coll + ':' + id] = true;
    S.pending = Object.keys(App.db.meta.dirty).length;
  }

  async function pull(c) {
    let changed = false;
    for (;;) {
      const url = `${base(c)}/rest/v1/att_sync?workspace=eq.${encodeURIComponent(c.ws)}&srv=gt.${App.db.meta.lastSrv || 0}&order=srv.asc&limit=500`;
      const res = await fetch(url, { headers: headers(c) });
      if (!res.ok) throw new Error('pull ' + res.status + ' ' + (await res.text()).slice(0, 120));
      const rows = await res.json();
      for (const r of rows) {
        App.db.meta.lastSrv = Math.max(App.db.meta.lastSrv || 0, Number(r.srv));
        if (!COLLS.includes(r.coll)) continue;
        if (r.coll === 'chat' && (r.deleted || Number(r.updated_at) < now() - CHAT_TTL)) { if (App.db.chat) delete App.db.chat[r.id]; continue; }
        const coll = App.db[r.coll] || (App.db[r.coll] = {});
        const local = coll[r.id];
        if (!local || (Number(r.updated_at) >= (local._u || 0))) {
          coll[r.id] = Object.assign({}, r.data || {}, { _u: Number(r.updated_at), _del: !!r.deleted });
          if (App.db.meta.dirty) delete App.db.meta.dirty[r.coll + ':' + r.id];
          changed = true;
        }
      }
      if (rows.length < 500) break;
    }
    return changed;
  }

  async function push(c) {
    const dirty = Object.keys(App.db.meta.dirty || {});
    for (let i = 0; i < dirty.length; i += 200) {
      const chunk = dirty.slice(i, i + 200), snap = {};
      const rows = chunk.map(k => {
        const [coll, ...rest] = k.split(':'); const id = rest.join(':');
        const rec = (App.db[coll] || {})[id]; if (!rec) return null;
        snap[k] = rec._u;
        const data = Object.assign({}, rec); delete data._u; delete data._del;
        return { workspace: c.ws, coll, id, data, updated_at: rec._u || 0, deleted: !!rec._del };
      }).filter(Boolean);
      if (!rows.length) continue;
      const res = await fetch(`${base(c)}/rest/v1/att_sync?on_conflict=workspace,coll,id`, {
        method: 'POST', headers: headers(c, { Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify(rows)
      });
      if (!res.ok) throw new Error('push ' + res.status + ' ' + (await res.text()).slice(0, 120));
      for (const k of chunk) {
        const [coll, ...rest] = k.split(':'); const rec = (App.db[coll] || {})[rest.join(':')];
        if (!rec || rec._u === snap[k]) delete App.db.meta.dirty[k];
      }
    }
  }

  async function run(force) {
    const c = cfg();
    if (!c) { S.status = 'local'; S.pending = Object.keys(App.db.meta.dirty || {}).length; App.renderSync(); return; }
    if (busy) return; busy = true;
    if (S.status !== 'ok') { S.status = 'syncing'; App.renderSync(); }
    try {
      if (!timeBase || force) await syncTime(c);
      const changed = await pull(c);
      await push(c);
      S.status = 'ok'; S.lastOk = Date.now(); S.error = '';
      App.save();
      if (changed) App.onRemoteChange();
    } catch (e) {
      S.status = navigator.onLine ? 'error' : 'offline';
      S.error = String(e.message || e);
    } finally {
      busy = false; S.pending = Object.keys(App.db.meta.dirty || {}).length; App.renderSync();
    }
  }

  async function test(c) {
    const res = await fetch(base(c) + '/rest/v1/rpc/att_now', { method: 'POST', headers: headers(c), body: '{}' });
    if (res.status === 404) throw new Error('الجدول غير موجود — شغّل كود SQL في Supabase أولاً');
    if (!res.ok) throw new Error('فشل الاتصال (' + res.status + ')');
    const r2 = await fetch(`${base(c)}/rest/v1/att_sync?select=id&limit=1`, { headers: headers(c) });
    if (!r2.ok) throw new Error('الجدول غير جاهز — شغّل كود SQL في Supabase');
    return true;
  }

  // حذف رسائل الدردشة القديمة من السحابة نهائياً حتى ما تمتلي
  async function purgeChat() {
    const c = cfg(); if (!c) return;
    const cut = Math.round(now() - CHAT_TTL);
    try { await fetch(`${base(c)}/rest/v1/att_sync?workspace=eq.${encodeURIComponent(c.ws)}&coll=eq.chat&updated_at=lt.${cut}`, { method: 'DELETE', headers: headers(c, { Prefer: 'return=minimal' }) }); } catch (e) {}
  }

  // نسخة كود SQL المنصّب بالسحابة (2 = بيه الحماية وتطبيق الموظفين)
  async function sqlVersion() {
    const c = cfg(); if (!c) return 0;
    try { const r = await fetch(base(c) + '/rest/v1/rpc/att_version', { method: 'POST', headers: headers(c), body: '{}' }); if (!r.ok) return 1; return Number(await r.json()) || 1; } catch (e) { return -1; }
  }
  async function putJoin(id) {
    const c = cfg(); if (!c) throw new Error('غير مربوط');
    const r = await fetch(base(c) + '/rest/v1/att_join?on_conflict=id', { method: 'POST', headers: headers(c, { Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify([{ id, workspace: c.ws, created: Date.now() }]) });
    if (!r.ok) throw new Error('تعذر حفظ رمز الدخول (' + r.status + ')');
  }
  async function delJoin(id) { const c = cfg(); if (!c) return; try { await fetch(base(c) + '/rest/v1/att_join?id=eq.' + encodeURIComponent(id), { method: 'DELETE', headers: headers(c) }); } catch (e) {} }
  async function sessions() {
    const c = cfg(); if (!c) return [];
    try { const r = await fetch(base(c) + '/rest/v1/att_sess?select=emp,created,device,epoch', { headers: headers(c) }); return r.ok ? await r.json() : []; } catch (e) { return []; }
  }
  async function killSessions(emp) { const c = cfg(); if (!c) return; try { await fetch(base(c) + '/rest/v1/att_sess?emp=eq.' + encodeURIComponent(emp), { method: 'DELETE', headers: headers(c) }); } catch (e) {} }
  window.Sync = { sqlVersion, putJoin, delJoin, sessions, killSessions, SQL, now, run, test, markDirty, checkClock, purgeChat, CHAT_TTL, state: S, hasTimeBase: () => !!timeBase, linked: () => !!cfg() };
  window.addEventListener('online', () => run());
})();
