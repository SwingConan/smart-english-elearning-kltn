import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Subject, type Subscription } from 'rxjs';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import type { AuthorityActor } from '../authorization/authorization.service';
import {
  currentAssignmentWindow,
  effectiveInstructorScope,
} from '../authorization/instructor-scope';

export type ChatChannelType = 'CLASS_PUBLIC' | 'DIRECT_STUDENT';

export const STUDENT_RECALL_WINDOW_MINUTES = 10;
export const MAX_CHAT_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface UploadedChatImageFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

export interface ClassChatMessageView {
  id: string;
  classOfferingId: string;
  channelType: ChatChannelType;
  studentId: string | null;
  senderId: string;
  senderRole: 'INSTRUCTOR' | 'STUDENT';
  senderName: string;
  body: string;
  hasImage: boolean;
  imageName: string | null;
  isPinned: boolean;
  isRecalled: boolean;
  recalledAt: string | null;
  recalledByRole: 'INSTRUCTOR' | 'STUDENT' | null;
  createdAt: string;
}

export interface ClassChatParticipant {
  id: string;
  fullName: string;
  role: 'INSTRUCTOR' | 'STUDENT';
}

export interface ClassChatWorkspaceView {
  classId: string;
  classCode: string;
  className: string;
  viewerId: string;
  viewerName: string;
  viewerRole: 'INSTRUCTOR' | 'STUDENT';
  recallWindowMinutes: number;
  instructor: ClassChatParticipant | null;
  students: ClassChatParticipant[];
  messages: ClassChatMessageView[];
}

export type ClassChatStreamEvent =
  | { type: 'message.created'; message: ClassChatMessageView }
  | { type: 'message.updated'; message: ClassChatMessageView }
  | { type: 'message.deleted'; messageId: string; channelType: ChatChannelType; studentId: string | null };

interface VerifiedChatViewer {
  userId: string;
  fullName: string;
  role: 'INSTRUCTOR' | 'STUDENT';
  classId: string;
  classCode: string;
  className: string;
  instructorId: string | null;
}

interface RawChatRow {
  id: string;
  class_offering_id: string;
  channel_type: string;
  student_id: string | null;
  sender_id: string;
  sender_role: string;
  sender_name: string;
  body: string;
  has_image?: boolean;
  image_name?: string | null;
  is_pinned: boolean;
  is_recalled?: boolean;
  recalled_at?: Date | string | null;
  recalled_by_role?: string | null;
  created_at: Date | string;
}

interface SpamStamp {
  timestamps: number[];
  lastText: string;
  lastSentAt: number;
}

function toIsoOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function detectImageMimeFromMagicBytes(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a or GIF89a
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'image/gif';
  }
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function sanitizeImageName(raw: string | undefined): string {
  const cleaned = String(raw ?? 'hinh-anh-lop-hoc')
    .replace(/[^\w.\-() ]+/g, '_')
    .trim()
    .slice(0, 120);
  return cleaned || 'hinh-anh-lop-hoc.jpg';
}

function mapChatRow(r: RawChatRow): ClassChatMessageView {
  const isRecalled = Boolean(r.is_recalled);
  return {
    id: String(r.id),
    classOfferingId: String(r.class_offering_id),
    channelType: r.channel_type === 'DIRECT_STUDENT' ? 'DIRECT_STUDENT' : 'CLASS_PUBLIC',
    studentId: r.student_id ? String(r.student_id) : null,
    senderId: String(r.sender_id),
    senderRole: r.sender_role === 'INSTRUCTOR' ? 'INSTRUCTOR' : 'STUDENT',
    senderName: String(r.sender_name),
    body: isRecalled ? '' : String(r.body ?? ''),
    hasImage: isRecalled ? false : Boolean(r.has_image),
    imageName: isRecalled || !r.image_name ? null : String(r.image_name),
    isPinned: isRecalled ? false : Boolean(r.is_pinned),
    isRecalled,
    recalledAt: toIsoOrNull(r.recalled_at),
    recalledByRole:
      r.recalled_by_role === 'INSTRUCTOR'
        ? 'INSTRUCTOR'
        : r.recalled_by_role === 'STUDENT'
          ? 'STUDENT'
          : null,
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : new Date(String(r.created_at)).toISOString(),
  };
}

const SELECT_MESSAGE_COLUMNS = `
  id,
  class_offering_id,
  channel_type,
  student_id,
  sender_id,
  sender_role,
  sender_name,
  body,
  has_image,
  image_name,
  is_pinned,
  is_recalled,
  recalled_at,
  recalled_by_role,
  created_at
`;

@Injectable()
export class ClassChatService implements OnModuleInit {
  private tableReady = false;
  private readonly channels = new Map<string, Subject<ClassChatStreamEvent>>();
  private readonly spamTracker = new Map<string, SpamStamp>();

  constructor(private readonly db: PrismaService) {}

  async onModuleInit() {
    await this.ensureTable().catch(() => {
      // Lazy retry on first chat request if DB is not yet reachable during boot
    });
  }

  async ensureTable() {
    if (this.tableReady || typeof this.db?.$executeRawUnsafe !== 'function') return;
    await this.db.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS lms_local_class_chat_messages (
        id TEXT PRIMARY KEY,
        class_offering_id TEXT NOT NULL,
        channel_type TEXT NOT NULL DEFAULT 'CLASS_PUBLIC',
        student_id TEXT,
        sender_id TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        has_image BOOLEAN NOT NULL DEFAULT false,
        image_mime TEXT,
        image_name TEXT,
        image_bytes BYTEA,
        is_pinned BOOLEAN NOT NULL DEFAULT false,
        is_recalled BOOLEAN NOT NULL DEFAULT false,
        recalled_at TIMESTAMPTZ,
        recalled_by_role TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
    await this.db.$executeRawUnsafe(`
      ALTER TABLE lms_local_class_chat_messages
        ADD COLUMN IF NOT EXISTS has_image BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS image_mime TEXT,
        ADD COLUMN IF NOT EXISTS image_name TEXT,
        ADD COLUMN IF NOT EXISTS image_bytes BYTEA,
        ADD COLUMN IF NOT EXISTS is_recalled BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS recalled_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS recalled_by_role TEXT;
    `);
    await this.db.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS idx_lms_local_chat_class_created
      ON lms_local_class_chat_messages (class_offering_id, created_at ASC);
    `);
    this.tableReady = true;
  }

  private subjectForClass(classId: string): Subject<ClassChatStreamEvent> {
    let subj = this.channels.get(classId);
    if (!subj) {
      subj = new Subject<ClassChatStreamEvent>();
      this.channels.set(classId, subj);
    }
    return subj;
  }

  private emit(classId: string, event: ClassChatStreamEvent) {
    const subj = this.channels.get(classId);
    if (subj) {
      subj.next(event);
    }
  }

  private checkStudentAntiSpam(classId: string, userId: string, text: string, hasImage: boolean) {
    const key = `${classId}:${userId}`;
    const now = Date.now();
    const windowMs = 15_000;
    const maxBurstMessages = 4;

    const entry = this.spamTracker.get(key) ?? {
      timestamps: [],
      lastText: '',
      lastSentAt: 0,
    };

    const recent = entry.timestamps.filter((t) => now - t < windowMs);
    if (recent.length >= maxBurstMessages) {
      throw new BadRequestException(
        'Bạn đang gửi tin nhắn liên tục quá nhanh. Vui lòng đợi khoảng 15 giây trước khi gửi tiếp để tránh làm loãng lớp học.',
      );
    }

    const normalized = text.trim().toLowerCase();
    if (
      !hasImage &&
      normalized.length > 0 &&
      normalized === entry.lastText &&
      now - entry.lastSentAt < 25_000
    ) {
      throw new BadRequestException(
        'Bạn vừa gửi nội dung tương tự cách đây ít giây. Vui lòng không gửi lặp lại nhiều lần.',
      );
    }

    recent.push(now);
    this.spamTracker.set(key, {
      timestamps: recent,
      lastText: normalized,
      lastSentAt: now,
    });
  }

  async verifyAccess(actor: AuthorityActor, classId: string): Promise<VerifiedChatViewer> {
    const [sessionRow] = await this.db.$queryRaw<{ sid: string; ms: number }[]>`
      SELECT s.sid, (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::double precision AS ms
      FROM user_sessions s
      WHERE s.sid = ${actor.sessionId}
        AND s.sess->>'userId' = ${actor.id}
        AND s.expire > clock_timestamp()
    `;
    if (!sessionRow) {
      throw new ForbiddenException('Phiên đăng nhập đã hết hạn. Vui lòng tải lại trang.');
    }

    const user = await this.db.user.findFirst({
      where: { id: actor.id, status: 'ACTIVE' },
      select: { id: true, fullName: true, role: true },
    });
    if (!user) {
      throw new ForbiddenException('Tài khoản không hợp lệ.');
    }

    const now = new Date(sessionRow.ms);

    if (user.role === 'INSTRUCTOR') {
      const cls = await this.db.classOffering.findFirst({
        where: {
          AND: [{ id: classId }, effectiveInstructorScope(user.id, currentAssignmentWindow(now))],
        },
        select: { id: true, code: true, name: true, instructorId: true },
      });
      if (!cls) {
        throw new NotFoundException('Bạn không thuộc phạm vi giảng dạy của lớp học này.');
      }
      return {
        userId: user.id,
        fullName: user.fullName,
        role: 'INSTRUCTOR',
        classId: cls.id,
        classCode: cls.code,
        className: cls.name,
        instructorId: user.id,
      };
    }

    if (user.role === 'STUDENT') {
      const enrollment = await this.db.enrollment.findFirst({
        where: {
          learnerId: user.id,
          classOfferingId: classId,
          status: { in: ['ACTIVE', 'COMPLETED'] },
        },
        select: {
          classOffering: {
            select: { id: true, code: true, name: true, instructorId: true },
          },
        },
      });
      if (!enrollment) {
        throw new NotFoundException('Bạn chưa ghi danh vào lớp học này.');
      }
      return {
        userId: user.id,
        fullName: user.fullName,
        role: 'STUDENT',
        classId: enrollment.classOffering.id,
        classCode: enrollment.classOffering.code,
        className: enrollment.classOffering.name,
        instructorId: enrollment.classOffering.instructorId,
      };
    }

    throw new ForbiddenException(
      'Chỉ Giảng viên phụ trách và Học viên của lớp mới có quyền trao đổi trong lớp học.',
    );
  }

  private async resolveClassInstructor(
    classId: string,
    fallbackInstructorId: string | null,
  ): Promise<ClassChatParticipant | null> {
    const activeAssign = await this.db.classInstructorAssignment.findFirst({
      where: {
        classOfferingId: classId,
        state: 'PUBLISHED',
      },
      orderBy: { approvedAt: 'desc' },
      select: {
        instructor: { select: { id: true, fullName: true } },
      },
    });
    if (activeAssign?.instructor) {
      return {
        id: activeAssign.instructor.id,
        fullName: activeAssign.instructor.fullName,
        role: 'INSTRUCTOR',
      };
    }
    if (fallbackInstructorId) {
      const inst = await this.db.user.findUnique({
        where: { id: fallbackInstructorId },
        select: { id: true, fullName: true },
      });
      if (inst) {
        return { id: inst.id, fullName: inst.fullName, role: 'INSTRUCTOR' };
      }
    }
    return null;
  }

  async getWorkspace(actor: AuthorityActor, classId: string): Promise<ClassChatWorkspaceView> {
    await this.ensureTable();
    const viewer = await this.verifyAccess(actor, classId);

    const [instructor, enrollments, rawMessages] = await Promise.all([
      this.resolveClassInstructor(classId, viewer.instructorId),
      this.db.enrollment.findMany({
        where: {
          classOfferingId: classId,
          status: { in: ['ACTIVE', 'COMPLETED'] },
        },
        orderBy: { enrolledAt: 'asc' },
        select: {
          learner: { select: { id: true, fullName: true } },
        },
      }),
      viewer.role === 'INSTRUCTOR'
        ? this.db.$queryRawUnsafe<RawChatRow[]>(
            `SELECT ${SELECT_MESSAGE_COLUMNS}
             FROM lms_local_class_chat_messages
             WHERE class_offering_id = $1
             ORDER BY created_at ASC
             LIMIT 300`,
            classId,
          )
        : this.db.$queryRawUnsafe<RawChatRow[]>(
            `SELECT ${SELECT_MESSAGE_COLUMNS}
             FROM lms_local_class_chat_messages
             WHERE class_offering_id = $1
               AND (channel_type = 'CLASS_PUBLIC' OR (channel_type = 'DIRECT_STUDENT' AND student_id = $2))
             ORDER BY created_at ASC
             LIMIT 300`,
            classId,
            viewer.userId,
          ),
    ]);

    const seenStudents = new Set<string>();
    const students: ClassChatParticipant[] = [];
    for (const enr of enrollments) {
      if (!seenStudents.has(enr.learner.id)) {
        seenStudents.add(enr.learner.id);
        students.push({
          id: enr.learner.id,
          fullName: enr.learner.fullName,
          role: 'STUDENT',
        });
      }
    }

    return {
      classId: viewer.classId,
      classCode: viewer.classCode,
      className: viewer.className,
      viewerId: viewer.userId,
      viewerName: viewer.fullName,
      viewerRole: viewer.role,
      recallWindowMinutes: STUDENT_RECALL_WINDOW_MINUTES,
      instructor,
      students:
        viewer.role === 'INSTRUCTOR' ? students : students.filter((s) => s.id === viewer.userId),
      messages: rawMessages.map(mapChatRow),
    };
  }

  async sendMessage(
    actor: AuthorityActor,
    classId: string,
    payload: { channelType?: string; studentId?: string | null; body?: string },
    imageFile?: UploadedChatImageFile,
  ): Promise<ClassChatMessageView> {
    await this.ensureTable();
    const viewer = await this.verifyAccess(actor, classId);

    const text = String(payload?.body ?? '').trim();
    if (text.length > 2000) {
      throw new BadRequestException('Tin nhắn tối đa 2.000 ký tự.');
    }

    let validatedMime: string | null = null;
    let validatedName: string | null = null;
    let validatedBytes: Buffer | null = null;

    if (imageFile) {
      if (!imageFile.buffer || imageFile.size <= 0) {
        throw new BadRequestException('Tệp hình ảnh đính kèm không hợp lệ.');
      }
      if (imageFile.size > MAX_CHAT_IMAGE_BYTES || imageFile.buffer.length > MAX_CHAT_IMAGE_BYTES) {
        throw new BadRequestException('Hình ảnh đính kèm vượt quá giới hạn tối đa 5 MB.');
      }
      const detectedMime = detectImageMimeFromMagicBytes(imageFile.buffer);
      if (!detectedMime) {
        throw new BadRequestException(
          'Chỉ hỗ trợ gửi tệp hình ảnh hợp lệ (JPG, PNG, WEBP hoặc GIF).',
        );
      }
      validatedMime = detectedMime;
      validatedName = sanitizeImageName(imageFile.originalname);
      validatedBytes = imageFile.buffer;
    }

    if (!text && !validatedBytes) {
      throw new BadRequestException('Vui lòng nhập nội dung tin nhắn hoặc chọn hình ảnh cần gửi.');
    }

    if (viewer.role === 'STUDENT') {
      this.checkStudentAntiSpam(classId, viewer.userId, text, Boolean(validatedBytes));
    }

    const channelType: ChatChannelType =
      payload?.channelType === 'DIRECT_STUDENT' ? 'DIRECT_STUDENT' : 'CLASS_PUBLIC';

    let targetStudentId: string | null = null;
    if (channelType === 'DIRECT_STUDENT') {
      if (viewer.role === 'STUDENT') {
        targetStudentId = viewer.userId;
      } else {
        const candidateId = String(payload?.studentId ?? '').trim();
        if (!candidateId || candidateId === 'null' || candidateId === 'undefined') {
          throw new BadRequestException('Vui lòng chọn học viên cần nhắn riêng.');
        }
        const enrolled = await this.db.enrollment.findFirst({
          where: {
            classOfferingId: classId,
            learnerId: candidateId,
            status: { in: ['ACTIVE', 'COMPLETED'] },
          },
          select: { id: true },
        });
        if (!enrolled) {
          throw new NotFoundException('Học viên không thuộc danh sách lớp học này.');
        }
        targetStudentId = candidateId;
      }
    }

    const id = randomUUID();
    const hasImage = Boolean(validatedBytes);
    const rows = await this.db.$queryRawUnsafe<RawChatRow[]>(
      `INSERT INTO lms_local_class_chat_messages (
         id, class_offering_id, channel_type, student_id, sender_id, sender_role, sender_name,
         body, has_image, image_mime, image_name, image_bytes, is_pinned, is_recalled
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, false, false)
       RETURNING ${SELECT_MESSAGE_COLUMNS}`,
      id,
      classId,
      channelType,
      targetStudentId,
      viewer.userId,
      viewer.role,
      viewer.fullName,
      text,
      hasImage,
      validatedMime,
      validatedName,
      validatedBytes,
    );

    const created = mapChatRow(rows[0]);
    this.emit(classId, { type: 'message.created', message: created });
    return created;
  }

  async getMessageImage(
    actor: AuthorityActor,
    classId: string,
    messageId: string,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    await this.ensureTable();
    const viewer = await this.verifyAccess(actor, classId);

    const rows = await this.db.$queryRawUnsafe<
      Array<{
        channel_type: string;
        student_id: string | null;
        has_image: boolean;
        is_recalled: boolean;
        image_mime: string | null;
        image_name: string | null;
        image_bytes: Buffer | Uint8Array | null;
      }>
    >(
      `SELECT channel_type, student_id, has_image, is_recalled, image_mime, image_name, image_bytes
       FROM lms_local_class_chat_messages
       WHERE id = $1 AND class_offering_id = $2`,
      messageId,
      classId,
    );

    const row = rows[0];
    if (!row || row.is_recalled || !row.has_image || !row.image_bytes) {
      throw new NotFoundException('Hình ảnh không tồn tại hoặc tin nhắn đã được thu hồi.');
    }

    if (
      viewer.role === 'STUDENT' &&
      row.channel_type === 'DIRECT_STUDENT' &&
      row.student_id !== viewer.userId
    ) {
      throw new ForbiddenException('Bạn không có quyền xem hình ảnh trong cuộc trò chuyện riêng này.');
    }

    const buf = Buffer.isBuffer(row.image_bytes)
      ? row.image_bytes
      : Buffer.from(row.image_bytes);

    return {
      buffer: buf,
      mimeType: row.image_mime || 'image/jpeg',
      fileName: row.image_name || 'hinh-anh-lop-hoc.jpg',
    };
  }

  async togglePinMessage(
    actor: AuthorityActor,
    classId: string,
    messageId: string,
  ): Promise<ClassChatMessageView> {
    await this.ensureTable();
    const viewer = await this.verifyAccess(actor, classId);
    if (viewer.role !== 'INSTRUCTOR') {
      throw new ForbiddenException('Chỉ Giảng viên của lớp mới có quyền ghim thông báo.');
    }

    const existing = await this.db.$queryRawUnsafe<RawChatRow[]>(
      `SELECT ${SELECT_MESSAGE_COLUMNS}
       FROM lms_local_class_chat_messages
       WHERE id = $1 AND class_offering_id = $2`,
      messageId,
      classId,
    );
    if (!existing[0]) {
      throw new NotFoundException('Không tìm thấy tin nhắn cần ghim.');
    }
    if (existing[0].is_recalled) {
      throw new BadRequestException('Không thể ghim tin nhắn đã được thu hồi.');
    }
    if (existing[0].channel_type !== 'CLASS_PUBLIC') {
      throw new BadRequestException('Chỉ có thể ghim tin nhắn ở kênh thảo luận chung của lớp.');
    }

    const nextPinned = !existing[0].is_pinned;
    const updatedRows = await this.db.$queryRawUnsafe<RawChatRow[]>(
      `UPDATE lms_local_class_chat_messages
       SET is_pinned = $1
       WHERE id = $2 AND class_offering_id = $3
       RETURNING ${SELECT_MESSAGE_COLUMNS}`,
      nextPinned,
      messageId,
      classId,
    );

    const updated = mapChatRow(updatedRows[0]);
    this.emit(classId, { type: 'message.updated', message: updated });
    return updated;
  }

  async recallMessage(
    actor: AuthorityActor,
    classId: string,
    messageId: string,
  ): Promise<ClassChatMessageView> {
    await this.ensureTable();
    const viewer = await this.verifyAccess(actor, classId);

    const existing = await this.db.$queryRawUnsafe<RawChatRow[]>(
      `SELECT ${SELECT_MESSAGE_COLUMNS}
       FROM lms_local_class_chat_messages
       WHERE id = $1 AND class_offering_id = $2`,
      messageId,
      classId,
    );
    const target = existing[0];
    if (!target) {
      throw new NotFoundException('Tin nhắn không tồn tại.');
    }
    if (target.is_recalled) {
      return mapChatRow(target);
    }

    if (viewer.role !== 'INSTRUCTOR') {
      if (target.sender_id !== viewer.userId) {
        throw new ForbiddenException('Bạn chỉ có thể thu hồi tin nhắn do chính mình gửi.');
      }
      const createdAtMs =
        target.created_at instanceof Date
          ? target.created_at.getTime()
          : new Date(String(target.created_at)).getTime();
      const ageMs = Date.now() - createdAtMs;
      const limitMs = STUDENT_RECALL_WINDOW_MINUTES * 60 * 1000;
      if (Number.isFinite(ageMs) && ageMs > limitMs) {
        throw new BadRequestException(
          `Chỉ có thể thu hồi tin nhắn trong vòng ${STUDENT_RECALL_WINDOW_MINUTES} phút sau khi gửi.`,
        );
      }
    }

    const updatedRows = await this.db.$queryRawUnsafe<RawChatRow[]>(
      `UPDATE lms_local_class_chat_messages
       SET body = '',
           has_image = false,
           image_mime = NULL,
           image_name = NULL,
           image_bytes = NULL,
           is_pinned = false,
           is_recalled = true,
           recalled_at = now(),
           recalled_by_role = $1
       WHERE id = $2 AND class_offering_id = $3
       RETURNING ${SELECT_MESSAGE_COLUMNS}`,
      viewer.role,
      messageId,
      classId,
    );

    const recalled = mapChatRow(updatedRows[0]);
    this.emit(classId, { type: 'message.updated', message: recalled });
    return recalled;
  }

  // Backward-compatible alias for DELETE /messages/:messageId
  async deleteMessage(
    actor: AuthorityActor,
    classId: string,
    messageId: string,
  ): Promise<ClassChatMessageView> {
    return this.recallMessage(actor, classId, messageId);
  }

  subscribeToClassEvents(
    viewer: VerifiedChatViewer,
    onEvent: (event: ClassChatStreamEvent) => void,
  ): Subscription {
    const subj = this.subjectForClass(viewer.classId);
    return subj.subscribe((event) => {
      if (viewer.role === 'INSTRUCTOR') {
        onEvent(event);
        return;
      }
      const eventChannel =
        event.type === 'message.deleted' ? event.channelType : event.message.channelType;
      const eventStudentId =
        event.type === 'message.deleted' ? event.studentId : event.message.studentId;

      if (
        eventChannel === 'CLASS_PUBLIC' ||
        (eventChannel === 'DIRECT_STUDENT' && eventStudentId === viewer.userId)
      ) {
        onEvent(event);
      }
    });
  }
}
