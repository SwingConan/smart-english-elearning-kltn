import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Hash,
  ImagePlus,
  Lock,
  MessageSquare,
  Pin,
  Radio,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  UserRound,
  X,
  ZoomIn,
} from 'lucide-react';
import { apiFetch, apiUrl } from '@/lib/api-client';
import { accountLabel } from '@/features/catalog/record-presentation';

export type ChatChannelType = 'CLASS_PUBLIC' | 'DIRECT_STUDENT';

export interface ClassChatMessage {
  id: string;
  classOfferingId: string;
  channelType: ChatChannelType;
  studentId: string | null;
  senderId: string;
  senderRole: 'INSTRUCTOR' | 'STUDENT';
  senderName: string;
  body: string;
  hasImage?: boolean;
  imageName?: string | null;
  isPinned: boolean;
  isRecalled?: boolean;
  recalledAt?: string | null;
  recalledByRole?: 'INSTRUCTOR' | 'STUDENT' | null;
  createdAt: string;
}

export interface ClassChatParticipant {
  id: string;
  fullName: string;
  role: 'INSTRUCTOR' | 'STUDENT';
}

interface ClassChatWorkspace {
  classId: string;
  classCode: string;
  className: string;
  viewerId: string;
  viewerName: string;
  viewerRole: 'INSTRUCTOR' | 'STUDENT';
  recallWindowMinutes?: number;
  instructor: ClassChatParticipant | null;
  students: ClassChatParticipant[];
  messages: ClassChatMessage[];
}

type StreamEvent =
  | { type: 'stream.connected'; at: string }
  | { type: 'message.created'; message: ClassChatMessage }
  | { type: 'message.updated'; message: ClassChatMessage }
  | {
      type: 'message.deleted';
      messageId: string;
      channelType: ChatChannelType;
      studentId: string | null;
    };

const ALLOWED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function initials(name: string): string {
  const clean = accountLabel(name);
  const parts = clean.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'HV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

function formatChatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  return sameDay
    ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function optimizeImageFileIfNeeded(file: File): Promise<File> {
  if (file.type === 'image/gif' || file.size <= 900 * 1024) {
    return file;
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return file;
  }

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1600;
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim && file.size <= MAX_UPLOAD_BYTES) {
        resolve(file);
        return;
      }
      const scale = Math.min(maxDim / width, maxDim / height, 1);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          const baseName = file.name.replace(/\.[^.]+$/, '') || 'anh-lop-hoc';
          resolve(new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.86,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

export function ClassChatPanel({ classId }: { classId: string }) {
  const [workspace, setWorkspace] = useState<ClassChatWorkspace | null>(null);
  const [messages, setMessages] = useState<ClassChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [composerNotice, setComposerNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);

  // Selected thread: 'PUBLIC' or student's userId (for DIRECT_STUDENT)
  const [selectedChannel, setSelectedChannel] = useState<'PUBLIC' | string>('PUBLIC');
  const [studentQuery, setStudentQuery] = useState('');
  const [draftText, setDraftText] = useState('');

  // Image attachment state
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);

  // Recall confirmation & Rules modal state
  const [confirmRecallId, setConfirmRecallId] = useState<string | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Periodic tick to update 10-minute recall window accurately on UI
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);

  // Clean up object URL when pendingImage changes or unmounts
  useEffect(() => {
    if (!pendingImage) {
      setPendingPreviewUrl(null);
      return;
    }
    if (typeof URL.createObjectURL !== 'function') {
      setPendingPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(pendingImage);
    setPendingPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [pendingImage]);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<ClassChatWorkspace>(`/v2/lms-local/classes/${classId}/chat`);
      setWorkspace(data);
      setMessages(data.messages ?? []);
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Không thể tải kênh trao đổi trực tuyến của lớp học.',
      );
    } finally {
      setLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Real-time Server-Sent Events (SSE) subscription
  useEffect(() => {
    if (!classId || typeof EventSource === 'undefined') return;

    const streamUrl = apiUrl(`/v2/lms-local/classes/${classId}/chat/stream`);
    const es = new EventSource(streamUrl, { withCredentials: true });

    es.onopen = () => {
      setLiveConnected(true);
    };

    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as StreamEvent;
        if (parsed.type === 'stream.connected') {
          setLiveConnected(true);
          return;
        }
        if (parsed.type === 'message.created') {
          setMessages((prev) => {
            if (prev.some((m) => m.id === parsed.message.id)) return prev;
            return [...prev, parsed.message];
          });
          return;
        }
        if (parsed.type === 'message.updated') {
          setMessages((prev) =>
            prev.map((m) => (m.id === parsed.message.id ? parsed.message : m)),
          );
          return;
        }
        if (parsed.type === 'message.deleted') {
          setMessages((prev) => prev.filter((m) => m.id !== parsed.messageId));
        }
      } catch {
        // Ignore malformed frame
      }
    };

    es.onerror = () => {
      setLiveConnected(false);
    };

    return () => {
      es.close();
      setLiveConnected(false);
    };
  }, [classId]);

  const isInstructor = workspace?.viewerRole === 'INSTRUCTOR';
  const recallWindowMinutes = workspace?.recallWindowMinutes ?? 10;

  // Filtered messages for currently selected channel
  const activeMessages = useMemo(() => {
    if (!workspace) return [];
    if (selectedChannel === 'PUBLIC') {
      return messages.filter((m) => m.channelType === 'CLASS_PUBLIC');
    }
    const targetStudentId = isInstructor ? selectedChannel : workspace.viewerId;
    return messages.filter(
      (m) => m.channelType === 'DIRECT_STUDENT' && m.studentId === targetStudentId,
    );
  }, [messages, selectedChannel, workspace, isInstructor]);

  const pinnedMessages = useMemo(() => {
    if (selectedChannel !== 'PUBLIC') return [];
    return activeMessages.filter((m) => m.isPinned && !m.isRecalled);
  }, [activeMessages, selectedChannel]);

  // Auto-scroll to newest message when active conversation grows
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeMessages.length, selectedChannel]);

  // Student thread summaries for Instructor sidebar
  const sortedStudentsForInstructor = useMemo(() => {
    if (!workspace || !isInstructor) return [];
    const q = studentQuery.trim().toLowerCase();

    const enriched = workspace.students
      .filter((s) => !q || accountLabel(s.fullName).toLowerCase().includes(q))
      .map((student) => {
        const threadMsgs = messages.filter(
          (m) => m.channelType === 'DIRECT_STUDENT' && m.studentId === student.id,
        );
        const lastMessage = threadMsgs[threadMsgs.length - 1] ?? null;
        return {
          ...student,
          lastMessage,
          totalDirectCount: threadMsgs.length,
        };
      });

    enriched.sort((a, b) => {
      const tA = a.lastMessage ? new Date(a.lastMessage.createdAt).getTime() : 0;
      const tB = b.lastMessage ? new Date(b.lastMessage.createdAt).getTime() : 0;
      if (tB !== tA) return tB - tA;
      return accountLabel(a.fullName).localeCompare(accountLabel(b.fullName), 'vi');
    });

    return enriched;
  }, [workspace, isInstructor, studentQuery, messages]);

  const publicCount = useMemo(
    () => messages.filter((m) => m.channelType === 'CLASS_PUBLIC' && !m.isRecalled).length,
    [messages],
  );

  const studentDirectCount = useMemo(() => {
    if (!workspace || isInstructor) return 0;
    return messages.filter(
      (m) =>
        m.channelType === 'DIRECT_STUDENT' &&
        m.studentId === workspace.viewerId &&
        !m.isRecalled,
    ).length;
  }, [messages, workspace, isInstructor]);

  const activeDirectStudent = useMemo(() => {
    if (!workspace || selectedChannel === 'PUBLIC') return null;
    if (!isInstructor) {
      return {
        id: workspace.viewerId,
        fullName: workspace.viewerName,
        role: 'STUDENT' as const,
      };
    }
    return workspace.students.find((s) => s.id === selectedChannel) ?? null;
  }, [workspace, selectedChannel, isInstructor]);

  const attachValidatedFile = async (rawFile: File) => {
    setComposerNotice('');
    if (!ALLOWED_IMAGE_TYPES.has(rawFile.type)) {
      setComposerNotice('Chỉ hỗ trợ đính kèm hình ảnh định dạng JPG, PNG, WEBP hoặc GIF.');
      return;
    }
    const processed = await optimizeImageFileIfNeeded(rawFile);
    if (processed.size > MAX_UPLOAD_BYTES) {
      setComposerNotice('Hình ảnh vượt quá dung lượng tối đa 5 MB. Vui lòng chọn ảnh nhỏ hơn.');
      return;
    }
    setPendingImage(processed);
  };

  const handleFileChange = async (ev: ChangeEvent<HTMLInputElement>) => {
    const chosen = ev.target.files?.[0];
    ev.target.value = '';
    if (!chosen) return;
    await attachValidatedFile(chosen);
  };

  const handlePaste = async (ev: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          ev.preventDefault();
          await attachValidatedFile(file);
          return;
        }
      }
    }
  };

  const handleSend = async () => {
    const trimmed = draftText.trim();
    if ((!trimmed && !pendingImage) || sending || !workspace) return;

    const channelType: ChatChannelType =
      selectedChannel === 'PUBLIC' ? 'CLASS_PUBLIC' : 'DIRECT_STUDENT';
    const studentId =
      channelType === 'DIRECT_STUDENT'
        ? isInstructor
          ? selectedChannel
          : workspace.viewerId
        : null;

    setSending(true);
    setComposerNotice('');
    try {
      let created: ClassChatMessage;
      if (pendingImage) {
        const form = new FormData();
        form.append('channelType', channelType);
        if (studentId) form.append('studentId', studentId);
        if (trimmed) form.append('body', trimmed);
        form.append('image', pendingImage, pendingImage.name || 'hinh-anh.jpg');

        created = await apiFetch<ClassChatMessage>(
          `/v2/lms-local/classes/${classId}/chat/messages`,
          {
            method: 'POST',
            body: form,
          },
        );
      } else {
        created = await apiFetch<ClassChatMessage>(
          `/v2/lms-local/classes/${classId}/chat/messages`,
          {
            method: 'POST',
            body: JSON.stringify({
              channelType,
              studentId,
              body: trimmed,
            }),
          },
        );
      }

      setDraftText('');
      setPendingImage(null);
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
    } catch (err: unknown) {
      setComposerNotice(
        err instanceof Error && err.message
          ? err.message
          : 'Không gửi được tin nhắn. Vui lòng thử lại.',
      );
    } finally {
      setSending(false);
    }
  };

  const handleTogglePin = async (messageId: string) => {
    setComposerNotice('');
    try {
      const updated = await apiFetch<ClassChatMessage>(
        `/v2/lms-local/classes/${classId}/chat/messages/${messageId}/pin`,
        { method: 'POST' },
      );
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err: unknown) {
      setComposerNotice(
        err instanceof Error && err.message ? err.message : 'Không thể ghim tin nhắn này.',
      );
    }
  };

  const handleConfirmRecall = async (messageId: string) => {
    setComposerNotice('');
    try {
      const recalled = await apiFetch<ClassChatMessage>(
        `/v2/lms-local/classes/${classId}/chat/messages/${messageId}/recall`,
        { method: 'POST' },
      );
      setConfirmRecallId(null);
      setMessages((prev) => prev.map((m) => (m.id === recalled.id ? recalled : m)));
    } catch (err: unknown) {
      setConfirmRecallId(null);
      setComposerNotice(
        err instanceof Error && err.message ? err.message : 'Không thể thu hồi tin nhắn này.',
      );
    }
  };

  const canViewerRecall = (msg: ClassChatMessage): boolean => {
    if (!workspace || msg.isRecalled) return false;
    if (isInstructor) return true;
    if (msg.senderId !== workspace.viewerId) return false;
    const createdMs = new Date(msg.createdAt).getTime();
    if (!Number.isFinite(createdMs)) return false;
    return nowMs - createdMs <= recallWindowMinutes * 60 * 1000;
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-2xs">
        Đang kết nối kênh trao đổi trực tuyến của lớp học…
      </div>
    );
  }

  if (error && !workspace) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        <p className="font-semibold">{error}</p>
        <button
          type="button"
          onClick={() => void loadWorkspace()}
          className="mt-3 rounded-lg bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
        >
          Thử kết nối lại
        </button>
      </div>
    );
  }

  if (!workspace) return null;

  return (
    <section
      aria-label="Kênh trao đổi thời gian thực lớp học"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      {/* Top Status & Rules Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-gradient-to-r from-[#f4f9f1] via-white to-slate-50 px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-xl bg-[#4d7439] text-white">
            <MessageSquare size={16} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-extrabold text-slate-900 sm:text-base">
              Trao đổi trực tuyến trong lớp học
            </h2>
            <p className="text-[11px] text-slate-500">
              Thảo luận bài học chung cả lớp hoặc nhắn riêng 1:1 giữa Học viên và Giảng viên phụ trách
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            title="Xem nội quy & quy định sử dụng kênh trao đổi lớp học"
            className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50/90 px-3 py-1 text-[11px] font-bold text-amber-900 transition hover:border-amber-300 hover:bg-amber-100"
          >
            <ShieldAlert size={13} className="text-amber-700" aria-hidden="true" />
            <span>Nội quy trao đổi</span>
          </button>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold ${
              liveConnected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
          >
            <Radio
              size={12}
              aria-hidden="true"
              className={liveConnected ? 'animate-pulse text-emerald-600' : 'text-slate-400'}
            />
            {liveConnected ? 'Trực tuyến · Thời gian thực' : 'Đang đồng bộ kênh…'}
          </span>
        </div>
      </div>

      <div className="grid min-h-[560px] lg:grid-cols-12">
        {/* Left Sidebar: Public Channel + Private 1:1 Threads */}
        <aside className="flex flex-col border-b border-slate-200 bg-slate-50/70 lg:col-span-4 lg:border-r lg:border-b-0">
          <div className="space-y-1.5 p-3">
            <p className="px-2 text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
              Kênh chung của lớp
            </p>
            <button
              type="button"
              onClick={() => setSelectedChannel('PUBLIC')}
              className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs transition ${
                selectedChannel === 'PUBLIC'
                  ? 'bg-[#4d7439] font-bold text-white shadow-2xs'
                  : 'bg-white font-semibold text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Hash size={15} className="shrink-0" aria-hidden="true" />
                <span className="truncate">Thảo luận chung cả lớp</span>
              </span>
              {publicCount > 0 && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    selectedChannel === 'PUBLIC'
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {publicCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex-1 space-y-2 border-t border-slate-200/80 p-3">
            <div className="flex items-center justify-between px-2">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
                {isInstructor ? 'Trao đổi riêng 1:1 với Học viên' : 'Nhắn riêng cho Giảng viên'}
              </p>
              {isInstructor && (
                <span className="text-[11px] font-semibold text-slate-400">
                  {workspace.students.length} HV
                </span>
              )}
            </div>

            {!isInstructor ? (
              <button
                type="button"
                onClick={() => setSelectedChannel(workspace.viewerId)}
                className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs transition ${
                  selectedChannel === workspace.viewerId
                    ? 'bg-[#4d7439] text-white shadow-2xs'
                    : 'border border-slate-200/80 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-extrabold ${
                      selectedChannel === workspace.viewerId
                        ? 'bg-white/20 text-white'
                        : 'bg-[#e9f2e4] text-[#2f5d1e]'
                    }`}
                  >
                    {workspace.instructor ? initials(workspace.instructor.fullName) : 'GV'}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-bold">
                      {workspace.instructor
                        ? accountLabel(workspace.instructor.fullName)
                        : 'Giảng viên phụ trách lớp'}
                    </p>
                    <p
                      className={`flex items-center gap-1 text-[11px] ${
                        selectedChannel === workspace.viewerId ? 'text-white/85' : 'text-slate-500'
                      }`}
                    >
                      <Lock size={10} aria-hidden="true" />
                      Chỉ bạn và Giảng viên thấy
                    </p>
                  </div>
                </div>
                {studentDirectCount > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      selectedChannel === workspace.viewerId
                        ? 'bg-white/20 text-white'
                        : 'bg-[#eef5ea] text-[#2f5d1e]'
                    }`}
                  >
                    {studentDirectCount}
                  </span>
                )}
              </button>
            ) : (
              <>
                <div className="relative">
                  <Search
                    size={13}
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="search"
                    value={studentQuery}
                    onChange={(e) => setStudentQuery(e.target.value)}
                    placeholder="Tìm học viên trong lớp…"
                    className="w-full rounded-xl border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-[#5f8b48] focus:outline-none"
                  />
                </div>

                {sortedStudentsForInstructor.length === 0 ? (
                  <p className="rounded-xl border border-slate-200 bg-white p-3 text-center text-xs text-slate-500">
                    Chưa có học viên nào khớp tìm kiếm.
                  </p>
                ) : (
                  <div className="max-h-[380px] space-y-1 overflow-y-auto pr-0.5">
                    {sortedStudentsForInstructor.map((stu) => {
                      const active = selectedChannel === stu.id;
                      const previewLine = !stu.lastMessage
                        ? 'Chưa có tin nhắn riêng'
                        : stu.lastMessage.isRecalled
                          ? 'Tin nhắn đã thu hồi'
                          : stu.lastMessage.hasImage && !stu.lastMessage.body
                            ? '[Hình ảnh đính kèm]'
                            : stu.lastMessage.body;

                      return (
                        <button
                          key={stu.id}
                          type="button"
                          onClick={() => setSelectedChannel(stu.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                            active
                              ? 'bg-[#4d7439] text-white shadow-2xs'
                              : 'bg-white text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={`grid size-8 shrink-0 place-items-center rounded-full text-[11px] font-extrabold ${
                                active
                                  ? 'bg-white/20 text-white'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {initials(stu.fullName)}
                            </span>
                            <div className="min-w-0">
                              <p className="truncate font-bold">{accountLabel(stu.fullName)}</p>
                              <p
                                className={`truncate text-[11px] ${
                                  active ? 'text-white/80' : 'text-slate-500'
                                }`}
                              >
                                {previewLine}
                              </p>
                            </div>
                          </div>
                          {stu.totalDirectCount > 0 && (
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                active
                                  ? 'bg-white/20 text-white'
                                  : 'bg-[#eef5ea] text-[#2f5d1e]'
                              }`}
                            >
                              {stu.totalDirectCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </aside>

        {/* Right Main Chat Area */}
        <div className="flex flex-col bg-white lg:col-span-8">
          {/* Active Conversation Header + Corner Rules Icon */}
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
            {selectedChannel === 'PUBLIC' ? (
              <div className="flex items-center gap-2">
                <Hash size={17} className="text-[#4d7439]" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Thảo luận chung cả lớp</h3>
                  <p className="text-[11px] text-slate-500">
                    Mọi thành viên trong lớp và Giảng viên đều xem được nội dung tại kênh này.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-full bg-[#e9f2e4] text-xs font-extrabold text-[#2f5d1e]">
                  <UserRound size={15} aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {isInstructor
                      ? `Trao đổi riêng với ${accountLabel(activeDirectStudent?.fullName ?? 'Học viên')}`
                      : `Trao đổi riêng với ${
                          workspace.instructor
                            ? accountLabel(workspace.instructor.fullName)
                            : 'Giảng viên phụ trách'
                        }`}
                  </h3>
                  <p className="flex items-center gap-1 text-[11px] text-slate-500">
                    <Lock size={11} className="text-[#4d7439]" aria-hidden="true" />
                    Cuộc trò chuyện riêng tư 1:1 — học viên khác trong lớp không thể nhìn thấy.
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setRulesOpen(true)}
              aria-label="Quy định sử dụng tính năng chat"
              title="Quy định & nội quy sử dụng khung trao đổi"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800"
            >
              <ShieldAlert size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Pinned Banner (Public channel only) */}
          {pinnedMessages.length > 0 && (
            <div className="border-b border-amber-200/80 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-950 sm:px-5">
              {pinnedMessages.slice(-2).map((pm) => (
                <div key={pm.id} className="flex items-start gap-2 py-0.5">
                  <Pin size={13} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
                  <p className="min-w-0 flex-1">
                    <strong className="font-bold">Ghim từ Giảng viên:</strong>{' '}
                    <span>
                      {pm.body || (pm.hasImage ? '[Hình ảnh thông báo đính kèm]' : '')}
                    </span>
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Message Stream */}
          <div className="max-h-[430px] flex-1 space-y-3.5 overflow-y-auto bg-slate-50/40 p-4 sm:p-5">
            {activeMessages.length === 0 ? (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center text-center text-xs text-slate-500">
                <span className="grid size-12 place-items-center rounded-2xl bg-[#eef5ea] text-[#4d7439]">
                  <MessageSquare size={22} aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-bold text-slate-700">
                  {selectedChannel === 'PUBLIC'
                    ? 'Chưa có thảo luận nào trong kênh chung của lớp'
                    : 'Bắt đầu cuộc trò chuyện riêng 1:1'}
                </p>
                <p className="mt-1 max-w-sm leading-relaxed">
                  {selectedChannel === 'PUBLIC'
                    ? 'Hãy gửi câu hỏi về bài học, ảnh chụp bài tập TOEIC hoặc thông báo dặn dò đầu tiên cho lớp nhé!'
                    : isInstructor
                      ? 'Gửi lời nhắn hướng dẫn, ảnh chữa bài hoặc nhắc lịch học riêng cho học viên này.'
                      : 'Đặt câu hỏi hoặc đính kèm ảnh chụp câu hỏi chưa rõ để Giảng viên giải đáp riêng cho bạn.'}
                </p>
              </div>
            ) : (
              activeMessages.map((msg) => {
                const isMine = msg.senderId === workspace.viewerId;
                const isTeacherSender = msg.senderRole === 'INSTRUCTOR';
                const recalled = Boolean(msg.isRecalled);
                const removedByInstructor =
                  recalled &&
                  msg.senderRole === 'STUDENT' &&
                  msg.recalledByRole === 'INSTRUCTOR';
                const allowRecall = canViewerRecall(msg);
                const imageSrc = msg.hasImage
                  ? apiUrl(`/v2/lms-local/classes/${classId}/chat/messages/${msg.id}/image`)
                  : null;

                return (
                  <div
                    key={msg.id}
                    className={`group flex items-end gap-2.5 ${
                      isMine ? 'justify-end' : 'justify-start'
                    }`}
                  >
                    {!isMine && (
                      <span
                        className={`grid size-8 shrink-0 place-items-center rounded-full text-[11px] font-extrabold ${
                          isTeacherSender
                            ? 'bg-[#e66f2b] text-white'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {initials(msg.senderName)}
                      </span>
                    )}

                    <div
                      className={`flex max-w-[80%] flex-col space-y-1 ${
                        isMine ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className={`flex flex-wrap items-center gap-1.5 text-[11px] ${
                          isMine ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        <span className="font-bold text-slate-700">
                          {isMine ? 'Bạn' : accountLabel(msg.senderName)}
                        </span>
                        {isTeacherSender && (
                          <span className="rounded bg-[#fff0e6] px-1.5 py-0.2 text-[10px] font-bold text-[#c95614]">
                            Giảng viên
                          </span>
                        )}
                        <span className="text-slate-400">{formatChatTime(msg.createdAt)}</span>
                      </div>

                      {recalled ? (
                        <div
                          className={`inline-flex items-center gap-2 rounded-2xl border border-dashed px-3.5 py-2 text-xs italic ${
                            removedByInstructor
                              ? 'border-amber-300 bg-amber-50/70 text-amber-900'
                              : 'border-slate-300 bg-slate-100/80 text-slate-500'
                          }`}
                        >
                          <RotateCcw size={13} className="shrink-0 opacity-75" aria-hidden="true" />
                          <span>
                            {removedByInstructor
                              ? 'Tin nhắn đã được Giảng viên gỡ bỏ do không phù hợp với nội quy lớp học'
                              : 'Tin nhắn đã được thu hồi'}
                          </span>
                        </div>
                      ) : (
                        <>
                          <div
                            className={`relative overflow-hidden rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap shadow-2xs ${
                              isMine
                                ? 'rounded-br-sm bg-[#4d7439] text-white'
                                : isTeacherSender
                                  ? 'rounded-bl-sm border border-[#f5d0b8] bg-[#fffaf6] text-slate-900'
                                  : 'rounded-bl-sm border border-slate-200 bg-white text-slate-900'
                            }`}
                          >
                            {imageSrc && (
                              <div className={msg.body ? 'mb-2' : ''}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxImage({
                                      src: imageSrc,
                                      alt: msg.imageName || 'Hình ảnh trao đổi lớp học',
                                    })
                                  }
                                  className="group/img relative block overflow-hidden rounded-xl border border-black/10 bg-black/5 text-left"
                                  title="Nhấn để phóng to hình ảnh"
                                >
                                  <img
                                    src={imageSrc}
                                    alt={msg.imageName || 'Hình ảnh đính kèm'}
                                    loading="lazy"
                                    className="max-h-64 w-auto max-w-full object-contain transition group-hover/img:scale-[1.01]"
                                  />
                                  <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white opacity-0 transition group-hover/img:opacity-100">
                                    <ZoomIn size={11} aria-hidden="true" />
                                    Phóng to
                                  </span>
                                </button>
                              </div>
                            )}
                            {msg.body && <div>{msg.body}</div>}
                          </div>

                          {/* Message actions: Pin (Instructor public), Soft Recall with 2-step confirmation */}
                          {(allowRecall ||
                            (isInstructor && msg.channelType === 'CLASS_PUBLIC')) && (
                            <div
                              className={`flex flex-wrap items-center gap-2.5 text-[11px] opacity-85 transition group-hover:opacity-100 ${
                                isMine ? 'justify-end' : 'justify-start'
                              }`}
                            >
                              {isInstructor && msg.channelType === 'CLASS_PUBLIC' && (
                                <button
                                  type="button"
                                  onClick={() => void handleTogglePin(msg.id)}
                                  className="inline-flex items-center gap-1 font-semibold text-slate-500 hover:text-amber-700"
                                >
                                  <Pin size={11} aria-hidden="true" />
                                  {msg.isPinned ? 'Bỏ ghim' : 'Ghim'}
                                </button>
                              )}

                              {allowRecall &&
                                (confirmRecallId === msg.id ? (
                                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] text-rose-800">
                                    <span className="font-semibold">
                                      {isInstructor && !isMine
                                        ? 'Gỡ tin nhắn này?'
                                        : 'Thu hồi tin nhắn?'}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => void handleConfirmRecall(msg.id)}
                                      className="rounded bg-rose-600 px-1.5 py-0.5 font-bold text-white hover:bg-rose-700"
                                    >
                                      Đồng ý
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRecallId(null)}
                                      className="font-semibold text-slate-600 hover:underline"
                                    >
                                      Hủy
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRecallId(msg.id)}
                                    title={
                                      !isInstructor
                                        ? `Có thể thu hồi trong vòng ${recallWindowMinutes} phút kể từ lúc gửi`
                                        : undefined
                                    }
                                    className="inline-flex items-center gap-1 font-semibold text-slate-400 hover:text-rose-600"
                                  >
                                    <RotateCcw size={11} aria-hidden="true" />
                                    {isInstructor && !isMine ? 'Gỡ vi phạm' : 'Thu hồi'}
                                  </button>
                                ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={bottomRef} />
          </div>

          {/* Composer Notice / Anti-Spam Alert */}
          {composerNotice && (
            <div className="flex items-center justify-between gap-2 border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
              <span className="flex items-center gap-1.5 font-medium">
                <AlertCircle size={14} className="shrink-0 text-amber-700" aria-hidden="true" />
                {composerNotice}
              </span>
              <button
                type="button"
                onClick={() => setComposerNotice('')}
                className="rounded p-0.5 text-amber-700 hover:bg-amber-100"
                aria-label="Đóng thông báo"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Pending Image Attachment Preview */}
          {pendingImage && (
            <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-[#f7faf5] px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-3">
                {pendingPreviewUrl ? (
                  <img
                    src={pendingPreviewUrl}
                    alt="Xem trước ảnh gửi"
                    className="h-12 w-12 shrink-0 rounded-lg border border-slate-200 object-cover"
                  />
                ) : (
                  <span className="grid size-12 shrink-0 place-items-center rounded-lg bg-[#e9f2e4] text-[#4d7439]">
                    <ImagePlus size={18} aria-hidden="true" />
                  </span>
                )}
                <div className="min-w-0 text-xs">
                  <p className="truncate font-bold text-slate-800">{pendingImage.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {formatFileSize(pendingImage.size)} · Sẵn sàng gửi kèm tin nhắn
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingImage(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              >
                <X size={13} aria-hidden="true" />
                Bỏ ảnh
              </button>
            </div>
          )}

          {/* Composer Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="border-t border-slate-200 bg-white p-3 sm:p-4"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
              aria-label="Chọn hình ảnh đính kèm"
            />

            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending}
                title="Đính kèm hình ảnh bài tập (JPG, PNG, WEBP, GIF tối đa 5 MB) hoặc nhấn Ctrl+V để dán ảnh chụp màn hình"
                className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 text-xs font-semibold text-slate-700 transition hover:border-[#4d7439] hover:bg-[#f3f8f0] hover:text-[#2f5d1e] disabled:opacity-45"
              >
                <ImagePlus size={16} aria-hidden="true" />
                <span className="hidden sm:inline">Ảnh</span>
              </button>

              <textarea
                rows={2}
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                onPaste={(e) => void handlePaste(e)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={
                  selectedChannel === 'PUBLIC'
                    ? 'Nhập nội dung trao đổi hoặc dán ảnh Ctrl+V (Nhấn Enter để gửi, Shift+Enter xuống dòng)…'
                    : isInstructor
                      ? 'Nhập tin nhắn riêng hoặc đính kèm ảnh gửi học viên…'
                      : 'Nhập câu hỏi hoặc đính kèm ảnh bài tập gửi riêng Giảng viên…'
                }
                className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#4d7439] focus:bg-white focus:outline-none"
              />

              <button
                type="submit"
                disabled={sending || (!draftText.trim() && !pendingImage)}
                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#4d7439] px-4 text-xs font-bold text-white shadow-xs transition hover:bg-[#3d5e2d] disabled:opacity-45"
              >
                <Send size={15} aria-hidden="true" />
                {sending ? 'Đang gửi…' : 'Gửi tin'}
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                Hỗ trợ gửi ảnh bài tập (nút <strong>Ảnh</strong> hoặc dán <strong>Ctrl+V</strong>) ·
                Thu hồi tin nhắn trong vòng <strong>{recallWindowMinutes} phút</strong>.
              </span>
              <button
                type="button"
                onClick={() => setRulesOpen(true)}
                className="inline-flex items-center gap-1 font-semibold text-slate-500 hover:text-[#4d7439] hover:underline"
              >
                <ShieldAlert size={12} aria-hidden="true" />
                Quy định sử dụng kênh chat
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Rules & Community Guidelines Modal */}
      {rulesOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="class-chat-rules-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          onClick={() => setRulesOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-[#f4f9f1] to-amber-50/50 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className="grid size-9 place-items-center rounded-xl bg-amber-100 text-amber-800">
                  <ShieldAlert size={19} aria-hidden="true" />
                </span>
                <div>
                  <h3 id="class-chat-rules-title" className="text-base font-extrabold text-slate-900">
                    Nội quy sử dụng kênh trao đổi lớp học
                  </h3>
                  <p className="text-xs text-slate-500">
                    Áp dụng cho toàn bộ thành viên lớp {workspace.classCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Đóng bảng nội quy"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3.5 px-5 py-4 text-xs leading-relaxed text-slate-700 sm:text-[13px]">
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#4d7439]" aria-hidden="true" />
                <div>
                  <p className="font-bold text-slate-900">1. Văn hóa giao tiếp học đường</p>
                  <p className="mt-0.5 text-slate-600">
                    Sử dụng ngôn từ lịch sự, tôn trọng Giảng viên và các thành viên trong lớp. Nội dung
                    trao đổi tập trung vào bài giảng, tài liệu luyện thi TOEIC và lịch học của lớp.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#4d7439]" aria-hidden="true" />
                <div>
                  <p className="font-bold text-slate-900">2. Quy định gửi hình ảnh đính kèm</p>
                  <p className="mt-0.5 text-slate-600">
                    Chỉ đính kèm ảnh chụp đề bài, câu hỏi hoặc ghi chú học tập (định dạng{' '}
                    <strong>JPG, PNG, WEBP, GIF</strong>, tối đa <strong>5 MB</strong>). Nghiêm cấm đăng
                    tải hình ảnh phản cảm, quảng cáo hoặc xâm phạm quyền riêng tư.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#4d7439]" aria-hidden="true" />
                <div>
                  <p className="font-bold text-slate-900">
                    3. Cơ chế thu hồi tin nhắn ({recallWindowMinutes} phút)
                  </p>
                  <p className="mt-0.5 text-slate-600">
                    Học viên chỉ có thể thu hồi tin nhắn đã gửi trong vòng{' '}
                    <strong>{recallWindowMinutes} phút</strong> đầu tiên. Để đảm bảo tính minh bạch học
                    thuật, tin nhắn sau khi thu hồi vẫn hiển thị dấu vết{' '}
                    <em>“Tin nhắn đã được thu hồi”</em> trên luồng hội thoại.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/60 p-3">
                <ShieldAlert size={16} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
                <div>
                  <p className="font-bold text-amber-950">4. Chống spam & Quyền kiểm duyệt</p>
                  <p className="mt-0.5 text-amber-900/90">
                    Hệ thống tự động khóa tạm thời thao tác gửi nếu phát hiện hành vi spam liên tục hoặc
                    lặp tin nhắn. Giảng viên phụ trách có toàn quyền gỡ bỏ bất kỳ tin nhắn vi phạm nào
                    và chuyển học vụ xử lý nếu học viên cố tình quấy phá lớp học.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-slate-100 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setRulesOpen(false)}
                className="rounded-xl bg-[#4d7439] px-5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#3d5e2d]"
              >
                Đã hiểu nội quy
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox Modal */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem phóng to hình ảnh"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-3 -right-3 inline-flex size-9 items-center justify-center rounded-full bg-white text-slate-800 shadow-lg hover:bg-slate-100"
              aria-label="Đóng hình ảnh phóng to"
            >
              <X size={18} aria-hidden="true" />
            </button>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.alt}
              className="max-h-[85vh] max-w-full rounded-xl bg-white object-contain shadow-2xl"
            />
          </div>
        </div>
      )}
    </section>
  );
}
