// 인스타그램 형식 시험용 준비: 플러그인을 plugins/에 넣어 묶고, R2를 켠 빈 DB로 띄운 뒤
// 두 사람·구분(보기 방식 = 인스타그램 형식)·사진 글·댓글을 만듭니다. ui-insta.js와 미리보기 스크립트가 씁니다.
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const IMG = '/tmp/insta-test/';

const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

/** 시험용 사진(노을 4:5, 카페 1:1, 산 1.6:1, 밤 도시 4:5) */
function makeImages() {
  if (fs.existsSync(IMG + 'night.jpg')) return;
  fs.mkdirSync(IMG, { recursive: true });
  execSync(`python3 - <<'PY'
from PIL import Image, ImageDraw
import random
D='${IMG}'
def grad(w,h,top,bot):
    im=Image.new('RGB',(w,h)); d=ImageDraw.Draw(im)
    for y in range(h):
        t=y/(h-1); d.line([(0,y),(w,y)],fill=tuple(int(top[i]+(bot[i]-top[i])*t) for i in range(3)))
    return im
im=grad(1080,1350,(255,170,120),(120,70,150)); d=ImageDraw.Draw(im)
d.ellipse([390,520,690,820],fill=(255,226,160)); d.rectangle([0,800,1080,1350],fill=(52,58,110))
for i in range(14): d.line([(120+i*60,860+i*30),(960-i*40,860+i*30)],fill=(255,210,160),width=4)
im.save(D+'sunset.jpg',quality=86)
im=grad(1080,1080,(236,222,204),(214,190,165)); d=ImageDraw.Draw(im)
d.ellipse([300,300,780,780],fill=(250,247,242)); d.ellipse([400,400,680,680],fill=(120,78,52)); d.ellipse([450,450,630,630],fill=(160,108,72))
d.rectangle([80,820,420,1000],fill=(190,60,70)); d.rectangle([80,820,420,850],fill=(240,240,235))
im.save(D+'cafe.jpg',quality=86)
im=grad(1600,1000,(150,200,235),(230,240,250)); d=ImageDraw.Draw(im)
d.polygon([(0,1000),(380,380),(760,1000)],fill=(90,110,140)); d.polygon([(500,1000),(980,300),(1460,1000)],fill=(70,90,120))
d.polygon([(900,420),(980,300),(1060,420)],fill=(245,248,252)); d.rectangle([0,880,1600,1000],fill=(70,130,95))
im.save(D+'mount.jpg',quality=86)
im=grad(1080,1350,(20,24,60),(60,40,90)); d=ImageDraw.Draw(im); random.seed(3)
for i in range(9):
    x=40+i*115; h=random.randint(400,1000); d.rectangle([x,1350-h,x+95,1350],fill=(30+i*4,32,70))
    for yy in range(1350-h+20,1340,46):
        for xx in range(x+12,x+90,28):
            if random.random()<.45: d.rectangle([xx,yy,xx+12,yy+18],fill=(255,214,120))
d.ellipse([820,120,920,220],fill=(250,245,220))
im.save(D+'night.jpg',quality=86)
PY`);
}
async function upload(tok, name, w, h, a) {
  const r = await fetch(BASE + 'media/upload?purpose=post', { method: 'POST', headers: { 'X-Token': tok, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(IMG + name) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return { u: j.value.u, w, h, a: a || '' };
}

/** 준비. 돌려주는 것: { tA, tB, AU, AU2, ids: { trip, cafe, text, cw, c1, c2, c3, r1, other } } */
async function seed(opts) {
  opts = opts || {};
  makeImages();
  cleanPlugins();
  fs.cpSync('/home/claude/lychee-plugins/plugins/insta', path.join(PDIR, 'insta'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) throw new Error(bld.stderr);
  execSync('bash ' + __dirname + '/reset.sh', { stdio: 'ignore', env: Object.assign({}, process.env, { R2: '1' }) });

  const tA = await signup('lothar', 'pw-lothar-1'), tB = await signup('elena', 'pw-elena-1');
  await api('apiUpdateProfile', tA, { displayName: '로타르', bio: '', avatarUrl: '', headerUrl: '', color: '#8456c2' });
  await api('apiUpdateProfile', tB, { displayName: '엘레나', bio: '', avatarUrl: '', headerUrl: '', color: '#2f78b7' });
  const AU = (await api('apiSaveAu', tA, { name: '인스타 AU', view: opts.view == null ? 'skin:insta.feed' : opts.view })).id;
  const AU2 = (await api('apiSaveAu', tA, { name: '현대 AU', chat: false })).id;
  await api('apiSaveAuProfile', tA, AU, { name: 'lothar.vdl' });
  await api('apiSaveAuProfile', tB, AU, { name: 'elena_moon' });

  const ids = {};
  const sunset = await upload(tA, 'sunset.jpg', 1080, 1350, '바다 위로 지는 해');
  const mount = await upload(tA, 'mount.jpg', 1600, 1000);
  const night = await upload(tA, 'night.jpg', 1080, 1350);
  const post = (tok, text, reply, au, cw, media) => api('apiCreatePost', tok, text, reply || 0, au, cw || '', media || []).then(r => r.id || (r.post && r.post.id));
  ids.other = await post(tB, '다른 구분의 보통 글입니다.', 0, AU2);
  ids.trip = await post(tA, '바다 보러 왔다. 생각보다 바람이 세서 모자를 세 번이나 잡으러 뛰어감 🌊\n#여행 #휴가', 0, AU, '', [sunset, mount, night]);
  ids.c1 = await post(tB, '사진 진짜 예쁘다… 나도 데려가 주지', ids.trip, AU);
  ids.c2 = await post(tA, '다음엔 같이 가자. 약속', ids.c1, AU);
  ids.c3 = await post(tB, '@lothar 모자는 결국 잡았어?', ids.trip, AU);
  const cafe = await upload(tB, 'cafe.jpg', 1080, 1080);
  ids.cafe = await post(tB, '오늘의 라떼. 우유 거품이 하트 모양이 안 나와서 속상함', 0, AU, '', [cafe]);
  ids.text = await post(tA, '사진 없는 글도 캡션처럼 보입니다. 오늘은 그냥 생각을 적어 둠.', 0, AU);
  ids.cw = await post(tB, '스포일러가 있는 사진', 0, AU, '드라마 결말 스포일러', [await upload(tB, 'night.jpg', 1080, 1350)]);
  // 좋아요: 엘레나가 여행 사진에, 로타르가 라떼에, 둘 다 첫 댓글에. 라떼는 글쓴이가 숫자를 정함
  await api('apiPluginCall', tB, 'insta', 'like', [ids.trip, true]);
  await api('apiPluginCall', tA, 'insta', 'like', [ids.cafe, true]);
  await api('apiPluginCall', tA, 'insta', 'like', [ids.c1, true]);
  await api('apiPluginCall', tB, 'insta', 'like', [ids.c1, true]);
  await api('apiPluginCall', tB, 'insta', 'setCount', [ids.cafe, '1.2만']);
  return { tA, tB, AU, AU2, ids };
}
function cleanup() {
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
}
module.exports = { seed, cleanup, api, BASE };
