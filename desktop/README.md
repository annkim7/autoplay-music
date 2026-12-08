# Autoplay Jazz 데스크톱 앱 (`desktop/`)

Electron + React(TypeScript) 앱입니다. 기존 `jazz_settings.py`를 고치지 않고 사이드카로 감싸는 구조이며, 설계는 [ADR 목록](../docs/adr/README.md)과 [안전 규칙](../docs/desktop/safety-rules.md)에 있습니다. 지금은 **M1(골격)** 단계로, 빈 창만 뜹니다.

## 실행

```bash
cd desktop
nvm use          # Node 24 (.nvmrc)
npm ci
npm run dev      # 개발 창 (Electron 바이너리는 첫 실행 때 내려받음)
```

| 스크립트 | 하는 일 |
|---|---|
| `npm run dev` | electron-vite 개발 서버 + Electron 창 |
| `npm run build` | `out/`에 main·preload·renderer 빌드 |
| `npm run preview` | 빌드 결과(`out/`)로 창 실행. CSP가 켜진 상태로 확인할 때 |
| `npm run typecheck` | `tsc` (node용·web용 tsconfig 각각, strict) |
| `npm run lint` | ESLint (경고도 실패) |
| `npm test` | Vitest |

의존성 버전은 정확한 값으로 고정합니다(`.npmrc`의 `save-exact=true` + `package-lock.json`).

## 보안 기본값 (안전 규칙 S7·S23)

- BrowserWindow: `contextIsolation`·`sandbox` 켬, `nodeIntegration` 끔, `webSecurity` 켬 (`src/main/window.ts`, `test/window.test.ts`)
- 페이지 이동·새 창·`<webview>`·권한 요청은 모두 거부
- CSP(`src/shared/csp.ts`, ADR-0001 6절 원문): 빌드된 `index.html`에 meta 태그로 들어갑니다(주 경로). 개발 서버가 아닐 때는 응답 헤더로도 붙이지만, `file://`에서 이 훅이 불리는지는 아직 확인 전입니다(M4 E2E/M7). **개발 서버(`npm run dev`)에는 CSP가 없습니다**(HMR의 inline 프리앰블·웹소켓 때문). CSP 확인은 `npm run build && npm run preview`로 하고, DevTools 콘솔에 CSP 경고가 0건인지 봅니다
- IPC는 발신 프레임이 앱 페이지일 때만 응답합니다. preload는 `window.jazz.getVersion()` 하나만 노출합니다
- Electron Fuses 값은 `src/shared/fuses.ts`에 고정돼 있고, 바이너리에 적용하는 것은 패키징(M7)에서 합니다
- 자식 프로세스는 `src/main/proc.ts`의 `spawnChild()`로만 실행합니다(S7). 본문은 M2b에서 구현합니다. 자세한 내용은 아래 "S7 lint의 범위"
- 개발 실행의 `userData`는 `desktop/.dev-home/userData`로 분리됩니다(gitignore)

## S7 lint의 범위

**lint는 실수 방지, M2b의 스파이 테스트가 우회 방지입니다.** 정적 분석은 런타임에 만든 값이나 `eslint-disable`을 완전히 막지 못하므로, 본 방어선은 M2b의 `proc.test.ts › every spawn goes through spawnChild`(child_process를 스파이로 감싸 호출 출처 확인)입니다.

| 묶음 | 막는 것 | `proc.ts` |
|---|---|---|
| 자식 프로세스 | `child_process`·`node:child_process`의 정적·type·re-export·동적 `import()`·`require()`·`import = require()`·`process.getBuiltinModule()`, Electron `utilityProcess`(import, 멤버 접근, 구조 분해) | 허용 |
| 모듈 로딩 우회 | `createRequire`(`module`·`node:module`), `worker_threads`, `cluster`, 리터럴이 아닌 `import()`·`require()`·`getBuiltinModule()`, `process.binding`·`_linkedBinding`·`dlopen` | **적용** |

- `obj.name`과 `obj['name']`(계산된 멤버 접근)을 모두 잡습니다. 변수에 담은 간접 접근(`electron[k]`)은 못 잡습니다(M2b 스파이 테스트 몫).
- `src/`·`test/`·설정 파일에서 인라인 주석(`eslint-disable`, `/* eslint 규칙: "off" */`)으로 위 규칙을 끄면 테스트가 실패합니다. `test/lint.test.ts`가 `allowInlineConfig: false`로 실제 파일을 다시 lint합니다.
- `utilityProcess`는 막습니다(2026-12-07 승인, 현재 쓰는 곳 없음). 쓰게 되면 `proc.ts`에만 넣습니다.
- 규칙을 추가할 때는 어느 묶음인지 정하고(`eslint.config.mjs`의 `PROCESS_*`/`GENERAL_*`) lint 테스트 케이스를 같이 넣습니다.

## 테스트 env 격리 (S4)

안전 규칙 S4의 시점은 `M1(워크플로 grep·HOME 격리) · M2a(PATH 첫 항목 fakebin)`입니다(2026-12-07 승인).

- **M1:** `test/setup.ts`가 테스트마다 `HOME`을 임시 폴더로 바꾸고, `test/env.test.ts`가 이를 단언합니다. 워크플로에 실제 시스템 명령 이름이 없는지는 CI와 `workflows.test.ts`가 확인합니다.
- **M2a:** PATH 첫 항목이 `desktop/dev/fakebin`인지 단언합니다. `dev/fakebin`이 M2a 산출물이기 때문입니다.

개발 서버(`npm run dev`)에는 CSP가 없습니다(HMR). 확인은 `npm run build && npm run preview`로 합니다. 개발 서버 전용 완화 CSP는 **M3**에서 넣습니다(2026-12-07 승인).

## CI

`.github/workflows/desktop.yml`의 `desktop` job(macOS)이 typecheck·lint·test·build와 함께 아래를 확인합니다. 기존 `test.yml`은 그대로입니다.

- `legacy-unchanged`: 기존 파일이 v4.0(`d48489a`)과 같은지 (S2)
- 워크플로에 실제 시스템 명령 이름이 없는지 (S4)
- 트리거 `paths`: `desktop/**`, 워크플로, `docs/adr/**`(`test/csp.test.ts`가 ADR-0001 원문으로 CSP를 고정하므로), 레거시 파일과 `tests/**`. `test/workflows.test.ts`가 이 목록을 고정합니다

## 다음 마일스톤

- **M2a:** `desktop/python/sidecar.py`, `desktop/dev/fakebin`, `.dev-home` 준비 스크립트. 테스트 PATH 첫 항목이 fakebin인지 단언
- **M2b:** `SidecarManager`, `safety.ts`, `spawnChild()`·`envFor()` 구현
- 전체 계획은 [결정 기록과 마일스톤](../docs/desktop/decisions.md)
