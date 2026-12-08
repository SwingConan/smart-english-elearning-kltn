import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ClassChatService, type ClassChatStreamEvent } from './class-chat.service';

// Valid 1x1 PNG magic bytes + minimal body (>= 12 bytes)
const VALID_PNG_BUFFER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe('ClassChatService (isolated classroom real-time chat with image, soft recall & anti-spam)', () => {
  function createMockDb() {
    const store: Array<{
      id: string;
      class_offering_id: string;
      channel_type: string;
      student_id: string | null;
      sender_id: string;
      sender_role: string;
      sender_name: string;
      body: string;
      has_image: boolean;
      image_mime: string | null;
      image_name: string | null;
      image_bytes: Buffer | null;
      is_pinned: boolean;
      is_recalled: boolean;
      recalled_at: Date | null;
      recalled_by_role: string | null;
      created_at: Date;
    }> = [];

    const db: any = {
      _store: store,
      $executeRawUnsafe: jest.fn(async () => 1),
      $queryRaw: jest.fn(async () => [{ sid: 'sess-valid', ms: Date.now() }]),
      $queryRawUnsafe: jest.fn(async (sql: string, ...params: any[]) => {
        if (sql.includes('INSERT INTO lms_local_class_chat_messages')) {
          const [
            id,
            classId,
            channelType,
            studentId,
            senderId,
            senderRole,
            senderName,
            body,
            hasImage,
            imageMime,
            imageName,
            imageBytes,
          ] = params;
          const row = {
            id,
            class_offering_id: classId,
            channel_type: channelType,
            student_id: studentId ?? null,
            sender_id: senderId,
            sender_role: senderRole,
            sender_name: senderName,
            body,
            has_image: Boolean(hasImage),
            image_mime: imageMime ?? null,
            image_name: imageName ?? null,
            image_bytes: imageBytes ?? null,
            is_pinned: false,
            is_recalled: false,
            recalled_at: null,
            recalled_by_role: null,
            created_at: new Date(),
          };
          store.push(row);
          return [row];
        }
        if (sql.includes('SET body = \'\'')) {
          const [recalledByRole, messageId, classId] = params;
          const found = store.find(
            (r) => r.id === messageId && r.class_offering_id === classId,
          );
          if (!found) return [];
          found.body = '';
          found.has_image = false;
          found.image_mime = null;
          found.image_name = null;
          found.image_bytes = null;
          found.is_pinned = false;
          found.is_recalled = true;
          found.recalled_at = new Date();
          found.recalled_by_role = recalledByRole;
          return [found];
        }
        if (sql.includes('UPDATE lms_local_class_chat_messages')) {
          const [nextPinned, messageId, classId] = params;
          const found = store.find(
            (r) => r.id === messageId && r.class_offering_id === classId,
          );
          if (!found) return [];
          found.is_pinned = Boolean(nextPinned);
          return [found];
        }
        if (sql.includes('WHERE id = $1 AND class_offering_id = $2')) {
          const [messageId, classId] = params;
          return store.filter(
            (r) => r.id === messageId && r.class_offering_id === classId,
          );
        }
        if (sql.includes("AND (channel_type = 'CLASS_PUBLIC'")) {
          const [classId, studentId] = params;
          return store.filter(
            (r) =>
              r.class_offering_id === classId &&
              (r.channel_type === 'CLASS_PUBLIC' ||
                (r.channel_type === 'DIRECT_STUDENT' && r.student_id === studentId)),
          );
        }
        const [classId] = params;
        return store.filter((r) => r.class_offering_id === classId);
      }),
      user: {
        findFirst: jest.fn(async ({ where }: any) => {
          const map: Record<string, any> = {
            'inst-1': { id: 'inst-1', fullName: 'ThS. Nguyễn Minh Khôi', role: 'INSTRUCTOR' },
            'stu-a': { id: 'stu-a', fullName: 'Lê Hoàng Nam', role: 'STUDENT' },
            'stu-b': { id: 'stu-b', fullName: 'Trần Thảo Vy', role: 'STUDENT' },
            'stu-outsider': { id: 'stu-outsider', fullName: 'Người ngoài lớp', role: 'STUDENT' },
          };
          return map[where.id] ?? null;
        }),
        findUnique: jest.fn(async () => ({
          id: 'inst-1',
          fullName: 'ThS. Nguyễn Minh Khôi',
        })),
      },
      classOffering: {
        findFirst: jest.fn(async () => ({
          id: 'cls-101',
          code: 'SE-TOEIC-550-01',
          name: 'TOEIC 550+ Tối 2-4-6',
          instructorId: 'inst-1',
        })),
      },
      classInstructorAssignment: {
        findFirst: jest.fn(async () => ({
          instructor: { id: 'inst-1', fullName: 'ThS. Nguyễn Minh Khôi' },
        })),
      },
      enrollment: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (
            where.classOfferingId === 'cls-101' &&
            (where.learnerId === 'stu-a' || where.learnerId === 'stu-b')
          ) {
            return {
              id: `enr-${where.learnerId}`,
              classOffering: {
                id: 'cls-101',
                code: 'SE-TOEIC-550-01',
                name: 'TOEIC 550+ Tối 2-4-6',
                instructorId: 'inst-1',
              },
            };
          }
          return null;
        }),
        findMany: jest.fn(async () => [
          { learner: { id: 'stu-a', fullName: 'Lê Hoàng Nam' } },
          { learner: { id: 'stu-b', fullName: 'Trần Thảo Vy' } },
        ]),
      },
    };

    return db;
  }

  const instructorActor = { id: 'inst-1', role: 'INSTRUCTOR', sessionId: 'sess-valid' } as any;
  const studentAActor = { id: 'stu-a', role: 'STUDENT', sessionId: 'sess-valid' } as any;
  const studentBActor = { id: 'stu-b', role: 'STUDENT', sessionId: 'sess-valid' } as any;
  const outsiderActor = { id: 'stu-outsider', role: 'STUDENT', sessionId: 'sess-valid' } as any;

  it('rejects non-enrolled students from accessing a classroom chat', async () => {
    const db = createMockDb();
    const service = new ClassChatService(db);

    await expect(service.getWorkspace(outsiderActor, 'cls-101')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('supports validated image attachments and strictly protects 1:1 private images & streams', async () => {
    const db = createMockDb();
    const service = new ClassChatService(db);

    const instViewer = await service.verifyAccess(instructorActor, 'cls-101');
    const stuAViewer = await service.verifyAccess(studentAActor, 'cls-101');
    const stuBViewer = await service.verifyAccess(studentBActor, 'cls-101');

    const instEvents: ClassChatStreamEvent[] = [];
    const stuAEvents: ClassChatStreamEvent[] = [];
    const stuBEvents: ClassChatStreamEvent[] = [];

    const subInst = service.subscribeToClassEvents(instViewer, (ev) => instEvents.push(ev));
    const subStuA = service.subscribeToClassEvents(stuAViewer, (ev) => stuAEvents.push(ev));
    const subStuB = service.subscribeToClassEvents(stuBViewer, (ev) => stuBEvents.push(ev));

    // Reject disguised non-image file (e.g. HTML/script renamed to .png)
    await expect(
      service.sendMessage(
        studentAActor,
        'cls-101',
        { channelType: 'DIRECT_STUDENT', body: '' },
        {
          buffer: Buffer.from('<script>alert(1)</script>'),
          mimetype: 'image/png',
          originalname: 'fake.png',
          size: 25,
        },
      ),
    ).rejects.toThrow(BadRequestException);

    // Send real PNG image in 1:1 private chat from Student A to Instructor
    const imgMsg = await service.sendMessage(
      studentAActor,
      'cls-101',
      { channelType: 'DIRECT_STUDENT', body: 'Thầy xem giúp em ảnh câu 108 này ạ' },
      {
        buffer: VALID_PNG_BUFFER,
        mimetype: 'image/png',
        originalname: 'cau-108-part5.png',
        size: VALID_PNG_BUFFER.length,
      },
    );

    expect(imgMsg.hasImage).toBe(true);
    expect(imgMsg.imageName).toBe('cau-108-part5.png');
    expect(instEvents).toHaveLength(1);
    expect(stuAEvents).toHaveLength(1);
    expect(stuBEvents).toHaveLength(0); // Student B never sees Student A's private message

    // Instructor and Student A can view the image; Student B is strictly forbidden
    const downloaded = await service.getMessageImage(instructorActor, 'cls-101', imgMsg.id);
    expect(downloaded.mimeType).toBe('image/png');
    await expect(
      service.getMessageImage(studentBActor, 'cls-101', imgMsg.id),
    ).rejects.toThrow(ForbiddenException);

    subInst.unsubscribe();
    subStuA.unsubscribe();
    subStuB.unsubscribe();
  });

  it('leaves a soft-recall trace, enforces the 10-minute recall window for students, and allows instructor moderation anytime', async () => {
    const db = createMockDb();
    const service = new ClassChatService(db);

    // Student A sends a message within 10 minutes -> can recall, leaves trace with wiped content
    const recentMsg = await service.sendMessage(studentAActor, 'cls-101', {
      channelType: 'CLASS_PUBLIC',
      body: 'Em gửi nhầm lớp ạ',
    });
    const recalledByStudent = await service.recallMessage(studentAActor, 'cls-101', recentMsg.id);
    expect(recalledByStudent.isRecalled).toBe(true);
    expect(recalledByStudent.body).toBe('');
    expect(recalledByStudent.recalledByRole).toBe('STUDENT');

    // Message older than 10 minutes -> Student cannot recall, but Instructor CAN moderate/remove
    const oldMsg = await service.sendMessage(studentBActor, 'cls-101', {
      channelType: 'CLASS_PUBLIC',
      body: 'Tin nhắn gửi từ 15 phút trước',
    });
    db._store.find((r: any) => r.id === oldMsg.id)!.created_at = new Date(
      Date.now() - 15 * 60 * 1000,
    );

    await expect(
      service.recallMessage(studentBActor, 'cls-101', oldMsg.id),
    ).rejects.toThrow(BadRequestException);

    const moderatedByInstructor = await service.recallMessage(
      instructorActor,
      'cls-101',
      oldMsg.id,
    );
    expect(moderatedByInstructor.isRecalled).toBe(true);
    expect(moderatedByInstructor.recalledByRole).toBe('INSTRUCTOR');
  });

  it('blocks student duplicate spam and rapid burst spam automatically', async () => {
    const db = createMockDb();
    const service = new ClassChatService(db);

    await service.sendMessage(studentAActor, 'cls-101', {
      channelType: 'CLASS_PUBLIC',
      body: 'Xin chào cả lớp',
    });

    // Duplicate consecutive text rejected immediately
    await expect(
      service.sendMessage(studentAActor, 'cls-101', {
        channelType: 'CLASS_PUBLIC',
        body: 'Xin chào cả lớp',
      }),
    ).rejects.toThrow(BadRequestException);

    // Rapid burst > 4 messages in 15s rejected automatically
    await service.sendMessage(studentAActor, 'cls-101', { body: 'Câu hỏi số 2' });
    await service.sendMessage(studentAActor, 'cls-101', { body: 'Câu hỏi số 3' });
    await service.sendMessage(studentAActor, 'cls-101', { body: 'Câu hỏi số 4' });
    await expect(
      service.sendMessage(studentAActor, 'cls-101', { body: 'Spam liên tục câu thứ 5' }),
    ).rejects.toThrow(BadRequestException);
  });
});
