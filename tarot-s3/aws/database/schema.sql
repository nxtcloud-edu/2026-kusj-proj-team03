-- TAROT.GG 전체 스키마 (새로 설치할 때 참고용)
-- 실제 적용은 database/migrations/ 를 순서대로 실행하는 `npm run migrate`(backend)를 쓴다.
-- 이 파일은 DB 생성문과 최신 구조를 한눈에 보기 위한 것이며, 마이그레이션과 항상 같은 구조여야 한다.
CREATE DATABASE IF NOT EXISTS tarotapp
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_unicode_ci;
USE tarotapp;

CREATE TABLE IF NOT EXISTS quiz_sessions (
  sid         VARCHAR(32)  NOT NULL,
  state       JSON         NOT NULL,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at  DATETIME(3)  NOT NULL,
  PRIMARY KEY (sid),
  KEY idx_quiz_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS readings (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  share_id       VARCHAR(16)  NOT NULL,
  session_id     VARCHAR(32)  NULL,
  tier           TINYINT UNSIGNED NOT NULL,
  score          TINYINT UNSIGNED NOT NULL,
  topic          VARCHAR(16)  NOT NULL,
  card_id        TINYINT UNSIGNED NOT NULL,
  card_name      VARCHAR(64)  NOT NULL,
  card_keywords  VARCHAR(255) NOT NULL,
  reversed       TINYINT(1)   NOT NULL DEFAULT 0,
  base_reading   TEXT         NOT NULL,
  ai_note        MEDIUMTEXT   NULL,
  ai_type        ENUM('gemini','nova') NULL,
  ai_status      ENUM('idle','pending','processing','completed','failed') NOT NULL DEFAULT 'idle',
  request_id     CHAR(36)     NULL,
  error_message  VARCHAR(1000) NULL,
  created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_readings_share (share_id),
  KEY idx_readings_status (ai_status),
  KEY idx_readings_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS schema_migrations (
  name       VARCHAR(255) NOT NULL,
  applied_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
