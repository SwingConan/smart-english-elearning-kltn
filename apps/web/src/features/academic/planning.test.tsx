import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import type { UserRole } from '@/features/auth/api';
import { academicApi } from './api';
import {
  planningApi,
  type Assignment,
  type Session,
  type Version,
  type VersionContext,
  type VersionHistory,
} from './planning-api';
function app(role: UserRole, path: string) {
  const ctx: AuthContextValue = {
    user: {
      id: 'self',
      email: 'synthetic@example.invalid',
      fullName: 'Synthetic W02B',
      role,
      status: 'ACTIVE',
    },
    isLoading: false,
    error: null,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
    refreshUser: vi.fn(),
  };
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthContext.Provider value={ctx}>
        <App />
      </AuthContext.Provider>
    </MemoryRouter>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const assignment = {
  id: 'a',
  proposedBy: 'other',
  state: 'PENDING_APPROVAL',
  lockVersion: 3,
  reason: 'Synthetic assignment reason',
  classOfferingId: 'class',
  instructorId: 'teacher',
  effectiveFrom: '2027-01-01T10:00:00Z',
  effectiveTo: '2027-02-01T10:00:00Z',
  instructor: { id: 'teacher', fullName: 'Approved DEV teacher' },
  classOffering: { id: 'class', code: 'DEV-1', name: 'DEV class' },
} as Assignment;
describe('W02B role-safe UI and genuine workflow requests', () => {
  const staleSession = {
    id: 'stale',
    state: 'PENDING_APPROVAL',
    proposedBy: 'other',
    lockVersion: 1,
    reason: 'Keep dated draft after source review',
    classOffering: { code: 'CF-1' },
    startsAt: '2027-01-04T11:00:00Z',
    endsAt: '2027-01-04T12:00:00Z',
    intent: 'PUBLISH',
    sourceTemplateStatus: {
      kind: 'STALE',
      capturedUpdatedAt: '2026-10-31T00:00:00.000Z',
      currentUpdatedAt: '2026-10-31T01:00:00.000Z',
    },
  } as Session;
  it('stale template requires explicit checkbox and sends the exact reviewed source version', async () => {
    vi.spyOn(planningApi, 'get').mockResolvedValue({
      sessions: [staleSession],
      assignments: [],
      versions: [],
    });
    const write = vi.spyOn(planningApi, 'write').mockResolvedValue({});
    app('ACADEMIC_MANAGER', '/academic/approvals');
    const btn = await screen.findByRole('button', { name: 'Duyệt buổi' });
    fireEvent.change(screen.getByLabelText('Lý do quyết định'), {
      target: { value: 'Independent source version review' },
    });
    expect(btn).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Đã kiểm tra mẫu tuần đã thay đổi/));
    fireEvent.click(btn);
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        'sessions/stale/approve',
        expect.objectContaining({
          sourceTemplateReviewed: true,
          expectedSourceTemplateUpdatedAt: staleSession.sourceTemplateStatus!.currentUpdatedAt,
        }),
      ),
    );
  });
  it('refreshing a newer template version invalidates the earlier checkbox instead of silently accepting it', async () => {
    const updated = {
      ...staleSession,
      sourceTemplateStatus: {
        ...staleSession.sourceTemplateStatus!,
        currentUpdatedAt: '2026-10-31T02:00:00.000Z',
      },
    };
    vi.spyOn(planningApi, 'get')
      .mockResolvedValueOnce({ sessions: [staleSession], assignments: [], versions: [] })
      .mockResolvedValue({ sessions: [updated], assignments: [], versions: [] });
    const write = vi.spyOn(planningApi, 'write');
    app('ACADEMIC_MANAGER', '/academic/approvals');
    await screen.findByRole('button', { name: 'Duyệt buổi' });
    fireEvent.change(screen.getByLabelText('Lý do quyết định'), {
      target: { value: 'Do not reuse an outdated source review' },
    });
    fireEvent.click(screen.getByLabelText(/Đã kiểm tra mẫu tuần đã thay đổi/));
    expect(screen.getByRole('button', { name: 'Duyệt buổi' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại yêu cầu' }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Đã kiểm tra mẫu tuần đã thay đổi/)).not.toBeChecked(),
    );
    expect(screen.getByRole('button', { name: 'Duyệt buổi' })).toBeDisabled();
    expect(write).not.toHaveBeenCalled();
  });
  it('repeated generation exposes stale preserved drafts and makes no publication request', async () => {
    vi.spyOn(academicApi, 'classes').mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 50 },
    });
    vi.spyOn(planningApi, 'get').mockImplementation(
      async <T,>(p: string) =>
        (p.startsWith('rooms') || p.startsWith('calendar') ? { data: [] } : []) as T,
    );
    const write = vi
      .spyOn(planningApi, 'write')
      .mockResolvedValue({ created: 0, existing: 1, staleExisting: 1 });
    app('ACADEMIC_MANAGER', '/academic/planning?classId=class');
    await screen.findByRole('heading', { name: 'Sinh bản nháp từ lịch tuần' });
    fireEvent.change(screen.getByLabelText('Lý do sinh lịch'), {
      target: { value: 'Review changed weekly source only' },
    });
    fireEvent.click(screen.getByLabelText(/Đã kiểm tra ngày nghỉ/));
    fireEvent.click(screen.getByRole('button', { name: 'Sinh lịch nháp' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/1 buổi có mẫu nguồn cũ/);
    expect(write).toHaveBeenCalledTimes(1);
  });
  it.each([
    'STUDENT',
    'INSTRUCTOR',
    'COUNSELOR',
    'CASHIER',
    'TEACHING_INSPECTOR',
    'SYSTEM_ADMIN',
    'ADMIN_COORDINATOR',
  ] as UserRole[])('%s cannot force room/schedule management UI', async (role) => {
    const spy = vi.spyOn(planningApi, 'get');
    app(role, '/academic/planning');
    expect(await screen.findByText(/403/)).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });
  it('training academic manager can approve their own submitted assignment request', async () => {
    vi.spyOn(planningApi, 'get').mockResolvedValue({
      sessions: [],
      versions: [],
      assignments: [{ ...assignment, proposedBy: 'self' }],
    });
    const write = vi
      .spyOn(planningApi, 'write')
      .mockResolvedValue({ ...assignment, state: 'PUBLISHED' });
    app('ACADEMIC_MANAGER', '/academic/approvals');
    expect(screen.queryByText(/Bạn là người đề xuất/)).not.toBeInTheDocument();
    const btn = await screen.findByRole('button', { name: 'Duyệt phân công' });
    expect(btn).toBeInTheDocument();
    expect(write).not.toHaveBeenCalled();
  });
  it('independent assignment review requires explicit eligibility and sends CAS/reason', async () => {
    vi.spyOn(planningApi, 'get').mockResolvedValue({
      sessions: [],
      versions: [],
      assignments: [assignment],
    });
    const write = vi
      .spyOn(planningApi, 'write')
      .mockResolvedValue({ ...assignment, state: 'PUBLISHED' });
    app('ACADEMIC_MANAGER', '/academic/approvals');
    const btn = await screen.findByRole('button', { name: 'Duyệt phân công' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Lý do quyết định'), {
      target: { value: 'Reviewed eligibility independently' },
    });
    expect(btn).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(btn);
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('assignments/a/approve', {
        expectedLockVersion: 3,
        reason: 'Reviewed eligibility independently',
        eligibilityConfirmed: true,
      }),
    );
  });
  it('failed independent approval reports failure and keeps decision input', async () => {
    vi.spyOn(planningApi, 'get').mockResolvedValue({
      sessions: [],
      versions: [],
      assignments: [assignment],
    });
    vi.spyOn(planningApi, 'write').mockRejectedValue(new Error('409'));
    app('ACADEMIC_MANAGER', '/academic/approvals');
    await screen.findByText('Approved DEV teacher', { exact: false });
    fireEvent.change(screen.getByLabelText('Lý do quyết định'), {
      target: { value: 'Retain this decision on conflict' },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Duyệt phân công' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Không duyệt được/);
    expect(screen.getByLabelText('Lý do quyết định')).toHaveValue(
      'Retain this decision on conflict',
    );
  });
  it('calendar renders approved server projection at school time with room and no private creator', async () => {
    const s = {
      id: 's',
      state: 'PUBLISHED',
      revision: 2,
      startsAt: '2027-01-04T11:00:00Z',
      endsAt: '2027-01-04T12:30:00Z',
      modality: 'HYBRID',
      classOffering: { code: 'DEV-1', name: 'My class' },
      room: { id: 'room-1', code: 'R-1', name: 'Room 1', location: 'Floor 3' },
      instructor: { id: 'teacher-1', fullName: 'Approved DEV teacher' },
    } as Session;
    vi.spyOn(planningApi, 'get').mockResolvedValue({ data: [s], meta: { total: 1 } });
    app('INSTRUCTOR', '/calendar');
    fireEvent.click(await screen.findByRole('button', { name: /DEV-1/ }));
    expect(await screen.findByRole('heading', { name: 'DEV-1 · My class' })).toBeInTheDocument();
    expect(screen.getAllByText(/18:00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Floor 3/)).toBeInTheDocument();
    expect(screen.queryByText(/PENDING_APPROVAL|proposedBy/)).not.toBeInTheDocument();
  });
  it('unknown standard price remains unknown and creates version with program level and skillScope without zero', async () => {
    const ctx: VersionContext = {
      course: {
        id: 'course',
        title: 'TOEIC 550+ Program',
        description: 'Program description',
        level: 'INTERMEDIATE',
        skillScope: 'LR',
        isPublished: true,
        createdById: 'self',
      },
      canAuthor: true,
      legacyPrices: [],
      offers: [],
      requiredApproval: {
        capability: 'academic.program.approve',
        scopeType: 'COURSE',
        scopeId: 'course',
        independent: false,
      },
    };
    vi.spyOn(planningApi, 'get').mockImplementation(async <T,>(p: string) => {
      if (p === 'programs/course/version-context') return ctx as T;
      return [] as T;
    });
    const write = vi.spyOn(planningApi, 'write').mockResolvedValue({ id: 'v' });
    app('ACADEMIC_MANAGER', '/academic/programs/course/versions');
    await screen.findByText('TOEIC 550+ Program');
    fireEvent.change(screen.getByLabelText('Tên chuẩn phiên bản'), {
      target: { value: 'New typed standard' },
    });
    fireEvent.change(screen.getByLabelText('Lý do phiên bản'), {
      target: { value: 'Explicit new institutional metadata' },
    });
    expect(screen.getByLabelText('Học phí chuẩn (VND)')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản nháp' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        'programs/course/versions',
        expect.objectContaining({
          level: 'INTERMEDIATE',
          skillScope: 'LR',
          standardPricingType: undefined,
          standardTuitionFeeVnd: undefined,
        }),
        'POST',
      ),
    );
  });
  it('editing a draft version calls PATCH programs/{courseId}/versions/{versionId} with expectedLockVersion and preserves version level/skillScope', async () => {
    const draft: Version = {
      id: 'v-draft-edit',
      courseId: 'course',
      number: 2,
      title: 'Bản nháp học phí v2',
      description: 'Điều khoản nháp ban đầu',
      level: 'ADVANCED',
      skillScope: 'FOUR_SKILLS',
      state: 'DRAFT',
      lockVersion: 5,
      proposedBy: 'self',
      reason: 'Khởi tạo nháp ban đầu',
      standardPricingType: 'PAID',
      standardTuitionFeeVnd: 2200000,
      effectiveFrom: '2027-02-01T10:00:00Z',
    };
    const ctx: VersionContext = {
      course: {
        id: 'course',
        title: 'TOEIC Nền tảng',
        description: 'Mô tả chương trình',
        level: 'BASIC',
        skillScope: 'LR',
        isPublished: true,
        createdById: 'self',
      },
      canAuthor: true,
      legacyPrices: [],
      offers: [],
      requiredApproval: {
        capability: 'academic.program.approve',
        scopeType: 'COURSE',
        scopeId: 'course',
        independent: false,
      },
    };
    vi.spyOn(planningApi, 'get').mockImplementation(async <T,>(p: string) => {
      if (p === 'programs/course/version-context') return ctx as T;
      return [draft] as T;
    });
    const write = vi.spyOn(planningApi, 'write').mockResolvedValue({ ...draft, lockVersion: 6 });
    app('ACADEMIC_MANAGER', '/academic/programs/course/versions');
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa phiên bản nháp' }));
    expect(screen.getByRole('heading', { name: 'Sửa phiên bản nháp v2' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tên chuẩn phiên bản'), {
      target: { value: 'Bản nháp học phí v2 đã cập nhật' },
    });
    fireEvent.change(screen.getByLabelText('Học phí chuẩn (VND)'), {
      target: { value: '2600000' },
    });
    fireEvent.change(screen.getByLabelText('Lý do phiên bản'), {
      target: { value: 'Cập nhật học phí chuẩn theo khung học kỳ mới' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu phiên bản nháp' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        'programs/course/versions/v-draft-edit',
        expect.objectContaining({
          title: 'Bản nháp học phí v2 đã cập nhật',
          level: 'ADVANCED',
          skillScope: 'FOUR_SKILLS',
          standardPricingType: 'PAID',
          standardTuitionFeeVnd: 2600000,
          expectedLockVersion: 5,
          reason: 'Cập nhật học phí chuẩn theo khung học kỳ mới',
        }),
        'PATCH',
      ),
    );
  });
  it('creating a class from an approved version posts to versions/{id}/offers, requires 4 date milestones, reloads context.offers and reports class-specific errors', async () => {
    const published: Version = {
      id: '55555555-5555-4555-8555-555555555555',
      courseId: 'course',
      number: 1,
      title: 'Chuẩn TOEIC 550+ HK1',
      description: 'Điều khoản đã duyệt',
      level: 'INTERMEDIATE',
      skillScope: 'LR',
      state: 'PUBLISHED',
      lockVersion: 2,
      proposedBy: 'self',
      reason: 'Phiên bản chính thức',
      standardPricingType: 'PAID',
      standardTuitionFeeVnd: 1800000,
      effectiveFrom: '2026-11-01T00:00:00Z',
    };
    const baseCtx: VersionContext = {
      course: {
        id: 'course',
        title: 'TOEIC 550+',
        description: 'Mô tả',
        level: 'INTERMEDIATE',
        skillScope: 'LR',
        isPublished: true,
        createdById: 'self',
      },
      canAuthor: true,
      legacyPrices: [],
      offers: [],
      requiredApproval: {
        capability: 'academic.program.approve',
        scopeType: 'COURSE',
        scopeId: 'course',
        independent: false,
      },
    };
    const reloadedCtx: VersionContext = {
      ...baseCtx,
      offers: [
        {
          id: 'offer-1',
          code: 'SE-OFFER-01',
          name: 'Lớp chuẩn HK1',
          status: 'DRAFT',
          updatedAt: '2026-11-27T15:00:00.000Z',
          versionId: published.id,
          approvedTuitionFeeVnd: 1800000,
          enrollmentStart: '2026-12-01T02:00:00.000Z',
          enrollmentEnd: '2026-12-15T02:00:00.000Z',
          classStart: '2026-12-20T02:00:00.000Z',
          classEnd: '2027-02-20T02:00:00.000Z',
        },
      ],
    };
    let contextCalls = 0;
    vi.spyOn(planningApi, 'get').mockImplementation(async <T,>(p: string) => {
      if (p === 'programs/course/version-context') {
        contextCalls += 1;
        return (contextCalls >= 2 ? reloadedCtx : baseCtx) as T;
      }
      return [published] as T;
    });
    const write = vi
      .spyOn(planningApi, 'write')
      .mockRejectedValueOnce(new Error('409'))
      .mockResolvedValueOnce({ code: 'SE-OFFER-01' });

    app('ACADEMIC_MANAGER', '/academic/programs/course/versions');
    await screen.findByRole('heading', { name: 'Tạo lớp từ phiên bản đã phê duyệt' });

    expect(screen.getByLabelText('Mở tuyển sinh từ')).toBeRequired();
    expect(screen.getByLabelText('Đóng tuyển sinh lúc')).toBeRequired();
    expect(screen.getByLabelText('Khai giảng dự kiến')).toBeRequired();
    expect(screen.getByLabelText('Kết thúc dự kiến')).toBeRequired();

    fireEvent.change(screen.getByLabelText('Mã lớp chuẩn'), { target: { value: 'SE-OFFER-01' } });
    fireEvent.change(screen.getByLabelText('Tên lớp chuẩn'), { target: { value: 'Lớp chuẩn HK1' } });
    fireEvent.change(screen.getByLabelText('Mở tuyển sinh từ'), {
      target: { value: '2026-12-01T09:00' },
    });
    fireEvent.change(screen.getByLabelText('Đóng tuyển sinh lúc'), {
      target: { value: '2026-12-15T09:00' },
    });
    fireEvent.change(screen.getByLabelText('Khai giảng dự kiến'), {
      target: { value: '2026-12-20T09:00' },
    });
    fireEvent.change(screen.getByLabelText('Kết thúc dự kiến'), {
      target: { value: '2027-02-20T09:00' },
    });
    fireEvent.change(screen.getByLabelText('Lý do mở lớp từ phiên bản đã duyệt'), {
      target: { value: 'Mở lớp tuyển sinh đợt 1 từ phiên bản đã duyệt' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Tạo lớp học' }));
    const errAlert = await screen.findByRole('alert');
    expect(errAlert).toHaveTextContent(/Không thể tạo lớp từ phiên bản đã duyệt/);
    expect(errAlert).not.toHaveTextContent(/Không thể lưu phiên bản/);

    fireEvent.click(screen.getByRole('button', { name: 'Tạo lớp học' }));
    await waitFor(() =>
      expect(write).toHaveBeenLastCalledWith('versions/55555555-5555-4555-8555-555555555555/offers', {
        code: 'SE-OFFER-01',
        name: 'Lớp chuẩn HK1',
        modality: 'ONLINE',
        maxStudents: 25,
        enrollmentStart: '2026-12-01T09:00:00+07:00',
        enrollmentEnd: '2026-12-15T09:00:00+07:00',
        classStart: '2026-12-20T09:00:00+07:00',
        classEnd: '2027-02-20T09:00:00+07:00',
        reason: 'Mở lớp tuyển sinh đợt 1 từ phiên bản đã duyệt',
      }),
    );
    expect(await screen.findByText('SE-OFFER-01 · Lớp chuẩn HK1')).toBeInTheDocument();
    expect(screen.getByText('Nháp (DRAFT)')).toBeInTheDocument();
  });
  it('version history button calls GET versions/{id}/history and handles both UNAVAILABLE and AVAILABLE events', async () => {
    const v: Version = {
      id: 'v-hist',
      courseId: 'course',
      number: 1,
      title: 'Approved terms',
      description: 'Frozen terms',
      level: 'BASIC',
      skillScope: 'LR',
      state: 'PUBLISHED',
      lockVersion: 2,
      reason: 'Initial reason',
      standardPricingType: 'PAID',
      standardTuitionFeeVnd: 1800000,
      effectiveFrom: '2027-01-01T10:00:00Z',
      proposedBy: 'self',
    };
    const unavailableHistory: VersionHistory = {
      availability: 'UNAVAILABLE',
      reason: 'Full snapshots require the approved integrated QA ledger',
      events: [],
    };
    const availableHistory: VersionHistory = {
      availability: 'AVAILABLE',
      events: [
        {
          id: 'ev-1',
          actor_id: 'self',
          kind: 'DRAFT_SAVED',
          reason: 'Soạn phiên bản chuẩn ban đầu',
          po_reference: null,
          created_at: '2026-11-20T03:00:00.000Z',
          snapshot: v,
        },
        {
          id: 'ev-2',
          actor_id: 'checker',
          kind: 'PRICE_CONFIRMED',
          reason: 'Xác nhận biểu phí chuẩn',
          po_reference: 'PO-2026-01',
          created_at: '2026-11-21T03:00:00.000Z',
          snapshot: v,
        },
      ],
    };
    let historyCalls = 0;
    const getSpy = vi.spyOn(planningApi, 'get').mockImplementation(async <T,>(p: string) => {
      if (p === 'versions/v-hist/history') {
        historyCalls += 1;
        return (historyCalls === 1 ? unavailableHistory : availableHistory) as T;
      }
      return [v] as T;
    });

    app('ACADEMIC_MANAGER', '/academic/programs/course/versions');
    const histBtn = await screen.findByRole('button', { name: 'Xem lịch sử' });
    fireEvent.click(histBtn);
    await waitFor(() => expect(getSpy).toHaveBeenCalledWith('versions/v-hist/history'));
    expect(
      await screen.findByText(/chưa khả dụng trên môi trường hiện tại/i),
    ).toBeInTheDocument();

    fireEvent.click(histBtn);
    expect(await screen.findByText(/Soạn phiên bản chuẩn ban đầu/)).toBeInTheDocument();
    expect(screen.getByText(/Đối chiếu học phí: PO-2026-01/)).toBeInTheDocument();
  });
  it('approved version displays immutable terms without edit/submit controls', async () => {
    const v = {
      id: 'v',
      number: 1,
      title: 'Approved terms',
      description: 'Frozen terms',
      state: 'PUBLISHED',
      standardTuitionFeeVnd: 1800000,
      effectiveFrom: '2027-01-01T10:00:00Z',
      proposedBy: 'self',
    } as Version;
    vi.spyOn(planningApi, 'get').mockResolvedValue([v]);
    app('ACADEMIC_MANAGER', '/academic/programs/course/versions');
    expect(await screen.findByRole('heading', { name: 'v1 · Approved terms' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sửa phiên bản nháp' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gửi duyệt phiên bản' })).not.toBeInTheDocument();
  });
  it('generation submits explicit exception review/range and never auto-approves', async () => {
    vi.spyOn(academicApi, 'classes').mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 50 },
    });
    vi.spyOn(planningApi, 'get').mockImplementation(
      async <T,>(path: string) =>
        (({ rooms: { data: [] }, instructors: [] })[path.split('?')[0] as 'rooms'] ??
          (path.startsWith('calendar') ? { data: [] } : [])) as T,
    );
    const write = vi.spyOn(planningApi, 'write').mockResolvedValue({ created: 1, existing: 0 });
    app('ACADEMIC_MANAGER', '/academic/planning?classId=class');
    await screen.findByRole('heading', { name: 'Sinh bản nháp từ lịch tuần' });
    fireEvent.change(screen.getByLabelText('Lý do sinh lịch'), {
      target: { value: 'Reviewed holidays and dated range' },
    });
    fireEvent.click(screen.getByLabelText(/Đã kiểm tra ngày nghỉ/));
    fireEvent.click(screen.getByRole('button', { name: 'Sinh lịch nháp' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        'classes/class/generate-sessions',
        expect.objectContaining({
          exceptionsReviewed: true,
          excludeDates: [],
          timezone: 'Asia/Ho_Chi_Minh',
        }),
      ),
    );
    expect(write).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('status')).toHaveTextContent(/Chưa công bố lịch/);
  });
  it('requires explicit confirmation before submitting a draft version for review; cancel makes 0 API calls (EX-04)', async () => {
    const draft = {
      id: 'v-draft',
      number: 2,
      title: 'Draft terms v2',
      description: 'Needs independent review',
      state: 'DRAFT',
      lockVersion: 4,
      reason: 'Ready for review',
      standardTuitionFeeVnd: 2400000,
      effectiveFrom: '2027-02-01T10:00:00Z',
      proposedBy: 'self',
    } as Version;
    vi.spyOn(planningApi, 'get').mockResolvedValue([draft]);
    const write = vi.spyOn(planningApi, 'write').mockResolvedValue({});
    app('ACADEMIC_MANAGER', '/academic/programs/course/versions');
    const submitBtn = await screen.findByRole('button', { name: 'Gửi duyệt phiên bản' });
    fireEvent.click(submitBtn);
    expect(screen.getByRole('dialog', { name: 'Gửi duyệt phiên bản điều khoản?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ở lại' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(write).not.toHaveBeenCalled();

    fireEvent.click(submitBtn);
    expect(
      screen.getByRole('dialog', { name: 'Gửi duyệt phiên bản điều khoản?' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi duyệt' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('versions/v-draft/submit', {
        expectedLockVersion: 4,
        reason: 'Ready for review',
      }),
    );
  });
});
