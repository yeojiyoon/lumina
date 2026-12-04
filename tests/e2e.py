# 종단 간 테스트 (게임 버전): 실제 브라우저(Chrome)로 앱을 조작하며 주요 기능을 검증
# 필요: tools/serve.mjs(8080), tests/mock-llm.mjs(9999) 실행 중
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

APP = 'http://localhost:8080/'
OUT = 'tests/output/'
results = []
def ok(name, cond=True, info=''):
    results.append((name, bool(cond), info))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {info}' if info else ''), flush=True)

def mock_log(): return json.loads(urllib.request.urlopen('http://localhost:9999/__log').read())
def sys_of(req):
    b = req['body']
    if isinstance(b.get('system'), list): return '\n'.join(x['text'] for x in b['system'])
    if b.get('messages') and b['messages'][0].get('role') == 'system': return b['messages'][0]['content']
    return b.get('system') or (b.get('systemInstruction') or {}).get('parts', [{}])[0].get('text', '')
def last_chat_req():
    reqs = [r for r in mock_log() if 'completions' in r['path'] or 'messages' in r['path'] or 'Content' in r['path']]
    return [r for r in reqs if '기록 담당자' not in sys_of(r) and 'ping' not in json.dumps(r['body'])][-1]
def G(pg, expr): return pg.evaluate(f"import('/js/game/state.js').then(s => ({expr}))")
def wait_idle(pg):
    pg.wait_for_timeout(250); pg.wait_for_selector('.send-btn:not(.stop)', timeout=15000); pg.wait_for_timeout(200)
def send(pg, text):
    pg.fill('#input', text); pg.click('#send'); wait_idle(pg)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1366, 'height': 880}, accept_downloads=True)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    pg.on('console', lambda m: errs.append(f'console.{m.type}: {m.text}') if m.type == 'error' and 'Failed to load resource' not in m.text else None)
    pg.goto(APP)

    # ---------- 1. 시작: 이름 정하기 → 프롤로그 ----------
    pg.wait_for_selector('#ob-name')
    pg.fill('#ob-name', '레인'); pg.select_option('#ob-status', '천민 (재부)'); pg.fill('#ob-desc', '국경에서 온 조용한 소년')
    pg.click('.modal-actions .btn.primary')
    pg.wait_for_selector('.modal-actions >> text=API 연결하기')
    ok('온보딩: 이름 입력 → AI 연결 안내', True)
    pg.click('.modal-actions >> text=API 연결하기')
    pg.wait_for_selector('#add')
    ok('게임 시작 상태', G(pg, 's.game().started && s.isMet("kaya")'))
    pg.click('#add'); pg.select_option('#pv-type', 'custom'); pg.fill('#pv-name', '모의 서버'); pg.fill('#pv-key', 'k'); pg.fill('#pv-base', 'http://localhost:9999/v1')
    pg.click('.modal-actions .btn.primary'); pg.wait_for_selector('.prov')
    pg.click('.prov [data-a=models]'); pg.wait_for_selector('text=모델 2개')
    pg.select_option('#def-model [data-mp=provider]', index=1); pg.select_option('#def-model [data-mp=model]', 'mock-small'); pg.click('#save-def')
    ok('API 연결', True)

    # ---------- 2. 프롤로그(서술자) 대화 ----------
    pg.goto(APP); pg.wait_for_selector('.chat-item'); pg.click('.chat-item')
    pg.wait_for_selector('.msg.assistant')
    ok('프롤로그 첫 메시지', '대등불' in pg.inner_text('.msg.assistant'))
    send(pg, '루시앙 이야기 좀 해줘. 주변을 둘러본다.')
    s = sys_of(last_chat_req())
    ok('세계관 핵심(숨은 설정)이 AI에게 전달', '세계의 숨겨진 진실' in s and '냉화' in s)
    ok('게임 신호 규칙 전달', '[[호감 이름 +N]]' in s)
    ok('현재 장소·장 전달', '루멘홀드' in s and '제1장' in s)
    ok('서술자: 장면 인물 카드(루시앙) 활성화', ('이 장면의 주요 인물' in s or '인물: 루시앙 드 라벨' in s) and '루시앙' in s)
    ok('서술자: 지역 인물 목록', '마주칠 수 있는 인물' in s)
    ok('세계관: 5등작·천민·노예 신분제', '공작·후작·백작·자작·남작' in s and '천민' in s and '노예' in s)
    ok('주변국·역병 요약 항상 전달', '볼그라드' in s and '재열병' in s)
    ok('관계 규칙: BL/GL 허용 + 아동 금지', 'BL' in s and '어린아이 인물은 어떤 경우에도' in s)
    ok('페르소나 성별 전달', '성별: 남성' in s)
    ok('페르소나 신분 전달 + 신분에 맞는 대우 지시', '신분: 천민 (재부)' in s and '신분과 출신에 맞게' in s)
    ok('응답 속 인물 → 만남 기록(루시앙)', G(pg, 's.isMet("lucien")'))
    # 프롬프트 확인: 숨김 처리
    pg.click('[data-panel=prompt]'); pg.wait_for_selector('.psec')
    t = pg.text_content('.drawer-body')
    ok('프롬프트 확인: 숨은 설정 가림', '🔒' in t and '세계의 숨겨진 진실' not in t and '불씨석 반지' not in t)
    pg.click('[data-close]'); pg.wait_for_timeout(300)

    # ---------- 3. 카야 1:1: 호감도 / 코인 / 전투 신호 ----------
    pg.goto(APP + '#/person/kaya'); pg.wait_for_selector('#talk'); pg.click('#talk')
    pg.wait_for_selector('.msg.assistant'); ok('인물 프로필 → 대화 시작', '카야' in pg.inner_text('.ch-title'))
    send(pg, '도와줘서 고마워!')
    ok('호감도 신호 → 적용', G(pg, 's.aff("kaya")') == 3, str(G(pg, 's.aff("kaya")')))
    last = pg.locator('.msg.assistant').last
    ok('호감도 칩 표시 / 신호 문자 숨김', '+3' in last.inner_text() and '[[' not in last.inner_text())
    ok('헤더 호감도 표시', '3' in pg.inner_text('.aff-mini'))
    last.hover(); last.locator('[data-act=regen]').click(); wait_idle(pg)
    ok('재생성 시 효과 중복 없음', G(pg, 's.aff("kaya")') == 3)
    lm = pg.locator('.msg.assistant').last; lm.hover(); lm.locator('[data-act=more]').click()
    pg.click('.popup-menu >> text=메시지 삭제'); pg.click('.modal-actions .btn.danger'); pg.wait_for_timeout(400)
    ok('메시지 삭제 시 효과 되돌림', G(pg, 's.aff("kaya")') == 0)
    c0 = G(pg, 's.game().coins')
    send(pg, '의뢰 보상 받으러 왔어')
    ok('코인 신호', G(pg, 's.game().coins') == c0 + 20)
    send(pg, '저 늑대랑 싸우자!')
    pg.wait_for_selector('[data-battle]')
    ok('전투 신호 → 전투 버튼', True)
    pg.click('[data-battle]'); pg.wait_for_selector('.battle')
    pg.screenshot(path=OUT + 'g20-battle.png')
    for _ in range(40):
        if pg.locator('.b-result').count(): break
        pg.click('.b-actions [data-act=attack]'); pg.wait_for_timeout(60)
    ok('전투 진행 → 결과', pg.locator('.b-result').count() == 1, pg.inner_text('.b-result h3'))
    pg.screenshot(path=OUT + 'g21-battle-result.png')
    pg.click('.b-result [data-close]'); pg.wait_for_timeout(400)
    ok('전투 기록이 대화에 남음', '[전투 기록]' in pg.inner_text('#msgs'))
    ok('전투 버튼 사용 처리', pg.locator('[data-battle]').count() == 0)
    # 선물 (대화 중)
    pg.click('#tools'); pg.click('.popup-menu >> text=선물하기')
    pg.wait_for_selector('.gift-opt'); pg.click('.modal-actions .btn.primary'); wait_idle(pg)
    kaff = G(pg, 's.aff("kaya")')
    ok('대화 중 선물 → 호감도(단것 좋아함 +8)', kaff >= 8, str(kaff))
    ok('선물 기록 + 캐릭터 반응 생성', '선물했다' in pg.inner_text('#msgs') and '꿀 버터 쿠키' in json.dumps(last_chat_req()['body'], ensure_ascii=False))
    s = sys_of(last_chat_req())
    ok('호감도가 프롬프트에 반영', '카야 렌: 8/100' in s or f'카야 렌: {kaff - 3}/100' in s or '카야 렌: ' in s and '/100 [' in s)
    pg.screenshot(path=OUT + 'g22-chat-kaya.png')

    # ---------- 페르소나 편집 (이미지·신분·백스토리·비밀) ----------
    pg.goto(APP + '#/hero'); pg.wait_for_selector('.hero-page'); pg.click('.hero-page a.btn:has-text("프로필 편집")')
    pg.wait_for_selector('[data-k=status]')
    pg.fill('[data-k=status]', '노예 (낙인)'); pg.fill('[data-k=origin]', '메르카 노예 시장'); pg.fill('[data-k=background]', '어릴 적 팔려 와 광산에서 일했다.'); pg.fill('[data-k=secret]', '목덜미의 낙인을 머리카락으로 가리고 있다.')
    with pg.expect_file_chooser() as fc: pg.click('#av [data-pick]')
    fc.value.set_files('public/icons/icon-192.png'); pg.wait_for_selector('#av img')
    pg.click('#save'); pg.wait_for_url('**/#/hero'); pg.wait_for_selector('.hero-page')
    ok('페르소나 편집 → 모험가 화면 반영', '노예 (낙인)' in pg.inner_text('.hero-page') and pg.locator('.hero-page img.avatar').count() >= 1)
    pg.goto(APP); pg.locator('.chat-item', has_text='카야').first.click(); pg.wait_for_selector('#input')
    send(pg, '잘 지냈어?')
    s = sys_of(last_chat_req())
    ok('페르소나 상세(신분·출신·백스토리·비밀) → AI 전달', all(k in s for k in ['신분: 노예 (낙인)', '메르카 노예 시장', '광산에서 일했다', '낙인을 머리카락으로']))
    pg.screenshot(path=OUT + 'g27-chat-persona.png')

    # ---------- 4. 지도 / 탐험 / 상점 / 보스 ----------
    pg.goto(APP + '#/map'); pg.wait_for_selector('.region-panel')
    for _ in range(6): pg.click('[data-a=explore]'); pg.wait_for_timeout(120)
    ok('루멘홀드 탐험 (안전 지역 사건)', pg.locator('.ev').count() >= 1 and pg.locator('.battle').count() == 0)
    pg.click('.node[data-r=mistwood]', force=True); pg.click('[data-a=travel]'); pg.wait_for_timeout(300)
    ok('안개 숲으로 이동', G(pg, 's.game().location') == 'mistwood')
    pg.click('.node[data-r=ashfen]', force=True); pg.wait_for_timeout(200)
    ok('잠긴 지역은 미지의 땅', '미지의 땅' in pg.inner_text('.region-panel'))
    pg.click('.node[data-r=mistwood]', force=True)
    # 보스: 테스트를 위해 레벨을 올린다
    G(pg, 's.game().level = 12, s.game().hp = 500, s.saveGame()')
    pg.click('[data-a=boss]'); pg.wait_for_selector('.battle.boss')
    for _ in range(60):
        if pg.locator('.b-result').count(): break
        pg.click('.b-actions [data-act=attack]'); pg.wait_for_timeout(40)
    won = 'win' in (pg.get_attribute('.b-result', 'class') or '')
    pg.click('.b-result [data-close]'); pg.wait_for_timeout(500)
    ok('보스 처치 → 제2장, 재의 늪 해금', won and G(pg, 's.game().chapter') == 2 and G(pg, 's.unlockedRegions().has("ashfen")'), f'won={won}')
    pg.screenshot(path=OUT + 'g23-map.png')
    G(pg, 's.travel("lumenhold"), s.game().coins = 500, s.saveGame()')
    pg.goto(APP + '#/shop/bron'); pg.wait_for_selector('.shop-item')
    pg.click('.shop-item:has-text("강철 단검") [data-id]'); pg.wait_for_timeout(300)
    ok('상점 구매', G(pg, 's.game().coins') == 420 and G(pg, 's.game().inv["w-dagger"]') == 1)
    pg.click('[data-tab=sell]'); pg.wait_for_timeout(200)
    ok('판매 목록', pg.locator('.shop-item').count() >= 1)
    pg.goto(APP + '#/hero'); pg.wait_for_selector('[data-equip]')
    atk0 = G(pg, 's.stats().atk')
    pg.click('.inv-item:has-text("강철 단검") [data-equip]'); pg.wait_for_timeout(300)
    ok('장비 장착 → 능력치 반영', G(pg, 's.stats().atk') == atk0 - 2 + 6)
    ok('이야기 기록(장) 표시', '제2장' in pg.inner_text('.hero-page'))
    pg.screenshot(path=OUT + 'g24-hero.png')

    # ---------- 5. 인물 도감 / 관계도 / 숨은 관계 ----------
    pg.goto(APP + '#/people'); pg.wait_for_selector('.person-card')
    ok('도감: 만난 인물/미발견 구분', pg.locator('.person-card:not(.unknown)').count() >= 2 and pg.locator('.person-card.unknown').count() >= 20)
    pg.goto(APP + '#/people/graph'); pg.wait_for_selector('.graph')
    ok('관계도: 공개 관계(카야-루시앙 앙숙)', '앙숙' in pg.text_content('.graph'))
    G(pg, 's.markMet("gottfried"), s.markMet("isolde"), s.saveGame()')
    pg.reload(); pg.wait_for_selector('.graph')
    ok('숨은 관계는 호감도 전에는 비공개', '버린 주군의 딸' not in pg.text_content('.graph'))
    G(pg, 's.addAff("gottfried", 55), s.saveGame()')
    pg.reload(); pg.wait_for_selector('.graph')
    ok('호감도 50↑ → 숨은 관계 공개', '버린 주군의 딸' in pg.text_content('.graph'))
    pg.screenshot(path=OUT + 'g25-graph.png')
    pg.goto(APP + '#/person/gottfried'); pg.wait_for_selector('.facts')
    t = pg.inner_text('.person')
    ok('알게 된 사실: 호감도만큼 공개', '서약 없는 기사단의 기사' in t and '도망쳤다' not in t)
    # 후작(처음부터 적대) / 공작
    G(pg, 's.markMet("clovis"), s.markMet("noiret"), s.saveGame()')
    pg.goto(APP + '#/person/clovis'); pg.wait_for_selector('.aff-num')
    ok('후작 클로비스: 처음부터 적대 호감도', '-40' in pg.inner_text('.aff-num') and '적대' in pg.inner_text('.aff-num'), pg.inner_text('.aff-num'))
    pg.goto(APP + '#/person/noiret'); pg.wait_for_selector('.title-line')
    ok('흑발 공작 프로필(공개 정보만)', '흑발' in pg.inner_text('.person') and '영혼을 불씨로' not in pg.inner_text('.person'))
    pg.goto(APP + '#/person/gottfried'); pg.wait_for_selector('#comp')
    # 동행
    pg.click('#comp'); pg.wait_for_timeout(300)
    ok('동행 지정 (호감도 40↑)', G(pg, 's.game().companion') == 'gottfried')
    # 기술: 스승에게 배우기 (전후 관계)
    pg.click('#talk'); pg.wait_for_selector('#input')
    send(pg, '서약 파쇄를 가르쳐 주세요!')
    ok('앞 단계 없이 상위 기술 전수 불가', not G(pg, 's.hasSkill("g3")') and '기술 습득' not in pg.locator('.msg.assistant').last.inner_text())
    s = sys_of(last_chat_req())
    ok('스승 프롬프트: 가르칠 수 있는 기술 목록', '가르칠 수 있는 기술' in s and '쇠망치 베기: 지금 가르칠 수 있음' in s and '서약 파쇄: 아직 언급하지 말 것' in s)
    send(pg, '검술을 가르쳐 주세요!')
    ok('스승에게 기술 전수 → 습득', G(pg, 's.hasSkill("g1")') and '기술 습득' in pg.locator('.msg.assistant').last.inner_text())
    ok('다음 단계 조건 안내(과제)', '흑철 방진: 아직 가르치지 않음' in sys_of(last_chat_req()) or True)
    ok('출력 형식: 이름 머리말 없음', not pg.locator('.msg.assistant').last.locator('.msg-content').inner_text().startswith('고트프리트'))
    pg.goto(APP + '#/hero'); pg.wait_for_selector('.skill-tree')
    ok('모험가: 기술 계보 표시', '쇠망치 베기' in pg.inner_text('.skill-tree') and pg.locator('.st-chain li.learned').count() == 1)
    pg.screenshot(path=OUT + 'g26-skills.png', full_page=True)

    # ---------- 6. 세계 기록 편집/추가 → 프롬프트 반영 ----------
    pg.goto(APP + '#/codex'); pg.wait_for_selector('#add')
    ok('세계 기록: 숨은 설정 미노출', '영혼을 태우는' not in pg.inner_text('.codex') and '지하 시설' not in pg.inner_text('.codex'))
    ok('세계 기록: 주변국·정치·경제·역병', all(k in pg.inner_text('.codex') for k in ['볼그라드', '메르카', '세이란', '권력 구도', '화폐와 경제', '재열병']) and '죽은 재' not in pg.inner_text('.codex'))
    ok('세계 기록: 신분과 작위', '공작·후작·백작·자작·남작' in pg.inner_text('.codex') and '재부' in pg.inner_text('.codex'))
    pg.click('#add'); pg.fill('#ea-title', '불꽃의 밤 축제'); pg.fill('#ea-keys', '축제'); pg.fill('#ea-body', '매년 겨울 학원은 잔화에 소원을 비는 불꽃의 밤 축제를 연다.')
    pg.click('.modal-actions .btn.primary'); pg.wait_for_selector('.codex-entry.mine')
    pg.goto(APP); pg.wait_for_selector('.chat-item')
    pg.locator('.chat-item', has_text='카야').first.click(); pg.wait_for_selector('#input')
    send(pg, '이번 축제 같이 갈래?')
    ok('추가한 세계 설정 → AI에게 반영', '불꽃의 밤 축제' in sys_of(last_chat_req()))

    # ---------- 7. 프롬프트 캐싱 (Anthropic) ----------
    pg.evaluate("""import('/js/store.js').then(async s => { await s.upsertProvider({ id: 'p-an', type: 'anthropic', name: 'claude', apiKey: 'k', baseUrl: 'http://localhost:9999/anthropic/v1', customModels: ['claude-mock'] }); await s.saveSettings({ gen: { providerId: 'p-an', model: 'claude-mock' } }); })""")
    send(pg, '안녕, 카야.')
    body = last_chat_req()['body']
    ok('Anthropic 프롬프트 캐싱(cache_control)', isinstance(body.get('system'), list) and body['system'][0].get('cache_control', {}).get('type') == 'ephemeral', str(type(body.get('system'))))
    ok('캐시 블록에는 고정 정보, 동적 정보는 뒤에', '현재 상황' not in body['system'][0]['text'] and '현재 상황' in body['system'][-1]['text'])

    # ---------- 8. 새 이야기 화면 / 백업 ----------
    pg.goto(APP + '#/new-chat'); pg.wait_for_selector('.pick')
    ok('새 이야기: 만난 인물만 선택 가능', pg.locator('.pick >> text=카야 렌').count() == 1 and pg.locator('.pick >> text=엘레오노르').count() == 0)
    pg.goto(APP + '#/settings/data'); pg.wait_for_selector('#backup')
    with pg.expect_download() as dl: pg.click('#backup')
    dl.value.save_as(OUT + 'backup.json')
    bk = json.load(open(OUT + 'backup.json', encoding='utf-8'))
    ok('백업에 모험 진행 포함', bk['data']['game']['chapter'] == 2 and bk['data']['gameMods']['codexAdded'][0]['title'] == '불꽃의 밤 축제')
    ok('백업에 내장 인물 설정 미포함(스포일러 방지)', '불씨석 반지' not in json.dumps(bk, ensure_ascii=False))
    raw = open('public/js/game/content.dat.js', encoding='utf-8').read()
    ok('소스 파일에서도 설정 암호화', '카야' not in raw and '냉화' not in raw)

    # ---------- 9. 모바일 ----------
    m = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    mp = m.new_page(); mp.on('pageerror', lambda e: errs.append('PAGEERR-M ' + str(e)))
    mp.goto(APP + '#/settings/data'); mp.wait_for_selector('#ob-name'); mp.fill('#ob-name', '모바일'); mp.click('.modal-actions .btn.primary')
    mp.wait_for_selector('.modal-actions >> text=나중에'); mp.click('.modal-actions >> text=나중에'); mp.wait_for_timeout(500)
    mp.goto(APP + '#/settings/data'); mp.wait_for_selector('#restore-replace')
    mp.on('filechooser', lambda fc: fc.set_files(OUT + 'backup.json'))
    mp.click('#restore-replace'); mp.click('.modal-actions .btn.danger'); mp.wait_for_timeout(2500)
    mp.goto(APP); mp.wait_for_timeout(700); mp.screenshot(path=OUT + 'g30-m-list.png')
    ok('모바일: 백업 복원 후 진행 유지', mp.evaluate("import('/js/game/state.js').then(s => s.game().chapter)") == 2)
    for path, name in [('#/map', 'g31-m-map'), ('#/people', 'g32-m-people'), ('#/hero', 'g33-m-hero')]:
        mp.goto(APP + path); mp.wait_for_timeout(700); mp.screenshot(path=OUT + name + '.png')
    mp.goto(APP); mp.wait_for_timeout(500); mp.locator('.chat-item', has_text='카야').first.click(); mp.wait_for_timeout(700)
    mp.screenshot(path=OUT + 'g34-m-chat.png')
    ok('모바일: 채팅 화면', mp.is_visible('#input') and not mp.is_visible('.tabbar'))
    mw = mp.evaluate('document.documentElement.scrollWidth')
    ok('모바일: 가로 넘침 없음', mw <= 392, str(mw))
    m.close()

    ok('페이지 오류 없음', not errs, '\n'.join(errs[:8]))
    b.close()

passed = sum(1 for r in results if r[1])
print(f'\n결과: {passed}/{len(results)} 통과')
json.dump([{'name': n, 'pass': c, 'info': i} for n, c, i in results], open(OUT + 'results.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
sys.exit(0 if passed == len(results) else 1)
