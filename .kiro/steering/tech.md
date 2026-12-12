# Tech Stack

- Build tool: Vite 8 with `@vitejs/plugin-react` and `@tailwindcss/vite` (config in `vite.config.ts`)
- UI: React 19 (function components, hooks), Tailwind CSS v4 (`@import "tailwindcss"` + `@theme` in `src/index.css`, no `tailwind.config.js`)
- Routing: `react-router-dom` 7 Data Router (`createBrowserRouter`, `ScrollRestoration`, `handle.title`). 정의된 경로는 `caseSensitive: true`라서 `/Archetype`은 NotFound이고, 끝 슬래시만 다른 `/archetype/`은 같은 페이지로 연결된다
- Animation: `motion` (Framer Motion의 현재 패키지명), `motion/react`에서만 임포트. `App.tsx`의 `MotionConfig reducedMotion="user"`
- Language: TypeScript 6, ES modules (`"type": "module"`)
- Lint: ESLint 10 flat config (`eslint.config.js`) with typescript-eslint, react-hooks, react-refresh
- Test: `vitest` + `jsdom` + `@testing-library/react`, `jest-dom`, `user-event` (모두 devDependencies, `fast-check`는 쓰지 않고 전수 테스트)
- Package manager: npm (`package-lock.json`)
- 상태 라이브러리와 UI 라이브러리는 설치하지 않는다. 런타임 상태는 모바일 메뉴 열림 여부 하나뿐이다.

## Commands

- `npm run dev`: start dev server with HMR (run manually, it blocks)
- `npm run build`: type-check (`tsc -b`) then `vite build` into `dist/`
- `npm run lint`: run ESLint on the repo
- `npm run test`: `vitest --run`
- `npm run preview`: serve the production build

## 디자인 토큰 (`src/index.css`의 `@theme`)

색상 토큰은 **정확히 5개**이며 `src/data/theme.ts`의 `THEME_COLORS`와 같은 값이어야 한다 (`theme.test.ts`가 확인).

| 토큰 | 값 | 역할 |
|---|---|---|
| `deep-navy` | `#0B1026` | 페이지 배경 |
| `dark-purple` | `#2A1B4D` | 카드와 주요 면 |
| `gold` | `#D4AF37` | 강조, 얇은 장식, 일러스트 포인트, 주요 버튼 면 |
| `ivory` | `#F5EFE0` | 제목, 강조 본문 |
| `ivory-muted` | `#C9C2D9` | 본문, 번호, 보조 정보 |

색상 역할은 4종(Deep Navy, Dark Purple, Gold, Ivory 계열)이다. 투명도와 `color-mix`는 이 토큰만 기반으로 쓰고 새 HEX 색을 추가하지 않는다. 그림자는 색상 토큰이 아닌 중립 검정 투명도(`rgba(0,0,0,…)`)를 쓴다.

### 글꼴 (외부 웹폰트와 CDN 없음, 시스템 글꼴 fallback만 사용)

| 토큰 | 용도 | 스택 (앞에서부터 사용 가능한 첫 글꼴) |
|---|---|---|
| `--font-sans` | 본문, 버튼, 작은 정보 | Pretendard (Variable), Noto Sans KR/CJK KR, Apple SD Gothic Neo, Malgun Gothic, Nanum Gothic, `system-ui`, `sans-serif` |
| `--font-display` | 한글 제목, 소개 문장 | 라틴은 Cormorant Garamond, Palatino Linotype, Book Antiqua, Palatino. 한글은 Noto Serif KR/CJK KR, Source Han Serif K, Nanum Myeongjo, AppleMyungjo, Batang. 마지막은 `serif` |
| `--font-logo` | ARCANA 로고, 로마 숫자 | Cormorant Garamond, Cormorant, Garamond, EB Garamond, Palatino Linotype, Book Antiqua, Palatino, Didot, Georgia, `serif` |

- 각 스택은 일반 계열(`serif` 또는 `sans-serif`)로 끝나 대체 글꼴이 보장된다. `typography.test.ts`가 확인한다.
- 사용자 기기에 Cormorant Garamond가 없으면 Palatino나 Georgia로, 한글 명조가 없으면 Batang으로 대체된다.
- 위계: 제목은 `font-display` 굵게(700) + 자간 -0.02~-0.025em, 본문은 `font-sans` 보통 굵기 + 행간 1.75~1.8, 링크와 버튼은 14px 굵게 + 자간 0.02em, 보조 정보는 13px 안팎.

### 글자 색 역할

제목 Ivory, 제목 속 핵심 단어와 중요한 숫자 Gold, 번호와 보조 정보 Ivory Muted, 본문 Ivory Muted(강조어 Ivory). 문장 속 부분 강조는 `src/lib/emphasize.tsx`의 `emphasize()`로 하며 글자 내용은 바꾸지 않는다.
작은 글자에도 Gold를 쓸 수 있다. 실측 대비가 Gold/Deep Navy 8.95:1, Gold/Dark Purple 7.33:1로 AA(4.5:1)를 넘기 때문이다 (`colorPairs.ts`, `contrast.test.ts`).

## TypeScript rules (`tsconfig.app.json`)

- `verbatimModuleSyntax`: use `import type { X }` for type-only imports.
- `erasableSyntaxOnly`: no `enum`, `namespace`, or constructor parameter properties. Use union types and `as const` objects.
- `noUnusedLocals` and `noUnusedParameters` are on.
- Bundler module resolution: import assets directly (e.g. `import img from './assets/x.png'`).

## Code style

- Style in existing code: single quotes, no semicolons, 2-space indent.
- Named function components. One default-exported component per file (작은 내부 보조 컴포넌트는 같은 파일에 둘 수 있다).
- Follow the react-hooks and react-refresh lint rules. Keep non-component exports out of component files (순수 함수는 `src/lib/`에 둔다).
- Static files in `public/` are referenced by absolute path (e.g. `/favicon.svg`).
- 변경 후에는 `npm run test`, `npm run lint`, `npm run build`를 모두 실행한다.
