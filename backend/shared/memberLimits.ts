/**
 * 회원 기록 API의 한도 상수 (design 4.2, 6.1, 4.3.5).
 *
 * 순수 상수다. 사용자당 기록 수 한도(`MEMBER_RECORD_CAPS`)와 `MAX_ACTIVE_PURGES`는 추천값(미확정, D-04, D-11)이며
 * 값이 확정되면 이 파일만 고친다. 보존 기간은 이 파일에 두지 않는다(D-04, 별도 보존 정책).
 */

export const MEMBER_LIMITS = {
  /** 요청 본문 최대 바이트 (design 6.1) */
  bodyMaxBytes: 16 * 1024,
  /** 목록 조회 `limit` 범위와 기본값 (요구사항 11.3, design 6.1) */
  pageLimitMin: 1,
  pageLimitMax: 100,
  pageLimitDefault: 50,
  /** 커서 문자열 최대 길이 (정렬 키만 담는다) */
  cursorMaxLength: 256,
  /** `{id}` 경로 변수 최대 길이 */
  idMaxLength: 80,
  /** 목표 제목 길이 (design 4.3.5, 2단계) */
  goalTitleMin: 1,
  goalTitleMax: 60,
  /** 목표에 연결할 수 있는 미션 수 (design 4.3.5) */
  goalLinkedMissionsMax: 10,
  /** 동시에 진행할 수 있는 purge 수 (추천값, D-11) */
  maxActivePurges: 5,
} as const

/** 사용자당 기록 수 소프트 한도 (추천값, D-04). 종류별로 따로 정한다. */
export const MEMBER_RECORD_CAPS = {
  archetype: 200,
  mission: 2000,
  goal: 200,
  fortune: 2000,
} as const

/** 분야와 난이도의 임시 형식. 구체값이 정해지면(D-08) 허용 목록으로 바꾼다. */
export const PROVISIONAL_LABEL_PATTERN = /^[a-z0-9-]{1,24}$/

/** `{id}` 경로 변수 형식 (design 6.1) */
export const RECORD_ID_PATTERN = /^[A-Za-z0-9:._-]{1,80}$/
