import React, { useState, useMemo } from 'react';
import { AttendanceHoliday, SchoolClass, Student } from '../data';
import {
  RotateCcw,
  Calendar,
  AlertTriangle,
  X,
  Trash2,
  Loader2,
  Building2,
  Users
} from 'lucide-react';
import { useAlert } from '../contexts/AlertContext';
import {
  formatDateVN,
  getDayNameVi,
  getDatesBetween,
  clearAttendanceForStudentsInFirestore
} from '../lib/attendanceScheduleUtils';

interface CancelAttendanceModalProps {
  currentDate: string;
  classId: string;
  className?: string;
  classes?: SchoolClass[];
  students: Student[];
  allStudents?: Student[];
  holidays?: AttendanceHoliday[];
  onClose: () => void;
}

export default function CancelAttendanceModal({
  currentDate,
  classId,
  className = '',
  classes = [],
  students,
  allStudents = [],
  holidays = [],
  onClose
}: CancelAttendanceModalProps) {
  const { showAlert, showConfirm } = useAlert();

  const [startDate, setStartDate] = useState(currentDate);
  const [endDate, setEndDate] = useState(currentDate);
  const [scope, setScope] = useState<'current_class' | 'all_school'>('current_class');
  const [isCancelling, setIsCancelling] = useState(false);

  const datesInRange = useMemo(() => {
    if (!startDate) return [];
    const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
    return getDatesBetween(startDate, effectiveEnd);
  }, [startDate, endDate]);

  const targetStudents = useMemo(() => {
    if (scope === 'all_school') {
      const pool = allStudents.length > 0 ? allStudents : students;
      return pool.filter(s => !s.isDeleted);
    }
    return students.filter(s => !s.isDeleted);
  }, [scope, allStudents, students]);

  // Tính trước số lượng học sinh & bản ghi sẽ bị huỷ
  const preview = useMemo(() => {
    const dateSet = new Set(datesInRange);
    let affectedStudents = 0;
    let totalRecords = 0;
    let presentCount = 0;
    let absentCount = 0;
    let lateCount = 0;
    const affectedClassIds = new Set<string>();

    targetStudents.forEach(s => {
      if (!s.attendanceRecords) return;
      let studentHasMatch = false;
      Object.entries(s.attendanceRecords).forEach(([d, rec]) => {
        if (dateSet.has(d) && rec?.status) {
          studentHasMatch = true;
          totalRecords++;
          if (rec.status === 'present') presentCount++;
          else if (rec.status === 'absent') absentCount++;
          else lateCount++;
        }
      });
      if (studentHasMatch) {
        affectedStudents++;
        affectedClassIds.add(s.classId);
      }
    });

    return {
      affectedStudents,
      totalRecords,
      presentCount,
      absentCount,
      lateCount,
      affectedClassesCount: affectedClassIds.size
    };
  }, [targetStudents, datesInRange]);

  const handleStartDateChange = (val: string) => {
    setStartDate(val);
    if (!endDate || endDate < val) {
      setEndDate(val);
    }
  };

  const handleConfirmCancel = async () => {
    if (preview.totalRecords === 0) {
      showAlert('Không có dữ liệu điểm danh nào trong phạm vi và khoảng ngày đã chọn để huỷ.', 'info');
      return;
    }

    const scopeLabel =
      scope === 'all_school'
        ? `TOÀN TRƯỜNG (${preview.affectedClassesCount} lớp)`
        : `Lớp ${className || classes.find(c => c.id === classId)?.name || ''}`;

    const rangeLabel =
      datesInRange.length === 1
        ? `ngày ${formatDateVN(datesInRange[0])}`
        : `từ ${formatDateVN(datesInRange[0])} đến ${formatDateVN(datesInRange[datesInRange.length - 1])} (${datesInRange.length} ngày)`;

    const confirmed = await showConfirm(
      `Xác nhận HUỶ điểm danh ${rangeLabel} cho ${scopeLabel}? Hệ thống sẽ xóa hoàn toàn ${preview.totalRecords} lượt điểm danh (${preview.affectedStudents} học sinh) để không tính sai ngày vắng / chuyên cần.`
    );
    if (!confirmed) return;

    setIsCancelling(true);
    try {
      const { updatedStudentsCount, clearedRecordsCount } = await clearAttendanceForStudentsInFirestore(
        targetStudents,
        datesInRange
      );
      showAlert(
        `Đã huỷ điểm danh thành công cho ${updatedStudentsCount} học sinh (${clearedRecordsCount} lượt ghi nhận) trong ${scopeLabel}!`,
        'success'
      );
      onClose();
    } catch (err) {
      console.error('Lỗi huỷ điểm danh:', err);
      showAlert('Có lỗi xảy ra khi huỷ điểm danh trên Firebase. Vui lòng thử lại.', 'error');
    } finally {
      setIsCancelling(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-rose-600 to-red-600 text-white flex items-center justify-between shrink-0 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-bold tracking-tight">
                Huỷ Điểm Danh (Ban Giám Hiệu)
              </h3>
              <p className="text-xs text-rose-100 mt-0.5">
                Xóa dữ liệu điểm danh nhầm (VD: điểm danh nhầm vào ngày nghỉ lễ, ngày nghỉ đột xuất)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-white/80 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
            title="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-slate-700">
          {/* Chọn nhanh theo ngày đang xem hoặc theo lịch nghỉ lễ */}
          {holidays.length > 0 && (
            <div>
              <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                Chọn nhanh theo lịch nghỉ lễ đã cài đặt:
              </label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStartDate(currentDate);
                    setEndDate(currentDate);
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    startDate === currentDate && endDate === currentDate
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Ngày đang xem ({formatDateVN(currentDate)})
                </button>
                {holidays.slice(0, 6).map(h => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      setStartDate(h.startDate);
                      setEndDate(h.endDate || h.startDate);
                    }}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      startDate === h.startDate && endDate === (h.endDate || h.startDate)
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                    }`}
                  >
                    {h.title} ({formatDateVN(h.startDate)})
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Chọn khoảng ngày cần huỷ */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-rose-600" />
                <span>Từ ngày:</span>
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500 cursor-pointer"
              />
              {startDate && (
                <p className="text-[11px] text-slate-500 mt-1">
                  {getDayNameVi(startDate)}, {formatDateVN(startDate)}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-rose-600" />
                <span>Đến ngày:</span>
              </label>
              <input
                type="date"
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-rose-500 cursor-pointer"
              />
              {endDate && (
                <p className="text-[11px] text-slate-500 mt-1">
                  {getDayNameVi(endDate)}, {formatDateVN(endDate)}
                </p>
              )}
            </div>
          </div>

          {/* Phạm vi huỷ: Lớp hiện tại vs Toàn trường */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-2">
              Phạm vi áp dụng huỷ điểm danh:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setScope('current_class')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                  scope === 'current_class'
                    ? 'bg-rose-50 border-rose-400 ring-1 ring-rose-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Users className={`w-4 h-4 mt-0.5 shrink-0 ${scope === 'current_class' ? 'text-rose-600' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs sm:text-sm font-bold text-slate-800">
                    Chỉ lớp hiện tại
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Lớp {className || classes.find(c => c.id === classId)?.name || 'đang chọn'} ({students.length} HS)
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setScope('all_school')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                  scope === 'all_school'
                    ? 'bg-rose-50 border-rose-400 ring-1 ring-rose-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <Building2 className={`w-4 h-4 mt-0.5 shrink-0 ${scope === 'all_school' ? 'text-rose-600' : 'text-slate-400'}`} />
                <div>
                  <div className="text-xs sm:text-sm font-bold text-slate-800">
                    Toàn trường (Tất cả lớp)
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Huỷ nhầm đồng loạt cho mọi lớp ({allStudents.filter(s => !s.isDeleted).length} HS)
                  </div>
                </div>
              </button>
            </div>
          </div>

          {/* Tóm tắt dữ liệu sẽ bị huỷ */}
          <div
            className={`p-4 rounded-xl border space-y-2 ${
              preview.totalRecords > 0
                ? 'bg-rose-50/70 border-rose-200'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <AlertTriangle className={`w-4 h-4 ${preview.totalRecords > 0 ? 'text-rose-600' : 'text-slate-400'}`} />
                <span>Dữ liệu điểm danh sẽ bị huỷ:</span>
              </span>
              <span
                className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full ${
                  preview.totalRecords > 0
                    ? 'bg-rose-600 text-white'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {preview.totalRecords} lượt ghi nhận
              </span>
            </div>

            {preview.totalRecords > 0 ? (
              <>
                <p className="text-xs text-rose-900">
                  Tìm thấy <strong>{preview.affectedStudents} học sinh</strong>
                  {scope === 'all_school' ? ` (thuộc ${preview.affectedClassesCount} lớp)` : ''} đã có điểm danh trong{' '}
                  <strong>{datesInRange.length} ngày</strong> đã chọn.
                </p>
                <div className="flex flex-wrap gap-2 pt-1 text-xs">
                  <span className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-emerald-800 font-semibold">
                    Có mặt: {preview.presentCount}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-rose-200 text-rose-800 font-semibold">
                    Vắng: {preview.absentCount}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-amber-200 text-amber-800 font-semibold">
                    Trễ / Về sớm: {preview.lateCount}
                  </span>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500 italic">
                Không có dữ liệu điểm danh nào trong khoảng ngày và phạm vi đã chọn.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isCancelling}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-200/80 rounded-xl transition-colors cursor-pointer"
          >
            Đóng
          </button>

          <button
            type="button"
            onClick={handleConfirmCancel}
            disabled={preview.totalRecords === 0 || isCancelling}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
          >
            {isCancelling ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Trash2 className="w-4 h-4" />
            )}
            <span>
              {isCancelling
                ? 'Đang huỷ điểm danh...'
                : `Xác nhận huỷ (${preview.totalRecords})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
