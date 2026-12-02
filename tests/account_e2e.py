# 로그인 · 폰/PC 자동 동기화 (기기 2개를 흉내: 폰 화면 + PC 화면)
# 필요: tests/netlify-sim.mjs(8081), tests/mock-llm.mjs(9999) 실행 중
import sys
from playwright.sync_api import sync_playwright

APP = 'http://localhost:8081/'
results = []
def ok(name, cond=True, info=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {info}' if info else ''), flush=True)
def idle(pg): pg.wait_for_timeout(250); pg.wait_for_selector('.send-btn:not(.stop)', timeout=15000); pg.wait_for_timeout(250)
def S(pg, expr): return pg.evaluate(f"Promise.all([import('/js/store.js'), import('/js/db.js')]).then(([s, db]) => ({expr}))")
def A(pg, expr): return pg.evaluate(f"import('/js/account.js').then(a => ({expr}))")
def login(pg, user, pw):
    pg.wait_for_selector('#ac-user'); pg.fill('#ac-user', user); pg.fill('#ac-pass', pw)
    pg.click('.modal-actions .btn.primary')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    phone = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True).new_page()
    pc = b.new_context(viewport={'width': 1280, 'height': 860}).new_page()
    errs = []
    for pg in (phone, pc): pg.on('pageerror', lambda e: errs.append(str(e)))

    # ---------- 폰: 혼자 쓰던 기록 만들기 ----------
    phone.goto(APP); phone.wait_for_selector('#ob-name'); phone.fill('#ob-name', '레인'); phone.click('.modal-actions .btn.primary')
    phone.wait_for_selector('.modal-actions >> text=API 연결하기'); phone.click('.modal-actions >> text=API 연결하기'); phone.wait_for_selector('#add')
    phone.evaluate("""import('/js/store.js').then(async s => { await s.upsertProvider({id:'x',type:'custom',name:'m',apiKey:'phone-key-123',baseUrl:'http://localhost:9999/v1',customModels:['mock-small']}); await s.saveSettings({gen:{providerId:'x',model:'mock-small'}}); })""")
    phone.goto(APP); phone.wait_for_selector('.chat-item'); phone.click('.chat-item'); phone.wait_for_selector('#input')
    phone.fill('#input', '폰에서 한 첫 대화'); phone.click('#send'); idle(phone)

    # ---------- 폰: 로그인 → 새 계정 + 폰 기록 저장 ----------
    phone.goto(APP + '#/settings/data'); phone.wait_for_selector('#acct-login'); phone.click('#acct-login')
    login(phone, '여지', 'wrong')
    phone.wait_for_selector('.toast-error'); ok('짧은 비밀번호 거절', '6자' in phone.inner_text('.toast-error'))
    phone.fill('#ac-pass', 'pass1234'); phone.click('.modal-actions .btn.primary')
    phone.wait_for_selector('.toast-success', timeout=20000)
    ok('새 계정 + 폰 기록 저장', '저장' in phone.inner_text('.toast-success'))
    phone.wait_for_selector('#acct-logout')
    ok('로그인 상태 표시', '여지' in phone.inner_text('#acct-card'))

    # 서버에는 암호문만 (API 키가 그대로 보이지 않음)
    raw = phone.evaluate("""(async () => {
      const db = await import('/js/db.js'); const a = (await db.get('kv','account')).value;
      const h = { 'x-user': encodeURIComponent(a.user), 'x-auth': a.auth };
      const info = await (await fetch('/api/account', { headers: h })).json();
      const buf = new Uint8Array(await (await fetch('/api/account?snap=' + info.meta.snapId + '&part=0', { headers: h })).arrayBuffer());
      return { head: new TextDecoder().decode(buf.slice(0, 4)), hasKey: new TextDecoder('latin1').decode(buf).includes('phone-key-123') };
    })()""")
    ok('서버 저장 데이터는 암호화됨', raw['head'] == 'LMN1' and not raw['hasKey'], raw)

    # ---------- PC: 처음 화면에서 로그인 → 폰 기록 불러오기 ----------
    pc.goto(APP); pc.wait_for_selector('#ob-name')
    pc.click('.modal-actions >> text=다른 기기 기록 불러오기 (로그인)')
    login(pc, '여지', 'bad-password')
    pc.wait_for_selector('.toast-error', timeout=20000); ok('틀린 비밀번호 거절', '맞지 않' in pc.inner_text('.toast-error'))
    pc.fill('#ac-pass', 'pass1234'); pc.click('.modal-actions .btn.primary')
    pc.wait_for_timeout(1500); pc.wait_for_load_state(); pc.wait_for_selector('.chat-item', timeout=20000)
    ok('PC: 시작 화면 없이 바로 이어짐', pc.locator('#ob-name').count() == 0)
    ok('PC: 폰 기록 불러옴 (인물 이름)', S(pc, "db.getAll('personas').then(l => l.map(x => x.name))") == ['레인'])
    pc.click('.chat-item'); pc.wait_for_selector('.msg.user')
    ok('PC: 폰에서 한 대화 보임', '폰에서 한 첫 대화' in pc.inner_text('#msgs'))
    ok('PC: API 키도 옮겨짐', S(pc, "s.providers()[0] && s.providers()[0].apiKey") == 'phone-key-123')

    # ---------- PC에서 이어서 → 자동 저장 → 폰을 다시 열면 자동으로 불러옴 ----------
    pc.fill('#input', 'PC에서 이어서 한 말'); pc.click('#send'); idle(pc)
    pc.wait_for_function("JSON.parse(localStorage.getItem('lumina-sync-state')||'{}').dirty === false", timeout=30000)
    ok('PC: 바뀐 내용 자동 저장', True)
    phone.goto(APP + '#/'); phone.reload(); phone.wait_for_timeout(2500); phone.wait_for_selector('.chat-item', timeout=20000)
    phone.click('.chat-item'); phone.wait_for_selector('.msg.user')
    ok('폰: 다시 열면 PC 기록 자동으로 불러옴', 'PC에서 이어서 한 말' in phone.inner_text('#msgs'))

    # ---------- 두 기기에서 동시에 바뀜 → 어느 쪽을 남길지 선택 ----------
    S(phone, "db.getAll('chats').then(async l => { l[0].title = '폰에서 바꾼 제목'; await s.save('chats', l[0]); })")
    S(pc, "db.getAll('chats').then(async l => { l[0].title = 'PC에서 바꾼 제목'; await s.save('chats', l[0]); })")
    A(pc, "a.push()")
    pc.wait_for_function("JSON.parse(localStorage.getItem('lumina-sync-state')||'{}').dirty === false", timeout=20000)
    A(phone, "a.check({ startup: false })")
    phone.wait_for_selector('.choice', timeout=10000)
    ok('충돌: 어느 쪽을 남길지 물어봄', '두 기기 기록이 달라요' in phone.inner_text('.modal'))
    phone.click('.choice[data-v="local"]'); phone.wait_for_selector('.toast-success >> text=이 기기 기록을 저장', timeout=20000)
    pc.reload(); pc.wait_for_timeout(2500); pc.wait_for_selector('.chat-item', timeout=20000)
    ok('충돌: 고른 기기(폰) 기록이 남음', S(pc, "db.getAll('chats').then(l => l[0].title)") == '폰에서 바꾼 제목')

    # 실행 중 다른 기기 기록 → "나중에" 가능
    S(pc, "db.getAll('chats').then(async l => { l[0].title = 'PC 새 제목'; await s.save('chats', l[0]); })")
    A(pc, "a.push()"); pc.wait_for_timeout(1500)
    A(phone, "a.check({ startup: false })"); phone.wait_for_selector('.choice', timeout=10000)
    ok('새 기록 알림 (불러오기/덮어쓰기/나중에)', '다른 기기에서 새 기록' in phone.inner_text('.modal') and phone.locator('.modal-actions >> text=나중에').count() == 1)
    phone.click('.choice[data-v="cloud"]'); phone.wait_for_timeout(3000); phone.goto(APP + '#/'); phone.wait_for_selector('.chat-item', timeout=20000)
    ok('불러오기 선택 → PC 기록으로 바뀜', S(phone, "db.getAll('chats').then(l => l[0].title)") == 'PC 새 제목')

    # 로그아웃해도 기기 기록은 남음
    phone.goto(APP + '#/settings/data'); phone.wait_for_selector('#acct-logout'); phone.click('#acct-logout'); phone.wait_for_selector('#acct-login')
    ok('로그아웃 후에도 기록 유지', S(phone, "db.getAll('chats').then(l => l.length)") >= 1)

    ok('페이지 오류 없음', not errs, errs[:3])
    b.close()

passed = sum(1 for r in results if r[1])
print(f'\n결과: {passed}/{len(results)} 통과')
sys.exit(0 if passed == len(results) else 1)
