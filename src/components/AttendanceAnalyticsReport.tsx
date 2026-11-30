import React, { useState, useMemo } from 'react';
import { Student, SchoolClass, AttendanceHoliday } from '../data';
import { isAttendanceDayBlocked } from '../lib/attendanceScheduleUtils';
import {
  BarChart3,
  AlertTriangle,
  Sparkles,
  Users,
  Calendar,
  Clock,
  XCircle,
  CheckCircle,
  TrendingDown,
  ShieldAlert,
  Phone,
  Search,
  ChevronRight,
  Info,
  ArrowLeft,
  Award,
  Activity,
  FileSpreadsheet,
  RefreshCw,
  Filter
} from 'lucide-react';

interface AttendanceAnalyticsReportProps {
  students: Student[];
  allStudents?: Student[];
  classes?: SchoolClass[];
  classId: string;
  className?: string;
  role?: string;
  attendanceDate: string;
  holidays?: AttendanceHoliday[];
  onClose: () => void;
}

export interface StudentRiskAnalysis {
  student: Student;
  className: string;
  // Today stats
  todayStatus: 'present' | 'absent' | 'late' | 'leave_early' | 'unmarked';
  // Week stats
  weekPresent: number;
  weekAbsentExcused: number;
  weekAbsentUnexcused: number;
  weekLate: number;
  weekLeaveEarly: number;
  // Month stats
  monthPresent: number;
  monthAbsentExcused: number;
  monthAbsentUnexcused: number;
  monthLate: number;
  monthLeaveEarly: number;
  // Active period stats (based on selected filter: week vs month)
  periodAbsentTotal: number;
  periodAbsentExcused: number;
  periodAbsentUnexcused: number;
  periodLateTotal: number;
  periodPresent: number;
  periodDetails: Array<{ date: string; dateVN: string; status: string; reason: string; isUnexcused?: boolean }>;
  // Risk & AI evaluation
  riskScore: number;
  riskLevel: 'green' | 'yellow' | 'red';
  riskLabel: string;
  riskFactors: string[];
  aiAssessment: string;
  aiActionSuggestion: string;
}

const getLocalDateISO = (date: Date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const isExcusedReason = (reason: string = ''): boolean => {
  const rLower = reason.toLowerCase().trim();
  if (
    rLower.includes('không phép') ||
    rLower === 'kp' ||
    rLower === 'k' ||
    rLower.startsWith('kp ') ||
    rLower.includes('(không phép)')
  ) {
    return false;
  }
  if (
    rLower.includes('có phép') ||
    rLower.includes('phép') ||
    rLower === 'p' ||
    rLower.startsWith('p ') ||
    rLower.includes('ốm') ||
    rLower.includes('bệnh') ||
    rLower.includes('xin') ||
    rLower.includes('gia đình')
  ) {
    return true;
  }
  return false;
};

export default function AttendanceAnalyticsReport({
  students,
  allStudents,
  classes,
  classId,
  className = '',
  role,
  attendanceDate,
  holidays = [],
  onClose
}: AttendanceAnalyticsReportProps) {
  const [periodMode, setPeriodMode] = useState<'week' | 'month'>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(() => attendanceDate.slice(0, 7)); // YYYY-MM
  const [selectedScopeClassId, setSelectedScopeClassId] = useState<string>(classId);
  const [riskFilter, setRiskFilter] = useState<'all_absent_late' | 'all' | 'red' | 'yellow' | 'most_absent'>('all_absent_late');
  const [searchTerm, setSearchTerm] = useState('');
  const [showAiPanel, setShowAiPanel] = useState(true);
  const [aiRefreshing, setAiRefreshing] = useState(false);

  // Xác định danh sách học sinh theo phạm vi lớp hoặc toàn trường
  const targetStudents = useMemo(() => {
    const pool = (allStudents && allStudents.length > 0) ? allStudents : students;
    if (selectedScopeClassId === 'all') {
      return pool.filter(s => !s.isDeleted);
    }
    return pool.filter(s => !s.isDeleted && s.classId === selectedScopeClassId);
  }, [allStudents, students, selectedScopeClassId]);

  const classMap = useMemo(() => {
    const map = new Map<string, string>();
    (classes || []).forEach(c => map.set(c.id, c.name));
    return map;
  }, [classes]);

  // Tính khoảng ngày của Tuần hiện tại (dựa trên attendanceDate) và Tháng được chọn
  const dateRanges = useMemo(() => {
    const [y, m, d] = attendanceDate.split('-').map(Number);
    const refDate = (!isNaN(y) && !isNaN(m) && !isNaN(d)) ? new Date(y, m - 1, d) : new Date();
    const dayOfWeek = refDate.getDay();
    const diffToMonday = refDate.getDate() - dayOfWeek + (dayOfWeek === 0 ? -6 : 1);
    const monday = new Date(refDate);
    monday.setDate(diffToMonday);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    const weekStart = getLocalDateISO(monday);
    const weekEnd = getLocalDateISO(sunday);

    // Month start & end
    const [my, mm] = selectedMonth.split('-').map(Number);
    const monthStart = `${selectedMonth}-01`;
    const lastDay = new Date(my || new Date().getFullYear(), mm || (new Date().getMonth() + 1), 0).getDate();
    const monthEnd = `${selectedMonth}-${String(lastDay).padStart(2, '0')}`;

    return {
      today: attendanceDate,
      weekStart,
      weekEnd,
      monthStart,
      monthEnd
    };
  }, [attendanceDate, selectedMonth]);

  // Phân tích dữ liệu từng học sinh + Tính thang điểm cảnh báo sớm + Sinh nhận xét AI cơ bản (0 token)
  const analyzedStudents: StudentRiskAnalysis[] = useMemo(() => {
    return targetStudents.map(student => {
      const sClassName = classMap.get(student.classId) || className || 'Lớp';
      const records = student.attendanceRecords || {};

      const todayRec = isAttendanceDayBlocked(dateRanges.today, holidays) ? undefined : records[dateRanges.today];
      const todayStatus = todayRec?.status || 'unmarked';

      let weekPresent = 0;
      let weekAbsentExcused = 0;
      let weekAbsentUnexcused = 0;
      let weekLate = 0;
      let weekLeaveEarly = 0;

      let monthPresent = 0;
      let monthAbsentExcused = 0;
      let monthAbsentUnexcused = 0;
      let monthLate = 0;
      let monthLeaveEarly = 0;

      const weekDetails: Array<{ date: string; dateVN: string; status: string; reason: string; isUnexcused?: boolean }> = [];
      const monthDetails: Array<{ date: string; dateVN: string; status: string; reason: string; isUnexcused?: boolean }> = [];

      Object.entries(records).forEach(([dStr, rec]) => {
        if (!rec || !rec.status) return;
        if (isAttendanceDayBlocked(dStr, holidays)) return;
        const [ry, rm, rd] = dStr.split('-');
        const dateVN = `${rd}/${rm}`;

        // Kiểm tra trong tuần
        if (dStr >= dateRanges.weekStart && dStr <= dateRanges.weekEnd) {
          if (rec.status === 'present') weekPresent++;
          else if (rec.status === 'absent') {
            if (isExcusedReason(rec.reason)) {
              weekAbsentExcused++;
              weekDetails.push({ date: dStr, dateVN, status: 'Vắng có phép', reason: rec.reason || 'Có phép', isUnexcused: false });
            } else {
              weekAbsentUnexcused++;
              weekDetails.push({ date: dStr, dateVN, status: 'Vắng không phép', reason: rec.reason || 'Không rõ lý do', isUnexcused: true });
            }
          } else if (rec.status === 'late') {
            weekLate++;
            weekDetails.push({ date: dStr, dateVN, status: 'Đi trễ', reason: rec.reason || '' });
          } else if (rec.status === 'leave_early') {
            weekLeaveEarly++;
            weekDetails.push({ date: dStr, dateVN, status: 'Về sớm', reason: rec.reason || '' });
          }
        }

        // Kiểm tra trong tháng
        if (dStr >= dateRanges.monthStart && dStr <= dateRanges.monthEnd) {
          if (rec.status === 'present') monthPresent++;
          else if (rec.status === 'absent') {
            if (isExcusedReason(rec.reason)) {
              monthAbsentExcused++;
              monthDetails.push({ date: dStr, dateVN, status: 'Vắng có phép', reason: rec.reason || 'Có phép', isUnexcused: false });
            } else {
              monthAbsentUnexcused++;
              monthDetails.push({ date: dStr, dateVN, status: 'Vắng không phép', reason: rec.reason || 'Không rõ lý do', isUnexcused: true });
            }
          } else if (rec.status === 'late') {
            monthLate++;
            monthDetails.push({ date: dStr, dateVN, status: 'Đi trễ', reason: rec.reason || '' });
          } else if (rec.status === 'leave_early') {
            monthLeaveEarly++;
            monthDetails.push({ date: dStr, dateVN, status: 'Về sớm', reason: rec.reason || '' });
          }
        }
      });

      const isWeek = periodMode === 'week';
      const periodPresent = isWeek ? weekPresent : monthPresent;
      const periodAbsentExcused = isWeek ? weekAbsentExcused : monthAbsentExcused;
      const periodAbsentUnexcused = isWeek ? weekAbsentUnexcused : monthAbsentUnexcused;
      const periodAbsentTotal = periodAbsentExcused + periodAbsentUnexcused;
      const periodLateTotal = isWeek ? (weekLate + weekLeaveEarly) : (monthLate + monthLeaveEarly);
      const periodDetails = (isWeek ? weekDetails : monthDetails).sort((a, b) => b.date.localeCompare(a.date));

      // =========================================================================
      // THANG ĐIỂM CẢNH BÁO SỚM (EARLY WARNING RISK SCORE)
      // - Vắng không phép >= 2 buổi: +30 điểm (1 buổi: +15 điểm; từ buổi thứ 3 cộng thêm 10đ/buổi)
      // - Đi trễ / về sớm >= 3 lần: +20 điểm (1-2 lần: +10 điểm)
      // - Vắng có phép nhiều (>= 3 buổi): +15 điểm (nghỉ ốm/gia đình nhiều dễ hổng kiến thức)
      // - Bị cảnh cáo / nhắc nhở nề nếp hoặc học lực Chưa đạt: +25 điểm
      // =========================================================================
      let riskScore = 0;
      const riskFactors: string[] = [];

      // 1. Điểm rủi ro từ Vắng không phép
      if (periodAbsentUnexcused >= 2) {
        const extra = (periodAbsentUnexcused - 2) * 10;
        const pts = 30 + extra;
        riskScore += pts;
        riskFactors.push(`Vắng không phép ${periodAbsentUnexcused} buổi (+${pts}đ)`);
      } else if (periodAbsentUnexcused === 1) {
        riskScore += 15;
        riskFactors.push(`Vắng không phép 1 buổi (+15đ)`);
      }

      // 2. Điểm rủi ro từ Đi trễ / Về sớm
      if (periodLateTotal >= 3) {
        const extra = (periodLateTotal - 3) * 5;
        const pts = 20 + extra;
        riskScore += pts;
        riskFactors.push(`Đi trễ/về sớm ${periodLateTotal} lần (+${pts}đ)`);
      } else if (periodLateTotal >= 1) {
        riskScore += 10;
        riskFactors.push(`Đi trễ/về sớm ${periodLateTotal} lần (+10đ)`);
      }

      // 3. Điểm rủi ro từ Vắng có phép nhiều
      if (periodAbsentExcused >= 3) {
        riskScore += 15;
        riskFactors.push(`Nghỉ có phép ${periodAbsentExcused} buổi (+15đ)`);
      } else if (periodAbsentExcused === 2) {
        riskScore += 8;
        riskFactors.push(`Nghỉ có phép 2 buổi (+8đ)`);
      }

      // 4. Điểm rủi ro từ Học tập / Nề nếp (nếu có dữ liệu thẻ phạt hoặc học lực/hạnh kiểm)
      let hasAcademicOrConductIssue = false;
      if (student.academicPerformance === 'Chưa đạt' || student.conduct === 'Chưa đạt') {
        hasAcademicOrConductIssue = true;
      }
      if (student.weeklyData) {
        Object.values(student.weeklyData).forEach(w => {
          if (w && w.penaltyLevel && w.penaltyLevel >= 2) {
            hasAcademicOrConductIssue = true;
          }
        });
      }
      if (hasAcademicOrConductIssue) {
        riskScore += 25;
        riskFactors.push(`Cảnh báo học tập/rèn luyện (+25đ)`);
      }

      // Phân loại mức cảnh báo: 0-30 Xanh | 31-60 Vàng | >60 Đỏ
      let riskLevel: 'green' | 'yellow' | 'red' = 'green';
      let riskLabel = 'Ổn định (0-30đ)';
      if (riskScore > 60) {
        riskLevel = 'red';
        riskLabel = 'Cần can thiệp sớm (>60đ)';
      } else if (riskScore >= 31) {
        riskLevel = 'yellow';
        riskLabel = 'Cần quan tâm (31-60đ)';
      }

      // Sinh nhận xét AI cơ bản (Rule-based Smart Pedagogy AI - 0 Token)
      let aiAssessment = 'Chuyên cần duy trì ổn định, nề nếp đi học đúng giờ.';
      let aiActionSuggestion = 'Tiếp tục khích lệ tinh thần học tập của em.';

      if (riskLevel === 'red') {
        if (periodAbsentUnexcused >= 2 && periodLateTotal >= 2) {
          aiAssessment = `Báo động: Em vắng không phép ${periodAbsentUnexcused} buổi kết hợp đi trễ ${periodLateTotal} lần. Đây là biểu hiện rõ của sự xao nhãng, mệt mỏi kéo dài hoặc gặp áp lực tâm lý/sinh hoạt.`;
          aiActionSuggestion = 'GVCN cần gặp riêng trò chuyện tâm lý ngay, đồng thờiBGH/GVCN liên hệ trực tiếp phụ huynh để nắm tình hình tại nhà.';
        } else if (periodAbsentUnexcused >= 2) {
          aiAssessment = `Em nghỉ học không phép ${periodAbsentUnexcused} buổi trong ${isWeek ? 'tuần' : 'tháng'}. Nguy cơ cao bị đứt gãy mạch kiến thức và giảm động lực đến trường.`;
          aiActionSuggestion = 'Liên hệ phụ huynh xác minh lý do nghỉ học, tìm hiểu xem em có gặp khó khăn với môn học hay bạn bè trên lớp không.';
        } else {
          aiAssessment = `Tần suất vắng (${periodAbsentTotal} buổi) và đi trễ (${periodLateTotal} lần) vượt ngưỡng an toàn${hasAcademicOrConductIssue ? ', đi kèm dấu hiệu giảm sút học tập/rèn luyện' : ''}.`;
          aiActionSuggestion = 'Phối hợp giữa GVCN, Tổ tư vấn tâm lý và gia đình để hỗ trợ em điều chỉnh lại nhịp sinh hoạt và phụ đạo bài vở.';
        }
      } else if (riskLevel === 'yellow') {
        if (periodLateTotal >= 3) {
          aiAssessment = `Em đi trễ/về sớm ${periodLateTotal} lần. Thường liên quan đến giờ giấc giấc ngủ buổi tối, phương tiện đi lại hoặc tâm lý uể oải đầu giờ.`;
          aiActionSuggestion = 'GVCN hỏi thăm nhẹ nhàng về giờ giấc sinh hoạt buổi tối và nhắc nhở phụ huynh đồng hành giờ đến lớp.';
        } else if (periodAbsentExcused >= 3) {
          aiAssessment = `Em nghỉ có phép ${periodAbsentExcused} buổi (chủ yếu do sức khỏe/việc gia đình). Dù có phép nhưng nghỉ nhiều dễ gây tâm lý ngại học khi quay lại lớp.`;
          aiActionSuggestion = 'Cử cán sự lớp hoặc bạn cùng bàn hỗ trợ chép bài, hỏi thăm sức khỏe để em bắt nhịp lại nhanh chóng.';
        } else if (periodAbsentUnexcused >= 1) {
          aiAssessment = `Ghi nhận ${periodAbsentUnexcused} buổi vắng không phép và ${periodLateTotal} lần đi trễ. Dấu hiệu sớm cần lưu ý để tránh thành thói quen.`;
          aiActionSuggestion = 'GVCN trao đổi riêng với học sinh để lắng nghe lý do và nhắc nhở kịp thời.';
        } else {
          aiAssessment = `Có dấu hiệu biến động nhẹ về chuyên cần (${periodAbsentTotal} vắng, ${periodLateTotal} trễ).`;
          aiActionSuggestion = 'Quan sát thêm biểu hiện tập trung của em trong các tiết học trên lớp.';
        }
      } else if (periodAbsentTotal > 0 || periodLateTotal > 0) {
        aiAssessment = `Chuyên cần cơ bản tốt, chỉ phát sinh ${periodAbsentTotal > 0 ? `${periodAbsentTotal} buổi nghỉ (${periodAbsentExcused} có phép)` : ''} ${periodLateTotal > 0 ? `${periodLateTotal} lần đi trễ` : ''}.`;
        aiActionSuggestion = 'Nhắc nhẹ em giữ vững thói quen đi học đều đặn.';
      }

      return {
        student,
        className: sClassName,
        todayStatus,
        weekPresent,
        weekAbsentExcused,
        weekAbsentUnexcused,
        weekLate,
        weekLeaveEarly,
        monthPresent,
        monthAbsentExcused,
        monthAbsentUnexcused,
        monthLate,
        monthLeaveEarly,
        periodAbsentTotal,
        periodAbsentExcused,
        periodAbsentUnexcused,
        periodLateTotal,
        periodPresent,
        periodDetails,
        riskScore,
        riskLevel,
        riskLabel,
        riskFactors,
        aiAssessment,
        aiActionSuggestion
      };
    });
  }, [targetStudents, classMap, className, dateRanges, periodMode, holidays]);

  // Tổng hợp bảng nhỏ phía trên: Sĩ số, Điểm danh Ngày, Tuần, Tháng, Bạn nào vắng nhiều nhất
  const overviewSummary = useMemo(() => {
    const totalStudents = analyzedStudents.length;

    // 1. Thống kê Ngày đang chọn
    let dayPresent = 0;
    let dayAbsent = 0;
    let dayLate = 0;
    analyzedStudents.forEach(item => {
      if (item.todayStatus === 'present') dayPresent++;
      else if (item.todayStatus === 'absent') dayAbsent++;
      else if (item.todayStatus === 'late' || item.todayStatus === 'leave_early') dayLate++;
    });

    // 2. Thống kê Tuần
    let weekAbsentTotal = 0;
    let weekUnexcusedTotal = 0;
    let weekLateTotal = 0;
    let weekStudentsWithAbsence = 0;

    // 3. Thống kê Tháng
    let monthAbsentTotal = 0;
    let monthUnexcusedTotal = 0;
    let monthLateTotal = 0;
    let monthStudentsWithAbsence = 0;

    // 4. Đếm số lượng theo mức cảnh báo
    let redCount = 0;
    let yellowCount = 0;
    let greenCount = 0;

    analyzedStudents.forEach(item => {
      const wAbs = item.weekAbsentExcused + item.weekAbsentUnexcused;
      weekAbsentTotal += wAbs;
      weekUnexcusedTotal += item.weekAbsentUnexcused;
      weekLateTotal += (item.weekLate + item.weekLeaveEarly);
      if (wAbs > 0) weekStudentsWithAbsence++;

      const mAbs = item.monthAbsentExcused + item.monthAbsentUnexcused;
      monthAbsentTotal += mAbs;
      monthUnexcusedTotal += item.monthAbsentUnexcused;
      monthLateTotal += (item.monthLate + item.monthLeaveEarly);
      if (mAbs > 0) monthStudentsWithAbsence++;

      if (item.riskLevel === 'red') redCount++;
      else if (item.riskLevel === 'yellow') yellowCount++;
      else greenCount++;
    });

    // Tìm top học sinh vắng nhiều nhất trong kỳ đang chọn (Tuần hoặc Tháng)
    const sortedByAbsence = [...analyzedStudents]
      .filter(s => s.periodAbsentTotal > 0 || s.periodLateTotal > 0)
      .sort((a, b) => {
        if (b.periodAbsentTotal !== a.periodAbsentTotal) {
          return b.periodAbsentTotal - a.periodAbsentTotal;
        }
        if (b.periodAbsentUnexcused !== a.periodAbsentUnexcused) {
          return b.periodAbsentUnexcused - a.periodAbsentUnexcused;
        }
        return b.riskScore - a.riskScore;
      });

    const topAbsentStudents = sortedByAbsence.slice(0, 3);

    return {
      totalStudents,
      dayPresent,
      dayAbsent,
      dayLate,
      weekAbsentTotal,
      weekUnexcusedTotal,
      weekLateTotal,
      weekStudentsWithAbsence,
      monthAbsentTotal,
      monthUnexcusedTotal,
      monthLateTotal,
      monthStudentsWithAbsence,
      redCount,
      yellowCount,
      greenCount,
      topAbsentStudents
    };
  }, [analyzedStudents]);

  // Lọc và sắp xếp danh sách hiển thị dưới bảng
  const filteredList = useMemo(() => {
    return analyzedStudents
      .filter(item => {
        if (searchTerm.trim()) {
          const q = searchTerm.toLowerCase();
          const matchName = item.student.fullName.toLowerCase().includes(q);
          const matchCode = item.student.code.toLowerCase().includes(q);
          const matchClass = item.className.toLowerCase().includes(q);
          if (!matchName && !matchCode && !matchClass) return false;
        }

        if (riskFilter === 'all_absent_late') {
          return item.periodAbsentTotal > 0 || item.periodLateTotal > 0 || item.riskScore > 0;
        }
        if (riskFilter === 'red') return item.riskLevel === 'red';
        if (riskFilter === 'yellow') return item.riskLevel === 'yellow';
        if (riskFilter === 'most_absent') return item.periodAbsentTotal >= 1;
        return true; // 'all'
      })
      .sort((a, b) => {
        if (riskFilter === 'most_absent') {
          if (b.periodAbsentTotal !== a.periodAbsentTotal) return b.periodAbsentTotal - a.periodAbsentTotal;
        }
        if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
        if (b.periodAbsentTotal !== a.periodAbsentTotal) return b.periodAbsentTotal - a.periodAbsentTotal;
        return (a.student.stt || 0) - (b.student.stt || 0);
      });
  }, [analyzedStudents, searchTerm, riskFilter]);

  const handleRefreshAi = () => {
    setAiRefreshing(true);
    setTimeout(() => {
      setAiRefreshing(false);
    }, 350);
  };

  const formatVNDate = (iso: string) => {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3">
          <button
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors shrink-0 cursor-pointer"
            title="Quay lại Bảng điểm danh"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base sm:text-xl font-extrabold text-slate-800 tracking-tight flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-teal-600" />
                <span>Báo Cáo Thống Kê Chuyên Cần & Cảnh Báo Sớm</span>
              </h3>
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-indigo-600" />
                Phân tích AI
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Dành riêng cho Ban Giám Hiệu & Giáo viên • Phân tích hành vi chuyên cần, phát hiện sớm nguy cơ giảm sút học tập
            </p>
          </div>
        </div>

        {/* Bộ chọn Phạm vi Lớp & Kỳ thống kê (Tuần / Tháng) */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Chọn lớp (nếu có nhiều lớp) */}
          {classes && classes.length > 1 && (
            <select
              value={selectedScopeClassId}
              onChange={(e) => setSelectedScopeClassId(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer"
            >
              {(role === 'admin' || role === 'staff') && (
                <option value="all">Toàn trường ({allStudents?.filter(s => !s.isDeleted).length || targetStudents.length} HS)</option>
              )}
              {classes.map(c => (
                <option key={c.id} value={c.id}>Lớp {c.name}</option>
              ))}
            </select>
          )}

          {/* Toggle Tuần / Tháng */}
          <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setPeriodMode('week')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                periodMode === 'week'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Theo Tuần
            </button>
            <button
              type="button"
              onClick={() => setPeriodMode('month')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                periodMode === 'month'
                  ? 'bg-white text-teal-800 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Theo Tháng
            </button>
          </div>

          {periodMode === 'month' && (
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => e.target.value && setSelectedMonth(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer"
            />
          )}
        </div>
      </div>

      {/* =====================================================================
          1. BẢNG NHỎ TỔNG QUAN PHÍA TRÊN (SĨ SỐ, NGÀY, TUẦN, THÁNG, VẮNG NHIỀU NHẤT)
          ===================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-4 py-2.5 bg-gradient-to-r from-slate-800 to-teal-900 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold">
            <Activity className="w-4 h-4 text-teal-300" />
            <span>
              BẢNG TỔNG QUAN CHUYÊN CẦN — {selectedScopeClassId === 'all' ? 'TOÀN TRƯỜNG' : `LỚP ${classMap.get(selectedScopeClassId) || className}`}
            </span>
          </div>
          <span className="text-[11px] text-teal-200 font-medium">
            {periodMode === 'week'
              ? `Tuần đang xem: ${formatVNDate(dateRanges.weekStart)} → ${formatVNDate(dateRanges.weekEnd)}`
              : `Tháng đang xem: Tháng ${selectedMonth.split('-')[1]}/${selectedMonth.split('-')[0]}`}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          {/* Cột 1: Sĩ số & Mức cảnh báo */}
          <div className="p-3.5 flex flex-col justify-between bg-slate-50/50">
            <div className="flex items-center justify-between text-slate-500 text-xs font-bold">
              <span>SĨ SỐ LỚP / PHẠM VI</span>
              <Users className="w-4 h-4 text-teal-600" />
            </div>
            <div className="my-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-black text-slate-800">{overviewSummary.totalStudents}</span>
              <span className="text-xs text-slate-500 font-semibold">học sinh</span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold">
              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800" title="Mức Đỏ (>60đ)">
                🔴 {overviewSummary.redCount}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800" title="Mức Vàng (31-60đ)">
                🟡 {overviewSummary.yellowCount}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800" title="Mức Xanh (0-30đ)">
                🟢 {overviewSummary.greenCount}
              </span>
            </div>
          </div>

          {/* Cột 2: Điểm danh Ngày */}
          <div className="p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between text-slate-500 text-xs font-bold">
              <span>ĐIỂM DANH NGÀY ({formatVNDate(dateRanges.today).slice(0, 5)})</span>
              <Calendar className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="my-1.5 flex items-baseline gap-3">
              <div>
                <span className="text-xl font-black text-emerald-700">{overviewSummary.dayPresent}</span>
                <span className="text-[11px] text-slate-500 ml-1">có mặt</span>
              </div>
              <div>
                <span className="text-xl font-black text-rose-600">{overviewSummary.dayAbsent}</span>
                <span className="text-[11px] text-slate-500 ml-1">vắng</span>
              </div>
            </div>
            <div className="text-[11px] text-slate-500 font-medium">
              Đi trễ / Về sớm: <strong className="text-amber-700">{overviewSummary.dayLate}</strong> HS
            </div>
          </div>

          {/* Cột 3: Điểm danh Tuần */}
          <div
            onClick={() => setPeriodMode('week')}
            className={`p-3.5 flex flex-col justify-between cursor-pointer transition-colors ${
              periodMode === 'week' ? 'bg-teal-50/60 ring-2 ring-inset ring-teal-500/30' : 'hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between text-teal-800 text-xs font-bold">
              <span>THỐNG KÊ TUẦN NÀY</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-teal-100 text-teal-800">
                {overviewSummary.weekStudentsWithAbsence} HS vắng
              </span>
            </div>
            <div className="my-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-black text-rose-600">{overviewSummary.weekAbsentTotal}</span>
              <span className="text-xs text-slate-600 font-semibold">lượt vắng</span>
              <span className="text-[11px] text-rose-700 font-bold">({overviewSummary.weekUnexcusedTotal} KP)</span>
            </div>
            <div className="text-[11px] text-slate-500 font-medium">
              Đi trễ / Về sớm tuần: <strong className="text-amber-700">{overviewSummary.weekLateTotal}</strong> lượt
            </div>
          </div>

          {/* Cột 4: Điểm danh Tháng */}
          <div
            onClick={() => setPeriodMode('month')}
            className={`p-3.5 flex flex-col justify-between cursor-pointer transition-colors ${
              periodMode === 'month' ? 'bg-teal-50/60 ring-2 ring-inset ring-teal-500/30' : 'hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center justify-between text-indigo-900 text-xs font-bold">
              <span>THỐNG KÊ THÁNG {selectedMonth.split('-')[1]}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                {overviewSummary.monthStudentsWithAbsence} HS vắng
              </span>
            </div>
            <div className="my-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-black text-rose-600">{overviewSummary.monthAbsentTotal}</span>
              <span className="text-xs text-slate-600 font-semibold">lượt vắng</span>
              <span className="text-[11px] text-rose-700 font-bold">({overviewSummary.monthUnexcusedTotal} KP)</span>
            </div>
            <div className="text-[11px] text-slate-500 font-medium">
              Đi trễ / Về sớm tháng: <strong className="text-amber-700">{overviewSummary.monthLateTotal}</strong> lượt
            </div>
          </div>

          {/* Cột 5: Học sinh vắng nhiều nhất cần quan tâm */}
          <div className="p-3.5 flex flex-col justify-between bg-rose-50/40">
            <div className="flex items-center justify-between text-rose-800 text-xs font-extrabold">
              <span>VẮNG NHIỀU NHẤT ({periodMode === 'week' ? 'TUẦN' : 'THÁNG'})</span>
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            </div>
            {overviewSummary.topAbsentStudents.length === 0 ? (
              <div className="my-2 text-xs text-emerald-700 font-semibold flex items-center gap-1.5">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Chưa có HS nào vắng/trễ</span>
              </div>
            ) : (
              <div className="my-1 space-y-1">
                {overviewSummary.topAbsentStudents.map((item, idx) => (
                  <div key={item.student.id} className="flex items-center justify-between text-xs gap-1">
                    <span className="font-bold text-slate-800 truncate">
                      {idx + 1}. {item.student.fullName}
                      {selectedScopeClassId === 'all' && <span className="text-[10px] text-slate-500 ml-1">({item.className})</span>}
                    </span>
                    <span className="px-1.5 py-0.2 rounded bg-rose-100 text-rose-800 font-extrabold text-[10px] shrink-0">
                      {item.periodAbsentTotal} vắng{item.periodLateTotal > 0 ? ` • ${item.periodLateTotal} trễ` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* =====================================================================
          2. HỘP PHÂN TÍCH AI & THANG ĐIỂM CẢNH BÁO SỚM (0 TOKEN - CHẠY TRỰC TIẾP)
          ===================================================================== */}
      <div className="bg-gradient-to-br from-indigo-950 via-slate-900 to-teal-950 rounded-2xl p-4 sm:p-5 text-white shadow-md border border-indigo-500/30">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-indigo-300" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-extrabold text-sm sm:text-base text-white">
                  Trợ Lý AI Phân Tích Hành Vi Chuyên Cần & Cảnh Báo Sớm
                </h4>
              </div>
              <p className="text-[11px] text-indigo-200/80">
                Tự động chấm điểm rủi ro theo thời gian thực cho toàn bộ {overviewSummary.totalStudents} học sinh dựa trên tần suất Vắng, Đi trễ & Nề nếp
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center">
            <button
              type="button"
              onClick={handleRefreshAi}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${aiRefreshing ? 'animate-spin' : ''}`} />
              <span>Làm mới phân tích</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAiPanel(!showAiPanel)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-indigo-200 cursor-pointer"
            >
              {showAiPanel ? 'Thu gọn' : 'Mở rộng'}
            </button>
          </div>
        </div>

        {showAiPanel && (
          <div className="mt-3.5 grid grid-cols-1 lg:grid-cols-3 gap-3.5">
            {/* Nhận định AI tổng quan */}
            <div className="lg:col-span-2 bg-white/5 rounded-xl p-3.5 border border-white/10 space-y-2 text-xs leading-relaxed">
              <div className="font-bold text-indigo-300 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                <span>Nhận định AI cho {selectedScopeClassId === 'all' ? 'Toàn trường' : `Lớp ${classMap.get(selectedScopeClassId) || className}`} ({periodMode === 'week' ? 'Tuần này' : `Tháng ${selectedMonth.split('-')[1]}`}):</span>
              </div>
              {overviewSummary.redCount === 0 && overviewSummary.yellowCount === 0 ? (
                <p className="text-emerald-200 font-medium">
                  ✅ Tình hình chuyên cần và tâm lý học đường rất ổn định. Không phát hiện học sinh nào có dấu hiệu vắng không phép lặp lại hoặc đi trễ bất thường vượt ngưỡng cảnh báo.
                </p>
              ) : (
                <div className="space-y-1.5 text-slate-200">
                  <p>
                    • Hệ thống ghi nhận <strong className="text-rose-400">{overviewSummary.redCount} học sinh ở Mức Đỏ (Cần can thiệp sớm)</strong> và <strong className="text-amber-300">{overviewSummary.yellowCount} học sinh ở Mức Vàng (Cần quan tâm)</strong>.
                  </p>
                  {overviewSummary.topAbsentStudents.length > 0 && (
                    <p>
                      • Học sinh cần ưu tiên hỏi thăm ngay:{' '}
                      {overviewSummary.topAbsentStudents.map((s, i) => (
                        <span key={s.student.id} className="font-bold text-white">
                          {i > 0 ? ', ' : ''}
                          {s.student.fullName} ({s.periodAbsentTotal} buổi vắng / {s.riskScore} điểm rủi ro)
                        </span>
                      ))}.
                    </p>
                  )}
                  <p className="text-indigo-200 italic">
                    💡 Khuyến nghị sư phạm: Với nhóm Mức Vàng, GVCN nên trò chuyện riêng nhẹ nhàng vào giờ sinh hoạt để tìm hiểu khó khăn. Với nhóm Mức Đỏ, nên phối hợp cùng Phụ huynh và BGH để đồng hành kịp thời, tránh tạo áp lực tâm lý.
                  </p>
                </div>
              )}
            </div>

            {/* Khung giải thích Thang điểm Cảnh báo sớm */}
            <div className="bg-white/5 rounded-xl p-3.5 border border-white/10 text-[11px] space-y-2">
              <div className="font-bold text-teal-300 uppercase tracking-wider flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5" />
                <span>Thang Điểm Rủi Ro Học Đường</span>
              </div>
              <div className="space-y-1 text-slate-300">
                <div className="flex justify-between">
                  <span>• Vắng không phép ≥ 2 buổi:</span>
                  <strong className="text-rose-300">+30 điểm</strong>
                </div>
                <div className="flex justify-between">
                  <span>• Đi trễ / Về sớm ≥ 3 lần:</span>
                  <strong className="text-amber-300">+20 điểm</strong>
                </div>
                <div className="flex justify-between">
                  <span>• Nghỉ có phép ≥ 3 buổi:</span>
                  <strong className="text-teal-300">+15 điểm</strong>
                </div>
                <div className="flex justify-between">
                  <span>• Cảnh báo học tập / thẻ phạt:</span>
                  <strong className="text-rose-300">+25 điểm</strong>
                </div>
              </div>
              <div className="pt-1.5 border-t border-white/10 grid grid-cols-3 gap-1 text-center font-bold text-[10px]">
                <div className="bg-emerald-500/20 text-emerald-300 py-1 rounded border border-emerald-500/30">
                  0-30đ: Ổn định
                </div>
                <div className="bg-amber-500/20 text-amber-300 py-1 rounded border border-amber-500/30">
                  31-60đ: Quan tâm
                </div>
                <div className="bg-rose-500/20 text-rose-300 py-1 rounded border border-rose-500/30">
                  &gt;60đ: Can thiệp
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* =====================================================================
          3. BỘ LỌC & DANH SÁCH HỌC SINH VẮNG / CẢNH BÁO THEO TUẦN, THÁNG
          ===================================================================== */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        {/* Filter Bar */}
        <div className="p-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-slate-50/70">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            <button
              type="button"
              onClick={() => setRiskFilter('all_absent_late')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                riskFilter === 'all_absent_late'
                  ? 'bg-teal-700 text-white shadow-2xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              Có vắng / Đi trễ ({analyzedStudents.filter(s => s.periodAbsentTotal > 0 || s.periodLateTotal > 0 || s.riskScore > 0).length})
            </button>
            <button
              type="button"
              onClick={() => setRiskFilter('red')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-1 ${
                riskFilter === 'red'
                  ? 'bg-rose-600 text-white shadow-2xs'
                  : 'bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100'
              }`}
            >
              <span>🔴 Cần can thiệp ({overviewSummary.redCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setRiskFilter('yellow')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-1 ${
                riskFilter === 'yellow'
                  ? 'bg-amber-500 text-white shadow-2xs'
                  : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
              }`}
            >
              <span>🟡 Cần quan tâm ({overviewSummary.yellowCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setRiskFilter('most_absent')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                riskFilter === 'most_absent'
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              Xếp theo Vắng nhiều nhất
            </button>
            <button
              type="button"
              onClick={() => setRiskFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                riskFilter === 'all'
                  ? 'bg-slate-800 text-white shadow-2xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              Tất cả HS ({overviewSummary.totalStudents})
            </button>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm tên học sinh, mã HS..."
              className="w-full pl-9 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        {/* Table Content */}
        {filteredList.length === 0 ? (
          <div className="p-10 text-center text-slate-500">
            <CheckCircle className="w-10 h-10 text-emerald-500 mx-auto mb-2" />
            <p className="font-bold text-slate-700 text-sm">
              Không có học sinh nào nằm trong danh sách vắng hoặc cảnh báo của bộ lọc này
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Bạn có thể chuyển sang tab "Tất cả HS" hoặc đổi kỳ xem Tuần / Tháng để tra cứu toàn bộ
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-bold uppercase tracking-wider">
                  <th className="py-3 px-3.5 w-12 text-center">Hạng</th>
                  <th className="py-3 px-3.5">Học sinh</th>
                  <th className="py-3 px-3.5 text-center">Thống kê {periodMode === 'week' ? 'Tuần' : 'Tháng'}</th>
                  <th className="py-3 px-3.5 text-center">Thang điểm Cảnh báo</th>
                  <th className="py-3 px-3.5 min-w-[260px]">Đánh giá AI & Gợi ý đồng hành</th>
                  <th className="py-3 px-3.5 min-w-[200px]">Chi tiết ngày vắng / Lý do</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredList.map((item, idx) => {
                  const badgeStyle =
                    item.riskLevel === 'red'
                      ? 'bg-rose-100 text-rose-800 border-rose-300'
                      : item.riskLevel === 'yellow'
                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200';

                  return (
                    <tr
                      key={item.student.id}
                      className={`transition-colors ${
                        item.riskLevel === 'red'
                          ? 'bg-rose-50/30 hover:bg-rose-50/60'
                          : item.riskLevel === 'yellow'
                          ? 'bg-amber-50/20 hover:bg-amber-50/50'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* Hạng / STT */}
                      <td className="py-3.5 px-3.5 text-center font-bold text-slate-500">
                        {idx + 1}
                      </td>

                      {/* Thông tin học sinh & Phụ huynh */}
                      <td className="py-3.5 px-3.5">
                        <div className="font-bold text-slate-800 text-sm flex items-center gap-1.5">
                          <span>{item.student.fullName}</span>
                          {selectedScopeClassId === 'all' && (
                            <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 text-[10px] font-bold border border-teal-200">
                              Lớp {item.className}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                          Mã HS: {item.student.code} • Hạnh kiểm: <strong className="text-slate-600">{item.student.conduct || 'Tốt'}</strong>
                        </div>
                        {(item.student.parentPhone || item.student.phone) && (
                          <div className="text-[11px] text-teal-700 font-semibold mt-1 flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            <span>PH: {item.student.parentName || 'Phụ huynh'} ({item.student.parentPhone || item.student.phone})</span>
                          </div>
                        )}
                      </td>

                      {/* Thống kê Vắng / Trễ trong kỳ */}
                      <td className="py-3.5 px-3.5 text-center">
                        <div className="inline-flex flex-col gap-1 items-center">
                          <div className="flex items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded-lg font-extrabold text-xs ${
                              item.periodAbsentTotal > 0 ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-500'
                            }`}>
                              Vắng: {item.periodAbsentTotal}
                            </span>
                            {item.periodLateTotal > 0 && (
                              <span className="px-2 py-0.5 rounded-lg bg-amber-100 text-amber-800 font-bold text-xs">
                                Trễ/Sớm: {item.periodLateTotal}
                              </span>
                            )}
                          </div>
                          {item.periodAbsentTotal > 0 && (
                            <span className="text-[10px] text-slate-500 font-medium">
                              ({item.periodAbsentUnexcused} không phép • {item.periodAbsentExcused} có phép)
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Thang điểm Cảnh báo sớm */}
                      <td className="py-3.5 px-3.5 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-extrabold border ${badgeStyle}`}>
                            {item.riskLevel === 'red' ? '🔴 ' : item.riskLevel === 'yellow' ? '🟡 ' : '🟢 '}
                            {item.riskScore} điểm
                          </span>
                          <span className="text-[10px] font-bold text-slate-500">
                            {item.riskLabel}
                          </span>
                          {item.riskFactors.length > 0 && (
                            <div className="text-[10px] text-slate-400 max-w-[160px] leading-tight">
                              {item.riskFactors.join(', ')}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Đánh giá AI & Gợi ý */}
                      <td className="py-3.5 px-3.5">
                        <div className="bg-slate-50/90 border border-slate-200/80 rounded-xl p-2.5 space-y-1">
                          <div className="text-slate-700 font-medium leading-snug flex items-start gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
                            <span>{item.aiAssessment}</span>
                          </div>
                          <div className="text-[11px] text-teal-800 font-semibold pl-5">
                            ➔ Gợi ý: {item.aiActionSuggestion}
                          </div>
                        </div>
                      </td>

                      {/* Chi tiết ngày vắng / Lý do */}
                      <td className="py-3.5 px-3.5">
                        {item.periodDetails.length === 0 ? (
                          <span className="text-slate-400 italic text-[11px]">Đi học đầy đủ</span>
                        ) : (
                          <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                            {item.periodDetails.map((d, dIdx) => (
                              <span
                                key={dIdx}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                                  d.isUnexcused
                                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                                    : d.status.includes('Vắng')
                                    ? 'bg-teal-50 text-teal-800 border-teal-200'
                                    : 'bg-amber-50 text-amber-800 border-amber-200'
                                }`}
                              >
                                <strong>{d.dateVN}:</strong> {d.status} {d.reason ? `(${d.reason})` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
