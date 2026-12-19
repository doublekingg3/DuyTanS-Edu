import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Student, UserAccount, SchoolClass, AppSettings, AttendanceHoliday, defaultSettings } from '../data';
import { 
  Calendar, 
  CalendarOff,
  CalendarCheck,
  Search, 
  CheckCircle, 
  XCircle, 
  Clock, 
  AlertCircle, 
  Check, 
  Users, 
  Percent,
  FileSpreadsheet,
  Download,
  HelpCircle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  RotateCcw,
  Edit2,
  X,
  BarChart3,
  ArrowRight,
  Lock,
  Unlock,
  History,
  MoreHorizontal
} from 'lucide-react';
import { useAlert } from '../contexts/AlertContext';
import { canUserEdit } from '../lib/permissions';
import AttendanceAnalyticsReport from './AttendanceAnalyticsReport';
import AttendanceHolidayManagerModal from './AttendanceHolidayManagerModal';
import CancelAttendanceModal from './CancelAttendanceModal';
import AttendanceLockModal from './AttendanceLockModal';
import AttendanceHistoryModal from './AttendanceHistoryModal';
import { recordAttendanceHistoryLog } from '../lib/attendanceHistoryUtils';
import {
  getAttendanceDayInfo,
  isAttendanceDayBlocked,
  formatDateVN,
  getDayNameVi,
  deleteSingleStudentAttendanceInFirestore
} from '../lib/attendanceScheduleUtils';

interface TeacherAttendanceProps {
  role?: string;
  user?: UserAccount;
  classes?: SchoolClass[];
  students: Student[];
  allStudents?: Student[];
  classId: string;
  className?: string;
  onEditStudent: (student: Student) => void;
  enableAttendanceAnalytics?: boolean;
  settings?: AppSettings;
  onUpdateSettings?: (newSettings: AppSettings) => Promise<void> | void;
}

const getLocalDateISO = (date: Date = new Date()) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const QUICK_REASONS = {
  absent: ['Có phép', 'Nghỉ ốm', 'Không phép', 'Việc gia đình'],
  late: ['Kẹt xe', 'Xe hỏng', 'Ngủ quên', 'Lý do khác'],
  leave_early: ['PH đón sớm', 'Bị mệt', 'Khám bệnh', 'Việc gấp']
};

export default function TeacherAttendance({
  role,
  user,
  classes,
  students,
  allStudents,
  classId,
  className = '',
  onEditStudent,
  enableAttendanceAnalytics = false,
  settings,
  onUpdateSettings
}: TeacherAttendanceProps) {
  const { showAlert } = useAlert();
  const currentClass = classes?.find(c => c.id === classId);
  const canEditAttendance = canUserEdit(user, role, 'attendance');
  const isAdminOrBGH = (role === 'admin' || user?.role === 'admin') && canEditAttendance;
  const isHomeroom = 
    canEditAttendance && (
      role === 'admin' || 
      user?.homeroomClasses?.includes(classId) || 
      Boolean(currentClass && user?.fullName && currentClass.homeroomTeacher === user.fullName) ||
      user?.subjectClasses?.includes(classId)
    );

  const holidays: AttendanceHoliday[] = useMemo(
    () => settings?.attendanceHolidays || [],
    [settings?.attendanceHolidays]
  );

  const [attendanceDate, setAttendanceDate] = useState(() => getLocalDateISO());
  const [currentTime, setCurrentTime] = useState<Date>(() => new Date());
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'present' | 'absent' | 'late' | 'leave_early' | 'unmarked'>('all');
  const [editingReasonStudentId, setEditingReasonStudentId] = useState<string | null>(null);
  const [reasonInput, setReasonInput] = useState('');

  // Cập nhật đồng hồ thời gian thực mỗi 15 giây để tự động khóa điểm danh đúng mốc giờ BGH cấu hình
  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentTime(new Date());
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  // Cấu hình khung giờ mở & khóa điểm danh linh hoạt từ Firebase (mặc định bật, 06:30 - 07:45)
  const attendanceLockEnabled = settings?.attendanceLockEnabled ?? true;
  const attendanceOpenTime = useMemo(() => {
    const raw = settings?.attendanceOpenTime;
    if (raw && /^\d{2}:\d{2}$/.test(raw)) {
      const [h, m] = raw.split(':').map(Number);
      if (!isNaN(h) && !isNaN(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        return raw;
      }
    }
    return '06:30';
  }, [settings?.attendanceOpenTime]);

  const attendanceLockTime = useMemo(() => {
    const raw = settings?.attendanceLockTime;
    if (raw && /^\d{2}:\d{2}$/.test(raw)) {
      const [h, m] = raw.split(':').map(Number);
      if (!isNaN(h) && !isNaN(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
        return raw;
      }
    }
    return '07:45';
  }, [settings?.attendanceLockTime]);

  // Khoá điểm danh ngoài khung giờ quy định đối với Giáo viên (BGH / Admin vẫn điểm danh bình thường)
  const isTeacherRole = role !== 'admin' && user?.role !== 'admin';
  const todayISO = getLocalDateISO(currentTime);
  const [openHour, openMinute] = attendanceOpenTime.split(':').map(Number);
  const [lockHour, lockMinute] = attendanceLockTime.split(':').map(Number);
  const nowTotalSeconds =
    currentTime.getHours() * 3600 + currentTime.getMinutes() * 60 + currentTime.getSeconds();
  const openTotalSeconds = openHour * 3600 + openMinute * 60;
  const lockTotalSeconds = lockHour * 3600 + lockMinute * 60;

  const isBeforeOpenTime = nowTotalSeconds < openTotalSeconds;
  const isAfterCutoff = nowTotalSeconds > lockTotalSeconds;

  const lockReason: 'none' | 'past_day' | 'future_day' | 'before_open' | 'after_cutoff' =
    !attendanceLockEnabled || !isTeacherRole
      ? 'none'
      : attendanceDate < todayISO
      ? 'past_day'
      : attendanceDate > todayISO
      ? 'future_day'
      : isBeforeOpenTime
      ? 'before_open'
      : isAfterCutoff
      ? 'after_cutoff'
      : 'none';

  const isLockedByCutoff = lockReason !== 'none';
  const currentTimeDisplay = currentTime.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });

  const lockTooltipText =
    lockReason === 'before_open'
      ? `Chưa đến giờ mở điểm danh (${attendanceOpenTime}). Khung giờ: ${attendanceOpenTime} – ${attendanceLockTime}`
      : lockReason === 'future_day'
      ? `Chưa đến ngày điểm danh (Chỉ điểm danh trong khung ${attendanceOpenTime} – ${attendanceLockTime} của ngày học)`
      : `Đã khóa điểm danh sau ${attendanceLockTime} đối với Giáo viên`;

  const lockAlertMessage =
    lockReason === 'before_open'
      ? `Chưa đến giờ mở điểm danh (${attendanceOpenTime}). Khung giờ điểm danh cho Giáo viên là ${attendanceOpenTime} – ${attendanceLockTime}.`
      : lockReason === 'future_day'
      ? `Chưa đến ngày điểm danh. Giáo viên chỉ điểm danh trong khung giờ ${attendanceOpenTime} – ${attendanceLockTime} của ngày hôm đó.`
      : `Đã khóa điểm danh sau ${attendanceLockTime} đối với Giáo viên. Vui lòng liên hệ Ban Giám Hiệu (BGH) để cập nhật.`;

  // Chế độ xem Báo cáo thống kê & Cảnh báo sớm (chỉ dành cho GV và BGH)
  const [showAnalyticsReport, setShowAnalyticsReport] = useState(false);

  // Modal BGH & Lịch sử điểm danh + Menu dropdown "Thêm"
  const [showHolidayModal, setShowHolidayModal] = useState(false);
  const [showCancelAttendanceModal, setShowCancelAttendanceModal] = useState(false);
  const [showLockModal, setShowLockModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showMoreMenu) return;
    const handleOutside = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowMoreMenu(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showMoreMenu]);

  // Thông tin tài khoản đang thực hiện điểm danh (để ghi Lịch sử điểm danh: GV nào hay BGH)
  const currentActorRole =
    role === 'admin' || user?.role === 'admin'
      ? 'admin'
      : (user?.role || role || 'teacher');
  const currentActorName =
    user?.fullName || (currentActorRole === 'admin' ? 'Ban Giám Hiệu' : 'Giáo viên');
  const currentActorId = user?.id || '';
  const activeClassDisplayName = className || currentClass?.name || 'Lớp học';

  // Modal Xuất Excel theo Ngày / Tuần / Tháng
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportStartDate, setExportStartDate] = useState(() => getLocalDateISO());
  const [exportEndDate, setExportEndDate] = useState(() => getLocalDateISO());
  const [exportClassId, setExportClassId] = useState<string>(classId);
  const [exportScope, setExportScope] = useState<'all' | 'absent_late' | 'absent_only' | 'late_only'>('all');

  // Sắp xếp học sinh theo STT
  const sortedStudents = useMemo(() => {
    return [...students].sort((a, b) => (a.stt || 0) - (b.stt || 0));
  }, [students]);

  // Trạng thái ngày đang chọn (Nghỉ lễ / Học bù Thứ 7 / Cuối tuần thường / Ngày học bình thường)
  const dayInfo = useMemo(
    () => getAttendanceDayInfo(attendanceDate, holidays),
    [attendanceDate, holidays]
  );

  // Đếm xem ngày đang xem có bản ghi điểm danh nào đang tồn tại không (hữu ích khi lỡ điểm danh nhầm vào ngày nghỉ lễ)
  const rawMarkedCountOnDate = useMemo(() => {
    return sortedStudents.filter(s => Boolean(s.attendanceRecords?.[attendanceDate]?.status)).length;
  }, [sortedStudents, attendanceDate]);

  // Thống kê điểm danh cho ngày được chọn (Nếu là ngày nghỉ lễ hoặc cuối tuần thường -> không tính vắng/điểm danh)
  const stats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let absentWithPermission = 0;
    let absentNoPermission = 0;
    let late = 0;
    let leaveEarly = 0;
    let unmarked = 0;

    if (!dayInfo.isBlocked) {
      sortedStudents.forEach(s => {
        const record = s.attendanceRecords?.[attendanceDate];
        if (!record || !record.status) {
          unmarked++;
        } else if (record.status === 'present') {
          present++;
        } else if (record.status === 'absent') {
          absent++;
          const reason = record.reason?.toLowerCase() || '';
          if (reason.includes('phép') || reason.includes('p') || reason.includes('om') || reason.includes('ốm')) {
            absentWithPermission++;
          } else {
            absentNoPermission++;
          }
        } else if (record.status === 'late') {
          late++;
        } else if (record.status === 'leave_early') {
          leaveEarly++;
        }
      });
    }

    const total = sortedStudents.length;
    const rate = total > 0 ? Math.round((present / total) * 100) : 0;

    return {
      total,
      present,
      absent,
      absentWithPermission,
      absentNoPermission,
      late,
      leaveEarly,
      unmarked,
      rate
    };
  }, [sortedStudents, attendanceDate, dayInfo.isBlocked]);

  // Lọc học sinh
  const filteredStudents = useMemo(() => {
    return sortedStudents.filter(student => {
      const matchSearch = 
        student.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        student.code.toLowerCase().includes(searchTerm.toLowerCase());
      
      if (!matchSearch) return false;

      const record = dayInfo.isBlocked ? undefined : student.attendanceRecords?.[attendanceDate];
      const status = record?.status;

      if (statusFilter === 'all') return true;
      if (statusFilter === 'unmarked') return !status;
      return status === statusFilter;
    });
  }, [sortedStudents, searchTerm, statusFilter, attendanceDate, dayInfo.isBlocked]);

  // Lưu danh sách ngày nghỉ lễ & học bù lên Firebase qua onUpdateSettings
  const handleSaveHolidays = async (nextHolidays: AttendanceHoliday[]) => {
    if (!onUpdateSettings) {
      throw new Error('Không tìm thấy hàm đồng bộ cấu hình hệ thống.');
    }
    const baseSettings: AppSettings = settings || defaultSettings;
    await onUpdateSettings({
      ...baseSettings,
      attendanceHolidays: nextHolidays
    });
  };

  // Lưu cấu hình khung giờ mở & khóa điểm danh linh hoạt lên Firebase qua onUpdateSettings
  const handleSaveLockSettings = async (enabled: boolean, openTimeStr: string, lockTimeStr: string) => {
    if (!onUpdateSettings) {
      throw new Error('Không tìm thấy hàm đồng bộ cấu hình hệ thống.');
    }
    const baseSettings: AppSettings = settings || defaultSettings;
    await onUpdateSettings({
      ...baseSettings,
      attendanceLockEnabled: enabled,
      attendanceOpenTime: openTimeStr,
      attendanceLockTime: lockTimeStr
    });
  };

  // Cập nhật trạng thái điểm danh
  const handleStatusChange = async (student: Student, newStatus: 'present' | 'absent' | 'late' | 'leave_early') => {
    if (isLockedByCutoff) {
      showAlert(lockAlertMessage, 'error');
      return;
    }

    if (dayInfo.isBlocked) {
      if (dayInfo.isHoliday) {
        showAlert(`Ngày ${formattedDisplayDate} là ngày nghỉ lễ (${dayInfo.holiday?.title || 'Nghỉ lễ'}) — Không điểm danh và không tính ngày vắng.`, 'info');
      } else {
        showAlert('Không thể điểm danh vào ngày cuối tuần (Thứ 7 & Chủ nhật), trừ ngày học bù được BGH mở.', 'error');
      }
      return;
    }

    // Chỉ vai trò Admin có quyền bấm nút "Có mặt"
    if (newStatus === 'present' && role !== 'admin') {
      showAlert('Chỉ tài khoản Admin mới có quyền bấm nút Có mặt.', 'error');
      return;
    }

    const currentRecords = student.attendanceRecords || {};
    const existingForDate = currentRecords[attendanceDate];
    
    // Bấm lần thứ 2 (khi đã có trạng thái này) -> Tắt điểm danh / Hủy đánh dấu (xoá triệt để trên Firestore)
    if (existingForDate?.status === newStatus) {
      const unmarkTimeStr = new Date().toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      });
      try {
        await deleteSingleStudentAttendanceInFirestore(student.id, attendanceDate);
      } catch (err) {
        console.error('Lỗi xoá điểm danh 1 học sinh:', err);
        const newRecords = { ...currentRecords };
        delete newRecords[attendanceDate];
        onEditStudent({
          ...student,
          attendanceRecords: newRecords
        });
      }
      void recordAttendanceHistoryLog({
        date: attendanceDate,
        time: unmarkTimeStr,
        classId: student.classId || classId,
        className: activeClassDisplayName,
        actorName: currentActorName,
        actorRole: currentActorRole,
        actorId: currentActorId || undefined,
        actionType: 'unmark_student',
        studentId: student.id,
        studentName: student.fullName
      });
      return;
    }

    const timeStr = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });

    const updatedStudent: Student = {
      ...student,
      attendanceRecords: {
        ...currentRecords,
        [attendanceDate]: {
          status: newStatus,
          reason: newStatus === 'present' ? '' : (existingForDate?.reason || ''),
          time: timeStr,
          markedBy: currentActorName,
          markedByRole: currentActorRole,
          ...(currentActorId ? { markedById: currentActorId } : {})
        }
      }
    };

    onEditStudent(updatedStudent);
    void recordAttendanceHistoryLog({
      date: attendanceDate,
      time: timeStr,
      classId: student.classId || classId,
      className: activeClassDisplayName,
      actorName: currentActorName,
      actorRole: currentActorRole,
      actorId: currentActorId || undefined,
      actionType: 'mark_student',
      studentId: student.id,
      studentName: student.fullName,
      status: newStatus
    });
  };

  // Cập nhật lý do
  const handleSaveReason = (student: Student, reason: string) => {
    if (dayInfo.isBlocked || isLockedByCutoff) {
      if (isLockedByCutoff) {
        showAlert(lockAlertMessage, 'error');
      }
      return;
    }
    const currentRecords = student.attendanceRecords || {};
    const timeStr = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    const existingForDate = currentRecords[attendanceDate] || { status: 'absent', time: timeStr };

    const updatedStudent: Student = {
      ...student,
      attendanceRecords: {
        ...currentRecords,
        [attendanceDate]: {
          ...existingForDate,
          reason: reason.trim(),
          markedBy: existingForDate.markedBy || currentActorName,
          markedByRole: existingForDate.markedByRole || currentActorRole,
          ...(existingForDate.markedById || currentActorId
            ? { markedById: existingForDate.markedById || currentActorId }
            : {})
        }
      }
    };

    onEditStudent(updatedStudent);
    void recordAttendanceHistoryLog({
      date: attendanceDate,
      time: timeStr,
      classId: student.classId || classId,
      className: activeClassDisplayName,
      actorName: currentActorName,
      actorRole: currentActorRole,
      actorId: currentActorId || undefined,
      actionType: 'update_reason',
      studentId: student.id,
      studentName: student.fullName,
      status: existingForDate.status,
      reason: reason.trim()
    });
    setEditingReasonStudentId(null);
  };

  // Thay đổi ngày (lùi / tiến) - Tự động bỏ qua cuối tuần thường & ngày nghỉ lễ, nhưng DỪNG ở ngày Thứ 7 học bù!
  const changeDateByDays = (delta: number) => {
    const [y, m, d] = attendanceDate.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const step = delta >= 0 ? 1 : -1;

    date.setDate(date.getDate() + step);

    let guard = 0;
    while (isAttendanceDayBlocked(getLocalDateISO(date), holidays) && guard < 60) {
      date.setDate(date.getDate() + step);
      guard++;
    }

    setAttendanceDate(getLocalDateISO(date));
  };

  const handleSetToday = () => {
    const date = new Date();
    // Nếu hôm nay là ngày học bù (kể cả Thứ 7) -> giữ nguyên hôm nay!
    // Nếu hôm nay là cuối tuần thường -> lùi về ngày học gần nhất
    let guard = 0;
    while (
      getAttendanceDayInfo(getLocalDateISO(date), holidays).isWeekend &&
      !getAttendanceDayInfo(getLocalDateISO(date), holidays).isMakeupDay &&
      guard < 7
    ) {
      date.setDate(date.getDate() - 1);
      guard++;
    }
    setAttendanceDate(getLocalDateISO(date));
  };

  const handleDateSelect = (selectedDateStr: string) => {
    if (!selectedDateStr) return;
    const info = getAttendanceDayInfo(selectedDateStr, holidays);

    if (info.isMakeupDay) {
      setAttendanceDate(selectedDateStr);
      showAlert(
        `Ngày ${formatDateVN(selectedDateStr)} (${info.dayNameVi}) là NGÀY HỌC BÙ cho "${info.makeupForHoliday?.title || 'lịch nghỉ'}" — Đã mở điểm danh!`,
        'success'
      );
      return;
    }

    if (info.isHoliday) {
      setAttendanceDate(selectedDateStr);
      showAlert(
        `Ngày ${formatDateVN(selectedDateStr)} thuộc lịch nghỉ: "${info.holiday?.title}" — Không điểm danh và không tính ngày vắng.`,
        'info'
      );
      return;
    }

    if (info.isWeekend) {
      // BGH vẫn có thể xem ngày cuối tuần để kiểm tra/huỷ nếu lỡ điểm danh nhầm; giáo viên tự chuyển về Thứ 6
      if (isAdminOrBGH) {
        setAttendanceDate(selectedDateStr);
        showAlert(
          `${info.dayNameVi} (${formatDateVN(selectedDateStr)}) là cuối tuần (chưa cài lịch học bù) — Đang khóa điểm danh.`,
          'info'
        );
      } else {
        const [y, m, d] = selectedDateStr.split('-').map(Number);
        const date = new Date(y, m - 1, d);
        if (date.getDay() === 6) date.setDate(date.getDate() - 1);
        else if (date.getDay() === 0) date.setDate(date.getDate() - 2);
        showAlert('Điểm danh chỉ thực hiện từ Thứ 2 đến Thứ 6 (trừ ngày Thứ 7 học bù do BGH mở). Đã tự động chuyển về Thứ 6.', 'info');
        setAttendanceDate(getLocalDateISO(date));
      }
      return;
    }

    setAttendanceDate(selectedDateStr);
  };

  const isToday = attendanceDate === getLocalDateISO();

  // Điểm danh nhanh: Đánh dấu tất cả có mặt
  const handleMarkAllPresent = () => {
    if (isLockedByCutoff) {
      showAlert(lockAlertMessage, 'error');
      return;
    }

    if (dayInfo.isBlocked) {
      showAlert(
        dayInfo.isHoliday
          ? `Ngày ${formattedDisplayDate} là ngày nghỉ lễ (${dayInfo.holiday?.title}) — Không thể điểm danh.`
          : 'Không thể điểm danh vào ngày cuối tuần (trừ ngày học bù do BGH mở).',
        'error'
      );
      return;
    }

    if (sortedStudents.length === 0) {
      showAlert('Lớp chưa có học sinh để điểm danh', 'error');
      return;
    }

    const timeStr = new Date().toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    sortedStudents.forEach(student => {
      const currentRecords = student.attendanceRecords || {};
      const updatedStudent: Student = {
        ...student,
        attendanceRecords: {
          ...currentRecords,
          [attendanceDate]: {
            status: 'present',
            reason: '',
            time: timeStr,
            markedBy: currentActorName,
            markedByRole: currentActorRole,
            ...(currentActorId ? { markedById: currentActorId } : {})
          }
        }
      };
      onEditStudent(updatedStudent);
    });

    void recordAttendanceHistoryLog({
      date: attendanceDate,
      time: timeStr,
      classId,
      className: activeClassDisplayName,
      actorName: currentActorName,
      actorRole: currentActorRole,
      actorId: currentActorId || undefined,
      actionType: 'mark_all_present',
      status: 'present',
      affectedCount: sortedStudents.length
    });

    showAlert(`Đã điểm danh Có mặt cho toàn bộ ${sortedStudents.length} học sinh ngày ${formattedDisplayDate}`, 'success');
  };

  // Quick preset helper for export modal
  const handleSetPreset = (preset: 'selected' | 'today' | 'last7' | 'week' | 'month') => {
    const today = getLocalDateISO();
    if (preset === 'selected') {
      setExportStartDate(attendanceDate);
      setExportEndDate(attendanceDate);
    } else if (preset === 'today') {
      setExportStartDate(today);
      setExportEndDate(today);
    } else if (preset === 'last7') {
      const d = new Date();
      d.setDate(d.getDate() - 6);
      setExportStartDate(getLocalDateISO(d));
      setExportEndDate(today);
    } else if (preset === 'week') {
      const now = new Date();
      const day = now.getDay();
      const diffToMonday = now.getDate() - day + (day === 0 ? -6 : 1);
      const monday = new Date(now.setDate(diffToMonday));
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      setExportStartDate(getLocalDateISO(monday));
      setExportEndDate(getLocalDateISO(sunday));
    } else if (preset === 'month') {
      const now = new Date();
      const y = now.getFullYear();
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const start = `${y}-${m}-01`;
      setExportStartDate(start);
      setExportEndDate(today);
    }
  };

  const handleOpenExportModal = () => {
    setExportStartDate(attendanceDate);
    setExportEndDate(attendanceDate);
    setExportClassId(classId);
    setShowExportModal(true);
  };

  const exportTargetStudents = useMemo(() => {
    const pool = (allStudents && allStudents.length > 0) ? allStudents : students;
    if (exportClassId === 'all') {
      return pool.filter(s => !s.isDeleted);
    }
    return pool.filter(s => !s.isDeleted && s.classId === exportClassId);
  }, [allStudents, students, exportClassId]);

  const exportRangeRecords = useMemo(() => {
    if (!exportStartDate || !exportEndDate) return [];
    const start = exportStartDate <= exportEndDate ? exportStartDate : exportEndDate;
    const end = exportStartDate <= exportEndDate ? exportEndDate : exportStartDate;

    const classMap = new Map<string, string>();
    (classes || []).forEach(c => classMap.set(c.id, c.name));

    const list: Array<{
      date: string;
      dateDisplay: string;
      student: Student;
      className: string;
      status: 'present' | 'absent' | 'late' | 'leave_early' | 'unmarked';
      statusText: string;
      absentType?: 'excused' | 'unexcused';
      statusLabel: string;
      reason: string;
      time?: string;
      parentName: string;
      parentPhone: string;
    }> = [];

    const parseAbsentType = (reason: string = '') => {
      const rLower = reason.toLowerCase().trim();
      if (
        rLower.includes('không phép') || 
        rLower === 'kp' || 
        rLower === 'k' || 
        rLower.startsWith('kp ') || 
        rLower.includes('(không phép)')
      ) {
        return { type: 'unexcused' as const, label: 'Vắng không phép' };
      }
      if (
        rLower.includes('có phép') || 
        rLower.includes('phép') || 
        rLower === 'p' || 
        rLower.startsWith('p ') || 
        rLower.includes('ốm') || 
        rLower.includes('bệnh') || 
        rLower.includes('xin') ||
        rLower.length > 0
      ) {
        return { type: 'excused' as const, label: 'Vắng có phép' };
      }
      return { type: 'unexcused' as const, label: 'Vắng không phép' };
    };

    exportTargetStudents.forEach(s => {
      const targetClassName = classMap.get(s.classId) || className || 'Lớp';
      const records = s.attendanceRecords || {};

      if (start === end) {
        if (isAttendanceDayBlocked(start, holidays)) return;
        const rec = records[start];
        const status = rec?.status || 'unmarked';
        const isAbsent = status === 'absent';
        const isLate = status === 'late' || status === 'leave_early';

        if (exportScope === 'absent_only' && !isAbsent) return;
        if (exportScope === 'late_only' && !isLate) return;
        if (exportScope === 'absent_late' && !isAbsent && !isLate) return;

        let statusText = 'Chưa điểm danh';
        let statusLabel = 'Chưa điểm danh';
        let absentType: 'excused' | 'unexcused' | undefined = undefined;

        if (status === 'present') {
          statusText = 'Có mặt';
          statusLabel = 'Có mặt';
        } else if (isAbsent) {
          statusText = 'Vắng mặt';
          const p = parseAbsentType(rec?.reason);
          absentType = p.type;
          statusLabel = p.label;
        } else if (status === 'late') {
          statusText = 'Đi trễ';
          statusLabel = 'Đi trễ';
        } else if (status === 'leave_early') {
          statusText = 'Về sớm';
          statusLabel = 'Về sớm';
        }

        const [y, m, d] = start.split('-');
        list.push({
          date: start,
          dateDisplay: `${d}/${m}/${y}`,
          student: s,
          className: targetClassName,
          status,
          statusText,
          absentType,
          statusLabel,
          reason: rec?.reason || '',
          time: rec?.time || '',
          parentName: s.parentName || 'Phụ huynh',
          parentPhone: s.parentPhone || s.phone || ''
        });
      } else {
        Object.entries(records).forEach(([dStr, rec]) => {
          if (dStr >= start && dStr <= end && rec && !isAttendanceDayBlocked(dStr, holidays)) {
            const isAbsent = rec.status === 'absent';
            const isLate = rec.status === 'late' || rec.status === 'leave_early';

            if (exportScope === 'absent_only' && !isAbsent) return;
            if (exportScope === 'late_only' && !isLate) return;
            if (exportScope === 'absent_late' && !isAbsent && !isLate) return;

            let statusText = 'Có mặt';
            let statusLabel = 'Có mặt';
            let absentType: 'excused' | 'unexcused' | undefined = undefined;

            if (rec.status === 'present') {
              statusText = 'Có mặt';
              statusLabel = 'Có mặt';
            } else if (isAbsent) {
              statusText = 'Vắng mặt';
              const p = parseAbsentType(rec.reason);
              absentType = p.type;
              statusLabel = p.label;
            } else if (rec.status === 'late') {
              statusText = 'Đi trễ';
              statusLabel = 'Đi trễ';
            } else if (rec.status === 'leave_early') {
              statusText = 'Về sớm';
              statusLabel = 'Về sớm';
            }

            const [y, m, d] = dStr.split('-');
            list.push({
              date: dStr,
              dateDisplay: `${d}/${m}/${y}`,
              student: s,
              className: targetClassName,
              status: rec.status,
              statusText,
              absentType,
              statusLabel,
              reason: rec.reason || '',
              time: rec.time || '',
              parentName: s.parentName || 'Phụ huynh',
              parentPhone: s.parentPhone || s.phone || ''
            });
          }
        });
      }
    });

    list.sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      if (dateCmp !== 0) return dateCmp;
      const classCmp = a.className.localeCompare(b.className, 'vi', { numeric: true });
      if (classCmp !== 0) return classCmp;
      return (a.student.stt || 0) - (b.student.stt || 0);
    });

    return list;
  }, [exportStartDate, exportEndDate, exportTargetStudents, exportClassId, exportScope, classes, className, holidays]);

  const exportStats = useMemo(() => {
    let presentCount = 0;
    let excusedCount = 0;
    let unexcusedCount = 0;
    let lateCount = 0;
    let unmarkedCount = 0;

    exportRangeRecords.forEach(r => {
      if (r.status === 'present') presentCount++;
      else if (r.status === 'absent') {
        if (r.absentType === 'excused') excusedCount++;
        else unexcusedCount++;
      } else if (r.status === 'late' || r.status === 'leave_early') {
        lateCount++;
      } else {
        unmarkedCount++;
      }
    });

    return {
      total: exportRangeRecords.length,
      presentCount,
      excusedCount,
      unexcusedCount,
      lateCount,
      unmarkedCount
    };
  }, [exportRangeRecords]);

  // Xuất báo cáo điểm danh ra Excel theo khoảng ngày
  const handleExecuteRangeExport = async () => {
    if (exportRangeRecords.length === 0) {
      showAlert('Không có bản ghi điểm danh nào trong khoảng thời gian đã chọn để xuất file.', 'info');
      return;
    }

    try {
      const XLSX = await import('xlsx');
      const start = exportStartDate <= exportEndDate ? exportStartDate : exportEndDate;
      const end = exportStartDate <= exportEndDate ? exportEndDate : exportStartDate;
      const startVN = start.split('-').reverse().join('/');
      const endVN = end.split('-').reverse().join('/');

      const selectedClassName = exportClassId === 'all' 
        ? 'Toàn trường' 
        : (classes?.find(c => c.id === exportClassId)?.name || className || 'Lớp');

      const headers = [
        'STT',
        'Ngày',
        'Lớp',
        'Mã Học Sinh',
        'Họ và Tên Học Sinh',
        'Trạng Thái',
        'Phân Loại',
        'Lý Do / Ghi Chú',
        'Họ Tên Phụ Huynh',
        'Số Điện Thoại Phụ Huynh',
        'Giờ Ghi Nhận'
      ];

      const data = exportRangeRecords.map((r, index) => [
        index + 1,
        r.dateDisplay,
        r.className,
        r.student.code || `HS-${(r.student.stt || index + 1).toString().padStart(3, '0')}`,
        r.student.fullName,
        r.statusText,
        r.statusLabel,
        r.reason || '',
        r.parentName,
        r.parentPhone || 'Chưa cập nhật',
        r.time || 'Trong ngày'
      ]);

      const titleText = startVN === endVN
        ? `BÁO CÁO ĐIỂM DANH & CHUYÊN CẦN NGÀY ${startVN} - ${selectedClassName.toUpperCase()}`
        : `BÁO CÁO ĐIỂM DANH & CHUYÊN CẦN (TỪ ${startVN} ĐẾN ${endVN}) - ${selectedClassName.toUpperCase()}`;

      const summaryLine = `Phạm vi: ${selectedClassName} | Tổng bản ghi: ${exportRangeRecords.length} (Có mặt: ${exportStats.presentCount}, Vắng có phép: ${exportStats.excusedCount}, Vắng không phép: ${exportStats.unexcusedCount}, Đi trễ/Về sớm: ${exportStats.lateCount})`;

      const ws = XLSX.utils.aoa_to_sheet([
        [titleText],
        [summaryLine],
        [`Thời gian xuất file: ${new Date().toLocaleString('vi-VN')}`],
        [],
        headers,
        ...data
      ]);

      ws['!cols'] = [
        { wch: 6 },
        { wch: 14 },
        { wch: 12 },
        { wch: 15 },
        { wch: 25 },
        { wch: 15 },
        { wch: 18 },
        { wch: 30 },
        { wch: 22 },
        { wch: 18 },
        { wch: 14 }
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Chi_Tiet_Diem_Danh');

      // Thêm Sheet 2: Bảng tổng hợp theo từng học sinh
      if (exportTargetStudents.length > 0) {
        const studentSummaryData = exportTargetStudents.map((s, idx) => {
          let sPresent = 0;
          let sExcused = 0;
          let sUnexcused = 0;
          let sLate = 0;

          if (s.attendanceRecords) {
            Object.entries(s.attendanceRecords).forEach(([dStr, rec]) => {
              if (dStr >= start && dStr <= end && rec && !isAttendanceDayBlocked(dStr, holidays)) {
                if (rec.status === 'present') sPresent++;
                else if (rec.status === 'absent') {
                  const rLower = (rec.reason || '').toLowerCase().trim();
                  if (
                    rLower.includes('không phép') || 
                    rLower === 'kp' || 
                    rLower === 'k' || 
                    rLower.startsWith('kp ') || 
                    rLower.includes('(không phép)')
                  ) {
                    sUnexcused++;
                  } else {
                    sExcused++;
                  }
                } else if (rec.status === 'late' || rec.status === 'leave_early') {
                  sLate++;
                }
              }
            });
          }

          const totalDays = sPresent + sExcused + sUnexcused;
          const rate = totalDays > 0 ? Math.round((sPresent / totalDays) * 100) : 100;

          return [
            idx + 1,
            s.code || `HS-${(s.stt || idx + 1).toString().padStart(3, '0')}`,
            s.fullName,
            classes?.find(c => c.id === s.classId)?.name || className || 'Lớp',
            sPresent,
            sExcused,
            sUnexcused,
            sLate,
            `${rate}%`
          ];
        });

        const summaryHeaders = [
          'STT',
          'Mã Học Sinh',
          'Họ và Tên Học Sinh',
          'Lớp',
          'Số buổi có mặt',
          'Vắng có phép',
          'Vắng không phép',
          'Đi trễ / Về sớm',
          'Tỷ lệ chuyên cần (%)'
        ];

        const wsSummary = XLSX.utils.aoa_to_sheet([
          [`BẢNG TỔNG HỢP CHUYÊN CẦN HỌC SINH (TỪ ${startVN} ĐẾN ${endVN})`],
          [`Lớp: ${selectedClassName} | Sĩ số: ${exportTargetStudents.length} học sinh`],
          [],
          summaryHeaders,
          ...studentSummaryData
        ]);

        wsSummary['!cols'] = [
          { wch: 6 },
          { wch: 15 },
          { wch: 25 },
          { wch: 12 },
          { wch: 16 },
          { wch: 16 },
          { wch: 16 },
          { wch: 16 },
          { wch: 20 }
        ];

        XLSX.utils.book_append_sheet(wb, wsSummary, 'Tong_Hop_Hoc_Sinh');
      }

      const safeStart = start.replace(/-/g, '_');
      const safeEnd = end.replace(/-/g, '_');
      const safeClassName = selectedClassName.replace(/[^a-zA-Z0-9]/g, '_');
      XLSX.writeFile(wb, `Diem_Danh_${safeClassName}_${safeStart}_den_${safeEnd}.xlsx`);

      showAlert('Xuất báo cáo điểm danh thành công!', 'success');
      setShowExportModal(false);
    } catch (err) {
      console.error(err);
      showAlert('Lỗi khi xuất file Excel điểm danh.', 'error');
    }
  };

  const formattedDisplayDate = useMemo(() => {
    try {
      const [y, m, d] = attendanceDate.split('-');
      return `${d}/${m}/${y}`;
    } catch {
      return attendanceDate;
    }
  }, [attendanceDate]);

  return (
    <div className="flex flex-col h-full bg-[#f8fafc] relative p-3 sm:p-4 md:p-6 pb-28 md:pb-6 overflow-y-auto">
      {/* Top Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-3 sm:mb-4 gap-2.5 sm:gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <h2 className="text-lg sm:text-2xl font-bold font-display text-slate-800 tracking-tight">
              Điểm danh {className ? `- Lớp ${className}` : ''}
            </h2>
            <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-teal-100 text-teal-800 border border-teal-200 shrink-0">
              {isToday ? 'Hôm nay' : `Ngày ${formattedDisplayDate}`}
            </span>
            {role !== 'admin' && role !== 'staff' && (
              isHomeroom ? (
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                  GVCN
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0" title="Giáo viên bộ môn có quyền điểm danh các lớp được phân công">
                  GV Bộ môn (Điểm danh)
                </span>
              )
            )}
          </div>
          <p className="text-slate-500 text-xs sm:text-sm mt-0.5">
            Quản lý chuyên cần • Chạm nhanh để điểm danh trực tiếp
          </p>
        </div>

        {/* Date Selector & Action Controls */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
          {/* Quick Date Switcher */}
          <div className="flex items-center justify-between sm:justify-start bg-white border border-slate-200 rounded-xl p-1 shadow-2xs">
            <button
              onClick={() => changeDateByDays(-1)}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors shrink-0"
              title="Ngày hôm trước"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            
            <div className="flex items-center px-1.5 sm:px-2 min-w-0">
              <Calendar className="w-3.5 h-3.5 text-teal-600 mr-1.5 shrink-0" />
              <input 
                type="date" 
                value={attendanceDate}
                onChange={(e) => handleDateSelect(e.target.value)}
                className="bg-transparent text-xs sm:text-sm font-semibold text-slate-700 outline-none cursor-pointer max-w-[130px] sm:max-w-none"
              />
            </div>

            <button
              onClick={() => changeDateByDays(1)}
              className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition-colors shrink-0"
              title="Ngày tiếp theo"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            {!isToday && (
              <button
                onClick={handleSetToday}
                className="ml-1 px-2 py-1 bg-teal-50 hover:bg-teal-100 text-teal-700 text-xs font-semibold rounded-lg transition-colors shrink-0"
                title="Về ngày hôm nay"
              >
                Hôm nay
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {/* Nút BGH: Lên lịch nghỉ lễ & Học bù (Chỉ hiển thị cho BGH / Admin) */}
            {isAdminOrBGH && (
              <button
                type="button"
                onClick={() => setShowHolidayModal(true)}
                className="flex-1 sm:flex-none px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-bold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-2xs whitespace-nowrap cursor-pointer"
                title="BGH lên lịch ngày nghỉ lễ (Tết, lễ...) và xếp lịch học bù (mở điểm danh Thứ 7)"
              >
                <CalendarOff className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Lịch nghỉ lễ</span>
                {holidays.length > 0 && (
                  <span className="px-1.5 py-0.2 text-[10px] font-extrabold rounded-full bg-amber-600 text-white">
                    {holidays.length}
                  </span>
                )}
              </button>
            )}

            {/* Nút gom chức năng "Thêm" (Lịch sử điểm danh, Khoá điểm danh, Huỷ điểm danh) */}
            {role !== 'parent' && (
              <div className="relative flex-1 sm:flex-none" ref={moreMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowMoreMenu(prev => !prev)}
                  className={`w-full sm:w-auto px-3 py-2 font-bold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-2xs whitespace-nowrap cursor-pointer border ${
                    showMoreMenu
                      ? 'bg-slate-800 text-white border-slate-800'
                      : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                  title="Lịch sử điểm danh, Khoá điểm danh & Huỷ điểm danh"
                  aria-expanded={showMoreMenu}
                >
                  <MoreHorizontal className="w-4 h-4 shrink-0" />
                  <span>Thêm</span>
                  <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${showMoreMenu ? 'rotate-180' : ''}`} />
                </button>

                {showMoreMenu && (
                  <div className="absolute right-0 mt-2 w-60 bg-white rounded-2xl shadow-xl border border-slate-200 py-1.5 z-40 animate-in fade-in slide-in-from-top-1 duration-150">
                    {/* Lịch sử điểm danh */}
                    <button
                      type="button"
                      onClick={() => {
                        setShowMoreMenu(false);
                        setShowHistoryModal(true);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-teal-50/70 transition-colors flex items-center gap-2.5 cursor-pointer"
                    >
                      <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center shrink-0">
                        <History className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold text-slate-800">
                          Lịch sử điểm danh
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          Xem GV / BGH điểm danh theo giờ
                        </div>
                      </div>
                    </button>

                    {/* Khoá điểm danh (Chỉ BGH / Admin) */}
                    {isAdminOrBGH && (
                      <>
                        <div className="my-1 border-t border-slate-100" />
                        <button
                          type="button"
                          onClick={() => {
                            setShowMoreMenu(false);
                            setShowLockModal(true);
                          }}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors flex items-center gap-2.5 cursor-pointer"
                        >
                          <div className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                            attendanceLockEnabled
                              ? 'bg-slate-800 border-slate-800 text-amber-300'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-600'
                          }`}>
                            {attendanceLockEnabled ? (
                              <Lock className="w-4 h-4" />
                            ) : (
                              <Unlock className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs sm:text-sm font-bold text-slate-800">
                                Khoá điểm danh
                              </span>
                              <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md ${
                                attendanceLockEnabled
                                  ? 'bg-slate-100 text-slate-700'
                                  : 'bg-emerald-100 text-emerald-700'
                              }`}>
                                {attendanceLockEnabled ? `${attendanceOpenTime}–${attendanceLockTime}` : 'Đang mở'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              Cài đặt giờ mở &amp; khóa cho GV
                            </div>
                          </div>
                        </button>

                        {/* Huỷ điểm danh (Chỉ BGH / Admin) */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowMoreMenu(false);
                            setShowCancelAttendanceModal(true);
                          }}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-rose-50/70 transition-colors flex items-center gap-2.5 cursor-pointer"
                        >
                          <div className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center shrink-0">
                            <RotateCcw className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs sm:text-sm font-bold text-rose-700">
                              Huỷ điểm danh
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              Xoá dữ liệu điểm danh nhầm
                            </div>
                          </div>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Nút Báo cáo thống kê & Cảnh báo sớm (Chỉ hiển thị cho Giáo viên & BGH khi bật trong Cấu hình hệ thống) */}
            {enableAttendanceAnalytics && role !== 'parent' && (
              <button
                type="button"
                onClick={() => setShowAnalyticsReport(prev => !prev)}
                className={`flex-1 sm:flex-none px-3.5 py-2 font-bold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap cursor-pointer ${
                  showAnalyticsReport
                    ? 'bg-indigo-700 text-white ring-2 ring-indigo-300'
                    : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200'
                }`}
                title="Xem báo cáo thống kê học sinh vắng theo tuần, tháng và thang điểm cảnh báo sớm AI"
              >
                <BarChart3 className="w-4 h-4 shrink-0" />
                <span>{showAnalyticsReport ? 'Đóng báo cáo' : 'Báo cáo thống kê'}</span>
              </button>
            )}

            {/* Mark All Present Button */}
            {!(showAnalyticsReport && enableAttendanceAnalytics) && !dayInfo.isBlocked && (
              <button
                type="button"
                onClick={handleMarkAllPresent}
                disabled={isLockedByCutoff}
                className={`flex-1 sm:flex-none px-3.5 py-2 font-semibold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-xs whitespace-nowrap ${
                  isLockedByCutoff
                    ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                    : 'bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white cursor-pointer'
                }`}
                title={
                  isLockedByCutoff
                    ? lockTooltipText
                    : 'Đánh dấu tất cả học sinh có mặt hôm nay'
                }
              >
                {isLockedByCutoff ? (
                  <Lock className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle className="w-4 h-4 shrink-0" />
                )}
                <span>Tất cả có mặt</span>
              </button>
            )}

            {/* Export Excel Button */}
            <button
              onClick={handleOpenExportModal}
              className="px-3 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-semibold text-xs sm:text-sm rounded-xl transition-colors flex items-center justify-center gap-1.5 shadow-2xs shrink-0 whitespace-nowrap cursor-pointer"
              title="Xuất báo cáo điểm danh ra Excel (Tùy chọn ngày, tuần, tháng)"
            >
              <Download className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="hidden sm:inline">Xuất</span> Excel
            </button>
          </div>
        </div>
      </div>

      {/* Banner thông báo KHÓA điểm danh ngoài khung giờ quy định đối với Giáo viên (BGH không bị khóa) */}
      {!(showAnalyticsReport && enableAttendanceAnalytics) && !dayInfo.isBlocked && isLockedByCutoff && (
        <div className={`mb-4 p-3.5 sm:p-4 rounded-2xl border shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
          lockReason === 'before_open' || lockReason === 'future_day'
            ? 'bg-amber-50 border-amber-200'
            : 'bg-rose-50 border-rose-200'
        }`}>
          <div className="flex items-start gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              lockReason === 'before_open' || lockReason === 'future_day'
                ? 'bg-amber-100 text-amber-700'
                : 'bg-rose-100 text-rose-700'
            }`}>
              {lockReason === 'before_open' || lockReason === 'future_day' ? (
                <Clock className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-sm sm:text-base font-bold ${
                  lockReason === 'before_open' || lockReason === 'future_day'
                    ? 'text-amber-950'
                    : 'text-rose-950'
                }`}>
                  {lockReason === 'before_open'
                    ? `Chưa đến giờ mở điểm danh (${attendanceOpenTime})`
                    : lockReason === 'future_day'
                    ? `Chưa đến ngày điểm danh (${formattedDisplayDate})`
                    : `Đã khóa điểm danh sau ${attendanceLockTime} (Chế độ chỉ xem)`}
                </span>
                <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  lockReason === 'before_open' || lockReason === 'future_day'
                    ? 'bg-amber-200/80 text-amber-900'
                    : 'bg-rose-200/80 text-rose-900'
                }`}>
                  Hiện tại: {currentTimeDisplay}
                </span>
              </div>
              <p className={`text-xs mt-0.5 ${
                lockReason === 'before_open' || lockReason === 'future_day'
                  ? 'text-amber-800'
                  : 'text-rose-800'
              }`}>
                Khung giờ mở điểm danh cho Giáo viên là từ <strong className="font-mono">{attendanceOpenTime}</strong> đến <strong className="font-mono">{attendanceLockTime}</strong> mỗi ngày học. Nếu cần cập nhật ngoài khung giờ, vui lòng báo <strong>Ban Giám Hiệu (BGH)</strong> hỗ trợ.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Banner thông báo trạng thái Ngày nghỉ lễ / Ngày học bù (Thứ 7) / Cuối tuần */}
      {!(showAnalyticsReport && enableAttendanceAnalytics) && dayInfo.isHoliday && (
        <div className="mb-4 p-3.5 sm:p-4 rounded-2xl bg-amber-50 border border-amber-300/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <CalendarOff className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm sm:text-base font-bold text-amber-950">
                  Lịch nghỉ: {dayInfo.holiday?.title}
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-200/80 text-amber-900">
                  Không điểm danh • Không tính ngày vắng
                </span>
              </div>
              <p className="text-xs text-amber-800 mt-0.5">
                Thời gian nghỉ: <strong>{formatDateVN(dayInfo.holiday?.startDate)}</strong>
                {dayInfo.holiday?.endDate && dayInfo.holiday.endDate !== dayInfo.holiday.startDate
                  ? <> đến <strong>{formatDateVN(dayInfo.holiday.endDate)}</strong></>
                  : null}
                {dayInfo.holiday?.note ? ` • ${dayInfo.holiday.note}` : ''}
              </p>
              {dayInfo.holiday?.makeupDate && (
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-100/80 border border-emerald-200 px-2.5 py-0.5 rounded-lg">
                    <CalendarCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Lịch học bù: {getDayNameVi(dayInfo.holiday.makeupDate)}, {formatDateVN(dayInfo.holiday.makeupDate)} (Mở điểm danh)
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttendanceDate(dayInfo.holiday!.makeupDate!)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:text-teal-900 underline cursor-pointer"
                  >
                    <span>Sang ngày học bù</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              )}
              {rawMarkedCountOnDate > 0 && isAdminOrBGH && (
                <div className="mt-2 inline-flex flex-wrap items-center gap-2 text-xs text-rose-800 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded-lg">
                  <span className="font-semibold">
                    Phát hiện {rawMarkedCountOnDate} HS trong lớp có dữ liệu điểm danh nhầm ngày này.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowCancelAttendanceModal(true)}
                    className="font-bold text-rose-700 underline hover:text-rose-900 cursor-pointer"
                  >
                    Huỷ điểm danh ngay
                  </button>
                </div>
              )}
            </div>
          </div>

          {isAdminOrBGH && (
            <button
              type="button"
              onClick={() => setShowHolidayModal(true)}
              className="px-3 py-1.5 bg-white hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold rounded-xl transition-colors shrink-0 self-start sm:self-center cursor-pointer"
            >
              Chỉnh sửa lịch nghỉ
            </button>
          )}
        </div>
      )}

      {!(showAnalyticsReport && enableAttendanceAnalytics) && dayInfo.isMakeupDay && (
        <div className="mb-4 p-3.5 sm:p-4 rounded-2xl bg-emerald-50 border border-emerald-300/80 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <CalendarCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm sm:text-base font-bold text-emerald-950">
                  Ngày học bù ({dayInfo.dayNameVi}, {formattedDisplayDate}) — Đã mở điểm danh
                </span>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                  Học bù
                </span>
              </div>
              <p className="text-xs text-emerald-800 mt-0.5">
                Bù cho lịch nghỉ: <strong>{dayInfo.makeupForHoliday?.title}</strong> ({formatDateVN(dayInfo.makeupForHoliday?.startDate)}
                {dayInfo.makeupForHoliday?.endDate && dayInfo.makeupForHoliday.endDate !== dayInfo.makeupForHoliday.startDate
                  ? ` - ${formatDateVN(dayInfo.makeupForHoliday.endDate)}`
                  : ''})
              </p>
            </div>
          </div>
        </div>
      )}

      {showAnalyticsReport && enableAttendanceAnalytics ? (
        <AttendanceAnalyticsReport
          students={students}
          allStudents={allStudents}
          classes={classes}
          classId={classId}
          className={className}
          role={role}
          attendanceDate={attendanceDate}
          holidays={holidays}
          onClose={() => setShowAnalyticsReport(false)}
        />
      ) : (
        <>

      {/* MOBILE-ONLY: Compact Progress & Summary Strip (< md) */}
      <div className="md:hidden bg-white rounded-2xl border border-slate-200 p-3 mb-3 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Sĩ số: <strong className="text-slate-800">{stats.total}</strong></span>
            <span className="text-slate-300">•</span>
            <span className="text-xs font-semibold text-teal-700">Tỷ lệ: {stats.rate}%</span>
          </div>
          {stats.unmarked > 0 ? (
            <span className="text-[11px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
              Còn {stats.unmarked} chưa ĐD
            </span>
          ) : (
            <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 flex items-center gap-1">
              <Check className="w-3 h-3" /> Đã xong
            </span>
          )}
        </div>

        {/* Mini segmented stat bar */}
        <div className="grid grid-cols-4 gap-1.5 text-center">
          <div 
            onClick={() => setStatusFilter(statusFilter === 'present' ? 'all' : 'present')}
            className={`py-1.5 px-1 rounded-xl transition-all cursor-pointer ${
              statusFilter === 'present' ? 'bg-emerald-600 text-white font-bold' : 'bg-emerald-50 text-emerald-800'
            }`}
          >
            <div className="text-xs font-bold leading-tight">{stats.present}</div>
            <div className="text-[10px] opacity-80 leading-tight">Có mặt</div>
          </div>

          <div 
            onClick={() => setStatusFilter(statusFilter === 'absent' ? 'all' : 'absent')}
            className={`py-1.5 px-1 rounded-xl transition-all cursor-pointer ${
              statusFilter === 'absent' ? 'bg-red-600 text-white font-bold' : 'bg-red-50 text-red-800'
            }`}
          >
            <div className="text-xs font-bold leading-tight">{stats.absent}</div>
            <div className="text-[10px] opacity-80 leading-tight">Vắng</div>
          </div>

          <div 
            onClick={() => setStatusFilter(statusFilter === 'late' ? 'all' : 'late')}
            className={`py-1.5 px-1 rounded-xl transition-all cursor-pointer ${
              statusFilter === 'late' ? 'bg-amber-500 text-white font-bold' : 'bg-amber-50 text-amber-800'
            }`}
          >
            <div className="text-xs font-bold leading-tight">{stats.late}</div>
            <div className="text-[10px] opacity-80 leading-tight">Trễ</div>
          </div>

          <div 
            onClick={() => setStatusFilter(statusFilter === 'leave_early' ? 'all' : 'leave_early')}
            className={`py-1.5 px-1 rounded-xl transition-all cursor-pointer ${
              statusFilter === 'leave_early' ? 'bg-indigo-600 text-white font-bold' : 'bg-indigo-50 text-indigo-800'
            }`}
          >
            <div className="text-xs font-bold leading-tight">{stats.leaveEarly}</div>
            <div className="text-[10px] opacity-80 leading-tight">Về sớm</div>
          </div>
        </div>
      </div>

      {/* DESKTOP KPI Cards (Hidden on mobile) */}
      <div className="hidden md:grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-5">
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-xs font-medium">Sĩ số lớp</span>
            <Users className="w-4 h-4 text-slate-400" />
          </div>
          <div className="text-2xl font-bold text-slate-800">{stats.total}</div>
          <span className="text-[11px] text-slate-400">Học sinh</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-emerald-100 bg-emerald-50/20 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-emerald-600 mb-1">
            <span className="text-xs font-semibold">Có mặt</span>
            <CheckCircle className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-emerald-700">{stats.present}</div>
          <span className="text-[11px] text-emerald-600/80 font-medium">Đúng giờ</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-red-100 bg-red-50/20 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-red-600 mb-1">
            <span className="text-xs font-semibold">Vắng mặt</span>
            <XCircle className="w-4 h-4 text-red-500" />
          </div>
          <div className="text-2xl font-bold text-red-700">{stats.absent}</div>
          <span className="text-[11px] text-red-600/80 font-medium">
            {stats.absentWithPermission} có phép • {stats.absentNoPermission} ko phép
          </span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-amber-100 bg-amber-50/20 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-amber-600 mb-1">
            <span className="text-xs font-semibold">Đi trễ</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-amber-700">{stats.late}</div>
          <span className="text-[11px] text-amber-600/80 font-medium">Cần nhắc nhở</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-indigo-100 bg-indigo-50/20 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-indigo-600 mb-1">
            <span className="text-xs font-semibold">Về sớm</span>
            <AlertCircle className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-bold text-indigo-700">{stats.leaveEarly}</div>
          <span className="text-[11px] text-indigo-600/80 font-medium">Đã xin phép</span>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-teal-100 bg-teal-50/30 shadow-2xs flex flex-col justify-between">
          <div className="flex items-center justify-between text-teal-700 mb-1">
            <span className="text-xs font-semibold">Tỷ lệ chuyên cần</span>
            <Percent className="w-4 h-4 text-teal-600" />
          </div>
          <div className="text-2xl font-bold text-teal-800">{stats.rate}%</div>
          <span className="text-[11px] text-teal-600/80 font-medium">
            {stats.unmarked > 0 ? `Còn ${stats.unmarked} chưa DD` : 'Đã hoàn thành'}
          </span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 mb-3">
        {/* Status Filter Tabs */}
        <div className="flex items-center overflow-x-auto gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-2xs hide-scrollbar">
          <button
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              statusFilter === 'all' ? 'bg-teal-700 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Tất cả ({sortedStudents.length})
          </button>
          <button
            onClick={() => setStatusFilter('present')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              statusFilter === 'present' ? 'bg-emerald-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Có mặt ({stats.present})
          </button>
          <button
            onClick={() => setStatusFilter('absent')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              statusFilter === 'absent' ? 'bg-red-600 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Vắng mặt ({stats.absent})
          </button>
          <button
            onClick={() => setStatusFilter('late')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              statusFilter === 'late' ? 'bg-amber-500 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Đi trễ ({stats.late})
          </button>
          {stats.unmarked > 0 && (
            <button
              onClick={() => setStatusFilter('unmarked')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                statusFilter === 'unmarked' ? 'bg-slate-800 text-white shadow-2xs' : 'text-amber-800 bg-amber-50 hover:bg-amber-100 font-bold'
              }`}
            >
              Chưa ĐD ({stats.unmarked})
            </button>
          )}
        </div>

        {/* Search Box */}
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input 
            type="text" 
            placeholder="Tìm tên hoặc mã HS..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-4 py-1.5 border border-slate-200 bg-white rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 shadow-2xs"
          />
        </div>
      </div>

      {/* MOBILE VIEW (< md): Touch-Friendly Card List */}
      <div className="md:hidden space-y-2.5">
        {filteredStudents.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
            <HelpCircle className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="font-semibold text-slate-700 text-sm">Không tìm thấy học sinh nào</p>
            <p className="text-xs text-slate-400 mt-1">Thử thay đổi bộ lọc hoặc tìm kiếm theo tên khác</p>
          </div>
        ) : (
          filteredStudents.map((student, idx) => {
            const record = student.attendanceRecords?.[attendanceDate];
            const currentStatus = record?.status;
            const currentReason = record?.reason || '';
            const isEditingReason = editingReasonStudentId === student.id;

            return (
              <div 
                key={student.id}
                className={`bg-white rounded-2xl border p-3 transition-all shadow-2xs ${
                  currentStatus === 'present'
                    ? 'border-emerald-200 bg-emerald-50/10'
                    : currentStatus === 'absent'
                    ? 'border-red-200 bg-red-50/15'
                    : currentStatus === 'late'
                    ? 'border-amber-200 bg-amber-50/15'
                    : currentStatus === 'leave_early'
                    ? 'border-indigo-200 bg-indigo-50/15'
                    : 'border-slate-200/90'
                }`}
              >
                {/* Card Header: STT, Student Name, Gender, Code */}
                <div className="flex items-center justify-between mb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold flex items-center justify-center shrink-0">
                      {student.stt || idx + 1}
                    </span>
                    <div>
                      <div className="font-bold text-slate-800 text-sm leading-tight">
                        {student.fullName}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-1.5">
                        <span>{student.code}</span>
                        <span>•</span>
                        <span className={`px-1 py-0.2 rounded text-[10px] font-medium ${
                          student.gender === 'Nữ' ? 'bg-pink-50 text-pink-700' : 'bg-blue-50 text-blue-700'
                        }`}>
                          {student.gender}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Status Indicator Badge */}
                  <div>
                    {currentStatus === 'present' && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                        ✓ Có mặt
                      </span>
                    )}
                    {currentStatus === 'absent' && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800 border border-red-200">
                        ✕ Vắng
                      </span>
                    )}
                    {currentStatus === 'late' && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                        ⏱ Đi trễ
                      </span>
                    )}
                    {currentStatus === 'leave_early' && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                        Về sớm
                      </span>
                    )}
                    {!currentStatus && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-500 border border-slate-200">
                        Chưa ĐD
                      </span>
                    )}
                  </div>
                </div>

                {/* 4 Large Touch Buttons (Có mặt, Vắng, Trễ, Về sớm) */}
                {dayInfo.isBlocked ? (
                  <div className={`p-2 rounded-xl text-xs font-semibold text-center border mb-2 ${
                    dayInfo.isHoliday
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-100/90 text-slate-500 border-slate-200/80'
                  }`}>
                    {dayInfo.isHoliday
                      ? `Nghỉ lễ: ${dayInfo.holiday?.title || 'Ngày nghỉ'} - Không điểm danh`
                      : 'Ngày cuối tuần (Thứ 7 & Chủ nhật) - Không điểm danh'}
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-1.5 mb-2">
                    <button
                      type="button"
                      disabled={isLockedByCutoff}
                      onClick={() => handleStatusChange(student, 'present')}
                      className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all ${
                        currentStatus === 'present'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 border border-slate-200/60'
                      } ${isLockedByCutoff ? 'opacity-50 cursor-not-allowed' : 'active:scale-95'} ${role !== 'admin' && !isLockedByCutoff ? 'opacity-80' : ''}`}
                      title={
                        isLockedByCutoff
                          ? lockTooltipText
                          : role !== 'admin'
                          ? 'Chỉ Admin mới có quyền bấm Có mặt'
                          : 'Bấm 2 lần để tắt điểm danh'
                      }
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Có mặt</span>
                    </button>

                    <button
                      type="button"
                      disabled={isLockedByCutoff}
                      onClick={() => handleStatusChange(student, 'absent')}
                      className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all ${
                        currentStatus === 'absent'
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-red-50 hover:text-red-700 border border-slate-200/60'
                      } ${isLockedByCutoff ? 'opacity-50 cursor-not-allowed' : 'active:scale-95'}`}
                      title={isLockedByCutoff ? lockTooltipText : undefined}
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Vắng</span>
                    </button>

                    <button
                      type="button"
                      disabled={isLockedByCutoff}
                      onClick={() => handleStatusChange(student, 'late')}
                      className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all ${
                        currentStatus === 'late'
                          ? 'bg-amber-500 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-amber-50 hover:text-amber-700 border border-slate-200/60'
                      } ${isLockedByCutoff ? 'opacity-50 cursor-not-allowed' : 'active:scale-95'}`}
                      title={isLockedByCutoff ? lockTooltipText : undefined}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Trễ</span>
                    </button>

                    <button
                      type="button"
                      disabled={isLockedByCutoff}
                      onClick={() => handleStatusChange(student, 'leave_early')}
                      className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all ${
                        currentStatus === 'leave_early'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200/60'
                      } ${isLockedByCutoff ? 'opacity-50 cursor-not-allowed' : 'active:scale-95'}`}
                      title={isLockedByCutoff ? lockTooltipText : undefined}
                    >
                      <span>Về sớm</span>
                    </button>
                  </div>
                )}

                {/* Reason Section (When absent, late, or leave_early, or existing note) */}
                {currentStatus && currentStatus !== 'present' && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    {/* Quick 1-tap reason tag chips */}
                    {!isLockedByCutoff && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] text-slate-400 font-medium">Chọn nhanh:</span>
                        {(QUICK_REASONS[currentStatus] || []).map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => handleSaveReason(student, tag)}
                            className={`px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors ${
                              currentReason === tag
                                ? 'bg-teal-700 text-white border-teal-700 font-bold'
                                : 'bg-white border-slate-200 text-slate-600 hover:bg-teal-50'
                            }`}
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Inline edit reason */}
                    {isEditingReason && !isLockedByCutoff ? (
                      <div className="flex items-center gap-1.5 mt-1">
                        <input
                          type="text"
                          autoFocus
                          value={reasonInput}
                          onChange={(e) => setReasonInput(e.target.value)}
                          placeholder="Nhập lý do cụ thể..."
                          className="px-2.5 py-1 text-xs border border-teal-400 rounded-lg outline-none focus:ring-2 focus:ring-teal-500 w-full"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveReason(student, reasonInput);
                            else if (e.key === 'Escape') setEditingReasonStudentId(null);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveReason(student, reasonInput)}
                          className="px-2.5 py-1 bg-teal-600 text-white text-xs font-semibold rounded-lg hover:bg-teal-700 shrink-0"
                        >
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingReasonStudentId(null)}
                          className="px-2 py-1 text-slate-500 text-xs rounded-lg hover:bg-slate-100 shrink-0"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <div 
                        onClick={() => {
                          if (isLockedByCutoff) return;
                          setEditingReasonStudentId(student.id);
                          setReasonInput(currentReason);
                        }}
                        className={`flex items-center justify-between bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-200 ${
                          isLockedByCutoff ? 'opacity-75 cursor-not-allowed' : 'cursor-pointer'
                        }`}
                      >
                        <span className={`text-xs ${currentReason ? 'text-slate-800 font-medium' : 'text-slate-400 italic'}`}>
                          {currentReason ? `Lý do: ${currentReason}` : (isLockedByCutoff ? 'Không có lý do' : 'Chạm để gõ lý do khác...')}
                        </span>
                        {!isLockedByCutoff && <Edit2 className="w-3 h-3 text-slate-400 shrink-0" />}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* DESKTOP VIEW (≥ md): Full Data Table */}
      <div className="hidden md:flex flex-1 bg-white border border-teal-100 rounded-2xl shadow-sm overflow-hidden flex-col">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-[#0f766e] text-white font-semibold">
              <tr>
                <th className="px-4 py-3.5 text-center w-14 text-white font-semibold">STT</th>
                <th className="px-4 py-3.5 text-white font-semibold w-28">Mã HS</th>
                <th className="px-4 py-3.5 text-white font-semibold min-w-[200px]">Họ và Tên</th>
                <th className="px-4 py-3.5 text-white font-semibold min-w-[320px]">
                  Trạng thái điểm danh ({formattedDisplayDate})
                </th>
                <th className="px-4 py-3.5 text-white font-semibold min-w-[240px]">
                  Lý do (Nếu vắng / trễ / về sớm)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-slate-500">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <HelpCircle className="w-8 h-8 text-slate-300" />
                      <p className="font-semibold text-slate-700">Không tìm thấy học sinh nào</p>
                      <p className="text-xs text-slate-400">Thử thay đổi bộ lọc hoặc tìm kiếm theo từ khóa khác</p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredStudents.map((student, idx) => {
                  const record = student.attendanceRecords?.[attendanceDate];
                  const currentStatus = record?.status;
                  const currentReason = record?.reason || '';
                  const isEditingReason = editingReasonStudentId === student.id;

                  return (
                    <tr 
                      key={student.id} 
                      className={`hover:bg-slate-50/60 transition-colors ${
                        !currentStatus ? 'bg-amber-50/10' : ''
                      }`}
                    >
                      {/* STT */}
                      <td className="px-4 py-3.5 text-center text-slate-500 font-medium">
                        {student.stt || idx + 1}
                      </td>

                      {/* Mã HS */}
                      <td className="px-4 py-3.5 font-mono text-xs text-teal-800 font-semibold">
                        {student.code}
                      </td>

                      {/* Họ và Tên */}
                      <td className="px-4 py-3.5 font-medium text-slate-800">
                        <div className="flex items-center gap-2">
                          <span>{student.fullName}</span>
                          <span className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${
                            student.gender === 'Nữ' ? 'bg-pink-50 text-pink-700' : 'bg-blue-50 text-blue-700'
                          }`}>
                            {student.gender}
                          </span>
                        </div>
                      </td>

                      {/* Trạng thái điểm danh (Pill Buttons) */}
                      <td className="px-4 py-3.5">
                        {dayInfo.isBlocked ? (
                          <span className={`text-xs font-semibold px-3 py-1.5 rounded-xl border inline-block ${
                            dayInfo.isHoliday
                              ? 'text-amber-800 bg-amber-50 border-amber-200'
                              : 'text-slate-400 bg-slate-100 border-slate-200'
                          }`}>
                            {dayInfo.isHoliday
                              ? `Nghỉ lễ (${dayInfo.holiday?.title || 'Nghỉ'}) - Không tính vắng`
                              : 'Cuối tuần (Thứ 7 & CN) - Không điểm danh'}
                          </span>
                        ) : (
                          <div className={`inline-flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 ${isLockedByCutoff ? 'opacity-65' : ''}`}>
                            {/* Có mặt */}
                            <button
                              type="button"
                              disabled={isLockedByCutoff}
                              onClick={() => handleStatusChange(student, 'present')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                                currentStatus === 'present'
                                  ? 'bg-emerald-600 text-white shadow-xs font-bold scale-[1.02]'
                                  : isLockedByCutoff
                                  ? 'text-slate-400'
                                  : 'text-slate-600 hover:text-emerald-700 hover:bg-emerald-50'
                              } ${isLockedByCutoff ? 'cursor-not-allowed' : ''} ${role !== 'admin' && !isLockedByCutoff ? 'opacity-80' : ''}`}
                              title={
                                isLockedByCutoff
                                  ? lockTooltipText
                                  : role !== 'admin'
                                  ? 'Chỉ Admin mới có quyền bấm Có mặt'
                                  : 'Bấm 2 lần để tắt điểm danh'
                              }
                            >
                              <Check className={`w-3.5 h-3.5 ${currentStatus === 'present' ? 'text-white' : 'text-emerald-600'}`} />
                              Có mặt
                            </button>

                            {/* Vắng mặt */}
                            <button
                              type="button"
                              disabled={isLockedByCutoff}
                              onClick={() => handleStatusChange(student, 'absent')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                                currentStatus === 'absent'
                                  ? 'bg-red-600 text-white shadow-xs font-bold scale-[1.02]'
                                  : isLockedByCutoff
                                  ? 'text-slate-400'
                                  : 'text-slate-600 hover:text-red-700 hover:bg-red-50'
                              } ${isLockedByCutoff ? 'cursor-not-allowed' : ''}`}
                              title={isLockedByCutoff ? lockTooltipText : undefined}
                            >
                              <XCircle className={`w-3.5 h-3.5 ${currentStatus === 'absent' ? 'text-white' : 'text-red-500'}`} />
                              Vắng mặt
                            </button>

                            {/* Đi trễ */}
                            <button
                              type="button"
                              disabled={isLockedByCutoff}
                              onClick={() => handleStatusChange(student, 'late')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
                                currentStatus === 'late'
                                  ? 'bg-amber-500 text-white shadow-xs font-bold scale-[1.02]'
                                  : isLockedByCutoff
                                  ? 'text-slate-400'
                                  : 'text-slate-600 hover:text-amber-700 hover:bg-amber-50'
                              } ${isLockedByCutoff ? 'cursor-not-allowed' : ''}`}
                              title={isLockedByCutoff ? lockTooltipText : undefined}
                            >
                              <Clock className={`w-3.5 h-3.5 ${currentStatus === 'late' ? 'text-white' : 'text-amber-500'}`} />
                              Đi trễ
                            </button>

                            {/* Về sớm */}
                            <button
                              type="button"
                              disabled={isLockedByCutoff}
                              onClick={() => handleStatusChange(student, 'leave_early')}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all ${
                                currentStatus === 'leave_early'
                                  ? 'bg-indigo-600 text-white shadow-xs font-bold scale-[1.02]'
                                  : isLockedByCutoff
                                  ? 'text-slate-400'
                                  : 'text-slate-600 hover:text-indigo-700 hover:bg-indigo-50'
                              } ${isLockedByCutoff ? 'cursor-not-allowed' : ''}`}
                              title={isLockedByCutoff ? lockTooltipText : undefined}
                            >
                              Về sớm
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Lý do */}
                      <td className="px-4 py-3.5">
                        {isEditingReason && !isLockedByCutoff ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={reasonInput}
                              onChange={(e) => setReasonInput(e.target.value)}
                              placeholder="Ví dụ: Bị sốt có đơn thuốc, đau bụng..."
                              className="px-2.5 py-1 text-xs border border-teal-400 rounded-lg outline-none focus:ring-2 focus:ring-teal-500 w-full"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSaveReason(student, reasonInput);
                                else if (e.key === 'Escape') setEditingReasonStudentId(null);
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleSaveReason(student, reasonInput)}
                              className="px-2.5 py-1 bg-teal-600 text-white text-xs font-medium rounded-lg hover:bg-teal-700 shrink-0"
                            >
                              Lưu
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingReasonStudentId(null)}
                              className="px-2 py-1 text-slate-500 text-xs rounded-lg hover:bg-slate-100 shrink-0"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <div 
                            onClick={() => {
                              if (dayInfo.isBlocked || isLockedByCutoff) return;
                              setEditingReasonStudentId(student.id);
                              setReasonInput(currentReason);
                            }}
                            className={`group/reason flex items-center justify-between py-1 px-2 rounded-lg transition-colors ${
                              dayInfo.isBlocked || isLockedByCutoff
                                ? 'cursor-not-allowed opacity-75'
                                : 'cursor-pointer hover:bg-slate-100/80'
                            }`}
                            title={
                              isLockedByCutoff
                                ? lockTooltipText
                                : 'Bấm vào để nhập hoặc sửa lý do'
                            }
                          >
                            <span className={`text-xs ${currentReason ? 'text-slate-700 font-medium' : 'text-slate-400 italic'}`}>
                              {currentReason || (isLockedByCutoff ? '—' : (currentStatus === 'absent' ? 'Nhập lý do vắng (nghỉ phép/ốm...)' : currentStatus === 'late' ? 'Nhập lý do đi trễ...' : 'Ghi chú lý do nếu có...'))}
                            </span>
                            {!dayInfo.isBlocked && !isLockedByCutoff && (
                              <span className="text-[10px] text-teal-600 opacity-0 group-hover/reason:opacity-100 font-medium ml-2 shrink-0">
                                Sửa
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>
      )}

      {/* Modal Xuất Excel theo tùy chọn Ngày / Tuần / Tháng */}
      {showExportModal && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setShowExportModal(false)}
        >
          <div 
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 bg-gradient-to-r from-emerald-600 to-teal-700 text-white flex items-center justify-between shrink-0 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="text-base font-bold tracking-tight">
                    Xuất Báo Cáo Điểm Danh Chuyên Cần
                  </h3>
                  <p className="text-xs text-emerald-100 mt-0.5">
                    Tùy chọn ngày, tuần hoặc tháng để trích xuất file Excel chi tiết
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/80 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
                title="Đóng modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-slate-700">
              {/* Presets: Ngày, Tuần, Tháng */}
              <div>
                <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                  Khoảng thời gian mẫu (Chọn nhanh)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSetPreset('selected')}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 transition-colors cursor-pointer"
                  >
                    Ngày đang xem ({formattedDisplayDate})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPreset('today')}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                  >
                    Hôm nay
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPreset('week')}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                  >
                    Tuần này
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPreset('last7')}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                  >
                    7 ngày gần nhất
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetPreset('month')}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                  >
                    Tháng này
                  </button>
                </div>
              </div>

              {/* Date pickers (Start & End) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50/80 p-3.5 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-teal-600" />
                    <span>Ngày bắt đầu:</span>
                  </label>
                  <input
                    type="date"
                    value={exportStartDate}
                    onChange={(e) => setExportStartDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer shadow-2xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-teal-600" />
                    <span>Ngày kết thúc:</span>
                  </label>
                  <input
                    type="date"
                    value={exportEndDate}
                    onChange={(e) => setExportEndDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer shadow-2xs"
                  />
                </div>
              </div>

              {/* Scope & Class Filter */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Phạm vi lớp học:
                  </label>
                  <select
                    value={exportClassId}
                    onChange={(e) => setExportClassId(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer shadow-2xs"
                  >
                    {classes && classes.length > 1 && (
                      <option value="all">Toàn trường (Tất cả các lớp)</option>
                    )}
                    {classes && classes.length > 0 ? (
                      classes.map(c => (
                        <option key={c.id} value={c.id}>Lớp {c.name}</option>
                      ))
                    ) : (
                      <option value={classId}>{className ? `Lớp ${className}` : 'Lớp hiện tại'}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nội dung cần xuất:
                  </label>
                  <select
                    value={exportScope}
                    onChange={(e) => setExportScope(e.target.value as any)}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer shadow-2xs"
                  >
                    <option value="all">Tất cả (Có mặt, Vắng, Đi trễ, Về sớm)</option>
                    <option value="absent_late">Chỉ học sinh Vắng & Đi trễ / Về sớm</option>
                    <option value="absent_only">Chỉ danh sách Vắng học (Có phép & Không phép)</option>
                    <option value="late_only">Chỉ học sinh Đi trễ & Về sớm</option>
                  </select>
                </div>
              </div>

              {/* Stats Summary Preview */}
              <div className="p-3.5 rounded-xl border border-teal-200 bg-[#f0fdfa] flex flex-col gap-2 shadow-2xs">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-bold text-teal-900 uppercase tracking-wider">
                    Thống kê trong khoảng thời gian:
                  </span>
                  <span className="text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-800 border border-teal-300">
                    {exportRangeRecords.length} lượt ghi nhận
                  </span>
                </div>
                
                {exportRangeRecords.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-teal-200/60 text-xs">
                    <span className="text-slate-800 font-bold bg-white px-2.5 py-1 rounded-md border border-slate-200 shadow-2xs">
                      Có mặt: {exportStats.presentCount}
                    </span>
                    <span className="text-emerald-800 font-bold bg-white px-2.5 py-1 rounded-md border border-emerald-200 shadow-2xs">
                      Vắng có phép: {exportStats.excusedCount}
                    </span>
                    <span className="text-rose-800 font-bold bg-white px-2.5 py-1 rounded-md border border-rose-200 shadow-2xs">
                      Vắng không phép: {exportStats.unexcusedCount}
                    </span>
                    <span className="text-amber-800 font-bold bg-white px-2.5 py-1 rounded-md border border-amber-200 shadow-2xs">
                      Đi trễ / Về sớm: {exportStats.lateCount}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-amber-700 italic font-medium pt-1">
                    Không có dữ liệu điểm danh phù hợp trong khoảng thời gian đã chọn.
                  </p>
                )}
              </div>

              {/* Quick Preview table (if items exist) */}
              {exportRangeRecords.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden text-xs shadow-2xs">
                  <div className="bg-slate-50 px-3 py-2 font-bold text-slate-700 border-b border-slate-200 flex justify-between items-center">
                    <span>Xem trước dữ liệu (5 dòng đầu)</span>
                    <span className="text-[11px] font-normal text-slate-500">File Excel gồm đầy đủ {exportRangeRecords.length} dòng + Bảng tổng hợp học sinh</span>
                  </div>
                  <div className="divide-y divide-slate-100 max-h-36 overflow-y-auto">
                    {exportRangeRecords.slice(0, 5).map((r, i) => (
                      <div key={i} className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50/80">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-slate-400 font-mono text-[11px] shrink-0">{r.dateDisplay}</span>
                          <span className="font-bold text-teal-800 bg-teal-50 px-1.5 py-0.5 rounded text-[11px] shrink-0">{r.className}</span>
                          <span className="font-semibold text-slate-800 truncate">{r.student.fullName}</span>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          r.status === 'present'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : r.status === 'absent' 
                              ? (r.absentType === 'excused' ? 'bg-teal-50 text-teal-700 border border-teal-200' : 'bg-rose-50 text-rose-700 border border-rose-200')
                              : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}>
                          {r.statusLabel}
                        </span>
                      </div>
                    ))}
                  </div>
                  {exportRangeRecords.length > 5 && (
                    <div className="bg-slate-50/80 px-3 py-1.5 text-center text-[11px] text-slate-500 font-medium italic border-t border-slate-100">
                      + và {exportRangeRecords.length - 5} dòng khác trong file Excel tải về (kèm Sheet tổng hợp từng học sinh)
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-200/80 rounded-xl transition-colors cursor-pointer"
              >
                Hủy
              </button>

              <button
                type="button"
                onClick={handleExecuteRangeExport}
                disabled={exportRangeRecords.length === 0}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Tải file Excel ({exportRangeRecords.length})</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal BGH: Quản lý Lịch nghỉ lễ & Học bù */}
      {showHolidayModal && isAdminOrBGH && (
        <AttendanceHolidayManagerModal
          holidays={holidays}
          allStudents={allStudents && allStudents.length > 0 ? allStudents : students}
          currentUser={user}
          defaultDate={attendanceDate}
          onSaveHolidays={handleSaveHolidays}
          onJumpToDate={(dStr) => setAttendanceDate(dStr)}
          onClose={() => setShowHolidayModal(false)}
        />
      )}

      {/* Modal BGH: Huỷ điểm danh nhầm */}
      {showCancelAttendanceModal && isAdminOrBGH && (
        <CancelAttendanceModal
          currentDate={attendanceDate}
          classId={classId}
          className={className}
          classes={classes}
          students={students}
          allStudents={allStudents && allStudents.length > 0 ? allStudents : students}
          holidays={holidays}
          onClose={() => setShowCancelAttendanceModal(false)}
        />
      )}

      {/* Modal BGH: Cài đặt giờ Mở & Khoá điểm danh linh hoạt */}
      {showLockModal && isAdminOrBGH && (
        <AttendanceLockModal
          lockEnabled={attendanceLockEnabled}
          openTime={attendanceOpenTime}
          lockTime={attendanceLockTime}
          onSave={handleSaveLockSettings}
          onClose={() => setShowLockModal(false)}
        />
      )}

      {/* Modal Lịch sử điểm danh (GV nào điểm danh / BGH điểm danh theo Thứ, Ngày, Giờ) */}
      {showHistoryModal && (
        <AttendanceHistoryModal
          isAdminOrBGH={isAdminOrBGH}
          classes={classes || []}
          students={students}
          allStudents={allStudents && allStudents.length > 0 ? allStudents : students}
          currentClassId={classId}
          attendanceLockTime={attendanceLockTime}
          onJumpToDate={(dStr) => setAttendanceDate(dStr)}
          onClose={() => setShowHistoryModal(false)}
        />
      )}
    </div>
  );
}
