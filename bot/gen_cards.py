import json,re
from bs4 import BeautifulSoup
B='/home/claude/wiengket-heritage/'; SITE='https://wiengketheritage.com'
SLUG=['standard-double','superior-king','superior-twin','superior-studio','deluxe-double-balcony','family-room-balcony']
out={}
for lang,d in [('en',''),('th','th/'),('ja','ja/'),('zh','zh/')]:
    h=open(B+d+'index.html').read(); s=BeautifulSoup(h,'html.parser')
    blk=re.search(r'const ROOMS=\[(.*?)\];',h,re.S).group(1)
    rooms=[]
    for i,line in enumerate(re.findall(r'\{n:.*?\]\}',blk)):
        r=json.loads(re.sub(r'(\{|,)(\w+):',r'\1"\2":',line))
        rooms.append(dict(title=r['n'],subtitle=f"{r['b']} · {r['sz']} m² · THB {r['p']:,}+",image=f"{SITE}/img/{r['imgs'][0]}.jpg",url=f"{SITE}/{d}rooms/{SLUG[i]}/",fits=r['f']))
    food=[]
    for c in s.select('.eat-card'):
        img=c.select_one('img'); a=c.select_one('a.gmap')
        food.append(dict(title=c.h3.get_text(strip=True),subtitle=(c.select_one('.eat-type').get_text(' ',strip=True).lstrip('0123456789 ')+' · '+c.select_one('.eat-walk').get_text(' ',strip=True)+' — '+c.p.get_text(strip=True))[:78],image=img['src'] if img else None,url=a['href'] if a else None))
    seen=set()
    for li in s.select('.eat-more li[data-n], .dist.more li[data-n]'):
        if li['data-n'] in seen: continue
        seen.add(li['data-n']); a=li.select_one('a.nm')
        food.append(dict(title=a.get_text(strip=True).rstrip(' ↗'),subtitle=(li.small.get_text(strip=True)+' · '+li.select('span')[-1].get_text(' ',strip=True)),image=None,url=a['href']))
    sights=[]
    for li in s.select('li[data-n^=s]'):
        a=li.select_one('a.nm'); img=li.select_one('img'); sp=[x for x in li.find_all('span',recursive=False)]
        walk=sp[-1].get_text(' ',strip=True) if sp else ''
        sights.append(dict(title=a.get_text(strip=True).rstrip(' ↗'),subtitle=(walk+' — '+(li.small.get_text(strip=True) if li.small else ''))[:78],image=img['src'] if img else None,url=a['href']))
    g=s.select_one('#getting-here')
    out[lang]=dict(rooms=rooms,food=food,sights=sights,transport=g.get_text(' ',strip=True)[:2500] if g else '')
json.dump(out,open(B+'bot/cards.json','w'),ensure_ascii=False)
for l in out: print(l,len(out[l]['rooms']),len(out[l]['food']),len(out[l]['sights']))
print(json.dumps(out['th']['sights'][0],ensure_ascii=False)[:400]); print(json.dumps(out['th']['food'][7],ensure_ascii=False)[:300])

# NOTE: transport_cards are added separately (see git history c74 'transport cards'); re-add after regenerating.
