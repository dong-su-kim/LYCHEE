// 디스코드 데이터 패키지(.zip) 예시 만들기. 메시지 번호는 실제 파일처럼 따옴표 없는 큰 숫자로 씁니다.
// discordZip({ user, relationships, index, chans: [{ channel, messages: [{ at, text, files, n }] }] }) → Buffer
const zlib = require('zlib');
const snow = (at, n) => ((BigInt(Date.parse(at)) - 1420070400000n) << 22n) + BigInt(n || 1);

function makeZip(files) {
  const chunks = [], central = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), data = Buffer.from(f.data), comp = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x800, 8); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(off, 42);
    central.push(cen, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...chunks, cd, end]);
}
const messagesJson = list => '[' + list.map(m => `{"ID": ${snow(m.at, m.n)}, "Timestamp": ${JSON.stringify(m.at.replace('T', ' ').replace(/(\.\d+)?Z$/, ''))}, "Contents": ${JSON.stringify(m.text)}, "Attachments": ${JSON.stringify((m.files || []).join(' '))}}`).join(', ') + ']';
function discordFiles(p) {
  const out = [
    { name: 'README.txt', data: 'Discord data package' },
    { name: 'Account/user.json', data: JSON.stringify(Object.assign({ relationships: p.relationships || [] }, p.user)) },
    { name: 'Servers/index.json', data: '{}' },
    { name: 'Messages/index.json', data: JSON.stringify(p.index || {}) },
  ];
  p.chans.forEach(c => {
    out.push({ name: `Messages/c${c.channel.id}/channel.json`, data: JSON.stringify(c.channel) });
    out.push({ name: `Messages/c${c.channel.id}/messages.json`, data: messagesJson(c.messages) });
  });
  return out;
}
module.exports = { snow, messagesJson, discordFiles, discordZip: p => makeZip(discordFiles(p)) };
