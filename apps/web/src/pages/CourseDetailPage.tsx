import { useEffect, useState } from 'react';
import { ArrowLeft, CalendarDays, ChevronDown, ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { catalogApi } from '@/features/catalog/api';
import { CourseCover } from '@/features/catalog/CourseCover';
import { CourseLearningGuide } from '@/features/catalog/CourseLearningGuide';
import { courseLevelLabel, modalityLabel, skillScopeLabel } from '@/features/catalog/display';
import type { PublicClassOffering, PublicCourse } from '@/features/catalog/types';
import { ApiError } from '@/lib/api-client';

type State =
  | { slug: string; status: 'loading' }
  | { slug: string; status: 'ready'; course: PublicCourse }
  | { slug: string; status: 'not-found' | 'error' };
const date = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short' });
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });

export function CourseDetailPage() {
  const { slug = '' } = useParams();
  const [state, setState] = useState<State>({ slug: '', status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void catalogApi
      .detail(slug, controller.signal)
      .then((course) => setState({ slug, status: 'ready', course }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({
          slug,
          status: error instanceof ApiError && error.status === 404 ? 'not-found' : 'error',
        });
      });
    return () => controller.abort();
  }, [slug, reloadKey]);
  if (state.slug !== slug || state.status === 'loading')
    return (
      <div className="section-shell" role="status">
        <div className="h-80 animate-pulse rounded-3xl bg-slate-200" />
      </div>
    );
  if (state.status === 'not-found')
    return (
      <Message
        title="Không tìm thấy khóa học"
        text="Khóa học chưa được công bố hoặc đường dẫn không chính xác."
      />
    );
  if (state.status === 'error')
    return (
      <section className="section-shell">
        <div className="state-error" role="alert">
          Không thể tải thông tin khóa học.
          <button
            className="ml-3 font-semibold underline"
            onClick={() => setReloadKey((value) => value + 1)}
            type="button"
          >
            Thử lại
          </button>
        </div>
      </section>
    );
  if (state.status !== 'ready') return null;
  const { course } = state;
  return (
    <article>
      <section className="bg-indigo-950 text-white">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <Link
            className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-200"
            to="/catalog"
          >
            <ArrowLeft size={16} />
            Danh mục khóa học
          </Link>
          <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_320px]">
            <div>
              <div className="flex flex-wrap gap-2 text-xs font-bold uppercase tracking-wide">
                <span className="rounded-full bg-white/10 px-3 py-1">
                  {courseLevelLabel(course.level)}
                </span>
                <span className="rounded-full bg-white/10 px-3 py-1">
                  {skillScopeLabel(course.skillScope)}
                </span>
              </div>
              <h1 className="mt-4 text-4xl font-bold sm:text-5xl">{course.title}</h1>
              <p className="mt-5 max-w-3xl text-lg leading-8 text-indigo-100">
                {course.description}
              </p>
              {course.dataContext === 'QA_REFERENCE' && (
                <p role="note" className="mt-3 text-sm text-indigo-100">
                  Lịch khai giảng và học phí chính thức được áp dụng theo thông báo tuyển sinh mới nhất của Smart English.
                </p>
              )}
              <a className="btn-light mt-7" href="#open-classes">
                Xem danh sách lớp
              </a>
            </div>
            <CourseCover
              alt={`Không gian học cho khóa ${course.title}`}
              className="aspect-[16/10] w-full rounded-3xl"
              skillScope={course.skillScope}
              thumbnailUrl={course.thumbnailUrl}
            />
          </div>
        </div>
      </section>
      <nav
        aria-label="Điều hướng nội dung khóa học"
        className="sticky top-[73px] z-30 border-b bg-white/95 backdrop-blur"
      >
        <div className="mx-auto flex max-w-7xl gap-6 overflow-x-auto px-4 py-3 text-sm font-semibold sm:px-6 lg:px-8">
          <a
            className="whitespace-nowrap text-indigo-700 hover:text-indigo-900"
            href="#program-content"
          >
            Nội dung chương trình
          </a>
          <a className="whitespace-nowrap text-slate-600 hover:text-indigo-700" href="#quick-info">
            Thông tin nhanh
          </a>
          <a
            className="whitespace-nowrap text-slate-600 hover:text-indigo-700"
            href="#open-classes"
          >
            Danh sách lớp
          </a>
        </div>
      </nav>
      <section className="section-shell scroll-mt-28" id="program-content">
        <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
          <div>
            <p className="eyebrow">Nội dung chương trình</p>
            <h2 className="section-title">Nội dung chương trình</h2>
            <CourseLearningGuide course={course} />
            <div className="mt-7 space-y-4">
              {course.modules?.map((module, index) => (
                <details
                  className="group rounded-2xl border bg-white p-5 open:shadow-sm"
                  key={module.id}
                  open={index === 0}
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-bold">
                    <span>
                      {module.orderIndex + 1}. {module.title}
                    </span>
                    <ChevronDown
                      className="shrink-0 text-indigo-600 transition group-open:rotate-180"
                      size={20}
                    />
                  </summary>
                  {module.description ? (
                    <p className="mt-2 text-sm text-slate-600">{module.description}</p>
                  ) : null}
                  <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                    {module.lessons.map((lesson) => (
                      <li className="flex items-start gap-2 text-sm text-slate-700" key={lesson.id}>
                        <ChevronRight className="mt-0.5 shrink-0 text-indigo-600" size={16} />
                        <span>{lesson.title}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
          </div>
          <aside
            className="scroll-mt-28 rounded-2xl bg-slate-100 p-6 lg:sticky lg:top-32 lg:self-start"
            id="quick-info"
          >
            <h2 className="font-bold">Thông tin nhanh</h2>
            <dl className="mt-4 space-y-3 text-sm">
              <Row label="Trình độ" value={courseLevelLabel(course.level)} />
              <Row label="Phạm vi kỹ năng" value={skillScopeLabel(course.skillScope)} />
              <Row label="Lớp trong danh sách" value={String(course.openOfferingCount)} />
              <Row label="Học phần" value={course.modules?.length ? String(course.modules.length) : 'Nội dung chi tiết đang cập nhật'} />
            </dl>
          </aside>
        </div>
      </section>
      <section className="section-shell scroll-mt-28 pt-0" id="open-classes">
        <p className="eyebrow">Danh sách lớp</p>
        <h2 className="section-title">So sánh lớp đang mở</h2>
        {course.classOfferings.length === 0 ? (
          <div className="state-empty mt-7">Hiện chưa có lớp nhận đăng ký cho khóa học này.</div>
        ) : (
          <div className="mt-7 overflow-x-auto rounded-2xl border bg-white">
            <table className="min-w-[1080px] w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-100 text-slate-600">
                <tr>
                  {[
                    'Mã lớp',
                    'Giảng viên',
                    'Lịch học',
                    'Hình thức',
                    'Khai giảng',
                    'Kết thúc',
                    'Học phí',
                    'Sĩ số',
                    'Trạng thái',
                    '',
                  ].map((heading) => (
                    <th className="whitespace-nowrap px-4 py-3.5 font-semibold" key={heading}>
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {course.classOfferings.map((offering) => (
                  <OfferingRow key={offering.id} offering={offering} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </article>
  );
}

function OfferingRow({ offering }: { offering: PublicClassOffering }) {
  const registration = registrationDisplay(offering.registrationState);
  return (
    <tr className="transition-colors hover:bg-slate-50/70">
      <td className="whitespace-nowrap px-4 py-4 align-middle font-semibold text-slate-900">
        {offering.code}
      </td>
      <td className="min-w-[160px] px-4 py-4 align-middle text-slate-700">
        {offering.instructor?.fullName ?? 'Đang cập nhật'}
      </td>
      <td className="min-w-[240px] px-4 py-4 align-middle text-slate-700">
        <span className="inline-flex items-start gap-1.5">
          <CalendarDays className="mt-0.5 shrink-0 text-slate-500" size={15} />
          <span>{formatSchedule(offering)}</span>
        </span>
      </td>
      <td className="whitespace-nowrap px-4 py-4 align-middle text-slate-700">
        {modalityLabel(offering.modality)}
      </td>
      <td className="whitespace-nowrap px-4 py-4 align-middle text-slate-700">
        {formatDate(offering.classStart)}
      </td>
      <td className="whitespace-nowrap px-4 py-4 align-middle text-slate-700">
        {formatDate(offering.classEnd)}
      </td>
      <td className="whitespace-nowrap px-4 py-4 align-middle font-medium text-slate-900">
        {offering.pricingType === 'FREE'
          ? 'Miễn phí'
          : offering.tuitionFeeVnd
            ? money.format(offering.tuitionFeeVnd)
            : 'Đang cập nhật'}
      </td>
      <td className="whitespace-nowrap px-4 py-4 align-middle text-slate-700">
        {offering.registeredCount}/{offering.maxStudents ?? '∞'}
      </td>
      <td className="whitespace-nowrap px-4 py-4 align-middle">
        <span
          className={`inline-flex items-center justify-center whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold leading-none ${registration.className}`}
        >
          {registration.label}
        </span>
      </td>
      <td className="whitespace-nowrap px-4 py-4 text-right align-middle">
        <Link
          className="inline-flex items-center whitespace-nowrap font-semibold text-indigo-700 hover:text-indigo-900"
          to={`/classes/${offering.id}`}
        >
          Xem chi tiết
        </Link>
      </td>
    </tr>
  );
}
function registrationDisplay(state: PublicClassOffering['registrationState']): {
  label: string;
  className: string;
} {
  return {
    AVAILABLE: { label: 'Còn nhận đăng ký', className: 'bg-emerald-100 text-emerald-700' },
    FULL: { label: 'Đã đầy', className: 'bg-rose-100 text-rose-700' },
    UPCOMING: { label: 'Chưa mở đăng ký', className: 'bg-amber-100 text-amber-800' },
    CLOSED: { label: 'Đã đóng đăng ký', className: 'bg-slate-200 text-slate-700' },
  }[state];
}
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}
function formatDate(value: string | null) {
  if (!value) return 'Đang cập nhật';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Đang cập nhật' : date.format(parsed);
}
function formatSchedule(offering: PublicClassOffering) {
  if (offering.scheduleSlots.length === 0) return 'Đang cập nhật';
  const days: Record<number, string> = {
    1: 'T2',
    2: 'T3',
    3: 'T4',
    4: 'T5',
    5: 'T6',
    6: 'T7',
    7: 'CN',
  };
  const first = offering.scheduleSlots[0];
  const timeText = `${offering.scheduleSlots.map((slot) => days[slot.dayOfWeek] ?? `Ngày ${slot.dayOfWeek}`).join('/')} ${new Date(first.startTime).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}`;
  const roomText = first.room
    ? ` · Phòng ${first.room.code}`
    : first.locationText
      ? ` · ${first.locationText}`
      : offering.defaultRoom
        ? ` · Phòng ${offering.defaultRoom.code}`
        : '';
  return timeText + roomText;
}
function Message({ title, text }: { title: string; text: string }) {
  return (
    <section className="section-shell text-center">
      <h1 className="text-3xl font-bold">{title}</h1>
      <p className="mt-3 text-slate-600">{text}</p>
      <Link className="btn-primary mt-6" to="/catalog">
        Về danh mục
      </Link>
    </section>
  );
}
