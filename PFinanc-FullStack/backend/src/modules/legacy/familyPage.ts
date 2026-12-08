/**
 * The page a family member opens (GET /api/legacy/open). One self-contained page: they type the access code, the page asks the API and
 * draws the answer. Everything is drawn with textContent, never innerHTML, so nothing the owner typed can run as code.
 */
export const familyPage = () => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Family asset map</title>
<style>
:root{color-scheme:light dark;--bg:#f6f8f6;--card:#fff;--ink:#14231b;--mute:#53645b;--line:#d5dcd7;--brand:#0d3829;--warn:#8a5a00;--warnbg:#fff4d6}
@media (prefers-color-scheme:dark){:root{--bg:#0f1713;--card:#17221c;--ink:#e8efe9;--mute:#9db0a5;--line:#2b3a31;--brand:#7bd0a6;--warn:#f3c969;--warnbg:#3a2f10}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:720px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:22px;margin:8px 0}h2{font-size:17px;margin:22px 0 8px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;margin:10px 0}
.mute{color:var(--mute);font-size:14px}.warn{background:var(--warnbg);color:var(--warn);border-radius:10px;padding:10px;font-size:14px}
input{font:inherit;width:100%;box-sizing:border-box;padding:12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:var(--ink);letter-spacing:1px}
button{font:inherit;font-weight:600;margin-top:10px;padding:12px 18px;border:0;border-radius:10px;background:var(--brand);color:var(--bg);cursor:pointer}
a{color:var(--brand)}ul,ol{padding-left:20px;margin:6px 0}.err{color:#b3261e;margin-top:8px}.pill{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;background:var(--line);margin-right:6px}
</style></head><body><main id="app">
<h1>Family asset map</h1>
<p class="mute">A relative has shared this list so you know where to look. Enter the access code you were given.</p>
<form id="f"><input id="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="PF-XXXXXXXX-XXXX-XXXX-XXXX" aria-label="Access code"><button type="submit">Open</button></form>
<div id="msg" class="err" role="alert"></div><div id="out"></div></main>
<script>
(function(){
  var KIND={BANK_ACCOUNT:'Bank account',FIXED_DEPOSIT:'Fixed deposit',INSURANCE:'Insurance',DEMAT:'Demat (shares)',MUTUAL_FUND:'Mutual funds',EPF:'Provident fund (EPF)',PPF:'PPF',NPS:'NPS',LOAN:'Loan',CREDIT_CARD:'Credit card',PROPERTY:'Property',OTHER:'Other'};
  function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
  function add(p,c){p.appendChild(c);return c}
  function list(p,tag,items){var l=add(p,el(tag));items.forEach(function(i){add(l,el('li',null,i))});return l}
  function inr(n){return '\\u20B9'+Math.round(n).toLocaleString('en-IN')}
  document.getElementById('f').addEventListener('submit',function(ev){
    ev.preventDefault();var msg=document.getElementById('msg'),out=document.getElementById('out');msg.textContent='';out.textContent='';
    fetch('/api/legacy/access',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:document.getElementById('code').value})})
    .then(function(r){return r.json().catch(function(){return {}})}).then(function(j){
      if(!j.success){msg.textContent=(j.error&&j.error.message)||j.message||'That did not work. Try again.';return}
      var d=j.data;document.getElementById('f').style.display='none';
      add(out,el('h1',null,d.ownerName+"'s asset map"));
      if(d.message){var m=add(out,el('div','card'));add(m,el('strong',null,'A message for you'));var pm=add(m,el('p'));pm.style.whiteSpace='pre-wrap';pm.textContent=d.message}
      add(out,el('div','warn',d.note));
      add(out,el('h2',null,'Where the money and papers are ('+d.assets.length+')'));
      d.assets.forEach(function(a){
        var c=add(out,el('div','card'));add(c,el('strong',null,a.title));
        var sub=KIND[a.kind]+' \\u00B7 '+a.institution+(a.refLast4?' \\u00B7 ending '+a.refLast4:'');add(c,el('div','mute',sub));
        if(a.approxValue!=null)add(c,el('div',null,'About '+inr(a.approxValue)));
        var nom=a.nomineeStatus==='NOMINATED'?('Nominee: '+(a.nomineeName||'recorded')+(a.nomineeRelation?' ('+a.nomineeRelation+')':'')):a.nomineeStatus==='NONE'?'No nominee, so legal heir papers will be needed':'Nominee not confirmed';
        add(c,el('div',null,nom));
        if(a.jointHolder)add(c,el('div',null,'Joint holder: '+a.jointHolder));
        if(a.documentsLocation)add(c,el('div',null,'Papers kept: '+a.documentsLocation));
        if(a.notes){var n=add(c,el('div','mute',a.notes));n.style.whiteSpace='pre-wrap'}
      });
      add(out,el('h2',null,'How to claim'));
      Object.keys(d.checklists).forEach(function(k){
        var cl=d.checklists[k],c=add(out,el('div','card'));add(c,el('strong',null,cl.title));add(c,el('div','mute','Who claims: '+cl.who));
        list(c,'ol',cl.steps);add(c,el('div','mute','Documents usually needed:'));list(c,'ul',cl.documents);
      });
      add(out,el('h2',null,'Other money to look for'));
      d.forgottenMoney.forEach(function(g){
        var c=add(out,el('div','card'));add(c,el('strong',null,g.title));add(c,el('div','mute',g.what));list(c,'ol',g.steps);
        if(g.link){var p=add(c,el('p'));var a=add(p,el('a',null,g.link.label));a.href=g.link.url;a.rel='noopener noreferrer';a.target='_blank'}
      });
    }).catch(function(){msg.textContent='Could not reach the server. Check your connection and try again.'});
  });
})();
</script></body></html>`;
