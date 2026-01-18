-- ops/db/global_schema.sql
--
-- 목적:
-- - Prisma/public 스키마와 분리된 "global" 스키마에 글로벌(인플루언서/인스타) 데이터를 저장
-- - 서버팩(Prisma migration)과 독립적으로 재사용 가능한 DB 레벨 계약(=public view) 제공
--
-- 주의:
-- - idempotent: 여러 번 실행해도 안전해야 함
-- - Prisma migration에 포함하지 말 것

BEGIN;

-- 1) master schema
CREATE SCHEMA IF NOT EXISTS global;

-- 2) ingest run metadata
CREATE TABLE IF NOT EXISTS global.ingest_run (
  id BIGSERIAL PRIMARY KEY,
  run_type TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  seed_count INT,
  seed_upserted_count INT,
  enrich_influencer_count INT,
  enrich_post_count INT,
  snapshot_date DATE,
  error TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_global_ingest_run_started_at ON global.ingest_run(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_global_ingest_run_status ON global.ingest_run(status);

-- 3) normalized influencer master
CREATE TABLE IF NOT EXISTS global.influencer (
  id BIGSERIAL PRIMARY KEY,
  platform TEXT NOT NULL,
  handle TEXT NOT NULL,
  profile_url TEXT,
  display_name TEXT,
  bio TEXT,
  avatar_url TEXT,
  is_verified BOOLEAN,
  external_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_enriched_at TIMESTAMPTZ,
  raw_ref JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Unique source-of-truth identity
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_global_influencer_platform_handle'
  ) THEN
    ALTER TABLE global.influencer
      ADD CONSTRAINT uq_global_influencer_platform_handle UNIQUE (platform, handle);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_global_influencer_platform ON global.influencer(platform);
CREATE INDEX IF NOT EXISTS idx_global_influencer_updated_at ON global.influencer(updated_at DESC);

-- 4) influencer daily metrics snapshot
CREATE TABLE IF NOT EXISTS global.influencer_metrics_daily (
  influencer_id BIGINT NOT NULL REFERENCES global.influencer(id) ON DELETE CASCADE,
  date_key DATE NOT NULL,
  followers_count INT,
  following_count INT,
  posts_count INT,
  engagement_rate NUMERIC(10,4),
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (influencer_id, date_key)
);

CREATE INDEX IF NOT EXISTS idx_global_influencer_metrics_daily_date ON global.influencer_metrics_daily(date_key DESC);

-- 5) normalized post master
CREATE TABLE IF NOT EXISTS global.post (
  id BIGSERIAL PRIMARY KEY,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  shortcode TEXT,
  permalink TEXT,
  influencer_id BIGINT REFERENCES global.influencer(id) ON DELETE SET NULL,
  caption TEXT,
  media_type TEXT,
  posted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_enriched_at TIMESTAMPTZ,
  raw JSONB NOT NULL DEFAULT '{}'::jsonb
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_global_post_platform_external_id'
  ) THEN
    ALTER TABLE global.post
      ADD CONSTRAINT uq_global_post_platform_external_id UNIQUE (platform, external_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_global_post_platform ON global.post(platform);
CREATE INDEX IF NOT EXISTS idx_global_post_influencer ON global.post(influencer_id);
CREATE INDEX IF NOT EXISTS idx_global_post_posted_at ON global.post(posted_at DESC);

-- 6) post daily metrics snapshot
CREATE TABLE IF NOT EXISTS global.post_metrics_daily (
  post_id BIGINT NOT NULL REFERENCES global.post(id) ON DELETE CASCADE,
  date_key DATE NOT NULL,
  like_count INT,
  comment_count INT,
  view_count INT,
  play_count INT,
  reach_count INT,
  impression_count INT,
  saved_count INT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, date_key)
);

CREATE INDEX IF NOT EXISTS idx_global_post_metrics_daily_date ON global.post_metrics_daily(date_key DESC);

-- 7) quarantine (optional)
CREATE TABLE IF NOT EXISTS global.quarantine (
  id BIGSERIAL PRIMARY KEY,
  entity_type TEXT NOT NULL,
  reason TEXT,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_global_quarantine_entity_type ON global.quarantine(entity_type);
CREATE INDEX IF NOT EXISTS idx_global_quarantine_created_at ON global.quarantine(created_at DESC);

-- 8) public view 계약 (serverpack-consumable)
-- NOTE: Prisma는 public 스키마만 보더라도, public view는 정상적으로 조회 가능.

CREATE OR REPLACE VIEW public.v_global_influencers_latest AS
SELECT
  i.platform,
  i.handle,
  i.profile_url,
  i.display_name,
  i.avatar_url,
  i.is_verified,
  m.date_key AS metric_date_key,
  m.followers_count,
  m.following_count,
  m.posts_count,
  i.last_enriched_at,
  i.updated_at
FROM global.influencer i
LEFT JOIN LATERAL (
  SELECT
    im.date_key,
    im.followers_count,
    im.following_count,
    im.posts_count
  FROM global.influencer_metrics_daily im
  WHERE im.influencer_id = i.id
  ORDER BY im.date_key DESC
  LIMIT 1
) m ON TRUE;

CREATE OR REPLACE VIEW public.v_global_instagram_posts_latest AS
SELECT
  p.platform,
  p.external_id,
  p.shortcode,
  p.permalink,
  i.handle AS influencer_handle,
  i.profile_url AS influencer_profile_url,
  p.media_type,
  p.posted_at,
  p.caption,
  m.date_key AS metric_date_key,
  m.like_count,
  m.comment_count,
  m.view_count,
  m.play_count,
  m.reach_count,
  m.impression_count,
  m.saved_count,
  p.updated_at
FROM global.post p
LEFT JOIN global.influencer i ON i.id = p.influencer_id
LEFT JOIN LATERAL (
  SELECT
    pm.date_key,
    pm.like_count,
    pm.comment_count,
    pm.view_count,
    pm.play_count,
    pm.reach_count,
    pm.impression_count,
    pm.saved_count
  FROM global.post_metrics_daily pm
  WHERE pm.post_id = p.id
  ORDER BY pm.date_key DESC
  LIMIT 1
) m ON TRUE
WHERE p.platform = 'INSTAGRAM';

COMMIT;

-- -----------------------------------------------------------------------------
-- OPTIONAL (manual): 권한/역할 분리 하드닝 예시
--
-- Cloud SQL 권한/정책에 따라 CREATE ROLE/GRANT 권한이 없을 수 있어 기본 실행에는 포함하지 않습니다.
-- 필요 시 DBA 권한으로 별도 실행하세요.
--
-- -- app_user: public RW, global RO (or view-only)
-- CREATE ROLE app_user LOGIN PASSWORD '<strong_password>';
-- GRANT USAGE ON SCHEMA public TO app_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
-- GRANT SELECT ON public.v_global_influencers_latest TO app_user;
-- GRANT SELECT ON public.v_global_instagram_posts_latest TO app_user;
--
-- -- global_writer: global RW, public NONE
-- CREATE ROLE global_writer LOGIN PASSWORD '<strong_password>';
-- GRANT USAGE ON SCHEMA global TO global_writer;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA global TO global_writer;
--
-- -- bridge_user: global R + public RW (projection용)
-- CREATE ROLE bridge_user LOGIN PASSWORD '<strong_password>';
-- GRANT USAGE ON SCHEMA global TO bridge_user;
-- GRANT SELECT ON ALL TABLES IN SCHEMA global TO bridge_user;
-- GRANT USAGE ON SCHEMA public TO bridge_user;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bridge_user;
-- -----------------------------------------------------------------------------
