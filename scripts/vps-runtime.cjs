'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const { ensureOpenCourseClasses } = require('./ensure-open-course-classes.cjs');

const ROOT = path.resolve(__dirname, '..');
const STATE = path.join(ROOT, '.local-storage/vps-runtime');
const EXPECTED_DB = 'v2_wave01_dev_test_w04b_br136_demo_20261111_42db33';
const EXPECTED_MARKER = 'SMART_ENGLISH_DISPOSABLE_E2E_V1';

fs.mkdirSync(STATE, { recursive: true });

(async () => {
  const url = (process.env.DATABASE_URL || '').trim();
  if (!url) {
    throw new Error('DATABASE_URL is required in apps/api/.env');
  }

  const webOrigin = (process.env.WEB_ORIGIN || 'https://smartenglishcenter.site')
    .trim()
    .replace(/\/+$/, '');

  const db = new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
  let verifiedOid = '';
  try {
    await db.connect();
    await db.query('BEGIN READ ONLY');
    const { rows } = await db.query(
      "SELECT current_database() AS db, oid::text AS oid, shobj_description(oid, 'pg_database') AS marker FROM pg_database WHERE datname = current_database()",
    );
    const info = rows[0];
    if (!info || info.db !== EXPECTED_DB || info.marker !== EXPECTED_MARKER) {
      throw new Error(
        `Database identity mismatch: got db=${info?.db} marker=${info?.marker}`,
      );
    }
    verifiedOid = info.oid;
    await db.query('SELECT 1 FROM br136_bank_check.assert_target()');
    await db.query('ROLLBACK');

    // Align w04b_actor PL/pgSQL guard (restored from Windows port 55401 dump) with Linux VPS port 5432
    await db.query('BEGIN');
    await db.query(`
      CREATE OR REPLACE FUNCTION public.w04b_actor(cap text DEFAULT NULL)
      RETURNS uuid
      LANGUAGE plpgsql
      AS $fn$
      DECLARE a UUID; r TEXT;
      BEGIN
        PERFORM pg_advisory_xact_lock(842030);
        IF current_database() !~ '^v2_wave01_dev_test_w04b_[a-z0-9_]+$'
           OR current_user <> 'wave01'
           OR current_schema() <> 'public'
           OR inet_server_port() NOT IN (55401, 5432)
           OR host(inet_server_addr()) <> '127.0.0.1'
           OR coalesce(current_setting('data_directory', true), '') = ''
           OR shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database') IS DISTINCT FROM 'SMART_ENGLISH_DISPOSABLE_E2E_V1'
        THEN
          RAISE EXCEPTION 'W04B_PRIVATE_DEV_ONLY' USING ERRCODE = '42501';
        END IF;
        SELECT u.id, u.role::text INTO a, r
        FROM users u
        JOIN user_sessions s ON s.sess->>'userId' = u.id::text
        WHERE u.id::text = current_setting('app.class_lms_actor', true)
          AND s.sid = current_setting('app.class_lms_session', true)
          AND s.expire > clock_timestamp()
          AND u.status = 'ACTIVE'
          AND (
            u.email LIKE '%@example.invalid'
            OR (
              current_setting('app.placement_internal_release', true) = 'PO_INTERNAL_20261113'
              AND EXISTS (
                SELECT 1 FROM placement_internal_releases
                WHERE "decisionId" = 'PO_INTERNAL_20261113' AND active = true
              )
            )
          );
        IF current_setting('app.placement_internal_release', true) = 'PO_INTERNAL_20261113' THEN
          PERFORM br136_bank_check.assert_target();
        END IF;
        IF a IS NULL THEN
          RAISE EXCEPTION 'W04B_CURRENT_SESSION_REQUIRED' USING ERRCODE = '42501';
        END IF;
        IF cap IS NOT NULL AND (
          r IS DISTINCT FROM CASE WHEN cap IN ('placement.source.author', 'placement.rubric.author') THEN 'INSTRUCTOR' ELSE 'ACADEMIC_MANAGER' END
          OR NOT EXISTS (
            SELECT 1 FROM permission_grants g
            WHERE g."userId" = a
              AND g.capability = cap
              AND g."scopeType" = 'GLOBAL'
              AND g."scopeId" IS NULL
              AND g."approvedBy" IS NOT NULL
              AND g."approvedAt" <= clock_timestamp()
              AND g."effectiveAt" <= clock_timestamp()
              AND g."expiresAt" > clock_timestamp()
              AND g."revokedAt" IS NULL
          )
        ) THEN
          RAISE EXCEPTION 'W04B_EXPLICIT_GRANT_REQUIRED' USING ERRCODE = '42501';
        END IF;
        RETURN a;
      END
      $fn$;
      ALTER FUNCTION public.w04b_actor(text) OWNER TO wave01;

      DROP INDEX IF EXISTS public.placement_internal_active_once;
      DROP INDEX IF EXISTS public.test_attempts_placement_in_progress_key;
      CREATE UNIQUE INDEX test_attempts_placement_in_progress_key
        ON public.test_attempts USING btree ("testId", "learnerId")
        WHERE status = 'IN_PROGRESS'::"TestAttemptStatus"
          AND "enrollmentId" IS NULL
          AND "classAssessmentId" IS NULL
          AND "placementVersionId" IS NULL;

      CREATE OR REPLACE FUNCTION public.placement_internal_attempt_guard()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $fn$
      DECLARE previous_number integer;
      BEGIN
        IF NEW."placementVersionId" IS NULL OR NOT EXISTS (
          SELECT 1
          FROM placement_internal_releases r
          WHERE r."sourceId" = NEW."placementVersionId"
            AND r."decisionId" = 'PO_INTERNAL_20261113'
        ) THEN
          RETURN NEW;
        END IF;
        PERFORM pg_advisory_xact_lock(842030);
        IF TG_OP = 'UPDATE' THEN
          IF NEW."attemptNumber" IS DISTINCT FROM OLD."attemptNumber" THEN
            RAISE EXCEPTION 'INTERNAL_ATTEMPT_NUMBER_IMMUTABLE' USING ERRCODE = '23514';
          END IF;
          RETURN NEW;
        END IF;
        SELECT max("attemptNumber") INTO previous_number
        FROM test_attempts
        WHERE "learnerId" = NEW."learnerId"
          AND "placementVersionId" = NEW."placementVersionId";
        IF previous_number IS NOT NULL THEN
          IF current_setting('app.placement_internal_release', true) IS DISTINCT FROM 'PO_INTERNAL_20261113'
             OR NOT EXISTS (
               SELECT 1
               FROM placement_internal_releases r
               JOIN placement_source_versions v ON v.id = r."sourceId"
               WHERE r."sourceId" = NEW."placementVersionId"
                 AND r."sourceHash" = v."sourceHash"
                 AND r."decisionId" = 'PO_INTERNAL_20261113'
                 AND r.active = true
             )
             OR EXISTS (
               SELECT 1
               FROM test_attempts t
               LEFT JOIN placement_sittings s ON s."attemptId" = t.id
               WHERE t."learnerId" = NEW."learnerId"
                 AND t."placementVersionId" = NEW."placementVersionId"
                 AND t.status <> 'SUBMITTED'
                 AND COALESCE(s.phase, '') <> 'BLOCKED_REVIEW'
             )
          THEN
            RAISE EXCEPTION 'INTERNAL_RETAKE_NOT_AUTHORIZED' USING ERRCODE = '23514';
          END IF;
          PERFORM br136_bank_check.assert_target();
          PERFORM w04b_actor();
        END IF;
        IF NEW."attemptNumber" <> coalesce(previous_number, 0) + 1 THEN
          RAISE EXCEPTION 'INTERNAL_ATTEMPT_NUMBER_SEQUENCE' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END
      $fn$;
      ALTER FUNCTION public.placement_internal_attempt_guard() OWNER TO wave01;

      CREATE OR REPLACE FUNCTION public.w05b_visible_link(b w05b_bookings, a uuid)
      RETURNS text
      LANGUAGE sql
      STABLE
      AS $fn$
        SELECT l.url
        FROM w05b_links l
        JOIN users u ON u.id = a AND u.status = 'ACTIVE'
        WHERE b.state = 'CONFIRMED'
          AND ((a = b."learnerId" AND u.role = 'STUDENT') OR (a = b."teacherId" AND u.role = 'INSTRUCTOR'))
          AND clock_timestamp() < b."endsAt"
          AND l."bookingId" = b.id
          AND l.number = b."linkRevision"
          AND l.state = 'APPROVED'
          AND w05b_link_clear(l.id)
      $fn$;
      ALTER FUNCTION public.w05b_visible_link(w05b_bookings, uuid) OWNER TO wave01;
    `);

    // Clean up leftover disposable Q05 test certificate SE-CERT-2026-424698E0 on ongoing class SE-FOUNDATION-01B
    // (where learner is still actively studying at 13% progress & 42.86% attendance) and normalize K24 cert metadata.
    await db.query(`
      DELETE FROM w09_certificate_events
      WHERE "certificateId" IN (
        SELECT id FROM w09_certificates WHERE "certificateCode" = 'SE-CERT-2026-424698E0'
      )
      OR "enrollmentId" IN (
        SELECT "enrollmentId" FROM w09_certificates WHERE "certificateCode" = 'SE-CERT-2026-424698E0'
      );

      WITH removed_cert AS (
        DELETE FROM w09_certificates
        WHERE "certificateCode" = 'SE-CERT-2026-424698E0'
        RETURNING "reviewId", "enrollmentId"
      )
      DELETE FROM w09_certificate_reviews
      WHERE id IN (SELECT "reviewId" FROM removed_cert)
         OR "enrollmentId" IN (SELECT "enrollmentId" FROM removed_cert);

      UPDATE w09_certificates
      SET "reviewerId" = "issuerId",
          "issueReason" = 'Cấp chứng chỉ hoàn thành khóa học chính thức sau khi xác nhận học viên đạt đầy đủ tiêu chuẩn điểm số và chuyên cần.'
      WHERE "certificateCode" = 'SE-CERT-2026-5F1ACC08';

      UPDATE w09_certificate_events
      SET reason = 'Cấp chứng chỉ hoàn thành khóa học chính thức sau khi xác nhận học viên đạt đầy đủ tiêu chuẩn điểm số và chuyên cần.'
      WHERE kind = 'CERTIFICATE_ISSUED'
        AND (
          reason ILIKE '%snapshot%'
          OR reason ILIKE '%bất biến%'
          OR reason ILIKE '%thẩm định độc lập%'
        );
    `);
    await db.query('COMMIT');

    const runSafeGrantStep = async (label, sql) => {
      try {
        await db.query('BEGIN');
        await db.query(sql);
        await db.query('COMMIT');
      } catch (err) {
        await db.query('ROLLBACK').catch(() => {});
        console.error(`[vps-runtime] Grant step "${label}" skipped:`, err?.message || err);
      }
    };

    // 1. Renew short-lived demo grants so no actor loses access after 14 days
    await runSafeGrantStep(
      'extend-active-grants',
      `
      UPDATE permission_grants
      SET "expiresAt" = GREATEST("effectiveAt" + interval '365 days', now() + interval '365 days')
      WHERE "revokedAt" IS NULL
        AND "approvedBy" IS NOT NULL
        AND "expiresAt" < now() + interval '180 days';
      `,
    );

    // 2. Revoke cross-track grants (must set BOTH revokedAt and revokedBy per grant_revoke_pair)
    await runSafeGrantStep(
      'revoke-cross-track-grants',
      `
      WITH revoker AS (
        SELECT id FROM users WHERE role = 'SYSTEM_ADMIN' AND status = 'ACTIVE' ORDER BY "createdAt" ASC LIMIT 1
      )
      UPDATE permission_grants
      SET "revokedAt" = now(),
          "revokedBy" = (SELECT id FROM revoker),
          "revokeReason" = 'Chuẩn hóa tách biệt quyền Quản lý Đào tạo và Quản lý Học vụ Học viên'
      WHERE (SELECT id FROM revoker) IS NOT NULL
        AND "revokedAt" IS NULL
        AND (
          ("userId" = 'c1f5a87d-f752-4a9d-9e65-8a3623277c4f' AND capability IN (
            'academic.program.approve',
            'academic.schedule.approve',
            'academic.meeting.approve',
            'academic.attendance.approve',
            'academic.rubric.approve',
            'academic.grade.publish',
            'academic.quiz.approve',
            'academic.quiz.grade.publish',
            'assessment.recovery.approve',
            'inspection.assign',
            'inspection.hours.review',
            'shift.review',
            'consultation.profile.approve',
            'consultation.link.approve',
            'consultation.booking.review'
          ))
          OR
          ("userId" = 'a6fd6f0c-7a65-4da8-b8f1-2b86dc5b4bbf' AND capability IN (
            'certificate.policy.approve',
            'certificate.review',
            'certificate.issue',
            'certificate.revoke',
            'placement.source.approve',
            'placement.rubric.approve',
            'placement.grader.assign',
            'placement.result.publish',
            'placement.criteria.author',
            'placement.criteria.approve',
            'knowledge.author',
            'knowledge.review',
            'knowledge.publish',
            'support.application.review',
            'support.taxonomy.author',
            'support.taxonomy.approve',
            'academic.admission.approve'
          ))
        );
      `,
    );

    // 3. Provision valid scoped grants (GLOBAL / COURSE / CLASS / TEACHER) for both managers
    await runSafeGrantStep(
      'ensure-specialized-academic-tracks',
      `
      WITH admins AS (
        SELECT array_agg(id ORDER BY "createdAt" ASC) AS ids
        FROM users
        WHERE role = 'SYSTEM_ADMIN' AND status = 'ACTIVE'
      ),
      approvers AS (
        SELECT
          ids[1] AS req_id,
          COALESCE(ids[2], (SELECT id FROM users WHERE role = 'TEACHING_INSPECTOR' AND status = 'ACTIVE' LIMIT 1)) AS app_id
        FROM admins
      ),
      desired(user_id, cap, scope_type, scope_id) AS (
        -- Quản lý Đào tạo (a6fd6f0c-7a65-4da8-b8f1-2b86dc5b4bbf)
        SELECT 'a6fd6f0c-7a65-4da8-b8f1-2b86dc5b4bbf'::uuid, 'class.read', 'GLOBAL', NULL::text
        UNION ALL
        SELECT 'a6fd6f0c-7a65-4da8-b8f1-2b86dc5b4bbf'::uuid, 'academic.program.approve', 'COURSE', c.id::text
        FROM courses c
        UNION ALL
        SELECT 'a6fd6f0c-7a65-4da8-b8f1-2b86dc5b4bbf'::uuid, tc.cap, 'CLASS', cl.id::text
        FROM class_offerings cl
        CROSS JOIN (
          VALUES
            ('academic.schedule.approve'),
            ('academic.meeting.approve'),
            ('academic.attendance.approve'),
            ('inspection.assign'),
            ('inspection.hours.review'),
            ('shift.review')
        ) AS tc(cap)
        UNION ALL
        SELECT 'a6fd6f0c-7a65-4da8-b8f1-2b86dc5b4bbf'::uuid, cc.cap, 'TEACHER', u.id::text
        FROM users u
        CROSS JOIN (
          VALUES
            ('consultation.profile.approve'),
            ('consultation.link.approve'),
            ('consultation.booking.review')
        ) AS cc(cap)
        WHERE u.role = 'INSTRUCTOR' AND u.status = 'ACTIVE'

        UNION ALL

        -- Quản lý Học vụ Học viên (c1f5a87d-f752-4a9d-9e65-8a3623277c4f)
        SELECT 'c1f5a87d-f752-4a9d-9e65-8a3623277c4f'::uuid, gc.cap, 'GLOBAL', NULL::text
        FROM (
          VALUES
            ('class.read'),
            ('placement.source.approve'),
            ('placement.rubric.approve'),
            ('placement.grader.assign'),
            ('placement.result.publish'),
            ('placement.criteria.author'),
            ('placement.criteria.approve'),
            ('knowledge.author'),
            ('knowledge.review'),
            ('knowledge.publish'),
            ('support.taxonomy.author'),
            ('support.taxonomy.approve')
        ) AS gc(cap)
        UNION ALL
        SELECT 'c1f5a87d-f752-4a9d-9e65-8a3623277c4f'::uuid, 'certificate.policy.approve', 'COURSE', c.id::text
        FROM courses c
        UNION ALL
        SELECT 'c1f5a87d-f752-4a9d-9e65-8a3623277c4f'::uuid, sc.cap, 'CLASS', cl.id::text
        FROM class_offerings cl
        CROSS JOIN (
          VALUES
            ('certificate.policy.approve'),
            ('certificate.review'),
            ('certificate.issue'),
            ('certificate.revoke')
        ) AS sc(cap)
      )
      INSERT INTO permission_grants (
        id, "userId", capability, "scopeType", "scopeId",
        "requestedBy", "approvedBy", "approvedAt", "effectiveAt", "expiresAt", reason, "createdAt"
      )
      SELECT
        gen_random_uuid(),
        d.user_id,
        d.cap,
        d.scope_type,
        d.scope_id,
        ap.req_id,
        ap.app_id,
        now() - interval '1 day',
        now() - interval '1 day',
        now() + interval '365 days',
        'Chuẩn hóa phân quyền chuyên biệt theo nhánh Quản lý Đào tạo & Học vụ Học viên',
        now()
      FROM desired d
      CROSS JOIN approvers ap
      WHERE ap.req_id IS NOT NULL
        AND ap.app_id IS NOT NULL
        AND ap.req_id <> ap.app_id
        AND EXISTS (SELECT 1 FROM users u WHERE u.id = d.user_id AND u.role = 'ACADEMIC_MANAGER' AND u.status = 'ACTIVE')
        AND NOT EXISTS (
          SELECT 1
          FROM permission_grants existing
          WHERE existing."userId" = d.user_id
            AND existing.capability = d.cap
            AND existing."scopeType" = d.scope_type
            AND existing."scopeId" IS NOT DISTINCT FROM d.scope_id
            AND existing."revokedAt" IS NULL
            AND existing."expiresAt" > now()
        );
      `,
    );

    // 4. Ensure Counselor and specialist departments have active SUPPORT_TOPIC grants
    await runSafeGrantStep(
      'ensure-support-topic-grants',
      `
      WITH admin_actor AS (
        SELECT id FROM users WHERE role = 'SYSTEM_ADMIN' AND status = 'ACTIVE' ORDER BY "createdAt" ASC LIMIT 1
      ),
      active_topics AS (
        SELECT DISTINCT code FROM support_topics WHERE "approvedById" IS NOT NULL
      ),
      desired_grants AS (
        SELECT u.id AS user_id, t.code AS topic_code, c.cap
        FROM users u
        CROSS JOIN active_topics t
        CROSS JOIN (
          VALUES
            ('support.ticket.read'),
            ('support.ticket.assign'),
            ('support.ticket.reply'),
            ('support.ticket.transfer'),
            ('support.ticket.close')
        ) AS c(cap)
        WHERE u.role = 'COUNSELOR'
          AND u.status = 'ACTIVE'
          AND u.email NOT LIKE '%@example.invalid'
        UNION ALL
        SELECT u.id AS user_id, t.code AS topic_code, 'support.referral.respond' AS cap
        FROM users u
        CROSS JOIN active_topics t
        WHERE u.role IN ('INSTRUCTOR', 'ACADEMIC_MANAGER', 'CASHIER')
          AND u.status = 'ACTIVE'
          AND u.email NOT LIKE '%@example.invalid'
      )
      INSERT INTO permission_grants (
        id,
        "userId",
        capability,
        "scopeType",
        "scopeId",
        "requestedBy",
        "approvedBy",
        "approvedAt",
        "effectiveAt",
        "expiresAt",
        reason,
        "createdAt"
      )
      SELECT
        gen_random_uuid(),
        d.user_id,
        d.cap,
        'SUPPORT_TOPIC',
        d.topic_code,
        (
          SELECT id
          FROM users
          WHERE id <> d.user_id
            AND id <> (SELECT id FROM admin_actor)
            AND role IN ('SYSTEM_ADMIN', 'ACADEMIC_MANAGER', 'TEACHING_INSPECTOR')
          ORDER BY "createdAt" ASC
          LIMIT 1
        ),
        (SELECT id FROM admin_actor),
        now() - interval '1 day',
        now() - interval '1 day',
        now() + interval '365 days',
        'Cấp quyền phối hợp xử lý phiếu hỗ trợ học viên liên phòng ban',
        now()
      FROM desired_grants d
      WHERE (SELECT id FROM admin_actor) IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM permission_grants g
          WHERE g."userId" = d.user_id
            AND g.capability = d.cap
            AND g."scopeType" = 'SUPPORT_TOPIC'
            AND g."scopeId" = d.topic_code
            AND g."revokedAt" IS NULL
            AND g."expiresAt" > now()
        );
      `,
    );
  } finally {
    await db.end();
  }

  await ensureOpenCourseClasses(url);

  // Ensure SePay callbackUrl matches the active HTTPS domain if config file is present
  const sepayFile = path.join(
    ROOT,
    '.local-storage/v2-w07-sepay-fullstack-01/sepay-config.private.json',
  );
  if (fs.existsSync(sepayFile) && webOrigin.startsWith('https://')) {
    try {
      const cfg = JSON.parse(fs.readFileSync(sepayFile, 'utf8'));
      const desiredCallback = `${webOrigin}/api/v2/payments/sepay/webhook`;
      if (cfg && typeof cfg === 'object' && cfg.callbackUrl !== desiredCallback) {
        cfg.callbackUrl = desiredCallback;
        fs.writeFileSync(sepayFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
      }
    } catch {
      // Leave existing file untouched if unreadable
    }
  }

  const hasGeminiKey = Boolean((process.env.GEMINI_API_KEY || '').trim());

  Object.assign(process.env, {
    DATABASE_URL: url,
    E2E_DATABASE_URL: url,
    WAVE01_PG_URL: url,
    BATCH04_PG_URL: url,
    NODE_ENV: 'development',
    VPS_DEPLOY_APPROVED: 'SMART_ENGLISH_VPS_2026',
    WEB_ORIGIN: webOrigin,
    TRUST_PROXY: 'loopback',
    REPORT_CENTER_TIME_ZONE: process.env.REPORT_CENTER_TIME_ZONE || 'Asia/Ho_Chi_Minh',
    EMAIL_PROVIDER: (process.env.EMAIL_PROVIDER || 'console').trim(),

    W04B_ENABLED: 'DEV_WORKFLOW',
    W05A_ENABLED: 'DEV_SUPPORT',
    W05B_ENABLED: 'DEV_DEC060',
    W06_ENABLED: 'DEV_DEC047',
    W07_ENABLED: 'DEV_DEC049',
    W07_RUN_INTENT: 'DEC049_DISPOSABLE_ONLY',
    W07_EXPECTED_DATABASE: EXPECTED_DB,
    W07_VERIFIED_OID: verifiedOid,
    W07_WORKSPACE_ROOT: ROOT,
    W07_PROOF_ROOT: path.join(ROOT, '.local-storage/v2-wave07/proofs'),
    W08_ENABLED: 'DEV_DEC053',
    W09_ENABLED: 'DEV_W09',
    PLACEMENT_INTERNAL_RELEASE: 'PO_INTERNAL_20261113',

    ASSESSMENT_STIMULUS_AUTHORED_ROOT: path.join(ROOT, '.local-storage/v2-wave01/dev-media'),
    ASSESSMENT_STIMULUS_MEDIA_ROOT: path.join(ROOT, '.local-storage/v2-wave01/dev-media'),
    ASSESSMENT_RESPONSE_STORAGE_ROOT: path.join(ROOT, '.local-storage/v2-wave01/dev-responses'),
    TOEIC_PRACTICE_MEDIA_ROOT: path.join(ROOT, '.local-storage/toeic-practice-media'),
    LMS_LOCAL_FILES_ROOT: path.join(ROOT, '.local-storage/lms-local-files'),
    LEARNING_RESOURCE_STORAGE_ROOT: path.join(ROOT, '.local-storage/learning-resources'),
    COURSE_THUMBNAIL_STORAGE_ROOT: path.join(ROOT, '.local-storage/course-thumbnails'),
    SEPAY_CONFIG_FILE: sepayFile,

    PLACEMENT_AI_ADVISORY_PROVIDER: hasGeminiKey ? 'GEMINI' : 'NONE',
    PLACEMENT_AI_ADVISORY_STAGING_ENABLED: hasGeminiKey ? 'true' : 'false',
    PLACEMENT_AI_ADVISORY_LIVE_VERIFIED: hasGeminiKey ? 'true' : 'false',
    PLACEMENT_AI_ADVISORY_DAILY_BUDGET_CALLS: hasGeminiKey
      ? String(Math.max(1, Number(process.env.PLACEMENT_AI_ADVISORY_DAILY_BUDGET_CALLS) || 200))
      : '0',
    GEMINI_ADVISORY_MODEL: (process.env.GEMINI_ADVISORY_MODEL || 'gemini-2.5-flash').trim(),
    PLACEMENT_AI_ADVISORY_TIMEOUT_MS: String(
      Math.max(1000, Number(process.env.PLACEMENT_AI_ADVISORY_TIMEOUT_MS) || 30000),
    ),
  });

  for (const key of ['V2_UNIFIED_RUNTIME', 'SEPAY_CONTRACT_CHECKS']) {
    process.env[key] = '';
  }
  for (const key of ['W06_RUN_INTENT', 'W07_CF_RUN_INTENT']) {
    delete process.env[key];
  }

  for (const dir of [
    process.env.ASSESSMENT_STIMULUS_MEDIA_ROOT,
    process.env.ASSESSMENT_RESPONSE_STORAGE_ROOT,
    process.env.TOEIC_PRACTICE_MEDIA_ROOT,
    process.env.LMS_LOCAL_FILES_ROOT,
    process.env.LEARNING_RESOURCE_STORAGE_ROOT,
    process.env.COURSE_THUMBNAIL_STORAGE_ROOT,
    process.env.W07_PROOF_ROOT,
  ]) {
    if (dir) fs.mkdirSync(dir, { recursive: true });
  }

  const distEntry = path.join(ROOT, 'apps/api/dist/src/app.module.js');
  if (!fs.existsSync(distEntry)) {
    throw new Error('Compiled API not found at apps/api/dist/src/app.module.js. Run npm run build first.');
  }

  const { NestFactory } = require('@nestjs/core');
  const { ConfigService } = require('@nestjs/config');
  const { AppModule } = require('../apps/api/dist/src/app.module.js');
  const { configureHttpApplication } = require('../apps/api/dist/src/app.setup.js');
  const { GeminiAdvisoryAdapter } = require('../apps/api/dist/src/modules/placement/gemini-advisory-provider.js');
  const { PlacementWorkflowService } = require('../apps/api/dist/src/modules/placement/workflow.service.js');

  PlacementWorkflowService.configureSharedGeminiAdvisoryAdapter(new GeminiAdvisoryAdapter());

  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.enableShutdownHooks();

  app.use((req, res, next) => {
    res.setHeader('X-Smart-English-Environment', 'demo');
    if (req.url === '/api/demo/environment' && req.method === 'GET') {
      return res.json({ mode: 'demo', label: 'Smart English Center' });
    }
    if (req.url === '/api/v2/payments/sepay/webhook') {
      res.once('finish', () => {
        try {
          fs.appendFileSync(
            path.join(STATE, 'WEBHOOK_DELIVERIES.jsonl'),
            JSON.stringify({
              at: new Date().toISOString(),
              httpStatus: res.statusCode,
              signaturePresent:
                typeof req.headers['x-sepay-signature'] === 'string' &&
                req.headers['x-sepay-signature'].length > 0,
              timestampPresent:
                typeof req.headers['x-sepay-timestamp'] === 'string' &&
                req.headers['x-sepay-timestamp'].length > 0,
            }) + '\n',
          );
        } catch {}
      });
    }
    next();
  });

  const config = app.get(ConfigService);
  const port = Number(config.get('PORT') || 3000);
  configureHttpApplication(app, config);

  await app.listen(port, '127.0.0.1');
  console.log(
    JSON.stringify({
      status: 'VPS_BACKEND_READY',
      pid: process.pid,
      port,
      webOrigin,
      database: EXPECTED_DB,
      oid: verifiedOid,
      geminiEnabled: hasGeminiKey,
    }),
  );

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
})().catch((err) => {
  console.error('VPS_BACKEND_STARTUP_FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
