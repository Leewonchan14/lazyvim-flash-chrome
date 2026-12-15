# SPEC — 무거운 페이지에서 인덱서가 메인 스레드를 막는 문제 수정

## 문제 (볼트 기록 기준)

- 증상: LazyVim Flash 크롬 확장(v1.2.0)을 켠 브라우저에서 하치와레 메이트(`성예은.wonchan.kr`)가 먹통. 화면은 그려지지만 메인 스레드가 ~13.6초씩 계속 막히고 클릭·이동이 27~41초 걸린다.
- 원인: `src/indexer.js`의 `TextIndexer.rebuild()`가 글자(grapheme) 하나마다 `Range.getBoundingClientRect()`를 호출한다. 상한 `MAX_CHARS = 20000`. 무거운 페이지에서 1회 rebuild에 ~13.6초.
- `MutationObserver`(body subtree, childList/characterData)가 변화가 생길 때마다 120ms 뒤 `schedule()` → rebuild를 다시 예약한다. 성예은 페이지는 사이드바 목록이 ~40초에 40번 바뀌어 rebuild가 끝나자마자 또 시작된다.
- 개발 서버(HEAD `f9cbb60`, v1.2.0) 스크래치 벤치 실측: 28,000자짜리 800px 스크롤 컨테이너(뷰포트 안, 상단만 보임) + 40행 사이드바 목록 + 700ms마다 목록/상태 텍스트 mutation. `index.chars=5619`, 5초간 long task 10개, 합계 ~2550ms, 최대 ~370ms (rebuild마다 260~370ms).

## 목표

대형 DOM·장문 페이지에서도 인덱서의 rebuild와 자동 갱신이 메인 스레드를 수백 ms~수 초 막지 않게 한다.
**화면에 보이는 텍스트에 대한 인덱스 결과(라인/문자/rect/매치)는 기존과 동일해야 한다.**

## 요구사항

### R1. 가시 영역 밖 문자를 측정하지 않는다

- 현재는 `TreeWalker`가 통과시킨 요소 안의 텍스트 노드마다, 상한 20,000자까지 **모든 글자**의 rect를 `Range.getBoundingClientRect()`로 잰 뒤에야 bounds/clip과 겹치는지 본다.
- 바꿀 것:
  1. 텍스트 노드 단위 coarse culling — 노드 전체를 한 번의 Range rect로 재서, 인덱스 bounds(viewport ±25%)나 clip과 전혀 겹치지 않으면 그 노드의 글자는 **하나도** 재지 않는다.
  2. 경계를 걸치는 긴 텍스트 노드는 **보이는 글자 구간만** 잰다. 텍스트 노드 안에서 글자의 y는 offset 순서대로 단조 증가하므로, 이진 탐색으로 bounds/clip의 세로 범위에 겹치는 첫·마지막 grapheme offset을 찾아 그 구간만 글자별 측정한다.
  3. 판정은 **보수적으로**: 조금이라도 겹칠 수 있는 글자는 기존과 똑같이 포함한다(누락 금지, 포함 초과는 허용). 기존과 같은 bounds(±25%)·clip 규칙을 유지한다.
- `measured`/`MAX_CHARS` 상한은 "실제로 잰 글자 수" 기준으로 유지한다(상수 자체는 줄여도 되지만 가시 텍스트 결과가 달라지면 안 된다).

### R2. 같은 텍스트 노드는 다시 재지 않는다 (rebuild 간 캐시)

- 스크롤·mutation으로 rebuild가 반복돼도, **내용(`nodeValue`)과 문서 좌표 기준 레이아웃 박스가 그대로인 텍스트 노드**는 글자별 Range 측정을 반복하지 않고 캐시된 글자 rect를 재사용한다.
- 캐시는 문서 좌표(document coords) 기준으로 저장해 스크롤만으로는 무효화되지 않게 하고, 현재 viewport/bounds로 변환해 필터링한다. 캐시된 구간이 현재 보이는 구간을 덮지 못하면 그 노드만 그 구간을 다시 잰다.
- 텍스트가 바뀌었거나(characterData) 노드의 박스가 움직였으면(리스트 앞에 항목이 끼어드는 등) 그 노드는 다시 잰다. 캐시 키는 DOM 노드(WeakMap) 기준이라 메모리 누수가 없어야 한다.
- 캐시된 글자에도 현재 rebuild의 `lineHeight`·`blockKey`·`nodeInfo` 연결고리는 새로 채워야 한다(기존 `content.js`·`flash.js`가 쓰는 필드 모양 유지).

### R3. 자동 rebuild 스케줄링

- 현재 `schedule()`: 호출마다 `clearTimeout` 후 120ms + rAF → rebuild. mutation이 잦으면 매번 다시 돈다.
- 바꿀 것:
  1. `document.hidden`이면 자동 rebuild를 하지 않는다. `visibilitychange`로 visible이 되면 pending 상태를 반영해 한 번 예약한다.
  2. **throttle + trailing 보장**: mutation/scroll/resize가 burst로 와도 rebuild는 최소 간격을 두고 한 번만 돈다. 간격은 직전 rebuild 시간에 비례해 늘린다 — 예: `delay = clamp(2 × lastRebuildMs, 120ms, 3000ms)`. 직전 rebuild가 빨랐으면 120ms(기존과 동일 체감), 느렸으면 더 드물게.
  3. 연속 mutation이 계속돼도 마지막 mutation 뒤 반드시 한 번은 최신 상태로 rebuild된다(trailing). 타이머를 매 mutation마다 무한히 미루지 말 것 — `maxWait`(예: 1000ms) 또는 first-pending 기준 고정 타이머 + pending 재예약으로 구현.
  4. `setEnabled(false)`면 예약된 자동 rebuild를 모두 취소한다(기존 동작 유지). 사용자 키 입력·flash·스크롤 복원 등 `content.js`가 직접 호출하는 `indexer.rebuild()`는 **지연 없이 즉시** 수행돼야 한다(R1·R2로 빨라진다).
- 기존 테스트가 mutation 후 450ms를 기다렸다가 flash를 연다(`DYN-mutation-indexed`). 작은 fixture에서는 rebuild가 빨라 `lastRebuildMs`가 작으므로 120ms 간격이 유지돼야 한다(테스트를 깨지 말 것).

### R4. 계약·동작 불변

- `TextIndexer`의 공개 표면과 생성자 시그니처를 유지한다: `lines`, `chars`, `nodes`, `nodeLookup`, `root`, `enabled`, `rebuild()`, `start(onRebuild)`, `setRoot(el)`, `setEnabled(bool)`, `findChar(node, offset)`, `charAtOffset`, `getRangeRect(node, start, end)`, `TextIndexer.graphemes(text)`, `root.Indexer`, `root.indexerBounds`.
- `src/content.js`, `src/flash.js`, `src/offscreen.js`, `src/render.js` 등 다른 소스는 **수정 금지**. `src/indexer.js`만 소스 변경한다.
- 검색·커서·비주얼·자동 스크롤·오프스크린·IME·링크 힌트·모달 등 기존 기능이 그대로 동작해야 한다.

### R5. 범위

- 새 런타임 의존성 금지, `tests/package-lock.json` 변경 금지.
- 수정 허용 파일:
  - `src/indexer.js` (소스 변경은 여기만)
  - `tests/perf.mjs` (새 성능 테스트)
  - `tests/heavy-fixture.html` (필요하면 새로. 서버가 인라인 HTML을 써도 됨)
  - `tests/package.json` (`test:perf` 스크립트 추가 가능)
  - `README.md` (테스트 절에 성능 테스트 한 줄 추가 가능 — 기존 53/15/595 숫자는 그대로)
  - `VERIFY-indexer-perf.md` (새로 작성)
  - `SPEC-indexer-perf.md`는 읽기 전용(수정 금지)

## 성능 테스트 (`tests/perf.mjs`)

- 기존 `tests/e2e.mjs`처럼 실제 Chromium(`/home/ubuntu/.hermes/tools/chromium-1208/chrome-linux/chrome`)에 이 디렉터리를 `--load-extension`으로 싣고, 로컬 http 서버로 무거운 fixture 페이지를 연다(헤드리스 아님, `xvfb-run`).
- Fixture(스크래치 벤치와 동등 이상):
  - 28,000자 텍스트가 든 `height:800px; overflow:auto; white-space:pre-wrap` 컨테이너(뷰포트 안, 상단만 보임), 13px/18px 정도.
  - 고정 사이드바에 40행 목록, 700ms마다 목록 첫 항목 추가 + 상태 텍스트 변경(mutation).
  - main world에 `PerformanceObserver({entryTypes:['longtask']})`를 심어 boot 이후 구간의 long task를 수집.
- 절차: 페이지 로드 → 확장 boot(상태의 `index.chars > 0`) 대기 → 이후 **5초** 동안 long task 측정 → 상태 `index`·검색 스모크(가시 텍스트 예: `alpha`를 flash로 검색해 `matchCount ≥ 1`) 확인 → JSON 한 줄 출력.
- 실행: `cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs` (포트는 `PORT` 환경변수, 기본 8981 등 기존과 겹치지 않게).
- 종료 코드: 게이트 통과 시 0, 실패 시 1.
- **게이트(수정 후)**: 5초 구간 `longtaskMaxMs ≤ 120`, `longtaskTotalMs ≤ 500`, `indexChars > 0`, 가시 텍스트 검색 매치 ≥ 1.
- **baseline 기록**: 구현 전 HEAD 상태에서 같은 `perf.mjs`를 먼저 돌려 결과를 `VERIFY-indexer-perf.md`에 남긴다(예상: max ~300ms 이상, 합계 ~2500ms). 그 뒤 `src/indexer.js`를 수정하고 다시 돌려 before/after를 둘 다 기록한다.

## 수용 기준

A1. `for f in src/*.js; do node --check "$f" || exit 1; done` → exit 0.
A2. `cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs` → exit 0, 출력 JSON이 게이트(`longtaskMaxMs ≤ 120`, `longtaskTotalMs ≤ 500`, `indexChars > 0`, 매치 ≥ 1)를 만족. VERIFY에 before·after 출력 원문.
A3. 기존 스위트(worktree 루트에서):
  - `cd tests && PORT=8921 npm test` → **53/53**
  - `cd tests && PORT=8922 npm run test:features` → **15/15**
  - `cd tests && PORT=8923 npm run test:matrix` → **595/595**
  (실패 0, 스킵 0. 테스트를 약화·삭제·스킵하지 않는다.)
A4. `git diff --stat` → 추적 파일 변경은 허용 목록(`src/indexer.js`, `tests/perf.mjs`, `tests/heavy-fixture.html`, `tests/package.json`, `README.md`)만. `VERIFY-indexer-perf.md`는 untracked.
A5. `VERIFY-indexer-perf.md`에 A1–A4의 명령·실제 출력(요약 카운트 포함)·exit code를 그대로 기록. before/after 성능 수치와 `git diff --stat` 포함.

## 금지

- git 상태 변경 명령(commit, rebase, reset, checkout, stash, push) 금지. 커밋은 Hermes가 한다.
- `content.js` 등 다른 소스 수정, 테스트 약화/스킵, fixture를 게이트에 맞게 축소, 새 의존성 추가.
- `node_modules`는 이미 worktree에 복사돼 있다(`tests/node_modules`). `npm install` 금지.
- 검증용 서버·브라우저 프로세스를 남기지 말 것.

## 보고

(1) 바꾼 파일과 핵심 알고리즘 요약, (2) before/after 성능 수치와 A1–A5 결과, (3) 스펙과 다르게 한 부분이 있으면 이유.
