# LazyVim Flash

<p align="center"><img src="icons/icon128.png" width="96" height="96" alt="LazyVim Flash icon"></p>

Chrome MV3 확장 프로그램으로, 일반 웹 페이지에서 Vim 방식으로 텍스트 커서를 이동하고 `s` 또는 `/` 플래시 힌트로 보이는 텍스트를 빠르게 찾습니다. 빌드 단계는 없으며, UI와 링크 힌트에는 로컬에 포함된 MIT 라이선스 라이브러리(Preact, htm, tabbable)를 사용합니다.

## 스크린샷

![flash hints](docs/flash-hints.png)
![link hints](docs/link-hints.png)
![help overlay](docs/help.png)
![jump list](docs/jumps.png)
![modal flash](docs/modal.png)

## 설치

1. Chrome에서 `chrome://extensions`를 열고 개발자 모드를 켭니다.
2. **압축해제된 확장 프로그램을 로드합니다**를 선택한 뒤 이 디렉터리를 지정합니다.
3. 파일 URL에서 사용하려면 확장 프로그램 세부정보에서 **파일 URL에 대한 액세스 허용**을 켭니다.
4. 확장 프로그램 팝업의 스위치로 전체 페이지의 동작을 켜거나 끕니다. 설정은 Chrome 동기화 저장소에 저장됩니다. 페이지 어디서든 **`Alt+Shift+L`** (Mac은 `⌥⇧L`)로 즉시 전체 모드를 켜고 끌 수 있으며, `chrome://extensions/shortcuts`에서 단축키를 바꿀 수 있습니다. 팝업의 **Options**에서 힌트 크기·키맵·설정 내보내기/가져오기를 변경할 수 있습니다.

## 키맵

| 키 | 동작 |
| --- | --- |
| `h` / `j` / `k` / `l` | 문자 이동 및 시각적 줄 이동; 이동 횟수(`3j`) 지원 |
| `w` / `b` / `e` / `ge` · `W` / `B` / `E` / `gE` | 단어 / WORD 이동 |
| `0` / `^` / `$` / `g_` | 줄 시작, 첫 비공백, 줄 끝 |
| `gg` / `G` / `{n}gg` / `{n}G` · `H` / `M` / `L` | 인덱스 줄 및 뷰포트 줄 이동 |
| `Ctrl+d` / `Ctrl+u` / `Ctrl+f` / `Ctrl+b` / `Ctrl+e` / `Ctrl+y` | 반 페이지, 전체 페이지, 한 줄 스크롤 — **커서가 있는 내부 스크롤 컨테이너를 우선** |
| `zz` / `zt` / `zb` | 커서 줄을 가운데 / 위 / 아래로 배치 |
| `f` / `F` / `t` / `T` · `;` / `,` | 현재 줄 문자 찾기 및 반복 |
| `%` · `{` / `}` · `(` / `)` | 괄호, 블록, 문장 이동 |
| `*` / `#` · `n` / `N` | 단어 검색 및 검색 반복 |
| `ma` · `'a` · `` `a `` | 마크 설정 및 이동 |
| `Ctrl+o` / `Ctrl+i` · `gJ` | 점프 이동; 목록 패널을 표시/고정합니다. |
| `v` / `V` / `o` / `y` / `Y` | 문자/줄 비주얼 선택, 앵커 교환, 복사 |
| `s` 또는 `/` · 검색어 · 힌트 문자 | 플래시 점프; 한글 IME 조합 입력, 두벌식 자모(`gks→한`), 초성(`gr→한글`) 지원. 화면에 없으면 가장 가까운 화면 밖 매치로 스크롤 |
| `g f` / `g F` | 링크·버튼·입력 힌트; 현재 탭 / 새 탭에서 열기. 빈 텍스트 필드는 힌트를 placeholder로 표시합니다. `Esc` 취소 |
| `?` | 현재 모드와 전체 키맵 도움말; `Esc` 또는 `?`로 닫기, Options 열기 |
| `Alt+Shift+L` (Mac `⌥⇧L`) | LazyVim 모드 전체 켜기/끄기 — 팝업 스위치와 동기화, `chrome://extensions/shortcuts`에서 변경 |
| `Alt+F` (Mac `⌥F`) | 꺼져 있으면 켜고 바로 플래시 검색 시작 — 입력 필드에서는 `ƒ` 입력 유지 |
| 플래시의 `Enter` / `Backspace` / `Esc` | 가까운 일치 항목 선택 / 검색어 수정 / 취소 |
| `Enter` (normal/visual) | 커서 위치를 클릭합니다. |
| `gi` / `gI` · `Esc` | 첫/마지막 입력 요소에 포커스; `Esc`는 IME 싱크로 복귀합니다. |
| 방향키 · `Home` / `End` · `Backspace` · `Space` | Vim 이동 및 페이지 스크롤 |

일반 모드 커서는 페이지 텍스트에서 마우스로 클릭해 이동할 수도 있습니다. `Enter`는 일반/비주얼 모드에서 커서 위치를 클릭하고, `gi` / `gI`는 첫/마지막 입력 요소에 포커스를 둡니다. Escape로 입력 요소에서 빠져나오면 IME 싱크로 돌아갑니다. 입력 필드나 편집 가능한 영역에 포커스가 있으면 키 입력을 가로채지 않습니다. **사이트·브라우저 단축키(`Cmd/Ctrl+K`, `Ctrl+Shift+P`, `Alt+K` 등)는 IME 싱크가 포커스여도 페이지로 전달됩니다.** 확장이 의도적으로 소유한 `Ctrl+d/u/f/b/e/y/o/i`만 가로챕니다. 한/영 입력기는 플래시 외부에서도 확장 프로그램이 활성화된 동안 동작합니다. 모달(`dialog`/`aria-modal`) 안에서도 커서·플래시가 동작하며, 모달이 열리면 포커스가 IME 싱크로 이동합니다. 한글 모드에서 `s`로 진입할 때 조합 중이던 자모(`ㄴ` 등)는 버려집니다. 플래시 힌트 라벨은 flash.nvim 기본의 **손에 잘 맞는 홈로우 우선** 순서(`asdfghjklqwertyuiopzxcvbnm` + 대문자)를 쓰고, **단어 시작 앵커가 아니라 실제 매치 위치에서 커서까지의 거리순**으로 배정됩니다. 검색어를 이어붙일 수 있는 문자는 라벨에서 제외됩니다. `?` 도움말은 현재 모드를 보여 주고, `g f`/`g F` 링크 힌트와 Options를 안내합니다.

## 한글 검색

플래시 검색은 한글을 두벌식 키 열과 초성으로도 매치합니다.

| 입력 | 매치 |
|---|---|
| `gks` | `한` |
| `gksrmf` | `한글` |
| `gr` | `한글` (초성 ㅎ+ㄱ) |
| `grd` | `한국어` |
| `r` | `가`, `값` (ㄱ) |
| `q` | `밥` (ㅂ) |

- 조합된 한글(`한글`)은 literal 검색으로 그대로 동작하고, 같은 글자를 자모 키 열로도 매치합니다.
- `g` 다음에 이어질 수 있는 `k`(전체 키)와 `r`(초성)은 라벨에서 제외되어, `g → gk → gks`와 `g → gr` 확장이 라벨 점프에 먹히지 않습니다.
- 라틴 검색어가 화면에서 literal로 매치되면 자모 매칭을 꺼, 기존 라틴 flash 결과와 라벨이 바뀌지 않습니다.
- `ㅎㄱ`처럼 호환 자모로 입력해도 초성 키 열로 정규화됩니다.

## ON/OFF 표시

툴바 배지가 `ON`(초록) 또는 `OFF`(회색)으로 현재 상태를 항상 보여 줍니다. 페이지 오른쪽 아래에도 `LazyVim ON` / `LazyVim OFF` 상태 배지가 흐리게 남아 있어 오버레이가 꺼져 있어도 현재 상태를 확인할 수 있으며, 토글 순간의 토스트는 그대로 밝은 확인 표시입니다. `Alt+Shift+L`(Mac `⌥⇧L`)로 토글하면 오버레이가 꺼져 있어도 페이지에 `LazyVim mode ON` / `LazyVim mode OFF` 토스트가 약 2.6초 표시됩니다. `Alt+F`(Mac `⌥F`)는 모드가 꺼져 있으면 켜고 바로 플래시 검색을 시작합니다.

## 제한 사항

- 페이지는 읽기 전용입니다. 삽입 모드, 편집 연산자(`d`, `c`, `x`, `p`, `dd`, `ciw`, `gcc` 등), 매크로, 실행 취소, Ex 명령은 지원하지 않습니다.
- 블록 비주얼(`Ctrl+v`), `S`(Treesitter flash), `gv`(마지막 선택)는 없습니다. `?`는 역방향 검색이 아니라 도움말입니다.
- 링크 힌트는 현재 뷰포트의 요소만 대상으로 하고, iframe 내부는 처리하지 않습니다.
- 화면 밖 flash는 가장 가까운 매치로 한 번 스크롤한 뒤 뷰포트 인덱스로 다시 동작합니다. 페이지 전체를 상시 인덱싱하지는 않습니다.
- Caps Lock이 켜져 있으면 영어 `s`가 `S`로 들어와 플래시 진입이 아니라 Vim `S`(미지원)로 처리됩니다. 한/영 키와는 무관합니다.
- iframe과 다른 요소의 닫힌 Shadow DOM은 검색하지 않습니다. 프레임은 최상위 문서만 처리합니다.
- 커서는 페이지 이동 뒤에 보존되지 않습니다.
- 네이티브 `<dialog>`는 최상위 레이어에 맞춰 오버레이를 옮기지만, 페이지 고유 transform/overflow 조합에 따라 위치가 어긋날 수 있습니다.
- Google Docs나 Figma처럼 모든 키 입력을 먼저 가로채는 사이트와 충돌할 수 있습니다. 이때 팝업에서 확장 프로그램을 끄십시오.
- 인덱스는 뷰포트 주변 텍스트 최대 20,000자를 사용합니다. 화면 밖 매치는 fallback으로 한 번 찾아 스크롤하지만, 페이지 전체를 항상 탐색하지는 않습니다.

## 개발 · E2E 테스트

빌드 단계가 없습니다. 테스트는 실제 Chromium에 이 디렉터리를 `--load-extension`으로 싣고 Playwright가 진짜 키 입력을 보냅니다.

릴리즈 zip은 저장소 루트에서 다음과 같이 만듭니다(결정적 엔트리 순서, `.sha256` 동봉).

```sh
python3 scripts/build-release-zip.py . dist/lazyvim-flash-chrome.zip --top lazyvim-flash
```

```sh
cd tests
npm install
npm test                # 53 E2E checks
npm run test:features   # 15 offscreen/link/help/options/Korean checks
npm run test:matrix     # 595-case matrix
npm run test:perf       # heavy-page indexer perf gate (long tasks on 28k-char / truncate fixtures)
```

- 픽스처: `tests/fixture.html` · 스크린샷: `tests/artifacts/` · 다른 Chromium 경로는 `CHROME_PATH=`로 지정.
- **595-case matrix**: shortcuts 141, motions 188, flash 136, scroll 31, modal 19, input 16, shadow/iframe 7, IME 57 — 전부 통과. 결과 `tests/artifacts/matrix-results.json`.
- 디버그 상태: `<lazyvim-flash-host data-vimflash-state="…">`가 모드·커서·플래시 힌트·선택 영역을 JSON으로 노출합니다.
- 한/영 실기 테스트: [`docs/ime-testing.md`](docs/ime-testing.md) — 수동 체크리스트, Windows PowerShell(`VK_HANGUL`), Linux IBus, CDP 조합 매트릭스.
