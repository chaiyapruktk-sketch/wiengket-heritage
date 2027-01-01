// Facebook page post scheduler: /posts (staff only, opened with POSTS_KEY).
// Nothing is sent to Facebook until someone presses a button on that page.
// Content: posts/<YYYY-MM-DD>/ post.json { title, time (Bangkok) }, caption.txt, 01.jpg, 02.jpg, ...
// The page itself is the only record of what is scheduled or published, so a server restart loses nothing.
// Posts beyond Facebook's limit can be approved in advance: POSTS_QUEUE holds that approval, and
// the bot schedules those that came within range, whenever it is awake (watchQueue) and when
// .github/workflows/post-queue.yml calls POST /posts/run.
// Env: POSTS_KEY, FB_PAGE_TOKEN, FB_APP_SECRET, (optional) POSTS_QUEUE, FB_APP_ID, PUBLIC_BASE_URL
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const GRAPH_VERSION = 'v25.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const DIR = path.join(__dirname, 'posts');
const BASE = (process.env.PUBLIC_BASE_URL || 'https://wiengket-bot.onrender.com').replace(/\/$/, '');
const REDIRECT = `${BASE}/posts/connected`;
const NEED = ['pages_manage_posts', 'pages_read_engagement'];
const MIN_AHEAD = 11 * 60e3, MAX_AHEAD = 29 * 864e5; // Facebook accepts 10 minutes to about 30 days ahead
const QUEUE_DAYS = 7 * 864e5; // the queue schedules a post during the first 7 days it is within range, never later
const YEAR = 365 * 86400;

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const thTime = ms => new Date(ms).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' น.';
const parseThai = s => /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s || '') ? Date.parse(`${s}:00+07:00`) : NaN;
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };

function loadPosts() {
  let ids = [];
  try { ids = fs.readdirSync(DIR).filter(d => /^[\w-]+$/.test(d)).sort(); } catch {}
  return ids.map(id => ({
    id, ...JSON.parse(fs.readFileSync(path.join(DIR, id, 'post.json'), 'utf8')),
    caption: fs.readFileSync(path.join(DIR, id, 'caption.txt'), 'utf8').trim(),
    photos: fs.readdirSync(path.join(DIR, id)).filter(f => /^\d+\.jpg$/.test(f)).sort()
  }));
}

// ---- Graph API
class GraphError extends Error {}
async function graph(p, { method = 'GET', query = {}, body, token } = {}) {
  const q = new URLSearchParams(query).toString();
  const r = await fetch(`${GRAPH}/${p}${q ? '?' + q : ''}`, { method, body, headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60000) });
  const j = await r.json();
  if (j && j.error) throw new GraphError(`${j.error.message} (code ${j.error.code ?? '-'})`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return j;
}
let appIdCache = '';
async function appId() {
  return appIdCache ||= process.env.FB_APP_ID || (await graph('app', { token: process.env.FB_PAGE_TOKEN })).id;
}
// ok: token can publish as the page
async function checkAccess(token) {
  if (!token) return { ok: false, error: 'ยังไม่มี FB_PAGE_TOKEN ใน Render' };
  if (!process.env.FB_APP_SECRET) return { ok: false, error: 'ยังไม่มี FB_APP_SECRET ใน Render' };
  try {
    const { data: d = {} } = await graph('debug_token', { query: { input_token: token }, token: `${await appId()}|${process.env.FB_APP_SECRET}` });
    if (!d.is_valid) return { ok: false, error: 'สิทธิ์เดิมหมดอายุแล้ว กดเชื่อมเพจใหม่' };
    const missing = NEED.filter(s => !(d.scopes || []).includes(s));
    if (missing.length) return { ok: false, error: 'ยังไม่ได้อนุญาตให้บอทโพสต์ กดเชื่อมเพจก่อน' };
    return d.type && d.type !== 'PAGE' ? { ok: false, error: 'ต้องใช้สิทธิ์ของเพจ กดเชื่อมเพจใหม่' } : { ok: true };
  } catch (e) { return { ok: false, error: `ตรวจสิทธิ์กับ Facebook ไม่ได้: ${e.message}` }; }
}

// How many photos Facebook holds for a post; null when it does not say.
const photoCount = p => {
  const a = p.attachments && p.attachments.data && p.attachments.data[0];
  return !a ? null : a.subattachments && a.subattachments.data ? a.subattachments.data.length : 1;
};
// Scheduled posts plus posts already live since `since` (ms), read fresh from the page.
async function onPage(token, since) {
  const out = [];
  let extra = ',attachments{subattachments.limit(20)}';
  for (const [edge, field, live] of [['scheduled_posts', 'scheduled_publish_time', false], ['published_posts', 'created_time', true]]) {
    let after = '', n = 0;
    do {
      const read = () => graph(`me/${edge}`, { token, query: { fields: `id,message,${field}${extra}`, limit: '50', ...(live && { since: String(Math.floor(since / 1000)) }), ...(after && { after }) } });
      let j;
      try { j = await read(); }
      catch (e) { // the photo count is a bonus: never lose the list over it
        if (!extra || !(e instanceof GraphError)) throw e;
        extra = ''; j = await read();
      }
      for (const p of j.data || []) {
        const t = p[field];
        out.push({ id: p.id, message: p.message || '', live, photos: photoCount(p), time: Number(t) ? Number(t) * 1000 : Date.parse(t) });
      }
      after = j.paging && j.paging.next && j.paging.cursors ? j.paging.cursors.after || '' : '';
    } while (after && ++n < 10);
  }
  return out;
}
const firstLine = s => String(s || '').replace(/^\uFEFF/, '').trim().split('\n')[0].replace(/\s+/g, ' ').trim();
// Same post = same first caption line, or anything already waiting at the planned minute.
const findOn = (post, list) => list.find(x => firstLine(x.message) && firstLine(x.message) === firstLine(post.caption))
  || list.find(x => !x.live && Math.abs(x.time - parseThai(post.time)) < 5 * 60e3);
const plain = s => String(s || '').normalize('NFC').replace(/[\s\uFE0F\uFEFF]+/g, '');
const ownPost = (post, on) => firstLine(on.message) === firstLine(post.caption);
// Scheduled from an earlier version of our files
const outdated = (post, on) => !on.live && ownPost(post, on) && ((on.photos !== null && on.photos !== post.photos.length) || plain(on.message) !== plain(post.caption));
const sinceOf = posts => Math.min(Date.now(), ...posts.map(p => parseThai(p.time))) - 3 * 864e5;

const busy = new Set();
const unsure = new Map(); // post id -> until when a repeat is refused, after Facebook gave no answer
// replace: swap the version waiting on the page for the current files, keeping its time
async function schedulePost(id, timeMs, token, replace = false) {
  const posts = loadPosts(), post = posts.find(p => p.id === id);
  if (!post || !post.photos.length) throw new Error('ไม่พบโพสต์นี้');
  const checkTime = () => {
    const ahead = timeMs - Date.now();
    if (!(ahead >= MIN_AHEAD)) throw new Error('เวลาต้องล่วงหน้าอย่างน้อย 11 นาที');
    if (ahead > MAX_AHEAD) throw new Error('Facebook ให้ตั้งล่วงหน้าได้ไม่เกิน 29 วัน');
  };
  if (!replace) checkTime();
  if (busy.has(id)) throw new Error('กำลังตั้งเวลาโพสต์นี้อยู่ รอสักครู่');
  if (unsure.get(id) > Date.now()) throw new Error('ครั้งก่อน Facebook ไม่ตอบ รอ 10 นาทีแล้วเปิดหน้านี้ใหม่เพื่อดูว่าโพสต์ขึ้นหรือยัง');
  busy.add(id);
  try {
    const list = await onPage(token, sinceOf(posts));
    const old = findOn(post, list);
    if (replace) {
      if (!old || old.live || !ownPost(post, old)) throw new Error('ไม่พบโพสต์นี้ในรายการที่ตั้งเวลาไว้');
      timeMs = old.time;
      checkTime();
    } else if (old) throw new Error('โพสต์นี้อยู่ในเพจแล้ว จึงไม่ตั้งซ้ำ');
    if (list.some(x => x !== old && !x.live && Math.abs(x.time - timeMs) < 5 * 60e3)) throw new Error('มีโพสต์อื่นตั้งเวลานี้ไว้แล้ว เลือกเวลาอื่น');
    const media = [];
    for (const f of post.photos) {
      const fd = new FormData();
      fd.set('published', 'false'); fd.set('temporary', 'true');
      fd.set('source', new Blob([await fs.promises.readFile(path.join(DIR, id, f))], { type: 'image/jpeg' }), f);
      media.push((await graph('me/photos', { method: 'POST', body: fd, token })).id);
    }
    const body = new URLSearchParams({ message: post.caption, published: 'false', scheduled_publish_time: String(Math.floor(timeMs / 1000)), unpublished_content_type: 'SCHEDULED' });
    media.forEach((m, i) => body.set(`attached_media[${i}]`, JSON.stringify({ media_fbid: m })));
    // everything is uploaded by now, so the page is without this post only for a moment
    if (replace) await graph(old.id, { method: 'DELETE', token });
    try { await graph('me/feed', { method: 'POST', body, token }); }
    catch (e) {
      if (e instanceof GraphError) throw replace ? new Error(`ยกเลิกชุดเก่าแล้ว แต่ตั้งชุดใหม่ไม่ได้: ${e.message} กดตั้งเวลาโพสต์นี้อีกครั้ง`) : e;
      unsure.set(id, Date.now() + 10 * 60e3);
      throw new Error('ส่งแล้วแต่ Facebook ไม่ตอบ รอ 10 นาทีแล้วเปิดหน้านี้ใหม่เพื่อดูว่าโพสต์ขึ้นหรือยัง');
    }
  } finally { busy.delete(id); }
}
// Only a post of ours that is still waiting can be removed; live posts are never touched.
async function cancelPost(id, token) {
  const posts = loadPosts(), post = posts.find(p => p.id === id);
  const on = post && findOn(post, await onPage(token, sinceOf(posts)));
  if (!on || on.live) throw new Error('ไม่พบโพสต์นี้ในรายการที่ตั้งเวลาไว้');
  if (inQueue(post, queue()) && autoTime(post)) throw new Error(`โพสต์นี้อยู่ในคิว ถ้ายกเลิกตอนนี้บอทจะตั้งให้ใหม่ ยกเลิกได้ตั้งแต่ ${thTime(parseThai(post.time) - MAX_AHEAD + QUEUE_DAYS)} หรือลบ POSTS_QUEUE ใน Render ก่อน`);
  if (firstLine(on.message) !== firstLine(post.caption)) throw new Error('โพสต์ที่ตั้งเวลานี้ไว้เป็นคนละเรื่อง ยกเลิกใน Business Suite แทน');
  await graph(on.id, { method: 'DELETE', token });
}

// ---- approved in advance. The free server has no disk, so the approval lives in an env var, encrypted:
// { t: page token, q: { post id: digest of the approved time, caption and photos } }
function digest(p) {
  const h = crypto.createHash('sha256').update(JSON.stringify([p.time, p.caption, p.photos]));
  for (const f of p.photos) h.update(crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, p.id, f))).digest());
  return h.digest('hex').slice(0, 24);
}
function queue() {
  try { const j = JSON.parse(unseal((process.env.POSTS_QUEUE || '').trim())); return j.t && j.q ? j : null; } catch { return null; }
}
const inQueue = (p, q) => !!q && Object.hasOwn(q.q, p.id) && q.q[p.id] === digest(p); // edited after approval: out
const autoTime = p => { const left = parseThai(p.time) - Date.now(); return left <= MAX_AHEAD && left > MAX_AHEAD - QUEUE_DAYS; };
let lastRun = null, running = null;
// Safe to call at any time and by anyone: it only schedules what was approved, once, and tells nothing private.
async function runQueue() {
  const q = queue();
  if (!q) return { status: process.env.POSTS_QUEUE ? 500 : 200, text: process.env.POSTS_QUEUE ? 'queue unreadable: approve again on /posts' : 'no queue' };
  const due = loadPosts().filter(p => autoTime(p) && Object.hasOwn(q.q, p.id));
  if (!due.length) return { status: 200, text: 'nothing due' };
  const acc = await checkAccess(q.t);
  if (!acc.ok) return { status: 500, text: 'no access to the page: connect and approve again on /posts' };
  const list = await onPage(q.t, sinceOf(loadPosts()));
  let done = 0, had = 0;
  const bad = [];
  for (const p of due) {
    if (findOn(p, list)) { had++; continue; }
    if (!inQueue(p, q)) { bad.push(p.id + ' (changed since approval)'); continue; }
    try { await schedulePost(p.id, parseThai(p.time), q.t); done++; }
    catch (e) { console.error('queue', p.id, e.message); bad.push(p.id); }
  }
  return { status: bad.length ? 500 : 200, text: `scheduled ${done}, already on the page ${had}, failed ${bad.length}${bad.length ? ': ' + bad.join(', ') : ''}` };
}
// One run at a time; callers within 10 minutes get the last answer.
async function runOnce() {
  if (lastRun && Date.now() - lastRun.at < 10 * 60e3) return lastRun;
  running ||= runQueue().catch(e => { console.error('queue', e.message); return { status: 500, text: 'Facebook did not answer' }; })
    .then(x => (lastRun = { ...x, at: Date.now() })).finally(() => { running = null; });
  return running;
}

// ---- staff session and page token, both kept in HttpOnly cookies (the free server has no disk)
const session = () => crypto.createHmac('sha256', process.env.POSTS_KEY).update('wiengket-posts-session').digest('hex');
const cipherKey = () => crypto.createHash('sha256').update(`posts-token|${process.env.POSTS_KEY}|${process.env.FB_APP_SECRET}`).digest();
function seal(text) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv);
  const enc = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url');
}
function unseal(s) {
  try {
    const b = Buffer.from(s || '', 'base64url'), d = crypto.createDecipheriv('aes-256-gcm', cipherKey(), b.subarray(0, 12), { authTagLength: 16 });
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p.length === 2));
const cookie = (name, value, age) => `${name}=${value}; Max-Age=${age}; Path=/posts; HttpOnly; Secure; SameSite=Lax`;

async function finishConnect(code) {
  const app = { client_id: await appId(), client_secret: process.env.FB_APP_SECRET };
  const exchange = async o => {
    const j = await (await fetch(`${GRAPH}/oauth/access_token`, { method: 'POST', body: new URLSearchParams({ ...app, ...o }), signal: AbortSignal.timeout(20000) })).json();
    if (!j.access_token) throw new Error(`Facebook ไม่ให้สิทธิ์: ${(j.error && j.error.message) || 'ไม่ทราบสาเหตุ'}`);
    return j.access_token;
  };
  const short = await exchange({ redirect_uri: REDIRECT, code });
  const long = await exchange({ grant_type: 'fb_exchange_token', fb_exchange_token: short });
  // only the page the chat bot already answers for
  const mine = await graph('me', { query: { fields: 'id,name' }, token: process.env.FB_PAGE_TOKEN });
  const pg = await graph(mine.id, { query: { fields: 'access_token' }, token: long }).catch(() => null);
  if (!pg || !pg.access_token) throw new Error(`บัญชีนี้ยังไม่ได้เลือกเพจ ${mine.name} หรือไม่ได้ดูแลเพจ กดเชื่อมเพจใหม่แล้วเลือกเพจนี้`);
  const acc = await checkAccess(pg.access_token);
  if (!acc.ok) throw new Error(acc.error);
  return pg.access_token;
}

// ---- HTML
const STYLE = `*{box-sizing:border-box}body{font-family:system-ui,sans-serif;margin:0;background:#f4eee3;color:#2b2620;line-height:1.55}header{background:#1f3a31;color:#fff;padding:16px}h1{font-size:20px;margin:0;max-width:616px;margin:auto}main{max-width:640px;margin:auto;padding:12px}
.box,.p{background:#faf6ee;border-radius:12px;padding:14px;margin-bottom:14px;overflow-wrap:anywhere}.warn{background:#fbe6b8}.ok{background:#dcebe2}h2{font-size:18px;margin:0 0 8px}.ph{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:6px}.ph img{width:100%;max-height:420px;object-fit:contain;display:block}
details{margin:10px 0}summary{cursor:pointer;padding:6px 0}pre{white-space:pre-wrap;font:inherit;margin:8px 0}input,button{font:inherit;font-size:16px;padding:12px;border-radius:8px;width:100%}input{border:1px solid #6f6558;margin:4px 0 10px;background:#fff}button{border:0;background:#1f3a31;color:#fff;font-weight:600;cursor:pointer}button:disabled{background:#8d948f;cursor:default}button.alt{background:#fff;color:#7a3f2a;border:1px solid #7a3f2a}`;
const html = body => `<!doctype html><html lang="th"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>ตั้งเวลาโพสต์ Wiengket Heritage</title><style>${STYLE}</style><header><h1>ตั้งเวลาโพสต์ Facebook · Wiengket Heritage</h1></header><main>${body}</main></html>`;
const loginPage = msg => html(`${msg ? `<div class="box warn">${esc(msg)}</div>` : ''}<form class="box" method="post" action="/posts/login"><label>รหัสเข้าใช้งาน<input type="password" name="key" autocomplete="current-password" required autofocus></label><button>เข้าใช้งาน</button></form>`);

async function mainPage(token, msg, good, extra = '') {
  const q = queue(), posts = loadPosts(), acc = await checkAccess(token);
  let list = null, err = acc.ok ? '' : acc.error;
  if (acc.ok) try { list = await onPage(token, sinceOf(posts)); } catch (e) { err = `อ่านรายการโพสต์ในเพจไม่ได้: ${e.message}`; }
  const ready = !!list;
  let waiting = 0, stale = 0, later = 0, queued = 0; // later: beyond Facebook's 29-day limit, for another round
  const card = p => {
    const t = parseThai(p.time), on = ready && findOn(p, list);
    const view = `<h2>${esc(p.title)}</h2><div class="ph">${p.photos.map(f => `<img loading="lazy" alt="" src="/posts/img/${p.id}/${f}">`).join('')}</div><details><summary>อ่านแคปชัน</summary><pre>${esc(p.caption)}</pre></details>`;
    if (on) {
      const ours = ownPost(p, on), old = outdated(p, on);
      if (old) stale++;
      const held = !ours || on.live ? '' : `<br>ใน Facebook: ${on.photos === null ? 'อ่านจำนวนรูปไม่ได้' : `${on.photos} รูป`} · ชุดล่าสุด: ${p.photos.length} รูป${old ? `<br><b>ยังเป็นชุดเก่า</b>${plain(on.message) === plain(p.caption) ? '' : ' (แคปชันในเพจต่างจากชุดล่าสุด)'}` : on.photos === null ? '' : ' · ตรงกันแล้ว'}`;
      const swap = !ours || on.live || !(old || on.photos === null) ? '' : `<form method="post" action="/posts/${p.id}/replace"${old ? ' data-old' : ''} onsubmit="this.querySelector('button').disabled=true"><button style="margin-bottom:8px">เปลี่ยนเป็นชุดล่าสุด เวลาเดิม</button></form>`;
      return `<div class="p">${view}<div class="box ${old ? 'warn' : 'ok'}">${on.live ? 'ขึ้นเพจแล้ว' : 'ตั้งเวลาแล้ว'} ${esc(thTime(on.time))}${ours ? '' : `<br>แต่เป็นโพสต์อื่น: "${esc(firstLine(on.message).slice(0, 80))}"`}${held}</div>${swap}${on.live || !ours ? '' : `<form method="post" action="/posts/${p.id}/cancel" onsubmit="return confirm('ยกเลิกเวลาโพสต์นี้?')"><button class="alt">ยกเลิกเวลาโพสต์นี้</button></form>`}</div>`;
    }
    const inWindow = t - Date.now() >= MIN_AHEAD && t - Date.now() <= MAX_AHEAD;
    if (inWindow) waiting++;
    if (t - Date.now() > MAX_AHEAD && inQueue(p, q)) { later++; queued++; return `<div class="p">${view}<div class="box ok">อนุมัติแล้ว จะขึ้นเพจ ${esc(thTime(t))}<br>ระบบจะส่งไปตั้งเวลาใน Facebook ให้เองราว ${esc(thTime(t - MAX_AHEAD))} ไม่ต้องกดอะไร</div></div>`; }
    if (t - Date.now() > MAX_AHEAD) { later++; return `<div class="p">${view}<div class="box warn">ยังตั้งไม่ได้ Facebook ให้ตั้งล่วงหน้าไม่เกิน 29 วัน กลับมาตั้งได้ตั้งแต่ ${esc(thTime(t - MAX_AHEAD))}</div></div>`; }
    return `<div class="p">${view}<form method="post" action="/posts/${p.id}"${inWindow ? ' data-all' : ''} onsubmit="this.querySelector('button').disabled=true"><label>วันเวลาโพสต์ (เวลาไทย)<input type="datetime-local" name="time" value="${esc(p.time)}" required></label>${t - Date.now() < MIN_AHEAD ? '<p>เลยเวลาที่วางไว้แล้ว เลือกเวลาใหม่ก่อนกด</p>' : ''}<button${ready ? '' : ' disabled'}>ตั้งเวลาโพสต์นี้</button></form></div>`;
  };
  const cards = posts.map(card).join('');
  const connect = ready ? '' : `<form class="box" method="post" action="/posts/connect">เข้า Facebook ด้วยบัญชีผู้ดูแลเพจโรงแรม เลือกเพจ Wiengket Heritage แล้วกดอนุญาต<button style="margin-top:10px">เชื่อมเพจ Facebook</button></form>`;
  const bulk = (sel, label, ask, doing, done) => `<div class="box" data-bulk="${sel}" data-ask="${ask}" data-doing="${doing}" data-done="${done}"><button type="button">${label}</button><p aria-live="polite"></p></div>`;
  const all = !ready ? '' : (stale ? bulk('data-old', `เปลี่ยน ${stale} โพสต์ที่เป็นชุดเก่าให้เป็นชุดล่าสุด`, 'เปลี่ยนเป็นชุดล่าสุด', 'กำลังเปลี่ยน', 'เปลี่ยนแล้ว') : '')
    + (waiting ? bulk('data-all', `ตั้งเวลาทั้ง ${waiting} โพสต์ตามเวลาที่แสดง`, 'ตั้งเวลาลงเพจ', 'กำลังตั้ง', 'ตั้งเวลาแล้ว') : '')
    + (later && queued === later ? `<div class="box ok">${waiting || stale ? '' : 'ตั้งล่วงหน้าครบทุกโพสต์แล้ว ไม่ต้องกดอะไรเพิ่ม<br>'}${later} โพสต์ที่ไกลกว่า 29 วันรออยู่ในระบบ เพราะ Facebook ยังไม่รับ ระบบจะส่งให้เองเมื่อถึงกำหนด</div>`
      : later ? `<form class="box" method="post" action="/posts/queue">อีก ${later} โพสต์อยู่เกิน 29 วัน${queued ? ` อยู่ในคิวแล้ว ${queued} โพสต์` : ''}<button style="margin-top:10px">ให้บอทตั้งทั้ง ${later} โพสต์เองเมื่อถึงกำหนด</button></form>` : '')
    + `<script>(()=>{const boxes=[...document.querySelectorAll('[data-bulk]')];for(const box of boxes){const b=box.querySelector('button'),out=box.querySelector('p'),d=box.dataset;b.onclick=async()=>{const fs=[...document.querySelectorAll('form['+d.bulk+']')];if(!confirm(d.ask+' '+fs.length+' โพสต์?'))return;for(const x of boxes)x.querySelector('button').disabled=true;let ok=0,bad=[];for(const f of fs){const t=f.closest('.p').querySelector('h2').textContent;out.textContent=d.doing+' '+t+' ('+(ok+bad.length+1)+'/'+fs.length+') อย่าเพิ่งปิดหน้านี้';f.querySelector('button').disabled=true;try{const r=await fetch(f.action,{method:'POST',headers:{accept:'application/json'},body:new URLSearchParams(new FormData(f))});const j=await r.json();if(j.ok)ok++;else bad.push(t+': '+j.error)}catch{bad.push(t+': ไม่ได้รับคำตอบ')}}out.textContent=d.done+' '+ok+' จาก '+fs.length+' โพสต์ '+bad.join(' · ')+' ';const a=document.createElement('a');a.href='/posts';a.textContent='โหลดหน้าใหม่เพื่อดูผล';out.append(a)}}})()</script>`;
  return html(`${msg ? `<div class="box ${good ? 'ok' : 'warn'}">${esc(msg)}</div>` : ''}${ready ? '<div class="box ok">เชื่อมเพจแล้ว สถานะด้านล่างอ่านจากเพจจริง</div>' : `<div class="box warn">ยังตั้งเวลาไม่ได้: ${esc(err)}</div>`}${extra}${connect}${all}${cards}`);
}

// ---- routes; returns true when the request was for /posts
const tries = [];
async function handle(req, res, url, readBody) {
  const p = url.pathname;
  if (p !== '/posts' && !p.startsWith('/posts/')) return false;
  const send = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', ...headers }); res.end(body); return true; };
  if (!process.env.POSTS_KEY) return send(503, html('<div class="box warn">ยังไม่ได้ใส่ POSTS_KEY ใน Render</div>'));
  const jar = cookies(req), post = req.method === 'POST';

  if (post && p === '/posts/login') {
    const now = Date.now();
    while (tries.length && now - tries[0] > 10 * 60e3) tries.shift();
    if (tries.length >= 10) return send(429, loginPage('ใส่รหัสผิดหลายครั้ง รอ 10 นาทีแล้วลองใหม่'));
    if (!same(new URLSearchParams(await readBody(req)).get('key'), process.env.POSTS_KEY)) { tries.push(now); return send(403, loginPage('รหัสไม่ถูกต้อง')); }
    return send(303, '', { location: '/posts', 'set-cookie': cookie('wk_s', session(), YEAR) });
  }
  // called daily without a login; see runQueue
  if (post && p === '/posts/run') { const x = await runOnce(); return send(x.status, x.text, { 'content-type': 'text/plain; charset=utf-8' }); }
  if (!same(jar.wk_s, session())) return send(p === '/posts' ? 200 : 403, loginPage(''));

  const token = unseal(jar.wk_t) || process.env.FB_PAGE_TOKEN || '';
  let m;
  if (!post && p === '/posts') return send(200, await mainPage(token));
  if (!post && (m = p.match(/^\/posts\/img\/([\w-]+)\/(\d+\.jpg)$/))) {
    const file = path.join(DIR, m[1], m[2]);
    if (!fs.existsSync(file)) return send(404, '');
    return send(200, await fs.promises.readFile(file), { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=300' });
  }
  // approve every post beyond the limit; the answer is a value to save in Render
  if (post && p === '/posts/queue') {
    const acc = await checkAccess(token);
    if (!acc.ok) return send(400, await mainPage(token, acc.error));
    const old = queue(), q = {};
    for (const x of loadPosts()) if (parseThai(x.time) - Date.now() > MAX_AHEAD || (autoTime(x) && inQueue(x, old))) q[x.id] = digest(x);
    const value = seal(JSON.stringify({ t: token, q }));
    return send(200, await mainPage(token, '', true, `<div class="box warn"><b>เหลืออีกขั้นเดียว คิวยังไม่ทำงานจนกว่าจะใส่ค่านี้ใน Render</b><ol><li>คัดลอกค่าด้านล่าง (เข้ารหัสไว้แล้ว อย่าส่งในแชต)</li><li>เปิด Render, wiengket-bot, Environment แล้วเพิ่มหรือแก้ตัวแปร <b>POSTS_QUEUE</b></li><li>วางค่า กด Save แล้วรอบอทรีสตาร์ต จากนั้นโหลดหน้านี้ใหม่</li></ol><input readonly aria-label="POSTS_QUEUE" value="${value}" onclick="this.select()"></div>`));
  }
  if (post && p === '/posts/connect') {
    try {
      const state = crypto.randomBytes(24).toString('hex');
      const q = new URLSearchParams({ client_id: await appId(), redirect_uri: REDIRECT, state, response_type: 'code', scope: ['pages_show_list', ...NEED].join(','), auth_type: 'rerequest' });
      return send(303, '', { location: `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${q}`, 'set-cookie': cookie('wk_o', state, 900) });
    } catch (e) { return send(400, await mainPage(token, `เชื่อมเพจไม่ได้: ${e.message}`)); }
  }
  if (!post && p === '/posts/connected') {
    const drop = cookie('wk_o', '', 0);
    try {
      if (!same(url.searchParams.get('state'), jar.wk_o)) throw new Error('หมดเวลาหรือเปิดคนละเบราว์เซอร์ กดเชื่อมเพจใหม่');
      if (!url.searchParams.get('code')) throw new Error('ยังไม่ได้กดอนุญาตใน Facebook');
      const t = await finishConnect(url.searchParams.get('code'));
      return send(303, '', { location: '/posts', 'set-cookie': [drop, cookie('wk_t', seal(t), YEAR)] });
    } catch (e) { return send(400, await mainPage(token, e.message), { 'set-cookie': drop }); }
  }
  if (post && (m = p.match(/^\/posts\/([\w-]+?)(\/cancel|\/replace)?$/))) {
    let ok = true, msg = { '/cancel': 'ยกเลิกเวลาโพสต์แล้ว', '/replace': 'เปลี่ยนเป็นชุดล่าสุดแล้ว' }[m[2]] || 'ตั้งเวลาแล้ว';
    try {
      if (m[2] === '/cancel') await cancelPost(m[1], token);
      else if (m[2]) await schedulePost(m[1], NaN, token, true);
      else await schedulePost(m[1], parseThai(new URLSearchParams(await readBody(req)).get('time')), token);
    } catch (e) { ok = false; msg = e.message; }
    if (/json/.test(req.headers.accept || '')) return send(ok ? 200 : 400, JSON.stringify(ok ? { ok } : { ok, error: msg }), { 'content-type': 'application/json' });
    return send(ok ? 200 : 400, await mainPage(token, msg, ok));
  }
  return send(404, '');
}

// Whatever wakes the server, a guest or a deploy, also gets the queue checked. The wait gives Facebook's
// list time to show a post sent just before a restart, so it is not sent twice.
function watchQueue(first = 3 * 60e3, every = 6 * 3600e3) {
  const check = () => queue() && runOnce().then(x => console.log('queue:', x.text));
  setTimeout(check, first).unref();
  setInterval(check, every).unref();
}

module.exports = { handle, watchQueue, loadPosts, parseThai };
