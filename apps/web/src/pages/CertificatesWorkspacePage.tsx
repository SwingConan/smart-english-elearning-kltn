import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Award,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileCheck2,
  Filter,
  GraduationCap,
  Plus,
  Printer,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/features/auth/auth-context';
import { apiFetch } from '@/lib/api-client';
import { academicApi, type AcademicClass, type Program } from '@/features/academic/api';
import { classLabel } from '@/features/catalog/record-presentation';
import { classCodeLabel } from '@/features/demo/presentation';
import { learnerClassLabel, learnerCourseLabel } from '@/features/enrollments/presentation';
import { button, field } from '@/features/class-lms/api';
import { PrintableCertificateSheet } from '@/features/product/PrintableCertificateSheet';

const base = '/v2/certificates';

type GradeComponent =
  | 'OVERALL_PUBLISHED'
  | 'ASSIGNMENT'
  | 'QUIZ'
  | 'REGULAR'
  | 'MIDTERM'
  | 'FINAL'
  | 'WEIGHTED_TOTAL';

type ScoreScale = 'PERCENT_100' | 'SCORE_10';

const COMPONENT_LABELS: Record<GradeComponent, string> = {
  OVERALL_PUBLISHED: 'Trung bình các điểm đã công bố',
  ASSIGNMENT: 'Bài tập Assignment đã công bố',
  QUIZ: 'Quiz luyện tập đã công bố',
  REGULAR: 'Kiểm tra thường kỳ',
  MIDTERM: 'Kiểm tra giữa kỳ',
  FINAL: 'Kiểm tra cuối kỳ',
  WEIGHTED_TOTAL: 'Điểm tổng kết theo tỷ trọng (%)',
};

function formatMetric(value: number | null | undefined, scale?: string, domain?: string) {
  if (value === null || value === undefined) return 'Chưa có dữ liệu';
  if (domain === 'W06_ATTENDANCE' || scale !== 'SCORE_10') return `${value}%`;
  return `${value} / 10`;
}

function criterionBadge(status: string) {
  if (status === 'SATISFIED') return { text: 'Đã đạt', cls: 'bg-emerald-100 text-emerald-900' };
  if (status === 'NOT_MET') return { text: 'Chưa đạt', cls: 'bg-rose-100 text-rose-900' };
  return { text: 'Chưa đủ dữ liệu', cls: 'bg-amber-100 text-amber-900' };
}

const POLICY_STATE_LABELS: Record<string, string> = {
  APPROVED: 'Đã phê duyệt',
  DRAFT: 'Dự thảo',
  REJECTED: 'Từ chối',
};

const CERT_EVENT_LABELS: Record<string, string> = {
  POLICY_CREATED: 'Tạo chính sách',
  POLICY_DRAFT_CREATED: 'Tạo dự thảo chính sách',
  POLICY_UPDATED: 'Cập nhật chính sách',
  POLICY_DRAFT_UPDATED: 'Cập nhật dự thảo chính sách',
  POLICY_SUBMITTED: 'Gửi duyệt chính sách',
  POLICY_APPROVED: 'Phê duyệt chính sách',
  POLICY_REJECTED: 'Từ chối chính sách',
  ENROLLMENT_REVIEWED: 'Xét duyệt hoàn thành',
  CERTIFICATE_REVIEW_RECORDED: 'Ghi nhận xét duyệt điều kiện',
  CERTIFICATE_ISSUED: 'Phát hành chứng chỉ',
  CERTIFICATE_REVOKED: 'Thu hồi chứng chỉ',
};

function cleanPolicyLabel(text?: string | null) {
  return String(text ?? '')
    .replace(/\s*\(W0\d+(?:\/LMS)?\)/gi, '')
    .replace(/\s*\(TEST_DISPOSABLE\)/gi, '')
    .replace(/\bQ03\/Q04\b/gi, 'điểm và chuyên cần')
    .replace(/\bAssignment\b/gi, 'bài tập')
    .trim();
}

function humanizeCertReason(reason?: string | null, kind?: string): string {
  const raw = String(reason ?? '').trim();
  if (!raw) {
    return kind === 'CERTIFICATE_REVOKED'
      ? 'Thu hồi chứng chỉ theo quyết định rà soát học vụ của trung tâm.'
      : 'Cấp chứng chỉ hoàn thành khóa học sau khi học viên đạt đầy đủ tiêu chuẩn đào tạo.';
  }
  if (/snapshot|bất biến|thẩm định độc lập|học vụ độc lập/i.test(raw)) {
    return 'Cấp chứng chỉ hoàn thành khóa học chính thức sau khi xác nhận học viên đạt đầy đủ tiêu chuẩn điểm số và chuyên cần.';
  }
  if (/lưu vết kiểm toán|hậu kiểm học vụ/i.test(raw)) {
    return 'Thu hồi chứng chỉ theo quyết định rà soát học vụ của trung tâm.';
  }
  return cleanPolicyLabel(raw);
}

function cleanSignatoryName(name?: string | null): string {
  const raw = String(name ?? '').trim();
  if (!raw) return 'Phòng Học vụ Học viên';
  return raw.replace(/\s*\(Quản lý Đào tạo\)/gi, '').trim();
}

function displayCertClassCode(rawCode?: string | null): string {
  const code = String(rawCode ?? '').trim();
  if (!code) return '';
  if (code.startsWith('W01-')) return code.endsWith('-1') ? 'SE-FOUNDATION-01B' : 'SE-FOUNDATION-01';
  if (code.startsWith('W02-OPEN-')) return 'SE-PRACTICE-OPEN';
  if (code.startsWith('W02-OTHER-')) return 'SE-FOUNDATION-02';
  if (code.startsWith('W02-FREE-')) return 'SE-NHOM-NHO';
  if (code.startsWith('W02-FOREIGN-')) return 'SE-DU-KIEN';
  if (/^W03-\d+/.test(code)) {
    return 'SE-PRACTICE-' + (code.match(/^W03-(\d+)/)?.[1]?.padStart(2, '0') ?? '01');
  }
  return classCodeLabel(code);
}

function formatLearnerSub(email?: string | null) {
  const e = String(email ?? '').trim();
  if (!e) return 'Học viên chính khóa';
  if (e.endsWith('@example.invalid') || e.endsWith('@smartenglish.demo')) {
    return 'Học viên chính khóa';
  }
  return e;
}

function learnerInitials(name?: string | null): string {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'HV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

function humanizeCertificateError(raw?: string | null): string {
  const msg = String(raw ?? '').trim();
  if (!msg) return 'Thao tác chưa thành công. Vui lòng kiểm tra lại thông tin và thử lại.';
  const stripped = msg.replace(/^[A-Z0-9_]+:\s*/g, '');
  if (/Policy code is required/i.test(stripped)) {
    return 'Vui lòng nhập mã chính sách tối thiểu 3 ký tự (ví dụ: POL-TOEIC-550).';
  }
  if (/Policy title is required/i.test(stripped)) {
    return 'Vui lòng nhập tên chính sách rõ ràng (tối thiểu 5 ký tự).';
  }
  if (/Policy description is required/i.test(stripped)) {
    return 'Vui lòng nhập mô tả điều kiện hoàn thành (tối thiểu 10 ký tự).';
  }
  if (/Policy authoring reason is required|Update reason must be|Review reason must be|Issuance reason must be|Revocation reason must be/i.test(stripped)) {
    return 'Vui lòng nhập lý do thực hiện rõ ràng (tối thiểu 10 ký tự).';
  }
  if (/Policy code already exists/i.test(stripped)) {
    return 'Mã chính sách này đã tồn tại trên hệ thống. Vui lòng đặt một mã khác.';
  }
  if (/Scoped HVU authority grant required/i.test(stripped)) {
    return 'Tài khoản hiện chưa được cấp quyền quản lý chính sách cho chương trình hoặc lớp học này.';
  }
  if (/CERTIFICATE_ALREADY_ISSUED_FOR_ENROLLMENT/i.test(msg)) {
    return 'Học viên này đã được cấp chứng chỉ cho lớp học hiện tại.';
  }
  if (/NOT_ELIGIBLE_FOR_CERTIFICATE_REVIEW|CERTIFICATE_ISSUE_PREFLIGHT_REJECTED/i.test(msg)) {
    return 'Hồ sơ học viên chưa đạt đầy đủ tiêu chuẩn điểm số, chuyên cần hoặc học phí để cấp chứng chỉ.';
  }
  if (/APPROVED_POLICY_REQUIRED_FOR_REVIEW|POLICY_NOT_APPROVED/i.test(msg)) {
    return 'Cần ban hành chính sách hoàn thành hợp lệ trước khi xét duyệt và cấp chứng chỉ.';
  }
  if (/Certificate is already revoked/i.test(stripped)) {
    return 'Chứng chỉ này đã được thu hồi trước đó.';
  }
  return stripped;
}

function friendlyEnrollmentStatus(cert: any, ev: any) {
  if (cert?.state === 'ISSUED') {
    return {
      text: 'Đã cấp chứng chỉ',
      cls: 'border border-emerald-200 bg-emerald-50 text-emerald-900',
    };
  }
  if (cert?.state === 'REVOKED') {
    return {
      text: 'Đã thu hồi',
      cls: 'border border-rose-200 bg-rose-50 text-rose-900',
    };
  }
  switch (ev?.status) {
    case 'ELIGIBLE_FOR_REVIEW':
      return {
        text: 'Đủ điều kiện cấp',
        cls: 'border border-[#b8d4a7] bg-[#eef5ea] text-[#264d17]',
      };
    case 'NOT_ELIGIBLE':
      return {
        text: 'Chưa đạt ngưỡng',
        cls: 'border border-rose-200 bg-rose-50 text-rose-800',
      };
    case 'PENDING_EVIDENCE':
    case 'PENDING_REVIEW':
      return {
        text: 'Đang tích lũy dữ liệu',
        cls: 'border border-amber-200 bg-amber-50 text-amber-900',
      };
    default:
      return {
        text: 'Chưa gắn chính sách',
        cls: 'border border-slate-200 bg-slate-100 text-slate-600',
      };
  }
}

function summarizeCriteriaCompact(criteria?: any[]) {
  if (!criteria?.length) return null;
  const satisfied = criteria.filter((c) => c.status === 'SATISFIED').length;
  const notMet = criteria.filter((c) => c.status === 'NOT_MET').length;
  const numericParts = criteria
    .filter((c) => c.minNumericValue !== null && c.minNumericValue !== undefined)
    .map((c) => {
      const prefix = c.domain === 'W06_ATTENDANCE' ? 'Chuyên cần' : 'Điểm';
      const val =
        c.observedNumericValue !== null && c.observedNumericValue !== undefined
          ? formatMetric(c.observedNumericValue, c.scale, c.domain)
          : '—';
      return `${prefix} ${val}`;
    });
  const badge =
    satisfied === criteria.length
      ? { text: `Đạt ${satisfied}/${criteria.length}`, cls: 'bg-emerald-100 text-emerald-900' }
      : notMet > 0
        ? { text: `Chưa đạt (${satisfied}/${criteria.length})`, cls: 'bg-rose-100 text-rose-900' }
        : { text: `Thiếu dữ liệu (${satisfied}/${criteria.length})`, cls: 'bg-amber-100 text-amber-900' };
  return { badge, metrics: numericParts.join(' · ') };
}

export function CertificatesWorkspacePage() {
  const { user } = useAuth();
  const [data, setData] = useState<any>();
  const [fallbackPrograms, setFallbackPrograms] = useState<Program[]>([]);
  const [fallbackClasses, setFallbackClasses] = useState<AcademicClass[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  // Policy authoring & draft editing state (no silent 70/80 defaults)
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
  const [courseId, setCourseId] = useState('');
  const [classOfferingId, setClassOfferingId] = useState('');
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isTestPolicy, setIsTestPolicy] = useState(false);
  const [reason, setReason] = useState('');

  const [includeGrade, setIncludeGrade] = useState(true);
  const [gradeComponent, setGradeComponent] = useState<GradeComponent>('OVERALL_PUBLISHED');
  const [gradeScale, setGradeScale] = useState<ScoreScale>('PERCENT_100');
  const [minGradeValue, setMinGradeValue] = useState('');
  const [weightRegular, setWeightRegular] = useState('');
  const [weightMidterm, setWeightMidterm] = useState('');
  const [weightFinal, setWeightFinal] = useState('');

  const [includeAttendance, setIncludeAttendance] = useState(true);
  const [minAttendanceValue, setMinAttendanceValue] = useState('');

  const [previewData, setPreviewData] = useState<any>();
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [selectedEnrollment, setSelectedEnrollment] = useState<any>();
  const [printableCert, setPrintableCert] = useState<any>();
  const [revokeReasons, setRevokeReasons] = useState<Record<string, string>>({});
  const [classFilter, setClassFilter] = useState('ALL');
  const [certTab, setCertTab] = useState<'enrollments' | 'policies' | 'audit' | null>(null);
  const [showPolicyForm, setShowPolicyForm] = useState(false);
  const [certSearch, setCertSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [lookupCode, setLookupCode] = useState('');
  const [lookupResult, setLookupResult] = useState<any>();

  const load = useCallback(() => {
    void apiFetch<any>(`${base}/workspace`)
      .then((res) => {
        setData(res);
        setError('');
        setCourseId((prev) => prev || res.courses?.[0]?.id || '');
      })
      .catch(() => {
        setData(undefined);
        setError('Không thể tải không gian quản trị Chuẩn hoàn thành & Chứng chỉ.');
        void Promise.all([
          academicApi.programs('?limit=20').catch(() => ({ data: [] as Program[] })),
          academicApi.classes('?limit=20').catch(() => ({ data: [] as AcademicClass[] })),
        ]).then(([p, c]) => {
          setFallbackPrograms(p.data ?? []);
          setFallbackClasses(c.data ?? []);
        });
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function resetForm() {
    setEditingPolicyId(null);
    setCode('');
    setTitle('');
    setDescription('');
    setReason('');
    setIsTestPolicy(false);
    setIncludeGrade(true);
    setGradeComponent('OVERALL_PUBLISHED');
    setGradeScale('PERCENT_100');
    setMinGradeValue('');
    setWeightRegular('');
    setWeightMidterm('');
    setWeightFinal('');
    setIncludeAttendance(true);
    setMinAttendanceValue('');
    setShowPolicyForm(false);
  }

  function startEditDraft(p: any) {
    setShowPolicyForm(true);
    setEditingPolicyId(p.id);
    setCourseId(p.courseId);
    setClassOfferingId(p.classOfferingId ?? '');
    setCode(p.code);
    setTitle(p.title);
    setDescription(p.description);
    setIsTestPolicy(Boolean(p.isTestPolicy));
    setReason(p.reason ?? '');

    const criteria = (p.criteria ?? []) as any[];
    const gradeCrit = criteria.find((c) => c.domain === 'W03_GRADE');
    if (gradeCrit) {
      setIncludeGrade(true);
      setGradeComponent((gradeCrit.component as GradeComponent) ?? 'OVERALL_PUBLISHED');
      setGradeScale((gradeCrit.scale as ScoreScale) ?? 'PERCENT_100');
      setMinGradeValue(
        gradeCrit.minNumericValue !== undefined && gradeCrit.minNumericValue !== null
          ? String(gradeCrit.minNumericValue)
          : '',
      );
      if (Array.isArray(gradeCrit.weightedComponents)) {
        const reg = gradeCrit.weightedComponents.find((w: any) => w.component === 'REGULAR');
        const mid = gradeCrit.weightedComponents.find((w: any) => w.component === 'MIDTERM');
        const fin = gradeCrit.weightedComponents.find((w: any) => w.component === 'FINAL');
        setWeightRegular(reg ? String(reg.weightPercent) : '');
        setWeightMidterm(mid ? String(mid.weightPercent) : '');
        setWeightFinal(fin ? String(fin.weightPercent) : '');
      }
    } else {
      setIncludeGrade(false);
      setMinGradeValue('');
    }

    const attCrit = criteria.find((c) => c.domain === 'W06_ATTENDANCE');
    if (attCrit) {
      setIncludeAttendance(true);
      setMinAttendanceValue(
        attCrit.minNumericValue !== undefined && attCrit.minNumericValue !== null
          ? String(attCrit.minNumericValue)
          : '',
      );
    } else {
      setIncludeAttendance(false);
      setMinAttendanceValue('');
    }

    setError('');
    setMessage(`Đang chỉnh sửa bản nháp chính sách ${p.code}.`);
  }

  async function runAction(work: () => Promise<unknown>, successText: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await work();
      setMessage(successText);
      load();
    } catch (e: any) {
      setError(humanizeCertificateError(e?.message));
    } finally {
      setBusy(false);
    }
  }

  function buildCriteriaPayload() {
    const criteria: any[] = [];
    if (includeGrade) {
      const parsedGrade = minGradeValue.trim() === '' ? NaN : Number(minGradeValue);
      const maxScale = gradeScale === 'SCORE_10' ? 10 : 100;
      if (!Number.isFinite(parsedGrade) || parsedGrade < 0 || parsedGrade > maxScale) {
        throw new Error(
          `Vui lòng nhập ngưỡng điểm đạt hợp lệ (0 - ${maxScale} theo thang ${gradeScale === 'SCORE_10' ? 'điểm 10' : '%'}). Hệ thống không tự đặt ngưỡng mặc định.`,
        );
      }

      let weightedComponents: Array<{ component: string; weightPercent: number }> | undefined;
      if (gradeComponent === 'WEIGHTED_TOTAL') {
        const wRows = [
          { component: 'REGULAR', weightPercent: Number(weightRegular || 0) },
          { component: 'MIDTERM', weightPercent: Number(weightMidterm || 0) },
          { component: 'FINAL', weightPercent: Number(weightFinal || 0) },
        ].filter((w) => w.weightPercent > 0);
        const total = wRows.reduce((s, w) => s + w.weightPercent, 0);
        if (wRows.length === 0 || Math.abs(total - 100) > 0.01) {
          throw new Error(
            `Tổng tỷ trọng điểm tổng kết phải bằng đúng 100% (hiện tại: ${total}%).`,
          );
        }
        weightedComponents = wRows;
      }

      criteria.push({
        criterionId: 'CRIT_W03_GRADE',
        domain: 'W03_GRADE',
        label: COMPONENT_LABELS[gradeComponent],
        required: true,
        component: gradeComponent,
        scale: gradeScale,
        minNumericValue: parsedGrade,
        ...(weightedComponents ? { weightedComponents } : {}),
      });
    }

    if (includeAttendance) {
      const parsedAtt = minAttendanceValue.trim() === '' ? NaN : Number(minAttendanceValue);
      if (!Number.isFinite(parsedAtt) || parsedAtt < 0 || parsedAtt > 100) {
        throw new Error(
          'Vui lòng nhập ngưỡng chuyên cần hợp lệ (0 - 100%). Hệ thống không tự đặt ngưỡng mặc định.',
        );
      }
      criteria.push({
        criterionId: 'CRIT_W06_ATTENDANCE',
        domain: 'W06_ATTENDANCE',
        label: 'Tỷ lệ chuyên cần buổi học',
        required: true,
        scale: 'PERCENT_100',
        minNumericValue: parsedAtt,
      });
    }

    criteria.push({
      criterionId: 'CRIT_W07_ENTITLEMENT',
      domain: 'W07_ENTITLEMENT',
      label: 'Hồ sơ ghi danh & học phí hợp lệ',
      required: true,
    });
    return criteria;
  }

  function suggestPolicyCode() {
    const selectedCls = (data?.classes ?? []).find((cl: any) => cl.id === classOfferingId);
    const selectedCourse = (data?.courses ?? []).find((c: any) => c.id === courseId);
    const baseToken = selectedCls?.code
      ? classCodeLabel(selectedCls.code).replace(/[^A-Z0-9-]/gi, '').toUpperCase()
      : selectedCourse?.level
        ? `TOEIC-${String(selectedCourse.level).toUpperCase()}`
        : 'TOEIC';
    const nextVersion = ((data?.policies ?? []).filter((p: any) => p.courseId === courseId).length || 0) + 1;
    setCode(`POL-${baseToken}-V${nextVersion}`);
  }

  function openPolicyPreview(policyId: string) {
    setPreviewLoadingId(policyId);
    setError('');
    void apiFetch<any>(`${base}/policies/${policyId}/preview`)
      .then((res) => {
        setPreviewData(res);
      })
      .catch((err: any) => {
        setError(humanizeCertificateError(err?.message));
      })
      .finally(() => {
        setPreviewLoadingId(null);
      });
  }

  function issueForEnrollmentRow(row: any) {
    const ev = row?.evaluation;
    const rev = row?.latestReview;
    if (!ev?.policy?.id) return;
    void runAction(async () => {
      let activeReviewId = rev?.decision === 'ELIGIBLE' ? rev.id : null;
      if (!activeReviewId) {
        const createdReview = await apiFetch<{ id: string }>(`${base}/reviews`, {
          method: 'POST',
          body: JSON.stringify({
            enrollmentId: row.enrollmentId,
            policyId: ev.policy.id,
            decision: 'ELIGIBLE',
            reason:
              'Xác nhận học viên đạt đầy đủ tiêu chuẩn điểm số, chuyên cần và hồ sơ ghi danh.',
          }),
        });
        activeReviewId = createdReview.id;
      }
      await apiFetch(`${base}/issue`, {
        method: 'POST',
        body: JSON.stringify({
          enrollmentId: row.enrollmentId,
          reviewId: activeReviewId,
          idempotencyKey: `issue-${row.enrollmentId}-${activeReviewId}`,
          reason:
            'Cấp chứng chỉ hoàn thành khóa học chính thức sau khi xác nhận học viên đạt đầy đủ tiêu chuẩn điểm số và chuyên cần.',
        }),
      });
      setSelectedEnrollment(undefined);
    }, `Đã xét duyệt và cấp chứng chỉ thành công cho ${row.learner.fullName}.`);
  }

  function savePolicyInternal(autoApprove: boolean) {
    let criteria: any[];
    try {
      criteria = buildCriteriaPayload();
    } catch (err: any) {
      setError(err?.message || 'Cấu hình tiêu chí chưa hợp lệ.');
      return;
    }

    if (!editingPolicyId && code.trim().length < 3) {
      setError('Vui lòng nhập mã chính sách tối thiểu 3 ký tự (hoặc bấm "Gợi ý mã" để điền nhanh).');
      return;
    }
    if (title.trim().length < 5) {
      setError('Vui lòng nhập tên chính sách rõ ràng (tối thiểu 5 ký tự).');
      return;
    }
    if (description.trim().length < 10) {
      setError('Vui lòng nhập mô tả điều kiện hoàn thành (tối thiểu 10 ký tự).');
      return;
    }
    if (reason.trim().length < 10) {
      setError('Vui lòng nhập lý do ban hành / cập nhật chính sách (tối thiểu 10 ký tự).');
      return;
    }
    if (!editingPolicyId && classOfferingId) {
      const chosenCls = (data?.classes ?? []).find((cl: any) => cl.id === classOfferingId);
      if (chosenCls && chosenCls.courseId !== courseId) {
        setError('Lớp học được chọn không thuộc chương trình đào tạo đang chọn.');
        return;
      }
    }

    if (editingPolicyId) {
      void runAction(
        async () => {
          await apiFetch(`${base}/policies/${editingPolicyId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              title: title.trim(),
              description: description.trim(),
              isTestPolicy,
              reason: reason.trim(),
              criteria,
            }),
          });
          if (autoApprove) {
            await apiFetch(`${base}/policies/${editingPolicyId}/review`, {
              method: 'POST',
              body: JSON.stringify({
                decision: 'APPROVED',
                reason:
                  reason.trim().length >= 10
                    ? reason.trim()
                    : 'Quản lý Học vụ Học viên ban hành và áp dụng chính sách hoàn thành khóa/lớp.',
              }),
            });
          }
          resetForm();
        },
        autoApprove
          ? 'Đã cập nhật và áp dụng ngay chính sách hoàn thành.'
          : 'Đã lưu cập nhật dự thảo chính sách.',
      );
      return;
    }

    void runAction(
      async () => {
        const created = await apiFetch<{ id?: string }>(`${base}/policies`, {
          method: 'POST',
          body: JSON.stringify({
            courseId,
            classOfferingId: classOfferingId || null,
            code: code.trim(),
            title: title.trim(),
            description: description.trim(),
            isTestPolicy,
            reason: reason.trim(),
            criteria,
          }),
        });
        if (autoApprove && created?.id) {
          await apiFetch(`${base}/policies/${created.id}/review`, {
            method: 'POST',
            body: JSON.stringify({
              decision: 'APPROVED',
              reason:
                reason.trim().length >= 10
                  ? reason.trim()
                  : 'Quản lý Học vụ Học viên ban hành và áp dụng chính sách hoàn thành khóa/lớp.',
            }),
          });
        }
        resetForm();
      },
      autoApprove
        ? 'Đã ban hành và áp dụng ngay chính sách hoàn thành khóa/lớp.'
        : 'Đã lưu dự thảo chính sách hoàn thành khóa/lớp.',
    );
  }

  function handleSavePolicy(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    savePolicyInternal(false);
  }

  const allEnrollments = data?.enrollments ?? [];
  const eligibleCount = allEnrollments.filter(
    (r: any) => r.evaluation?.status === 'ELIGIBLE_FOR_REVIEW' && !r.certificate,
  ).length;
  const issuedCount = allEnrollments.filter((r: any) => r.certificate?.state === 'ISSUED').length;
  const approvedPoliciesCount = (data?.policies ?? []).filter(
    (p: any) => p.state === 'APPROVED',
  ).length;

  const classesForSelectedCourse = (data?.classes ?? []).filter(
    (cl: any) => cl.courseId === courseId,
  );

  const filteredEnrollments = allEnrollments.filter((row: any) => {
    if (classFilter !== 'ALL' && row.classOffering?.id !== classFilter) return false;
    const cert = row.certificate;
    const ev = row.evaluation;
    const derivedStatus = cert
      ? cert.state === 'ISSUED'
        ? 'ISSUED'
        : 'REVOKED'
      : ev?.status ?? 'NO_POLICY';
    if (statusFilter !== 'ALL' && derivedStatus !== statusFilter) return false;
    const q = certSearch.trim().toLowerCase();
    if (!q) return true;
    const text = `${row.learner?.fullName ?? ''} ${row.learner?.email ?? ''} ${classCodeLabel(row.classOffering?.code ?? '')} ${row.classOffering?.name ?? ''} ${ev?.policy?.title ?? ''} ${ev?.policy?.code ?? ''}`.toLowerCase();
    return text.includes(q);
  });
  const activeTab = certTab ?? (allEnrollments.length > 0 ? 'enrollments' : 'policies');

  return (
    <main className="space-y-5">
      {/* Modern Academic Header Banner */}
      <header className="rounded-2xl border border-slate-200 bg-gradient-to-r from-[#f4f9f1] via-white to-[#fffaf5] p-6 shadow-2xs print:hidden">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#cde0c2] bg-[#e9f2e4] px-3 py-0.5 text-xs font-bold text-[#2f5d1e]">
              <Award size={14} aria-hidden="true" />
              Quản lý Học vụ Học viên · Xét tốt nghiệp &amp; Chứng chỉ
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              Chuẩn hoàn thành &amp; Cấp chứng chỉ khóa học
            </h1>
            <p className="max-w-2xl text-sm text-slate-600">
              Thiết lập ngưỡng điểm số và chuyên cần cho từng chương trình hoặc lớp học, đối chiếu tự động hồ sơ học viên và phát hành chứng chỉ xác thực trực tuyến.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setCertTab('policies');
                setShowPolicyForm(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 shadow-2xs transition hover:border-[#76a35e] hover:text-[#2f5d1e]"
            >
              <Plus size={15} aria-hidden="true" />
              Soạn chính sách mới
            </button>
            <Link
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#4d7439] px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-[#3d5e2d]"
              to="/certificates/lookup"
            >
              <ShieldCheck size={15} aria-hidden="true" />
              Cổng tra cứu mã chứng chỉ
            </Link>
          </div>
        </div>

        {/* 4 Interactive KPI Summary Cards */}
        {data && (
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => {
                setCertTab('enrollments');
                setStatusFilter('ALL');
              }}
              className="flex items-center gap-3 rounded-xl border border-slate-200/90 bg-white p-3.5 text-left transition hover:border-[#76a35e] hover:shadow-xs"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-700">
                <Users size={19} aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-500">Tổng hồ sơ học viên</p>
                <p className="text-xl font-extrabold text-slate-900">{allEnrollments.length}</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setCertTab('enrollments');
                setStatusFilter('ELIGIBLE_FOR_REVIEW');
              }}
              className="flex items-center gap-3 rounded-xl border border-[#cde0c2] bg-[#f6faf3] p-3.5 text-left transition hover:border-[#5f8b48] hover:shadow-xs"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e3f0dc] text-[#2f5d1e]">
                <CheckCircle2 size={19} aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-semibold text-[#2f5d1e]">Đủ điều kiện chờ cấp</p>
                <p className="text-xl font-extrabold text-[#1f4412]">{eligibleCount}</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setCertTab('enrollments');
                setStatusFilter('ISSUED');
              }}
              className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-left transition hover:border-emerald-400 hover:shadow-xs"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-800">
                <Award size={19} aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-semibold text-emerald-800">Chứng chỉ đã phát hành</p>
                <p className="text-xl font-extrabold text-emerald-950">{issuedCount}</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setCertTab('policies')}
              className="flex items-center gap-3 rounded-xl border border-slate-200/90 bg-white p-3.5 text-left transition hover:border-[#e66f2b] hover:shadow-xs"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-orange-50 text-[#e66f2b]">
                <FileCheck2 size={19} aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-500">Chính sách đang áp dụng</p>
                <p className="text-xl font-extrabold text-slate-900">
                  {approvedPoliciesCount}{' '}
                  <span className="text-xs font-medium text-slate-500">
                    / {data.policies?.length ?? 0} bản
                  </span>
                </p>
              </div>
            </button>
          </div>
        )}
      </header>

      {error && (
        <div className="space-y-4 print:hidden">
          <div
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert size={18} className="mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
              <p className="font-medium">{error}</p>
            </div>
            <button
              type="button"
              onClick={() => setError('')}
              className="rounded p-0.5 text-rose-600 hover:bg-rose-100"
              aria-label="Đóng thông báo lỗi"
            >
              <X size={15} />
            </button>
          </div>
          {!data && (
            <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2">
              <h2 className="font-bold">Tính năng chứng chỉ &amp; điều kiện hoàn thành chưa sẵn sàng</h2>
              <p className="text-xs leading-relaxed">
                Tài khoản hiện chưa được cấp quyền hoặc phân hệ xét hoàn thành chưa được bật trong phiên này.
              </p>
            </section>
          )}
          {!data && (fallbackPrograms.length > 0 || fallbackClasses.length > 0) && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h2 className="text-base font-bold text-[#e66f2b]">
                Chương trình &amp; lớp học hiện có ({fallbackPrograms.length} chương trình · {fallbackClasses.length} lớp)
              </h2>
              <div className="grid gap-3 md:grid-cols-2 text-xs">
                <ul className="space-y-1.5 rounded border border-slate-200 p-3">
                  <li className="font-bold text-slate-800">Chương trình đào tạo</li>
                  {fallbackPrograms.slice(0, 6).map((p) => (
                    <li key={p.id} className="text-slate-700">
                      {p.title} · {p.level}
                    </li>
                  ))}
                </ul>
                <ul className="space-y-1.5 rounded border border-slate-200 p-3">
                  <li className="font-bold text-slate-800">Lớp học áp dụng</li>
                  {fallbackClasses.slice(0, 6).map((cl) => (
                    <li key={cl.id} className="text-slate-700">
                      {cl.code} · {cl.name}
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          )}
        </div>
      )}

      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900 print:hidden"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 size={17} className="shrink-0 text-emerald-600" aria-hidden="true" />
            {message}
          </span>
          <button
            type="button"
            onClick={() => setMessage('')}
            className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100"
            aria-label="Đóng thông báo"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {printableCert && (
        <div
          aria-label="Bản in chứng chỉ nội bộ Smart English"
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 print:hidden">
            <span className="text-xs font-bold text-emerald-900">
              Bản xem trước chứng chỉ · Mã {printableCert.certificateCode}
            </span>
            <div className="flex items-center gap-2">
              <button type="button" className={button} onClick={() => window.print()}>
                In / Lưu PDF
              </button>
              <button
                type="button"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                onClick={() => setPrintableCert(undefined)}
              >
                Đóng bản xem
              </button>
            </div>
          </div>
          <PrintableCertificateSheet
            learnerName={printableCert.immutableSnapshot?.learner?.fullName ?? 'Học viên Smart English'}
            certificateCode={printableCert.certificateCode}
            courseTitle={printableCert.immutableSnapshot?.course?.title ?? 'Khóa học Smart English'}
            classLabel={
              printableCert.immutableSnapshot?.classOffering?.code
                ? `${classCodeLabel(printableCert.immutableSnapshot.classOffering.code)}${
                    printableCert.immutableSnapshot.classOffering.name
                      ? ` · ${printableCert.immutableSnapshot.classOffering.name}`
                      : ''
                  }`
                : printableCert.immutableSnapshot?.classOffering?.name
            }
            issuedAt={printableCert.issuedAt ?? ''}
            isTestPolicy={Boolean(printableCert.isTestPolicy)}
            reviewerName={printableCert.reviewerName}
            issuerName={printableCert.issuerName}
          />
        </div>
      )}

      {data && (
        <>
          {/* Clean Navigation Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-2xs print:hidden">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Phân khu chứng chỉ">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'enrollments'}
                onClick={() => setCertTab('enrollments')}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === 'enrollments'
                    ? 'bg-[#4d7439] text-white shadow-2xs'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <GraduationCap size={15} aria-hidden="true" />
                Xét duyệt &amp; Cấp chứng chỉ ({allEnrollments.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'policies'}
                onClick={() => setCertTab('policies')}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === 'policies'
                    ? 'bg-[#4d7439] text-white shadow-2xs'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <FileCheck2 size={15} aria-hidden="true" />
                Chính sách hoàn thành ({data.policies?.length ?? 0})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'audit'}
                onClick={() => setCertTab('audit')}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                  activeTab === 'audit'
                    ? 'bg-[#4d7439] text-white shadow-2xs'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Clock size={15} aria-hidden="true" />
                Tra cứu &amp; Nhật ký ({data.events?.length ?? 0})
              </button>
            </div>
          </div>

          {activeTab === 'policies' && (() => {
            const isPolicyFormOpen =
              showPolicyForm || Boolean(editingPolicyId) || (data.policies?.length ?? 0) === 0;
            return (
              <div className="space-y-5 print:hidden">
                {isPolicyFormOpen && (
                  <form
                    onSubmit={handleSavePolicy}
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4 sm:p-6"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
                      <div>
                        <h2 className="text-base font-extrabold text-slate-900 sm:text-lg">
                          {editingPolicyId
                            ? 'Chỉnh sửa bản nháp chính sách hoàn thành'
                            : 'Thiết lập chính sách điều kiện hoàn thành mới'}
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500">
                          Chọn chương trình đào tạo trước; danh sách lớp học sẽ tự động lọc đúng theo chương trình đó.
                        </p>
                      </div>
                      {((data.policies?.length ?? 0) > 0 || editingPolicyId) && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          onClick={resetForm}
                        >
                          <X size={14} aria-hidden="true" />
                          {editingPolicyId ? 'Hủy sửa bản nháp' : 'Đóng biểu mẫu'}
                        </button>
                      )}
                    </div>

                    <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="block text-xs font-semibold text-slate-700">
                        Chương trình đào tạo
                        <select
                          name="courseId"
                          value={courseId}
                          disabled={Boolean(editingPolicyId)}
                          onChange={(e) => {
                            setCourseId(e.target.value);
                            setClassOfferingId('');
                          }}
                          required
                          className={field}
                        >
                          {data.courses.map((c: any) => (
                            <option key={c.id} value={c.id}>
                              {c.title} ({c.level})
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block text-xs font-semibold text-slate-700">
                        Áp dụng lớp (thuộc chương trình)
                        <select
                          name="classOfferingId"
                          value={classOfferingId}
                          disabled={Boolean(editingPolicyId)}
                          onChange={(e) => setClassOfferingId(e.target.value)}
                          className={field}
                        >
                          <option value="">
                            Toàn chương trình ({classesForSelectedCourse.length} lớp)
                          </option>
                          {classesForSelectedCourse.map((cl: any) => (
                            <option key={cl.id} value={cl.id}>
                              {classCodeLabel(cl.code)} · {classLabel(cl.name, cl.code)}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="block text-xs font-semibold text-slate-700">
                        <div className="flex items-center justify-between gap-1">
                          <label htmlFor="cert-policy-code-input">Mã chính sách</label>
                          {!editingPolicyId && (
                            <button
                              type="button"
                              onClick={suggestPolicyCode}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#3f642c] hover:underline"
                            >
                              <Sparkles size={11} aria-hidden="true" />
                              Gợi ý mã
                            </button>
                          )}
                        </div>
                        <input
                          id="cert-policy-code-input"
                          name="code"
                          required
                          disabled={Boolean(editingPolicyId)}
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                          placeholder="VD: POL-CLASS-Q05-V1"
                          className={field}
                        />
                      </div>

                      <label className="block text-xs font-semibold text-slate-700">
                        Tên chính sách hiển thị
                        <input
                          name="title"
                          required
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder="VD: Chuẩn hoàn thành lớp TOEIC A2"
                          className={field}
                        />
                      </label>
                    </div>

                    <div className="grid gap-4 lg:grid-cols-2">
                      <fieldset className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                        <legend className="px-1.5 text-xs font-extrabold text-slate-800">
                          1. Tiêu chí điểm học tập
                        </legend>
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <input
                            type="checkbox"
                            checked={includeGrade}
                            onChange={(e) => setIncludeGrade(e.target.checked)}
                          />
                          Bắt buộc đạt ngưỡng điểm học tập tối thiểu
                        </label>
                        {includeGrade && (
                          <div className="grid gap-2.5 sm:grid-cols-3">
                            <label className="block text-xs font-semibold text-slate-700 sm:col-span-2">
                              Thành phần điểm xét duyệt
                              <select
                                name="gradeComponent"
                                value={gradeComponent}
                                onChange={(e) => setGradeComponent(e.target.value as GradeComponent)}
                                className={field}
                              >
                                {Object.entries(COMPONENT_LABELS).map(([k, lbl]) => (
                                  <option key={k} value={k}>
                                    {lbl}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="block text-xs font-semibold text-slate-700">
                              Thang điểm
                              <select
                                name="gradeScale"
                                value={gradeScale}
                                onChange={(e) => setGradeScale(e.target.value as ScoreScale)}
                                className={field}
                              >
                                <option value="PERCENT_100">Phần trăm (0–100%)</option>
                                <option value="SCORE_10">Thang 10 (0–10)</option>
                              </select>
                            </label>
                            <label className="block text-xs font-semibold text-slate-700 sm:col-span-3">
                              Ngưỡng điểm đạt ({gradeScale === 'SCORE_10' ? '0 - 10' : '0 - 100%'})
                              <input
                                name="minGrade"
                                type="number"
                                step="0.1"
                                min={0}
                                max={gradeScale === 'SCORE_10' ? 10 : 100}
                                value={minGradeValue}
                                onChange={(e) => setMinGradeValue(e.target.value)}
                                placeholder={
                                  gradeScale === 'SCORE_10'
                                    ? 'Nhập ngưỡng (VD: 6.5)'
                                    : 'Nhập ngưỡng (VD: 65)'
                                }
                                className={field}
                              />
                            </label>
                            {gradeComponent === 'WEIGHTED_TOTAL' && (
                              <div className="sm:col-span-3 grid gap-2 sm:grid-cols-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3">
                                <label className="block text-xs font-semibold text-slate-700">
                                  Thường kỳ (%)
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={weightRegular}
                                    onChange={(e) => setWeightRegular(e.target.value)}
                                    placeholder="VD: 30"
                                    className={field}
                                  />
                                </label>
                                <label className="block text-xs font-semibold text-slate-700">
                                  Giữa kỳ (%)
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={weightMidterm}
                                    onChange={(e) => setWeightMidterm(e.target.value)}
                                    placeholder="VD: 30"
                                    className={field}
                                  />
                                </label>
                                <label className="block text-xs font-semibold text-slate-700">
                                  Cuối kỳ (%)
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={weightFinal}
                                    onChange={(e) => setWeightFinal(e.target.value)}
                                    placeholder="VD: 40"
                                    className={field}
                                  />
                                </label>
                              </div>
                            )}
                          </div>
                        )}
                      </fieldset>

                      <fieldset className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                        <legend className="px-1.5 text-xs font-extrabold text-slate-800">
                          2. Tiêu chí chuyên cần &amp; Hồ sơ
                        </legend>
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <input
                            type="checkbox"
                            checked={includeAttendance}
                            onChange={(e) => setIncludeAttendance(e.target.checked)}
                          />
                          Bắt buộc đạt tỷ lệ tham gia buổi học tối thiểu (%)
                        </label>
                        {includeAttendance && (
                          <label className="block text-xs font-semibold text-slate-700">
                            Chuyên cần tối thiểu (0 - 100%)
                            <input
                              name="minAttendance"
                              type="number"
                              step="0.1"
                              min={0}
                              max={100}
                              value={minAttendanceValue}
                              onChange={(e) => setMinAttendanceValue(e.target.value)}
                              placeholder="Nhập ngưỡng chuyên cần (VD: 70)"
                              className={field}
                            />
                          </label>
                        )}
                        <p className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-[11px] text-slate-600">
                          Hệ thống luôn kiểm tra tự động điều kiện <strong>Hồ sơ ghi danh &amp; hoàn thành nghĩa vụ học phí</strong> trước khi cho phép cấp chứng chỉ.
                        </p>
                      </fieldset>
                    </div>

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Mô tả tóm tắt điều kiện (tối thiểu 10 ký tự)
                        <input
                          name="description"
                          required
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Mô tả điều kiện hoàn thành khóa học (điểm, chuyên cần và ghi danh hợp lệ)."
                          className={field}
                        />
                      </label>

                      <label className="block text-xs font-semibold text-slate-700">
                        Căn cứ / Lý do ban hành (tối thiểu 10 ký tự)
                        <input
                          name="reason"
                          required
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                          placeholder="Tối thiểu 10 ký tự (VD: Thiết lập chuẩn hoàn thành theo điểm và chuyên cần)"
                          className={field}
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-600">
                        <input
                          name="isTestPolicy"
                          type="checkbox"
                          checked={isTestPolicy}
                          onChange={(e) => setIsTestPolicy(e.target.checked)}
                        />
                        Đánh dấu là chính sách thử nghiệm nội bộ (gắn nhãn mẫu thử khi cấp chứng chỉ)
                      </label>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="submit"
                          disabled={busy}
                          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                        >
                          {editingPolicyId ? 'Lưu cập nhật dự thảo' : 'Tạo dự thảo chính sách'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => savePolicyInternal(true)}
                          className="rounded-xl bg-[#4d7439] px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-[#3d5e2d] disabled:opacity-50"
                        >
                          Ban hành &amp; Áp dụng ngay
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-extrabold text-slate-900">
                        Danh mục chính sách điều kiện hoàn thành ({data.policies.length})
                      </h2>
                      <p className="text-xs text-slate-600">
                        Bấm <strong>&ldquo;Xem thử&rdquo;</strong> để mở bảng đối chiếu thử kết quả học viên ngay lập tức trước hoặc sau khi áp dụng.
                      </p>
                    </div>
                    {!isPolicyFormOpen && (
                      <button
                        type="button"
                        onClick={() => setShowPolicyForm(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#4d7439] px-4 py-2 text-xs font-bold text-white shadow-2xs hover:bg-[#3d5e2d]"
                      >
                        + Tạo chính sách mới
                      </button>
                    )}
                  </div>

                  {data.policies.length === 0 ? (
                    <p className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
                      Chưa có chính sách hoàn thành nào được tạo.
                    </p>
                  ) : (
                    <div className="data-table-container">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>Chính sách</th>
                            <th>Phạm vi áp dụng</th>
                            <th>Ngưỡng đạt yêu cầu</th>
                            <th>Trạng thái</th>
                            <th className="text-right">Thao tác</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {data.policies.map((p: any) => (
                            <tr key={p.id} className="align-middle hover:bg-slate-50/70">
                              <td className="px-4 py-3.5">
                                <p className="font-bold text-slate-900">
                                  {cleanPolicyLabel(p.title)}
                                </p>
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  Mã: <span className="font-mono">{p.code}</span> · Phiên bản {p.version}
                                  {p.isTestPolicy ? ' · Bản thử nghiệm' : ''}
                                </p>
                              </td>
                              <td className="px-4 py-3.5">
                                <p className="font-semibold text-slate-800">{p.courseTitle}</p>
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  {p.classCode
                                    ? `Lớp: ${classCodeLabel(p.classCode)}`
                                    : 'Áp dụng toàn chương trình'}
                                </p>
                              </td>
                              <td className="px-4 py-3.5">
                                <div className="flex flex-wrap gap-1.5">
                                  {(p.criteria ?? []).map((c: any) => (
                                    <span
                                      key={c.criterionId}
                                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                                    >
                                      {c.domain === 'W07_ENTITLEMENT'
                                        ? 'Ghi danh & Học phí'
                                        : `${c.domain === 'W06_ATTENDANCE' ? 'Chuyên cần' : 'Điểm'} ≥ ${formatMetric(c.minNumericValue, c.scale, c.domain)}`}
                                    </span>
                                  ))}
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-4 py-3.5">
                                <span
                                  className={
                                    p.state === 'APPROVED'
                                      ? 'badge-published'
                                      : p.state === 'REJECTED'
                                        ? 'badge-rejected'
                                        : 'badge-pending'
                                  }
                                >
                                  {POLICY_STATE_LABELS[p.state] ?? p.state}
                                </span>
                                <p className="mt-1 text-[11px] text-slate-500">
                                  {p.reviewerName
                                    ? `Duyệt: ${cleanSignatoryName(p.reviewerName)}`
                                    : `Soạn: ${cleanSignatoryName(p.makerName)}`}
                                </p>
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <div className="flex flex-wrap justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy || previewLoadingId === p.id}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-[#76a35e] hover:bg-[#f6faf3] hover:text-[#2f5d1e] disabled:opacity-50"
                                    onClick={() => openPolicyPreview(p.id)}
                                  >
                                    <Eye size={13} aria-hidden="true" />
                                    {previewLoadingId === p.id ? 'Đang tải…' : 'Xem thử'}
                                  </button>
                                  {p.state === 'DRAFT' && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                                        onClick={() => startEditDraft(p)}
                                      >
                                        Sửa
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        className="rounded-lg bg-[#5f8b48] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4c7238]"
                                        onClick={() =>
                                          void runAction(
                                            () =>
                                              apiFetch(`${base}/policies/${p.id}/review`, {
                                                method: 'POST',
                                                body: JSON.stringify({
                                                  decision: 'APPROVED',
                                                  reason:
                                                    'Quản lý Học vụ Học viên phê duyệt chính sách hoàn thành sau khi đối chiếu tiêu chí thực tế.',
                                                }),
                                              }),
                                            `Đã phê duyệt và kích hoạt chính sách ${cleanPolicyLabel(p.title)}.`,
                                          )
                                        }
                                      >
                                        Phê duyệt
                                      </button>
                                      <button
                                        type="button"
                                        disabled={busy}
                                        className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                                        onClick={() =>
                                          void runAction(
                                            () =>
                                              apiFetch(`${base}/policies/${p.id}/review`, {
                                                method: 'POST',
                                                body: JSON.stringify({
                                                  decision: 'REJECTED',
                                                  reason:
                                                    'Từ chối dự thảo chính sách do cần điều chỉnh lại tiêu chí hoặc tỷ trọng.',
                                                }),
                                              }),
                                            `Đã từ chối dự thảo ${cleanPolicyLabel(p.title)}.`,
                                          )
                                        }
                                      >
                                        Từ chối
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            );
          })()}

          {/* Modal Xem thử áp dụng chính sách (hiển thị ngay lập tức ở trung tâm màn hình) */}
          {previewData && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Xem thử áp dụng chính sách"
              className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs print:hidden"
              onClick={() => setPreviewData(undefined)}
            >
              <section
                className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-[#f4f9f1] to-white px-6 py-4">
                  <div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#e9f2e4] px-2.5 py-0.5 text-[11px] font-bold text-[#2f5d1e]">
                      Kết quả đối chiếu thử chính sách
                    </span>
                    <h3 className="mt-1 text-lg font-extrabold text-slate-900">
                      {cleanPolicyLabel(previewData.policy?.title || previewData.policy?.code)}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Mã chính sách: <span className="font-mono">{previewData.policy?.code}</span> · Trạng thái:{' '}
                      {POLICY_STATE_LABELS[previewData.policy?.state] ?? previewData.policy?.state}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Đóng xem thử"
                    onClick={() => setPreviewData(undefined)}
                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                  >
                    <X size={17} />
                  </button>
                </div>

                <div className="space-y-4 p-6">
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                      <p className="text-[11px] font-bold text-emerald-800">Đủ điều kiện</p>
                      <p className="mt-1 text-2xl font-extrabold text-emerald-950">
                        {previewData.summaryCounts?.ELIGIBLE_FOR_REVIEW ?? 0}
                      </p>
                    </div>
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                      <p className="text-[11px] font-bold text-amber-800">Đang tích lũy dữ liệu</p>
                      <p className="mt-1 text-2xl font-extrabold text-amber-950">
                        {previewData.summaryCounts?.PENDING_EVIDENCE ?? 0}
                      </p>
                    </div>
                    <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                      <p className="text-[11px] font-bold text-rose-800">Chưa đạt ngưỡng</p>
                      <p className="mt-1 text-2xl font-extrabold text-rose-950">
                        {previewData.summaryCounts?.NOT_ELIGIBLE ?? 0}
                      </p>
                    </div>
                  </div>

                  {(previewData.enrollments ?? []).length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-600">
                      Chương trình hoặc lớp học thuộc phạm vi chính sách này hiện chưa có học viên ghi danh để đối chiếu thử.
                    </div>
                  ) : (
                    <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                      {previewData.enrollments.map((pe: any) => {
                        const statusMeta = friendlyEnrollmentStatus(null, { status: pe.status });
                        const gVal = pe.evidenceSummary?.w03?.avgGradePercent;
                        const aVal = pe.evidenceSummary?.w06?.attendanceRatePercent;
                        return (
                          <div
                            key={pe.enrollmentId}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-slate-50/70"
                          >
                            <div>
                              <p className="font-bold text-slate-900">
                                {pe.learner?.fullName}{' '}
                                <span className="font-normal text-slate-500">
                                  · {classCodeLabel(pe.classOffering?.code ?? '')}
                                </span>
                              </p>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                Điểm TB: <strong>{gVal !== null && gVal !== undefined ? `${gVal}%` : 'Chưa có'}</strong>
                                {' · '}
                                Chuyên cần: <strong>{aVal !== null && aVal !== undefined ? `${aVal}%` : 'Chưa có'}</strong>
                              </p>
                              {pe.missingEvidence?.length > 0 && (
                                <p className="mt-0.5 text-[11px] text-amber-800">
                                  {cleanPolicyLabel(pe.missingEvidence[0])}
                                </p>
                              )}
                            </div>
                            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${statusMeta.cls}`}>
                              {statusMeta.text}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
                    {previewData.policy?.classOfferingId && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetCls = previewData.policy.classOfferingId;
                          setPreviewData(undefined);
                          setClassFilter(targetCls);
                          setStatusFilter('ALL');
                          setCertTab('enrollments');
                        }}
                        className="rounded-xl bg-[#4d7439] px-4 py-2 text-xs font-bold text-white hover:bg-[#3d5e2d]"
                      >
                        Mở danh sách xét duyệt lớp này →
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewData(undefined)}
                      className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Đóng xem thử
                    </button>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'enrollments' && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4 print:hidden sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">
                    Danh sách xét hoàn thành &amp; Cấp chứng chỉ ({filteredEnrollments.length}/{allEnrollments.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Bấm vào từng học viên để kiểm tra chi tiết bảng đối chiếu tiêu chí hoặc cấp chứng chỉ trực tiếp khi đủ điều kiện.
                  </p>
                </div>

                {/* Search & Class Filter */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search
                      size={14}
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      type="search"
                      placeholder="Tìm tên học viên hoặc mã lớp…"
                      value={certSearch}
                      onChange={(e) => setCertSearch(e.target.value)}
                      className="w-56 rounded-xl border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs focus:border-[#5f8b48] focus:outline-none"
                    />
                  </div>
                  <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-1 text-xs">
                    <Filter size={13} className="text-slate-400" aria-hidden="true" />
                    <select
                      aria-label="Lọc theo lớp"
                      value={classFilter}
                      onChange={(e) => setClassFilter(e.target.value)}
                      className="bg-transparent font-medium text-slate-700 focus:outline-none"
                    >
                      <option value="ALL">Tất cả các lớp ({allEnrollments.length})</option>
                      {data.classes.map((cl: any) => (
                        <option key={cl.id} value={cl.id}>
                          {classCodeLabel(cl.code)} · {classLabel(cl.name, cl.code)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Quick Status Filter Pills */}
              <div className="flex flex-wrap gap-1.5 border-b border-slate-100 pb-3">
                {[
                  { key: 'ALL', label: `Tất cả (${allEnrollments.length})` },
                  { key: 'ELIGIBLE_FOR_REVIEW', label: `Đủ điều kiện cấp (${eligibleCount})` },
                  { key: 'ISSUED', label: `Đã cấp chứng chỉ (${issuedCount})` },
                  { key: 'PENDING_EVIDENCE', label: 'Đang tích lũy dữ liệu' },
                  { key: 'NOT_ELIGIBLE', label: 'Chưa đạt ngưỡng' },
                  { key: 'REVOKED', label: 'Đã thu hồi' },
                ].map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setStatusFilter(pill.key)}
                    className={`rounded-full px-3 py-1 text-xs font-bold transition ${
                      statusFilter === pill.key
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              {filteredEnrollments.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-600">
                  Không có hồ sơ học viên nào khớp với bộ lọc hiện tại.
                </div>
              ) : (
                <div className="data-table-container">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Học viên</th>
                        <th>Lớp &amp; Khóa học</th>
                        <th>Kết quả tích lũy</th>
                        <th>Trạng thái xét duyệt</th>
                        <th className="text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredEnrollments.map((row: any) => {
                        const ev = row.evaluation;
                        const cert = row.certificate;
                        const compact = summarizeCriteriaCompact(ev?.evaluation?.criteria);
                        const statusInfo = friendlyEnrollmentStatus(cert, ev);

                        return (
                          <tr key={row.enrollmentId} className="align-middle hover:bg-slate-50/80">
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-2.5">
                                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#e9f2e4] text-xs font-extrabold text-[#2f5d1e]">
                                  {learnerInitials(row.learner.fullName)}
                                </span>
                                <div>
                                  <p className="font-bold text-slate-900">{row.learner.fullName}</p>
                                  <p className="text-[11px] text-slate-500">
                                    {formatLearnerSub(row.learner.email)}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3.5 text-xs">
                              <span className="inline-block rounded bg-slate-100 px-2 py-0.5 font-bold text-slate-800">
                                {classCodeLabel(row.classOffering.code)}
                              </span>
                              <p
                                className="mt-1 max-w-[250px] truncate text-slate-500"
                                title={classLabel(row.classOffering.name, row.classOffering.code)}
                              >
                                {classLabel(row.classOffering.name, row.classOffering.code)}
                              </p>
                            </td>
                            <td className="px-4 py-3.5 text-xs">
                              {compact ? (
                                <div className="space-y-1">
                                  {cert?.state === 'ISSUED' &&
                                  compact.badge.text.startsWith('Thiếu dữ liệu') ? (
                                    <span className="inline-block rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                                      Đã xác nhận đạt khi cấp
                                    </span>
                                  ) : (
                                    <span
                                      className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${compact.badge.cls}`}
                                    >
                                      {compact.badge.text}
                                    </span>
                                  )}
                                  {compact.metrics && (
                                    <p className="text-[11px] font-medium text-slate-600">
                                      {compact.metrics}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">Chưa gắn chính sách</span>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3.5">
                              <span
                                className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${statusInfo.cls}`}
                              >
                                {statusInfo.text}
                              </span>
                              {cert && (
                                <p className="mt-1 font-mono text-[11px] font-semibold text-slate-500">
                                  {cert.certificateCode}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <div className="flex flex-wrap justify-end gap-1.5">
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                                  onClick={() => setSelectedEnrollment(row)}
                                >
                                  <Eye size={13} aria-hidden="true" />
                                  Chi tiết
                                </button>
                                {ev?.policy?.id && ev?.status === 'ELIGIBLE_FOR_REVIEW' && !cert && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[#4d7439] px-3 py-1.5 text-xs font-bold text-white shadow-2xs transition hover:bg-[#3d5e2d] disabled:opacity-50"
                                    onClick={() => issueForEnrollmentRow(row)}
                                  >
                                    <Award size={13} aria-hidden="true" />
                                    Cấp chứng chỉ
                                  </button>
                                )}
                                {cert?.state === 'ISSUED' && (
                                  <button
                                    type="button"
                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-900 transition hover:bg-emerald-100"
                                    onClick={() => setPrintableCert(cert)}
                                  >
                                    <Printer size={13} aria-hidden="true" />
                                    Xem &amp; In
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Redesigned Learner Completion Dossier Modal */}
          {activeTab === 'enrollments' && selectedEnrollment && (() => {
            const modalCert = selectedEnrollment.certificate;
            const modalEv = selectedEnrollment.evaluation;
            const modalStatus = friendlyEnrollmentStatus(modalCert, modalEv);
            const criteriaRows = modalEv?.evaluation?.criteria ?? [];
            return (
              <div
                role="dialog"
                aria-modal="true"
                aria-label={`Hồ sơ hoàn thành: ${selectedEnrollment.learner.fullName}`}
                className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs print:hidden"
                onClick={() => setSelectedEnrollment(undefined)}
              >
                <section
                  className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Modal Header Banner */}
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 bg-gradient-to-r from-[#f4f9f1] via-white to-slate-50 px-6 py-4">
                    <div className="flex items-center gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[#4d7439] text-sm font-extrabold text-white shadow-xs">
                        {learnerInitials(selectedEnrollment.learner.fullName)}
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-extrabold text-slate-900">
                            {selectedEnrollment.learner.fullName}
                          </h3>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${modalStatus.cls}`}
                          >
                            {modalStatus.text}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-slate-600">
                          Lớp <strong>{classCodeLabel(selectedEnrollment.classOffering?.code ?? '')}</strong>
                          {' · '}
                          {learnerCourseLabel(selectedEnrollment.course?.title ?? '')}
                        </p>
                        {modalEv?.policy && (
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            Áp dụng theo: <strong>{cleanPolicyLabel(modalEv.policy.title || modalEv.policy.code)}</strong>
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="Đóng hộp thoại hồ sơ"
                      onClick={() => setSelectedEnrollment(undefined)}
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                    >
                      <X size={17} />
                    </button>
                  </div>

                  {/* Modal Body */}
                  <div className="space-y-4 p-6 text-sm">
                    {modalEv?.missingEvidence?.length > 0 && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs text-amber-950 space-y-1">
                        <p className="font-bold">Lưu ý điều kiện cần bổ sung:</p>
                        {modalEv.missingEvidence.map((m: string, idx: number) => (
                          <p key={idx}>• {cleanPolicyLabel(m)}</p>
                        ))}
                      </div>
                    )}

                    {criteriaRows.length > 0 ? (
                      <div className="grid gap-3 sm:grid-cols-3 text-xs">
                        {criteriaRows.map((c: any) => {
                          const b = criterionBadge(c.status);
                          const pct =
                            c.observedNumericValue !== null && c.observedNumericValue !== undefined
                              ? Math.min(
                                  100,
                                  Math.max(
                                    0,
                                    c.scale === 'SCORE_10'
                                      ? Number(c.observedNumericValue) * 10
                                      : Number(c.observedNumericValue),
                                  ),
                                )
                              : null;
                          return (
                            <div
                              key={c.criterionId}
                              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3"
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-start justify-between gap-2">
                                  <strong className="leading-snug text-slate-900">
                                    {cleanPolicyLabel(c.label ?? c.criterionId)}
                                  </strong>
                                  <span
                                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${b.cls}`}
                                  >
                                    {b.text}
                                  </span>
                                </div>
                                {c.minNumericValue !== null && c.minNumericValue !== undefined ? (
                                  <p className="text-slate-600">
                                    Thực tế:{' '}
                                    <strong className="text-slate-900">
                                      {formatMetric(c.observedNumericValue, c.scale, c.domain)}
                                    </strong>
                                    <br />
                                    Ngưỡng đạt:{' '}
                                    <strong>{formatMetric(c.minNumericValue, c.scale, c.domain)}</strong>
                                  </p>
                                ) : (
                                  <p className="text-slate-500">
                                    Đã đối chiếu trạng thái ghi danh &amp; hoàn tất học phí khóa học.
                                  </p>
                                )}
                              </div>
                              {pct !== null && (
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                                  <div
                                    className={`h-full rounded-full ${
                                      c.status === 'SATISFIED' ? 'bg-[#5f8b48]' : 'bg-rose-500'
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                        Lớp học này chưa được gắn chính sách điều kiện hoàn thành. Hãy chuyển sang tab{' '}
                        <strong>&ldquo;Chính sách hoàn thành&rdquo;</strong> để thiết lập.
                      </p>
                    )}

                    {modalCert?.state === 'ISSUED' && (
                      <div className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50/40 p-4">
                        <p className="text-xs font-bold text-rose-900">
                          Thu hồi chứng chỉ đã phát hành ({modalCert.certificateCode})
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            placeholder="Nhập lý do thu hồi chứng chỉ (tối thiểu 10 ký tự)…"
                            value={revokeReasons[modalCert.id] ?? ''}
                            onChange={(e) =>
                              setRevokeReasons((prev) => ({
                                ...prev,
                                [modalCert.id]: e.target.value,
                              }))
                            }
                            className="min-w-[240px] flex-1 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50"
                            onClick={() =>
                              void runAction(
                                async () => {
                                  await apiFetch(`${base}/${modalCert.id}/revoke`, {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      reason:
                                        (revokeReasons[modalCert.id] ?? '').trim() ||
                                        'Thu hồi chứng chỉ theo quyết định rà soát học vụ của trung tâm.',
                                    }),
                                  });
                                  setSelectedEnrollment(undefined);
                                },
                                `Đã thu hồi chứng chỉ ${modalCert.certificateCode}.`,
                              )
                            }
                          >
                            Xác nhận thu hồi
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Modal Footer Actions */}
                    <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
                      {modalCert?.state === 'ISSUED' && (
                        <button
                          type="button"
                          onClick={() => {
                            setPrintableCert(modalCert);
                            setSelectedEnrollment(undefined);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600 bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
                        >
                          <Printer size={14} aria-hidden="true" />
                          Xem &amp; In mẫu chứng chỉ
                        </button>
                      )}
                      {modalEv?.policy?.id && modalEv?.status === 'ELIGIBLE_FOR_REVIEW' && !modalCert && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => issueForEnrollmentRow(selectedEnrollment)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#4d7439] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#3d5e2d] disabled:opacity-50"
                        >
                          <Award size={14} aria-hidden="true" />
                          Cấp chứng chỉ hoàn thành
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedEnrollment(undefined)}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                      >
                        Đóng
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            );
          })()}

          {activeTab === 'audit' && data.events?.length > 0 && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3 print:hidden sm:p-6">
              <h2 className="text-lg font-extrabold text-slate-900">
                Nhật ký hoạt động chính sách &amp; chứng chỉ ({data.events.length})
              </h2>
              <div className="data-table-container max-h-96 overflow-y-auto">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Loại sự kiện</th>
                      <th>Người thực hiện</th>
                      <th>Nội dung / Lý do</th>
                      <th>Thời gian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {data.events.slice(0, 30).map((ev: any) => (
                      <tr key={ev.id}>
                        <td className="whitespace-nowrap px-4 py-2.5 font-semibold text-slate-900">
                          {CERT_EVENT_LABELS[ev.kind] ?? ev.kind}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">
                          {cleanSignatoryName(ev.actorName) || 'Hệ thống'}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{humanizeCertReason(ev.reason, ev.kind)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">
                          {ev.createdAt ? new Date(ev.createdAt).toLocaleString('vi-VN') : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {(!data || activeTab === 'audit') && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3 print:hidden sm:p-6">
          <h2 className="text-lg font-extrabold text-slate-900">
            Tra cứu &amp; Xác minh mã chứng chỉ
          </h2>
          <form
            className="flex flex-wrap gap-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!lookupCode.trim()) return;
              void apiFetch<any>(`${base}/lookup/${encodeURIComponent(lookupCode.trim())}`)
                .then((res) => {
                  setLookupResult(res);
                  setError('');
                })
                .catch(() => {
                  setLookupResult(undefined);
                  setError('Không tìm thấy mã chứng chỉ tương ứng.');
                });
            }}
          >
            <input
              aria-label="Mã chứng chỉ cần tra cứu"
              placeholder="Nhập mã chứng chỉ (VD: SE-CERT-2026-...)"
              value={lookupCode}
              onChange={(e) => setLookupCode(e.target.value)}
              className={field + ' max-w-md'}
            />
            <button className={button}>Tra cứu chứng chỉ</button>
          </form>
          {lookupResult && (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm space-y-1.5">
              <p className="font-bold text-slate-900">
                Mã chứng chỉ: {lookupResult.certificateCode} · Trạng thái:{' '}
                {lookupResult.state === 'ISSUED'
                  ? 'Đã phát hành'
                  : lookupResult.state === 'REVOKED'
                    ? 'Đã thu hồi'
                    : lookupResult.state}
                {lookupResult.isTestPolicy ? ' · Chứng chỉ thử nghiệm' : ''}
              </p>
              <p className="text-xs text-slate-600">
                Học viên: <strong>{lookupResult.immutableSnapshot?.learner?.fullName}</strong> · Lớp:{' '}
                <strong>
                  {displayCertClassCode(lookupResult.immutableSnapshot?.classOffering?.code)}
                </strong>{' '}
                · Chương trình:{' '}
                <strong>
                  {learnerCourseLabel(lookupResult.immutableSnapshot?.course?.title ?? '')}
                </strong>
              </p>
              {lookupResult.revokeReason && (
                <p className="text-xs font-semibold text-rose-800">
                  Lý do thu hồi: {humanizeCertReason(lookupResult.revokeReason, 'CERTIFICATE_REVOKED')}
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

export function CertificateLookupPage() {
  const { user } = useAuth();
  const [params, setSearchParams] = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [result, setResult] = useState<any>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [showSheetPreview, setShowSheetPreview] = useState(false);

  const runLookup = useCallback(async (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed) return;
    setLoading(true);
    setError('');
    setShowSheetPreview(false);
    try {
      const r = await apiFetch<any>(`${base}/lookup/${encodeURIComponent(trimmed)}`);
      setResult(r);
    } catch {
      setResult(undefined);
      setError(
        'Không tìm thấy chứng chỉ khớp với mã xác minh đã nhập. Vui lòng kiểm tra lại đúng định dạng mã (ví dụ: SE-CERT-2026-...) trên giấy chứng nhận.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = params.get('code');
    if (initial) {
      setCode(initial);
      void runLookup(initial);
    }
  }, [params, runLookup]);

  const snap = result?.immutableSnapshot;
  const rawClassCode = snap?.classOffering?.code ?? '';
  const rawClassName = snap?.classOffering?.name ?? '';
  const rawCourseTitle = snap?.course?.title ?? 'Khóa học Smart English';
  const cleanCourseTitle = learnerCourseLabel(rawCourseTitle);
  const cleanClassCode = displayCertClassCode(rawClassCode);
  const cleanClassName = rawClassName
    ? learnerClassLabel(rawClassName, rawClassCode, rawCourseTitle)
    : '';
  const fullClassDisplay =
    cleanClassCode && cleanClassName && cleanClassName !== cleanClassCode
      ? `${cleanClassCode} · ${cleanClassName}`
      : cleanClassCode || cleanClassName || 'Lớp đào tạo chính khóa';

  const avgGrade = snap?.evidenceSummary?.w03?.avgGradePercent ?? null;
  const attendanceRate = snap?.evidenceSummary?.w06?.attendanceRatePercent ?? null;
  const criteriaList: any[] = Array.isArray(snap?.evaluation?.criteria)
    ? snap.evaluation.criteria
    : [];
  const isIssued = result?.state === 'ISSUED';
  const isRevoked = result?.state === 'REVOKED';

  const backLink =
    user?.role === 'ACADEMIC_MANAGER'
      ? { to: '/workspace/certificates', label: '← Quay lại Quản lý Chứng chỉ' }
      : user?.role === 'STUDENT'
        ? { to: '/completion', label: '← Quay lại Tiến độ & Chứng chỉ' }
        : { to: '/', label: '← Về trang chủ Smart English' };

  const copyVerificationCode = () => {
    if (!result?.certificateCode || !navigator.clipboard) return;
    void navigator.clipboard.writeText(result.certificateCode).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <main className="workspace-page mx-auto max-w-5xl space-y-6 py-6">
      {/* Header Card */}
      <header className="rounded-2xl border border-slate-200 bg-gradient-to-r from-[#f4f9f1] via-white to-[#fffaf5] p-6 shadow-2xs print:hidden">
        <Link
          to={backLink.to}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2f5d1e] hover:text-[#14532d] hover:underline"
        >
          {backLink.label}
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <p className="inline-flex items-center gap-1.5 rounded-full border border-[#cde0c2] bg-[#e9f2e4] px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#14532d]">
              <ShieldCheck size={13} aria-hidden="true" />
              Cổng Xác Thực Chứng Chỉ Đào Tạo · Smart English Center
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              Tra cứu &amp; Xác minh chứng chỉ hoàn thành khóa học
            </h1>
            <p className="max-w-2xl text-sm text-slate-600">
              Tra cứu trực tuyến thông tin người học, khóa đào tạo, kết quả tốt nghiệp và tình trạng hiệu lực của giấy chứng nhận do Trung tâm Anh ngữ Smart English cấp.
            </p>
          </div>
        </div>
      </header>

      {/* Search Form */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs print:hidden">
        <form
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = code.trim();
            if (!trimmed) return;
            setSearchParams({ code: trimmed }, { replace: true });
            void runLookup(trimmed);
          }}
        >
          <label className="block flex-1 text-sm font-semibold text-slate-800">
            Mã xác minh trên giấy chứng nhận
            <div className="relative mt-1.5">
              <Search
                size={16}
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-slate-400"
              />
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Nhập mã chứng chỉ (VD: SE-CERT-2026-5F1ACC08)"
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-4 pl-10 font-mono text-sm text-slate-900 focus:border-[#4d7439] focus:outline-none"
              />
            </div>
          </label>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#4d7439] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#3d5e2d] disabled:opacity-60"
          >
            <Search size={15} aria-hidden="true" />
            {loading ? 'Đang kiểm tra…' : 'Tra cứu xác thực'}
          </button>
        </form>
      </section>

      {error && (
        <section
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-950 print:hidden"
        >
          <ShieldAlert size={20} className="mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-bold">Không tìm thấy hồ sơ chứng chỉ</p>
            <p className="text-xs leading-relaxed text-rose-800">{error}</p>
          </div>
        </section>
      )}

      {result && (
        <div className="space-y-5">
          {/* Official Verification Dossier Card */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm print:hidden">
            {/* Status Banner */}
            <div
              className={
                'flex flex-wrap items-center justify-between gap-4 border-b px-6 py-4 ' +
                (isIssued
                  ? 'border-emerald-200 bg-gradient-to-r from-emerald-50 via-emerald-50/50 to-white'
                  : 'border-rose-200 bg-gradient-to-r from-rose-50 via-rose-50/50 to-white')
              }
            >
              <div className="flex items-center gap-3">
                <div
                  className={
                    'grid size-11 shrink-0 place-items-center rounded-xl ' +
                    (isIssued
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-rose-600 text-white shadow-xs')
                  }
                >
                  {isIssued ? (
                    <ShieldCheck size={22} aria-hidden="true" />
                  ) : (
                    <ShieldAlert size={22} aria-hidden="true" />
                  )}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={
                        'rounded-full px-2.5 py-0.5 text-xs font-extrabold uppercase tracking-wide ' +
                        (isIssued
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-rose-100 text-rose-900')
                      }
                    >
                      {isIssued ? 'Hợp lệ · Đã xác thực' : 'Đã thu hồi · Hết hiệu lực'}
                    </span>
                    {result.isTestPolicy && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                        Bản thử nghiệm hệ thống
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-lg font-extrabold tracking-wide text-slate-950 sm:text-xl">
                      {result.certificateCode}
                    </h2>
                    <button
                      type="button"
                      onClick={copyVerificationCode}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    >
                      {copied ? (
                        <>
                          <Check size={12} className="text-emerald-600" aria-hidden="true" />
                          Đã sao chép
                        </>
                      ) : (
                        <>
                          <Copy size={12} aria-hidden="true" />
                          Sao chép mã
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {isIssued && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSheetPreview((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3.5 py-2 text-xs font-bold text-emerald-900 transition hover:bg-emerald-50"
                  >
                    <Eye size={14} aria-hidden="true" />
                    {showSheetPreview ? 'Ẩn mẫu giấy chứng nhận' : 'Xem mẫu giấy chứng nhận'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowSheetPreview(true);
                      window.setTimeout(() => window.print(), 80);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-emerald-800"
                  >
                    <Printer size={14} aria-hidden="true" />
                    In / Lưu PDF
                  </button>
                </div>
              )}
            </div>

            {isRevoked && (
              <div className="mx-6 mt-5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-950 space-y-1">
                <p className="font-bold text-sm text-rose-900">
                  Giấy chứng nhận này đã bị thu hồi và không còn giá trị sử dụng
                </p>
                <p>
                  Thời điểm thu hồi:{' '}
                  <strong>
                    {result.revokedAt ? new Date(result.revokedAt).toLocaleString('vi-VN') : '—'}
                  </strong>
                  {result.revokedByName ? ` · Người thực hiện: ${cleanSignatoryName(result.revokedByName)}` : ''}
                </p>
                {result.revokeReason && (
                  <p>
                    Lý do thu hồi: <strong>{humanizeCertReason(result.revokeReason, 'CERTIFICATE_REVOKED')}</strong>
                  </p>
                )}
              </div>
            )}

            {/* Two-Column Verification Details */}
            <div className="grid gap-6 p-6 lg:grid-cols-12">
              {/* Left Column: Learner & Program Information */}
              <div className="space-y-4 lg:col-span-7">
                <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  <GraduationCap size={15} className="text-[#4d7439]" aria-hidden="true" />
                  Thông tin học viên &amp; Khóa đào tạo
                </h3>

                <dl className="grid gap-3 rounded-xl border border-slate-200/90 bg-slate-50/60 p-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium text-slate-500">Họ và tên người được cấp</dt>
                    <dd className="mt-0.5 text-lg font-extrabold text-slate-950">
                      {snap?.learner?.fullName ?? 'Học viên Smart English'}
                    </dd>
                  </div>

                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium text-slate-500">Chương trình đào tạo</dt>
                    <dd className="mt-0.5 text-sm font-bold text-[#14532d]">
                      {cleanCourseTitle}
                      {snap?.course?.level ? (
                        <span className="ml-2 inline-block rounded bg-[#e9f2e4] px-2 py-0.5 text-[11px] font-bold text-[#2f5d1e]">
                          Trình độ {snap.course.level}
                        </span>
                      ) : null}
                    </dd>
                  </div>

                  <div>
                    <dt className="text-xs font-medium text-slate-500">Lớp theo học</dt>
                    <dd className="mt-0.5 text-xs font-semibold text-slate-800">{fullClassDisplay}</dd>
                  </div>

                  <div>
                    <dt className="text-xs font-medium text-slate-500">Ngày cấp chứng nhận</dt>
                    <dd className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <Calendar size={13} className="text-slate-400" aria-hidden="true" />
                      {result.issuedAt
                        ? new Date(result.issuedAt).toLocaleDateString('vi-VN', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                          })
                        : '—'}
                    </dd>
                  </div>
                </dl>

                <div className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 text-xs leading-relaxed text-slate-600">
                  <strong className="text-slate-800">Phạm vi công nhận:</strong> Giấy chứng nhận xác nhận học viên đã hoàn thành chương trình đào tạo nội bộ tại{' '}
                  <strong className="text-slate-800">Trung tâm Anh ngữ Smart English</strong> (không thay thế phiếu điểm bài thi quốc tế TOEIC do Viện Khảo thí Giáo dục Hoa Kỳ ETS cấp).
                </div>
              </div>

              {/* Right Column: Verified Academic Metrics & Issuing Authority */}
              <div className="space-y-4 lg:col-span-5">
                <h3 className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">
                  <Award size={15} className="text-[#4d7439]" aria-hidden="true" />
                  Kết quả đạt chuẩn &amp; Đơn vị cấp
                </h3>

                {(avgGrade !== null || attendanceRate !== null) && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5">
                      <p className="text-[11px] font-semibold text-slate-500">Điểm tổng kết khóa</p>
                      <p className="mt-1 text-xl font-extrabold text-emerald-900">
                        {avgGrade !== null ? `${avgGrade}%` : 'Đạt chuẩn'}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3.5">
                      <p className="text-[11px] font-semibold text-slate-500">Tỷ lệ chuyên cần</p>
                      <p className="mt-1 text-xl font-extrabold text-emerald-900">
                        {attendanceRate !== null ? `${attendanceRate}%` : 'Đạt chuẩn'}
                      </p>
                    </div>
                  </div>
                )}

                {criteriaList.length > 0 && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-2">
                    <p className="text-xs font-bold text-slate-800">Tiêu chuẩn hoàn thành đã xác nhận</p>
                    <ul className="space-y-1.5 text-xs">
                      {criteriaList.map((cr: any) => {
                        const passed = cr.status === 'SATISFIED' || cr.status === 'MET';
                        return (
                          <li
                            key={cr.criterionId}
                            className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 border border-slate-100"
                          >
                            <span className="flex items-center gap-1.5 text-slate-700">
                              <CheckCircle2
                                size={13}
                                className={passed ? 'shrink-0 text-emerald-600' : 'shrink-0 text-amber-600'}
                                aria-hidden="true"
                              />
                              {cleanPolicyLabel(cr.label ?? cr.criterionId)}
                            </span>
                            <span className="shrink-0 font-bold text-emerald-800">
                              {cr.observedNumericValue != null && cr.minNumericValue != null
                                ? `${cr.observedNumericValue}% (chuẩn ≥ ${cr.minNumericValue}%)`
                                : passed
                                  ? 'Đạt'
                                  : 'Chưa đạt'}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs space-y-1.5">
                  <p className="flex items-center gap-1.5 font-bold text-slate-800">
                    <UserCheck size={14} className="text-[#4d7439]" aria-hidden="true" />
                    Thông tin xét duyệt &amp; Cấp phát
                  </p>
                  <p className="text-slate-600">
                    Đơn vị cấp:{' '}
                    <strong className="text-slate-900">
                      Phòng Học vụ Học viên · Smart English Center
                    </strong>
                  </p>
                  {result.issuerName && (
                    <p className="text-slate-600">
                      Người ký duyệt:{' '}
                      <strong className="text-slate-900">{cleanSignatoryName(result.issuerName)}</strong>
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Clean Verification Timeline */}
            {result.events?.length > 0 && (
              <div className="border-t border-slate-100 bg-slate-50/50 px-6 py-4 space-y-2.5">
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                  <FileCheck2 size={14} className="text-[#4d7439]" aria-hidden="true" />
                  Nhật ký cấp phát &amp; Xác thực chứng chỉ
                </p>
                <ul className="space-y-2 text-xs text-slate-700">
                  {result.events.map((ev: any) => {
                    const eventLabel =
                      ev.kind === 'CERTIFICATE_ISSUED'
                        ? 'Cấp chứng nhận hoàn thành khóa học'
                        : ev.kind === 'CERTIFICATE_REVOKED'
                          ? 'Thu hồi giấy chứng nhận'
                          : (CERT_EVENT_LABELS[ev.kind] ?? ev.kind);
                    return (
                      <li
                        key={ev.id}
                        className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-3.5 py-2"
                      >
                        <div>
                          <strong className="text-slate-900">{eventLabel}</strong>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span className="text-slate-600">
                            {humanizeCertReason(ev.reason, ev.kind)}
                          </span>
                        </div>
                        <span className="shrink-0 font-medium text-slate-500">
                          {new Date(ev.createdAt).toLocaleString('vi-VN')}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>

          {/* Printable / Visual Certificate Sheet Preview */}
          {(showSheetPreview || isIssued) && (
            <div className={showSheetPreview ? 'block space-y-3' : 'hidden print:block'}>
              <PrintableCertificateSheet
                learnerName={snap?.learner?.fullName ?? 'Học viên Smart English'}
                certificateCode={result.certificateCode}
                courseTitle={cleanCourseTitle}
                classLabel={fullClassDisplay}
                issuedAt={result.issuedAt ?? ''}
                isTestPolicy={Boolean(result.isTestPolicy)}
                issuerName={cleanSignatoryName(result.issuerName)}
                metrics={{
                  gradePercent: avgGrade,
                  attendancePercent: attendanceRate,
                }}
              />
            </div>
          )}
        </div>
      )}
    </main>
  );
}
