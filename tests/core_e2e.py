# 기존 핵심 기능 회귀 테스트 (요약/기억, 분기, 그룹 채팅, 사용자 캐릭터의 내장 세계 참여)
import json, urllib.request
from playwright.sync_api import sync_playwright
APP='http://localhost:8080/'
res=[]
def ok(n,c,i=''): res.append((n,bool(c))); print(('PASS ' if c else 'FAIL ')+n+(' — '+str(i) if i else ''), flush=True)
def log(): return json.loads(urllib.request.urlopen('http://localhost:9999/__log').read())
def sysof(r):
    b=r['body']; return b['messages'][0]['content'] if b.get('messages') and b['messages'][0]['role']=='system' else ''
def lastreq(): return [r for r in log() if 'completions' in r['path'] and '기록 담당자' not in sysof(r)][-1]
def idle(pg): pg.wait_for_timeout(250); pg.wait_for_selector('.send-btn:not(.stop)', timeout=15000); pg.wait_for_timeout(200)
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox']); pg=b.new_page(); errs=[]
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_selector('#ob-name'); pg.fill('#ob-name','테스터'); pg.click('.modal-actions .btn.primary')
    pg.wait_for_selector('.modal-actions >> text=API 연결하기'); pg.click('.modal-actions >> text=API 연결하기'); pg.wait_for_selector('#add')
    pg.evaluate("""import('/js/store.js').then(async s => { await s.upsertProvider({id:'x',type:'custom',name:'m',apiKey:'k',baseUrl:'http://localhost:9999/v1',customModels:['mock-small']}); await s.saveSettings({gen:{providerId:'x',model:'mock-small',historyTokens:500,maxHistoryMessages:4},memory:{summarizeBatch:4}}); })""")
    pg.goto(APP+'#/person/kaya'); pg.wait_for_selector('#talk'); pg.click('#talk'); pg.wait_for_selector('#input')
    for i in range(5):
        pg.fill('#input', f'메시지 {i} '+'가나다라마바사 '*5); pg.click('#send'); idle(pg)
    pg.wait_for_timeout(1500)
    cid=pg.url.split('/chat/')[1]
    summ=pg.evaluate(f"import('/js/store.js').then(async s => (await s.getOne('chats','{cid}')).summary)")
    ok('내장 인물 대화: 자동 요약', summ['coveredCount']>0, summ['coveredCount'])
    mems=pg.evaluate(f"import('/js/store.js').then(async s => (await s.getMemories('{cid}')).length)")
    ok('기억 추출', mems>=2)
    pg.fill('#input','사건 기억나?'); pg.click('#send'); idle(pg)
    ok('요약·기억이 프롬프트에 포함', '줄거리 요약' in sysof(lastreq()) and '테스트 사건' in sysof(lastreq()))
    u=pg.locator('.msg.user').first; u.hover(); u.locator('[data-act=more]').click(); pg.click('.popup-menu >> text=여기서 분기'); pg.wait_for_timeout(800)
    ok('분기', '(분기)' in pg.inner_text('.ch-title'))
    pg.evaluate("import('/js/game/state.js').then(s => (s.markMet('lucien'), s.saveGame()))")
    pg.goto(APP+'#/new-chat'); pg.wait_for_selector('.pick'); pg.click('.pick >> text=카야 렌'); pg.click('.pick >> text=루시앙 드 라벨'); pg.click('#nc-start')
    pg.wait_for_selector('#input')
    pg.fill('#input','루시앙, 오늘 수업 어땠어?'); pg.click('#send'); idle(pg)
    ok('그룹: 이름 불린 인물 응답', pg.locator('.msg.assistant').last.locator('.ens-seg .msg-name b').first.inner_text()=='루시앙 드 라벨')
    s=sysof(lastreq()); ok('그룹: 참여자 모두의 정보 + 호감도 (호출 1번)', '인물: 카야 렌' in s and '인물: 루시앙 드 라벨' in s and '호감도' in s)
    pg.goto(APP+'#/character/new'); pg.wait_for_selector('[data-k=name]'); pg.fill('[data-k=name]','나의 기사 에단'); pg.fill('[data-k=personality]','충직하다'); pg.click('#save'); pg.wait_for_selector('.toast-success')
    pg.wait_for_url(lambda u: '/character/' in u and not u.endswith('/new'))
    pg.goto(APP+'#/new-chat'); pg.wait_for_selector('.pick'); pg.click('.pick >> text=나의 기사 에단'); pg.click('#nc-start'); pg.wait_for_selector('#input')
    pg.fill('#input','안녕'); pg.click('#send'); idle(pg)
    s=sysof(lastreq()); ok('내가 만든 캐릭터도 카일레스 세계에 참여', '현재 상황' in s and '충직하다' in s)
    pg.click('[data-panel=prompt]'); pg.wait_for_selector('.psec')
    ok('내 캐릭터 설정은 프롬프트 확인에서 보임', '충직하다' in pg.text_content('.drawer-body'))
    ok('오류 없음', not errs, errs[:3])
    b.close()
print(f"\n결과: {sum(1 for r in res if r[1])}/{len(res)} 통과")
json.dump(res, open('tests/output/core-results.json','w'))
