import React, { useState, useMemo } from 'react';
import { AttendanceHoliday, Student, UserAccount } from '../data';
import {
  Calendar,
  CalendarOff,
  CalendarCheck,
  Plus,
  Edit2,
  Trash2,
  X,
  Check,
  AlertCircle,
  Sparkles,
  ArrowRight,
  Loader2
} from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { useAlert } from '../contexts/AlertContext';
import {
  formatDateVN,
  getDayNameVi,
  getDatesBetween,
  clearAttendanceForStudentsInFirestore
} from '../lib/attendanceScheduleUtils';

interface AttendanceHolidayManagerModalProps {
  holidays: AttendanceHoliday[];
  allStudents: Student[];
  currentUser?: UserAccount;
  defaultDate: string;
  onSaveHolidays: (nextHolidays: AttendanceHoliday[]) => Promise<void>;
  onJumpToDate?: (dateStr: string) => void;
  onClose: () => void;
}

const QUICK_HOLIDAY_TITLES = [
  'Nghỉ Tết Nguyên Đán',
  'Nghỉ lễ 30/4 - 1/5',
  'Nghỉ Giỗ Tổ Hùng Vương',
  'Nghỉ Quốc khánh 2/9',
  'Nghỉ Tết Dương lịch',
  'Trường tổ chức hội nghị / Sự kiện'
];

export default function AttendanceHolidayManagerModal({
  holidays,
  allStudents,
  currentUser,
  defaultDate,
  onSaveHolidays,
  onJumpToDate,
  onClose
}: AttendanceHolidayManagerModalProps) {
  const { showAlert, showConfirm } = useAlert();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(defaultDate);
  const [endDate, setEndDate] = useState(defaultDate);
  const [hasMakeup, setHasMakeup] = useState(false);
  const [makeupDate, setMakeupDate] = useState('');
  const [note, setNote] = useState('');
  const [autoClearAccidental, setAutoClearAccidental] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const sortedHolidays = useMemo(() => {
    return [...(holidays || [])].sort((a, b) => b.startDate.localeCompare(a.startDate));
  }, [holidays]);

  const holidayDatesCount = useMemo(() => {
    if (!startDate) return 0;
    const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
    return getDatesBetween(startDate, effectiveEnd).length;
  }, [startDate, endDate]);

  // Đếm xem trong khoảng ngày nghỉ đang nhập có bản ghi điểm danh nhầm nào không
  const accidentalRecordsInRange = useMemo(() => {
    if (!startDate) return 0;
    const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;
    const dates = new Set(getDatesBetween(startDate, effectiveEnd));
    let count = 0;
    allStudents.forEach(s => {
      if (s.isDeleted || !s.attendanceRecords) return;
      Object.keys(s.attendanceRecords).forEach(d => {
        if (dates.has(d)) count++;
      });
    });
    return count;
  }, [startDate, endDate, allStudents]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setStartDate(defaultDate);
    setEndDate(defaultDate);
    setHasMakeup(false);
    setMakeupDate('');
    setNote('');
    setAutoClearAccidental(true);
  };

  const handleStartEdit = (h: AttendanceHoliday) => {
    setEditingId(h.id);
    setTitle(h.title);
    setStartDate(h.startDate);
    setEndDate(h.endDate || h.startDate);
    setHasMakeup(Boolean(h.makeupDate));
    setMakeupDate(h.makeupDate || '');
    setNote(h.note || '');
    setAutoClearAccidental(true);
  };

  const handleStartDateChange = (val: string) => {
    setStartDate(val);
    if (!endDate || endDate < val) {
      setEndDate(val);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      showAlert('Vui lòng nhập nội dung / lý do ngày nghỉ.', 'error');
      return;
    }
    if (!startDate) {
      showAlert('Vui lòng chọn ngày bắt đầu nghỉ.', 'error');
      return;
    }
    const effectiveEnd = endDate && endDate >= startDate ? endDate : startDate;

    if (hasMakeup) {
      if (!makeupDate) {
        showAlert('Vui lòng chọn ngày học bù hoặc tắt tùy chọn học bù.', 'error');
        return;
      }
      if (makeupDate >= startDate && makeupDate <= effectiveEnd) {
        showAlert('Ngày học bù không được trùng nằm trong khoảng ngày nghỉ.', 'error');
        return;
      }
    }

    setIsSaving(true);
    try {
      const entry: AttendanceHoliday = {
        id: editingId || uuidv4(),
        title: trimmedTitle,
        startDate,
        endDate: effectiveEnd,
        ...(hasMakeup && makeupDate ? { makeupDate } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        createdAt: editingId
          ? (holidays.find(h => h.id === editingId)?.createdAt || new Date().toISOString())
          : new Date().toISOString(),
        createdBy: currentUser?.fullName || 'Ban Giám Hiệu'
      };

      const nextList = editingId
        ? holidays.map(h => (h.id === editingId ? entry : h))
        : [entry, ...holidays];

      await onSaveHolidays(nextList);

      let clearedMsg = '';
      if (autoClearAccidental && accidentalRecordsInRange > 0) {
        const dates = getDatesBetween(startDate, effectiveEnd);
        const { clearedRecordsCount } = await clearAttendanceForStudentsInFirestore(
          allStudents.filter(s => !s.isDeleted),
          dates
        );
        if (clearedRecordsCount > 0) {
          clearedMsg = ` Đồng thời đã tự động huỷ ${clearedRecordsCount} lượt điểm danh nhầm trong các ngày nghỉ này.`;
        }
      }

      showAlert(
        `${editingId ? 'Đã cập nhật' : 'Đã lên lịch'} ngày nghỉ "${trimmedTitle}" thành công!${
          hasMakeup && makeupDate
            ? ` Ngày ${getDayNameVi(makeupDate)} (${formatDateVN(makeupDate)}) đã được mở điểm danh học bù.`
            : ''
        }${clearedMsg}`,
        'success'
      );
      resetForm();
    } catch (err) {
      console.error('Lỗi lưu lịch nghỉ lễ:', err);
      showAlert('Có lỗi khi lưu lịch nghỉ lễ lên Firebase. Vui lòng thử lại.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (h: AttendanceHoliday) => {
    const confirmed = await showConfirm(
      `Bạn có chắc muốn xóa lịch nghỉ "${h.title}" (${formatDateVN(h.startDate)}${
        h.endDate && h.endDate !== h.startDate ? ` - ${formatDateVN(h.endDate)}` : ''
      })? Các ngày này sẽ quay lại trạng thái điểm danh bình thường.`
    );
    if (!confirmed) return;

    setIsSaving(true);
    try {
      const nextList = holidays.filter(item => item.id !== h.id);
      await onSaveHolidays(nextList);
      if (editingId === h.id) resetForm();
      showAlert(`Đã xóa lịch nghỉ "${h.title}".`, 'success');
    } catch (err) {
      console.error('Lỗi xóa lịch nghỉ lễ:', err);
      showAlert('Không thể xóa lịch nghỉ. Vui lòng thử lại.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-amber-600 to-orange-600 text-white flex items-center justify-between shrink-0 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <CalendarOff className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-bold tracking-tight">
                Lên Lịch Nghỉ Lễ & Học Bù (Ban Giám Hiệu)
              </h3>
              <p className="text-xs text-amber-100 mt-0.5">
                Ngày nghỉ lễ sẽ khóa điểm danh & không tính ngày vắng; ngày học bù (Thứ 7) sẽ tự động mở điểm danh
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
        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 text-slate-700">
          {/* Form thêm / sửa lịch nghỉ */}
          <form
            onSubmit={handleSave}
            className="bg-amber-50/50 border border-amber-200/80 rounded-2xl p-4 space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
                {editingId ? (
                  <>
                    <Edit2 className="w-4 h-4 text-amber-600" />
                    <span>Chỉnh sửa lịch nghỉ</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 text-amber-600" />
                    <span>Thêm kế hoạch nghỉ mới</span>
                  </>
                )}
              </h4>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 underline cursor-pointer"
                >
                  Hủy sửa / Thêm mới
                </button>
              )}
            </div>

            {/* Nội dung nghỉ */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nội dung / Lý do nghỉ <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: Nghỉ Tết Nguyên Đán, Nghỉ lễ 30/4 - 1/5, Trường tổ chức hội nghị..."
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              {/* Gợi ý nhanh */}
              <div className="flex flex-wrap gap-1.5 mt-2">
                {QUICK_HOLIDAY_TITLES.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setTitle(preset)}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                      title === preset
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-amber-50 hover:text-amber-800'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            {/* Khoảng ngày nghỉ */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-600" />
                  <span>Nghỉ từ ngày:</span>
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
                />
                {startDate && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    {getDayNameVi(startDate)}, {formatDateVN(startDate)}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-600" />
                  <span>Đến hết ngày:</span>
                  {holidayDatesCount > 0 && (
                    <span className="ml-auto text-[11px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full">
                      {holidayDatesCount} ngày
                    </span>
                  )}
                </label>
                <input
                  type="date"
                  min={startDate}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
                />
                {endDate && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    {getDayNameVi(endDate)}, {formatDateVN(endDate)}
                  </p>
                )}
              </div>
            </div>

            {/* Tùy chọn lịch học bù */}
            <div className="bg-white border border-teal-200 rounded-xl p-3 space-y-2.5">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hasMakeup}
                  onChange={(e) => setHasMakeup(e.target.checked)}
                  className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 cursor-pointer"
                />
                <div className="flex items-center gap-1.5">
                  <CalendarCheck className="w-4 h-4 text-teal-600 shrink-0" />
                  <span className="text-xs sm:text-sm font-bold text-teal-900">
                    Xếp lịch học bù cho ngày nghỉ này (VD: học bù vào Thứ 7)
                  </span>
                </div>
              </label>

              {hasMakeup && (
                <div className="pl-6 space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-600">
                    Chọn ngày học bù (sẽ tự động MỞ điểm danh kể cả Thứ 7 / CN):
                  </label>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <input
                      type="date"
                      value={makeupDate}
                      onChange={(e) => setMakeupDate(e.target.value)}
                      className="bg-teal-50/40 border border-teal-300 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-teal-900 focus:outline-none focus:ring-2 focus:ring-teal-500 cursor-pointer"
                    />
                    {makeupDate && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 rounded-xl">
                        <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          {getDayNameVi(makeupDate)}, {formatDateVN(makeupDate)} — Mở điểm danh
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Ghi chú thêm */}
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">
                Ghi chú thêm (tùy chọn)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Theo công văn số..., học sinh đi học lại vào thứ 2..."
                className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            {/* Tự động dọn dữ liệu điểm danh nhầm nếu phát hiện */}
            {accidentalRecordsInRange > 0 && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="flex-1 text-xs">
                  <p className="font-bold text-rose-800">
                    Phát hiện {accidentalRecordsInRange} lượt điểm danh đã lưu trong khoảng ngày nghỉ này!
                  </p>
                  <label className="flex items-center gap-2 mt-1.5 cursor-pointer select-none text-rose-700 font-medium">
                    <input
                      type="checkbox"
                      checked={autoClearAccidental}
                      onChange={(e) => setAutoClearAccidental(e.target.checked)}
                      className="w-3.5 h-3.5 rounded text-rose-600 focus:ring-rose-500"
                    />
                    <span>Tự động huỷ toàn bộ dữ liệu điểm danh nhầm này khi lưu lịch nghỉ</span>
                  </label>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white text-xs sm:text-sm font-bold rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                {isSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>{editingId ? 'Cập nhật lịch nghỉ' : 'Lưu lịch nghỉ lễ'}</span>
              </button>
            </div>
          </form>

          {/* Danh sách lịch nghỉ đã lên kế hoạch */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-extrabold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>Danh sách lịch nghỉ lễ & học bù đã cấu hình ({sortedHolidays.length})</span>
              </h4>
            </div>

            {sortedHolidays.length === 0 ? (
              <div className="p-6 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-500">
                <CalendarOff className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-xs sm:text-sm font-semibold text-slate-600">
                  Chưa có lịch nghỉ lễ nào được thiết lập
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Thêm các ngày nghỉ Tết, lễ hoặc nghỉ đột xuất ở khung phía trên để hệ thống tự động khóa điểm danh & không tính vắng.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {sortedHolidays.map((h) => {
                  const daysCount = getDatesBetween(h.startDate, h.endDate || h.startDate).length;
                  const isSingleDay = !h.endDate || h.startDate === h.endDate;

                  return (
                    <div
                      key={h.id}
                      className={`p-3.5 rounded-2xl border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        editingId === h.id
                          ? 'bg-amber-50/70 border-amber-400 ring-1 ring-amber-300'
                          : 'bg-white border-slate-200 hover:border-amber-300'
                      }`}
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-800 text-sm">
                            {h.title}
                          </span>
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                            {daysCount} ngày nghỉ
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1 font-semibold bg-slate-100 px-2 py-0.5 rounded-lg">
                            <Calendar className="w-3 h-3 text-slate-500" />
                            {isSingleDay ? (
                              <span>{getDayNameVi(h.startDate)}, {formatDateVN(h.startDate)}</span>
                            ) : (
                              <span>
                                {formatDateVN(h.startDate)} → {formatDateVN(h.endDate)}
                              </span>
                            )}
                          </span>

                          {h.makeupDate && (
                            <button
                              type="button"
                              onClick={() => {
                                if (onJumpToDate && h.makeupDate) {
                                  onJumpToDate(h.makeupDate);
                                  onClose();
                                }
                              }}
                              className="inline-flex items-center gap-1 font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 px-2.5 py-0.5 rounded-lg transition-colors cursor-pointer"
                              title="Bấm để chuyển nhanh sang ngày học bù này để điểm danh"
                            >
                              <CalendarCheck className="w-3 h-3 text-emerald-600" />
                              <span>
                                Học bù: {getDayNameVi(h.makeupDate)}, {formatDateVN(h.makeupDate)}
                              </span>
                              {onJumpToDate && <ArrowRight className="w-3 h-3" />}
                            </button>
                          )}
                        </div>

                        {h.note && (
                          <p className="text-xs text-slate-500 italic">{h.note}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(h)}
                          className="px-2.5 py-1.5 text-xs font-semibold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Sửa</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(h)}
                          disabled={isSaving}
                          className="px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Xóa</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl transition-colors cursor-pointer"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>
  );
}
