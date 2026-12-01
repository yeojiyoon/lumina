# 채팅 중 모델 바꾸기 / 다른 모델로 다시 생성 / 원화 비용 / 월 예산 / 무료 모델 자동 전환 테스트
# 필요: tools/serve.mjs(8080), tests/mock-llm.mjs(9999) 실행 중
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

APP = 'http://localhost:8080/'
results = []
def ok(name, cond=True, info=''):
    results.append((name, bool(cond), info))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {info}' if info else ''), flush=True)
def mock_log(): return json.loads(urllib.request.urlopen('http://localhost:9999/__log').read())
def chat_reqs():
    out = []
    for r in mock_log():
        if 'completions' not in r['path']: continue
        b = json.dumps(r['body'], ensure_ascii=False)
        if 'ping' in b or '기록 담당자' in b: continue
        out.append(r)
    return out
def wait_idle(pg):
    pg.wait_for_timeout(250); pg.wait_for_selector('.send-btn:not(.stop)', timeout=15000); pg.wait_for_timeout(250)
def send(pg, text):
    pg.fill('#input', text); pg.click('#send'); wait_idle(pg)
def S(pg, expr): return pg.evaluate(f"import('/js/store.js').then(s => ({expr}))")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    pg.goto(APP)

    # 준비: 시작 → 모의 서버 등록 → 기본 모델 mock-large (가격 자동 입력: 입력 $1, 출력 $2 / 100만 토큰)
    pg.wait_for_selector('#ob-name'); pg.fill('#ob-name', '레인'); pg.click('.modal-actions .btn.primary')
    pg.wait_for_selector('.modal-actions >> text=API 연결하기'); pg.click('.modal-actions >> text=API 연결하기')
    pg.wait_for_selector('#add')
    pg.click('#add'); pg.select_option('#pv-type', 'custom'); pg.fill('#pv-name', '모의 서버'); pg.fill('#pv-key', 'k'); pg.fill('#pv-base', 'http://localhost:9999/v1')
    pg.click('.modal-actions .btn.primary'); pg.wait_for_selector('.prov')
    pg.click('.prov [data-a=models]'); pg.wait_for_selector('text=모델 2개')
    pg.select_option('#def-model [data-mp=provider]', index=1); pg.select_option('#def-model [data-mp=model]', 'mock-large'); pg.click('#save-def')
    pg.wait_for_timeout(300)
    ok('준비: mock-large 가격 자동 입력', S(pg, "Object.keys(s.settings().prices).some(k => k.endsWith('::mock-large'))"))

    pg.goto(APP); pg.wait_for_selector('.chat-item'); pg.click('.chat-item'); pg.wait_for_selector('.msg.assistant')
    send(pg, '첫 번째 말: 붉은 열쇠를 기억해 줘.')
    ok('기본 모델로 응답', chat_reqs()[-1]['body']['model'] == 'mock-large')
    meta = pg.inner_text('.msg.assistant >> nth=-1 >> .msg-meta')
    ok('답변별 원화 비용 표시', '₩' in meta, meta)

    # 1) 채팅 중 바로 모델 바꾸기
    pg.click('#model-chip'); pg.wait_for_selector('.ms-row')
    sheet = pg.inner_text('.modal')
    ok('모델 창: 이번 달 사용액 표시', '이번 달 사용' in sheet and '₩' in sheet, sheet[:80])
    ok('모델 창: 가격 미입력 표시', '가격 미입력' in sheet)
    pg.click('.ms-row[data-m="mock-small"]'); pg.wait_for_timeout(400)
    ok('헤더에 바뀐 모델 표시', 'mock-small' in pg.inner_text('#model-chip'))
    send(pg, '두 번째 말: 아까 그 열쇠 색 기억해?')
    r = chat_reqs()[-1]
    ok('바꾼 모델로 요청', r['body']['model'] == 'mock-small', r['body']['model'])
    ok('모델을 바꿔도 이전 대화 유지', '붉은 열쇠' in json.dumps(r['body']['messages'], ensure_ascii=False))
    ok('채팅방에 모델 저장', S(pg, "s.getOne('chats', location.hash.split('/').pop()).then(c => c.modelOverride && c.modelOverride.model)") == 'mock-small')

    # 2) 다른 모델로 다시 생성 (채팅방 모델은 유지)
    pg.locator('.msg.assistant').last.locator('[data-act=more]').click()
    pg.click('text=다른 모델로 다시 생성'); pg.wait_for_selector('.ms-row')
    pg.click('.ms-row[data-m="mock-large"]'); wait_idle(pg)
    ok('다시 생성: 고른 모델로 요청', chat_reqs()[-1]['body']['model'] == 'mock-large')
    last = pg.locator('.msg.assistant').last
    ok('다시 생성: 새 버전 2/2', '2/2' in last.inner_text())
    ok('다시 생성: 버전에 모델 표시', 'mock-large' in last.locator('.msg-meta').inner_text())
    ok('다시 생성 후에도 채팅방 모델 유지', 'mock-small' in pg.inner_text('#model-chip'))

    # 3) 설정: 월 예산(원) 프리셋 + 무료 모델 지정
    pg.goto(APP + '#/settings/usage'); pg.wait_for_selector('#lim-krw')
    pg.click('[data-bp="5000"]')
    ok('예산 프리셋 버튼', pg.input_value('#lim-krw') == '5000')
    pg.select_option('#lim-fb [data-mp=provider]', index=1); pg.select_option('#lim-fb [data-mp=model]', 'mock-small')
    pg.click('#save-lim'); pg.wait_for_timeout(400)
    lim = S(pg, 's.settings().limits')
    ok('예산·무료 모델 저장', lim['monthlyBudgetKRW'] == 5000 and lim['fallback']['model'] == 'mock-small', str(lim))
    ok('사용량 화면 원화 표시', '₩' in pg.inner_text('.stat-row'))

    # 4) 예산 소진 → 무료 모델로 자동 전환
    pg.fill('#lim-krw', '0.01'); pg.click('#save-lim'); pg.wait_for_timeout(400)
    pg.go_back(); pg.go_back(); pg.wait_for_timeout(300)
    pg.goto(APP); pg.wait_for_selector('.chat-item'); pg.click('.chat-item'); pg.wait_for_selector('.msg.assistant')
    pg.click('#model-chip'); pg.wait_for_selector('.ms-row'); pg.click('.ms-row[data-m="mock-large"]'); pg.wait_for_timeout(300)
    send(pg, '세 번째 말: 계속하자.')
    r = chat_reqs()[-1]
    ok('예산 소진 → 무료 모델로 요청', r['body']['model'] == 'mock-small', r['body']['model'])
    ok('전환돼도 이전 대화 유지', '붉은 열쇠' in json.dumps(r['body']['messages'], ensure_ascii=False))
    ok('답변에 "무료 전환" 표시', '무료 전환' in pg.locator('.msg.assistant').last.locator('.msg-meta').inner_text())

    # 5) 무료 모델 없이 예산 소진 → 멈추고 안내
    S(pg, "s.saveSettings({ limits: { fallback: { providerId: '', model: '' } } })")
    n_before = len(chat_reqs())
    pg.fill('#input', '네 번째 말'); pg.click('#send'); pg.wait_for_selector('.err-card', timeout=8000)
    ok('무료 모델 없으면 멈추고 안내', '예산' in pg.inner_text('.err-card') and len(chat_reqs()) == n_before)

    ok('페이지 오류 없음', not errs, '; '.join(errs[:3]))
    pg.screenshot(path='tests/output/budget-mobile.png')
    b.close()

passed = sum(1 for r in results if r[1])
print(f'\n결과: {passed}/{len(results)} 통과')
sys.exit(0 if passed == len(results) else 1)
