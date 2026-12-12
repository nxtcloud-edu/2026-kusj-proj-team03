# Project Structure

```
index.html            Vite 진입 HTML (lang="ko", title "ARCANA"), /src/main.tsx 로드
vite.config.ts        Vite + @vitejs/plugin-react + @tailwindcss/vite, vitest(jsdom) 설정
eslint.config.js      ESLint flat config
tsconfig.json         tsconfig.app.json(src)과 tsconfig.node.json(도구)을 참조
public/               URL로 참조하는 정적 파일 (favicon.svg, icons.svg)
src/
  main.tsx            React 루트, ./index.css 임포트
  App.tsx             MotionConfig(reducedMotion="user") + RouterProvider
  App.css             사용하지 않는 빈 파일 (Vite 템플릿 스타일 제거 후 유지)
  index.css           Tailwind 진입, @theme 토큰(색 5개, 글꼴 3개), 전역 기본 스타일, 카드 표면 클래스
  router.tsx          createAppRoutes(), createBrowserRouter
  routes.ts           경로 상수, 문서 제목 형식(formatTitle)
  assets/             Vite 템플릿 이미지 (hero.png, react.svg, vite.svg). 사용하지 않지만 삭제하지 않는다
  layouts/
    RootLayout.tsx    본문 바로가기 링크, Header, main#main, Footer, ScrollRestoration, 문서 제목 갱신
  pages/
    MainPage.tsx      IntroSection + 두 섹션(제목 포함)의 Entry 4개
    PlaceholderPage.tsx  기능 준비 중 화면 (featureKey로 데이터 선택)
    NotFoundPage.tsx, RouteErrorPage.tsx
  components/
    Header.tsx, Navigation.tsx, MobileMenu.tsx, Footer.tsx
    IntroSection.tsx  히어로 (로고, 소개, CTA, 카드 두 장, ArcaneWheel)
    EntryCard.tsx     variant와 art.name에 따라 네 가지 카드 레이아웃으로 분기
    ArchetypeEntry.tsx, MissionEntry.tsx, ReportEntry.tsx, FortuneEntry.tsx   데이터만 연결하는 얇은 래퍼
    CardArt.tsx       인라인 SVG 카드 그림 6종 (aria-label 필수 전달)
    ArcaneWheel.tsx   히어로와 푸터 뒤의 장식 문양 (aria-hidden)
    Icons.tsx         화살표, 메뉴, 닫기 아이콘 (aria-hidden)
    MotionBoundary.tsx  motion 렌더 오류 시 정적 fallback만 표시
  data/
    features.ts       네 기능의 문구, 경로, variant, art 라벨, 운세 카테고리
    theme.ts          THEME_COLORS (index.css @theme과 같은 값)
    colorPairs.ts     허용된 텍스트/UI 색상 조합과 최소 대비
  lib/
    emphasize.tsx     문장 속 핵심 단어에만 색 클래스를 입히는 유틸
  test/               vitest 테스트와 setup, contrast.ts(테스트 전용 대비 계산)
.kiro/
  steering/           AI steering 문서 (이 폴더)
  specs/arcana-main-site/   requirements.md, design.md, tasks.md
```

## Conventions

- 앱 코드는 모두 `src/`에 둔다. Node 쪽 설정 파일은 저장소 루트에 둔다.
- 색상은 `@theme` 토큰 이름(`bg-deep-navy`, `text-gold`, `border-ivory/20` 등)으로만 참조한다. 컴포넌트에 `#` HEX 색 리터럴을 쓰지 않는다. 투명도는 Tailwind 슬래시(`/20`)나 `color-mix(in srgb, var(--color-…) N%, transparent)`로 만든다.
- 카드 표면 그라데이션은 `src/index.css`의 `.surface-archetype`, `.surface-mission`, `.surface-report`, `.surface-fortune`에 모은다. 컴포넌트 CSS 파일은 따로 두지 않는다 (Tailwind 유틸리티 우선).
- 카드와 그 안의 텍스트에는 **고정 높이(`h-숫자`)와 내부 스크롤(`overflow-y-auto`)을 쓰지 않는다.** 높이는 콘텐츠가 정한다. (`h-full`로 같은 줄 카드의 높이를 맞추는 것은 허용)
- 장식 SVG와 장식 요소는 `aria-hidden="true"`와 `pointer-events-none`을 붙인다. 정보를 전달하는 그림만 `role="img"`와 `aria-label`을 가진다.
- 카드 전체가 눌리도록 링크에 `after:absolute after:inset-0`을 쓰는 방식이며, 키보드 포커스 대상은 카드당 링크 하나다.
- 모션은 `motion/react`에서만 가져온다. 이동과 크기 변화는 reduced motion에서 꺼지거나 줄어들어야 한다. CSS 애니메이션은 `prefers-reduced-motion: no-preference` 안에서만 정의한다.
- Do not edit `node_modules/` or `dist/`.
- 새 폴더를 만들면 이 파일을 갱신한다.
