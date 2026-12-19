import React, { useState, useEffect, useMemo } from 'react';
import {
  History,
  X,
  Clock,
  Calendar,
  Search,
  CheckCircle2,
  ShieldAlert,
  AlertTriangle,
  Download,
  Loader2,
  Filter,
  UserCheck,
  ListChecks,
  RefreshCw
} from 'lucide-react';
import { AttendanceHistoryLog, SchoolClass, Student, sortClasses } from '../data';
import {
  buildClassDayHistoryRows,
  classifyAttendanceHistory,
  fetchAttendanceHistoryLogs,
  AttendanceHistoryCategory
} from '../lib/attendanceHistoryUtils';
import { formatDateVN, getDayNameVi } from '../lib/attendanceScheduleUtils';
import { useAlert } from '../contexts/AlertContext';

interface AttendanceHistoryModalProps {
  isAdminOrBGH: boolean;
  classes: SchoolClass[];
  students: Student[];
  allStudents: Student[];
  currentClassId: string;
  attendanceLockTime: string;
  onJumpToDate?: (dateStr: string) => void;
  onClose: () => void;
}

const STATUS_LABELS: Record<string, string> = {
  present: 'Có mặt',
  absent: 'Vắng mặt',
  late: 'Đi trễ',
  leave_early: 'Về sớm'
};

export default function AttendanceHistoryModal({
  isAdminOrBGH,
  classes,
  students,
  allStudents,
  currentClassId,
  attendanceLockTime,
  onJumpToDate,
  onClose
}: AttendanceHistoryModalProps) {
  const { showAlert } = useAlert();

  const [activeTab, setActiveTab] = useState<'summary' | 'logs'>('summary');
  const [logs, setLogs] = useState<AttendanceHistoryLog[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState<boolean>(true);

  const [selectedClassFilter, setSelectedClassFilter] = useState<string>(
    isAdminOrBGH ? 'all' : currentClassId
  );
  const [categoryFilter, setCategoryFilter] = useState<'all' | AttendanceHistoryCategory>('all');
  const [selectedDateFilter, setSelectedDateFilter] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const loadLogs = async () => {
    setIsLoadingLogs(true);
    try {
      const data = await fetchAttendanceHistoryLogs(250);
      setLogs(data);
    } finally {
      setIsLoadingLogs(false);
    }
  };

  useEffect(() => {
    loadLogs();
  }, []);

  const activeClasses = useMemo(
    () => sortClasses((classes || []).filter(c => !c.isDeleted)),
    [classes]
  );

  // Nguồn học sinh theo phân quyền (BGH xem toàn trường, GV xem lớp đang phụ trách)
  const scopedStudents = useMemo(() => {
    if (isAdminOrBGH) {
      return allStudents && allStudents.length > 0 ? allStudents : students;
    }
    return students;
  }, [isAdminOrBGH, allStudents, students]);

  // Tổng hợp lịch sử theo lớp + ngày
  const allSummaryRows = useMemo(
    () => buildClassDayHistoryRows(scopedStudents, activeClasses, logs, attendanceLockTime),
    [scopedStudents, activeClasses, logs, attendanceLockTime]
  );

  // Lọc danh sách Tổng hợp
  const filteredSummaryRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allSummaryRows.filter(row => {
      if (selectedClassFilter !== 'all' && row.classId !== selectedClassFilter) return false;
      if (categoryFilter !== 'all' && row.category !== categoryFilter) return false;
      if (selectedDateFilter && row.date !== selectedDateFilter) return false;
      if (q) {
        const hay = `${row.className} ${row.actorName} ${row.dayNameVi} ${row.dateVN} ${row.time}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allSummaryRows, selectedClassFilter, categoryFilter, selectedDateFilter, searchTerm]);

  // Lọc danh sách Nhật ký chi tiết từ Firestore
  const filteredDetailLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return logs.filter(log => {
      if (!isAdminOrBGH && log.classId !== currentClassId) return false;
      if (selectedClassFilter !== 'all' && log.classId !== selectedClassFilter) return false;
      if (selectedDateFilter && log.date !== selectedDateFilter) return false;
      const { category } = classifyAttendanceHistory(log.actorRole, log.time, attendanceLockTime);
      if (categoryFilter !== 'all' && category !== categoryFilter) return false;
      if (q) {
        const hay = `${log.className} ${log.actorName} ${log.studentName || ''} ${getDayNameVi(log.date)} ${formatDateVN(log.date)} ${log.time}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, isAdminOrBGH, currentClassId, selectedClassFilter, selectedDateFilter, categoryFilter, searchTerm, attendanceLockTime]);

  // Thống kê nhanh trên tập đang hiển thị
  const summaryCounts = useMemo(() => {
    let ontime = 0;
    let bgh = 0;
    let late = 0;
    filteredSummaryRows.forEach(r => {
      if (r.category === 'bgh') bgh++;
      else if (r.category === 'ontime') ontime++;
      else late++;
    });
    return { total: filteredSummaryRows.length, ontime, bgh, late };
  }, [filteredSummaryRows]);

  const handleExportExcel = async () => {
    if (filteredSummaryRows.length === 0) {
      showAlert('Không có dữ liệu lịch sử điểm danh để xuất Excel.', 'info');
      return;
    }
    try {
      const XLSX = await import('xlsx');
      const headers = [
        'STT',
        'Thứ',
        'Ngày',
        'Giờ điểm danh',
        'Lớp',
        'Người điểm danh',
        'Phân loại',
        'Có mặt',
        'Vắng',
        'Đi trễ / Về sớm',
        'Sĩ số'
      ];
      const data = filteredSummaryRows.map((r, i) => [
        i + 1,
        r.dayNameVi,
        r.dateVN,
        r.time,
        r.className,
        r.actorName,
        r.category === 'bgh'
          ? 'BGH điểm danh'
          : r.category === 'ontime'
          ? `GV đúng giờ (≤ ${attendanceLockTime})`
          : `GV trễ giờ (> ${attendanceLockTime})`,
        r.presentCount,
        r.absentCount,
        r.lateCount,
        r.totalStudents
      ]);

      const ws = XLSX.utils.aoa_to_sheet([
        ['BÁO CÁO LỊCH SỬ ĐIỂM DANH (GV & BAN GIÁM HIỆU)'],
        [`Thời gian xuất: ${new Date().toLocaleString('vi-VN')} | Mốc đúng giờ: ≤ ${attendanceLockTime}`],
        [],
        headers,
        ...data
      ]);
      ws['!cols'] = [
        { wch: 6 },
        { wch: 11 },
        { wch: 13 },
        { wch: 14 },
        { wch: 12 },
        { wch: 26 },
        { wch: 24 },
        { wch: 10 },
        { wch: 10 },
        { wch: 15 },
        { wch: 10 }
      ];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Lich_Su_Diem_Danh');
      XLSX.writeFile(wb, `Lich_Su_Diem_Danh_${new Date().toISOString().split('T')[0]}.xlsx`);
      showAlert('Xuất file Excel Lịch sử điểm danh thành công!', 'success');
    } catch (err) {
      console.error('Lỗi xuất Excel lịch sử điểm danh:', err);
      showAlert('Có lỗi khi xuất file Excel lịch sử điểm danh.', 'error');
    }
  };

  const renderCategoryBadge = (category: AttendanceHistoryCategory) => {
    if (category === 'bgh') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-orange-500 text-white shadow-2xs whitespace-nowrap">
          <ShieldAlert className="w-3 h-3 shrink-0" />
          <span>BGH điểm danh</span>
        </span>
      );
    }
    if (category === 'ontime') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-600 text-white shadow-2xs whitespace-nowrap">
          <CheckCircle2 className="w-3 h-3 shrink-0" />
          <span>Đúng giờ</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 border border-rose-200 whitespace-nowrap">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        <span>GV trễ giờ</span>
      </span>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-slate-900/55 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-[#0f766e] via-teal-700 to-emerald-700 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <History className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold tracking-tight truncate">
                Lịch sử điểm danh
              </h3>
              <p className="text-xs text-teal-100 truncate">
                Theo dõi chi tiết GV / BGH điểm danh theo Thứ, Ngày, Giờ (Đúng giờ: xanh lá • BGH: cam)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportExcel}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-bold text-white transition-colors cursor-pointer"
              title="Xuất lịch sử điểm danh ra Excel"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất Excel</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl text-teal-100 hover:text-white hover:bg-white/15 transition-colors cursor-pointer"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Summary KPI & Legend Strip */}
        <div className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setCategoryFilter('all')}
            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              categoryFilter === 'all'
                ? 'bg-white border-teal-400 ring-2 ring-teal-500/20 shadow-xs'
                : 'bg-white border-slate-200 hover:border-slate-300'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-slate-400 block">Tổng phiên điểm danh</span>
            <span className="text-lg font-extrabold text-slate-800">{summaryCounts.total}</span>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter(prev => (prev === 'ontime' ? 'all' : 'ontime'))}
            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              categoryFilter === 'ontime'
                ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                : 'bg-emerald-50/60 border-emerald-200 hover:border-emerald-300'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-emerald-700 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-600 inline-block" />
              GV đúng giờ (≤ {attendanceLockTime})
            </span>
            <span className="text-lg font-extrabold text-emerald-700">{summaryCounts.ontime}</span>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter(prev => (prev === 'bgh' ? 'all' : 'bgh'))}
            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              categoryFilter === 'bgh'
                ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-500/20 shadow-xs'
                : 'bg-orange-50/70 border-orange-200 hover:border-orange-300'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-orange-700 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-orange-500 inline-block" />
              Do BGH điểm danh
            </span>
            <span className="text-lg font-extrabold text-orange-700">{summaryCounts.bgh}</span>
          </button>

          <button
            type="button"
            onClick={() => setCategoryFilter(prev => (prev === 'late' ? 'all' : 'late'))}
            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
              categoryFilter === 'late'
                ? 'bg-rose-50 border-rose-400 ring-2 ring-rose-500/20 shadow-xs'
                : 'bg-rose-50/50 border-rose-200 hover:border-rose-300'
            }`}
          >
            <span className="text-[10px] font-bold uppercase text-rose-700 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />
              GV sau giờ ({'>'} {attendanceLockTime})
            </span>
            <span className="text-lg font-extrabold text-rose-700">{summaryCounts.late}</span>
          </button>
        </div>

        {/* Filter & Tabs Toolbar */}
        <div className="px-4 sm:px-6 py-3 bg-white border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 shrink-0">
          {/* Tabs */}
          <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-semibold self-start">
            <button
              type="button"
              onClick={() => setActiveTab('summary')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'summary'
                  ? 'bg-white text-teal-800 font-bold shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              <span>Theo lớp &amp; ngày ({filteredSummaryRows.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('logs')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'logs'
                  ? 'bg-white text-teal-800 font-bold shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Nhật ký chi tiết ({filteredDetailLogs.length})</span>
            </button>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            {isAdminOrBGH && (
              <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                <Filter className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={selectedClassFilter}
                  onChange={(e) => setSelectedClassFilter(e.target.value)}
                  className="bg-transparent text-xs font-bold text-slate-700 focus:outline-none cursor-pointer"
                >
                  <option value="all">Tất cả lớp</option>
                  {activeClasses.map(c => (
                    <option key={c.id} value={c.id}>Lớp {c.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
              <Calendar className="w-3.5 h-3.5 text-teal-600" />
              <input
                type="date"
                value={selectedDateFilter}
                onChange={(e) => setSelectedDateFilter(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-700 focus:outline-none cursor-pointer"
                title="Lọc theo ngày cụ thể"
              />
              {selectedDateFilter && (
                <button
                  type="button"
                  onClick={() => setSelectedDateFilter('')}
                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  title="Bỏ lọc ngày"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="relative flex-1 sm:flex-none">
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm tên GV, BGH, lớp..."
                className="w-full sm:w-48 bg-slate-50 border border-slate-200 rounded-lg pl-7 pr-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:bg-white"
              />
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-2" />
            </div>

            <button
              type="button"
              onClick={loadLogs}
              disabled={isLoadingLogs}
              className="p-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
              title="Làm mới nhật ký"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingLogs ? 'animate-spin text-teal-600' : ''}`} />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-50/50">
          {activeTab === 'summary' ? (
            filteredSummaryRows.length === 0 ? (
              <div className="py-12 text-center bg-white rounded-2xl border border-slate-200 text-slate-500">
                <History className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-700">Chưa có dữ liệu lịch sử điểm danh phù hợp</p>
                <p className="text-xs text-slate-400 mt-1">
                  Thử bỏ bộ lọc ngày/trạng thái hoặc thực hiện điểm danh để hệ thống tự động ghi nhận.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredSummaryRows.map((row) => {
                  const cardStyle =
                    row.category === 'bgh'
                      ? 'bg-orange-50/80 border-orange-200 hover:border-orange-300'
                      : row.category === 'ontime'
                      ? 'bg-emerald-50/75 border-emerald-200 hover:border-emerald-300'
                      : 'bg-rose-50/60 border-rose-200 hover:border-rose-300';

                  const timeBadgeStyle =
                    row.category === 'bgh'
                      ? 'bg-orange-100 text-orange-900 border-orange-300'
                      : row.category === 'ontime'
                      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                      : 'bg-rose-100 text-rose-800 border-rose-300';

                  return (
                    <div
                      key={row.key}
                      className={`p-3.5 rounded-2xl border transition-all flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-2xs ${cardStyle}`}
                    >
                      {/* Left: Thứ, Ngày, Giờ + Lớp + Người điểm danh */}
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-bold text-xs border ${
                            row.category === 'bgh'
                              ? 'bg-orange-500 text-white border-orange-600'
                              : row.category === 'ontime'
                              ? 'bg-emerald-600 text-white border-emerald-700'
                              : 'bg-rose-500 text-white border-rose-600'
                          }`}
                        >
                          {row.className}
                        </div>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-slate-900">
                              {row.actorName}
                            </span>
                            {renderCategoryBadge(row.category)}
                            <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-white/90 text-slate-700 border border-slate-200">
                              Lớp {row.className}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs">
                            <span className={`inline-flex items-center gap-1.5 font-bold px-2.5 py-0.5 rounded-lg border ${timeBadgeStyle}`}>
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                              <span>{row.dayNameVi}, {row.dateVN}</span>
                              <span className="opacity-50">•</span>
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span className="font-mono">{row.time}</span>
                            </span>
                            {row.isLegacyFallback && (
                              <span className="text-[11px] text-slate-500 italic">
                                (Dữ liệu điểm danh trước khi ghi nhật ký tài khoản)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Right: Sĩ số tóm tắt + Nút xem ngày đó */}
                      <div className="flex flex-wrap items-center justify-between md:justify-end gap-2 shrink-0 pl-13 md:pl-0">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold">
                          <span className="px-2 py-1 rounded-lg bg-white/90 text-emerald-700 border border-emerald-200">
                            Có mặt: {row.presentCount}/{row.totalStudents}
                          </span>
                          {row.absentCount > 0 && (
                            <span className="px-2 py-1 rounded-lg bg-white/90 text-rose-700 border border-rose-200">
                              Vắng: {row.absentCount}
                            </span>
                          )}
                          {row.lateCount > 0 && (
                            <span className="px-2 py-1 rounded-lg bg-white/90 text-amber-700 border border-amber-200">
                              Trễ/Về sớm: {row.lateCount}
                            </span>
                          )}
                        </div>

                        {onJumpToDate && (
                          <button
                            type="button"
                            onClick={() => {
                              onJumpToDate(row.date);
                              onClose();
                            }}
                            className="px-2.5 py-1 text-xs font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                          >
                            Xem ngày
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : isLoadingLogs ? (
            <div className="py-14 flex flex-col items-center justify-center text-slate-500 gap-2">
              <Loader2 className="w-7 h-7 animate-spin text-teal-600" />
              <span className="text-xs font-semibold">Đang tải nhật ký thao tác điểm danh...</span>
            </div>
          ) : filteredDetailLogs.length === 0 ? (
            <div className="py-12 text-center bg-white rounded-2xl border border-slate-200 text-slate-500">
              <UserCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-700">Chưa có nhật ký thao tác chi tiết nào</p>
              <p className="text-xs text-slate-400 mt-1">
                Từ bây giờ, mọi thao tác điểm danh của Giáo viên hoặc BGH sẽ tự động được ghi lại chi tiết tại đây.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredDetailLogs.map((log) => {
                const { category, formattedTime } = classifyAttendanceHistory(
                  log.actorRole,
                  log.time,
                  attendanceLockTime
                );
                const cardStyle =
                  category === 'bgh'
                    ? 'bg-orange-50/80 border-orange-200'
                    : category === 'ontime'
                    ? 'bg-emerald-50/75 border-emerald-200'
                    : 'bg-rose-50/60 border-rose-200';

                const actionSummary =
                  log.actionType === 'mark_all_present'
                    ? `Điểm danh tất cả có mặt (${log.affectedCount || 0} HS)`
                    : log.actionType === 'unmark_student'
                    ? `Bỏ đánh dấu điểm danh HS ${log.studentName || ''}`
                    : log.actionType === 'update_reason'
                    ? `Cập nhật lý do cho HS ${log.studentName || ''}${log.reason ? `: "${log.reason}"` : ''}`
                    : `Điểm danh HS ${log.studentName || ''}: ${STATUS_LABELS[log.status || ''] || log.status || ''}`;

                return (
                  <div
                    key={log.id}
                    className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${cardStyle}`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs sm:text-sm font-extrabold text-slate-900">
                          {log.actorName}
                        </span>
                        {renderCategoryBadge(category)}
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-white/90 text-slate-700 border border-slate-200">
                          Lớp {log.className}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 font-medium mt-1">
                        {actionSummary}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white/90 border border-slate-200 text-slate-700 shrink-0 self-start sm:self-center">
                      <Calendar className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span>{getDayNameVi(log.date)}, {formatDateVN(log.date)}</span>
                      <span className="text-slate-300">•</span>
                      <Clock className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                      <span className="font-mono">{formattedTime}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-3 text-slate-500">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" />
              Xanh lá: GV điểm danh đúng giờ (≤ {attendanceLockTime})
            </span>
            <span className="inline-flex items-center gap-1.5 font-semibold text-orange-700">
              <span className="w-2.5 h-2.5 rounded-full bg-orange-500" />
              Màu cam: Do BGH điểm danh
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition-colors cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
