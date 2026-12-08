'use strict';

const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const EXPECTED_DB = 'v2_wave01_dev_test_w04b_br136_demo_20261111_42db33';
const EXPECTED_MARKER = 'SMART_ENGLISH_DISPOSABLE_E2E_V1';

const MAKER_HVU_ID = 'a6fd6f0c-7a65-4da8-b8f1-2b86dc5b4bbf';
const CHECKER_HVU_ID = 'c1f5a87d-f752-4a9d-9e65-8a3623277c4f';
const ADMIN_REQ_ID = '782f2277-cccc-43d1-8316-0187d6e2a978';
const ADMIN_APP_ID = 'fca602ed-a86e-41ee-8dd0-0cc13d020b81';

const INSTRUCTOR_THU_HA = '5c8e1949-afbb-407f-913c-f779a1cb256c';
const INSTRUCTOR_HOANG_NAM = 'd1000000-0000-4000-8000-000000000101';
const INSTRUCTOR_THANH_TAM = 'd1000000-0000-4000-8000-000000000102';

const ROOM_A204 = 'd8332c72-e1b8-48fb-9167-24287337efc3';
const ROOM_B102 = 'b3ffff5f-4b08-4a47-a466-3415cc4e89d0';
const ROOM_C305 = '64d35064-67d5-41c0-9f87-209785e6d009';

const NEW_OPEN_CLASSES = [
  // 1. TOEIC 4 Kỹ Năng Toàn Diện 650+ (sibling SE-4SK-650-400K)
  {
    siblingCode: 'SE-4SK-650-400K',
    id: 'd2000000-0000-4000-8000-000000000201',
    code: 'SE-4SK-650-357',
    name: 'TOEIC 4 Kỹ Năng 650+ — Tối 3-5-7 (Ca 18:30)',
    modality: 'OFFLINE',
    instructorId: INSTRUCTOR_THU_HA,
    roomId: ROOM_C305,
    maxStudents: 18,
    daysOfWeek: [2, 4, 6],
    startTime: '18:30',
    endTime: '20:00',
    totalSessions: 24,
    periodsPerSession: 2,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-26',
    enrollmentEndIso: '2027-01-25T16:00:00.000Z',
  },
  {
    siblingCode: 'SE-4SK-650-400K',
    id: 'd2000000-0000-4000-8000-000000000202',
    code: 'SE-4SK-650-ONL',
    name: 'TOEIC 4 Kỹ Năng 650+ — Trực tuyến Cuối tuần T7-CN',
    modality: 'ONLINE',
    instructorId: INSTRUCTOR_HOANG_NAM,
    roomId: null,
    onlineLocationText: 'Google Meet trực tuyến',
    maxStudents: 22,
    daysOfWeek: [6, 7],
    startTime: '09:00',
    endTime: '11:15',
    totalSessions: 16,
    periodsPerSession: 3,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-30',
    enrollmentEndIso: '2027-01-29T16:00:00.000Z',
  },

  // 2. TOEIC Intensive 750+ (sibling SE-LR-750-400K)
  {
    siblingCode: 'SE-LR-750-400K',
    id: 'd2000000-0000-4000-8000-000000000203',
    code: 'SE-LR-750-246',
    name: 'TOEIC Intensive 750+ — Tối 2-4-6 (Ca 18:30)',
    modality: 'HYBRID',
    instructorId: INSTRUCTOR_THU_HA,
    roomId: ROOM_C305,
    maxStudents: 20,
    daysOfWeek: [1, 3, 5],
    startTime: '18:30',
    endTime: '20:00',
    totalSessions: 24,
    periodsPerSession: 2,
    durationWeeks: 8,
    firstSessionYmd: '2027-02-15',
    enrollmentEndIso: '2027-02-14T16:00:00.000Z',
  },
  {
    siblingCode: 'SE-LR-750-400K',
    id: 'd2000000-0000-4000-8000-000000000204',
    code: 'SE-LR-750-ONL',
    name: 'TOEIC Intensive 750+ — Trực tuyến Tối 3-5-7 (Ca 20:15)',
    modality: 'ONLINE',
    instructorId: INSTRUCTOR_HOANG_NAM,
    roomId: null,
    onlineLocationText: 'Google Meet trực tuyến',
    maxStudents: 24,
    daysOfWeek: [2, 4, 6],
    startTime: '20:15',
    endTime: '21:45',
    totalSessions: 24,
    periodsPerSession: 2,
    durationWeeks: 8,
    firstSessionYmd: '2027-02-16',
    enrollmentEndIso: '2027-02-15T16:00:00.000Z',
  },

  // 3. TOEIC L&R Advancing 550+ (sibling SE-LR-550-350K)
  {
    siblingCode: 'SE-LR-550-350K',
    id: 'd2000000-0000-4000-8000-000000000205',
    code: 'SE-LR-550-357',
    name: 'TOEIC L&R Advancing 550+ — Tối 3-5-7 (Ca 18:00)',
    modality: 'OFFLINE',
    instructorId: INSTRUCTOR_THANH_TAM,
    roomId: ROOM_A204,
    maxStudents: 20,
    daysOfWeek: [2, 4, 6],
    startTime: '18:00',
    endTime: '19:30',
    totalSessions: 24,
    periodsPerSession: 2,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-26',
    enrollmentEndIso: '2027-01-25T16:00:00.000Z',
  },
  {
    siblingCode: 'SE-LR-550-350K',
    id: 'd2000000-0000-4000-8000-000000000206',
    code: 'SE-LR-550-ONL',
    name: 'TOEIC L&R Advancing 550+ — Trực tuyến Cuối tuần T7-CN',
    modality: 'ONLINE',
    instructorId: INSTRUCTOR_THU_HA,
    roomId: null,
    onlineLocationText: 'Google Meet trực tuyến',
    maxStudents: 24,
    daysOfWeek: [6, 7],
    startTime: '14:00',
    endTime: '16:15',
    totalSessions: 16,
    periodsPerSession: 3,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-30',
    enrollmentEndIso: '2027-01-29T16:00:00.000Z',
  },

  // 4. TOEIC Listening Focus & Reflex 550+ (sibling SE-LIST-550-350K)
  {
    siblingCode: 'SE-LIST-550-350K',
    id: 'd2000000-0000-4000-8000-000000000207',
    code: 'SE-LIST-550-246',
    name: 'TOEIC Listening Focus 550+ — Tối 2-4-6 (Ca 18:00)',
    modality: 'HYBRID',
    instructorId: INSTRUCTOR_HOANG_NAM,
    roomId: ROOM_B102,
    maxStudents: 18,
    daysOfWeek: [1, 3, 5],
    startTime: '18:00',
    endTime: '19:30',
    totalSessions: 24,
    periodsPerSession: 2,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-25',
    enrollmentEndIso: '2027-01-24T16:00:00.000Z',
  },
  {
    siblingCode: 'SE-LIST-550-350K',
    id: 'd2000000-0000-4000-8000-000000000208',
    code: 'SE-LIST-550-ONL',
    name: 'TOEIC Listening Focus 550+ — Trực tuyến Tối 2-4-6 (Ca 20:00)',
    modality: 'ONLINE',
    instructorId: INSTRUCTOR_THANH_TAM,
    roomId: null,
    onlineLocationText: 'Google Meet trực tuyến',
    maxStudents: 22,
    daysOfWeek: [1, 3, 5],
    startTime: '20:00',
    endTime: '21:30',
    totalSessions: 24,
    periodsPerSession: 2,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-25',
    enrollmentEndIso: '2027-01-24T16:00:00.000Z',
  },

  // 5. TOEIC Reading Strategies & Grammar 550+ (sibling SE-READ-550-300K)
  {
    siblingCode: 'SE-READ-550-300K',
    id: 'd2000000-0000-4000-8000-000000000209',
    code: 'SE-READ-550-WKND',
    name: 'TOEIC Reading & Grammar 550+ — Cuối tuần T7-CN (Ca 08:30)',
    modality: 'OFFLINE',
    instructorId: INSTRUCTOR_THU_HA,
    roomId: ROOM_A204,
    maxStudents: 20,
    daysOfWeek: [6, 7],
    startTime: '08:30',
    endTime: '10:45',
    totalSessions: 16,
    periodsPerSession: 3,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-23',
    enrollmentEndIso: '2027-01-22T16:00:00.000Z',
  },
  {
    siblingCode: 'SE-READ-550-300K',
    id: 'd2000000-0000-4000-8000-000000000210',
    code: 'SE-READ-550-ONL',
    name: 'TOEIC Reading & Grammar 550+ — Trực tuyến Tối 3-5-7 (Ca 19:45)',
    modality: 'ONLINE',
    instructorId: INSTRUCTOR_THANH_TAM,
    roomId: null,
    onlineLocationText: 'Google Meet trực tuyến',
    maxStudents: 24,
    daysOfWeek: [2, 4, 6],
    startTime: '19:45',
    endTime: '21:15',
    totalSessions: 24,
    periodsPerSession: 2,
    durationWeeks: 8,
    firstSessionYmd: '2027-01-19',
    enrollmentEndIso: '2027-01-18T16:00:00.000Z',
  },
];

function computeSessionDates(firstSessionYmd, daysOfWeek, totalSessions) {
  const results = [];
  const cursor = new Date(`${firstSessionYmd}T00:00:00.000Z`);
  let guard = 0;
  while (results.length < totalSessions && guard < 366) {
    guard += 1;
    const isoDow = cursor.getUTCDay() === 0 ? 7 : cursor.getUTCDay();
    if (daysOfWeek.includes(isoDow)) {
      results.push({
        ymd: cursor.toISOString().slice(0, 10),
        dayOfWeek: isoDow,
      });
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  if (results.length !== totalSessions) {
    throw new Error(`Could not compute ${totalSessions} sessions from ${firstSessionYmd}`);
  }
  return results;
}

async function clonePublishedLmsSections(db, sourceClassId, targetClassId, instructorId) {
  const tempSid = `provision-lms-${randomUUID()}`;
  await db.query(
    `INSERT INTO user_sessions (sid, sess, expire)
     VALUES ($1, $2::json, clock_timestamp() + interval '10 minutes')`,
    [tempSid, JSON.stringify({ cookie: { originalMaxAge: 600000 }, userId: instructorId })],
  );

  await db.query(
    `SELECT set_config('app.class_lms_actor', $1, true), set_config('app.class_lms_session', $2, true)`,
    [instructorId, tempSid],
  );

  const { rows: srcSections } = await db.query(
    `SELECT id, title, introduction, "orderIndex", "publishedRevisionId"
     FROM class_sections
     WHERE "classOfferingId" = $1
     ORDER BY "orderIndex" ASC`,
    [sourceClassId],
  );

  for (const sec of srcSections) {
    const newSecId = randomUUID();
    await db.query(
      `INSERT INTO class_sections (id, "classOfferingId", title, introduction, "orderIndex", "lockVersion", "createdById", "updatedById", "revisionNumber")
       VALUES ($1, $2, $3, $4, $5, 0, $6, $6, 0)`,
      [newSecId, targetClassId, sec.title, sec.introduction, sec.orderIndex, instructorId],
    );

    if (sec.publishedRevisionId) {
      const secRevId = randomUUID();
      await db.query(
        `INSERT INTO class_section_revisions (id, "sectionId", number, title, introduction, "sourceLockVersion", "publishedById")
         VALUES ($1, $2, 1, $3, $4, 0, $5)`,
        [secRevId, newSecId, sec.title, sec.introduction, instructorId],
      );
      await db.query(
        `UPDATE class_sections
         SET "publishedRevisionId" = $2, "revisionNumber" = 1, "lockVersion" = 1, "updatedById" = $3
         WHERE id = $1`,
        [newSecId, secRevId, instructorId],
      );
    }

    const { rows: srcActs } = await db.query(
      `SELECT type, title, introduction, "contentMarkdown", "resourceUrl", "storageKey",
              "originalFileName", "mimeType", "fileBytes", "fileSha256",
              "sourceLessonId", "sourceResourceId", "sourceUpdatedAt",
              state, "orderIndex"
       FROM class_activities
       WHERE "sectionId" = $1 AND type IN ('LESSON', 'RESOURCE')
       ORDER BY "orderIndex" ASC`,
      [sec.id],
    );

    for (let idx = 0; idx < srcActs.length; idx += 1) {
      const act = srcActs[idx];
      const newActId = randomUUID();
      await db.query(
        `INSERT INTO class_activities (
          id, "sectionId", type, title, introduction, "contentMarkdown",
          "resourceUrl", "storageKey", "originalFileName", "mimeType", "fileBytes", "fileSha256",
          "sourceLessonId", "sourceResourceId", "sourceUpdatedAt",
          state, "orderIndex", "lockVersion", "revisionNumber", "createdById", "updatedById"
        ) VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12,
          $13, $14, $15,
          'DRAFT', $16, 0, 0, $17, $17
        )`,
        [
          newActId,
          newSecId,
          act.type,
          act.title,
          act.introduction,
          act.contentMarkdown,
          act.resourceUrl,
          act.storageKey,
          act.originalFileName,
          act.mimeType,
          act.fileBytes,
          act.fileSha256,
          act.sourceLessonId,
          act.sourceResourceId,
          act.sourceUpdatedAt,
          idx,
          instructorId,
        ],
      );

      if (act.state === 'PUBLISHED') {
        const actRevId = randomUUID();
        await db.query(
          `INSERT INTO class_activity_revisions (
            id, "activityId", "classOfferingId", number, type, title, introduction, "contentMarkdown",
            "resourceUrl", "storageKey", "originalFileName", "mimeType", "fileBytes", "fileSha256",
            "sourceLessonId", "sourceResourceId", "sourceUpdatedAt", "publishedById"
          ) VALUES (
            $1, $2, $3, 1, $4, $5, $6, $7,
            $8, $9, $10, $11, $12, $13,
            $14, $15, $16, $17
          )`,
          [
            actRevId,
            newActId,
            targetClassId,
            act.type,
            act.title,
            act.introduction,
            act.contentMarkdown,
            act.resourceUrl,
            act.storageKey,
            act.originalFileName,
            act.mimeType,
            act.fileBytes,
            act.fileSha256,
            act.sourceLessonId,
            act.sourceResourceId,
            act.sourceUpdatedAt,
            instructorId,
          ],
        );
        await db.query(
          `UPDATE class_activities
           SET state = 'PUBLISHED', "publishedRevisionId" = $2, "revisionNumber" = 1, "lockVersion" = 1, "updatedById" = $3
           WHERE id = $1`,
          [newActId, actRevId, instructorId],
        );
      }
    }
  }

  await db.query(`DELETE FROM user_sessions WHERE sid = $1`, [tempSid]);
}

async function ensureOpenCourseClasses(connectionString) {
  const db = new Client({ connectionString, connectionTimeoutMillis: 8000 });
  await db.connect();
  try {
    const { rows: idRows } = await db.query(
      `SELECT current_database() AS db, shobj_description(oid, 'pg_database') AS marker
       FROM pg_database WHERE datname = current_database()`,
    );
    const identity = idRows[0];
    if (!identity || identity.db !== EXPECTED_DB || identity.marker !== EXPECTED_MARKER) {
      return { skipped: true, reason: 'NON_DEMO_DATABASE', createdCount: 0 };
    }

    const targetCodes = NEW_OPEN_CLASSES.map((c) => c.code);
    const { rows: existingRows } = await db.query(
      `SELECT code FROM class_offerings WHERE code = ANY($1::text[])`,
      [targetCodes],
    );
    const existingCodes = new Set(existingRows.map((r) => r.code));

    const { rows: readRows } = await db.query(
      `SELECT "enrollmentEnd" FROM class_offerings WHERE code = 'SE-READ-550-300K'`,
    );
    const needReadWindowExtend =
      readRows[0] &&
      readRows[0].enrollmentEnd &&
      new Date(readRows[0].enrollmentEnd) < new Date('2027-01-10T00:00:00.000Z');

    if (existingCodes.size === NEW_OPEN_CLASSES.length && !needReadWindowExtend) {
      return { skipped: true, reason: 'ALREADY_PROVISIONED', createdCount: 0 };
    }

    await db.query('BEGIN');

    if (needReadWindowExtend) {
      await db.query(
        `UPDATE class_offerings
         SET "enrollmentEnd" = '2027-01-16T02:00:00.000Z', "updatedAt" = NOW()
         WHERE code = 'SE-READ-550-300K'`,
      );
    }

    // Ensure the 2 additional realistic instructors exist
    const { rows: teacherBase } = await db.query(
      `SELECT "passwordHash" FROM users WHERE email = 'teacher@gmail.com' LIMIT 1`,
    );
    const fallbackHash =
      teacherBase[0]?.passwordHash ||
      '$argon2id$v=19$m=65536,t=3,p=4$c21hcnRlbGVhcm5pbmdhcHA$0000000000000000000000000000000000000000000';

    for (const inst of [
      {
        id: INSTRUCTOR_HOANG_NAM,
        email: 'instructor.nam@smartenglishcenter.site',
        fullName: 'ThS. Phạm Hoàng Nam',
      },
      {
        id: INSTRUCTOR_THANH_TAM,
        email: 'instructor.tam@smartenglishcenter.site',
        fullName: 'ThS. Võ Thanh Tâm',
      },
    ]) {
      await db.query(
        `INSERT INTO users (id, email, "passwordHash", "fullName", role, status, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, 'INSTRUCTOR', 'ACTIVE', NOW(), NOW())
         ON CONFLICT (id) DO NOTHING`,
        [inst.id, inst.email, fallbackHash, inst.fullName],
      );
    }

    const { rows: rooms } = await db.query(`SELECT id, code, name, location FROM rooms`);
    const roomMap = new Map(rooms.map((r) => [r.id, r]));

    const { rows: inspectors } = await db.query(
      `SELECT id FROM users WHERE role = 'TEACHING_INSPECTOR' AND status = 'ACTIVE'`,
    );

    const createdCodes = [];

    for (const spec of NEW_OPEN_CLASSES) {
      if (existingCodes.has(spec.code)) continue;

      const { rows: sibRows } = await db.query(
        `SELECT o.id AS "siblingId", o."courseId", o."versionId", o."enrollmentStart",
                v.title AS "vTitle", v.description AS "vDescription", v.level AS "vLevel",
                v."skillScope" AS "vSkillScope", v."standardPricingType" AS "vPricingType",
                v."standardTuitionFeeVnd" AS "vFee", v."approvedAt" AS "vApprovedAt"
         FROM class_offerings o
         JOIN course_versions v ON v.id = o."versionId"
         WHERE o.code = $1
         LIMIT 1`,
        [spec.siblingCode],
      );
      const sib = sibRows[0];
      if (!sib) {
        throw new Error(`Sibling class ${spec.siblingCode} not found`);
      }

      const occurrences = computeSessionDates(
        spec.firstSessionYmd,
        spec.daysOfWeek,
        spec.totalSessions,
      );
      const firstYmd = occurrences[0].ymd;
      const lastYmd = occurrences[occurrences.length - 1].ymd;

      const classStartIso = `${firstYmd}T${spec.startTime}:00+07:00`;
      const classEndIso = `${lastYmd}T23:59:00+07:00`;
      const totalPeriods = spec.totalSessions * spec.periodsPerSession;
      const room = spec.roomId ? roomMap.get(spec.roomId) : null;
      const locationText = room
        ? `${room.code} — ${room.name} (${room.location})`
        : spec.onlineLocationText || 'Google Meet trực tuyến';

      // 1. Insert class_offerings matching offer_terms_guard snapshot
      await db.query(
        `INSERT INTO class_offerings (
          id, "courseId", "versionId", "instructorId", "defaultRoomId",
          code, name, status, modality,
          "pricingType", "tuitionFeeVnd",
          "termsTitle", "termsDescription", "termsLevel", "termsSkillScope",
          "approvedPricingType", "approvedTuitionFeeVnd", "termsApprovedAt",
          "maxStudents", "totalSessions", "totalPeriods", "periodsPerSession", "durationWeeks",
          "enrollmentStart", "enrollmentEnd", "classStart", "classEnd",
          "createdAt", "updatedAt"
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, 'OPEN', $8,
          $9, $10,
          $11, $12, $13, $14,
          $9, $10, $15,
          $16, $17, $18, $19, $20,
          $21, $22::timestamptz, $23::timestamptz, $24::timestamptz,
          NOW(), NOW()
        )`,
        [
          spec.id,
          sib.courseId,
          sib.versionId,
          spec.instructorId,
          spec.roomId,
          spec.code,
          spec.name,
          spec.modality,
          sib.vPricingType,
          sib.vFee,
          sib.vTitle,
          sib.vDescription,
          sib.vLevel,
          sib.vSkillScope,
          sib.vApprovedAt,
          spec.maxStudents,
          spec.totalSessions,
          totalPeriods,
          spec.periodsPerSession,
          spec.durationWeeks,
          sib.enrollmentStart,
          spec.enrollmentEndIso,
          classStartIso,
          classEndIso,
        ],
      );

      // 2. Clone published LMS sections & lessons/resources while co.instructorId = instructorId (before assignments)
      await clonePublishedLmsSections(db, sib.siblingId, spec.id, spec.instructorId);

      // 3. Grant academic.schedule.approve on CLASS to Training Academic Manager (MAKER_HVU_ID), and class.read to inspectors
      await db.query(
        `INSERT INTO permission_grants (
          id, "userId", capability, "scopeType", "scopeId",
          "requestedBy", "approvedBy", "approvedAt", "effectiveAt", "expiresAt", reason, "createdAt"
        ) VALUES (
          $1, $2, 'academic.schedule.approve', 'CLASS', $3,
          $4, $5, clock_timestamp() - interval '1 minute', clock_timestamp() - interval '1 minute', '2028-06-01T00:00:00.000Z',
          'Cấp quyền duyệt lịch và phân công cho lớp mở bổ sung đợt tuyển sinh 2027', NOW()
        )`,
        [randomUUID(), MAKER_HVU_ID, spec.id, ADMIN_REQ_ID, ADMIN_APP_ID],
      );

      for (const insp of inspectors) {
        if (insp.id === ADMIN_REQ_ID || insp.id === ADMIN_APP_ID) continue;
        await db.query(
          `INSERT INTO permission_grants (
            id, "userId", capability, "scopeType", "scopeId",
            "requestedBy", "approvedBy", "approvedAt", "effectiveAt", "expiresAt", reason, "createdAt"
          ) VALUES (
            $1, $2, 'class.read', 'CLASS', $3,
            $4, $5, clock_timestamp() - interval '1 minute', clock_timestamp() - interval '1 minute', '2028-06-01T00:00:00.000Z',
            'Cấp quyền tra cứu lịch thanh tra cho lớp mở mới', NOW()
          )`,
          [randomUUID(), insp.id, spec.id, ADMIN_REQ_ID, ADMIN_APP_ID],
        );
      }

      // 4. Create & approve official class_instructor_assignment (DRAFT -> PENDING_APPROVAL -> PUBLISHED)
      const assignId = randomUUID();
      const reason = `Mở lớp lựa chọn lịch học linh hoạt cho khóa học (${spec.code})`;
      await db.query(
        `INSERT INTO class_instructor_assignments (
          id, "classOfferingId", "instructorId",
          "effectiveFrom", "effectiveTo", "reservedUntil",
          state, "proposedBy", "eligibilityConfirmed", reason, "lockVersion"
        ) VALUES (
          $1, $2, $3,
          clock_timestamp() + interval '5 seconds',
          ($4::timestamptz + interval '14 days'),
          ($4::timestamptz + interval '14 days'),
          'DRAFT', $5, false, $6, 0
        )`,
        [assignId, spec.id, spec.instructorId, classEndIso, MAKER_HVU_ID, reason],
      );
      await db.query(
        `UPDATE class_instructor_assignments
         SET state = 'PENDING_APPROVAL', "submittedAt" = clock_timestamp(), "lockVersion" = 1
         WHERE id = $1`,
        [assignId],
      );
      await db.query(
        `UPDATE class_instructor_assignments
         SET state = 'PUBLISHED', "approvedBy" = $2, "approvedAt" = clock_timestamp(),
             "eligibilityConfirmed" = true, "decisionReason" = $3, "lockVersion" = 2
         WHERE id = $1`,
        [assignId, MAKER_HVU_ID, reason],
      );

      // 5. Insert weekly class_schedule_slots
      const slotByDow = new Map();
      for (const dow of spec.daysOfWeek) {
        const slotId = randomUUID();
        const meetingUrl =
          spec.modality === 'ONLINE' || spec.modality === 'HYBRID'
            ? `https://meet.google.com/se-${spec.code.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10)}`
            : null;
        const { rows: slotRows } = await db.query(
          `INSERT INTO class_schedule_slots (
            id, "classOfferingId", "dayOfWeek", "startTime", "endTime",
            "roomId", "locationText", "meetingUrl", "createdAt", "updatedAt"
          ) VALUES (
            $1, $2, $3, $4::time, $5::time,
            $6, $7, $8, NOW(), NOW()
          ) RETURNING id, "updatedAt", "meetingUrl"`,
          [
            slotId,
            spec.id,
            dow,
            `${spec.startTime}:00`,
            `${spec.endTime}:00`,
            spec.roomId,
            locationText,
            meetingUrl,
          ],
        );
        slotByDow.set(dow, slotRows[0]);
      }

      // 6. Read sibling roadmap topics for rich Vietnamese lesson titles
      const { rows: sibRoadmap } = await db.query(
        `SELECT "topicTitle", "contentSummary", "sourceModuleId"
         FROM class_roadmap_items
         WHERE "classOfferingId" = $1
         ORDER BY "orderIndex" ASC, "sessionNumber" ASC`,
        [sib.siblingId],
      );

      // 7. Create & approve all dated teaching_sessions + class_roadmap_items
      const sessionModality = spec.modality === 'ONLINE' ? 'ONLINE' : 'OFFLINE';
      const requiredCaps = sessionModality === 'ONLINE' ? '{}' : '{PROJECTOR}';

      for (let i = 0; i < occurrences.length; i += 1) {
        const occ = occurrences[i];
        const slot = slotByDow.get(occ.dayOfWeek);
        const sessId = randomUUID();
        const occId = randomUUID();
        const startsAtIso = `${occ.ymd}T${spec.startTime}:00+07:00`;
        const endsAtIso = `${occ.ymd}T${spec.endTime}:00+07:00`;
        const genKey = `${spec.id}|${slot.id}|${occ.ymd}|Asia/Ho_Chi_Minh`;

        await db.query(
          `INSERT INTO teaching_sessions (
            id, "occurrenceId", revision, "classOfferingId",
            "startsAt", "endsAt", timezone, modality,
            "roomId", "instructorId", "assignmentId", "requiredCapabilities",
            "sourceTemplateId", "sourceTemplateUpdatedAt", "generationKey",
            "generatedFrom", "generatedThrough",
            state, intent, "proposedBy", reason, "lockVersion"
          ) VALUES (
            $1, $2, 1, $3,
            $4::timestamptz, $5::timestamptz, 'Asia/Ho_Chi_Minh', $6,
            $7, $8, $9, $10::"RoomCapability"[],
            $11, $12, $13,
            $14::date, $15::date,
            'DRAFT', 'PUBLISH', $16, $17, 0
          )`,
          [
            sessId,
            occId,
            spec.id,
            startsAtIso,
            endsAtIso,
            sessionModality,
            spec.roomId,
            spec.instructorId,
            assignId,
            requiredCaps,
            slot.id,
            slot.updatedAt,
            genKey,
            firstYmd,
            lastYmd,
            MAKER_HVU_ID,
            reason,
          ],
        );

        await db.query(
          `UPDATE teaching_sessions
           SET state = 'PENDING_APPROVAL', "submittedAt" = clock_timestamp(), "lockVersion" = 1
           WHERE id = $1`,
          [sessId],
        );
        await db.query(
          `UPDATE teaching_sessions
           SET state = 'PUBLISHED', "approvedBy" = $2, "approvedAt" = clock_timestamp(),
               "decisionReason" = $3, "lockVersion" = 2
           WHERE id = $1`,
          [sessId, MAKER_HVU_ID, reason],
        );

        // Map roadmap topic proportionally so 16-session or 24-session classes cover all modules cleanly
        const srcIdx =
          sibRoadmap.length > 0
            ? Math.min(
                sibRoadmap.length - 1,
                Math.floor((i * sibRoadmap.length) / occurrences.length),
              )
            : -1;
        const topicRow = srcIdx >= 0 ? sibRoadmap[srcIdx] : null;
        const weekNum = Math.floor(i / spec.daysOfWeek.length) + 1;

        await db.query(
          `INSERT INTO class_roadmap_items (
            id, "classOfferingId", "weekNumber", "sessionNumber", "sessionDate",
            "startTime", "endTime", periods, modality,
            "roomId", "locationText", "meetingUrl",
            "topicTitle", "contentSummary", "sourceModuleId", "teachingSessionId",
            "orderIndex", "createdAt", "updatedAt"
          ) VALUES (
            $1, $2, $3, $4, $5::date,
            $6, $7, $8, $9,
            $10, $11, $12,
            $13, $14, $15, $16,
            $17, NOW(), NOW()
          )`,
          [
            randomUUID(),
            spec.id,
            weekNum,
            i + 1,
            occ.ymd,
            spec.startTime,
            spec.endTime,
            spec.periodsPerSession,
            sessionModality,
            spec.roomId,
            locationText,
            slot.meetingUrl,
            topicRow?.topicTitle || `Buổi ${i + 1} · Chuyên đề luyện thi TOEIC`,
            topicRow?.contentSummary || `Tuần ${weekNum}`,
            topicRow?.sourceModuleId || null,
            sessId,
            i,
          ],
        );
      }

      createdCodes.push(spec.code);
    }

    await db.query('COMMIT');
    return {
      skipped: false,
      createdCount: createdCodes.length,
      createdCodes,
      extendedReadEnrollmentWindow: Boolean(needReadWindowExtend),
    };
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw error;
  } finally {
    await db.end();
  }
}

module.exports = { ensureOpenCourseClasses };

if (require.main === module) {
  const url = (process.env.DATABASE_URL || '').trim();
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  ensureOpenCourseClasses(url)
    .then((res) => console.log('[ensure-open-course-classes]', JSON.stringify(res)))
    .catch((err) => {
      console.error('[ensure-open-course-classes] FAILED:', err);
      process.exit(1);
    });
}
