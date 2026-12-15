import React, { useState, useEffect, useMemo } from 'react';
import {
  Lock,
  Unlock,
  Clock,
  ShieldCheck,
  X,
  Check,
  Loader2,
  AlertCircle,
  RotateCcw,
  PlayCircle
} from 'lucide-react';
import { useAlert } from '../contexts/AlertContext';

interface AttendanceLockModalProps {
  lockEnabled: boolean;
  openTime: string; // "HH:mm"
  lockTime: string; // "HH:mm"
  onSave: (enabled: boolean, openTime: string, lockTime: string) => Promise<void>;
  onClose: () => void;
}

const PRESET_OPEN_TIMES = [
  { label: '06:00', value: '06:00' },
  { label: '06:30 (Mặc định)', value: '06:30' },
  { label: '07:00', value: '07:00' },
  { label: '07:15', value: '07:15' }
];

const PRESET_LOCK_TIMES = [
  { label: '07:30', value: '07:30' },
  { label: '07:45 (Mặc định)', value: '07:45' },
  { label: '08:00', value: '08:00' },
  { label: '08:15', value: '08:15' },
  { label: '08:30', value: '08:30' },
  { label: '09:00', value: '09:00' }
];

const normalizeTimeInput = (raw: string | undefined, fallback: string): string => {
  if (!raw || !/^\d{2}:\d{2}$/.test(raw)) return fallback;
  const [h, m] = raw.split(':').map(Number);
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return fallback;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const toSeconds = (timeStr: string): number => {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 3600 + m * 60;
};

export default function AttendanceLockModal({
  lockEnabled,
  openTime,
  lockTime,
  onSave,
  onClose
}: AttendanceLockModalProps) {
  const { showAlert } = useAlert();
  const [enabled, setEnabled] = useState<boolean>(lockEnabled);
  const [startTime, setStartTime] = useState<string>(() => normalizeTimeInput(openTime, '06:30'));
  const [endTime, setEndTime] = useState<string>(() => normalizeTimeInput(lockTime, '07:45'));
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 10000);
    return () => window.clearInterval(timer);
  }, []);

  const currentTimeStr = useMemo(
    () =>
      now.toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }),
    [now]
  );

  const validStart = normalizeTimeInput(startTime, '06:30');
  const validEnd = normalizeTimeInput(endTime, '07:45');
  const isRangeInvalid = toSeconds(validStart) >= toSeconds(validEnd);

  // Kiểm tra với cấu hình đang chọn thì thời điểm hiện tại GV đang ở trạng thái nào
  const previewStatus = useMemo<'open_free' | 'open_window' | 'before_open' | 'after_lock'>(() => {
    if (!enabled) return 'open_free';
    const nowSeconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
    const openSeconds = toSeconds(validStart);
    const lockSeconds = toSeconds(validEnd);
    if (nowSeconds < openSeconds) return 'before_open';
    if (nowSeconds > lockSeconds) return 'after_lock';
    return 'open_window';
  }, [enabled, validStart, validEnd, now]);

  const isCurrentlyLockedPreview = previewStatus === 'before_open' || previewStatus === 'after_lock';

  // Nút 1 chạm: Bắt đầu mở điểm danh ngay cho toàn trường
  const handleQuickOpenNow = async () => {
    setIsSaving(true);
    try {
      await onSave(false, validStart, validEnd);
      setEnabled(false);
      showAlert('Đã bắt đầu mở điểm danh ngay! Giáo viên toàn trường có thể điểm danh ngay bây giờ.', 'success');
      onClose();
    } catch (err) {
      console.error('Lỗi mở điểm danh ngay:', err);
      showAlert('Không thể mở điểm danh lúc này. Vui lòng thử lại.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
      showAlert('Vui lòng chọn giờ mở và giờ khóa điểm danh hợp lệ (định dạng HH:mm).', 'error');
      return;
    }
    if (toSeconds(startTime) >= toSeconds(endTime)) {
      showAlert('Giờ bắt đầu mở điểm danh phải nhỏ hơn giờ khóa điểm danh.', 'error');
      return;
    }

    setIsSaving(true);
    try {
      await onSave(enabled, validStart, validEnd);
      showAlert(
        enabled
          ? `Đã cập nhật khung giờ điểm danh Giáo viên: mở từ ${validStart} đến ${validEnd} hàng ngày.`
          : 'Đã mở điểm danh tự do — Giáo viên có thể điểm danh ở mọi khung giờ.',
        'success'
      );
      onClose();
    } catch (err) {
      console.error('Lỗi lưu cấu hình khóa điểm danh:', err);
      showAlert('Không thể lưu cấu hình khóa điểm danh lên hệ thống. Vui lòng thử lại.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/55 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-slate-800 via-slate-900 to-teal-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${enabled ? 'bg-rose-500/20 text-rose-200 border border-rose-400/30' : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'}`}>
              {enabled ? <Lock className="w-5 h-5" /> : <Unlock className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold tracking-tight truncate">
                Cài đặt Mở &amp; Khoá điểm danh
              </h3>
              <p className="text-xs text-slate-300 truncate">
                Thiết lập giờ bắt đầu mở và giờ khóa điểm danh cho Giáo viên
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {/* Nút thao tác nhanh: Bắt đầu mở điểm danh ngay */}
          <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-bold text-emerald-950 flex items-center gap-1.5">
                <PlayCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Mở điểm danh khẩn cấp / Tức thì</span>
              </div>
              <p className="text-xs text-emerald-800 mt-0.5">
                Bấm nút bên cạnh để mở ngay cho Giáo viên điểm danh mà không bị giới hạn giờ (ngày mưa, chào cờ, sự kiện...).
              </p>
            </div>
            <button
              type="button"
              disabled={isSaving || !lockEnabled}
              onClick={handleQuickOpenNow}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 transition-all shadow-xs ${
                !lockEnabled
                  ? 'bg-emerald-200/70 text-emerald-800 cursor-default'
                  : 'bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white cursor-pointer'
              }`}
            >
              <PlayCircle className="w-4 h-4 shrink-0" />
              <span>{!lockEnabled ? 'Đang mở điểm danh' : 'Bắt đầu mở điểm danh'}</span>
            </button>
          </div>

          {/* Toggle Bật / Tắt khóa điểm danh theo khung giờ */}
          <div className={`p-4 rounded-2xl border transition-colors ${enabled ? 'bg-rose-50/70 border-rose-200' : 'bg-slate-50 border-slate-200'}`}>
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-800">
                    Bật giới hạn khung giờ tự động
                  </span>
                  <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase ${enabled ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'}`}>
                    {enabled ? `${validStart} – ${validEnd}` : 'Đang mở tự do'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  {enabled
                    ? `Giáo viên chỉ được điểm danh trong khung từ ${validStart} đến ${validEnd} mỗi ngày học.`
                    : 'Đang tắt giới hạn giờ: Giáo viên có thể điểm danh bình thường ở bất kỳ thời điểm nào.'}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                onClick={() => setEnabled(prev => !prev)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-offset-2 ${
                  enabled
                    ? 'bg-rose-600 focus:ring-rose-500'
                    : 'bg-slate-300 focus:ring-slate-400'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                    enabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Cài đặt khung giờ: Bắt đầu mở & Khoá điểm danh */}
          <div className={`space-y-4 transition-opacity ${enabled ? 'opacity-100' : 'opacity-55'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-teal-600" />
                <span>Khung giờ điểm danh hằng ngày (24 giờ)</span>
              </span>
              {(startTime !== '06:30' || endTime !== '07:45') && (
                <button
                  type="button"
                  onClick={() => {
                    setStartTime('06:30');
                    setEndTime('07:45');
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-700 hover:text-teal-900 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Về mặc định (06:30 – 07:45)</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {/* Giờ bắt đầu mở điểm danh */}
              <div className="p-3.5 rounded-xl bg-teal-50/50 border border-teal-200/80 space-y-2.5">
                <label className="text-xs font-bold text-teal-900 flex items-center gap-1.5">
                  <Unlock className="w-3.5 h-3.5 text-teal-600" />
                  <span>Giờ bắt đầu mở điểm danh</span>
                </label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => {
                    setStartTime(e.target.value);
                    if (!enabled) setEnabled(true);
                  }}
                  required
                  className="w-full bg-white border-2 border-teal-200 focus:border-teal-500 rounded-xl px-3 py-2 text-lg font-mono font-extrabold text-teal-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 shadow-2xs cursor-pointer"
                />
                <div className="flex flex-wrap gap-1">
                  {PRESET_OPEN_TIMES.map((preset) => {
                    const isActive = startTime === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => {
                          setStartTime(preset.value);
                          if (!enabled) setEnabled(true);
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                            : 'bg-white hover:bg-teal-50 text-slate-700 hover:text-teal-800 border-slate-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Giờ khóa điểm danh */}
              <div className="p-3.5 rounded-xl bg-rose-50/40 border border-rose-200/80 space-y-2.5">
                <label className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-rose-600" />
                  <span>Giờ khoá điểm danh</span>
                </label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => {
                    setEndTime(e.target.value);
                    if (!enabled) setEnabled(true);
                  }}
                  required
                  className="w-full bg-white border-2 border-rose-200 focus:border-rose-500 rounded-xl px-3 py-2 text-lg font-mono font-extrabold text-rose-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20 shadow-2xs cursor-pointer"
                />
                <div className="flex flex-wrap gap-1">
                  {PRESET_LOCK_TIMES.map((preset) => {
                    const isActive = endTime === preset.value;
                    return (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => {
                          setEndTime(preset.value);
                          if (!enabled) setEnabled(true);
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                            : 'bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-800 border-slate-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {isRangeInvalid && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Giờ bắt đầu mở điểm danh ({validStart}) phải nhỏ hơn giờ khóa ({validEnd}).</span>
              </div>
            )}
          </div>

          {/* Xem trước trạng thái áp dụng ngay lúc này */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-600 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-slate-500" />
                Trạng thái hôm nay (lúc {currentTimeStr}):
              </span>
              {previewStatus === 'open_free' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-200">
                  <Unlock className="w-3 h-3" />
                  Đang mở tự do
                </span>
              ) : previewStatus === 'open_window' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold border border-emerald-200">
                  <Unlock className="w-3 h-3" />
                  Đang trong giờ mở ({validStart} – {validEnd})
                </span>
              ) : previewStatus === 'before_open' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold border border-amber-200">
                  <Clock className="w-3 h-3" />
                  Chưa đến giờ mở ({validStart})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold border border-rose-200">
                  <Lock className="w-3 h-3" />
                  GV đang bị khóa (sau {validEnd})
                </span>
              )}
            </div>
            <div className="flex items-start gap-2 pt-1.5 border-t border-slate-200/80 text-teal-800">
              <ShieldCheck className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              <span>
                Tài khoản <strong>Ban Giám Hiệu (BGH / Admin)</strong> luôn điểm danh và chỉnh sửa bình thường ở mọi thời điểm
                {isCurrentlyLockedPreview ? ', kể cả khi Giáo viên đang bị khóa.' : '.'}
              </span>
            </div>
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs sm:text-sm font-semibold text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving || isRangeInvalid}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Lưu cài đặt</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
