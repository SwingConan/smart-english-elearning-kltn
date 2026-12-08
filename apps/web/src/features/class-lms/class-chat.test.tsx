import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClassChatPanel, type ClassChatMessage } from './ClassChatPanel';

const apiFetchMock = vi.fn();

vi.mock('@/lib/api-client', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
  apiUrl: (path: string) => `http://localhost:3000/api${path}`,
}));

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  withCredentials: boolean;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string, init?: { withCredentials?: boolean }) {
    this.url = url;
    this.withCredentials = Boolean(init?.withCredentials);
    MockEventSource.instances.push(this);
  }

  emit(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  close() {
    this.closed = true;
  }
}

describe('ClassChatPanel (real-time SSE chat with image upload, soft recall & rules)', () => {
  const originalEventSource = globalThis.EventSource;

  beforeEach(() => {
    MockEventSource.instances = [];
    (globalThis as unknown as { EventSource: typeof MockEventSource }).EventSource =
      MockEventSource;
    Element.prototype.scrollIntoView = vi.fn();
    apiFetchMock.mockReset();
  });

  afterEach(() => {
    cleanup();
    (globalThis as unknown as { EventSource: typeof EventSource }).EventSource =
      originalEventSource;
  });

  it('supports image attachment, 2-step soft recall trace, rules modal, and live SSE push', async () => {
    const nowIso = new Date().toISOString();
    const initialMessages: ClassChatMessage[] = [
      {
        id: 'msg-1',
        classOfferingId: 'cls-101',
        channelType: 'CLASS_PUBLIC',
        studentId: null,
        senderId: 'inst-1',
        senderRole: 'INSTRUCTOR',
        senderName: 'ThS. Nguyễn Minh Khôi',
        body: 'Chào mừng các em đến với lớp TOEIC 550+!',
        hasImage: false,
        imageName: null,
        isPinned: true,
        isRecalled: false,
        createdAt: nowIso,
      },
    ];

    apiFetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === '/v2/lms-local/classes/cls-101/chat' && !init?.method) {
        return {
          classId: 'cls-101',
          classCode: 'SE-TOEIC-550-01',
          className: 'TOEIC 550+ Tối 2-4-6',
          viewerId: 'stu-a',
          viewerName: 'Lê Hoàng Nam',
          viewerRole: 'STUDENT',
          recallWindowMinutes: 10,
          instructor: {
            id: 'inst-1',
            fullName: 'ThS. Nguyễn Minh Khôi',
            role: 'INSTRUCTOR',
          },
          students: [{ id: 'stu-a', fullName: 'Lê Hoàng Nam', role: 'STUDENT' }],
          messages: initialMessages,
        };
      }
      if (path === '/v2/lms-local/classes/cls-101/chat/messages' && init?.method === 'POST') {
        if (init.body instanceof FormData) {
          return {
            id: 'msg-img-2',
            classOfferingId: 'cls-101',
            channelType: String(init.body.get('channelType')) as 'CLASS_PUBLIC' | 'DIRECT_STUDENT',
            studentId: 'stu-a',
            senderId: 'stu-a',
            senderRole: 'STUDENT',
            senderName: 'Lê Hoàng Nam',
            body: String(init.body.get('body') ?? ''),
            hasImage: true,
            imageName: 'de-part5.png',
            isPinned: false,
            isRecalled: false,
            createdAt: new Date().toISOString(),
          } satisfies ClassChatMessage;
        }
        const parsed = JSON.parse(String(init.body));
        return {
          id: 'msg-2',
          classOfferingId: 'cls-101',
          channelType: parsed.channelType,
          studentId: 'stu-a',
          senderId: 'stu-a',
          senderRole: 'STUDENT',
          senderName: 'Lê Hoàng Nam',
          body: parsed.body,
          hasImage: false,
          imageName: null,
          isPinned: false,
          isRecalled: false,
          createdAt: new Date().toISOString(),
        } satisfies ClassChatMessage;
      }
      if (
        path === '/v2/lms-local/classes/cls-101/chat/messages/msg-img-2/recall' &&
        init?.method === 'POST'
      ) {
        return {
          id: 'msg-img-2',
          classOfferingId: 'cls-101',
          channelType: 'DIRECT_STUDENT',
          studentId: 'stu-a',
          senderId: 'stu-a',
          senderRole: 'STUDENT',
          senderName: 'Lê Hoàng Nam',
          body: '',
          hasImage: false,
          imageName: null,
          isPinned: false,
          isRecalled: true,
          recalledAt: new Date().toISOString(),
          recalledByRole: 'STUDENT',
          createdAt: new Date().toISOString(),
        } satisfies ClassChatMessage;
      }
      throw new Error(`Unexpected apiFetch: ${path}`);
    });

    render(<ClassChatPanel classId="cls-101" />);

    await waitFor(() => {
      expect(
        screen.getAllByText(/Chào mừng các em đến với lớp TOEIC 550\+!/i).length,
      ).toBeGreaterThan(0);
    });

    // 1. Open Chat Rules Modal via corner icon button
    fireEvent.click(screen.getByRole('button', { name: /Quy định sử dụng tính năng chat/i }));
    expect(await screen.findByText(/Nội quy sử dụng kênh trao đổi lớp học/i)).toBeTruthy();
    expect(screen.getByText(/Cơ chế thu hồi tin nhắn \(10 phút\)/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Đã hiểu nội quy/i }));

    // 2. Connect SSE stream
    expect(MockEventSource.instances).toHaveLength(1);
    act(() => {
      MockEventSource.instances[0].emit({
        type: 'stream.connected',
        at: new Date().toISOString(),
      });
    });
    expect(await screen.findByText(/Trực tuyến · Thời gian thực/i)).toBeTruthy();

    // 3. Switch to 1:1 private chat with Instructor and attach an image + caption
    fireEvent.click(screen.getByRole('button', { name: /ThS\. Nguyễn Minh Khôi/i }));
    const fileInput = screen.getByLabelText(/Chọn hình ảnh đính kèm/i);
    const fakePng = new File([new Uint8Array([137, 80, 78, 71])], 'de-part5.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [fakePng] } });

    expect(await screen.findByText('de-part5.png')).toBeTruthy();

    const input = screen.getByPlaceholderText(
      /Nhập câu hỏi hoặc đính kèm ảnh bài tập gửi riêng Giảng viên/i,
    );
    fireEvent.change(input, { target: { value: 'Thầy giải thích giúp em ảnh câu này ạ' } });
    fireEvent.click(screen.getByRole('button', { name: /Gửi tin/i }));

    expect(await screen.findByText('Thầy giải thích giúp em ảnh câu này ạ')).toBeTruthy();
    expect(screen.getByAltText('de-part5.png')).toBeTruthy();

    // 4. Test 2-step recall confirmation -> leaves "Tin nhắn đã được thu hồi" trace
    fireEvent.click(screen.getByRole('button', { name: /^Thu hồi$/i }));
    expect(screen.getByText(/Thu hồi tin nhắn\?/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Đồng ý/i }));

    expect(await screen.findByText(/Tin nhắn đã được thu hồi/i)).toBeTruthy();
    expect(screen.queryByText('Thầy giải thích giúp em ảnh câu này ạ')).toBeNull();
  });
});
