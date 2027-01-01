// Counts contact clicks on every page except the home pages, which do it in their own script.
addEventListener('click',function(e){
  var a=e.target.closest&&e.target.closest('a[href]');if(!a||!window.gtag)return;var h=a.getAttribute('href');
  var n=h.indexOf('tel:')===0?'call_click':h.indexOf('line.me')>-1?'line_click':h.indexOf('wa.me')>-1?'whatsapp_click':h.indexOf('roongrojtrans.com')>-1||h.indexOf('roongrojtour.com')>-1?'partner_click':'';
  if(n)gtag('event',n,{page:location.pathname});
});
