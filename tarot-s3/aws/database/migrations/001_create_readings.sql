-- 001: 타로 서비스 테이블. 이미 있으면 건드리지 않는다(IF NOT EXISTS). 데이터는 지우지 않는다.

-- 퀴즈 세션. EC2를 여러 대 두거나 재시작해도 진행 중인 배치고사가 유지되도록 메모리 대신 DB에 둔다.
CREATE TABLE IF NOT EXISTS quiz_sessions (
  sid         VARCHAR(32)  NOT NULL,
  state       JSON         NOT NULL COMMENT '문제 순서, 점수, 티어, 뽑은 카드(정답 포함, 서버 전용)',
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at  DATETIME(3)  NOT NULL,
  PRIMARY KEY (sid),
  KEY idx_quiz_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 타로 리딩 결과 = 공유 링크 한 건. 요구사항의 notes 테이블에 대응한다.
--   user_note  -> base_reading (사용자가 받은 기본 해석. AI가 실패해도 항상 남는다)
CREATE TABLE IF NOT EXISTS readings (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  share_id       VARCHAR(16)  NOT NULL COMMENT '공유 링크에 쓰는 공개 ID(/r/{share_id})',
  session_id     VARCHAR(32)  NULL     COMMENT '리딩을 만든 퀴즈 세션. AI 재분석 요청 권한 확인에 사용(레거시 데이터는 NULL)',
  tier           TINYINT UNSIGNED NOT NULL,
  score          TINYINT UNSIGNED NOT NULL,
  topic          VARCHAR(16)  NOT NULL,
  card_id        TINYINT UNSIGNED NOT NULL,
  card_name      VARCHAR(64)  NOT NULL,
  card_keywords  VARCHAR(255) NOT NULL COMMENT '방향에 맞는 키워드',
  reversed       TINYINT(1)   NOT NULL DEFAULT 0,
  base_reading   TEXT         NOT NULL COMMENT '기본 해석(템플릿). AI 결과와 별개로 보존',
  ai_note        MEDIUMTEXT   NULL     COMMENT 'AI 해석 결과(공통 JSON 규격 문자열)',
  ai_type        ENUM('gemini','nova') NULL COMMENT '해석에 사용한 AI',
  ai_status      ENUM('idle','pending','processing','completed','failed') NOT NULL DEFAULT 'idle',
  request_id     CHAR(36)     NULL     COMMENT '가장 최근 AI 요청 ID(UUID). 일치하는 Lambda만 결과를 저장할 수 있다',
  error_message  VARCHAR(1000) NULL    COMMENT 'AI 실패 사유',
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_readings_share (share_id),
  KEY idx_readings_status (ai_status),
  KEY idx_readings_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
