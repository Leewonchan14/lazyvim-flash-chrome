# SPEC ROUND 2 — 가로로 잘린 한 줄(truncate) 텍스트 노드의 40초 멈춤 수정

ROUND 1(`SPEC-indexer-perf.md`)대로 `src/indexer.js`를 수정한 상태에서, **실제 성예은.wonchan.kr 페이지에서 여전히 35~41초 long task가 난다.** 원인을 특정했으니 이어서 고친다.

## 실측 진단 (Hermes, 2026-12-15)

- 실제 사이트 홈 DOM: 텍스트 노드 74개, 전체 70,668자. 그중 상위 3개가 매우 긴 **한 줄 truncate span**이다.
  - `<span class="flex-1 truncate">` — 부모 rect 152×20, `overflow: hidden`, 텍스트 노드 29,268자 · 16,147자 · 8,098자.
  - 이 노드 전체의 Range rect는 `left=24, right=279938` 처럼 폭이 28만 px(한 줄, nowrap)이고 부모가 152px로 자른다.
  - 이 노드에서 **글자 1개 Range.getBoundingClientRect 비용 ≈ 5.75ms** (측정). 20,000자 상한까지 재면 수십 초.
- ROUND 1 코드는 `fullyInVertical`(노드 전체 세로 범위가 bounds 안)이면 세로 이진 탐색을 건너뛰고 `lo..hi` 전체(최대 MAX_CHARS=20000)를 글자별로 잰다. truncate 노드는 세로로는 한 줄이라 `fullyInVertical=true`가 되어 **가로로 잘렸다는 사실을 못 보고 20,000자를 다 잰다** → 34초 long task.
- 실제 사이트에서 ROUND 1 확장으로 측정: 홈 페이지 idle 구간 long task 최대 40.8초, CPU 프로파일 self-time 34.3초가 `rangeRectWith`(`src/indexer.js`). 확장 OFF면 같은 페이지 long task 최대 172ms.
- 재현용 실제 DOM 특성: 단일 행, `white-space: nowrap; overflow: hidden; text-overflow: ellipsis`, 폭 152px, 내용 8,000~29,000자, 뷰포트 안. 이 노드에서 보이는 글자는 왼쪽 첫 ~20여 자뿐이다.

## 요구사항 (ROUND 2)

### R2-1. 한 줄(단일 라인) 텍스트 노드의 가로 가시 구간만 잰다

- 노드가 **한 줄**임을 확인하고(예: 노드 전체 Range에 `getClientRects()`를 한 번 호출해 rect가 1개이거나, `wholeDocRect.height <= lineHeightFor(...) * 1.5` 같은 보수적 판정), 그 줄이 인덱스 bounds ∩ clip의 **가로 범위**를 넘어가면 가로 방향으로도 보이는 글자 구간만 측정한다.
- 가로 범위: `xMin = max(bounds.left, clip.left)`, `xMax = min(bounds.right, clip.right)` (문서 좌표 기준; clip은 `clipRectFor(node.parentElement)`).
- LTR 한 줄에서는 글자 rect의 left/right가 offset 순서로 단조 증가하므로, 기존 세로 이진 탐색과 같은 요령(단일 글자 rect 캐시 `entry.rects`, null이면 ±이웃 탐색)으로 `lo`(rect.right ≥ xMin인 첫 글자)와 `hi`(rect.left ≤ xMax인 마지막 글자)를 찾는다. 판정은 **보수적으로**(경계에 걸친 글자는 포함).
- `direction`이 `rtl`이면 가로 단조 방향이 반대이므로 가로 이진 탐색을 적용하지 말고 기존(세로 window + MAX_CHARS 상한) 동작으로 둔다.
- 여러 줄 노드는 기존 세로 window 로직을 유지한다(가로 이진 탐색을 여러 줄 노드 전체에 적용하지 말 것 — 줄마다 x가 리셋된다).
- ROUND 1의 세로 window·캐시·스케줄링·MAX_CHARS 안전장치는 그대로 유지한다.
- 이 변경으로 truncate 노드에서 실제로 재는 글자 수는 보이는 ~수십 자 수준이어야 한다(예: 29,000자 → 100자 미만).

### R2-2. 성능 테스트에 truncate 시나리오 추가 (`tests/perf.mjs`)

- 기존 `/heavy` 시나리오(28,000자 pre-wrap 컨테이너 + 700ms mutation)는 그대로 두고, **`/truncate` 시나리오**를 추가한다:
  - 뷰포트 안에 폭 152px·높이 20px·`overflow:hidden; white-space:nowrap; text-overflow:ellipsis`인 span 3개를 둔다(부모 flex row 등). 내용은 각각 29,000자 / 16,000자 / 8,000자(예: `'alpha beta gamma ... '` 반복). 40행 사이드바 목록 + 700ms mutation은 동일하게 둔다.
  - 측정: boot(상태 `index.chars > 0`) 대기 후 5초 구간 long task. 게이트: `longtaskMaxMs ≤ 120`, `longtaskTotalMs ≤ 500`.
  - 기능 스모크: flash로 `alpha`를 검색했을 때 `matchCount ≥ 1`이고, **보이는 부분에 있는 매치 수가 oracle(가시 텍스트를 Range로 직접 세는 독립 계산, clip 포함)과 일치**해야 한다. truncate로 잘려 화면에 없는 글자가 매치로 잡히지 않아야 한다. oracle 계산은 페이지(main world)에서 `Range.getBoundingClientRect` + 5% bounds + 조상 overflow clip으로 셀 것 (fixture는 작은 노드 수라 oracle 비용은 문제없음; oracle에서 큰 range 호출을 피하려면 가시 영역 텍스트에 대해서만 세면 된다).
  - 스크립트는 두 시나리오 결과를 모두 JSON으로 출력하고 둘 다 통과해야 exit 0. **현재(ROUND 1) 코드에서 `/truncate`가 수십 초 long task로 FAIL**하는 것을 먼저 확인해 `VERIFY-indexer-perf.md`에 기록한 뒤 고친다. (필요하면 truncate 시나리오만 timeout을 넉넉히 둔다.)
  - `truncate` 시나리오의 `index.chars`도 출력해 가로 culling이 됐는지 보이게 한다(수백 자 이하 기대).

### R2-3. 수정 범위

- 소스 변경: `src/indexer.js`만.
- 테스트/문서: `tests/perf.mjs`, `VERIFY-indexer-perf.md`(ROUND 2 섹션 추가), `README.md`(선택).
- 다른 소스(`content.js` 등)와 기존 테스트 수정 금지. 새 의존성 금지.

## 수용 기준 (ROUND 2)

B1. `for f in src/*.js; do node --check "$f" || exit 1; done` → exit 0.
B2. `cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs` → exit 0. `/heavy`와 `/truncate` 둘 다 게이트 통과(각각 max ≤ 120ms, total ≤ 500ms, 매치 oracle 일치).
B3. 기존 스위트: `PORT=8941 npm test` 53/53, `PORT=8942 npm run test:features` 15/15, `PORT=8943 npm run test:matrix` 595/595 (실패 0, 스킵 0).
B4. `git diff --stat` → 허용 파일만.
B5. `VERIFY-indexer-perf.md`에 ROUND 2 before(truncate FAIL/수십 초)/after(통과) 출력 원문과 B1–B3 결과를 기록.

## 금지

- git 상태 변경 명령 금지(커밋은 Hermes).
- 기존 `/heavy` 게이트 완화, 테스트 스킵, fixture를 실제보다 작게 만들기 금지.
- 검증용 서버/브라우저 프로세스 잔류 금지.
