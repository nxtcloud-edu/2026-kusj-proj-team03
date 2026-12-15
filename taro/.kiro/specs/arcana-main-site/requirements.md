# Requirements Document

## Introduction

(소개)

ARCANA는 타로 카드를 활용해 사용자의 흥미를 유발하고, 생성형 AI로 자기성찰과 목표 설정을 지원하는 웹 애플리케이션이다. 주요 사용자는 대학생이다. 서비스는 네 가지 기능(나의 운명 아키타입, 오늘의 운명 미션, AI 신년 리포트, 분야별 타로 운세)으로 구성된다.

이번 개발 범위는 기본 웹사이트와 메인 화면으로 한정한다. 범위에는 로고, 상단 내비게이션, 서비스 소개 영역, 네 기능의 진입 영역, 각 기능으로 이동하는 페이지 라우팅이 포함된다. 각 기능의 실제 동작은 구현하지 않고 기본 안내 화면(placeholder)으로 대체한다. AWS, Amazon Bedrock, 실제 AI 호출은 구현하지 않으며, 관련 SDK·패키지, 환경 변수, 네트워크 요청도 추가하지 않는다. 각 기능 페이지는 기본 안내 화면으로만 구성한다.

기술 스택은 React, TypeScript, Vite, React Router, Framer Motion, Tailwind CSS이다. 기존 프로젝트 구조를 최대한 유지하고, 기존 README.md의 팀 프로젝트 정보를 보존하며, 불필요한 라이브러리와 복잡한 기능을 추가하지 않는다. 최종 배포는 AWS Amplify Hosting을 사용할 예정이지만, 이번 범위에서는 배포 설정을 구현하지 않는다.

## 최종 디자인 정합성 반영 (변경 이력)

초기 요구사항 작성 이후 사용자의 디자인 지시에 따라 구현이 바뀌었다. 최종 정합성 검토에서 아래 항목을 구현 상태에 맞게 갱신했다. 요구사항을 임의로 폐기한 것이 아니라, 사용자가 명시적으로 바꾼 방향을 반영한 것이다.

| 항목 | 초기 요구사항 | 최종 상태 | 근거 |
|---|---|---|---|
| 카드 높이 (3.12, 8.7) | Core 카드 면적이 Secondary의 1.5배 이상(고정 높이 기반) | 카드 높이는 **콘텐츠가 결정**. 중요도 차이는 배치, 표현 방식, 크기로 표현 (3.12, 3.17 참조) | 모바일에서 고정 높이가 콘텐츠를 잘랐고, 사용자가 고정 높이와 카드 내부 스크롤을 금지했다 |
| Gold 강조 방식 (3.13, 6.3, 6.9) | Core는 Gold 테두리와 Gold 제목, 작은 글자에 Gold 금지 | Gold는 핵심 단어, 중요한 숫자, 얇은 장식에 **선택적**으로 사용. 작은 글자의 Gold도 실측 AA(4.5:1) 충족 시 허용 | 사용자가 글자 색 위계 개선을 요청했고 Gold 대비가 7.33~8.95:1이다 |
| Card_Frame (6.6) | 모든 카드 시각 요소에 동일한 Card_Frame 적용 | 폐기. 기능별 카드 표면과 장식으로 대체 (Card_Surface) | 사용자가 네 카드에 같은 테두리와 장식을 반복하지 말라고 지시했다 |
| 태블릿 배치 (8.2) | Core 2개를 한 행에 2열 | 768~1023px에서 Core는 **1열 전체 너비**(가로형 구성), Secondary는 2열 | 현재 구현. Core 카드가 가로로 긴 구성이라 2열이면 좁다 |
| 최대 너비 (8.3) | 1280px | 콘텐츠 최대 너비 **1152px**(`max-w-6xl`) | 현재 구현 |
| 헤더 (설계 D8) | sticky 아님 | 상단 고정(sticky). CTA 이동 시 카드 상단이 가려지지 않도록 `scroll-mt-24` | 현재 구현 |
| hover 강조 (7.3) | 확대 1.05배 또는 위로 8px | Core만 위로 4px, 확대(scale) 사용 안 함 | 확대는 이웃 카드와 겹친다 |
| 글꼴 (6.11, 6.12) | 한글 글꼴 2개 | 본문, 한글 제목, 로고 **3개 스택** (외부 웹폰트 없음) | 사용자의 타이포그래피 지시 |

## Glossary

(용어집)

- **ARCANA_Site**: 이번 범위에서 개발하는 ARCANA 웹 애플리케이션 전체
- **Header**: 모든 페이지 상단에 표시되는 ARCANA 로고와 내비게이션 영역
- **Logo**: "ARCANA" 문구로 구성된 서비스 로고
- **Navigation**: Header 안에서 각 페이지로 이동하는 링크 모음
- **Mobile_Menu**: 좁은 화면에서 Navigation을 펼치고 접는 메뉴
- **Main_Page**: 경로 `/`에 표시되는 메인 화면
- **Intro_Section**: Main_Page에서 ARCANA 서비스를 소개하는 영역
- **Entry_Section**: Main_Page에서 하나의 기능으로 진입시키는 영역. Archetype_Entry, Mission_Entry, Report_Entry, Fortune_Entry 네 종류가 있다.
- **Core_Entry**: 시각적으로 강조되는 핵심 진입 영역. Archetype_Entry와 Mission_Entry가 해당한다. 색면 배경, 큰 제목, 큰 일러스트, 버튼으로 구성한다. "Core"는 내부 데이터 구분이며 화면에 표시하지 않는다.
- **Secondary_Entry**: 글 중심의 가벼운 형태로 표시되는 보조 진입 영역. Report_Entry와 Fortune_Entry가 해당한다. 면 배경 없이 선 위에 놓이거나 윤곽선 패널로 표시하고 링크는 밑줄 텍스트 링크이다. "Secondary"는 내부 데이터 구분이며 화면에 표시하지 않는다.
- **Archetype_Entry**: "나의 운명 아키타입" 진입 영역
- **Mission_Entry**: "오늘의 운명 미션" 진입 영역
- **Report_Entry**: "AI 신년 리포트" 진입 영역
- **Fortune_Entry**: "분야별 타로 운세" 진입 영역
- **Feature_Page**: 네 기능 각각에 대응하는 페이지. 이번 범위에서는 Placeholder_Page로 구현한다.
- **Placeholder_Page**: 기능이 아직 구현되지 않았음을 알리는 기본 안내 화면
- **Router**: React Router 기반 페이지 라우팅 구성 요소
- **NotFound_Page**: 정의되지 않은 경로에 표시되는 안내 화면
- **Card_Surface**: 카드의 배경, 얇은 Gold 투명도 테두리, 기능별 장식(코너 장식, 괄호, 괘선 등)으로 이루어진 카드 표면. 기능마다 다르게 구성한다. (초기 요구사항의 Card_Frame을 대체한다.)
- **Card_Art**: 카드 형태의 인라인 SVG 일러스트. 6종(archetype, mission, report, fortune, intro-1, intro-2)이며 비율과 구도가 서로 다르다.
- **Theme**: 딥 네이비, 다크 퍼플, 골드, 아이보리 및 밝은 중립색을 사용하는 다크 판타지 타로 분위기의 시각 디자인
- **Emphasis**: 제목이나 본문 안의 핵심 단어에만 Gold 또는 Ivory 색을 입히는 부분 강조
- **Deep_Navy**: 페이지 배경(메인 배경)에 사용하는 딥 네이비 색상
- **Dark_Purple**: 카드 및 콘텐츠 영역 배경에 사용하는 다크 퍼플 색상
- **Gold**: 로고, 제목 속 핵심 단어와 중요한 숫자, 얇은 장식선과 테두리, 일러스트 포인트, 주요 버튼 면에 선택적으로 사용하는 골드 색상
- **Ivory_Neutral**: 아이보리 및 밝은 중립색 역할. Ivory와 Ivory_Muted 두 토큰이 이 역할에 속한다.
- **Ivory**: 본문 기본 텍스트에 사용하는 아이보리 토큰
- **Ivory_Muted**: 보조 본문에 사용하는 밝은 중립색 토큰
- **Mobile_Viewport**: 너비 767px 이하의 화면
- **Tablet_Viewport**: 너비 768px 이상 1023px 이하의 화면
- **Desktop_Viewport**: 너비 1024px 이상의 화면
- **README**: 프로젝트 루트의 README.md 파일

## Requirements

(요구사항)

### 요구사항 1: 로고와 상단 내비게이션

**User Story:** 사용자로서, 모든 페이지 상단에서 로고와 내비게이션을 보고 싶다. 그래야 원하는 기능으로 쉽게 이동할 수 있다.

#### 인수 조건

1. THE Header SHALL 모든 페이지의 화면 최상단에 Logo와 Navigation을 표시하며, 페이지를 스크롤해도 화면 상단에 고정(sticky)된다.
2. WHEN 사용자가 Logo를 선택하면, THE Router SHALL 경로 `/`의 Main_Page로 이동시킨다.
3. THE Navigation SHALL "나의 운명 아키타입", "오늘의 운명 미션", "AI 신년 리포트", "타로 운세"의 네 링크를 이 순서로 표시한다.
4. WHEN 사용자가 Navigation의 링크를 선택하면, THE Router SHALL 500ms 이내에 해당 링크에 대응하는 Feature_Page로 이동시킨다.
5. WHILE 현재 경로가 Navigation 링크의 경로와 일치하면, THE Navigation SHALL 일치하는 링크 1개만 나머지 3개 링크와 다른 글자 색상 또는 밑줄 중 하나 이상으로 구분하여 표시하되, 활성 링크는 Ivory 텍스트에 Gold 밑줄을 조합하여 구분하고 작은 글자의 Gold 텍스트 색은 사용하지 않으며, 해당 링크에 `aria-current="page"` 속성을 제공한다.
6. WHILE 화면 너비가 Mobile_Viewport 기준(767px 이하)이면, THE Header SHALL Navigation 링크를 숨기고 Mobile_Menu 열기 버튼을 표시한다.
7. WHEN 사용자가 닫힌 상태의 Mobile_Menu 열기 버튼을 선택하면, THE Mobile_Menu SHALL 네 링크를 Navigation과 같은 순서로 표시한다.
8. WHEN 사용자가 Mobile_Menu에서 링크를 선택하면, THE Router SHALL 해당 Feature_Page로 이동시키고 THE Mobile_Menu SHALL 닫힌다.
9. WHILE Mobile_Menu 열기 버튼이 표시되는 동안, THE Mobile_Menu SHALL 열기 버튼의 `aria-expanded` 속성을 메뉴가 열려 있으면 `true`, 닫혀 있으면 `false`로 제공한다.
10. WHEN 사용자가 열린 상태의 Mobile_Menu 열기 버튼을 다시 선택하거나 Esc 키를 누르면, THE Mobile_Menu SHALL 닫힌다.

### 요구사항 2: 서비스 소개 영역

**User Story:** 처음 방문한 대학생으로서, ARCANA가 어떤 서비스인지 알고 싶다. 그래야 서비스를 이용할지 판단할 수 있다.

#### 인수 조건

1. THE Main_Page SHALL Header 바로 아래에 Intro_Section을 표시하며, Header 하단 경계와 Intro_Section 상단 경계 사이에 다른 요소를 두지 않는다.
2. THE Intro_Section SHALL 서비스 이름 "ARCANA", 1문장(최대 60자)의 서비스 소개 문구, 그리고 타로 카드를 활용한 자기성찰과 목표 설정 지원이라는 서비스 목적 문구(최대 100자)를 모두 텍스트로 표시한다.
3. THE Intro_Section SHALL 타로 카드 이미지 또는 카드 형태의 시각 요소를 1개 이상 4개 이하로 포함하며, 정보를 전달하는 카드 시각 요소는 `img` 요소이면 `alt`, 인라인 SVG이면 `role="img"`와 비어 있지 않은 `aria-label`로 대체 텍스트를 제공한다.
4. THE Intro_Section SHALL 주요 행동 유도 버튼을 정확히 1개 표시하며, 버튼 라벨은 최대 20자로 한다.
5. WHEN 사용자가 주요 행동 유도 버튼을 선택하면, THE Main_Page SHALL 1초 이내에 첫 번째 Entry_Section이 고정된 Header에 가려지지 않고 뷰포트 상단에 위치하도록(`scroll-margin-top` 96px) 화면을 이동시킨다.
6. IF 타로 카드 이미지 로딩에 실패하면, THEN THE Intro_Section SHALL 대체 텍스트 또는 카드 형태의 대체 시각 요소를 표시하고 서비스 이름, 소개 문구, 서비스 목적, 주요 행동 유도 버튼의 표시를 유지한다.
7. IF 첫 번째 Entry_Section이 존재하지 않는 상태에서 사용자가 주요 행동 유도 버튼을 선택하면, THEN THE Main_Page SHALL 화면 위치를 변경하지 않고 현재 상태를 유지한다.

### 요구사항 3: 기능 진입 영역 구성

**User Story:** 사용자로서, 메인 화면에서 네 가지 기능을 한눈에 보고 싶다. 그래야 원하는 기능을 바로 선택할 수 있다.

#### 인수 조건

1. THE Main_Page SHALL Intro_Section 아래에 Archetype_Entry, Mission_Entry, Report_Entry, Fortune_Entry를 이 순서(Archetype → Mission → Report → Fortune)로 각각 1개씩, 총 4개 표시한다. 첫 번째 섹션 "먼저 만나볼 두 가지"(설명: "나를 알아보고, 오늘의 작은 변화를 시작해 보세요.")에 Archetype_Entry와 Mission_Entry를, 두 번째 섹션 "조금 더 깊이 살펴보기"(설명: "한 해를 돌아보거나, 지금 궁금한 주제를 타로로 풀어보세요.")에 Report_Entry와 Fortune_Entry를 배치한다. 각 섹션은 `h2` 제목과 설명을 가지며 `aria-labelledby`로 제목과 연결한다.
2. THE Entry_Section SHALL 기능 이름 1개(최대 20자), 기능 설명 1문장 이상(최대 120자), 카드 형태의 시각 요소 1개, 해당 Feature_Page로 이동하는 링크 1개를 포함한다.
3. THE Archetype_Entry SHALL 간단한 질문에 답하면 메이저 아르카나 22장 중 자신을 상징하는 카드를 받는다는 설명을 표시한다.
4. THE Mission_Entry SHALL 타로 카드를 뽑고 카드 키워드에 맞는 일일 미션을 추천받으며 미션의 분야와 난이도를 선택할 수 있다는 설명을 표시한다.
5. THE Report_Entry SHALL 올해의 성과, 아쉬웠던 점, 새해 목표를 입력하면 AI가 새로운 목표와 실천 과제를 추천한다는 설명을 표시한다.
6. THE Fortune_Entry SHALL 연애운, 금전운, 학업운, 진로운, 대인관계운의 다섯 분야를 이 순서로 표시한다.
7. WHEN 사용자가 Entry_Section의 이동 링크를 선택하면, THE Router SHALL 선택 후 1초 이내에 해당 Entry_Section에 대응하는 Feature_Page로 이동시킨다.
8. WHERE 사용자의 입력 장치가 키보드이면, THE Entry_Section SHALL 이동 링크에 Tab 키로 초점을 맞출 수 있게 하고, 초점을 받은 링크에 초점이 없을 때와 구별되는 2px 이상 두께의 윤곽선을 표시한다.
9. WHERE 사용자의 입력 장치가 키보드이면, WHEN 이동 링크에 초점이 있는 상태에서 사용자가 Enter 키를 누르면, THE Router SHALL 해당 Entry_Section에 대응하는 Feature_Page로 1초 이내에 이동시킨다.
10. IF 이동 대상 Feature_Page를 불러오지 못하면, THEN THE Router SHALL 현재 Main_Page 화면을 유지하고 이동에 실패했음을 알리는 오류 메시지를 표시한다.
11. THE Main_Page SHALL Archetype_Entry와 Mission_Entry를 Core_Entry로, Report_Entry와 Fortune_Entry를 Secondary_Entry로 내부적으로 구분(`data-variant="core"` 또는 `"secondary"`)하여 표시하되, "Core", "Secondary" 같은 개발 용어를 화면에 노출하지 않는다.
12. THE Core_Entry SHALL 중요도를 크기뿐 아니라 정보의 배치와 표현 방식으로 Secondary_Entry와 구분한다. Core_Entry는 Dark_Purple 계열의 면 배경과 큰 제목(36px, sm 이상 48px), 큰 카드 그림(`size="lg"`), 눈에 띄는 버튼을 쓰고, 데스크톱에서 12열 그리드의 7:5 비율로 첫 섹션에 배치한다. (초기의 "면적 1.5배 이상" 기준을 대체한다.)
13. THE Core_Entry SHALL Gold를 면 전체가 아닌 핵심 단어, 얇은 장식선, 일러스트 포인트, 버튼 면에 선택적으로 적용한다. Archetype_Entry와 Mission_Entry는 서로 다른 표면, 모서리 모양, 버튼 형태를 가진다.
14. THE Secondary_Entry SHALL 면 배경 없이 선 위에 놓인 글(Report_Entry) 또는 윤곽선 패널(Fortune_Entry)로 표시하고, 작은 카드 그림(`size="sm"`), 24~28px 제목, 밑줄 텍스트 링크를 쓴다.
15. THE Entry_Section SHALL Core_Entry와 Secondary_Entry 모두에 동일하게 해당 Feature_Page로 이동하는 링크 1개를 제공한다.
16. THE Main_Page SHALL 화면 배치와 관계없이 DOM 순서와 보조기기 읽기 순서를 Archetype_Entry, Mission_Entry, Report_Entry, Fortune_Entry 순서로 유지한다.
17. THE Entry_Section SHALL 카드 높이를 콘텐츠 길이에 따라 자동으로 결정하며, 카드나 그 안의 텍스트·그림·버튼에 고정 높이(`h-숫자`)와 내부 스크롤(`overflow-y: auto|scroll`)을 적용하지 않는다. 제목, 설명, 그림, 이동 링크는 어떤 화면 너비(320px 이상)에서도 잘리거나 가려지지 않고 모두 표시된다. 같은 행의 카드가 높이를 맞추는 것(`h-full`)은 허용한다.
18. THE Entry_Section SHALL 네 기능을 서로 다른 구성으로 표현한다. Archetype_Entry는 뒤집힌 카드 곁에서 드러난 한 장과 Gold 모서리 장식(발견), Mission_Entry는 나침반과 점선 궤적이 있는 계단 그림과 Gold 분할 버튼(행동과 방향), Report_Entry는 이중 괘선과 점검 목록에서 목표로 이어지는 그림(기록과 회고), Fortune_Entry는 분야별 상징이 있는 작은 카드 타일(탐색과 선택)을 쓴다.
19. THE Fortune_Entry SHALL 다섯 분야(연애운, 금전운, 학업운, 진로운, 대인관계운)를 각각 고유한 상징 아이콘이 있는 작은 카드 타일로 모두 표시한다. 타일은 `li` 요소이며 텍스트는 분야 이름만 가진다(상징은 `aria-hidden`).

### 요구사항 4: 페이지 라우팅

**User Story:** 사용자로서, 각 기능에 해당하는 주소로 이동하고 싶다. 그래야 브라우저의 뒤로 가기와 주소 공유를 사용할 수 있다.

#### 인수 조건

1. WHEN 사용자가 경로 `/`에 접근하면, THE Router SHALL Main_Page를 표시한다.
2. WHEN 사용자가 경로 `/archetype`에 접근하면, THE Router SHALL 나의 운명 아키타입 Feature_Page를 표시한다.
3. WHEN 사용자가 경로 `/mission`에 접근하면, THE Router SHALL 오늘의 운명 미션 Feature_Page를 표시한다.
4. WHEN 사용자가 경로 `/report`에 접근하면, THE Router SHALL AI 신년 리포트 Feature_Page를 표시한다.
5. WHEN 사용자가 경로 `/fortune`에 접근하면, THE Router SHALL 타로 운세 Feature_Page를 표시한다.
6. IF 사용자가 경로 `/`, `/archetype`, `/mission`, `/report`, `/fortune` 외의 경로에 접근하면, THEN THE Router SHALL NotFound_Page를 표시하고 주소창의 경로를 변경하지 않는다.
7. THE NotFound_Page SHALL Main_Page(`/`)로 이동하는 링크를 표시하며, 사용자가 이 링크를 선택하면 THE Router SHALL Main_Page를 표시한다.
8. WHEN 사용자가 앱 내 링크로 페이지를 이동하면, THE Router SHALL 브라우저의 전체 페이지 새로고침 없이 500밀리초 이내에 대상 페이지를 표시한다.
9. WHEN 사용자가 브라우저의 뒤로 가기 또는 앞으로 가기를 사용하면, THE Router SHALL 500밀리초 이내에 브라우저 기록상 이전 또는 다음 경로에 해당하는 페이지를 표시한다.
10. WHEN 페이지가 전환되면, THE ARCANA_Site SHALL 문서 제목을 "{페이지 이름} - ARCANA" 형식으로 갱신한다. 페이지 이름은 Main_Page는 "메인", 나의 운명 아키타입은 "나의 운명 아키타입", 오늘의 운명 미션은 "오늘의 운명 미션", AI 신년 리포트는 "AI 신년 리포트", 타로 운세는 "타로 운세", NotFound_Page는 "페이지를 찾을 수 없음"으로 한다.
11. THE Router SHALL 정의된 경로(`/archetype`, `/mission`, `/report`, `/fortune`)를 **대소문자를 구분해** 비교한다. 따라서 `/Archetype`, `/MISSION` 같은 경로는 NotFound_Page를 표시한다. 끝 슬래시만 다른 `/archetype/`은 React Router 기본 동작에 따라 같은 페이지로 연결하고 주소는 바꾸지 않는다.

### 요구사항 5: 기능 안내 화면(Placeholder)

**User Story:** 사용자로서, 아직 준비되지 않은 기능의 상태를 알고 싶다. 그래야 빈 화면이나 오류로 오해하지 않는다.

#### 인수 조건

1. WHEN 사용자가 준비되지 않은 기능의 Placeholder_Page에 진입하면, THE Placeholder_Page SHALL 해당 기능의 이름(1~30자), 기능 설명(1~200자), 준비 중임을 알리는 문구를 화면에 동시에 표시한다.
2. WHEN 사용자가 Placeholder_Page에 진입하면, THE Placeholder_Page SHALL 화면 표시 후 1초 이내에 Main_Page로 돌아가는 링크를 표시한다.
3. WHEN 사용자가 Main_Page로 돌아가는 링크를 선택하면, THE ARCANA_Site SHALL 1초 이내에 Main_Page를 표시한다.
4. WHEN 사용자가 Placeholder_Page에 진입하면, THE Placeholder_Page SHALL Header를 함께 표시한다.
5. WHEN 사용자가 Fortune Feature_Page에 진입하면, THE Fortune Feature_Page SHALL 연애운, 금전운, 학업운, 진로운, 대인관계운의 다섯 분야 이름을 이 순서대로 각각 한 번씩 표시한다.
6. THE Placeholder_Page SHALL 입력 양식(텍스트 입력, 선택, 제출 버튼 포함)과 AI 호출 동작을 포함하지 않는다.
7. THE ARCANA_Site SHALL 이번 범위에서 AWS, Amazon Bedrock, 실제 AI 호출을 구현하지 않으며, 관련 SDK·패키지, 환경 변수, 네트워크 요청을 추가하지 않고, Placeholder_Page를 표시하는 동안 AWS 서비스 및 외부 AI 서비스에 네트워크 요청을 0건 보낸다.
8. THE Feature_Page SHALL 이번 범위에서 Placeholder_Page 기본 안내 화면으로만 구성한다.

### 요구사항 6: 시각 디자인 테마

**User Story:** 사용자로서, 신비롭고 고급스러운 타로 분위기를 느끼고 싶다. 그래야 서비스에 몰입할 수 있다.

#### 인수 조건

1. THE ARCANA_Site SHALL 모든 페이지의 메인 배경(페이지 배경)에 Deep_Navy를 적용한다.
2. THE ARCANA_Site SHALL 카드 및 콘텐츠 영역의 배경에 Dark_Purple을 적용한다.
3. THE ARCANA_Site SHALL 강조 요소(핵심 단어, 중요한 숫자), 얇은 테두리와 장식선(Card_Surface 장식 포함), 일러스트 포인트, 주요 버튼 면에 Gold를 선택적으로 적용하며, 모든 텍스트와 모든 테두리에 반복해서 적용하지 않는다.
4. THE ARCANA_Site SHALL 본문 텍스트에 Ivory_Neutral 역할의 Ivory 또는 Ivory_Muted를 적용한다.
5. THE ARCANA_Site SHALL 모든 페이지에서 각 색상 역할에 동일한 색상 값을 적용한다.
6. THE Entry_Section SHALL 네 카드에 기능별로 서로 다른 Card_Surface를 적용한다. 같은 테두리, 같은 장식, 같은 그림 구도를 네 카드에 반복하지 않는다. 장식은 콘텐츠를 강조할 때만 쓰며 콘텐츠보다 먼저 눈에 띄지 않는다. 화면 전체에 흩뿌려지는 별가루 장식과 과도한 글로우, 화면 전체를 덮는 보라색 그라데이션은 사용하지 않는다.
7. THE Intro_Section SHALL 첫 뷰포트에 카드 시각 요소를 1개 이상 표시한다.
8. THE ARCANA_Site SHALL 본문 텍스트(Ivory와 Ivory_Muted 토큰 모두)와 Deep_Navy 배경 및 Dark_Purple 배경 사이에 WCAG 2.1 AA 기준에 따라 4.5:1 이상의 명도 대비를 제공하며, 큰 텍스트(24px 이상 또는 18.66px 이상 굵은 글씨)는 3:1 이상을 제공한다.
9. WHERE Gold가 텍스트 색상으로 사용되면, THE ARCANA_Site SHALL 해당 텍스트와 실제 배경 사이에 4.5:1 이상의 명도 대비를 제공한다. 실측 대비는 Gold 대 Deep_Navy 8.95:1, Gold 대 Dark_Purple 7.33:1이며, 조명(Ivory 12%)이 겹친 Dark_Purple 위에서도 4.5:1 이상이므로 작은 글자의 핵심 단어와 숫자에도 사용할 수 있다. 단, THE ARCANA_Site SHALL Gold를 모든 텍스트에 반복하지 않고 로고, 제목 속 핵심 단어, 중요한 숫자, 일러스트 포인트에만 선택적으로 사용한다. 본문과 내비게이션 링크의 기본 색은 Ivory 또는 Ivory_Muted이다. (초기의 "큰 텍스트에만 사용" 제한을 대체한다.)
10. THE ARCANA_Site SHALL UI 요소, 테두리, 초점 표시와 인접 배경 사이에 3:1 이상의 명도 대비를 제공한다.
11. THE ARCANA_Site SHALL 한글 글꼴을 지정하고, 지정한 글꼴이 로드되지 않으면 시스템 기본 한글 글꼴로 대체하여 한글 텍스트가 깨지거나 빈 글리프(□) 없이 표시되도록 한다. 외부 웹폰트와 CDN은 사용하지 않는다.
12. THE ARCANA_Site SHALL Theme의 색상 역할 4종(Deep_Navy, Dark_Purple, Gold, Ivory_Neutral)과 색상 토큰 정확히 5개(Deep_Navy `#0B1026`, Dark_Purple `#2A1B4D`, Gold `#D4AF37`, Ivory `#F5EFE0`, Ivory_Muted `#C9C2D9`), 글꼴 값(본문, 제목, 로고)을 Tailwind CSS v4의 `@theme`에서 이름이 있는 값으로 정의하고, 컴포넌트에서는 해당 이름으로만 참조한다. 투명도와 그라데이션은 이 토큰을 기반으로만 만들고(`color-mix`, 슬래시 투명도) 새 HEX 색을 추가하지 않는다. 그림자는 색상 토큰이 아닌 중립 검정 투명도를 쓸 수 있다.
13. THE ARCANA_Site SHALL 실제로 사용하는 모든 텍스트-배경 색상 조합과 UI 요소-배경 색상 조합에 대해 명도 대비 비율을 계산하여 6.8~6.10의 기준 충족을 확인한다.
14. IF 실제로 사용하는 조합의 명도 대비가 해당 기준(4.5:1, 큰 텍스트 3:1, UI 요소 3:1) 미만이면, THEN THE ARCANA_Site SHALL 해당 조합을 Theme에서 허용하지 않고 기준을 만족하는 색상 조합으로 대체한다.

### 요구사항 7: 애니메이션

**User Story:** 사용자로서, 부드러운 화면 효과를 보고 싶다. 그래야 신비로운 분위기를 느낄 수 있다.

#### 인수 조건

1. WHEN Main_Page가 처음 표시되면, THE Intro_Section SHALL Framer Motion(`motion/react`)으로 투명도 0에서 1로, 아래 10px에서 제자리로 변하는 등장 애니메이션을 0.3초 이상 1초 이하(0.7초)의 지속 시간으로 1회 재생한다.
2. WHEN Entry_Section의 표시 영역 중 10% 이상이 뷰포트에 들어오면, THE Entry_Section SHALL Framer Motion으로 투명도 0에서 1로 변하는 등장 애니메이션을 0.3초 이상 1초 이하의 지속 시간으로 페이지 로드당 1회만 재생한다. (키가 큰 카드가 작은 화면에서도 재생되도록 기준을 20%에서 10%로 낮췄다.)
3. WHEN 사용자가 Core_Entry 카드 위에 포인터를 올리면, THE Core_Entry SHALL 카드를 위쪽 4px 이동시키는 강조 효과를 0.3초 이내에 적용한다. 크기를 키우는 효과(scale)는 이웃 카드와 겹치므로 쓰지 않는다. Secondary_Entry는 카드가 움직이지 않고 링크 화살표만 오른쪽으로 4px 이동한다.
4. WHEN 사용자의 포인터가 Entry_Section의 카드 밖으로 벗어나면, THE Entry_Section SHALL 해당 카드를 강조 효과 적용 전 상태로 0.3초 이내에 되돌린다.
5. WHERE 사용자 환경이 동작 줄이기(prefers-reduced-motion: reduce) 설정을 사용하면, THE ARCANA_Site SHALL 등장 애니메이션에서 위치 이동과 크기 변화를 적용하지 않고 투명도 변화만 허용하며, 강조 효과(카드 상승, 화살표 이동)를 적용하지 않고, CSS 애니메이션(히어로 문양의 느린 회전)과 부드러운 스크롤(`scroll-behavior: smooth`)을 끈다. CSS 애니메이션은 `prefers-reduced-motion: no-preference` 조건 안에서만 정의한다.
6. THE ARCANA_Site SHALL 각 애니메이션의 지속 시간을 1초 이하로 제한한다.
7. IF Framer Motion 애니메이션 실행에 실패하면, THEN THE ARCANA_Site SHALL 애니메이션 없이 Intro_Section과 Entry_Section의 콘텐츠를 모션 컴포넌트를 사용하지 않는 일반 React 요소로 투명도 1의 상태로 즉시 표시하며, 실행에 실패한 모션 컴포넌트를 다시 렌더링하지 않는다.

### 요구사항 8: 반응형 레이아웃

**User Story:** 사용자로서, 모바일과 PC 어디에서나 편하게 보고 싶다. 그래야 기기에 관계없이 서비스를 이용할 수 있다.

#### 인수 조건

1. WHILE 화면 너비가 320px 이상 767px 이하(Mobile_Viewport)이면, THE Main_Page SHALL 네 Entry_Section을 Archetype, Mission, Report, Fortune 순서를 유지하여 1열로 배치한다. Archetype_Entry는 그림이 글보다 먼저 보이고, Fortune_Entry의 분야 타일은 640px 미만에서 2열(5개 타일이 2, 2, 1개 행)로 배치한다.
2. WHILE 화면 너비가 768px 이상 1023px 이하(Tablet_Viewport)이면, THE Main_Page SHALL Core_Entry 2개를 전체 너비의 1열로 위아래에 배치하고(Archetype_Entry는 글 왼쪽, 그림 오른쪽의 가로형 구성) Secondary_Entry 2개를 그 아래 행에 2열로 배치한다. Fortune_Entry의 분야 타일은 640px 이상에서 3열(3개, 2개 행)이다.
3. WHILE 화면 너비가 1024px 이상(Desktop_Viewport)이면, THE Main_Page SHALL Core_Entry 2개를 상단에 12열 그리드의 7:5 비율로 나란히 크게 배치하고 Secondary_Entry 2개를 하단에 2열로 배치하며, 콘텐츠 최대 너비를 1152px(`max-w-6xl`)로 제한하고 가로 중앙에 정렬한다. Intro_Section은 12열 그리드의 7:5 비율로 글과 카드 그림을 나란히 배치한다.
4. WHILE 화면 너비가 320px 이상이면, THE ARCANA_Site SHALL 문서 전체 가로 스크롤 영역의 너비가 화면 너비를 초과하지 않도록 콘텐츠를 표시한다.
5. THE ARCANA_Site SHALL 터치 대상인 모든 링크와 버튼에 가로 44px 이상, 세로 44px 이상의 선택 영역을 제공한다.
6. WHEN 화면 너비가 768px 또는 1024px 경계를 넘어 변경되면(창 크기 조절 또는 기기 회전), THE Main_Page SHALL 페이지를 다시 불러오지 않고 500ms 이내에 변경된 너비에 해당하는 열 배치를 적용한다.
7. THE Main_Page SHALL 모든 화면 너비의 열 배치에서 3.16의 DOM 순서와 3.17의 카드 자동 높이(고정 높이와 내부 스크롤 없음, 콘텐츠 잘림 없음)를 유지한다. (초기의 "면적 비율 1.5배 이상" 기준은 3.12의 표현 방식 기준으로 대체되었다.)

### 요구사항 9: 프로젝트 구성과 개발 원칙

**User Story:** 개발자로서, 기존 프로젝트를 유지하면서 필요한 구성만 추가하고 싶다. 그래야 팀 협업과 이후 기능 개발이 쉬워진다.

#### 인수 조건

1. THE ARCANA_Site SHALL React, TypeScript, Vite, React Router, Framer Motion, Tailwind CSS로 구현하며, 애니메이션 라이브러리 Framer Motion은 현재 패키지명인 `motion` 패키지(`motion/react`에서 임포트)로 사용한다.
2. THE ARCANA_Site SHALL 기존 `src`, `public` 폴더와 루트 설정 파일(`package.json`, `tsconfig*.json`, `vite.config.ts`, `eslint.config.js`, `index.html`)을 삭제하거나 이름·위치를 변경하지 않고, 필요한 파일과 폴더만 추가한다.
3. THE ARCANA_Site SHALL 위 기술 스택의 동작에 필요한 패키지와 그 패키지의 타입 정의·빌드 연동 패키지 외의 라이브러리를 `package.json`의 `dependencies`와 `devDependencies`에 추가하지 않으며, AWS SDK, Amazon Bedrock 관련 패키지, AI 호출 패키지를 추가하지 않고, 환경 변수 파일(`.env*`)과 환경 변수 참조 코드, AWS 및 AI 서비스로 향하는 네트워크 요청 코드를 추가하지 않는다. 단, 테스트 도구로 `vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `jsdom`을 `devDependencies`에만 추가할 수 있으며, 이 다섯 패키지 외의 테스트 관련 패키지는 추가하지 않는다. 테스트 패키지는 `dependencies`에 추가하지 않는다. `fast-check`는 추가하지 않으며, 속성은 전수 테스트로 검증한다.
4. THE ARCANA_Site SHALL `README.md`의 기존 내용(팀 프로젝트 정보 포함)을 어떤 경우에도 삭제, 덮어쓰기, 재작성, 재정렬하지 않으며, 템플릿 등으로 교체하거나 재생성하지 않는다.
5. WHERE README에 변경이 필요하면, THE ARCANA_Site SHALL 기존 내용의 마지막 줄 뒤에 내용을 추가하는 방식으로만 변경하며, 변경 후 `README.md`의 앞부분은 변경 전 `README.md` 전체 내용과 바이트 단위로 동일한 접두부(prefix)로 유지된다.
6. WHERE README에 프로젝트 실행 방법 항목이 필요하면, THE ARCANA_Site SHALL 기존 내용의 마지막 줄 뒤에 새 항목으로 추가하고, 이 항목에 설치 명령(`npm install`), 개발 서버 실행 명령, 빌드 명령(`npm run build`), 린트 명령(`npm run lint`)을 포함한다.
7. WHEN `npm run build`를 실행하면, THE ARCANA_Site SHALL 종료 코드 0으로 완료하고 TypeScript 타입 오류 0건과 빌드 오류 0건을 출력한다.
8. WHEN `npm run lint`를 실행하면, THE ARCANA_Site SHALL 종료 코드 0으로 완료하고 린트 오류 0건을 출력한다.
9. THE ARCANA_Site SHALL Vite 템플릿의 기본 예시 화면(카운터 버튼, Vite·React 로고 이미지, "Get started" 등 템플릿 안내 문구)을 어떤 라우트에서도 표시하지 않고, 모든 라우트에 ARCANA 화면을 표시한다.
10. THE ARCANA_Site SHALL 최종 웹사이트 배포에 AWS Amplify Hosting을 사용할 예정이므로, 이번 개발 범위에서는 Amplify 관련 코드·설정 파일과 `aws-amplify` 패키지를 추가하지 않으며, 최종 Amplify 배포 단계에서 React Router의 직접 URL 접근과 새로고침을 지원하도록 SPA fallback을 설정한다.

### 요구사항 10: 접근성과 의미 구조

**User Story:** 사용자로서, 키보드와 보조기기로도 사이트를 이용하고 싶다. 그래야 모든 사용자가 같은 정보를 얻을 수 있다.

#### 인수 조건

1. THE ARCANA_Site SHALL 모든 페이지의 html 요소에 lang 속성 값을 `ko`로 지정한다.
2. THE ARCANA_Site SHALL 모든 페이지를 header 요소 1개, nav 요소 1개 이상, main 요소 1개, footer 요소 1개로 구성한다.
3. THE Main_Page SHALL 정확히 1개의 h1 요소를 포함하고, h1 요소의 텍스트는 비어 있지 않다.
4. THE ARCANA_Site SHALL 정보를 전달하는 모든 이미지에 대해, `img` 요소에는 1자 이상 150자 이하의 비어 있지 않은 `alt` 속성 값을, 인라인 SVG에는 `role="img"`와 1자 이상 150자 이하의 비어 있지 않은 `aria-label`을 제공한다.
5. THE ARCANA_Site SHALL 장식용 이미지 모두에 빈 `alt` 속성(`alt=""`) 또는 `aria-hidden="true"`를, 장식용 인라인 SVG에는 `aria-hidden="true"`를 지정하여 보조기기에서 숨긴다.
6. WHILE 키보드 조작으로 링크, 버튼 등 상호작용 요소가 초점을 받은 상태이면, THE ARCANA_Site SHALL 해당 요소에 인접 색과의 명암비가 3:1 이상이고 두께가 2px 이상인 초점 표시선을 표시한다.
7. WHEN 사용자가 Tab 키를 눌러 초점을 이동하면, THE ARCANA_Site SHALL 화면에 표시되는 모든 상호작용 요소를 문서 내 시각적 배치 순서대로 한 번씩 순회한다. 첫 번째 초점 대상은 초점을 받을 때만 화면에 나타나는 "본문 바로가기" 링크(`#main`)이다.
8. THE ARCANA_Site SHALL 모든 페이지의 맨 앞에 "본문 바로가기" 링크를 두어 키보드 사용자가 내비게이션을 건너뛰고 `main`으로 이동할 수 있게 한다. 이 링크는 평소에는 `sr-only`로 숨고 초점을 받으면 보인다.
9. THE Entry_Section SHALL 카드 전체를 누를 수 있도록 이동 링크를 카드 크기로 확장(`after:absolute after:inset-0`)하되, 키보드 초점 대상은 카드당 링크 1개로 유지한다.
10. THE ARCANA_Site SHALL 장식 요소(문양, 괘선, 모서리 장식, 분야 상징, 배경 빛)를 모두 `aria-hidden="true"`로 숨기고 `pointer-events-none`을 적용하며, 글자 색 강조(Emphasis)는 `span`으로만 처리하여 스크린 리더가 읽는 문장과 제목의 접근 가능한 이름을 바꾸지 않는다.

### 요구사항 11: 타이포그래피와 글자 색 위계

**User Story:** 사용자로서, 제목과 본문이 분명히 구분되고 핵심이 눈에 들어오는 글을 읽고 싶다. 그래야 신비로우면서도 읽기 편한 서비스로 느낀다.

#### 인수 조건

1. THE ARCANA_Site SHALL 글꼴을 세 가지 용도로 나눠 `@theme`에 정의한다. 본문은 산세리프(`--font-sans`: Pretendard, Noto Sans KR, Apple SD Gothic Neo, Malgun Gothic 등), 한글 제목은 명조 계열(`--font-display`: 라틴은 Cormorant Garamond/Palatino 계열, 한글은 Noto Serif KR, Nanum Myeongjo, AppleMyungjo, Batang), 로고는 올드스타일 세리프(`--font-logo`: Cormorant Garamond, Garamond, Palatino, Didot, Georgia)이다.
2. THE ARCANA_Site SHALL 모든 글꼴 스택을 일반 계열(`serif` 또는 `sans-serif`)로 끝내 대체 글꼴을 보장하고, 외부 웹폰트와 CDN, `@font-face`, 글꼴 패키지를 사용하지 않는다.
3. THE ARCANA_Site SHALL 제목, 본문, 작은 정보의 크기, 굵기, 자간, 행간을 구분한다. 제목은 `font-display` 굵게(700)와 자간 -0.02~-0.025em, 본문은 `font-sans` 보통 굵기와 행간 1.75 이상, 링크와 버튼은 14px 굵게와 자간 0.02em, 푸터와 같은 보조 정보는 13px 안팎으로 한다.
4. THE ARCANA_Site SHALL 글자 색 역할을 다음과 같이 적용한다. 주요 제목은 Ivory, 제목 속 핵심 단어("아키타입", "미션", "AI", "두 가지", "깊이", 히어로 문장의 "ARCANA")와 중요한 숫자("22장", "다섯 분야")는 Gold, 번호(로마 숫자)와 보조 정보는 Ivory_Muted, 본문은 Ivory_Muted이며 본문 속 강조어("한 장", "난이도", "AI")만 Ivory 굵게로 한다. 로고 "ARCANA"는 Gold이다.
5. THE ARCANA_Site SHALL 한 문장이나 제목 전체를 같은 색으로 처리하지 않고 의미상 중요한 부분에만 색 대비를 준다. 운세 카드의 제목은 전체를 Ivory로 둔다.
6. THE ARCANA_Site SHALL 장식 요소를 기능과 역할에 맞게 제한적으로 사용한다. 히어로에는 로고 아래 장식선 1개와 카드 뒤 아르카나 문양(`ArcaneWheel`, 회전은 reduced motion에서 정지)을, 섹션 제목에는 시작 선과 마름모를, 푸터에는 반쯤 걸친 문양을 쓴다. 배경 빛은 히어로 카드 뒤, 히어로 상단, 뽑힌 카드 뒤 등 제한된 위치에만 둔다.
