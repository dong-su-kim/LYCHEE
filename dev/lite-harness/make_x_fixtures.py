# 트위터(X) 데이터 보관 파일 흉내: 두 사람(로타르·엘레나)과 바깥 계정(밥)
# lothar-x.zip: 보통 zip(deflate) / elena-x.zip: ZIP64(4GB 넘는 아카이브와 같은 모양) / x-extracted/: 압축을 푼 tweets.js·account.js
import io, json, os, struct, zipfile, zlib
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
L, E, B = '1001', '2002', '3003'


def jpg(color, size=(64, 48)):
    b = io.BytesIO()
    Image.new('RGB', size, color).save(b, 'JPEG', quality=90)
    return b.getvalue()


def ytd(name, items):
    return ('window.YTD.%s.part0 = ' % name + json.dumps(items, ensure_ascii=False, indent=2)).encode('utf-8')


def tweet(tid, when, text, reply=None, reply_user=None, reply_name=None, mentions=(), urls=(), media=(), edit=None):
    t = {
        'edit_info': edit or {'initial': {'editTweetIds': [tid], 'editableUntil': '2023-01-01T00:00:00.000Z', 'editsRemaining': '5', 'isEditEligible': True}},
        'retweeted': False, 'source': '<a href="https://mobile.twitter.com" rel="nofollow">Twitter Web App</a>',
        'entities': {'hashtags': [], 'symbols': [], 'user_mentions': [{'name': n, 'screen_name': n, 'indices': ['0', '1'], 'id_str': i, 'id': i} for i, n in mentions],
                     'urls': [{'url': u, 'expanded_url': x, 'display_url': x.split('//')[1], 'indices': ['0', '1']} for u, x in urls]},
        'display_text_range': ['0', str(len(text))], 'favorite_count': '0', 'id_str': tid, 'id': tid, 'truncated': False, 'retweet_count': '0',
        'created_at': when, 'favorited': False, 'full_text': text, 'lang': 'ko',
    }
    if reply:
        t.update({'in_reply_to_status_id_str': reply, 'in_reply_to_status_id': reply, 'in_reply_to_user_id_str': reply_user, 'in_reply_to_user_id': reply_user, 'in_reply_to_screen_name': reply_name})
    if media:
        ms = []
        for m in media:
            d = {'expanded_url': 'https://twitter.com/x/status/%s/photo/1' % tid, 'indices': ['0', '1'], 'url': m['url'], 'media_url': m['src'].replace('https', 'http'),
                 'media_url_https': m['src'], 'id_str': m['id'], 'id': m['id'], 'type': m.get('type', 'photo'), 'display_url': 'pic.twitter.com/x',
                 'sizes': {'large': {'w': '64', 'h': '48', 'resize': 'fit'}}}
            if m.get('alt'):
                d['ext_alt_text'] = m['alt']
            ms.append(d)
        t['entities']['media'] = ms
        t['extended_entities'] = {'media': ms}
    return {'tweet': t}


def account(aid, user, name):
    return ytd('account', [{'account': {'email': user + '@example.com', 'createdVia': 'web', 'username': user, 'accountId': aid, 'createdAt': '2015-01-01T00:00:00.000Z', 'accountDisplayName': name}}])


def write_zip(path, files):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in files:
            z.writestr(name, data)


def write_zip64(path, files):
    """모든 항목에 ZIP64 덧붙임 칸, 끝 목차는 0xFFFFFFFF + ZIP64 끝 목차(실제 4GB 넘는 아카이브와 같은 모양)"""
    out = io.BytesIO()
    cd = []
    for name, data in files:
        nb = name.encode('utf-8')
        comp = zlib.compressobj(9, zlib.DEFLATED, -15)
        cdata = comp.compress(data) + comp.flush()
        crc = zlib.crc32(data) & 0xffffffff
        off = out.tell()
        extra = struct.pack('<HHQQ', 1, 16, len(data), len(cdata))
        out.write(struct.pack('<IHHHHHIIIHH', 0x04034b50, 45, 0x800, 8, 0, 0, crc, 0xffffffff, 0xffffffff, len(nb), len(extra)) + nb + extra + cdata)
        cd.append((nb, crc, len(cdata), len(data), off))
    cd_off = out.tell()
    for nb, crc, cs, us, off in cd:
        extra = struct.pack('<HHQQQ', 1, 24, us, cs, off)
        out.write(struct.pack('<IHHHHHHIIIHHHHHII', 0x02014b50, 45, 45, 0x800, 8, 0, 0, crc, 0xffffffff, 0xffffffff, len(nb), len(extra), 0, 0, 0, 0, 0xffffffff) + nb + extra)
    cd_size = out.tell() - cd_off
    z64 = out.tell()
    out.write(struct.pack('<IQHHIIQQQQ', 0x06064b50, 44, 45, 45, 0, 0, len(cd), len(cd), cd_size, cd_off))
    out.write(struct.pack('<IIQI', 0x07064b50, 0, z64, 1))
    out.write(struct.pack('<IHHHHIIH', 0x06054b50, 0, 0, 0xffff, 0xffff, 0xffffffff, 0xffffffff, 0))
    open(path, 'wb').write(out.getvalue())


LONG = '긴 트윗의 전체 본문입니다. ' + '비가 그친 성문 앞에서 로타르는 오래 기다렸다. ' * 12 + '마지막 문장까지 모두 들어 있어야 합니다.'

lothar = [
    tweet('1100', 'Mon Jan 02 10:00:00 +0000 2023', '성문 앞에 섰다. 비 &amp; 바람이 &lt;거셌다&gt;. https://t.co/link1 https://t.co/img1',
          urls=[('https://t.co/link1', 'https://example.com/gate')],
          media=[{'url': 'https://t.co/img1', 'src': 'https://pbs.twimg.com/media/GateA.jpg', 'id': '9001', 'alt': '비 내린 성문'}]),
    tweet('1101', 'Mon Jan 02 10:10:00 +0000 2023', '@elena_rp 길이 막혔다.', reply='2100', reply_user=E, reply_name='elena_rp', mentions=[(E, 'elena_rp')]),
    tweet('1102', 'Mon Jan 02 10:11:00 +0000 2023', '이어서 쓰는 로타르의 글', reply='1101', reply_user=L, reply_name='lothar_rp'),
    tweet('1103', 'Mon Jan 02 10:20:00 +0000 2023', 'RT @bob_town: 밥이 쓴 글', mentions=[(B, 'bob_town')]),
    tweet('1104', 'Mon Jan 02 10:30:00 +0000 2023', '@bob_town 다른 사람과 나눈 대화', reply='3100', reply_user=B, reply_name='bob_town', mentions=[(B, 'bob_town')]),
    tweet('1105', 'Mon Jan 02 11:00:00 +0000 2023', '오타 잇는 글', edit={'initial': {'editTweetIds': ['1105', '1106'], 'editableUntil': '2023-01-02T12:00:00.000Z', 'editsRemaining': '4', 'isEditEligible': True}}),
    tweet('1106', 'Mon Jan 02 11:05:00 +0000 2023', '오타 고친 글', edit={'edit': {'initialTweetId': '1105', 'editControlInitial': {'editTweetIds': ['1105', '1106'], 'editableUntil': '2023-01-02T12:00:00.000Z', 'editsRemaining': '4', 'isEditEligible': True}}}),
    tweet('1107', 'Mon Jan 02 12:00:00 +0000 2023', LONG[:120] + '…'),
    tweet('1109', 'Mon Jan 02 13:00:00 +0000 2023', '영상 트윗 https://t.co/vid1',
          media=[{'url': 'https://t.co/vid1', 'src': 'https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/Vid.jpg', 'id': '9002', 'type': 'video'}]),
]
lothar_circle = [tweet('1108', 'Mon Jan 02 12:30:00 +0000 2023', '서클에만 올린 글')]
lothar_notes = [{'noteTweet': {'noteTweetId': '77', 'updatedAt': '2023-01-02T12:00:00.000Z', 'lifecycle': {'value': 'live'},
                               'core': {'styletags': [], 'urls': [], 'text': LONG, 'mentions': [], 'cashtags': [], 'hashtags': []}, 'createdAt': '2023-01-02T12:00:00.000Z'}}]
lothar_likes = [{'like': {'tweetId': '2100', 'fullText': '@lothar_rp 늦었군요.', 'expandedUrl': 'https://twitter.com/i/web/status/2100'}}]
lothar_profile = [{'profile': {'description': {'bio': '성문지기 &amp; 기사', 'website': '', 'location': ''},
                               'avatarMediaUrl': 'https://pbs.twimg.com/profile_images/55/AvLothar_400x400.jpg',
                               'headerMediaUrl': 'https://pbs.twimg.com/profile_banners/1001/1690000000'}}]

elena = [
    tweet('2100', 'Mon Jan 02 10:05:00 +0000 2023', '@lothar_rp 늦었군요.', reply='1100', reply_user=L, reply_name='lothar_rp', mentions=[(L, 'lothar_rp')]),
    tweet('2101', 'Tue Jan 03 09:00:00 +0000 2023', '엘레나의 혼잣말 https://t.co/img2',
          media=[{'url': 'https://t.co/img2', 'src': 'https://pbs.twimg.com/media/Rain.jpg', 'id': '9003'}]),
]

os.makedirs(OUT, exist_ok=True)
write_zip(os.path.join(OUT, 'lothar-x.zip'), [
    ('Your archive.html', b'<html></html>'),
    ('data/account.js', account(L, 'lothar_rp', '로타르')),
    ('data/profile.js', ytd('profile', lothar_profile)),
    ('data/tweets.js', ytd('tweets', lothar)),
    ('data/twitter-circle-tweet.js', ytd('twitter_circle_tweet', lothar_circle)),
    ('data/note-tweet.js', ytd('note_tweet', lothar_notes)),
    ('data/like.js', ytd('like', lothar_likes)),
    ('data/tweets_media/1100-GateA.jpg', jpg((120, 80, 60))),
    ('data/tweets_media/1109-Vid.mp4', b'\x00\x00\x00\x18ftypmp42'),
    ('data/profile_media/1001-AvLothar_400x400.jpg', jpg((60, 90, 150), (80, 80))),
    ('data/profile_media/1001-1690000000.jpg', jpg((40, 60, 90), (300, 100))),
    ('data/direct-messages.js', ytd('direct_messages', [])),
])
write_zip64(os.path.join(OUT, 'elena-x.zip'), [
    ('data/account.js', account(E, 'elena_rp', '엘레나')),
    ('data/tweets.js', ytd('tweets', elena)),
    ('data/tweets_media/2101-Rain.jpg', jpg((70, 110, 160))),
])
ext = os.path.join(OUT, 'x-extracted')
os.makedirs(ext, exist_ok=True)
open(os.path.join(ext, 'tweets.js'), 'wb').write(ytd('tweets', lothar))
open(os.path.join(ext, 'account.js'), 'wb').write(account(L, 'lothar_rp', '로타르'))
print('ok')
