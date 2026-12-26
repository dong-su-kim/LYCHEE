// 두 사람의 디스코드 패키지: 같은 DM(시각이 번갈아 있음, 중간에 닷새 끊김)과 같은 서버 채널, A만 있는 다른 DM
const { discordZip, discordFiles } = require('./discord-zip.js');
const A = '100000000000000001', B = '200000000000000002', C = '300000000000000003';
const DM = '400000000000000004', CH = '500000000000000005', OTHER = '600000000000000006', G = '700000000000000007';
const rel = (id, username, global_name) => ({ id, type: 1, user: { id, username, global_name } });
const dm = { id: DM, type: 'DM', recipients: [A, B] };
const ch = { id: CH, type: 'GUILD_TEXT', name: 'general', guild: { id: G, name: '서버 1' } };
const packA = {
  user: { id: A, username: 'user_a', global_name: '사용자 A' }, relationships: [rel(B, 'user_b', '사용자 B')],
  index: { [DM]: 'Direct Message with user_b#0', [CH]: 'general in 서버 1', [OTHER]: 'Direct Message with user_c#0' },
  chans: [
    { channel: dm, messages: [
      { at: '2025-03-10T10:00:00.500Z', text: '새 타래 A1' },
      { at: '2025-03-01T10:10:00.000Z', text: `A2 <@${B}> *기울임* **굵게** <:smile:123456789012345678> https://example.com/_a_b_`, files: ['https://cdn.discordapp.com/attachments/1/2/pic.png?ex=1', 'https://cdn.discordapp.com/attachments/1/2/clip.mp4'] },
      { at: '2025-03-01T10:00:00.250Z', text: 'A1' },
      { at: '2025-03-01T10:12:00.000Z', text: '' },
    ] },
    { channel: ch, messages: [{ at: '2025-04-01T00:00:00.000Z', text: `채널 A1 <#${CH}> _기울임_ __밑줄__` }] },
    { channel: { id: OTHER, type: 'DM', recipients: [A, C] }, messages: [{ at: '2025-05-01T00:00:00.000Z', text: '다른 DM' }] },
  ],
};
const packB = {
  user: { id: B, username: 'user_b', global_name: '사용자 B' }, relationships: [rel(A, 'user_a', '사용자 A')],
  index: { [DM]: 'Direct Message with user_a#0', [CH]: 'general in 서버 1' },
  chans: [
    { channel: dm, messages: [
      { at: '2025-03-10T10:05:00.000Z', text: '새 타래 B1' },
      { at: '2025-03-01T10:20:00.000Z', text: 'B2' },
      { at: '2025-03-01T10:05:00.000Z', text: 'B1' },
    ] },
    { channel: ch, messages: [{ at: '2025-04-01T00:01:00.000Z', text: '채널 B1' }] },
  ],
};
module.exports = { packA, packB, zipA: () => discordZip(packA), zipB: () => discordZip(packB), filesA: () => discordFiles(packA), DM, CH, OTHER, G };
