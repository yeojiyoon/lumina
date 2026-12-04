# 자동 등장: 참여 인물을 고르지 않아도 대화 흐름에 맞는 인물이 직접 나와 말함
# 필요: tools/serve.mjs(8080), tests/mock-llm.mjs(9999)
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

APP = 'http://localhost:8080/'
results = []
def ok(name, cond=True, info=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {info}' if (info and not cond) else ''), flush=True)
def log(): return json.loads(urllib.request.urlopen('http://localhost:9999/__log').read())
def sysof(r):
    m = r['body'].get('messages') or []
    return m[0]['content'] if m and m[0]['role'] == 'system' else ''
def chat_reqs(): return [r for r in log() if 'completions' in r['path'] and 'ping' not in json.dumps(r['body']) and '기록 담당자' not in sysof(r)]
def idle(pg): pg.wait_for_timeout(250); pg.wait_for_selector('.send-btn:not(.stop)', timeout=15000); pg.wait_for_timeout(300)
def send(pg, t): pg.fill('#input', t); pg.click('#send'); idle(pg)
def names(pg): return pg.locator('.msg.assistant').last.locator('.ens-seg .msg-name b').all_inner_texts()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True).new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_selector('#ob-name'); pg.fill('#ob-name', '카시안'); pg.click('.modal-actions .btn.primary')
    pg.wait_for_selector('.modal-actions >> text=API 연결하기'); pg.click('.modal-actions >> text=API 연결하기'); pg.wait_for_selector('#add')
    pg.evaluate("""import('/js/store.js').then(async s => { await s.upsertProvider({id:'x',type:'custom',name:'m',apiKey:'k',baseUrl:'http://localhost:9999/v1',customModels:['mock-small']}); await s.saveSettings({gen:{providerId:'x',model:'mock-small'}}); })""")

    # 1:1 카야 채팅 (참여 인물은 카야 한 명)
    pg.goto(APP + '#/person/kaya'); pg.wait_for_selector('#talk'); pg.click('#talk'); pg.wait_for_selector('#input')
    send(pg, '안녕 카야')
    s = sysof(chat_reqs()[-1])
    ok('1:1도 자동 등장 규칙 포함', '참여자 목록에 없는 인물도 장면에 등장할 수 있다' in s)
    ok('평소엔 카야 혼자 답함', names(pg) == ['카야 렌'], names(pg))

    # 이름을 꺼내면 그 인물의 설정이 들어가고 직접 말함
    send(pg, '루시앙도 여기 불러 줘, 둘 다 인사해')
    r = chat_reqs()[-1]; s = sysof(r)
    ok('언급된 인물 설정 자동 포함', '인물: 루시앙 드 라벨' in s)
    ok('언급된 인물이 자기 말풍선으로 등장', sorted(names(pg)) == sorted(['카야 렌', '루시앙 드 라벨']), names(pg))
    ok('채팅방 인물 목록은 그대로 (고를 필요 없음)', pg.evaluate("import('/js/store.js').then(async s => (await s.getOne('chats', location.hash.split('/').pop())).characterIds)") == ['bi:kaya'])
    pg.wait_for_timeout(300)
    ok('헤더에 장면 속 인물 표시', pg.locator('.scene-av').count() == 1)

    # 이름을 다시 안 불러도 한동안 장면에 남아 있음
    send(pg, '그럼 이제 어디 갈까')
    ok('장면에 남은 인물 설정 계속 포함', '인물: 루시앙 드 라벨' in sysof(chat_reqs()[-1]))

    # 언급 없이 AI가 새 인물을 등장시킴 → 그 인물 말풍선 + 다음부터 설정 포함
    send(pg, '#cameo 조용히 걷자')
    ok('AI가 데려온 인물도 말풍선(아바타)로', '노엘 페른' in names(pg), names(pg))
    send(pg, '계속 걷는다')
    ok('새로 등장한 인물 설정이 다음 턴에 포함', '인물: 노엘 페른' in sysof(chat_reqs()[-1]))

    # 몇 턴 동안 말이 없으면 장면에서 빠짐
    for i in range(7): send(pg, f'혼잣말 {i}')
    s = sysof(chat_reqs()[-1])
    ok('한동안 말 없던 인물은 장면에서 빠짐 (비용 절약)', '인물: 노엘 페른' not in s and '인물: 루시앙 드 라벨' not in s)

    # 끄기
    pg.click('[data-panel=settings]'); pg.wait_for_selector('#cs-auto')
    pg.uncheck('#cs-auto'); pg.click('#cs-save'); pg.wait_for_timeout(500); pg.keyboard.press('Escape')
    pg.reload(); pg.wait_for_selector('#input')
    send(pg, '루시앙 얘기 좀 해 봐')
    s = sysof(chat_reqs()[-1])
    ok('자동 등장 끄면 예전처럼 1:1', '여러 인물 장면' not in s and '인물: 루시앙' not in s)
    pg.screenshot(path='tests/output/cast-mobile.png')
    ok('페이지 오류 없음', not errs, errs[:3])
    b.close()

passed = sum(1 for r in results if r[1])
print(f'\n결과: {passed}/{len(results)} 통과')
sys.exit(0 if passed == len(results) else 1)
