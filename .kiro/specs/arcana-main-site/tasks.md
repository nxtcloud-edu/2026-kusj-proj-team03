# Implementation Plan: ARCANA 메인 사이트

## Overview

기존 React 19 + TypeScript + Vite 8 프로젝트 위에 `react-router-dom`, `motion`(`motion/react`에서 임포트), Tailwind CSS v4(`@tailwindcss/vite`)를 추가해 ARCANA 메인 사이트를 구현한다. 구현 언어는 설계 문서가 TypeScript를 명시하므로 TypeScript(TSX)를 사용한다.

진행 순서는 다음과 같다. 기반 설정과 템플릿 제거, 테마 토큰과 대비 검증, 라우트·데이터 순수 함수, 컴포넌트, 페이지와 라우터 연결, 접근성 테스트, README 추가, 최종 검증이다. 각 단계는 이전 단계의 산출물을 사용하며, 마지막에 `App.tsx`와 `main.tsx`로 모두 연결한다. 이후 디자인 폴리싱과 최종 정합성 검토(작업 14)에서 구현이 요구사항과 설계에서 바뀐 부분을 문서에 반영했다(변경 이력은 requirements.md 참조).

공통 제약은 다음과 같다.
- 테스트 도구는 `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`을 `devDependencies`에만 추가한다. `fast-check`는 추가하지 않고, 속성은 `it.each` 등으로 입력을 전수 열거해 검증한다.
- AWS, Bedrock, Amplify 관련 코드·패키지, `.env*`, `import.meta.env`, `fetch`/`XMLHttpRequest`, 외부 CDN 글꼴·이미지를 추가하지 않는다.
- 컴포넌트에서는 `#`으로 시작하는 색 리터럴과 `bg-[#...]` 임의값을 쓰지 않고, `@theme` 토큰 이름(예: `bg-deep-navy`, `text-ivory`)으로만 참조한다.
- `README.md`는 기존 내용을 보존하고 끝에 추가만 한다. 기존 파일은 삭제하거나 이름을 바꾸지 않는다.

## Tasks

- [x] 1. 프로젝트 기반 설정과 템플릿 화면 제거
  - [x] 1.1 `git fetch` 실행 후 README 기준선 확인
    - `git fetch`를 실행하고 작업 브랜치의 `README.md`가 `origin/main`의 `README.md`와 같은지 확인한다. 다르면 최신 `origin/main`의 README를 기준으로 삼는다.
    - 기준선 내용(2줄: `# 2026-kusj-proj-team03`, `This repository is for the Korea University Sejong AI Team Project - Team 03.`)을 확인만 하고 이 단계에서는 `README.md`를 수정하지 않는다.
    - _Requirements: 9.4, 9.5_

  - [x] 1.2 의존성 설치와 `package.json` 스크립트 추가
    - 런타임 `dependencies`로 `react-router-dom`, `motion`만 설치한다.
    - `devDependencies`로 빌드용 `tailwindcss`, `@tailwindcss/vite`와 테스트용 `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`만 설치한다. 테스트 패키지는 `dependencies`에 넣지 않는다.
    - 설치된 `@types/node` 버전이 `vitest`의 peer 범위(`^22.0.0 || >=24.0.0`)에 드는지 확인하고, 범위 밖이면 호환되는 버전으로 맞춘다.
    - `package.json`에 `"test": "vitest --run"` 스크립트를 추가하고 기존 스크립트는 유지한다.
    - `fast-check`, `framer-motion`, AWS/Amplify/Bedrock 패키지, `postcss`, `autoprefixer`, `@fontsource/*`를 설치하지 않았는지 확인한다.
    - _Requirements: 9.1, 9.3, 9.10_

  - [x] 1.3 Vite, Tailwind, Vitest 설정과 테스트 setup 작성
    - `vite.config.ts`를 `vitest/config`의 `defineConfig`로 바꾸고 `plugins`에 `react()`와 `tailwindcss()`를 둔다. `test` 블록에 `environment: 'jsdom'`, `setupFiles: ['src/test/setup.ts']`를 지정하고 `base`는 설정하지 않는다.
    - `src/test/setup.ts`를 만들어 `@testing-library/jest-dom` 매처를 등록하고, `window.matchMedia`, `IntersectionObserver`, `window.scrollTo`, `Element.prototype.scrollIntoView` 스텁을 추가한다.
    - `tailwind.config.js`와 PostCSS 설정 파일은 만들지 않는다.
    - _Requirements: 9.1, 9.3, 9.7, 9.8_

  - [x] 1.4 Vite 템플릿 예시 화면 제거와 `index.html` 수정
    - `src/App.tsx`에서 카운터, `reactLogo`, `viteLogo`, `heroImg`, "Get started", 문서 링크 등 템플릿 내용을 모두 제거하고, `export default App`은 유지한 채 임시 최소 요소만 반환한다. 최종 내용은 8.4에서 교체한다.
    - `src/App.css`는 파일을 유지하고 주석 한 줄만 남기며 어디에서도 임포트하지 않는다.
    - `index.html`의 `<html>`에 `lang="ko"`를 지정하고 `<title>`을 `ARCANA`로 바꾼다. 나머지는 유지한다.
    - `src/assets/*`와 `public/*`는 삭제하지 않는다.
    - _Requirements: 9.2, 9.9, 10.1_

- [x] 2. Checkpoint - 기반 설정 확인
  - `npm run build`와 `npm run lint`가 통과하는지 확인한다. Ensure all tests pass, ask the user if questions arise.

- [x] 3. 테마 토큰, 허용 색상 조합, 대비 검증
  - [x] 3.1 `src/index.css`에 Tailwind 연동과 `@theme` 토큰 정의
    - 템플릿의 `:root` 변수와 라이트/다크 스타일을 제거하고 첫 줄에 `@import "tailwindcss";`를 둔다.
    - `@theme`에 `--color-deep-navy`, `--color-dark-purple`, `--color-gold`, `--color-ivory`, `--color-ivory-muted`, `--font-sans`, `--font-display`, `--font-logo`를 설계 값대로 정의한다. 외부 CDN 글꼴과 웹폰트는 쓰지 않는다.
    - `body`에 `bg-deep-navy text-ivory font-sans`를 적용하고, `:where(a, button, [tabindex]):focus-visible { outline: 2px solid var(--color-gold); outline-offset: 3px; }` 전역 규칙을 추가한다. `prefers-color-scheme` 분기는 두지 않는다.
    - 모든 컨테이너에 `box-sizing: border-box`, `max-width: 100%`가 적용되도록 기본 스타일을 둔다.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.11, 6.12, 3.8, 10.6, 8.4_

  - [x] 3.2 `src/data/theme.ts`와 `src/data/colorPairs.ts` 작성
    - `theme.ts`에 `THEME_COLORS`(`deepNavy`, `darkPurple`, `gold`, `ivory`, `ivoryMuted`)를 `as const`로 선언한다. 값은 `index.css`의 `@theme`과 같아야 한다.
    - `colorPairs.ts`에 `ALLOWED_TEXT_PAIRS`(설계의 C1~C7b: 모두 4.5:1 이상. Gold 글자도 실측 대비 7.33~8.95:1이므로 작은 글자에 선택적으로 쓸 수 있다)를 선언한다.
    - `ALLOWED_TEXT_PAIRS`는 텍스트 조합만 담으므로, 별도로 `ALLOWED_UI_PAIRS`를 선언한다. 항목은 Gold 테두리와 Gold 포커스 링 대 `deepNavy`·`darkPurple`(C8, C9, C10), 활성 링크 Gold 밑줄 대 `deepNavy`(C12)이며 모두 `minRatio: 3`이다.
    - _Requirements: 6.8, 6.9, 6.10, 6.13, 6.14_

  - [x] 3.3 `src/test/contrast.ts` 대비 계산 순수 함수 작성
    - 헥스 값을 sRGB 선형화 후 상대 휘도(`0.2126R + 0.7152G + 0.0722B`)로 계산하고, `(L1+0.05)/(L2+0.05)` 비율을 반환하는 함수를 작성한다. 외부 패키지는 쓰지 않는다.
    - 이 파일은 테스트 전용이며 앱 코드에서 임포트하지 않는다.
    - _Requirements: 6.13_

  - [x] 3.4 대비 전수 테스트 작성 (`src/test/contrast.test.ts`)
    - **Property 5: 모든 허용 텍스트-배경 토큰 조합은 대비 기준을 충족**
    - `ALLOWED_TEXT_PAIRS` 전체를 순회해 `THEME_COLORS`로 계산한 대비가 각 `minRatio` 이상인지 확인한다.
    - `ALLOWED_UI_PAIRS` 전체(Gold 테두리, 포커스 링, 활성 링크 밑줄 대 배경)도 3:1 이상인지 확인한다.
    - Gold의 실측 대비가 Deep Navy와 Dark Purple 위에서 4.5:1 이상인지, 조명(Ivory 12%)이 겹친 Dark Purple 위에서도 Gold, Ivory, Ivory Muted의 대비가 4.5:1 이상인지 확인한다. (초기의 "Gold는 큰 글자 전용" 검사는 실측 기준으로 대체되었다.)
    - **Validates: Requirements 6.8, 6.9, 6.10, 6.13, 6.14**

  - [x] 3.5 `theme.ts`와 `index.css` 토큰 일치 단위 테스트 작성
    - `src/index.css`를 파일로 읽어 `@theme`의 다섯 색상 값이 `THEME_COLORS`와 일치하는지 확인한다. 토큰 이름은 `deep-navy`, `dark-purple`, `gold`, `ivory`, `ivory-muted` 다섯 가지이고 색상 역할은 4종이다.
    - _Requirements: 6.5, 6.12_

- [x] 4. 라우트, 데이터, 레이아웃 순수 함수
  - [x] 4.1 `src/routes.ts` 작성
    - `MAIN_ROUTE`(`/`, 제목 `메인`), `NOT_FOUND_TITLE`(`페이지를 찾을 수 없음`), `formatTitle(pageTitle)`(`"{pageTitle} - ARCANA"`)를 정의한다.
    - 경로 상수는 기능 데이터(`features.ts`)의 `path`와 같은 값(`/archetype`, `/mission`, `/report`, `/fortune`)을 사용한다.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.10_

  - [x] 4.2 `src/data/features.ts` 작성
    - `FeatureKey`, `CardArtName`(`'archetype' | 'mission' | 'report' | 'fortune' | 'intro-1' | 'intro-2'`), `FeatureMeta`, `FEATURES`, `FEATURE_ORDER`(Archetype, Mission, Report, Fortune 순), `FORTUNE_CATEGORIES`(연애운, 금전운, 학업운, 진로운, 대인관계운)를 정의한다.
    - Entry 제목은 20자 이하, 설명은 120자 이하, Placeholder 설명은 200자 이하(기능 이름은 30자 이하)로 한다. Archetype, Mission, Report 설명에는 요구사항 3.3~3.5의 내용을 담고, `variant`는 Archetype·Mission이 `core`, Report·Fortune이 `secondary`이다.
    - `navLabel`은 "나의 운명 아키타입", "오늘의 운명 미션", "AI 신년 리포트", "타로 운세"이며 `pageTitle`은 라우팅 표와 같다. 각 항목에 `art`(`name`, 1~150자 `label`)를 둔다. 데이터 필드는 `art.alt`가 아니라 `art.label`이다.
    - _Requirements: 1.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.11, 5.1, 5.5_

  - [x] 4.3 `src/lib/layout.ts`의 `computeGridMetrics` (삭제됨)
    - 초기 설계는 카드의 고정 높이(Mobile 320/160px 등)로 Core 대 Secondary 면적비를 계산하는 순수 함수였다.
    - 최종 디자인에서 카드 높이를 콘텐츠에 맞춰 자동 결정하기로 해(설계 D10) 이 함수는 앱 어디에서도 쓰이지 않았고, 최종 정합성 검토에서 `src/lib/layout.ts`를 삭제했다.
    - _Requirements: 3.12, 3.17, 8.7 (갱신됨)_
  - [x] 4.4 그리드 면적 비율 전수 테스트 (삭제됨)
    - `src/test/layout.test.ts`는 4.3의 함수만 검증했으므로 함께 삭제했다.
    - 대신 `EntryCard.test.tsx`가 "고정 높이와 내부 스크롤 클래스 없음"(Property 6, 갱신됨)을 검증한다.
    - **Validates: Requirements 3.12, 3.17, 8.7**
  - [x] 4.5 `routes.ts`, `features.ts` 단위 테스트 작성 (`src/test/data.test.ts`)
    - `formatTitle`의 결과, `FEATURE_ORDER` 순서, `FORTUNE_CATEGORIES` 순서와 개수, 제목·설명 글자 수 제한, `variant` 분류(Core 2개, Secondary 2개), 각 `art.label`이 1~150자인지 확인한다.
    - _Requirements: 3.2, 3.6, 3.11, 4.10, 5.1, 10.4_

- [x] 5. Checkpoint - 테마와 데이터 계층 확인
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. 공통 컴포넌트 구현
  - [x] 6.1 `CardFrame`을 기능별 카드 표면과 장식으로 대체 (최종 디자인에서 변경)
    - 초기에는 모든 카드에 `CardFrame`(Core는 `border-2 border-gold` + 안쪽 이중선 + 코너 SVG 4개)을 적용했으나, 네 카드가 같은 장식을 반복해 보이므로 폐기하고 `CardFrame.tsx`를 삭제했다.
    - 대신 `src/index.css`의 `.surface-archetype`, `.surface-mission`, `.surface-report`, `.surface-fortune`와 `EntryCard.tsx`의 기능별 장식(아키타입 안쪽 프레임과 모서리 장식과 인장, 미션 세로선과 사선, 리포트 이중 괘선과 점 3개, 운세 직각 괄호)을 쓴다. 장식은 모두 `aria-hidden="true"`, `pointer-events-none`이다.
    - _Requirements: 3.13, 3.14, 6.2, 6.3, 6.6, 6.10, 10.5, 10.10_
  - [x] 6.2 `CardArt` 구현 (`src/components/CardArt.tsx`)
    - props는 `name: CardArtName`, `label?: string`, `size: 'sm' | 'lg' | 'xl'`, `className?`이다. `name`별로 비율이 다른 인라인 SVG(archetype 240x180, mission 200x120, report 160x130, fortune 160x100, intro-1 120x180, intro-2 100x150)를 렌더하고 `data-size`를 제공한다. 색상은 토큰 클래스(`fill-gold`, `stroke-ivory-muted/50` 등)로만 지정한다.
    - 정보성 SVG(`label` 제공)는 `role="img"`와 비어 있지 않은 `aria-label`(1~150자)을 쓴다. 장식 SVG(`label` 생략)는 `aria-hidden="true"`만 쓴다. 알 수 없는 `name`이면 내용 없는 장식 SVG로 대체한다.
    - _Requirements: 2.3, 2.6, 6.7, 10.4, 10.5_
  - [x] 6.3 `MotionBoundary` 구현 (`src/components/MotionBoundary.tsx`)
    - React 오류 경계(클래스 컴포넌트, `getDerivedStateFromError`와 `componentDidCatch`)로 `motion.*` 하위 렌더 예외를 잡는다. props는 `children`과 필수 `fallback: ReactNode`이다.
    - 오류가 나면 `fallback`만 렌더한다. `fallback`은 motion 컴포넌트를 쓰지 않는 일반 React 엘리먼트이며 불투명도 100%이다. 오류 후에는 `children`을 다시 렌더하지 않으며(재시도 없음, 실패한 motion 하위 트리 재렌더 없음) `children`으로 자체 fallback을 만들지 않는다.
    - 이 경계는 `motion` 서브트리를 감싸는 용도이며 `react-refresh/only-export-components` 경고가 없도록 컴포넌트만 내보낸다.
    - _Requirements: 7.7_

  - [x] 6.4 `Header`, `Navigation`, `MobileMenu` 구현
    - `Header`는 `Link`로 만든 Logo("ARCANA", `/`로 이동)와 `Navigation`을 렌더하고, `isMobileMenuOpen`을 `useState`로 보유한다. 데스크톱(md 이상)은 `Navigation` 링크를 표시하고, 767px 이하에서는 링크를 숨기고 `aria-expanded`가 `true`/`false`로 바뀌는 열기 버튼을 표시한다. 열기 버튼은 다시 누르면 닫힌다.
    - `Navigation`은 `items`를 `FEATURE_ORDER` 순서로 `NavLink end`로 렌더한다. 활성 링크는 `text-ivory underline decoration-gold decoration-2 underline-offset-4`로 구분하고 `aria-current="page"`는 `NavLink`가 부여한다. 작은 글자에 `text-gold`를 쓰지 않는다.
    - `MobileMenu`는 `bg-deep-navy`로 같은 `nav` 안에 네 링크를 같은 순서로 표시한다. 링크를 누르면 `onClose`로 닫히고, Esc 키를 누르면 닫힌다.
    - 헤더는 sticky(상단 고정)이며 `border-b border-ivory/15`와 Deep Navy 배경을 쓴다. 로고는 `font-logo`이다. 모든 링크와 버튼은 `min-h-11 min-w-11`로 44px 이상을 보장한다.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 8.5, 10.2_

  - [x] 6.5 `Footer` 구현 (`src/components/Footer.tsx`)
    - `footer` 요소 1개에 팀 정보와 저작권 정적 텍스트를 `text-ivory-muted`로 표시한다.
    - _Requirements: 10.2, 6.4_

  - [x] 6.6 `EntryCard`와 네 Entry 래퍼 구현
    - `EntryCard`(`variant`, `title`, `description`, `to`, `art`, `children?`)는 `variant`와 `art.name`으로 네 레이아웃(`ArchetypeCard`, `MissionCard`, `ReportCard`, `FortuneCard`)으로 분기한다. 모든 레이아웃은 제목, 설명, 이동 링크 1개, `CardArt`를 가지며 표면과 장식은 서로 다르다(설계 §3 "카드 표면과 장식").
    - 제목과 본문의 핵심 단어는 `src/lib/emphasize.tsx`의 `emphasize()`로 Gold 또는 Ivory로 부분 강조한다(아키타입의 "아키타입"과 "22장", 미션의 "미션", 리포트의 "AI", 운세의 "다섯 분야" 등).
    - 이동 링크는 `after:absolute after:inset-0`으로 카드 전체로 확장한다. 아키타입은 Ivory 사각 버튼, 미션은 Gold 분할 버튼, 리포트와 운세는 Gold 밑줄 텍스트 링크이며 모두 44px 이상이다.
    - 애니메이션은 `motion/react`의 `initial={{ opacity: 0 }}`, `whileInView={{ opacity: 1 }}`, `viewport={{ amount: 0.1, once: true }}`이고 Core만 `whileHover={{ y: -4 }}`(duration 0.25s)이다. scale은 쓰지 않는다.
    - 카드 내용은 motion 없는 `EntryCardContent`로 추출하고 `MotionBoundary`의 `fallback`에 같은 내용을 전달한다. `CardArt`에는 `art.label`을 전달한다.
    - `ArchetypeEntry`, `MissionEntry`, `ReportEntry`, `FortuneEntry`는 `FEATURES` 데이터를 연결하는 얇은 래퍼이며 루트에 `id`(`archetype-entry` 등)와 `h-full scroll-mt-24`를 둔다. `FortuneEntry`는 `FORTUNE_CATEGORIES` 5개를 순서대로 분야별 상징이 있는 작은 카드 타일(`li`)로 표시한다.
    - 카드와 카드 안 텍스트에 고정 높이(`h-숫자`)와 `overflow-y-auto`를 쓰지 않는다. 높이는 콘텐츠가 정한다(설계 D10).
    - _Requirements: 3.2~3.9, 3.11~3.19, 6.6, 7.2~7.7, 8.4, 8.5, 10.9, 10.10, 11.4, 11.5_
  - [x] 6.7 `IntroSection` 구현 (`src/components/IntroSection.tsx`)
    - `h1`("ARCANA", `font-logo`, Gold) 1개와 로고 아래 장식선, 1문장(60자 이하) 소개 문구(핵심 단어 "ARCANA"만 Gold), 서비스 목적 문구(100자 이하), 카드 그림 2개(`intro-1`, `intro-2`, 각각 `role="img"`와 `aria-label`), 주요 행동 유도 버튼 1개(Gold 사각 버튼, 라벨 20자 이하)를 표시한다. 문단(`p`)은 정확히 2개이다.
    - 카드 그림 뒤에 `ArcaneWheel`(느린 회전, reduced motion에서 정지)과 Dark_Purple 빛을, 섹션 뒤에 보랏빛과 희미한 Gold 빛의 배경 레이어를 둔다. 모두 `aria-hidden`이다.
    - CTA 클릭 시 `document.getElementById('archetype-entry')`가 있으면 `scrollIntoView`로 이동하고(대상에 `scroll-mt-24`), 없으면 아무 동작도 하지 않는다. `motion`의 `initial={{ opacity: 0, y: 10 }}`, `animate={{ opacity: 1, y: 0 }}`, `duration: 0.7`을 쓴다.
    - 내용 전체는 motion 없는 `IntroContent`로 추출하고 `MotionBoundary`의 `fallback`에 같은 내용을 전달한다.
    - _Requirements: 2.1~2.7, 6.7, 7.1, 7.5~7.7, 10.3, 10.4, 11.4, 11.6_
  - [x] 6.8 `Header` 테스트 작성 (`src/test/Header.test.tsx`)
    - **Property 7: 활성 네비게이션 링크는 정확히 하나이며 현재 경로와 일치**
    - 다섯 경로(`/`, `/archetype`, `/mission`, `/report`, `/fortune`)를 `it.each`로 순회해, `/`에서는 `aria-current` 링크가 없고 기능 경로에서는 `aria-current="page"` 링크가 정확히 하나이며 `href`가 해당 경로와 같은지 확인한다.
    - 네 링크의 텍스트와 순서, Logo 링크 `href="/"`, 모바일 열기 버튼의 `aria-expanded` 전환, 열린 메뉴의 링크 순서, 링크 선택 후 닫힘, Esc 닫힘을 확인한다.
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.7, 1.8, 1.9, 1.10**

  - [x] 6.9 `MotionBoundary`와 reduced motion 테스트 작성 (`src/test/motion.test.tsx`)
    - 하위 컴포넌트가 예외를 던질 때 필수 prop `fallback`이 표시되는지 확인한다.
    - 실패한 하위 컴포넌트가 다시 렌더되지 않는지 렌더 횟수로 확인한다(오류 후 재시도 없음).
    - 표시된 `fallback`이 motion 컴포넌트가 아닌 일반 요소로만 구성되는지 확인한다.
    - `matchMedia` 스텁으로 `prefers-reduced-motion: reduce`를 켠 상태에서 `MotionConfig reducedMotion="user"` 하의 `EntryCard`가 렌더되고 크기·위치 변환 스타일이 적용되지 않는지 확인한다.
    - _Requirements: 7.5, 7.7_

  - [x] 6.10 `EntryCard`와 Entry 래퍼 테스트 작성 (`src/test/EntryCard.test.tsx`)
    - **Property 3**, **Property 6(갱신: 자동 높이)**, **Property 9(글자 색 강조)**
    - 네 Entry 래퍼를 `MemoryRouter` 안에서 `it.each`로 순회해 이동 링크가 정확히 1개이고 `href`가 라우트 표에 있는지, `CardArt`의 `data-size`(Core `lg`, Secondary `sm`)와 `aria-label`, 표면 클래스(`surface-archetype|mission` 대 `surface-report|fortune`), 제목 크기 클래스를 확인한다.
    - 카드 안의 `div`, `article`, `p`, `h3`, `ul`, `li`에 `h-숫자` 고정 높이와 `overflow-y-auto|scroll` 클래스가 없는지 확인한다.
    - 링크의 Tab 포커스와 Enter 이동, 운세 카테고리 5개의 표시와 정의 순서를 확인한다.
    - 제목의 접근 가능한 이름이 전체 제목과 같은지, 아키타입 제목에서 Gold인 부분이 "아키타입" 하나뿐인지, 아키타입 설명의 Gold 숫자가 "22장" 하나뿐인지, 운세 설명의 Gold가 "다섯 분야" 하나뿐인지, 본문 기본색이 Ivory Muted인지 확인한다.
    - **Validates: Requirements 3.2, 3.7, 3.8, 3.9, 3.11~3.19, 4.2~4.5, 10.10, 11.4, 11.5**
  - [x] 6.11 `IntroSection` 테스트 작성 (`src/test/IntroSection.test.tsx`)
    - 소개 문구 60자 이하, 목적 문구 100자 이하, 카드 그림 1~4개가 각각 `role="img"`와 비어 있지 않은 `aria-label`을 갖는지, CTA 정확히 1개와 라벨 20자 이하를 확인한다.
    - CTA 클릭 시 `archetype-entry` 요소가 있으면 `scrollIntoView`가 호출되고, 없으면 호출되지 않으며 오류도 없는지 확인한다.
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

- [x] 7. Checkpoint - 컴포넌트 계층 확인
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. 페이지, 라우터, 레이아웃, 앱 연결
  - [x] 8.1 페이지 컴포넌트 구현 (`MainPage`, `PlaceholderPage`, `NotFoundPage`, `RouteErrorPage`)
    - `MainPage`는 `IntroSection` 바로 아래에 `ArchetypeEntry`, `MissionEntry`, `ReportEntry`, `FortuneEntry`를 DOM 순서대로 배치한다. Header 바로 아래에 `IntroSection`을 두고(2.1), Intro와 첫 Entry 사이에는 첫 섹션의 `h2` 제목과 설명이 들어간다. Entry는 두 섹션으로 나눠 "먼저 만나볼 두 가지"(Archetype, Mission)와 "조금 더 깊이 살펴보기"(Report, Fortune)의 `h2` 제목과 설명 아래에 둔다(`aria-labelledby`, 제목 속 핵심 단어 "두 가지", "깊이"만 Gold). 배치는 `grid`와 `md`/`lg` 클래스로 설계 §4 표를 따르며 DOM 순서와 시각 순서는 같다. 콘텐츠는 `max-w-6xl`(1152px) 중앙 정렬이다. 카드 높이는 콘텐츠가 정한다.
    - `PlaceholderPage`는 `featureKey`로 `FEATURES`에서 기능 이름, 설명, "준비 중" 문구, Main_Page로 돌아가는 `Link`를 표시한다. `fortune`이면 `FORTUNE_CATEGORIES` 5개를 순서대로 한 번씩 표시한다. 입력 양식과 AI 호출은 두지 않는다. 페이지 제목은 `h1`로 둔다.
    - `NotFoundPage`는 안내 문구와 `/`로 가는 링크를 표시하고, `RouteErrorPage`는 오류 메시지와 메인 링크를 표시한다.
    - _Requirements: 2.1, 3.1, 3.16, 4.6, 4.7, 5.1, 5.2, 5.3, 5.5, 5.6, 5.7, 5.8, 8.1, 8.2, 8.3, 8.7, 10.3_

  - [x] 8.2 `RootLayout` 구현 (`src/layouts/RootLayout.tsx`)
    - 맨 앞에 초점을 받을 때만 보이는 "본문 바로가기" 링크(`#main`)를 두고, `Header`(sticky), `<main id="main">`(`Outlet`), `Footer`, `ScrollRestoration`을 배치해 모든 라우트에서 `header`, `nav`, `main`, `footer`가 각각 정확히 1개씩 되도록 한다.
    - `useMatches()`의 마지막 매치의 `handle.title`을 읽어 `useEffect`에서 `document.title = formatTitle(title)`로 갱신한다.
    - _Requirements: 1.1, 4.8, 4.9, 4.10, 5.4, 10.2_

  - [x] 8.3 `src/router.tsx` 구현
    - `createAppRoutes()`가 `RootLayout`(`errorElement: <RouteErrorPage />`) 아래에 `/`(`MainPage`), `FEATURE_ORDER`로 만든 네 기능 경로(`PlaceholderPage`), `*`(`NotFoundPage`)를 `handle: { title }`와 함께 반환하게 한다. 라우트 lazy 로딩은 쓰지 않는다.
    - `export const router = createBrowserRouter(createAppRoutes())`를 내보낸다. 테스트에서 `createMemoryRouter(createAppRoutes(), …)`로 같은 라우트 정의를 쓴다.
    - `*` 라우트는 리다이렉트 없이 그 자리에서 `NotFoundPage`를 렌더한다.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10_

  - [x] 8.4 `App.tsx`와 `main.tsx` 연결
    - `App.tsx`를 `<MotionConfig reducedMotion="user" transition={{ duration: 0.5 }}><RouterProvider router={router} /></MotionConfig>`로 교체하고 `export default App`을 유지한다. 임포트는 `motion/react`에서 한다.
    - `main.tsx`는 `./index.css`와 `App` 임포트, `StrictMode`를 유지하는 최소 수정만 한다.
    - _Requirements: 4.8, 7.5, 7.6, 9.1, 9.9_

  - [x] 8.5 라우터 전수 테스트 작성 (`src/test/router.test.tsx`)
    - **Property 1: 정의된 라우트는 대응 페이지를 렌더링**
    - **Property 2: 정의되지 않은 경로는 항상 NotFound를 표시하고 주소를 바꾸지 않음**
    - **Property 8: 문서 제목은 항상 "{페이지 이름} - ARCANA" 형식**
    - `createMemoryRouter(createAppRoutes(), { initialEntries: [path] })`로 다섯 정의 경로를 `it.each`로 순회해 대응 페이지 콘텐츠와 `document.title`을 확인한다. `/unknown`, `/Archetype`, `/archetype/`, `/mission/1`, `/a/b/c`, `/%ED%95%9C` 등 미정의 경로 목록을 순회해 `NotFoundPage` 콘텐츠, 경로 유지, 제목 `페이지를 찾을 수 없음 - ARCANA`를 확인한다.
    - 링크 이동 후 뒤로 가기와 앞으로 가기에서 이전·다음 경로의 페이지가 표시되는지, NotFound의 메인 링크가 `/`로 이동하는지 확인한다.
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.9, 4.10**

  - [x] 8.6 `MainPage` 테스트 작성 (`src/test/MainPage.test.tsx`)
    - **Property 4: Entry DOM 순서는 뷰포트 너비와 무관하게 불변**
    - 너비 320, 767, 768, 1023, 1024, 1280, 1920px에서 `window.innerWidth`를 바꿔 `it.each`로 렌더하고, 네 Entry 루트의 `compareDocumentPosition` 순서가 항상 Archetype, Mission, Report, Fortune인지 확인한다.
    - `IntroSection` 다음의 첫 섹션 안 첫 Entry가 `archetype-entry`인지, 두 섹션의 `h2` 제목("먼저 만나볼 두 가지", "조금 더 깊이 살펴보기")이 있고 `h1`이 정확히 1개이며 비어 있지 않은지 확인한다.
    - **Validates: Requirements 2.1, 3.1, 3.16, 8.7, 10.3**

  - [x] 8.7 `PlaceholderPage`와 Fortune 테스트 작성 (`src/test/PlaceholderPage.test.tsx`)
    - 네 기능 페이지에서 기능 이름(1~30자), 설명(1~200자), 준비 중 문구가 동시에 표시되고, Header와 메인 복귀 링크가 있으며, 링크 선택 시 Main_Page로 이동하는지 확인한다.
    - `input`, `select`, `textarea`, `form`, 제출 버튼이 없는지 확인한다. `/fortune`에서 다섯 분야 이름이 순서대로 한 번씩 표시되는지 확인한다.
    - _Requirements: 3.6, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_

- [x] 9. Checkpoint - 페이지와 라우팅 확인
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. 접근성·의미 구조와 금지 항목 테스트
  - [x] 10.1 접근성·의미 구조 테스트 작성 (`src/test/a11y.test.tsx`)
    - `index.html`의 `lang="ko"`를 확인한다. 다섯 정의 경로와 미정의 경로를 순회해 `header`, `main`, `footer`가 각각 1개이고 `nav`가 1개 이상인지 확인한다.
    - 정보성 SVG는 `role="img"`와 1~150자 `aria-label`을 갖고, 장식 SVG(카드 장식, 모서리 장식, 분야 상징, `ArcaneWheel`)는 `aria-hidden="true"`인지 확인한다. 첫 Tab 초점이 "본문 바로가기" 링크인지도 확인한다.
    - `userEvent.tab()`으로 Main_Page의 상호작용 요소를 순회해 포커스 순서가 시각적 배치(문서) 순서와 같고 각 요소가 한 번씩만 포커스를 받는지 확인한다.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.7_

  - [x] 10.2 소스 규칙 검사 테스트 작성 (`src/test/sourceRules.test.ts`)
    - `src/components`, `src/pages`, `src/layouts`의 소스를 읽어 `#` 헥스 색 리터럴과 `bg-[#`, `text-[#` 임의값이 없는지 확인한다.
    - `src` 전체에 `framer-motion`, `fetch(`, `XMLHttpRequest`, `import.meta.env`, `aws`(대소문자 무시), `amplify`, `bedrock` 문자열이 없는지 확인한다. 이 테스트 파일은 검사 대상에서 제외한다.
    - `App.tsx`에 `count`, `reactLogo`, `viteLogo`, `Get started`가 없고, `package.json`의 `dependencies`에 테스트 패키지와 `fast-check`가 없는지 확인한다.
    - _Requirements: 5.7, 6.12, 9.1, 9.3, 9.9_

- [x] 11. README 실행 방법 추가
  - [x] 11.1 `README.md` 끝에 `## ARCANA 실행 방법` 절 추가
    - 편집 전에 `git fetch`를 다시 실행하고 `README.md`가 `origin/main`의 `README.md`와 같은지 확인한다. 기존 내용은 바꾸지 않고 마지막 줄 뒤에 추가만 한다. 파일 끝에 줄을 덧붙이는 방식을 쓴다.
    - 절에는 `npm install`, 개발 서버 `npm run dev`, 빌드 `npm run build`, 린트 `npm run lint`, 테스트 `npm run test`와, 정적 호스팅에서는 새로고침을 지원하려면 `/index.html`로의 SPA fallback이 필요하다는 한 줄을 적는다.
    - _Requirements: 9.4, 9.5, 9.6, 9.10_

- [x] 12. 최종 검증
  - [x] 12.1 빌드·린트·테스트 실행과 금지 항목 점검
    - `npm run build`, `npm run lint`, `npm run test`를 실행해 모두 종료 코드 0인지 확인하고, 실패하면 원인을 수정한다.
    - `git diff origin/main -- README.md`에서 추가 줄만 있고 삭제 줄(`-`로 시작, 헤더 `---` 제외)이 없는지, `git show origin/main:README.md`의 바이트가 작업 `README.md`의 접두부와 같은지 확인한다.
    - `src`, `index.html`, `package.json`에서 grep으로 확인한다: 컴포넌트의 `#` 헥스 색 리터럴 없음, `framer-motion` 없음, `fetch`·`XMLHttpRequest` 없음, `.env*` 파일과 `import.meta.env` 없음, `aws`·`amplify`·`bedrock` 없음, `fast-check` 없음, 테스트 패키지가 `devDependencies`에만 있음.
    - `git status`로 의도하지 않은 파일 삭제나 이름 변경이 없는지 확인한다.
    - _Requirements: 5.7, 6.12, 9.2, 9.3, 9.4, 9.5, 9.7, 9.8, 9.9, 9.10_

- [x] 13. 최종 Checkpoint - 전체 확인
  - Ensure all tests pass, ask the user if questions arise.
  - 사용자 확인 사항(자동 작업이 아님): `npm run dev`로 실행해 설계 문서의 수동 확인 체크리스트(320~1920px 레이아웃, 가로 스크롤 없음, 터치 영역 44px, reduced motion, 키보드 포커스 순서와 링, 실제 브라우저 대비)를 직접 확인한다.

- [x] 14. 디자인 폴리싱과 최종 정합성 검토
  - [x] 14.1 모바일 카드 잘림 해결: 카드의 고정 높이와 `overflow-y-auto`를 제거하고 높이를 콘텐츠가 결정하게 했다(설계 D10).
  - [x] 14.2 디자인 방향 확정: 다크 판타지 타로, 색상 토큰 5개(Deep Navy, Dark Purple, Gold, Ivory, Ivory Muted).
  - [x] 14.3 네 기능별 카드 레이아웃과 일러스트 차별화, 섹션 제목을 한국어로 정리("먼저 만나볼 두 가지", "조금 더 깊이 살펴보기"). Core/Secondary 용어는 내부 데이터로만 쓴다.
  - [x] 14.4 타이포그래피(본문, 한글 제목, 로고의 글꼴 3스택, 외부 웹폰트 없음), 글자 색 위계(Ivory 제목, Gold 핵심 단어와 숫자, Ivory Muted 본문과 보조 정보), 장식 요소 절제(별가루 없음, 카드마다 다른 장식).
  - [x] 14.5 최종 정합성 검토: `.kiro/steering`(product, structure, tech), requirements(변경 이력, 3.11~3.19, 6.x, 7.x, 8.x, 10.x, 요구사항 11), design, tasks를 구현 상태에 맞게 갱신했다. 사용되지 않는 `src/lib/layout.ts`와 `src/test/layout.test.ts`를 삭제했다.
  - [x] 14.6 `npm run test`, `npm run lint`, `npm run build`가 모두 통과했다.
  - [x] 14.7 선택 테스트 5개(8.5 `router.test.tsx`, 8.6 `MainPage.test.tsx`, 8.7 `PlaceholderPage.test.tsx`, 10.1 `a11y.test.tsx`, 10.2 `sourceRules.test.ts`)가 모두 구현되어 완료 처리했다. 라우트 대소문자 구분(요구사항 4.11)은 `router.test.tsx`가 확인한다.
## Notes

- 선택 작업(`*`)이던 14.7까지 모두 완료되어 미완료 작업은 없다.
- 각 작업은 요구사항 번호로 추적 가능하며, 체크포인트에서 단계별로 검증한다.
- 속성 테스트는 `fast-check` 없이 입력을 전수 열거(`it.each`)하는 방식으로 구현한다.
- 단위 테스트는 구체적 예시와 경계 조건을 검증한다.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.4"] },
    { "id": 3, "tasks": ["3.1", "3.2", "4.1", "4.2", "4.3"] },
    { "id": 4, "tasks": ["3.3", "4.4", "4.5", "6.1", "6.2", "6.3", "6.4", "6.5"] },
    { "id": 5, "tasks": ["3.4", "3.5", "6.6", "6.7", "6.8", "6.9"] },
    { "id": 6, "tasks": ["6.10", "6.11", "8.1", "8.2"] },
    { "id": 7, "tasks": ["8.3"] },
    { "id": 8, "tasks": ["8.4", "8.5", "8.6", "8.7", "10.1", "10.2"] },
    { "id": 9, "tasks": ["11.1"] },
    { "id": 10, "tasks": ["12.1"] }
  ]
}
```
