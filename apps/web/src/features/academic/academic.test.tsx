import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { AuthContext, type AuthContextValue } from '@/features/auth/auth-context';
import type { UserRole } from '@/features/auth/api';
import { academicApi, type Program, type AcademicClass } from './api';
const program: Program = {
  id: 'program',
  title: 'TOEIC draft',
  slug: 'toeic-draft',
  description: 'Draft standards',
  level: 'BASIC',
  skillScope: 'LR',
  isPublished: false,
  createdById: 'self',
  updatedAt: '2026-10-30T10:00:00.000Z',
  editable: true,
  modules: [],
  _count: { classOfferings: 0 },
};
const cls: AcademicClass = {
  id: 'class',
  courseId: 'program',
  code: 'DEV-01',
  name: 'DEV evening',
  status: 'DRAFT',
  modality: 'ONLINE',
  maxStudents: 20,
  pricingType: 'FREE',
  tuitionFeeVnd: 0,
  updatedAt: program.updatedAt,
  activeLearnerCount: 0,
  editable: true,
  course: { id: 'program', title: program.title, createdById: 'self' },
  instructor: null,
  scheduleSlots: [],
};
function app(role: UserRole, path = '/academic') {
  const context: AuthContextValue = {
    user: {
      id: 'self',
      email: 'dev@example.invalid',
      fullName: 'Synthetic academic',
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
      <AuthContext.Provider value={context}>
        <App />
      </AuthContext.Provider>
    </MemoryRouter>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
describe('W02A real routes and forms', () => {
  it.each([
    'STUDENT',
    'INSTRUCTOR',
    'COUNSELOR',
    'CASHIER',
    'TEACHING_INSPECTOR',
    'SYSTEM_ADMIN',
    'ADMIN_COORDINATOR',
  ] as UserRole[])('%s cannot force the HVU management UI', async (role) => {
    const list = vi.spyOn(academicApi, 'programs');
    app(role);
    expect(await screen.findByText(/403/)).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
  it('Training HVU creates a program directly with default tuition and navigates to setup without self-approval detour', async () => {
    vi.spyOn(academicApi, 'programs').mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 10 },
    });
    vi.spyOn(academicApi, 'program').mockResolvedValue(program);
    vi.spyOn(academicApi, 'classes').mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 10 },
    });
    const write = vi.spyOn(academicApi, 'write').mockResolvedValue(program);
    app('ACADEMIC_MANAGER');
    await screen.findByText('Chưa có dữ liệu trong phạm vi này.');
    expect(screen.queryByText('Phiên bản & Học phí')).not.toBeInTheDocument();
    const approveLink = screen.getByRole('link', { name: /Phê duyệt/ });
    expect(approveLink).toHaveAttribute('href', '/academic/session-engagement');
    fireEvent.change(screen.getByLabelText('Tên chương trình'), {
      target: { value: 'TOEIC draft' },
    });
    fireEvent.change(screen.getByLabelText('Học phí mặc định (VND)'), {
      target: { value: '2150000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo chương trình' }));
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith(
        '/programs',
        expect.objectContaining({
          title: 'TOEIC draft',
          defaultPricingType: 'PAID',
          defaultTuitionFeeVnd: 2150000,
        }),
      ),
    );
    expect(await screen.findByRole('heading', { name: 'TOEIC draft' })).toBeInTheDocument();
  });
  it('enrolled class locks tuition while keeping operational fields editable; active and pending counts remain distinct', async () => {
    vi.spyOn(academicApi, 'classroom').mockResolvedValue({
      ...cls,
      status: 'OPEN',
      pricingType: 'PAID',
      tuitionFeeVnd: 1850000,
      canEditTuition: false,
      editable: false,
      activeLearnerCount: 1,
    });
    vi.spyOn(academicApi, 'roster').mockResolvedValue({
      data: [
        {
          id: 'own',
          status: 'ACTIVE',
          enrolledAt: program.updatedAt,
          learner: { id: 'learner', fullName: 'DEV learner' },
        },
      ],
      meta: { total: 1, page: 1, limit: 10 },
      summary: { ACTIVE: 1, PENDING_PAYMENT: 2 },
    });
    app('ACADEMIC_MANAGER', '/academic/classes/class');
    await screen.findByRole('heading', { name: 'DEV-01 · DEV evening' });
    expect(screen.getByLabelText('Loại học phí')).toBeDisabled();
    expect(screen.getByLabelText(/Học phí lớp học \(VND\)/)).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Lưu lớp nháp' })).not.toBeInTheDocument();
    expect(screen.queryByText('Lịch tuần dự kiến')).not.toBeInTheDocument();
    expect(screen.getByText(/Đang học: 1 · Chờ thanh toán: 2/)).toBeInTheDocument();
  });
  it('direct class setup updates name and tuition via setupClass; failed save displays error and retains unsaved input', async () => {
    vi.spyOn(academicApi, 'classroom').mockResolvedValue({
      ...cls,
      canEditTuition: true,
    });
    vi.spyOn(academicApi, 'roster').mockResolvedValue({
      data: [],
      meta: { total: 0, page: 1, limit: 10 },
      summary: {},
    });
    const setupSpy = vi.spyOn(academicApi, 'setupClass').mockRejectedValue(new Error('Không thể lưu thiết lập lớp'));
    app('ACADEMIC_MANAGER', '/academic/classes/class');
    await screen.findByRole('heading', { name: 'DEV-01 · DEV evening' });
    fireEvent.change(screen.getByLabelText('Tên lớp học'), {
      target: { value: 'Unsaved newer name' },
    });
    fireEvent.change(screen.getByLabelText('Loại học phí'), {
      target: { value: 'PAID' },
    });
    fireEvent.change(screen.getByLabelText(/Học phí lớp học \(VND\)/), {
      target: { value: '2400000' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình vận hành & Lịch tuần' }));
    await screen.findByRole('alert');
    expect(setupSpy).toHaveBeenCalledWith(
      'class',
      expect.objectContaining({
        name: 'Unsaved newer name',
        pricingType: 'PAID',
        tuitionFeeVnd: 2400000,
      }),
    );
    expect(screen.getByLabelText('Tên lớp học')).toHaveValue('Unsaved newer name');
  });
  it('foreign student resource fails without rendering another roster', async () => {
    vi.spyOn(academicApi, 'classroom').mockRejectedValue(new Error('404'));
    vi.spyOn(academicApi, 'roster').mockRejectedValue(new Error('404'));
    app('STUDENT', '/academic/classes/foreign');
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy lớp');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
