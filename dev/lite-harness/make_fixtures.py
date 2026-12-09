import json, tarfile, zipfile, io, os, zlib, struct
OUT = '/home/claude/rp-sns/harness/fixtures'
L = 'https://rp.social/users/lothar'; E = 'https://rp.social/users/elena'; B = 'https://other.town/users/bob'
PUB = 'https://www.w3.org/ns/activitystreams#Public'

def png(color):
    w = h = 32
    raw = b''.join(b'\x00' + bytes(color) * w for _ in range(h))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')

def mention(actor):
    name = actor.rsplit('/', 1)[1]
    host = actor.split('/')[2]
    return {'type': 'Mention', 'href': actor, 'name': '@%s@%s' % (name, host) if host != 'rp.social' else '@' + name}

def mtext(actor):
    name = actor.rsplit('/', 1)[1]
    return '<span class="h-card"><a href="https://%s/@%s" class="u-url mention">@<span>%s</span></a></span> ' % (actor.split('/')[2], name, name)

def note(actor, sid, when, vis, content, reply=None, mentions=(), summary=None, attachment=None, typ='Note', extra=None):
    uri = '%s/statuses/%s' % (actor, sid)
    to, cc = {'public': ([PUB], [actor + '/followers']), 'unlisted': ([actor + '/followers'], [PUB]),
              'private': ([actor + '/followers'], []), 'direct': ([m for m in mentions], [])}[vis]
    obj = {'id': uri, 'type': typ, 'summary': summary, 'inReplyTo': reply, 'published': when, 'url': uri.replace('/users/', '/@'),
           'attributedTo': actor, 'to': to, 'cc': cc, 'sensitive': bool(summary), 'content': content,
           'contentMap': {'ko': content}, 'attachment': attachment or [], 'tag': [mention(m) for m in mentions]}
    if extra: obj.update(extra)
    return {'id': uri + '/activity', 'type': 'Create', 'actor': actor, 'published': when, 'to': to, 'cc': cc, 'object': obj}

def outbox(items): return {'@context': 'https://www.w3.org/ns/activitystreams', 'id': 'outbox.json', 'type': 'OrderedCollection', 'totalItems': len(items), 'orderedItems': items}
def actor(uri, name, display, bio, fields=()): return {'id': uri, 'type': 'Person', 'preferredUsername': name, 'name': display, 'summary': bio,
                                           'followers': uri + '/followers', 'icon': {'type': 'Image', 'url': 'avatar.png'}, 'image': {'type': 'Image', 'url': 'header.png'},
                                           'attachment': [{'type': 'PropertyValue', 'name': k, 'value': v} for k, v in fields]}
# 마스토돈 프로필 메타데이터(4개 → 리치는 앞의 3개만)
LOTHAR_FIELDS = [('소속', '<span>제국 북부 기사단</span>'), ('나이', '32'),
                 ('테마곡', '<a href="https://example.com/song" rel="me nofollow noopener" target="_blank"><span class="invisible">https://</span><span class="">example.com/song</span></a>'),
                 ('네 번째', '넘침')]

Ls = lambda n: '%s/statuses/%s' % (L, n); Es = lambda n: '%s/statuses/%s' % (E, n)
lothar = outbox([
    note(L, 1001, '2025-03-01T10:00:00Z', 'public', '<p>성문 앞, 로타르는 말에서 내렸다.</p><p>&quot;늦었군.&quot;</p>'),
    note(L, 1002, '2025-03-01T10:10:00Z', 'public', '<p>' + mtext(E) + '로타르는 대답 대신 고삐를 건넸다.<br />“가지.”</p>', reply=Es(2001), mentions=[E],
         attachment=[{'type': 'Document', 'mediaType': 'image/png', 'url': '/media_attachments/files/000/000/001/original/a.png', 'name': '고삐를 건네는 그림'}]),
    note(L, 1003, '2025-03-01T10:12:00Z', 'unlisted', '<p>잠시 뒤, 그는 덧붙였다. 지도: <a href="https://example.com/very/long/path?q=1" rel="nofollow"><span class="invisible">https://</span><span class="ellipsis">example.com/very/long</span><span class="invisible">/path?q=1</span></a></p>', reply=Ls(1002)),
    {'id': L + '/statuses/1999/activity', 'type': 'Announce', 'actor': L, 'published': '2025-03-05T00:00:00Z', 'to': [PUB], 'cc': [], 'object': 'https://other.town/users/bob/statuses/5'},
    note(L, 1004, '2025-05-10T09:00:00Z', 'public', '<p>' + mtext(B) + '다른 사람과의 대화</p>', reply='https://other.town/users/bob/statuses/999', mentions=[B]),
    note(L, 1005, '2025-03-02T08:00:00Z', 'direct', '<p>' + mtext(E) + '비밀 편지야.</p>', mentions=[E]),
    note(L, 1006, '2025-03-01T10:30:00Z', 'public', '<p>' + mtext(E) + '=1+1</p>', reply=Es(2002), mentions=[E]),
])
elena = outbox([
    note(E, 2001, '2025-03-01T10:05:00Z', 'unlisted', '<p>' + mtext(L) + '늦은 게 아니라 제가 일찍 온 거예요.</p>', reply=Ls(1001), mentions=[L]),
    note(E, 2002, '2025-03-01T10:20:00Z', 'public', '<p>' + mtext(L) + '엘레나는 칼을 뽑았다.</p>', reply=Ls(1003), mentions=[L], summary='피 묘사'),
    note(E, 2003, '2025-04-02T12:00:00Z', 'private', '<p>오늘은 역극 쉬어요 (OOC)</p>'),
    note(E, 2004, '2025-04-03T12:00:00Z', 'public', '<p>다음 장면은?</p>', typ='Question', extra={'oneOf': [{'type': 'Note', 'name': '숲'}, {'type': 'Note', 'name': '성'}]}),
    note(E, 2005, '2025-03-01T10:40:00Z', 'public', '<p>' + mtext(L) + '계산은 나중에.</p>', reply=Ls(1006), mentions=[L]),
])

def add(tf, name, data):
    ti = tarfile.TarInfo(name); ti.size = len(data); tf.addfile(ti, io.BytesIO(data))
with tarfile.open(os.path.join(OUT, 'lothar-archive.tar.gz'), 'w:gz', format=tarfile.PAX_FORMAT) as tf:
    add(tf, 'outbox.json', json.dumps(lothar, ensure_ascii=False).encode())
    add(tf, 'likes.json', b'{"orderedItems":[]}')
    add(tf, 'media_attachments/files/000/000/001/original/' + 'x' * 120 + '.bin', os.urandom(5 * 1024 * 1024))
    add(tf, 'actor.json', json.dumps(actor(L, 'lothar', '로타르 폰 데어 라우에', '<p>제국 북부의 기사.<br>말수가 적다.</p>', LOTHAR_FIELDS), ensure_ascii=False).encode())
    add(tf, 'avatar.png', png((132, 86, 194)))
    add(tf, 'header.png', png((60, 40, 90)))
with zipfile.ZipFile(os.path.join(OUT, 'elena-archive.zip'), 'w', zipfile.ZIP_DEFLATED) as zf:
    zf.writestr('archive-elena/outbox.json', json.dumps(elena, ensure_ascii=False))
    zf.writestr('archive-elena/actor.json', json.dumps(actor(E, 'elena', '엘레나', '<p>떠돌이 검사</p>'), ensure_ascii=False))
    zf.writestr('archive-elena/avatar.png', png((47, 120, 183)))
    zf.writestr('archive-elena/media_attachments/files/1.png', png((1, 2, 3)))
open(os.path.join(OUT, 'outbox.json'), 'w').write(json.dumps(lothar, ensure_ascii=False))
open(os.path.join(OUT, 'actor.json'), 'w').write(json.dumps(actor(L, 'lothar', '로타르 폰 데어 라우에', ''), ensure_ascii=False))
open(os.path.join(OUT, 'not-an-archive.gz'), 'wb').write(__import__('gzip').compress(b'hello world' * 100))
print(sorted(os.listdir(OUT)))
