# 그룹 채팅: AI가 알아서 1~N명 선택 (호출 1번), 인물별 말풍선 표시, 최대 인원 설정, 답변 길이 지침
# 필요: tools/serve.mjs(8080), tests/mock-llm.mjs(9999) 실행 중
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

APP = 'http://localhost:8080/'
results = []
def ok(name, cond=True, info=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {info}' if info else ''), flush=True)
def log(): return json.loads(urllib.request.urlopen('http://localhost:9999/__log').read())
def sysof(r):
    m = r['body'].get('messages') or []
    return m[0]['content'] if m and m[0]['role'] == 'system' else ''
def chat_reqs(): return [r for r in log() if 'completions' in r['path'] and '기록 담당자' not in sysof(r) and 'ping' not in json.dumps(r['body'])]
def idle(pg): pg.wait_for_timeout(250); pg.wait_for_selector('.send-btn:not(.stop)', timeout=15000); pg.wait_for_timeout(250)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True).new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_selector('#ob-name'); pg.fill('#ob-name', '카시안'); pg.click('.modal-actions .btn.primary')
    pg.wait_for_selector('.modal-actions >> text=API 연결하기'); pg.click('.modal-actions >> text=API 연결하기'); pg.wait_for_selector('#add')
    pg.evaluate("""import('/js/store.js').then(async s => { await s.upsertProvider({id:'x',type:'custom',name:'m',apiKey:'k',baseUrl:'http://localhost:9999/v1',customModels:['mock-small']}); await s.saveSettings({gen:{providerId:'x',model:'mock-small'}}); })""")
    ok('기본 지침: 2~3문단 · 단문 허용', pg.evaluate("import('/js/store.js').then(s => s.settings().prompt.main)").count('2~3문단') == 1)
    ok('최대 출력 넉넉하게 (끊김 방지)', pg.evaluate("import('/js/store.js').then(s => s.settings().gen.maxTokens)") >= 1200)

    # 프롤로그(서술자) 채팅에 카야·루시앙 참여
    pg.evaluate("import('/js/game/state.js').then(s => (s.markMet('lucien'), s.saveGame()))")
    pg.goto(APP); pg.wait_for_selector('.chat-item'); pg.click('.chat-item'); pg.wait_for_selector('.msg.assistant')
    cid = pg.evaluate("location.hash.split('/').pop()")
    pg.evaluate(f"import('/js/store.js').then(async s => {{ const c = await s.getOne('chats','{cid}'); c.characterIds = ['bi:narrator','bi:kaya','bi:lucien']; await s.save('chats', c); }})")
    pg.reload(); pg.wait_for_selector('#input')
    ok('인물 선택 버튼 없음 (AI가 정함)', pg.locator('#speakers.hidden').count() == 1)

    n0 = len(chat_reqs())
    pg.fill('#input', '주위를 둘러보며 둘 다한테 인사한다'); pg.click('#send'); idle(pg)
    reqs = chat_reqs()
    ok('여러 명이 말해도 AI 호출은 1번', len(reqs) - n0 == 1, len(reqs) - n0)
    s = sysof(reqs[-1])
    ok('형식 규칙 + 최대 3명', '여러 인물 장면' in s and '최대 3명' in s)
    ok('참여자 모두의 설정 전달', '인물: 카야 렌' in s and '인물: 루시앙 드 라벨' in s)
    last = pg.locator('.msg.assistant').last
    names = last.locator('.ens-seg .msg-name b').all_inner_texts()
    ok('인물별로 나뉘어 표시', names == ['운명의 서술자', '카야 렌', '루시앙 드 라벨'], names)
    ok('각 인물 프로필 아바타', last.locator('.ens-seg .msg-av').count() == 2)
    ok('서술자 부분의 주변 인물 이름표', '경비병' in last.locator('.ens-seg.narr .say-name').inner_text())
    ok('"@이름" 표시 안 됨', '@' not in last.inner_text())

    # 한 명만 답하는 경우
    pg.fill('#input', '카야, 학원 구경시켜 줘'); pg.click('#send'); idle(pg)
    last = pg.locator('.msg.assistant').last
    ok('한 명만 답해도 됨', last.locator('.ens-seg .msg-name b').all_inner_texts() == ['카야 렌'])
    hist = json.dumps(chat_reqs()[-1]['body']['messages'], ensure_ascii=False)
    ok('이전 여러 인물 응답이 형식 그대로 기록에 전달', '@루시앙' in hist and '@서술자' in hist)

    # 다시 생성 → 여러 인물 응답 유지
    last.locator('[data-act=regen]').click(); idle(pg)
    last = pg.locator('.msg.assistant').last
    ok('다시 생성도 여러 인물 형식', '2/2' in last.inner_text() and last.locator('.ens-seg').count() >= 1)

    # 최대 인원 설정
    pg.click('[data-panel=settings]'); pg.wait_for_selector('#cs-max')
    pg.select_option('#cs-max', '2'); pg.click('#cs-save'); pg.wait_for_timeout(500)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(300)
    pg.goto(APP + '#/chat/' + cid); pg.wait_for_selector('#input')
    pg.fill('#input', '다들 뭐 해?'); pg.click('#send'); idle(pg)
    ok('최대 인원 설정 반영', '최대 2명' in sysof(chat_reqs()[-1]))

    # 수정: 원문(@형식) 편집
    last = pg.locator('.msg.assistant').last
    last.locator('[data-act=edit]').click(); pg.wait_for_selector('.edit-area')
    ok('수정 시 원문 표시', pg.input_value('.edit-area').startswith('@'))
    pg.fill('.edit-area', '@카야\n*하품한다* 졸려.\n@루시앙\n흥.'); pg.click('[data-e=save]'); pg.wait_for_timeout(300)
    ok('수정 후 인물별 표시', pg.locator('.msg.assistant').last.locator('.ens-seg .msg-name b').all_inner_texts() == ['카야 렌', '루시앙 드 라벨'])

    # 1:1 채팅은 그대로
    pg.goto(APP + '#/person/kaya'); pg.wait_for_selector('#talk'); pg.click('#talk'); pg.wait_for_selector('#input')
    pg.fill('#input', '안녕'); pg.click('#send'); idle(pg)
    ok('1:1 채팅: 혼자 답하면 말풍선 하나 (자동 등장 대기)', pg.locator('.msg.assistant').last.locator('.ens-seg').count() == 1)

    ok('페이지 오류 없음', not errs, errs[:3])
    pg.goto(APP + '#/chat/' + cid); pg.wait_for_selector('.msg.ensemble'); pg.wait_for_timeout(400)
    pg.evaluate("document.querySelector('#msgs').scrollTop = 0")
    pg.locator('.msg.ensemble').first.scroll_into_view_if_needed(); pg.wait_for_timeout(200)
    pg.screenshot(path='tests/output/group-mobile.png')
    b.close()

passed = sum(1 for r in results if r[1])
print(f'\n결과: {passed}/{len(results)} 통과')
sys.exit(0 if passed == len(results) else 1)
