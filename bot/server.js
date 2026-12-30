// Wiengket Heritage chatbot: website widget + Facebook Messenger, powered by Claude Haiku.
// Env: ANTHROPIC_API_KEY, FB_PAGE_TOKEN, FB_VERIFY_TOKEN, (optional) MODEL, ALLOW_ORIGIN
// Facebook post scheduler at /posts: see pageposts.js (needs POSTS_KEY)
const http = require('http');
const fs = require('fs');
const path = require('path');
const pagePosts = require('./pageposts');

const MODEL = process.env.MODEL || 'claude-haiku-5-5';
const ALLOW = (process.env.ALLOW_ORIGIN || 'https://wiengketheritage.com,https://www.wiengketheritage.com').split(',');
const CARDS = JSON.parse(fs.readFileSync(path.join(__dirname, 'cards.json'), 'utf8'));
const HOTEL_LL = '13.755922,100.498122';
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
1. Standard Double Room – double bed, 20 m², room 204, no full window (only a small high pane), from THB 1,650
2. Superior King Room – king bed, 20 m², rooms 201/203, from THB 1,750
3. Superior Twin Room – twin beds, 20 m², room 202, from THB 1,750
4. Superior Studio Room – double bed, 28 m², corner room 205, from THB 1,950
5. Deluxe Double Balcony Room – double bed, 27 m², private balcony, rooms 303/304, from THB 2,150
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
- Parking: street parking beside or in front of the hotel for up to 2 cars; overnight parking is possible. Guests must tell staff in advance that they are coming by car. Do not promise or reserve a space. There is no parking fee.
- Contact a human: LINE ID 0859112977 (never write an @ before it; link: https://line.me/R/ti/p/~0859112977), WhatsApp https://wa.me/66859112977, phone +66 85 911 2977.
- Ratings: Booking.com 9.4, Google 4.9.
${ROOMS}

Website text for reference (food spots, sights, walking times, story):
"""${siteText()}"""

Thai version of the website (use these exact Thai names for shops and places when replying in Thai):
"""${siteText('th/index.html', 14000)}"""

Card lists (index=title) per language — use with show_cards / walking_route:
EN:
${cardIndex('en')}
TH:
${cardIndex('th')}

How to answer:
- If the guest asks more than one thing (e.g. parking and prices), answer every question in the same reply, even if cards cover only one of them. For a price question without dates, give the lowest "from" rate, say the price depends on the dates, and ask for dates and number of guests.
- When replying in Thai use the polite female particle ค่ะ/คะ. Reply in the guest's language (Thai, English, Japanese, Chinese...). Keep it short and warm: 1–4 sentences (max ~80 words), plain chat text. No markdown: no **bold**, no headings, no bullet symbols.
- Availability: when a guest asks if rooms are free, prices for dates, or wants to book, get check-in, check-out and number of adults/children if missing. Then call check_availability, then booking_link. Tell them plainly which room types are free for the whole stay (e.g. "วันที่ 16–18 ม.ค. ว่าง: Deluxe Double Balcony 1 ห้อง, Family Room 2 ห้อง"), suggest a room that fits their group, and give the Booking.com link to see prices and book. If no rooms are free, say so and suggest other dates or contacting staff. If check_availability returns an error, just give the Booking.com link positively without apologising.
- If the guest insists on a yes/no answer from a person, offer staff on LINE/WhatsApp who can confirm.
- Today's date is ${'${TODAY}'}; interpret "tomorrow", "this weekend", etc. from it.
- For food spots, sights and walking times use only the names, dishes and times written in the website text; do not add descriptions that are not there.
- Never invent facts, prices, policies or availability. If unsure, or the guest asks for something special (airport pickup, early check-in, luggage, complaints, refunds), offer LINE/WhatsApp/phone to reach staff.
- Use show_cards for room options, food or sights, and walking_route for sightseeing plans. Use the guest's language for lang. Keep the text short because cards carry the details, but always write at least one sentence with a recommendation that fits the guest (e.g. 4 people → Family Room with Balcony, 2 double beds).
- Getting here: if the airport is known show only its cards; otherwise show ALL transport_cards at once (do not ask first) and add one short tip.
- Hotel facts (Wi-Fi, breakfast, check-in, deposit, children, lift, parking, rules, contact): answer in one sentence AND show_cards hotel_info with only the matching item index(es) from the card list, never the whole set for a specific question.
- Convenience stores, supermarkets, markets, malls, shopping: show_cards shops (nearest first).
- Always pair a short answer with cards whenever a card type fits; text-only replies are for things no card covers.
- Never ask for or accept card numbers or payment details.`;

const TOOLS = [{
  name: 'show_cards',
  description: 'Show the guest swipeable picture cards. type: rooms (room types), food (restaurants & street food nearby), sights (attractions nearby with walking time), transport_cards (how to get to the hotel from BKK/DMK airports and MRT, each opens Google Maps directions; use for any getting-here question, items 0-2 = Suvarnabhumi (bus S1, taxi, Airport Rail Link), 3-4 = Don Mueang (bus A4, taxi), 5 = MRT Sam Yot, 6 = city bus, 7 = taxi in the city), shops (7-Eleven, Big C mini, Bang Lamphu Market, Old Siam Plaza, ICONSIAM, MBK, centralwOrld with walking time/hours), hotel_info (check-in/out, Wi-Fi & room amenities, breakfast/refreshment corner, housekeeping & water, children/extra bed, stairs/no lift/house rules, contact staff, street parking). Use whenever the guest asks for room options, where to eat, or what to see. Pick the items that fit (indexes from the lists in the system prompt), max 10.',
  input_schema: { type: 'object', properties: { type: { type: 'string', enum: ['rooms', 'food', 'sights', 'transport_cards', 'shops', 'hotel_info'] }, lang: { type: 'string', enum: ['en', 'th', 'ja', 'zh'] }, items: { type: 'array', items: { type: 'integer' }, description: '0-based indexes; omit for the first 8' } }, required: ['type', 'lang'] }
}, {
  name: 'walking_route',
  description: 'Make a Google Maps walking route starting at the hotel through chosen sights (indexes from the sights list, in visiting order, 2-8 stops). Use when the guest asks for a sightseeing route / day plan / walking tour.',
  input_schema: { type: 'object', properties: { lang: { type: 'string', enum: ['en', 'th', 'ja', 'zh'] }, stops: { type: 'array', items: { type: 'integer' } }, title: { type: 'string' } }, required: ['lang', 'stops'] }
}, {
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

async function runTool(c, cards) {
  if (c.name === 'check_availability') return checkAvailability(c.input);
  if (c.name === 'booking_link') { const r = bookingLink(c.input); if (r.url) cards.push({ title: 'Booking.com', subtitle: `${c.input.checkin} → ${c.input.checkout} · ${r.nights} night(s)`, image: 'https://wiengketheritage.com/img/front.jpg', url: r.url, book: true }); return r; }
  if (c.name === 'show_cards') { const x = pickCards(c.input); cards.push(...x); return { shown: x.map(k => k.title), note: 'Cards are displayed to the guest BELOW your message (never say above). Any text you wrote before this call was NOT shown. Now write the actual answer to every question the guest asked in the guest\'s own language (1-2 sentences); do not list the cards again.' }; }
  if (c.name === 'walking_route') { const L = CARDS[c.input.lang] || CARDS.en; (c.input.stops || []).map(i => L.sights[i]).filter(Boolean).slice(0, 8).forEach((p, k) => cards.push({ ...p, title: `${k + 1}. ${p.title}` })); const r = routeCard(c.input); if (r) cards.push(r); return r ? { shown: r.subtitle, url: r.url, note: 'Route card shown; briefly describe the walk order and rough total time from the sights walking times.' } : { error: 'no stops' }; }
  return { error: 'unknown tool' };
}
function pickCards({ type, lang = 'en', items }) {
  const L = CARDS[lang] || CARDS.en, list = L[type] || [];
  const idx = (Array.isArray(items) && items.length ? items : list.map((_, i) => i).slice(0, 8)).filter(i => list[i]).slice(0, 10);
  return idx.map(i => list[i]);
}
function routeCard({ lang = 'en', stops = [], title }) {
  const L = CARDS[lang] || CARDS.en;
  const pts = stops.map(i => L.sights[i]).filter(Boolean).slice(0, 8);
  if (pts.length < 1) return null;
  const ll = p => ((p.url || '').match(/query=([-\d.]+,[-\d.]+)/) || [])[1] || encodeURIComponent(p.title + ' Bangkok');
  const way = pts.slice(0, -1).map(ll).join('|');
  const url = `https://www.google.com/maps/dir/?api=1&travelmode=walking&origin=${HOTEL_LL}&destination=${ll(pts[pts.length - 1])}${way ? '&waypoints=' + encodeURIComponent(way) : ''}`;
  return { title: ('🗺 ' + (title || 'Walking route')).slice(0, 80), subtitle: ('Wiengket Heritage → ' + pts.map(p => p.title).join(' → ')).slice(0, 80), image: pts[0].image, url, route: true };
}
function cardIndex(lang) {
  const L = CARDS[lang] || CARDS.en;
  return ['rooms', 'food', 'sights', 'transport_cards', 'shops', 'hotel_info'].map(t => t + ': ' + (L[t] || []).map((c, i) => `${i}=${c.title}`).join('; ')).join('\n');
}

async function claude(messages, cards = []) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  const sys = SYSTEM.replace('${TODAY}', today);
  let msgs = messages.slice(-20);
  for (let step = 0; step < 5; step++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 1000, system: [{ type: 'text', text: sys, cache_control: { type: 'ephemeral' } }], tools: TOOLS, messages: msgs })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 300));
    if (j.stop_reason !== 'tool_use') return j.content.filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
    msgs = [...msgs, { role: 'assistant', content: j.content },
      { role: 'user', content: await Promise.all(j.content.filter(c => c.type === 'tool_use').map(async c => ({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(await runTool(c, cards)) }))) }];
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
  const psid = ev.sender && ev.sender.id, text = (ev.message && !ev.message.is_echo && ((ev.message.quick_reply && ev.message.quick_reply.payload) || ev.message.text)) || (ev.postback && (ev.postback.payload || ev.postback.title));
  if (!psid || !text) return;
  if (/^\s*(ลบข้อมูล(ของฉัน)?|delete my data)\s*[.!]?\s*$/i.test(text)) {
    fbHist.delete(psid);
    return fbSend(psid, /[\u0E00-\u0E7F]/.test(text)
      ? 'ล้างความจำของผู้ช่วยเกี่ยวกับบทสนทนานี้แล้วค่ะ หากต้องการให้ลบข้อความออกจากกล่องข้อความของเพจด้วย กรุณาแจ้งโรงแรมที่ LINE ID 0859112977 หรือโทร 085 911 2977 ค่ะ\nhttps://wiengketheritage.com/th/privacy/#delete'
      : 'The assistant\'s memory of this conversation has been cleared. To have it removed from our Page inbox too, please contact us on WhatsApp or phone: +66 85 911 2977.\nhttps://wiengketheritage.com/privacy/#delete');
  }
  const h = fbHist.get(psid) || []; h.push({ role: 'user', content: text });
  let reply; const cards = [];
  try { reply = await claude(h, cards); } catch (e) { console.error(e); reply = 'Sorry, please message us on LINE or WhatsApp: +66 85 911 2977'; }
  h.push({ role: 'assistant', content: reply }); fbHist.set(psid, h.slice(-16));
  if (reply) await fbSend(psid, reply);
  if (cards.length) await fbCards(psid, cards, /[\u0E00-\u0E7F]/.test(text) ? 'th' : 'en');
  await fbQuick(psid, /[\u0E00-\u0E7F]/.test(text) ? 'th' : 'en');
}
async function fbQuick(psid, lang) {
  const Q = lang === 'th'
    ? [['🛏 ห้องพัก', 'มีห้องแบบไหนบ้าง'], ['📅 จองห้องพัก', 'อยากจองห้องพัก'], ['✈️ การเดินทาง', 'เดินทางมาโรงแรมยังไง'], ['🗺 แนะนำที่เที่ยว', 'แนะนำที่เที่ยวใกล้ๆ และเส้นทางเดินครึ่งวัน'], ['🍜 แนะนำอาหาร', 'แนะนำร้านอาหารใกล้ๆ']]
    : [['🛏 Rooms', 'What rooms do you have?'], ['📅 Book a room', 'I want to book a room'], ['✈️ Getting here', 'How do I get to the hotel?'], ['🗺 Things to see', 'What to see nearby and a half-day walking route'], ['🍜 Food', 'Recommend food nearby']];
  await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(process.env.FB_PAGE_TOKEN || '')}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text: lang === 'th' ? 'เลือกหัวข้อได้เลยค่ะ 👇' : 'Pick a topic 👇', quick_replies: Q.map(([t, p]) => ({ content_type: 'text', title: t.slice(0, 20), payload: p })) } })
  }).catch(() => {});
}
async function fbCards(psid, cards, lang = 'en') {
  if (cards.length > 1) await fbSend(psid, lang === 'th' ? `👉 มีทั้งหมด ${Math.min(cards.length, 10)} การ์ด ปัดการ์ดไปทางซ้ายเพื่อดูแบบอื่น (บนคอมกดลูกศร ›)` : `👉 ${Math.min(cards.length, 10)} cards – swipe left to see more (on desktop click ›)`);
  cards = cards.map(c => c.image ? c : { ...c, image: 'https://wiengketheritage.com/img/street.jpg' });
  const elements = cards.slice(0, 10).map(c => ({
    title: (c.title || '').slice(0, 80), subtitle: (c.subtitle || '').slice(0, 80),
    ...(c.image ? { image_url: c.image } : {}),
    ...(c.url ? { default_action: { type: 'web_url', url: c.url }, buttons: [{ type: 'web_url', url: c.url, title: c.book ? 'Book on Booking.com' : c.route ? 'Open route' : c.fits ? 'See room' : /wa\.me/.test(c.url) ? 'WhatsApp' : /wiengketheritage\.com/.test(c.url) ? (lang === 'th' ? 'ดูรายละเอียด' : 'See details') : 'Open map' }] } : {})
  }));
  await fetch(`https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(process.env.FB_PAGE_TOKEN || '')}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ recipient: { id: psid }, messaging_type: 'RESPONSE', message: { attachment: { type: 'template', payload: { template_type: 'generic', elements } } } })
  });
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
    if (await pagePosts.handle(req, res, url, body)) return;
    if (url.pathname === '/avail-test') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(await checkAvailability({ checkin: url.searchParams.get('in'), checkout: url.searchParams.get('out'), adults: +url.searchParams.get('a') || 2 }))); }
    if (url.pathname === '/chat' && req.method === 'POST') {
      const ip = (req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket.remoteAddress;
      if (limited(ip)) { res.statusCode = 429; return res.end(JSON.stringify({ reply: 'Too many messages, please wait a minute.' })); }
      const { messages } = JSON.parse(await body(req) || '{}');
      const clean = (Array.isArray(messages) ? messages : []).filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));
      if (!clean.length || clean[clean.length - 1].role !== 'user') { res.statusCode = 400; return res.end('{}'); }
      const cards = [];
      const reply = await claude(clean, cards);
      res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ reply, cards: cards.slice(0, 10) }));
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
}).listen(process.env.PORT || 3000, () => { console.log('bot up'); pagePosts.watchQueue(); });
