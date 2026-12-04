# 한/영(IME) 실기 테스트

이 문서는 확장 프로그램이 **실제 OS 입력기**와 함께 동작하는지 확인하는 방법을 정리합니다.
자동 E2E(`tests/e2e.mjs`)는 CDP로 조합(composition) 이벤트를 주입하지만, **한/영 전환 키 자체**는
OS가 처리하므로 헤드리스 Linux에서는 물리 키를 재현할 수 없습니다.

## 1. 수동 테스트 (가장 확실, 5분)

준비: Chrome에 `lazyvim-flash`를 압축해제 로드하고, 한국어 IME(Windows: Microsoft 입력기,
macOS: 두벌식)를 설치합니다.

1. 한국어 위키백과처럼 **한글 텍스트와 입력창이 있는 페이지**를 엽니다.
2. 입력창이 아닌 본문을 클릭한 뒤 `Esc`를 눌러 normal 모드로 돌아갑니다.
   - DevTools 콘솔에서 싱크 포커스 확인:
     ```js
     document.getElementById('lazyvim-flash-host').shadowRoot.activeElement.id
     // => "flash-input"
     ```
3. **한/영 키를 누릅니다** (Windows: 한/영 또는 Right Alt, macOS: 설정에 따라 Caps Lock/Control+Space).
   - Windows 작업 표시줄의 `한`/`A` 표시가 바뀌어야 합니다. 이때 페이지 본문에 포커스가 있어도
     전환이 되어야 하며, 이것이 예전에 깨졌던 지점입니다.
4. 한글 상태에서 `s`를 누릅니다.
   - 플래시 pill의 쿼리가 **빈 문자열**이어야 합니다. `ㄴ`이 남아 있으면 실패입니다.
   - 상태 확인:
     ```js
     JSON.parse(document.getElementById('lazyvim-flash-host').dataset.vimflashState).flash.query
     // => ""
     ```
5. `플래시`를 타이핑합니다. 쿼리가 `플` → `플래` → `플래시`로 갱신되고, 화면의 `플래시` 두 곳에
   힌트가 떠야 합니다. 힌트 라벨을 누르면 커서가 그 단어로 점프합니다.
6. `Esc`로 normal 모드로 돌아온 뒤 **다시 한/영 키**를 누릅니다.
   - 작업 표시줄 표시가 다시 바뀌어야 합니다.
7. `s` → `Esc`를 반복해 재진입 시 쿼리가 비어 있는지 확인합니다.
8. 사이트의 모달(예: `wonchan.kr/s25`의 알림/파일 모달)을 엽니다.
   - 모달이 열리면 IME 싱크로 포커스가 가고, `s` → `모달 텍스트` 타이핑 → 힌트가 모달 안에 떠야 합니다.
   - 모달 입력창을 클릭한 뒤 `Esc`를 누르면 싱크로 돌아와 다시 한/영 전환이 되어야 합니다.
9. 페이지의 실제 입력창에 한글을 입력해 봅니다. 확장이 키를 가로채지 않고 정상 조합되어야 합니다.

### 실패 시 수집할 것

- OS/Chrome 버전, 입력기 종류(Windows Microsoft 입력기 / macOS 두벌식 / Linux IBus Hangul).
- `dataset.vimflashState`의 `flash.query`, `flash.composing`, `mode`.
- `shadowRoot.activeElement.id`.
- Console/Extensions 오류, 재현 순서(특히 `s` 진입 직전에 조합 중이었는지).

## 2. Windows 자동 테스트 (실제 OS 한/영 키)

PowerShell로 `VK_HANGUL`(0x15)을 보내고, 키보드 레이아웃이 실제로 바뀌는지 확인합니다.
Chrome은 원격 디버깅 포트로 띄우고 Playwright가 CDP로 붙습니다.

```powershell
# 1) 확장이 설치된 전용 프로필로 Chrome 실행 (Chrome 136+는 user-data-dir 필수)
& "C:\Program Files\Google\Chrome\Application\chrome.exe" `
  --remote-debugging-port=9222 `
  --user-data-dir="$env:USERPROFILE\chrome-ime-profile"
# chrome://extensions 에서 lazyvim-flash를 압축해제 로드해 둡니다.

# 2) Chrome을 앞으로 가져온 뒤 한/영 키 전송 + 포그라운드 스레드의 레이아웃 확인
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ImeKey {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, IntPtr processId);
  [DllImport("user32.dll")] public static extern IntPtr GetKeyboardLayout(uint idThread);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@
$wshell = New-Object -ComObject WScript.Shell
$wshell.AppActivate('Chrome') | Out-Null
Start-Sleep -Milliseconds 300
$tid = [ImeKey]::GetWindowThreadProcessId([ImeKey]::GetForegroundWindow(), [IntPtr]::Zero)
$before = [ImeKey]::GetKeyboardLayout($tid)
[ImeKey]::keybd_event(0x15, 0, 0, [UIntPtr]::Zero)   # VK_HANGUL
[ImeKey]::keybd_event(0x15, 0, 2, [UIntPtr]::Zero)   # key up
Start-Sleep -Milliseconds 300
$after = [ImeKey]::GetKeyboardLayout($tid)
"{0:X4} -> {1:X4}" -f $before.ToInt64(), $after.ToInt64()
# 0412(한국어) ↔ 0409(영어)로 바뀌면 레이아웃 전환 성공.
# 단, Microsoft 입력기의 한/영은 레이아웃 ID가 0412로 유지된 채 한/A만 바뀔 수 있으므로,
# 실제 판정은 아래처럼 실제 타이핑 결과(ㄴ/플래시 vs s/vmffotl)로 한다.
```

```js
// Playwright (Chrome에 CDP로 연결)
import { chromium } from 'playwright-core';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.bringToFront();
await page.goto('https://ko.wikipedia.org/wiki/한글');
await page.waitForTimeout(1000);
const state = () => page.evaluate(() =>
  JSON.parse(document.getElementById('lazyvim-flash-host').dataset.vimflashState));
console.log(await state()); // mode: "normal", sink 포커스
await page.keyboard.press('s');
await page.waitForTimeout(300);
console.log((await state()).flash.query); // "" 여야 함
```

> Playwright의 `keyboard.press`는 렌더러에 직접 키를 보내므로 OS IME 조합을 거치지 않습니다.
> **전환 키는 PowerShell로**, 조합 타이핑은 수동 테스트나 CDP `Input.imeSetComposition`으로 확인하세요.

## 3. Linux에서 실제 IBus 한글 입력기로 테스트

```sh
sudo apt install -y ibus ibus-hangul xdotool fonts-noto-cjk
export DISPLAY=:99
Xvfb :99 -screen 0 1400x900x24 &
export GTK_IM_MODULE=ibus XMODIFIERS=@im=ibus QT_IM_MODIFIER=ibus
ibus-daemon -drx
ibus engine hangul

# Chrome을 띄우고 확장을 로드한 뒤, 페이지에 포커스를 두고:
xdotool key ctrl+space     # IBus 기본 전환 키 (설정에 따라 Shift+Space 등)
ibus engine                # "hangul" / "xkb:us::eng" 확인
```

이 방식은 "OS 전환 → 조합 → 확장 쿼리" 전 구간을 실제 입력기로 검증합니다. IBus의 전환 키는
`gsettings get org.freedesktop.ibus.general.hotkey triggers`로 확인할 수 있습니다.

## 4. CDP 조합 회귀 테스트 (CI에서 도는 것)

```js
const cdp = await context.newCDPSession(page);
await cdp.send('Input.imeSetComposition', {
  text: '플', selectionStart: 1, selectionEnd: 1,
});
await cdp.send('Input.imeSetComposition', {
  text: '플래', selectionStart: 2, selectionEnd: 2,
});
await cdp.send('Input.insertText', { text: '플래시' });
```

`tests/e2e.mjs`의 T35가 아래를 검증합니다.

- 한글 조합 중 `s` 진입 → 조합이 커밋되어도 쿼리가 `""` (진입 자모 `ㄴ` 폐기)
- 플래시 안에서 고립 자모(`ㄴ`) 커밋 → 쿼리에서 제거
- `플` → `플래` → `플래시` 실시간 갱신, `플래시` 2매치
- 조합 중 `Esc` → 잔여물 없이 종료, 재진입 시 빈 쿼리
- `HangulMode`/`Process`/`Lang1`/`AltRight` 키를 확장이 `preventDefault`하지 않고 싱크 포커스 유지
- normal 모드에서 조합된 자모가 남지 않고 vim 키가 계속 동작

## 5. 통과 기준

- [ ] normal/visual 모드에서 본문에 포커스가 있어도 한/영 키가 OS 표시와 함께 전환된다.
- [ ] 한글 상태에서 `s` 진입 시 쿼리가 `""`이고 `ㄴ`이 없다.
- [ ] `플래시` 조합이 실시간으로 쿼리에 반영되고 힌트가 2개 뜬다.
- [ ] `Esc` 후 재진입 시 쿼리가 비어 있고, 다시 한/영 전환이 된다.
- [ ] 모달 안에서도 `s` → 힌트 → 점프가 되고, 모달 입력창 `Esc` 후 전환이 된다.
- [ ] 페이지 입력창의 한글 입력과 페이지 텍스트가 깨지지 않는다.

## 6. 실제 Windows 검증 기록 (2026-12-04)

Windows 11 26200 · Microsoft 입력기(`ko`, `0412`) · Chrome for Testing 145(Playwright Chromium
1255) · 사용자 콘솔 세션(session 1)에서 실제 `VK_HANGUL` 키로 검증했다.

- 실제 Han/Eng 키로 A 런은 **한국어**, B 런은 **영어**로 전환됐다.
- 한국어 런: 실제 키 `ㅍ(V) ㅡ(M) ㄹ(F) ㄹ(F) ㅐ(O) ㅅ(T) ㅣ(L)` → `플래시`,
  `matchCount 2`, 힌트 2개. 플래시 진입 쿼리는 `""` (진입 `ㄴ` 없음).
- 영어 런: 같은 실제 키 → `VMFFOTL`(Caps Lock ON), `matchCount 0`. 진입 쿼리는 `""`.
- 두 런 모두 IME 싱크(`#flash-input`)가 포커스를 유지했고 pageerror는 0이었다.
- `GetKeyboardLayout`은 두 런 모두 `0x04120412`였다. **Microsoft 입력기의 한/영은 레이아웃 ID를
  바꾸지 않는다.** 전환 판정은 레이아웃 ID가 아니라 실제 조합 결과(`플래시` vs `VMFFOTL`)로 해야 한다.
- Caps Lock이 켜져 있으면 영어 물리 `s`는 `S`로 들어간다. 이 확장은 Vim `S`(substitute)를 지원하지
  않으므로 플래시 진입이 아니다. 위 테스트는 Caps Lock과 무관한 Playwright `s`로 진입하고,
  한/영 전환과 조합은 실제 키로 검증했다. Caps Lock을 끄면 물리 `s`도 플래시로 들어간다.
- 2-set에서 `플래시`는 **ㄹ 두 번**이다: `ㅍ(V) ㅡ(M) ㄹ(F) ㄹ(F) ㅐ(O) ㅅ(T) ㅣ(L)`.
  한 번만 보내면 `프래시`가 되어 매치가 0이다.
- 이 검증에서 실제 OS 조합이 `Escape` 뒤에도 남아 다음 `s`를 `isComposing`으로 삼키는 문제를
  발견했고, 확장은 flash 진입/종료 시 `blur()` + `focus()`로 조합을 취소하도록 수정했다.

