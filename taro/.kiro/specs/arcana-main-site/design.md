# Design Document

## Overview

ARCANA 메인 사이트는 기존 React 19 + TypeScript + Vite 8 프로젝트 위에 React Router, `motion`(Framer Motion의 현재 패키지명), Tailwind CSS v4를 추가해 만든 정적 프런트엔드이다. 이번 범위는 로고·내비게이션, 서비스 소개(히어로), 4개 기능 진입 카드, 5개 라우트와 NotFound, 기능 준비 중 화면(Placeholder)이다. 서버, 백엔드, 실제 AI 기능은 만들지 않는다.

디자인 방향은 **다크 판타지 타로**다. Deep Navy 배경 위에 Dark Purple 면, 얇은 Gold 장식, Ivory 계열 글자를 쓰되, 흔한 AI 생성 랜딩 페이지처럼 보이지 않도록 장식을 기능과 역할에 맞게 절제하고 네 카드의 구성을 서로 다르게 한다.

### 핵심 설계 결정 요약

| # | 결정 | 대안 | 선택 근거 |
|---|------|------|-----------|
| D1 | `createBrowserRouter` + `RouterProvider` (Data Router) | `BrowserRouter` | `ScrollRestoration`, `handle`(페이지 제목), `errorElement`을 쓸 수 있다. 테스트에서는 `createMemoryRouter`로 같은 라우트 표를 재사용한다. |
| D2 | 라우트 lazy 로딩 사용 안 함 | `React.lazy`, 라우트 `lazy` | 페이지가 모두 얇은 정적 컴포넌트라 번들 분리 이득이 없다. 별도 청크가 없으면 "페이지를 불러오지 못함"(요구사항 3.10)이 발생하지 않는다. 렌더 오류용 `errorElement`만 안전망으로 둔다. |
| D3 | Tailwind CSS v4 + `@tailwindcss/vite` | Tailwind v3 + PostCSS + `tailwind.config.js` | `@tailwindcss/vite`의 peerDependency가 Vite 8을 포함한다. v4는 설정 파일 없이 CSS `@theme`에서 이름 있는 토큰을 정의한다(요구사항 6.12). |
| D4 | 전역 상태 라이브러리 없음. 상태는 Mobile_Menu 열림 여부만 로컬 state | Redux, Zustand, Context | 공유할 런타임 상태가 없다. |
| D5 | 카드 그림은 인라인 SVG 컴포넌트, 기존 `src/assets` 이미지는 사용하지 않음 | `hero.png` 재사용, 외부 이미지 | 인라인 SVG는 로딩 실패가 없고(요구사항 2.6), 네트워크 요청이 없으며, 색상 토큰 클래스(`fill-gold`, `stroke-ivory-muted/50` 등)를 그대로 쓸 수 있다. `hero.png`, `react.svg`, `vite.svg`는 템플릿 전용이라 쓰지 않지만 삭제하지 않는다. |
| D6 | 테스트 도구로 `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`을 devDependencies에만 추가 (**확정(사용자 승인)**) | 테스트 도구 없이 수동 확인만 | 라우팅, 순서, 접근성, 대비는 자동 검증이 가능하다. 요구사항 9.3의 추가 패키지 제한에 대해 위 5개 패키지를 devDependencies로만 추가하는 것을 사용자가 승인했다. |
| D7 | 속성 기반 테스트 라이브러리(`fast-check`)를 추가하지 않고 전수(exhaustive) 테스트로 대체 (**확정(사용자 승인)**) | fast-check 추가 | 입력 공간이 작고 유한하다(라우트 5개, 색상 토큰 5개, 데이터 4건). 전수 열거로 같은 취지를 만족하며 의존성을 추가하지 않는다. |
| D8 | **헤더는 sticky**(상단 고정). 진입 영역 래퍼에 `scroll-mt-24`(96px) | 일반 흐름 헤더 | 긴 모바일 화면에서 내비게이션에 항상 접근할 수 있다. sticky 헤더가 CTA 이동 시 카드 상단을 가리지 않도록 이동 대상에 `scroll-margin-top`을 둔다. (초기 설계는 일반 흐름이었으나 변경되었다.) |
| D9 | 애니메이션 라이브러리로 `motion` 패키지 사용, 모든 임포트는 `motion/react`에서 가져옴 | `framer-motion` | `motion`은 Framer Motion이 이름을 바꾼 현재 패키지이며 API가 같고 React 19와 호환된다. 요구사항 본문의 "Framer Motion"은 `motion` 사용으로 충족된다. |
| D10 | **카드 높이는 콘텐츠가 결정**. 고정 높이와 내부 스크롤을 쓰지 않는다. `src/lib/layout.ts`(고정 높이 계산)는 삭제 | 카드별 고정 높이 클래스, `overflow-y-auto` | 고정 높이는 모바일에서 제목, 설명, 버튼을 잘랐다. 중요도 차이는 크기가 아닌 배치와 표현 방식으로 만든다(요구사항 3.12, 3.17). |
| D11 | **색상 토큰은 정확히 5개**(Deep Navy, Dark Purple, Gold, Ivory, Ivory Muted). 투명도와 `color-mix`는 이 토큰 기반으로만 | 새 HEX 색 추가 | 브랜드 일관성과 대비 검증의 단순함. 그림자만 중립 검정 투명도를 쓴다. |
| D12 | **글꼴 3스택**(본문 산세리프, 한글 제목 명조, 로고 올드스타일 세리프). 외부 웹폰트 없음 | `@fontsource/*`, CDN | 네트워크 요청 0건, 번들 크기, 한글 웹폰트 로딩 지연을 피한다. 기기에 글꼴이 없으면 같은 계열의 시스템 글꼴로 대체된다. |
| D13 | **`EntryCard` 하나가 `variant`와 `art.name`으로 네 가지 레이아웃(`ArchetypeCard`, `MissionCard`, `ReportCard`, `FortuneCard`)으로 분기** | 네 개의 독립 컴포넌트, 같은 템플릿에 그림만 교체 | 네 기능이 서로 다른 경험이라는 점을 시각적으로 드러내면서, motion 래퍼, `MotionBoundary`, 링크 확장, 문구 강조 같은 공통 로직은 한곳에 둔다. |
| D14 | 장식은 **역할이 있는 곳에만** 둔다 (별가루 레이어 없음, 카드마다 다른 장식) | 모든 카드에 같은 테두리와 장식 | 장식이 콘텐츠보다 먼저 보이면 안 된다. 요구사항 6.6, 11.6. |

### 제외 범위

최종 배포 대상은 AWS Amplify Hosting이지만(아래 "배포 참고" 참조) 이번 개발 범위에서는 구현하지 않는다. 다음은 구현하지 않으며 의존성, 환경 변수, 네트워크 요청도 추가하지 않는다: AWS SDK, Amazon Bedrock, AWS Lambda, API Gateway, DynamoDB, 실제 AI 호출, Amplify 관련 코드·설정(`amplify.yml`, `amplify/` 폴더, `aws-amplify` 패키지), `.env*` 파일, `import.meta.env` 참조, `fetch`/`XMLHttpRequest`/웹소켓 호출, 외부 CDN 글꼴·이미지. 향후 확장 지점은 다음 두 곳으로만 남긴다. 기능 페이지 라우트 요소(`PlaceholderPage`를 실제 기능 페이지로 교체)와 `src/data/features.ts`(기능 메타데이터 확장).

## Architecture

### 1. 기존 구조 유지 방침

기존 파일은 삭제하거나 이름을 바꾸지 않는다. 내용 수정이 필요한 파일만 수정하고 나머지는 새로 추가한다.

| 구분 | 경로 | 작업 | 비고 |
|------|------|------|------|
| 수정 | `src/App.tsx` | 내용 교체 | 템플릿 예시를 제거하고 `MotionConfig` + `RouterProvider`를 반환한다. 파일명과 `export default App`은 유지한다. |
| 수정 | `src/main.tsx` | 최소 수정 | `./index.css`와 `App` 임포트, `StrictMode`는 유지한다. |
| 수정 | `src/index.css` | 내용 교체 | 템플릿 스타일을 제거하고 `@import "tailwindcss"`, `@theme` 토큰(색 5개, 글꼴 3개), 전역 기본 스타일, 포커스 링, 카드 표면 클래스, 회전 키프레임을 둔다. |
| 수정 | `src/App.css` | 내용 비우기 | 파일은 유지하고 주석 한 줄만 남긴다. 어디에서도 임포트하지 않는다. |
| 수정 | `index.html` | 속성 수정 | `lang="ko"`, `<title>ARCANA</title>`. 외부 글꼴 `<link>`는 없다. |
| 수정 | `vite.config.ts` | 플러그인 추가 | `tailwindcss()`와 `test` 설정 블록(`environment: 'jsdom'`, `setupFiles`). |
| 수정 | `package.json` | 의존성·스크립트 추가 | `test` 스크립트(`vitest --run`) 추가. 기존 스크립트는 유지한다. |
| 수정 | `README.md` | 끝에 추가만 | 아래 "README 보존 방침" 참조 |
| 유지 | `tsconfig*.json`, `eslint.config.js`, `.gitignore`, `public/*`, `src/assets/*` | 변경 없음 | |

#### 파일 트리 (현재 구현)

```text
index.html
vite.config.ts
package.json
README.md
src/
├─ main.tsx
├─ App.tsx                         MotionConfig(reducedMotion="user") + RouterProvider
├─ App.css                         빈 파일
├─ index.css                       Tailwind + @theme + 전역 스타일 + .surface-* + .btn-gold + 회전 키프레임
├─ router.tsx                      createBrowserRouter, createAppRoutes()
├─ routes.ts                       경로·제목 상수, formatTitle
├─ layouts/
│  └─ RootLayout.tsx               본문 바로가기, Header / main / Footer, 제목 갱신, ScrollRestoration
├─ components/
│  ├─ Header.tsx, Navigation.tsx, MobileMenu.tsx, Footer.tsx
│  ├─ IntroSection.tsx             히어로 (로고, 소개 문장, CTA, 카드 두 장, ArcaneWheel)
│  ├─ EntryCard.tsx                variant + art.name → 네 가지 카드 레이아웃
│  ├─ ArchetypeEntry.tsx, MissionEntry.tsx, ReportEntry.tsx, FortuneEntry.tsx
│  ├─ CardArt.tsx                  인라인 SVG 6종
│  ├─ ArcaneWheel.tsx              장식 문양 (aria-hidden)
│  ├─ Icons.tsx                    화살표, 메뉴, 닫기
│  └─ MotionBoundary.tsx           오류 시 정적 fallback만 렌더(children 재렌더 없음)
├─ pages/
│  ├─ MainPage.tsx                 IntroSection + 두 섹션
│  ├─ PlaceholderPage.tsx, NotFoundPage.tsx, RouteErrorPage.tsx
├─ data/
│  ├─ features.ts                  정적 기능 데이터
│  ├─ theme.ts                     THEME_COLORS
│  └─ colorPairs.ts                허용 색상 조합
├─ lib/
│  └─ emphasize.tsx                문장 속 핵심 단어 색 강조
└─ test/
   ├─ setup.ts, contrast.ts        테스트 설정, 대비 계산(테스트 전용)
   └─ *.test.ts(x)                 아래 "테스트 매핑" 참조
```

`CardFrame.tsx`(초기 설계의 장식 테두리 컴포넌트)와 `lib/layout.ts`(고정 높이 계산)는 최종 디자인에서 쓰이지 않아 삭제했다. 근거는 D10, D14이다.

#### README 보존 방침

- 기준(baseline)은 `origin/main`의 `README.md`이다. 내용은 정확히 두 줄이다: `# 2026-kusj-proj-team03`, `This repository is for the Korea University Sejong AI Team Project - Team 03.`
- 기존 내용은 삭제하거나 바꾸지 않는다. 필요한 실행 안내는 마지막 줄 뒤에 추가만 허용한다. 추가한 절은 `## ARCANA 실행 방법` 하나이며 `npm install`, `npm run dev`, `npm run build`, `npm run lint`, `npm run test`와 SPA fallback 주의 한 줄이다.
- 검증: `git diff origin/main -- README.md`에 추가 줄만 있고 `-`로 시작하는 줄(헤더 `---` 제외)이 없어야 한다.

### 2. 라우팅

#### 라우팅 표

| 경로 | 요소 | 페이지 이름(`handle.title`) | 문서 제목 | 요구사항 |
|------|------|-----------------------------|-----------|----------|
| `/` | `MainPage` | 메인 | 메인 - ARCANA | 4.1, 4.10 |
| `/archetype` | `PlaceholderPage featureKey="archetype"` | 나의 운명 아키타입 | 나의 운명 아키타입 - ARCANA | 4.2, 4.10 |
| `/mission` | `PlaceholderPage featureKey="mission"` | 오늘의 운명 미션 | 오늘의 운명 미션 - ARCANA | 4.3, 4.10 |
| `/report` | `PlaceholderPage featureKey="report"` | AI 신년 리포트 | AI 신년 리포트 - ARCANA | 4.4, 4.10 |
| `/fortune` | `PlaceholderPage featureKey="fortune"` | 타로 운세 | 타로 운세 - ARCANA | 4.5, 4.10 |
| `*` | `NotFoundPage` | 페이지를 찾을 수 없음 | 페이지를 찾을 수 없음 - ARCANA | 4.6, 4.7, 4.10 |

`*` 라우트는 `navigate`나 `Navigate`로 경로를 바꾸지 않고 그 자리에서 `NotFoundPage`를 렌더링한다. 그래서 주소창 경로가 유지된다(4.6).

정의된 다섯 경로 라우트는 `caseSensitive: true`이다. `/Archetype`처럼 대소문자가 다른 경로는 `*`로 가서 NotFoundPage를 표시한다(요구사항 4.11). 끝 슬래시만 다른 `/archetype/`은 React Router 기본 동작대로 같은 페이지로 연결된다.

#### 라우트 구성

```tsx
// src/router.tsx (스케치)
export function createAppRoutes(): RouteObject[] {
  return [{
    element: <RootLayout />,
    errorElement: <RouteErrorPage />,          // 렌더 오류 안전망
    children: [
      { path: '/', element: <MainPage />, handle: { title: '메인' } },
      ...FEATURE_ORDER.map(k => ({ path: FEATURES[k].path,
        element: <PlaceholderPage featureKey={k} />, handle: { title: FEATURES[k].pageTitle } })),
      { path: '*', element: <NotFoundPage />, handle: { title: '페이지를 찾을 수 없음' } },
    ],
  }]
}
export const router = createBrowserRouter(createAppRoutes())
```

#### 공통 Layout (`RootLayout`)

```mermaid
flowchart TD
  A[RootLayout] --> K[a: 본문 바로가기, 초점 시에만 표시]
  A --> H[header sticky: Header]
  A --> M[main id=main: Outlet]
  A --> F[footer: Footer]
  A --> S[ScrollRestoration]
  M --> P1[MainPage]
  M --> P2[PlaceholderPage]
  M --> P3[NotFoundPage]
```

- `header` 1개, `main` 1개, `footer` 1개, `nav` 1개로 구성한다(10.2). 모바일 메뉴는 같은 `nav` 안에 둔다.
- 첫 Tab 초점은 "본문 바로가기" 링크(`#main`)이다. 평소에는 `sr-only`로 숨고 초점을 받으면 Gold 면 링크로 나타난다(10.7, 10.8).
- 문서 제목: `RootLayout`이 `useMatches()`의 마지막 매치 `handle.title`을 읽고 `useEffect`에서 `document.title = formatTitle(title)`로 갱신한다(4.10).
- 활성 링크: Navigation은 `NavLink end`를 쓴다. 활성 링크는 `aria-current="page"`, Ivory 글자, Gold 밑줄(`decoration-gold decoration-2`)이며 비활성은 Ivory Muted이다(C12). Logo는 `Link`라서 `/`에서도 네 링크 중 하나가 활성이 되지 않는다. 모바일 메뉴는 같은 `Navigation`을 `layout="column"`으로 렌더한다(세로 목록, 24px 명조 글자).
- 스크롤 처리: `ScrollRestoration`을 쓴다. 헤더가 sticky이므로 `html`에 `scroll-behavior: smooth`(reduced motion에서는 `auto`)를 두고, CTA 이동 대상인 Entry 래퍼에 `scroll-mt-24`를 둔다.
- 포커스 관리: 페이지 전환 후 `main`으로 포커스를 옮기는 방식은 쓰지 않는다. 요구사항에 없고 Tab 순서 요구(10.7)와 충돌할 수 있다.

#### 정적 호스팅의 SPA fallback

`createBrowserRouter`는 `/mission` 같은 경로를 클라이언트에서 처리한다. 정적 서버가 `/mission` 요청에 404를 내면 새로고침 시 서버 404 화면이 나온다. 따라서 배포 호스팅에는 "존재하지 않는 경로는 `/index.html`로 되돌려 200 응답" 규칙이 필요하다.

- 개발 서버(`vite`)와 `vite preview`는 기본으로 이 fallback을 제공한다.
- 최종 배포 호스팅은 AWS Amplify Hosting이다. fallback은 최종 Amplify 배포 단계에서 설정한다.
- 호스팅별 규칙 파일(예: `public/_redirects`)과 Amplify 설정 파일은 이번에 추가하지 않는다. README 실행 방법에 이 주의점을 한 줄로 적는다.
- `HashRouter`는 요구사항 4.2~4.6이 `/mission` 형태의 경로를 요구해서 채택하지 않는다. `vite.config.ts`에 `base`를 설정하지 않는다.

#### 배포 참고

- 최종 배포는 AWS Amplify Hosting을 사용할 예정이다.
- 이번 개발 범위에서는 AWS SDK, Bedrock 등 백엔드 기능과 Amplify 관련 코드·설정 파일·패키지를 추가하지 않는다.
- 최종 Amplify 배포 단계에서 Amplify 콘솔의 Rewrites and redirects에 정적 자산 확장자를 제외한 모든 경로를 `/index.html`로 200 rewrite하는 규칙을 설정한다. 정확한 규칙 문법은 배포 시점에 Amplify 공식 문서로 확인한다.

### 3. 디자인 시스템

#### Tailwind CSS 연동

- 패키지: `tailwindcss`와 `@tailwindcss/vite`. `vite.config.ts`의 `plugins`에 `tailwindcss()`를 `react()`와 함께 추가한다.
- `tailwind.config.js`와 PostCSS 설정 파일은 만들지 않는다. `src/index.css` 첫 줄에 `@import "tailwindcss";`를 둔다.
- 기본 브레이크포인트를 그대로 쓴다: `sm` 640px, `md` 768px, `lg` 1024px. 요구사항의 768, 1024 경계와 일치한다.

#### 이름 있는 토큰 (`src/index.css`의 `@theme`)

색상 토큰은 정확히 5개이고(`theme.test.ts`가 개수와 값을 확인한다) 글꼴 토큰은 3개이다.

| 토큰 | 색상 역할 | 값 | 용도 |
|------|-----------|----|------|
| `deep-navy` | Deep_Navy | `#0B1026` | 페이지 배경, 헤더, 메뉴, 버튼 위 글자 |
| `dark-purple` | Dark_Purple | `#2A1B4D` | 카드와 주요 면, 히어로 배경 빛 |
| `gold` | Gold | `#D4AF37` | 로고, 핵심 단어와 중요한 숫자, 얇은 장식선과 테두리, 일러스트 포인트, 주요 버튼 면, 활성 링크 밑줄, 포커스 링 |
| `ivory` | Ivory_Neutral | `#F5EFE0` | 주요 제목, 강조 본문, 활성 링크 글자 |
| `ivory-muted` | Ivory_Neutral | `#C9C2D9` | 본문, 번호, 보조 정보, 푸터 |

- 컴포넌트는 `bg-deep-navy`, `text-gold`, `border-ivory/20`, `fill-gold`처럼 이름으로만 참조한다. `#` HEX 색 리터럴과 `bg-[#...]` 임의값을 컴포넌트에서 쓰지 않는다(6.12). 투명도는 슬래시(`/20`)나 `color-mix(in srgb, var(--color-…) N%, transparent)`로 만든다.
- 그림자(`drop-shadow`, `shadow-[…]`)만 중립 검정 투명도 `rgba(0,0,0,…)`를 쓴다. 색상 토큰이 아니며 색조를 만들지 않는다.
- `body`에 `bg-deep-navy text-ivory font-sans`를 적용한다. 다크/라이트 전환은 두지 않는다. 테마는 한 가지다.
- 글자 선택 색(`::selection`)은 Gold 면 + Deep Navy 글자(C7)이다.

#### 글꼴 (외부 웹폰트 없음)

| 토큰 | 용도 | 스택 |
|------|------|------|
| `--font-sans` | 본문, 버튼, 작은 정보 | Pretendard Variable, Pretendard, Noto Sans KR, Noto Sans CJK KR, Apple SD Gothic Neo, Malgun Gothic, Nanum Gothic, `system-ui`, `sans-serif` |
| `--font-display` | 한글 제목, 소개 문장 | Cormorant Garamond, Palatino Linotype, Book Antiqua, Palatino, Noto Serif KR, Noto Serif CJK KR, Source Han Serif K, Nanum Myeongjo, AppleMyungjo, Apple Myungjo, Batang, `serif` |
| `--font-logo` | ARCANA 로고, 로마 숫자 | Cormorant Garamond, Cormorant, Garamond, EB Garamond, Palatino Linotype, Book Antiqua, Palatino, Didot, Georgia, `serif` |

- 글리프 단위로 대체되므로 `--font-display`는 앞쪽의 라틴 세리프가 영문과 숫자를, 뒤쪽의 한글 명조가 한글을 맡는다. 어느 OS에서도 시스템 한글 글꼴이 하나는 있으므로 빈 글리프(□)가 생기지 않는다(6.11).
- 로고에 쓰는 올드스타일 세리프가 없는 기기(예: 기본 Windows)에서는 Palatino Linotype, Book Antiqua, Georgia 순으로 대체된다.
- 제목은 굵게(700)와 자간 -0.02~-0.025em, 본문은 보통 굵기와 행간 1.75~1.8, 링크와 버튼은 14px 굵게와 자간 0.02em, 푸터는 13px 안팎이다. 한글 줄바꿈은 `word-break: keep-all`(Tailwind `break-keep`)로 단어 단위로 한다.
- 대안인 `@fontsource/*` 패키지는 모양이 일관되지만 9.3의 추가 패키지 제한, 번들 크기, 로딩 지연 때문에 채택하지 않는다. `typography.test.ts`가 스택의 일반 계열 마무리와 외부 웹폰트 부재를 확인한다.

#### 글자 색 역할 (`src/lib/emphasize.tsx`)

| 역할 | 색 | 예 |
|------|----|----|
| 주요 제목 | Ivory | 카드 제목, 섹션 제목 |
| 제목 속 핵심 단어 | Gold | "아키타입", "미션", "AI", "두 가지", "깊이", 히어로 문장의 "ARCANA" |
| 중요한 숫자 | Gold 굵게 | "22장", "다섯 분야" |
| 본문 | Ivory Muted | 카드 설명, 섹션 설명 |
| 본문 속 강조어 | Ivory 굵게 | "한 장", "난이도", "AI" |
| 번호와 보조 정보 | Ivory Muted | 로마 숫자 I, II, 푸터 |
| 로고 | Gold | 히어로 "ARCANA" (헤더 로고는 Ivory) |

`emphasize(text, rules)`는 문장을 단어 규칙으로 쪼개 해당 단어만 `span`으로 감싼다. 글자 내용은 바뀌지 않으므로 제목의 접근 가능한 이름과 스크린 리더 낭독은 그대로이다(`EntryCard.test.tsx`가 확인).

#### 카드 표면과 장식 (기능별로 다르게)

공통 표면 그라데이션은 `src/index.css`의 `.surface-archetype`, `.surface-mission`, `.surface-report`, `.surface-fortune`에 정의한다. 모두 5개 토큰과 `color-mix` 투명도만 쓴다.

| 카드 | 표면과 모서리 | 장식 | 그림 | 버튼 |
|------|---------------|------|------|------|
| 아키타입 (Core) | Dark Purple 위에 Ivory 조명(오른쪽 위), Deep Navy 그늘(왼쪽 아래)을 겹친 면. 왼쪽 위만 크게 둥근 모서리. Gold 34% 테두리 | 안쪽 Gold 25% 프레임, 윗변 가운데 마름모 인장, 세 모서리에만 깎은 이중선 장식, 뽑힌 카드 뒤의 빛과 이중 고리 | 뒤집힌 카드 2장 + 앞면이 드러난 1장 (240×180) | Ivory 사각 버튼, 호버 시 Gold |
| 미션 (Core) | Dark Purple에서 Deep Navy로 내려가는 면 + 오른쪽 아래 Gold 9% 빛. 오른쪽 위만 크게 둥근 모서리. Ivory 20% 테두리 | 왼쪽 가장자리 Gold 세로선, 오른쪽 아래 사선 3줄, 제목 아래 오른쪽을 향한 선과 화살촉 | 나침반, 눈금자, 점선 궤적이 있는 4단 계단과 도착 카드 (200×120) | Gold 면 + Deep Navy 화살표 칸의 분할 버튼 |
| 리포트 (Secondary) | 위쪽에서 사라지는 Dark Purple 면. 위쪽 이중 괘선(`border-double`) | 오른쪽 위 "과거-현재-목표" 점 3개(마지막만 Gold 고리) | 지난 페이지(체크박스)와 책갈피가 달린 목표 과녁 페이지 (160×130) | 밑줄 텍스트 링크 (Gold 밑줄) |
| 운세 (Secondary) | Deep Navy 위 Dark Purple 빛(오른쪽 위). `rounded-md`, Ivory 18% 테두리 | 대각선 두 모서리(왼쪽 위, 오른쪽 아래)의 직각 괄호 | 오각형 위 다섯 점 + 서로 다른 세 장 (160×100) | 밑줄 텍스트 링크 |

- 운세의 다섯 분야는 `li` 타일이다. 각 타일은 Dark Purple에서 Deep Navy로 내려가는 면, Gold 30% 테두리, Ivory 10% 안쪽 선, 분야별 Gold 상징(연애운 하트, 금전운 동전, 학업운 책, 진로운 나침반, 대인관계운 겹친 원)과 이름으로 구성한다. 상징 SVG는 `aria-hidden`이고 `li`의 텍스트는 분야 이름만이다. 모바일 2열, `sm` 이상 3열이다.
- 모든 장식 요소(프레임, 인장, 모서리, 괄호, 사선, 점, 빛)는 `aria-hidden="true"`와 `pointer-events-none`이다.
- 핵심 카드 윗면에는 `inset 0 1px 0` Ivory 16% 하이라이트와 아래로 깔리는 그림자로 깊이를 준다.
- 장식 정책(D14): 별가루 같은 전체 배경 장식은 없다. 배경 빛은 히어로(왼쪽 위 Dark Purple, 오른쪽 Gold 7%)와 히어로 카드 뒤, 뽑힌 카드 뒤, 미션 그림 뒤(Ivory 8%), 리포트 그림 뒤(Ivory 7%)에만 둔다. `ArcaneWheel`은 히어로 카드 뒤와 푸터 오른쪽 아래에만 쓴다.
- 대안인 "모든 카드에 이중 Gold 테두리 컴포넌트(`CardFrame`)"는 네 카드가 반복적으로 보여 채택하지 않았다.

#### 포커스 링 스타일

`index.css`에 전역 규칙을 둔다.

```css
:where(a, button, [tabindex]):focus-visible {
  outline: 2px solid var(--color-gold);
  outline-offset: 3px;
}
```

- 두께 2px 이상(3.8, 10.6), 키보드 사용 시에만 표시(`:focus-visible`).
- Gold 대 Deep_Navy 8.95:1, Gold 대 Dark_Purple 7.33:1이라 3:1 기준을 넘는다.
- 링크는 카드 크기로 확장(`after:absolute after:inset-0`)되지만 윤곽선은 링크 요소 자체에 그려진다.

#### WCAG 2.1 AA 대비 검증

| # | 전경 | 배경 | 용도 | 대비 | 기준 | 판정 |
|---|------|------|------|------|------|------|
| C1 | ivory | deep-navy | 제목, 본문 | 16.40:1 | 4.5:1 | 통과 |
| C2 | ivory | dark-purple | 카드 제목과 강조 본문 | 13.44:1 | 4.5:1 | 통과 |
| C3 | ivory-muted | deep-navy | 본문, 푸터 | 10.93:1 | 4.5:1 | 통과 |
| C4 | ivory-muted | dark-purple | 카드 본문 | 8.96:1 | 4.5:1 | 통과 |
| C5 | gold | deep-navy | 로고, 핵심 단어, 숫자 (큰 글자와 작은 글자) | 8.95:1 | 4.5:1 | 통과 |
| C6 | gold | dark-purple | 카드 제목 속 핵심 단어, "22장" | 7.33:1 | 4.5:1 | 통과 |
| C7 | deep-navy | gold | Gold 버튼, 선택 영역 | 8.95:1 | 4.5:1 | 통과 |
| C7b | deep-navy | ivory | Ivory 버튼(아키타입) | 16.40:1 | 4.5:1 | 통과 |
| C8 | gold(선) | deep-navy | 장식선, 일러스트 선 | 8.95:1 | 3:1(UI) | 통과 |
| C9 | gold(선) | dark-purple | 카드 장식, 일러스트 선 | 7.33:1 | 3:1(UI) | 통과 |
| C10 | gold(포커스 링) | deep-navy / dark-purple | 포커스 표시선 | 8.95 / 7.33 | 3:1(UI) | 통과 |
| C12 | gold(밑줄) | deep-navy | 활성 링크 밑줄, 텍스트 링크 밑줄 | 8.95:1 | 3:1(UI) | 통과 |
| C13 | gold, ivory-muted, ivory | Dark_Purple 위 Ivory 12% 조명 | 조명이 겹친 면 위의 글자 (최악 경우) | 4.5:1 이상 | 4.5:1 | 통과 (`contrast.test.ts`가 합성색으로 계산) |

- Gold는 로고, 제목 속 핵심 단어, 중요한 숫자 등 **의미가 있는 곳에만 선택적으로** 쓴다. 작은 글자에 쓸 수 있는 근거는 위 실측 대비(7.33~8.95:1)이다. 초기의 "Gold 텍스트는 큰 글자만" 규칙은 이 실측으로 대체되었다(요구사항 6.9).
- 허용 조합은 `src/data/colorPairs.ts`에 선언한다. `ALLOWED_TEXT_PAIRS`는 모두 `minRatio >= 4.5`이고 `ALLOWED_UI_PAIRS`는 3 이상이다. `contrast.test.ts`가 `THEME_COLORS`의 값으로 계산해 전수 확인한다(6.13, 6.14).
- 외부 패키지 없이 `src/test/contrast.ts`의 약 20줄 순수 함수로 계산한다.

### 4. 반응형 레이아웃

Entry 영역은 CSS Grid로 배치한다. DOM 순서(Archetype, Mission, Report, Fortune)는 모든 구간에서 그대로이며 시각 순서도 같다(8.7, Property 4). 카드 높이는 지정하지 않는다(D10).

| 구간 | 너비 | 히어로 | 첫 섹션 (Core 2개) | 둘째 섹션 (Secondary 2개) |
|------|------|--------|---------------------|----------------------------|
| Mobile | 320–767px | 1열. 글, 버튼, 카드 그림 순 | 1열. 아키타입은 그림이 위, 글이 아래. 미션은 글, 그림, 버튼 순 | 1열. 리포트는 그림이 위(640px 미만). 운세 타일은 640px 미만 2열, 이상 3열 |
| Tablet | 768–1023px | 1열 (워드마크 최대 104px) | 1열 전체 너비. 아키타입은 글 왼쪽 + 그림 오른쪽(`md:flex-row`) | 2열. 운세 타일 3열, 리포트는 그림이 왼쪽 |
| Desktop | ≥1024px | 12열 7:5, 글 왼쪽, 카드 오른쪽 | 12열 7:5로 나란히 (`lg:grid-cols-12`) | 2열 (`gap-x-20`) |

- 콘텐츠 최대 너비는 1152px(`max-w-6xl`), 가로 중앙 정렬이다. 가로 패딩은 모바일 16px, `sm` 24px, `lg` 40px.
- 같은 행의 카드는 `h-full`로 높이를 맞추지만, 높이 자체는 콘텐츠 중 가장 긴 쪽이 정한다. 카드 안의 어떤 요소에도 `h-숫자` 클래스와 `overflow-y-auto`를 쓰지 않는다. 장식 레이어의 `overflow-hidden`은 장식에만 적용된다. `EntryCard.test.tsx`가 이를 확인한다(3.17).
- 히어로 워드마크는 `clamp(2.75rem, 14vw, 6.5rem)`이며 `lg`에서 `7vw`, `xl`에서 6.5rem이다. 320px에서도 한 줄에 들어간다.
- 가로 스크롤 방지: 모든 요소에 `box-sizing: border-box`와 `max-width: 100%`를 적용하고, 의도적으로 넘치는 장식(히어로와 푸터의 문양)에만 `max-w-none`을 쓰며 이를 감싸는 `section`/`footer`가 `overflow-x-clip`/`overflow-hidden`으로 자른다. 텍스트에는 `break-keep`과 `break-words`를 쓴다(8.4).
- 터치 영역: 버튼과 링크에 `min-h-11`(44px) 이상, 주요 버튼은 `min-h-12`(48px)를 보장한다(8.5).
- 브레이크포인트 전환은 CSS만으로 이뤄지므로 리로드 없이 즉시 반영된다(8.6).

### 5. motion 애니메이션 구현

`motion` 패키지를 쓰며 모든 임포트는 `motion/react`에서 가져온다.

- `App.tsx` 최상단에서 `<MotionConfig reducedMotion="user" transition={{ duration: 0.5 }}>`로 감싼다. `reducedMotion="user"`는 OS의 `prefers-reduced-motion`을 반영해 이동과 크기 변형을 끄고 opacity만 남긴다(7.5). 지속시간 기본값 0.5s로 모든 애니메이션이 1s 이하이다(7.6).
- 등장(`IntroSection`): `initial={{ opacity: 0, y: 10 }}`, `animate={{ opacity: 1, y: 0 }}`, `duration: 0.6~0.7`(7.1).
- 카드 등장(`EntryCard`): `initial={{ opacity: 0 }}`, `whileInView={{ opacity: 1 }}`, `viewport={{ amount: 0.1, once: true }}`. 키가 큰 카드가 작은 화면에서도 재생되도록 기준을 20%에서 10%로 낮췄다(7.2). 초기 상태에 위치 이동을 넣지 않는다. reduced motion에서도 초기 스타일에 transform이 남지 않게 하기 위해서이다.
- hover: Core는 `whileHover={{ y: -4 }}`, Secondary는 카드 이동 없음. 둘 다 링크 화살표가 `group-hover:translate-x-1`로 4px 이동하며 `motion-reduce:`에서 제거된다(7.3, 7.4). `scale`은 쓰지 않는다.
- CSS 애니메이션: `ArcaneWheel`의 `.turn-slow`(240초 한 바퀴)는 `@media (prefers-reduced-motion: no-preference)` 안에서만 정의한다. `scroll-behavior: smooth`는 reduced motion에서 `auto`이다.
- 실패 대응: `MotionBoundary`(React 오류 경계)는 필수 prop `fallback`(motion 없는 정적 엘리먼트)을 받는다. `motion.*` 렌더 중 예외가 나면 `fallback`만 렌더하고 `children`은 다시 렌더하지 않는다(7.7). `IntroSection`과 `EntryCard`는 각자 내용을 motion 없는 내부 컴포넌트(`IntroContent`, `EntryCardContent`)로 추출해 래퍼와 `fallback`이 같은 내용을 쓴다.

## Components and Interfaces

### 컴포넌트 표

| 컴포넌트 | 역할 | Props | 책임 |
|----------|------|-------|------|
| `RootLayout` | 공통 뼈대 | 없음(`Outlet`) | 본문 바로가기, Header, main, Footer, 제목 갱신, 스크롤 복원 |
| `Header` | 상단 로고와 내비 (sticky) | 없음 | Logo(`font-logo`, Gold 마름모 장식), Navigation, 모바일 메뉴 버튼과 `isMobileMenuOpen` state |
| `Navigation` | 링크 목록 | `items`, `onNavigate?`, `layout?: 'row' \| 'column'` | `NavLink end` 목록, 활성 링크 표시 |
| `MobileMenu` | 접이식 메뉴 | `items`, `isOpen`, `onClose` | 열림/닫힘, Esc 처리, 세로 `Navigation` |
| `IntroSection` | 히어로 | 없음 | `h1` 로고, 로고 아래 장식선, 소개 문장(핵심 단어 Gold), 목적 문구, CTA 버튼 1개, 카드 그림 2개, `ArcaneWheel`, 배경 빛 |
| `EntryCard` | Entry 공통 틀 | `variant`, `title`, `description`, `to`, `art`, `children?` | variant와 `art.name`으로 네 레이아웃 분기, 제목·본문 부분 강조, 확장 링크, motion 래퍼 |
| `ArchetypeEntry`, `MissionEntry`, `ReportEntry` | 기능별 래퍼 | 없음 | `FEATURES` 데이터를 `EntryCard`에 전달. 루트 `id`(`archetype-entry` 등)와 `scroll-mt-24` |
| `FortuneEntry` | 운세 래퍼 | 없음 | 다섯 분야를 상징이 있는 `li` 타일로 `EntryCard`의 `children`으로 전달 |
| `CardArt` | 카드 그림 | `name`, `label?`, `size: 'sm' \| 'lg' \| 'xl'`, `className?` | 인라인 SVG 6종. 정보성은 `role="img"`와 `aria-label`(1~150자), 장식은 `aria-hidden`. `data-size` 속성 제공. 알 수 없는 `name`이면 내용 없는 장식 SVG |
| `ArcaneWheel` | 장식 문양 | `className?` | 눈금 바퀴, 겹친 사각형, 사방의 Gold 마름모. `aria-hidden` |
| `Icons` | 아이콘 | `className?` | 화살표, 메뉴, 닫기. `aria-hidden` |
| `MotionBoundary` | 애니메이션 안전망 | `children`, `fallback` | 오류 시 `fallback`만 렌더, 재시도 없음 |
| `MainPage` | 메인 | 없음 | `IntroSection`과 두 섹션(`h2` 제목 + 설명 + 구분선), Entry 4개 |
| `PlaceholderPage` | 기능 안내 | `featureKey` | 기능명, 설명, 준비 중 문구, 그림, 메인 링크. Fortune이면 5분야 이름 |
| `NotFoundPage`, `RouteErrorPage` | 안내 | 없음 | 안내와 메인 링크 |
| `Footer` | 하단 | 없음 | 팀 정보, 저작권, 반쯤 걸친 `ArcaneWheel` |

`alt`는 HTML `img`에만 쓰는 속성이며 이 프로젝트에는 `img`가 없다. 인라인 SVG에는 `label`을 `aria-label`로 매핑한다.

### Core / Secondary 구분

`variant`는 `data/features.ts`의 내부 데이터이며 화면에 노출하지 않는다. 구분은 크기와 Gold 양만이 아니라 정보의 배치와 표현 방식으로 만든다.

| 차이 항목 | Core (Archetype, Mission) | Secondary (Report, Fortune) |
|-----------|---------------------------|------------------------------|
| 표면 | Dark Purple 계열 면 + 비대칭 둥근 모서리 + 윗면 빛 | 면 없음(리포트) 또는 윤곽선 패널(운세) |
| 제목 | 36px(`sm` 48px), 핵심 단어 Gold | 24px(`sm` 28px), 핵심 단어는 리포트의 "AI"만 |
| 그림 | `size="lg"`, 카드마다 구성이 다름 | `size="sm"` |
| 보조 요소 | 로마 숫자 I, II + 가는 선 | 점 3개 타임라인(리포트), 상징 타일(운세) |
| 링크 | 면이 있는 버튼 (Ivory 또는 Gold 분할) | 밑줄 텍스트 링크 |
| 배치 | 첫 섹션, 데스크톱 7:5 | 둘째 섹션, 2열 |
| hover | 카드가 위로 4px | 화살표만 이동 |

둘 다 이동 링크 1개(카드 전체로 확장), 등장 애니메이션을 가진다(3.15).

### 데이터 흐름

- 정적 데이터는 `src/data/features.ts`에서 선언하고 컴포넌트에 props로 내려준다. Context나 전역 스토어는 쓰지 않는다.
- 유일한 런타임 상태는 `Header` 안의 `isMobileMenuOpen: boolean`(`useState`)이다.

```ts
// src/data/features.ts (스케치)
export type FeatureKey = 'archetype' | 'mission' | 'report' | 'fortune'
export type CardArtName = FeatureKey | 'intro-1' | 'intro-2'

export interface FeatureMeta {
  key: FeatureKey
  path: string               // '/archetype' 등
  navLabel: string
  entryTitle: string         // ≤20자
  entryDescription: string   // ≤120자
  pageTitle: string
  placeholderDescription: string // ≤200자
  variant: 'core' | 'secondary'  // 내부 구분. 화면에 표시하지 않는다
  art: { name: CardArtName; label: string }  // CardArt의 aria-label로 매핑
}

export const FEATURE_ORDER: FeatureKey[] = ['archetype', 'mission', 'report', 'fortune']
export const FORTUNE_CATEGORIES = ['연애운', '금전운', '학업운', '진로운', '대인관계운'] as const
```

## Data Models

런타임 서버 데이터가 없으므로 "데이터 모델"은 정적 데이터 모듈의 타입과 라우팅/테마 상수이다.

```ts
// src/routes.ts
export const MAIN_ROUTE = { path: '/', title: '메인' }
export const NOT_FOUND_TITLE = '페이지를 찾을 수 없음'
export function formatTitle(pageTitle: string): string { return `${pageTitle} - ARCANA` }

// src/data/theme.ts — 색상 역할 4종, 토큰 5개. index.css @theme과 같은 값
export const THEME_COLORS = {
  deepNavy: '#0B1026', darkPurple: '#2A1B4D', gold: '#D4AF37',
  ivory: '#F5EFE0', ivoryMuted: '#C9C2D9',
} as const

// src/data/colorPairs.ts — 허용된 전경/배경 조합만 나열(6.14). 모든 텍스트 조합은 4.5:1 이상
export const ALLOWED_TEXT_PAIRS = [
  { fg: 'ivory', bg: 'deepNavy', minRatio: 4.5 },
  { fg: 'ivory', bg: 'darkPurple', minRatio: 4.5 },
  { fg: 'ivoryMuted', bg: 'deepNavy', minRatio: 4.5 },
  { fg: 'ivoryMuted', bg: 'darkPurple', minRatio: 4.5 },
  { fg: 'gold', bg: 'deepNavy', minRatio: 4.5 },
  { fg: 'gold', bg: 'darkPurple', minRatio: 4.5 },
  { fg: 'deepNavy', bg: 'gold', minRatio: 4.5 },
  { fg: 'deepNavy', bg: 'ivory', minRatio: 4.5 },
  { fg: 'gold', bg: 'deepNavy', minRatio: 3 },
] as const
// ALLOWED_UI_PAIRS: gold(선, 포커스 링, 밑줄) 대 deepNavy, darkPurple — minRatio 3
```

## Correctness Properties

*속성(property)이란 시스템의 모든 유효한 실행에서 성립해야 하는 특성이나 동작이다.*

### Property 1: 정의된 라우트는 대응 페이지를 렌더링

*For any* 경로 p가 `{'/', '/archetype', '/mission', '/report', '/fortune'}` 중 하나이면, 그 경로로 라우터를 초기화했을 때 라우팅 표에서 p에 대응하는 페이지의 식별 가능한 콘텐츠가 렌더링된다.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

### Property 2: 정의되지 않은 경로는 항상 NotFound를 표시하고 주소를 바꾸지 않음

*For any* 문자열 경로 p가 다섯 개의 정의된 경로 집합에 속하지 않으면, p로 이동했을 때 `NotFoundPage`가 렌더링되고 location의 pathname은 p로 유지된다.

**Validates: Requirements 4.6**

### Property 3: 모든 Entry 이동 링크의 목적지는 라우트 표에 존재

*For any* Entry_Section 인스턴스에 대해, 그 안의 이동 링크가 가리키는 경로는 라우팅 표의 다섯 경로 중 하나와 정확히 일치하고 링크는 정확히 1개이다.

**Validates: Requirements 3.2, 3.7, 3.15, 4.2, 4.3, 4.4, 4.5**

### Property 4: Entry DOM 순서는 뷰포트 너비와 무관하게 불변

*For any* 뷰포트 너비 w(320px 이상), MainPage의 네 Entry_Section 루트의 DOM 문서 순서는 항상 Archetype, Mission, Report, Fortune이다.

**Validates: Requirements 3.1, 3.16, 8.7**

### Property 5: 모든 허용 텍스트-배경 토큰 조합은 대비 기준을 충족

*For any* `ALLOWED_TEXT_PAIRS`의 원소(fg, bg, minRatio)에 대해, `THEME_COLORS`의 값으로 계산한 WCAG 대비 비율은 minRatio 이상이다. 조명(Ivory 12%)이 겹친 Dark_Purple 위에서도 Gold, Ivory, Ivory_Muted의 대비는 4.5:1 이상이다.

**Validates: Requirements 6.8, 6.9, 6.10, 6.13, 6.14**

### Property 6: 카드는 고정 높이와 내부 스크롤 없이 콘텐츠를 모두 표시

*For any* Entry 카드(Archetype, Mission, Report, Fortune)에 대해, 카드 안의 `div`, `article`, `p`, `h3`, `ul`, `li` 요소에는 고정 높이 클래스(`h-숫자`, `min-h-숫자`, `max-h-숫자`)와 `overflow-y-auto|scroll`이 없고, 제목, 설명, 그림(`role="img"`), 이동 링크가 모두 렌더링된다. 운세 카드는 다섯 분야를 정의 순서대로 빠짐없이 표시한다.

(초기의 Property 6 "Core 면적 1.5배 이상"은 고정 높이 계산에 의존했으므로 D10에 따라 이 속성으로 대체되었다. 대체 근거는 요구사항 3.12, 3.17, 8.7이다.)

**Validates: Requirements 3.12, 3.17, 3.19, 8.7**

### Property 7: 활성 네비게이션 링크는 정확히 하나이며 현재 경로와 일치

*For any* 다섯 라우팅 경로 중 하나 p에 대해, p가 `/`이면 Navigation 안의 어떤 링크도 `aria-current`를 갖지 않고, p가 네 기능 경로 중 하나이면 `aria-current="page"`를 가진 링크는 정확히 하나이며 그 `href`는 p와 같다.

**Validates: Requirements 1.5**

### Property 8: 문서 제목은 항상 "{페이지 이름} - ARCANA" 형식

*For any* 정의된 경로(다섯 개 + 임의의 미정의 경로), 이동 후 `document.title`은 라우팅 표의 `pageTitle`(미정의 경로는 "페이지를 찾을 수 없음")과 `formatTitle`로 합성한 문자열과 같다.

**Validates: Requirements 4.10**

### Property 9: 글자 색 강조는 접근 가능한 이름을 바꾸지 않음

*For any* Entry 카드에 대해, 제목이 강조 단어로 나뉘어도 `heading`의 접근 가능한 이름은 `FEATURES[key].entryTitle`과 같다. 아키타입 제목에서 Gold인 부분은 "아키타입" 하나뿐이고 설명에서 Gold 숫자는 "22장" 하나뿐이다.

**Validates: Requirements 11.4, 11.5, 10.10**

### 속성 테스트 적용 방식 (fast-check 미도입, D7: 확정(사용자 승인))

입력 공간이 작고 유한하므로(경로 5+1개, 토큰 쌍 9개, 카드 4개) `fast-check` 대신 `it.each`와 반복문으로 **전수 테스트**를 한다.

## Error Handling

| 상황 | 처리 | 요구사항 |
|------|------|----------|
| 카드 그림(SVG) 렌더 | 인라인 SVG라 네트워크 로딩이 없다. 알 수 없는 `name`이면 내용 없는 장식 SVG(`aria-hidden`)를 렌더하고 주변 텍스트는 그대로 표시 | 2.6 |
| `motion` 애니메이션 렌더 실패 | `MotionBoundary`가 하위 예외를 잡아 필수 prop `fallback`(motion 없는 정적 엘리먼트)만 렌더한다. 실패한 `children`은 다시 렌더하지 않는다 | 7.7 |
| 알 수 없는 경로 접근 | `*` 라우트가 `NotFoundPage`를 렌더(리다이렉트 없음), 메인 링크 제공 | 4.6, 4.7 |
| 라우트 요소 렌더 중 예외 | `errorElement`(`RouteErrorPage`)가 오류 메시지와 메인 링크를 표시. Entry 링크의 대상은 항상 라우트 표에 있으므로(Property 3) 이동 실패는 원천 방지된다 | 3.10 |
| `prefers-reduced-motion: reduce` | `MotionConfig reducedMotion="user"`로 이동과 크기 변화 제거, CSS 애니메이션 정지, 부드러운 스크롤 해제 | 7.5 |
| CTA 클릭 시 첫 Entry_Section이 DOM에 없음 | `document.getElementById('archetype-entry')`가 없으면 아무 것도 하지 않음 | 2.7 |
| 글꼴 미설치 | 같은 계열의 다음 글꼴로 대체되고 마지막은 `serif`/`sans-serif` | 6.11, 11.2 |

## Testing Strategy

### 테스트 도구 (D6, 확정(사용자 승인))

`vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`을 `devDependencies`에만 추가했다(`package.json` 기준 vitest ^5.1.2, @testing-library/react ^16.3.3, @testing-library/jest-dom ^8.0.0, @testing-library/user-event ^14.6.15, jsdom ^29.1.1). 테스트 스크립트는 `vitest --run`이다.

### 패키지 분류

| 분류 | 패키지 |
|------|--------|
| 런타임 `dependencies` | `react`, `react-dom`, `react-router-dom`, `motion` |
| 빌드 `devDependencies` | `tailwindcss`, `@tailwindcss/vite`, `@vitejs/plugin-react`, `vite`, `typescript` 등 기존 패키지 |
| 테스트 `devDependencies` | 위 5개 |
| 추가하지 않음 | AWS SDK 계열, Bedrock, AI 클라이언트, 전역 상태 라이브러리, `fast-check`, `@fontsource/*`, UI 컴포넌트 라이브러리, `postcss`/`autoprefixer` |

### 단위/컴포넌트 테스트 ↔ 요구사항 매핑

| 테스트 파일 | 대상 | 검증 요구사항 | 상태 |
|-------------|------|----------------|------|
| `Header.test.tsx` | 4링크 순서, `aria-current`(Property 7), 모바일 메뉴 버튼 `aria-expanded`와 Esc | 1.1~1.10 | 구현됨 |
| `EntryCard.test.tsx` | 링크 1개와 라우트 존재(Property 3), 그림 `data-size`와 `aria-label`, 표면 구분(`surface-*`), 고정 높이와 내부 스크롤 없음(Property 6), Tab 포커스, Enter 이동, 운세 5분야 순서, 글자 색 역할(Property 9) | 3.2, 3.8, 3.9, 3.11~3.19, 10.10 | 구현됨 |
| `IntroSection.test.tsx` | 문구 길이, 카드 그림 1~4개와 `aria-label`, CTA 1개, 스크롤 호출과 무동작 | 2.2~2.7 | 구현됨 |
| `contrast.test.ts` | Property 5. 텍스트 조합 전수, UI 조합 3:1, 작은 글자 Gold 실측, 조명 겹친 면 | 6.8~6.10, 6.13, 6.14 | 구현됨 |
| `theme.test.ts` | `index.css` `@theme` 색상 5개가 `THEME_COLORS`와 일치, 정확히 5개 | 6.5, 6.12 | 구현됨 |
| `typography.test.ts` | 글꼴 3스택 정의, 일반 계열로 끝남, 명조와 산세리프 포함, 외부 웹폰트 없음 | 6.11, 11.1, 11.2 | 구현됨 |
| `data.test.ts` | `formatTitle`, 기능 순서, 카테고리, 문구 길이 제한, `variant` 분류, `art.label` 길이 | 3.2, 3.6, 4.10, 5.1, 10.4 | 구현됨 |
| `motion.test.tsx` | `MotionBoundary` fallback과 재렌더 없음, reduced motion에서 transform 없음 | 7.5, 7.7 | 구현됨 |
| `router.test.tsx` | Property 1, 2, 8, 뒤로/앞으로 가기 | 4.1~4.10 | 미구현(선택 작업 8.5) |
| `MainPage.test.tsx` | Property 4, `h1` 1개, 두 섹션 제목 | 2.1, 3.1, 3.16, 10.3 | 미구현(선택 작업 8.6) |
| `PlaceholderPage.test.tsx` | 기능 안내 필수 텍스트, 복귀 링크, 입력 양식 없음 | 5.1~5.6 | 미구현(선택 작업 8.7) |
| `a11y.test.tsx` | html lang, 랜드마크 개수, 장식 SVG `aria-hidden`, Tab 순서 | 10.1~10.10 | 미구현(선택 작업 10.1) |
| `sourceRules.test.ts` | HEX 리터럴, 금지 문자열, 템플릿 잔재 | 5.7, 6.12, 9.1, 9.3, 9.9 | 미구현(선택 작업 10.2) |

미구현 항목은 `tasks.md`에서 선택(`*`) 작업으로 표시되어 있으며 이번 정합성 검토 범위에서 새로 만들지 않았다. 해당 요구사항은 수동 확인 체크리스트와 빌드·린트로 보완한다.

RTL/jsdom은 실제 CSS 레이아웃을 계산하지 않으므로 반응형 배치와 렌더링은 헤드리스 브라우저(Edge) 캡처와 수동 확인으로 보완한다. 최종 디자인 검토에서 320, 390, 768, 1280px를 캡처해 확인했다.

### 수동 확인 체크리스트
- [ ] 320px, 390px, 767px, 768px, 1023px, 1024px, 1280px, 1920px에서 레이아웃이 요구사항 8의 배치와 일치하는지 눈으로 확인
- [ ] 모든 너비에서 카드의 제목, 설명, 그림, 버튼이 잘리지 않고 카드 안에 스크롤이 없는지 확인. 운세 분야 5개가 모두 보이는지 확인
- [ ] 가로 스크롤이 어느 너비에서도 생기지 않는지 확인 (히어로와 푸터의 문양 포함)
- [ ] 모든 버튼/링크 터치 영역이 44×44px 이상인지 확인
- [ ] `prefers-reduced-motion: reduce`를 켜고 등장 이동, 카드 상승, 화살표 이동, 문양 회전, 부드러운 스크롤이 꺼지는지 확인
- [ ] 키보드로만 전체 페이지를 Tab 이동하며 "본문 바로가기" 링크가 첫 대상인지, 포커스 순서와 Gold 포커스 링 가시성 확인
- [ ] 스크린 리더로 카드 그림 라벨이 읽히고 장식이 읽히지 않는지, 강조된 제목이 한 문장으로 읽히는지 확인
- [ ] 실제 기기에서 글꼴 대체 결과 확인 (로고 글꼴이 없을 때 Palatino/Georgia, 한글 명조가 없을 때 Batang)
- [ ] 실제 브라우저에서 색상 대비를 접근성 도구(DevTools Contrast 등)로 재확인
- [ ] 느린 네트워크/오프라인에서 전체 페이지 새로고침 없이 라우트 전환이 되는지 확인 (SPA fallback 설정 전 단계에서는 새로고침 시 404 가능)
- [ ] `npm run build`, `npm run lint`, `npm run test`를 모두 실행

### 빌드/린트
- `npm run build`: `tsc -b && vite build`가 종료 코드 0, 타입 오류 0건(9.7)
- `npm run lint`: `eslint .`가 종료 코드 0(9.8)
- Vite 템플릿 예시 화면 제거 확인: `App.tsx`에 `count`, `reactLogo`, `viteLogo`, `"Get started"` 문자열이 없는지 확인(9.9)
