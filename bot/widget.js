(function(){
var API='https://wiengket-bot.onrender.com/chat';
var L=(document.documentElement.lang||'en').slice(0,2);
var T={en:['Ask us anything','Hi! Ask me about rooms, check-in, getting here or food nearby. I can also send you a Booking.com link for your dates.','Type a message…','Send'],
th:['สอบถามเราได้เลย','สวัสดีครับ ถามเรื่องห้องพัก เวลาเช็กอิน การเดินทาง หรือร้านอาหารใกล้ ๆ ได้เลย บอกวันเข้าพักมา จะส่งลิงก์ Booking.com ให้ค่ะ','พิมพ์ข้อความ…','ส่ง'],
ja:['お気軽にどうぞ','こんにちは！客室、チェックイン、アクセス、周辺の食事について何でもどうぞ。ご希望の日程で Booking.com のリンクもお送りします。','メッセージを入力…','送信'],
zh:['有问题随时问','您好！可以问客房、入住时间、交通或附近美食。告诉我日期，我可以发送 Booking.com 链接给您。','输入消息…','发送']}[L]||null;
if(!T)T=['Ask us anything','Hi! Ask me about rooms, check-in, getting here or food nearby.','Type a message…','Send'];
var css='#wkb-btn{position:fixed;right:18px;bottom:18px;z-index:9998;background:#1f3a31;color:#fff;border:0;border-radius:28px;padding:13px 18px;font:500 14px/1 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer}'+
'#wkb{position:fixed;right:18px;bottom:76px;z-index:9999;width:min(360px,calc(100vw - 24px));height:min(520px,calc(100vh - 110px));background:#faf6ee;border:1px solid #ddd2bf;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;font:14px/1.5 system-ui,sans-serif;color:#2b2620}'+
'#wkb.open{display:flex}#wkb header{background:#1f3a31;color:#fff;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;font-weight:600}#wkb header button{background:none;border:0;color:#fff;font-size:20px;cursor:pointer}'+
'#wkb .log{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px}#wkb .m{max-width:85%;padding:8px 11px;border-radius:12px;white-space:pre-wrap;word-wrap:break-word}#wkb .b{background:#fff;border:1px solid #e8dfcf;align-self:flex-start}#wkb .u{background:#7a3f2a;color:#fff;align-self:flex-end}#wkb .m a{color:#1f3a31;font-weight:600}'+
'#wkb .cards{display:flex;gap:8px;overflow-x:auto;align-self:stretch;padding-bottom:4px}#wkb .card{flex:0 0 200px;background:#fff;border:1px solid #e8dfcf;border-radius:10px;overflow:hidden;text-decoration:none;color:inherit;display:block}#wkb .card img{width:100%;height:110px;object-fit:cover;display:block;background:#efe7d8}#wkb .card b{display:block;padding:7px 9px 0;font-size:13px}#wkb .card small{display:block;padding:2px 9px 8px;color:#6f6558;font-size:12px;line-height:1.35}#wkb .card.bk{background:#1f3a31;color:#fff}#wkb .card.bk small{color:#d9e4dd}#wkb form{display:flex;border-top:1px solid #ddd2bf}#wkb input{flex:1;border:0;padding:12px;font:inherit;background:#fff;min-width:0}#wkb form button{border:0;background:#b08d57;color:#fff;padding:0 16px;font:inherit;font-weight:600;cursor:pointer}';
var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
var btn=document.createElement('button');btn.id='wkb-btn';btn.type='button';btn.textContent='💬 '+T[0];
var box=document.createElement('div');box.id='wkb';box.innerHTML='<header><span>Wiengket Heritage 1964</span><button type="button" aria-label="close">×</button></header><div class="log"></div><form><input maxlength="500" placeholder="'+T[2]+'"><button>'+T[3]+'</button></form>';
document.body.appendChild(btn);document.body.appendChild(box);
var log=box.querySelector('.log'),inp=box.querySelector('input'),hist=[];
function esc(s){return s.replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function add(t,who){var d=document.createElement('div');d.className='m '+who;d.innerHTML=esc(t.replace(/\*\*/g,'')).replace(/https?:\/\/[^\s<)]+/g,function(u){return'<a href="'+u+'" target="_blank" rel="noopener">'+(u.indexOf('booking.com')>-1?'Booking.com ↗':u)+'</a>'});log.appendChild(d);log.scrollTop=log.scrollHeight;return d}
function addCards(cs){var d=document.createElement('div');d.className='cards';cs.forEach(function(c){var a=document.createElement('a');a.className='card'+(c.book?' bk':'');a.href=c.url||'#';a.target='_blank';a.rel='noopener';a.innerHTML=(c.image?'<img loading="lazy" referrerpolicy="no-referrer" src="'+esc(c.image)+'" alt="">':'')+'<b>'+esc(c.title||'')+'</b><small>'+esc(c.subtitle||'')+'</small>';if(c.book)a.addEventListener('click',function(){if(window.gtag)gtag('event','book_click',{method:'chatbot'})});d.appendChild(a)});log.appendChild(d);log.scrollTop=log.scrollHeight}
add(T[1],'b');
btn.onclick=function(){box.classList.toggle('open');if(box.classList.contains('open'))inp.focus();if(window.gtag)gtag('event','chat_open')};
box.querySelector('header button').onclick=function(){box.classList.remove('open')};
log.addEventListener('click',function(e){var a=e.target.closest('a');if(a&&a.href.indexOf('booking.com')>-1&&window.gtag)gtag('event','book_click',{method:'chatbot'})});
box.querySelector('form').onsubmit=function(e){e.preventDefault();var t=inp.value.trim();if(!t)return;inp.value='';add(t,'u');hist.push({role:'user',content:t});
var w=add('…','b');fetch(API,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({messages:hist.slice(-16)})}).then(function(r){return r.json()}).then(function(j){w.remove();var r=j.reply||'…';hist.push({role:'assistant',content:r});if(j.reply)add(r,'b');if(j.cards&&j.cards.length)addCards(j.cards)}).catch(function(){w.remove();add('Sorry, please contact us on LINE/WhatsApp +66 85 911 2977','b');hist.pop()})};
})();
