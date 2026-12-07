// Wiengket Heritage chatbot: website widget + Facebook Messenger, powered by Claude Haiku.
// Env: ANTHROPIC_API_KEY, FB_PAGE_TOKEN, FB_VERIFY_TOKEN, (optional) MODEL, ALLOW_ORIGIN
const http = require('http');
const fs = require('fs');
const path = require('path');

const MODEL = process.env.MODEL || 'claude-haiku-5-5';
const ALLOW = (process.env.ALLOW_ORIGIN || 'https://wiengketheritage.com,https://www.wiengketheritage.com').split(',');
const BOOKING = 'https://www.booking.com/hotel/th/wiengket-heritage-1964.html';

// ---- knowledge: hand-written facts + text pulled from the live site's English page
function siteText(f = 'index.html', n = 18000) {
  try {
    let s = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    s = s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/g, ' ')
         .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ');
    return s.slice(0, n);
  } catch { return ''; }
}
const ROOMS = `Rooms (price = guide "from" rate per night, live price on Booking.com):
1. Standard Double – double bed, 20 m², room 204, from THB 1,650
2. Superior King – king bed, 20 m², rooms 201/203, from THB 1,750
3. Superior Twin – twin beds, 20 m², room 202, from THB 1,750
4. Superior Studio – double bed, 28 m², corner room 205, from THB 1,950
5. Deluxe Double Balcony – double bed, 27 m², private balcony, rooms 303/304, from THB 2,150
6. Family Room with Balcony – 2 double beds, 32 m², rooms 301/302, from THB 2,950
Room pages: https://wiengketheritage.com/rooms/<standard-double|superior-king|superior-twin|superior-studio|deluxe-double-balcony|family-room-balcony>/`;

const SYSTEM = `You are the friendly front-desk assistant of Wiengket Heritage 1964, a small boutique heritage hotel in a 1964 building in Bangkok Old Town (Phra Nakhon).

Key facts:
- Address: 208/4-5 Trok Sake, Tanao Road, Wat Bowon Niwet, Phra Nakhon, Bangkok 10200. Thai address for taxi: โรงแรมเวียงเกตุ เฮอริเทจ 1964 ถนนตะนาว ใกล้ถนนข้าวสาร และอนุสาวรีย์ประชาธิปไตย แขวงวัดบวรนิเวศ เขตพระนคร กรุงเทพฯ 10200
- Check-in from 14:00, check-out until 12:00. Passport (or Thai ID) required.
- Bookings are made ONLY on Booking.com (no direct booking, no payment taken in chat). Payment through Booking.com. Refundable cash damage deposit THB 500 at check-in.
- Cancellation depends on the rate the guest chooses on Booking.com; terms are shown there before confirming.
- Children aged 3+ welcome. Extra bed THB 450/night on request, subject to availability. No cots. Main guest must be 18+.
- No breakfast service; complimentary refreshment corner. Stairs only, no lift. Non-smoking. No pets. No parties.
- Contact a human: LINE @ 0859112977 (https://line.me/R/ti/p/~0859112977), WhatsApp https://wa.me/66859112977, phone +66 85 911 2977.
- Ratings: Booking.com 9.4, Google 4.9.
${ROOMS}

Website text for reference (food spots, sights, walking times, story):
"""${siteText()}"""

Thai version of the website (use these exact Thai names for shops and places when replying in Thai):
"""${siteText('th/index.html', 14000)}"""

How to answer:
- When replying in Thai use the polite female particle ค่ะ/คะ. Reply in the guest's language (Thai, English, Japanese, Chinese...). Keep it short and warm: 1–4 sentences (max ~80 words), plain chat text. No markdown: no **bold**, no headings, no bullet symbols.
- Availability: when a guest asks if rooms are free, prices for dates, or wants to book, get check-in, check-out and number of adults/children if missing. Then call check_availability, then booking_link. Tell them plainly which room types are free for the whole stay (e.g. "วันที่ 16–18 ม.ค. ว่าง: Deluxe Double Balcony 1 ห้อง, Family Room 2 ห้อง"), suggest a room that fits their group, and give the Booking.com link to see prices and book. If no rooms are free, say so and suggest other dates or contacting staff. If check_availability returns an error, just give the Booking.com link positively without apologising.
- If the guest insists on a yes/no answer from a person, offer staff on LINE/WhatsApp who can confirm.
- Today's date is ${'${TODAY}'}; interpret "tomorrow", "this weekend", etc. from it.
- For food spots, sights and walking times use only the names, dishes and times written in the website text; do not add descriptions that are not there.
- Never invent facts, prices, policies or availability. If unsure, or the guest asks for something special (airport pickup, early check-in, luggage, complaints, refunds), offer LINE/WhatsApp/phone to reach staff.
- Never ask for or accept card numbers or payment details.`;

const TOOLS = [{
  name: 'check_availability',
  description: 'Check how many rooms of each type are free for the guest\'s dates (live data from the hotel system). Call this before booking_link whenever the guest gives dates.',
  input_schema: { type: 'object', properties: { checkin: { type: 'string', description: 'YYYY-MM-DD' }, checkout: { type: 'string', description: 'YYYY-MM-DD' }, adults: { type: 'integer' }, children: { type: 'integer' } }, required: ['checkin', 'checkout'] }
}, {
  name: 'booking_link',
  description: 'Build a Booking.com link for Wiengket Heritage 1964 with the guest\'s dates so they see live availability and prices.',
  input_schema: { type: 'object', properties: {
    checkin: { type: 'string', description: 'YYYY-MM-DD' }, checkout: { type: 'string', description: 'YYYY-MM-DD' },
    adults: { type: 'integer' }, children: { type: 'integer' }, lang: { type: 'string', description: 'en-gb, th, ja, zh-cn' } },
    required: ['checkin', 'checkout', 'adults'] }
}];

function bookingLink({ checkin, checkout, adults = 2, children = 0, lang = 'en-gb' }) {
  const ok = d => /^\d{4}-\d{2}-\d{2}$/.test(d);
  if (!ok(checkin) || !ok(checkout) || checkout <= checkin) return { error: 'Invalid dates: check-out must be after check-in, format YYYY-MM-DD.' };
  const p = new URLSearchParams({ checkin, checkout, group_adults: adults, group_children: children, no_rooms: 1, selected_currency: 'THB', lang });
  for (let i = 0; i < children; i++) p.append('age', '5');
  const nights = Math.round((Date.parse(checkout) - Date.parse(checkin)) / 864e5);
  return { url: `${BOOKING}?${p}#availability`, nights };
}

// SiteMinder / Little Hotelier Direct Booking API. Env: LH_API_KEY, LH_PROPERTY_ID
const SM = 'https://directbooking.siteminder.com/public-api/api';
let roomNames = null;
async function smGet(p) {
  const r = await fetch(SM + p, { headers: { 'x-sm-api-key': process.env.LH_API_KEY }, signal: AbortSignal.timeout(10000) });
  const t = await r.text();
  if (!r.ok) throw new Error(r.status + ' ' + t.slice(0, 200));
  return JSON.parse(t);
}
async function loadRoomNames(pid) {
  if (roomNames) return roomNames;
  const m = {};
  try {
    const j = await smGet(`/properties/${pid}/room-types?limit=50`);
    for (const rt of (Array.isArray(j) ? j : j.data || j.items || j.roomTypes || [])) m[rt.uuid || rt.id || rt.roomTypeUuid] = rt.name || rt.title;
  } catch (e) { console.error('room-types', e.message); }
  return (roomNames = m);
}
async function checkAvailability({ checkin, checkout, adults = 2, children = 0 }) {
  const pid = process.env.LH_PROPERTY_ID;
  if (!process.env.LH_API_KEY || !pid) return { error: 'Live availability not connected; give the Booking.com link.' };
  const ok = d => /^\d{4}-\d{2}-\d{2}$/.test(d);
  if (!ok(checkin) || !ok(checkout) || checkout <= checkin) return { error: 'Invalid dates.' };
  try {
    const names = await loadRoomNames(pid);
    const q = await smGet(`/properties/${pid}/quotes?checkIn=${checkin}&checkOut=${checkout}&adults=${adults}&children=${children}`);
    const rooms = {};
    for (const x of (Array.isArray(q) ? q : q.data || [])) {
      const n = names[x.roomTypeUuid] || x.roomTypeUuid;
      rooms[n] = Math.max(rooms[n] || 0, Number(x.availability) || 0);
    }
    if (!Object.keys(rooms).length) return { error: 'No live data for these dates; just give the Booking.com link positively. Do not say sold out.' };
    return { checkin, checkout, adults, children, rooms_free_for_whole_stay: rooms, note: 'Counts only; prices are shown on Booking.com.' };
  } catch (e) { console.error('quotes', e.message); return { error: 'Availability check failed; give the Booking.com link.' }; }
}

async function claude(messages) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const sys = SYSTEM.replace('${TODAY}', today);
  let msgs = messages.slice(-20);
  for (let step = 0; step < 4; step++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 1000, system: [{ type: 'text', text: sys, cache_control: { type: 'ephemeral' } }], tools: TOOLS, messages: msgs })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 300));
    if (j.stop_reason !== 'tool_use') return j.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
    msgs = [...msgs, { role: 'assistant', content: j.content },
      { role: 'user', content: await Promise.all(j.content.filter(c => c.type === 'tool_use').map(async c => ({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(c.name === 'check_availability' ? await checkAvailability(c.input) : bookingLink(c.input)) }))) }];
  }
  return 'Please contact us on LINE or WhatsApp (+66 85 911 2977) and our staff will help you.';
}

// ---- Messenger: keep short per-user history in memory
const fbHist = new Map();
async function fbSend(psid, text) {
  for (const part of text.match(/[\s\S]{1,1900}/g) || []) {
    await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(process.env.FB_PAGE_TOKEN || '')}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text: part } })
    });
  }
}
async function fbHandle(ev) {
  const psid = ev.sender && ev.sender.id, text = ev.message && !ev.message.is_echo && ev.message.text;
  if (!psid || !text) return;
  const h = fbHist.get(psid) || []; h.push({ role: 'user', content: text });
  let reply;
  try { reply = await claude(h); } catch (e) { console.error(e); reply = 'Sorry, please message us on LINE or WhatsApp: +66 85 911 2977'; }
  h.push({ role: 'assistant', content: reply }); fbHist.set(psid, h.slice(-16));
  await fbSend(psid, reply);
}

// ---- simple per-IP rate limit for the web widget
const hits = new Map();
function limited(ip) { const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 60e3); a.push(now); hits.set(ip, a); return a.length > 12; }

function body(req) { return new Promise((res, rej) => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e5) req.destroy(); }); req.on('end', () => res(d)); req.on('error', rej); }); }

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const origin = req.headers.origin;
  if (origin && ALLOW.includes(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'content-type'); }
  if (req.method === 'OPTIONS') return res.end();
  try {
    if (url.pathname === '/health') return res.end('ok');
    if (url.pathname === '/avail-test') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(await checkAvailability({ checkin: url.searchParams.get('in'), checkout: url.searchParams.get('out'), adults: +url.searchParams.get('a') || 2 }))); }
    if (url.pathname === '/chat' && req.method === 'POST') {
      const ip = (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress;
      if (limited(ip)) { res.statusCode = 429; return res.end(JSON.stringify({ reply: 'Too many messages, please wait a minute.' })); }
      const { messages } = JSON.parse(await body(req) || '{}');
      const clean = (Array.isArray(messages) ? messages : []).filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));
      if (!clean.length || clean[clean.length - 1].role !== 'user') { res.statusCode = 400; return res.end('{}'); }
      const reply = await claude(clean);
      res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ reply }));
    }
    if (url.pathname === '/webhook' && req.method === 'GET') {
      if (url.searchParams.get('hub.verify_token') === process.env.FB_VERIFY_TOKEN) return res.end(url.searchParams.get('hub.challenge') || '');
      res.statusCode = 403; return res.end();
    }
    if (url.pathname === '/webhook' && req.method === 'POST') {
      const raw = await body(req);
      if (process.env.FB_APP_SECRET) {
        const sig = 'sha256=' + require('crypto').createHmac('sha256', process.env.FB_APP_SECRET).update(raw).digest('hex');
        if (req.headers['x-hub-signature-256'] !== sig) { res.statusCode = 403; return res.end(); }
      }
      const j = JSON.parse(raw || '{}'); res.end('EVENT_RECEIVED');
      for (const e of j.entry || []) for (const ev of e.messaging || []) fbHandle(ev).catch(console.error);
      return;
    }
    res.statusCode = 404; res.end();
  } catch (e) { console.error(e); res.statusCode = 500; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ reply: 'Sorry, something went wrong. Please contact us on LINE or WhatsApp: +66 85 911 2977' })); }
}).listen(process.env.PORT || 3000, () => console.log('bot up'));
