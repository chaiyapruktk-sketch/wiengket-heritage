// Offline test of the post scheduler with a fake Facebook: npm test
const assert = require('assert/strict');
const http = require('http');
Object.assign(process.env, { POSTS_KEY: 'k', FB_PAGE_TOKEN: 'CHAT_TOKEN', FB_APP_SECRET: 'APPSECRET' });
delete process.env.FB_APP_ID;
const real = globalThis.fetch;
let calls = [], scheduled = [], published = [], feed = 'ok', noPhotos = false, canPost = new Set(['PAGE_TOKEN']);
const held = n => ({ attachments: { data: [n > 1 ? { subattachments: { data: Array(n).fill({}) } } : {}] } });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
globalThis.fetch = async (u, o = {}) => {
  u = new URL(String(u)); if (u.hostname === '127.0.0.1') return real(u, o);
  const m = o.method || 'GET', p = u.pathname.replace(/^\/v[\d.]+\//, ''), auth = (o.headers?.authorization || '').slice(7);
  calls.push({ m, p, body: o.body, auth });
  if (p === 'app') return json({ id: '42' });
  if (p === 'debug_token') return json({ data: { is_valid: true, type: 'PAGE', scopes: canPost.has(u.searchParams.get('input_token')) ? ['pages_manage_posts', 'pages_read_engagement'] : ['pages_messaging'] } });
  if (p === 'oauth/access_token') return json({ access_token: o.body.get('grant_type') ? 'LONG' : 'SHORT' });
  if (p === 'me') return json({ id: '7', name: 'Wiengket' });
  if (p === '7') return json({ id: '7', access_token: 'PAGE_TOKEN' });
  if (noPhotos && (u.searchParams.get('fields') || '').includes('attachments')) return json({ error: { message: 'bad field', code: 100 } }, 400);
  if (p === 'me/scheduled_posts') return json({ data: scheduled });
  if (p === 'me/published_posts') return json({ data: published });
  if (p === 'me/photos') return json({ id: 'ph' + calls.length });
  if (p === 'me/feed') {
    if (feed === 'drop') throw new TypeError('fetch failed');
    if (feed === 'deny') return json({ error: { message: 'no permission', code: 200 } }, 403);
    scheduled.push({ id: 's' + calls.length, message: o.body.get('message'), scheduled_publish_time: +o.body.get('scheduled_publish_time'), ...held([...o.body.keys()].filter(k => k.startsWith('attached_media')).length) });
    return json({ id: scheduled.at(-1).id });
  }
  if (m === 'DELETE') { scheduled = scheduled.filter(s => s.id !== p); return json({ success: true }); }
  throw new Error(`unexpected ${m} ${p}`);
};
const { handle, watchQueue, loadPosts, parseThai } = require('./pageposts');
const body = req => new Promise(r => { let d = ''; req.on('data', c => d += c); req.on('end', () => r(d)); });
const writes = () => calls.filter(c => c.m !== 'GET' && c.p !== 'oauth/access_token').map(c => `${c.m} ${c.p}`);
const now0 = Date.now, setNow = s => { Date.now = () => parseThai(s); };

(async () => {
  const posts = loadPosts();
  assert.ok(posts.length > 0);
  const firsts = new Set();
  for (const p of posts) {
    assert.ok(p.title && p.caption && p.photos.length && parseThai(p.time) > 0, p.id);
    assert.ok(p.time.startsWith(p.id) && !p.caption.includes('====='), p.id);
    firsts.add(p.caption.split('\n')[0]);
  }
  assert.equal(firsts.size, posts.length, 'first caption lines must be unique: they identify posts on the page');

  const srv = http.createServer(async (q, r) => { if (!await handle(q, r, new URL(q.url, 'http://x'), body)) { r.statusCode = 418; r.end(); } }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let jar = {};
  const go = async (p, o, headers = {}) => {
    const r = await fetch(base + p, { redirect: 'manual', ...(o && { method: 'POST', body: new URLSearchParams(o) }), headers: { cookie: Object.entries(jar).map(e => e.join('=')).join('; '), ...headers } });
    for (const c of r.headers.getSetCookie()) { assert.match(c, /HttpOnly; Secure; SameSite=Lax/); const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    return { status: r.status, loc: r.headers.get('location'), text: await r.text() };
  };
  const [a, b, c] = posts.slice(2);
  setNow(posts[1].id + 'T08:00');

  // other routes untouched; nothing works without the key
  assert.equal((await go('/health')).status, 418);
  assert.match((await go('/posts')).text, /รหัสเข้าใช้งาน/);
  for (const [p, o] of [[`/posts/${a.id}`, { time: a.time }], [`/posts/${a.id}/cancel`, {}], ['/posts/connect', {}], ['/posts/connected?state=x&code=y'], [`/posts/img/${a.id}/01.jpg`]]) assert.equal((await go(p, o)).status, 403, p);
  assert.equal((await go('/posts/login', { key: 'x' })).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await go('/posts/login', { key: 'k' })).status, 303);

  // chat token lacks posting rights, so buttons are off until the page is connected
  let r = await go('/posts');
  assert.match(r.text, /ยังตั้งเวลาไม่ได้/); assert.ok(!r.text.includes('data-bulk')); assert.ok(!/CHAT_TOKEN|APPSECRET/.test(r.text));
  assert.equal((await go('/posts/connected?state=x&code=y')).status, 400);
  r = await go('/posts/connect', {});
  const u = new URL(r.loc);
  assert.equal(u.searchParams.get('client_id'), '42'); assert.equal(u.searchParams.get('redirect_uri'), 'https://wiengket-bot.onrender.com/posts/connected');
  r = await go(`/posts/connected?state=${u.searchParams.get('state')}&code=y`);
  assert.equal(r.status, 303); assert.ok(!jar.wk_t.includes('PAGE_TOKEN'));
  r = await go('/posts');
  // Facebook takes at most 29 days ahead, so later posts wait for another round
  const inRange = posts.filter(p => { const d = parseThai(p.time) - Date.now(); return d > 11 * 60e3 && d < 29 * 864e5; }).length;
  assert.ok(inRange > 0 && inRange < posts.length - 1);
  assert.match(r.text, /เชื่อมเพจแล้ว/); assert.ok(r.text.includes(`ตั้งเวลาทั้ง ${inRange} โพสต์`)); assert.ok(!r.text.includes('PAGE_TOKEN'));
  const far = posts.at(-1).id; // too far ahead: no button that can only fail
  assert.ok(!r.text.includes(`action="/posts/${far}"`)); assert.match(r.text, /ยังตั้งไม่ได้ Facebook/);
  if (process.env.PP_HTML) require('fs').writeFileSync(process.env.PP_HTML, r.text.replaceAll('/posts/img/', __dirname + '/posts/'));
  assert.deepEqual(writes(), []); // opening the page never posts
  assert.equal((await go(`/posts/img/${a.id}/01.jpg`)).status, 200);
  assert.equal((await go('/posts/img/..%2f..%2fx/01.jpg')).status, 404);

  // schedule, at the right time with the right text, once only even when pressed twice at once
  const js = { accept: 'application/json' };
  const two = await Promise.all([go(`/posts/${a.id}`, { time: a.time }, js), go(`/posts/${a.id}`, { time: a.time }, js)]);
  assert.deepEqual(two.map(x => x.status).sort(), [200, 400]);
  assert.equal(scheduled.length, 1); assert.equal(scheduled[0].message, a.caption); assert.equal(scheduled[0].scheduled_publish_time, parseThai(a.time) / 1000);
  assert.deepEqual(writes(), [...a.photos.map(() => 'POST me/photos'), 'POST me/feed']);
  assert.ok(calls.filter(x => x.p === 'me/feed').every(x => x.auth === 'PAGE_TOKEN'));
  r = await go(`/posts/${a.id}`, { time: a.time }, js); assert.match(r.text, /ไม่ตั้งซ้ำ/);

  // posts made by hand on the page count too, scheduled or live
  scheduled.push({ id: 'hand', message: b.caption + ' edited', scheduled_publish_time: parseThai(b.time) / 1000 + 7200 });
  assert.match((await go(`/posts/${b.id}`, { time: b.time }, js)).text, /ไม่ตั้งซ้ำ/);
  published = [{ id: 'live', message: c.caption, created_time: '2026-12-26T03:00:00+0000' }];
  assert.match((await go(`/posts/${c.id}`, { time: c.time }, js)).text, /ไม่ตั้งซ้ำ/);
  assert.equal((await go(`/posts/${c.id}/cancel`, {}, js)).status, 400); // live posts are never deleted
  published = [];
  // another post already waiting at that minute
  assert.match((await go(`/posts/${c.id}`, { time: a.time }, js)).text, /เลือกเวลาอื่น/);

  // cancel, then schedule again
  assert.equal((await go(`/posts/${a.id}/cancel`, {}, js)).status, 200); assert.ok(!scheduled.some(s => s.message === a.caption)); assert.ok(scheduled.some(s => s.id === 'hand'));
  assert.equal((await go(`/posts/${a.id}`, { time: a.time }, js)).status, 200);

  // the page tells an old single card from the current set, and swaps it at the same time of day
  scheduled.find(s => s.id === 'hand').message = b.caption;
  r = await go('/posts'); assert.match(r.text, /ตรงกันแล้ว/); assert.ok(!r.text.includes('ยังเป็นชุดเก่า'));
  const at = scheduled.findIndex(s => s.message === a.caption), t2 = parseThai(a.time) / 1000 + 3600;
  scheduled[at] = { id: 'old', message: a.caption, scheduled_publish_time: t2, ...held(1) };
  r = await go('/posts'); assert.match(r.text, /เปลี่ยน 1 โพสต์/); assert.ok(r.text.includes(`ใน Facebook: 1 รูป · ชุดล่าสุด: ${a.photos.length} รูป`));
  if (process.env.PP_HTML) require('fs').writeFileSync(process.env.PP_HTML + '.old.html', r.text.replaceAll('/posts/img/', __dirname + '/posts/'));
  calls = []; assert.equal((await go(`/posts/${a.id}/replace`, {}, js)).status, 200);
  assert.deepEqual(writes(), [...a.photos.map(() => 'POST me/photos'), 'DELETE old', 'POST me/feed']);
  const now = scheduled.filter(s => s.message === a.caption); assert.equal(now.length, 1); assert.equal(now[0].scheduled_publish_time, t2);
  assert.ok(!(await go('/posts')).text.includes('ยังเป็นชุดเก่า'));
  // an older caption counts as old too; posts not on the page, or live, cannot be swapped
  now[0].message += ' x'; assert.match((await go('/posts')).text, /ยังเป็นชุดเก่า/); now[0].message = a.caption;
  calls = []; assert.equal((await go(`/posts/${c.id}/replace`, {}, js)).status, 400);
  published = [{ id: 'live', message: c.caption, created_time: '2026-12-26T03:00:00+0000', ...held(1) }];
  assert.equal((await go(`/posts/${c.id}/replace`, {}, js)).status, 400); published = []; assert.deepEqual(writes(), []);
  // Facebook will not give the photo count: the list still works and says so
  noPhotos = true; r = await go('/posts'); assert.match(r.text, /เชื่อมเพจแล้ว/); assert.match(r.text, /อ่านจำนวนรูปไม่ได้/); assert.ok(!r.text.includes('ยังเป็นชุดเก่า')); noPhotos = false;

  // bad times
  for (const t of ['x', posts[1].id + 'T08:05', '2027-06-01T10:00']) assert.equal((await go(`/posts/${c.id}`, { time: t }, js)).status, 400);

  // refused: may retry. No answer: no second try, so no double post
  feed = 'deny'; assert.match((await go(`/posts/${c.id}`, { time: c.time }, js)).text, /no permission/);
  feed = 'drop'; assert.match((await go(`/posts/${c.id}`, { time: c.time }, js)).text, /ไม่ตอบ/);
  feed = 'ok'; calls = []; assert.match((await go(`/posts/${c.id}`, { time: c.time }, js)).text, /รอ 10 นาที/); assert.deepEqual(writes(), []);

  // queue: approve the far posts, then the daily call schedules each once when it comes within range
  const run = async () => { const x = await go('/posts/run', {}); return `${x.status} ${x.text}`; };
  const keep = jar; jar = {}; assert.equal(await run(), '200 no queue'); jar = keep; // needs no login
  r = await go('/posts'); assert.match(r.text, /เองเมื่อถึงกำหนด/);
  r = await go('/posts/queue', {}); const value = r.text.match(/aria-label="POSTS_QUEUE" value="([\w-]+)"/)[1];
  if (process.env.PP_HTML) require('fs').writeFileSync(process.env.PP_HTML + '.queue.html', r.text.replaceAll('/posts/img/', __dirname + '/posts/'));
  assert.ok(!r.text.includes('PAGE_TOKEN'));
  process.env.POSTS_QUEUE = value;
  const later = posts.filter(p => parseThai(p.time) - Date.now() > 29 * 864e5), q1 = later[0], q2 = later.find(p => parseThai(p.time) > parseThai(q1.time) + 8 * 864e5);
  r = await go('/posts'); assert.ok(r.text.includes(`${later.length} โพสต์ที่ไกลกว่า 29 วันรออยู่ในระบบ`)); assert.ok(!r.text.includes('PAGE_TOKEN'));
  const day = 864e5, at29 = p => parseThai(p.time) - 29 * day, setMs = ms => { Date.now = () => ms; };
  setMs(at29(q1) - 3600e3); calls = []; assert.equal(await run(), '200 nothing due'); assert.deepEqual(writes(), []);
  setMs(at29(q1) + 3600e3); jar = {}; calls = [];
  assert.deepEqual(await Promise.all([run(), run()]), Array(2).fill('200 scheduled 1, already on the page 0, failed 0')); jar = keep;
  assert.equal(calls.filter(x => x.p === 'me/feed').length, 1); assert.equal(scheduled.filter(s => s.message === q1.caption).length, 1);
  assert.equal(scheduled.at(-1).scheduled_publish_time, parseThai(q1.time) / 1000);
  setMs(at29(q1) + 7200e3); calls = []; assert.equal(await run(), '200 scheduled 0, already on the page 1, failed 0'); assert.deepEqual(writes(), []);
  // waking up is enough: no call from outside needed
  scheduled = scheduled.filter(s => s.message !== q1.caption); setMs(at29(q1) + 9000e3); calls = [];
  watchQueue(5, 1e9); await new Promise(r => setTimeout(r, 300));
  assert.equal(calls.filter(x => x.p === 'me/feed').length, 1); assert.equal(scheduled.filter(s => s.message === q1.caption).length, 1);
  // cancelling while the queue would bring it back is refused; after that week it sticks
  assert.match((await go(`/posts/${q1.id}/cancel`, {}, js)).text, /อยู่ในคิว/);
  setMs(at29(q1) + 7 * day + 3600e3); assert.equal((await go(`/posts/${q1.id}/cancel`, {}, js)).status, 200);
  await run(); assert.ok(!scheduled.some(s => s.message === q1.caption));
  // refused by Facebook, or an unreadable value: the call fails so that someone is told
  scheduled = []; feed = 'deny'; setMs(at29(q2) + 3600e3 + 20 * 60e3); assert.match(await run(), /^500 .*failed/); feed = 'ok';
  setMs(at29(q2) + 3600e3 + 40 * 60e3); process.env.POSTS_QUEUE = value.slice(0, -4) + 'AAAA'; assert.match(await run(), /^500 queue unreadable/);
  // a post edited after approval is not scheduled
  process.env.POSTS_QUEUE = value; const fs = require('fs'), rf = fs.readFileSync;
  fs.readFileSync = (f, ...o) => { const x = rf(f, ...o); return String(f).endsWith(q2.id + '/caption.txt') ? x + ' edited' : x; };
  setMs(at29(q2) + 3600e3 + 60 * 60e3); assert.match(await run(), /^500 .*changed since approval/); assert.ok(!scheduled.some(s => s.message.startsWith(q2.caption)));
  fs.readFileSync = rf; delete process.env.POSTS_QUEUE;

  // tampered token cookie falls back to the chat token, which cannot post
  jar.wk_t = jar.wk_t.slice(0, -4) + 'AAAA'; assert.match((await go('/posts')).text, /ยังตั้งเวลาไม่ได้/);
  // login guessing is limited
  jar = {}; let last; for (let i = 0; i < 12; i++) last = await go('/posts/login', { key: 'no' }); assert.equal(last.status, 429);
  Date.now = now0; srv.close(); console.log('page posts: all checks passed'); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
