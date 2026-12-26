// 앱 연결 화면(/app/authorize)과 연결된 앱 화면(/app/connected).
// 사이트와 같은 주소에서 열리므로, 사이트에 로그인해 둔 브라우저면 그 로그인(localStorage rp.token)을 그대로 씁니다.
// 로그인 전이면 이 화면에서 바로 로그인합니다(비밀번호는 사이트 화면과 같이 브라우저에서 계산한 증명값만 보냄).

const CSS = `
:root{color-scheme:light dark;--bg:#f7f1f0;--card:#fff;--ink:#2b2224;--muted:#7d6f72;--accent:#c8456b;--rule:#eadfe0}
@media (prefers-color-scheme:dark){:root{--bg:#1b1516;--card:#251d1f;--ink:#f1e8e9;--muted:#a8999c;--accent:#e0708f;--rule:#3a2e31}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}
main{max-width:440px;margin:0 auto;padding:32px 20px}
.card{background:var(--card);border:1px solid var(--rule);border-radius:16px;padding:24px}
h1{font-size:20px;margin:0 0 6px}p{margin:8px 0}.muted{color:var(--muted);font-size:14px}
ul{padding:0;margin:16px 0;list-style:none}li{padding:10px 0;border-top:1px solid var(--rule)}li:first-child{border-top:0}
label{display:block;font-size:14px;color:var(--muted);margin:12px 0 4px}
input{width:100%;padding:12px;border:1px solid var(--rule);border-radius:10px;background:transparent;color:inherit;font:inherit}
.row{display:flex;gap:10px;margin-top:20px}button{flex:1;padding:12px;border-radius:999px;border:1px solid var(--rule);background:transparent;color:inherit;font:inherit;cursor:pointer}
button.main{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}button:disabled{opacity:.5}
.err{color:#c0392b;font-size:14px;min-height:1em}.app{display:flex;justify-content:space-between;align-items:center;gap:12px}.app button{flex:0 0 auto;padding:8px 14px}
`;

const COMMON_JS = `
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function call(fn,...args){const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({fn,args}),credentials:'omit',cache:'no-store'});const j=await r.json();if(!j.ok){const e=new Error(String(j.error||'오류가 발생했습니다.').replace(/^AUTH\\|/,''));e.auth=/^AUTH\\|/.test(j.error||'');throw e}return j.value}
const tok={get(){try{return localStorage.getItem('rp.token')||''}catch(e){return ''}},set(v){try{localStorage.setItem('rp.token',v)}catch(e){}}};
const b64=u=>{let s='';u.forEach(b=>s+=String.fromCharCode(b));return btoa(s)};
async function proof(pw,salt,it){const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveBits']);return b64(new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Uint8Array.from(atob(salt),c=>c.charCodeAt(0)),iterations:it},k,256)))}
// 메일로 받은 임시 비밀번호(recover.js)면 함께 보낼 값
async function mailTemp(handle,pw,it){pw=pw.trim();if(!/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/.test(pw))return undefined;
  const h=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('lychee-temp|'+handle.toLowerCase()+'|'+pw)));
  const salt=b64(crypto.getRandomValues(new Uint8Array(16)));return{proof:b64(h),next:{salt,it,proof:await proof(pw,salt,it)}}}
function loginForm(after){
  $('#box').innerHTML='<h1>먼저 로그인해 주세요</h1><p class="muted">이 사이트의 아이디로 로그인하면 계속할 수 있습니다.</p>'+
  '<form id="lf"><label for="h">아이디</label><input id="h" autocomplete="username" required><label for="p">비밀번호</label><input id="p" type="password" autocomplete="current-password" required>'+
  '<p class="err" id="le"></p><div class="row"><button class="main" id="lb">로그인</button></div></form>';
  $('#lf').onsubmit=async e=>{e.preventDefault();const b=$('#lb');b.disabled=true;b.textContent='확인하는 중…';$('#le').textContent='';
    try{const handle=$('#h').value.trim().replace(/^@/,'');const s=await call('apiLoginSalt',{handle});const pw=$('#p').value;const r=await call('apiLogin',{handle,proof:await proof(pw,s.salt,s.it),temp:await mailTemp(handle,pw,s.nextIt)});tok.set(r.token);after()}
    catch(x){$('#le').textContent=x.message;b.disabled=false;b.textContent='로그인'}};
}
`;

const AUTH_JS = `
const P=new URLSearchParams(location.search);
const req={client:P.get('client')||'',scope:P.get('scope')||'',redirect:P.get('redirect_uri')||'',challenge:P.get('code_challenge')||''};
const state=P.get('state')||'';
function back(params){const u=req.redirect;const sep=u.indexOf('?')<0?'?':'&';const qs=Object.entries(Object.assign({state},params)).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');location.href=u+sep+qs}
async function start(){
  if((P.get('code_challenge_method')||'S256')!=='S256'){$('#box').innerHTML='<h1>연결할 수 없습니다</h1><p class="err">지원하지 않는 요청입니다(code_challenge_method).</p>';return}
  if(!tok.get())return loginForm(start);
  let info;
  try{info=await call('apiAppConsent',tok.get(),req)}
  catch(e){if(e.auth)return loginForm(start);$('#box').innerHTML='<h1>연결할 수 없습니다</h1><p class="err">'+esc(e.message)+'</p>';return}
  $('#box').innerHTML='<h1>'+esc(info.client)+'</h1><p><b>'+esc(info.displayName)+'</b> <span class="muted">@'+esc(info.handle)+'</span> 계정에 연결을 요청합니다. 허용하면 이 앱이 다음 작업을 할 수 있습니다.</p>'+
    '<ul>'+info.scopes.map(s=>'<li>'+esc(s.label)+'</li>').join('')+'</ul>'+
    '<p class="muted">비밀번호는 앱에 전달되지 않습니다. 연결은 이 사이트의 <a href="/app/connected">연결된 앱</a>에서 언제든 끊을 수 있습니다.</p>'+
    '<p class="err" id="ae"></p><div class="row"><button id="no">거절</button><button class="main" id="yes">허용</button></div>'+
    '<p class="muted" style="margin-top:16px">다른 계정으로 연결하려면 <a href="#" id="sw">다른 계정으로 로그인</a></p>';
  $('#no').onclick=()=>back({error:'access_denied'});
  $('#sw').onclick=e=>{e.preventDefault();loginForm(start)};
  $('#yes').onclick=async()=>{$('#yes').disabled=true;try{const r=await call('apiAppAuthorize',tok.get(),req);back({code:r.code})}catch(e){$('#ae').textContent=e.message;$('#yes').disabled=false}};
}
start();
`;

const CONNECTED_JS = `
async function start(){
  if(!tok.get())return loginForm(start);
  let list;
  try{list=await call('apiApps',tok.get())}catch(e){if(e.auth)return loginForm(start);$('#box').innerHTML='<p class="err">'+esc(e.message)+'</p>';return}
  const SL={read:'읽기','write:posts':'글쓰기','write:profile':'프로필 수정',push:'알림'};const d=t=>{const x=new Date(t);return x.getFullYear()+'. '+(x.getMonth()+1)+'. '+x.getDate()+'.'};
  $('#box').innerHTML='<h1>연결된 앱</h1><p class="muted">내 계정에 연결된 앱입니다. 끊으면 그 앱은 바로 이 사이트에 접근할 수 없습니다.</p>'+
    (list.length?'<ul>'+list.map(a=>'<li class="app"><div><b>'+esc(a.name)+'</b><div class="muted">'+esc(a.scopes.map(x=>SL[x]||x).join(', '))+' · '+d(a.createdAt)+' 연결 · '+d(a.lastUsed)+' 마지막 사용</div></div><button data-id="'+esc(a.id)+'">끊기</button></li>').join('')+'</ul>':'<p>연결된 앱이 없습니다.</p>')+
    '<p class="muted"><a href="/">사이트로 돌아가기</a></p>';
  document.querySelectorAll('button[data-id]').forEach(b=>b.onclick=async()=>{b.disabled=true;try{await call('apiAppRevoke',tok.get(),b.dataset.id);start()}catch(e){alert(e.message);b.disabled=false}});
}
start();
`;

function page(title, js) {
  return '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="referrer" content="no-referrer"><title>' + title + '</title><style>' + CSS + '</style></head><body><main><div class="card" id="box"><p class="muted">불러오는 중…</p></div></main>' +
    '<script>' + COMMON_JS + js + '</script></body></html>';
}

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // 다른 사이트가 이 화면을 몰래 띄워 [허용]을 누르게 하지 못하게
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
};

export function appAuthorizePage() { return new Response(page('앱 연결', AUTH_JS), { headers: HEADERS }); }
export function appConnectedPage() { return new Response(page('연결된 앱', CONNECTED_JS), { headers: HEADERS }); }
