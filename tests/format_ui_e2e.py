# 형식이 어긋난 AI 응답(Gemini 같은)이 채팅 화면에 제대로 정리되어 보이는지 + 형식 확인 문구 + 소리
# 필요: tools/serve.mjs(8080), tests/mock-llm.mjs(9999) 실행 중
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

APP = 'http://localhost:8080/'
results = []
def ok(name, cond=True, info=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {info}' if (info and not cond) else ''), flush=True)
def log(): return json.loads(urllib.request.urlopen('http://localhost:9999/__log').read())
def chat_reqs(): return [r for r in log() if 'completions' in r['path'] and 'ping' not in json.dumps(r['body']) and '기록 담당자' not in json.dumps(r['body'])]
def idle(pg): pg.wait_for_timeout(250); pg.wait_for_selector('.send-btn:not(.stop)', timeout=15000); pg.wait_for_timeout(300)
def send(pg, t): pg.fill('#input', t); pg.click('#send'); idle(pg)
def last(pg): return pg.locator('.msg.assistant').last

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    pg = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True).new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(APP); pg.wait_for_selector('#ob-name'); pg.fill('#ob-name', '카시안'); pg.click('.modal-actions .btn.primary')
    pg.wait_for_selector('.modal-actions >> text=API 연결하기'); pg.click('.modal-actions >> text=API 연결하기'); pg.wait_for_selector('#add')
    pg.evaluate("""import('/js/store.js').then(async s => { await s.upsertProvider({id:'x',type:'custom',name:'m',apiKey:'k',baseUrl:'http://localhost:9999/v1',customModels:['mock-small']}); await s.saveSettings({gen:{providerId:'x',model:'mock-small'}}); })""")

    # ---------- 1:1 (카야) ----------
    pg.goto(APP + '#/person/kaya'); pg.wait_for_selector('#talk'); pg.click('#talk'); pg.wait_for_selector('#input')
    send(pg, '#messy1 안녕')
    t = last(pg).locator('.msg-content').inner_text()
    html = last(pg).locator('.msg-content').inner_html()
    ok('1:1: "카야:" 머리말 안 보임', not t.startswith('카야'), t[:40])
    ok('1:1: 대사 따옴표 없음', '"' not in t and '“' not in t, t)
    ok('1:1: 별표 없던 3인칭 서술이 지문(기울임)으로', last(pg).locator('em', has_text='카야는 앞장서서').count() == 1, html[:300])
    ok('1:1: 굵은 행동도 지문으로', last(pg).locator('em', has_text='카야가 뒤를 돌아보며').count() == 1)
    saved = pg.evaluate("import('/js/store.js').then(async s => { const ms = await s.getMessages(location.hash.split('/').pop()); return s.msgText(ms[ms.length-1]); })")
    ok('1:1: 정리된 형태로 저장 (다음 대화의 본보기)', not saved.startswith('카야:') and '"' not in saved, saved[:60])
    req = chat_reqs()[-1]
    lastmsg = req['body']['messages'][-1]['content']
    ok('형식 확인 문구가 마지막 메시지에 붙음', '응답 형식 확인' in lastmsg and '2~3문단' in lastmsg and '*별표*' in lastmsg, lastmsg[-160:])
    ok('형식 확인 문구는 화면에 안 보임', '응답 형식 확인' not in pg.inner_text('#msgs'))
    pg.screenshot(path='tests/output/fmt-1on1.png', full_page=False)

    send(pg, '#messy2 안내해 줘')
    t = last(pg).locator('.msg-content').inner_text()
    html = last(pg).locator('.msg-content').inner_html()
    ok('1:1: 제목·구분선·OOC·"계속된다" 제거', '##' not in t and 'OOC' not in t and '계속된다' not in t and '---' not in t, t)
    ok('1:1: 괄호 속마음 → 기울임', last(pg).locator('em', has_text='이 녀석').count() == 1, html)
    pg.screenshot(path='tests/output/fmt-1on1-b.png')

    # 답변 길이 설정
    chat_url = pg.url
    pg.goto(APP + '#/settings/gen'); pg.wait_for_selector('#p-length'); pg.select_option('#p-length', 'short'); pg.click('#save'); pg.wait_for_timeout(300)
    pg.goto(chat_url); pg.wait_for_selector('#input')
    send(pg, '짧게 말해 봐')
    ok('답변 길이 "짧게" 반영', '1~2문단' in chat_reqs()[-1]['body']['messages'][-1]['content'])

    # ---------- 그룹 (서술자 + 카야 + 루시앙) ----------
    pg.evaluate("import('/js/game/state.js').then(s => (s.markMet('lucien'), s.saveGame()))")
    pg.goto(APP); pg.wait_for_selector('.chat-item')
    cid = pg.evaluate("import('/js/store.js').then(async s => (await s.listChats()).find(c => c.characterIds.includes('bi:narrator')).id)")
    pg.evaluate(f"import('/js/store.js').then(async s => {{ const c = await s.getOne('chats','{cid}'); c.characterIds = ['bi:narrator','bi:kaya','bi:lucien']; await s.save('chats', c); }})")
    pg.goto(APP + '#/chat/' + cid); pg.wait_for_selector('#input')
    send(pg, '#messy3 주위를 본다')
    L = last(pg)
    names = L.locator('.ens-seg .msg-name b').all_inner_texts()
    ok('그룹: [카야]·**루시앙**: 형식도 인물별 말풍선으로', names == ['운명의 서술자', '카야 렌', '루시앙 드 라벨'], names)
    ok('그룹: 주변 인물은 서술 안 이름표', L.locator('.ens-seg.narr .say-name').inner_text() == '경비병')
    ok('그룹: 이름 머리말 텍스트 안 남음', '루시앙 드 라벨:' not in L.inner_text() and '**' not in L.inner_text())
    pg.screenshot(path='tests/output/fmt-group.png')
    send(pg, '#messy4 수업 중')
    names = last(pg).locator('.ens-seg .msg-name b').all_inner_texts()
    ok('그룹: "이름:" 줄마다 주고받기', names == ['카야 렌', '루시앙 드 라벨', '카야 렌'], names)
    ok('그룹: 형식 확인 문구에 @이름 규칙', '@이름' in chat_reqs()[-1]['body']['messages'][-1]['content'])
    pg.screenshot(path='tests/output/fmt-group-b.png')

    # ---------- 서술자 혼자 ----------
    pg.evaluate(f"import('/js/store.js').then(async s => {{ const c = await s.getOne('chats','{cid}'); c.characterIds = ['bi:narrator']; await s.save('chats', c); }})")
    pg.reload(); pg.wait_for_selector('#input')
    send(pg, '#messy5 도착')
    L = last(pg)
    segn = L.locator('.ens-seg .msg-name b').all_inner_texts()
    ok('서술자: 이름 머리말 제거 + [카야]는 카야 본인 말풍선으로 (자동 등장)', segn == ['운명의 서술자', '카야 렌'] and '운명의 서술자:' not in L.inner_text(), segn)
    pg.screenshot(path='tests/output/fmt-narrator.png')

    # ---------- 소리 ----------
    rend = pg.evaluate("""import('/js/audio.js').then(async a => {
      const out = {};
      for (const k of Object.keys(a.TRACKS)) out['T:' + k] = await a._renderOffline('track', k, 6);
      for (const k of a.SFX_NAMES) out['S:' + k] = await a._renderOffline('sfx', k, 3);
      return out; })""")
    tracks = {k: v for k, v in rend.items() if k.startswith('T:')}
    sfxs = {k: v for k, v in rend.items() if k.startswith('S:')}
    ok(f'배경음악 {len(tracks)}곡 모두 소리 남 (무음 없음)', all(v['rms'] > 0.002 for v in tracks.values()), {k: round(v['rms'], 4) for k, v in tracks.items()})
    ok('배경음악 찢어지는 소리 없음 (최대 < 1.0)', all(v['peak'] < 1.0 for v in tracks.values()), {k: round(v['peak'], 3) for k, v in tracks.items()})
    ok(f'효과음 {len(sfxs)}개 모두 소리 남', all(v['peak'] > 0.003 for v in sfxs.values()), {k: round(v['peak'], 3) for k, v in sfxs.items() if v['peak'] <= 0.005})
    ok('효과음 찢어지는 소리 없음', all(v['peak'] < 1.0 for v in sfxs.values()), {k: round(v['peak'], 3) for k, v in sfxs.items() if v['peak'] >= 1})
    ok('합성 중 오류 없음', all(v['errors'] == 0 for v in rend.values()))
    print('  음량(rms):', {k[2:]: round(v['rms'], 3) for k, v in tracks.items()})

    # 화면별 자동 곡 선택
    pg.mouse.click(10, 10)
    pg.goto(APP + '#/map'); pg.wait_for_timeout(500)
    ok('지도 화면 → 여정 곡', pg.evaluate("import('/js/audio.js').then(a => a._debug().cur)") == 'map')
    pg.goto(APP + '#/chat/' + cid); pg.wait_for_timeout(500)
    ok('채팅(루멘홀드) → 루멘홀드 곡', pg.evaluate("import('/js/audio.js').then(a => a._debug().cur)") == 'lumenhold')
    pg.goto(APP + '#/settings/sound'); pg.wait_for_selector('#au-track')
    ok('설정 › 소리 화면', pg.locator('[data-preview]').count() >= 15 and pg.locator('[data-try]').count() >= 30)
    pg.click('[data-preview="battle"]'); pg.wait_for_timeout(300)
    ok('미리 듣기', pg.evaluate("import('/js/audio.js').then(a => a._debug().cur)") == 'battle')
    pg.screenshot(path='tests/output/sound-settings.png')
    pg.goto(APP); pg.wait_for_selector('#sound-toggle'); pg.click('#sound-toggle'); pg.wait_for_timeout(300)
    ok('소리 끄기 버튼', pg.evaluate("import('/js/store.js').then(s => s.settings().audio.on)") is False)

    ok('페이지 오류 없음', not errs, errs[:3])
    b.close()

passed = sum(1 for r in results if r[1])
print(f'\n결과: {passed}/{len(results)} 통과')
sys.exit(0 if passed == len(results) else 1)
