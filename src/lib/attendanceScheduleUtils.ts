import { AttendanceHoliday, Student } from '../data';
import { db } from './firebase';
import { doc, updateDoc, deleteField, writeBatch } from 'firebase/firestore';

export interface AttendanceDayInfo {
  dateStr: string;
  dayOfWeek: number; // 0 = CN, 6 = Thứ 7
  dayNameVi: string;
  isWeekend: boolean;
  isHoliday: boolean;
  holiday?: AttendanceHoliday;
  isMakeupDay: boolean;
  makeupForHoliday?: AttendanceHoliday;
  /** true nếu ngày này bị khóa điểm danh và KHÔNG tính vào ngày vắng (cuối tuần thường hoặc ngày nghỉ lễ) */
  isBlocked: boolean;
  label: string;
}

const DAY_NAMES_VI = [
  'Chủ nhật',
  'Thứ 2',
  'Thứ 3',
  'Thứ 4',
  'Thứ 5',
  'Thứ 6',
  'Thứ 7'
];

export function parseLocalDate(dateStr: string): Date {
  const parts = (dateStr || '').split('-');
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  if (!isNaN(y) && !isNaN(m) && !isNaN(d)) {
    return new Date(y, m - 1, d);
  }
  return new Date(dateStr);
}

export function formatLocalDateISO(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateVN(dateStr?: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function getDayNameVi(dateStr?: string): string {
  if (!dateStr) return '';
  const dateObj = parseLocalDate(dateStr);
  if (isNaN(dateObj.getTime())) return '';
  return DAY_NAMES_VI[dateObj.getDay()] || '';
}

export function getDatesBetween(startDate: string, endDate: string, maxDays: number = 180): string[] {
  if (!startDate) return [];
  const start = endDate && startDate > endDate ? endDate : startDate;
  const end = endDate && startDate > endDate ? startDate : (endDate || startDate);

  const result: string[] = [];
  const current = parseLocalDate(start);
  const endObj = parseLocalDate(end);

  if (isNaN(current.getTime()) || isNaN(endObj.getTime())) return [start];

  let guard = 0;
  while (current <= endObj && guard < maxDays) {
    result.push(formatLocalDateISO(current));
    current.setDate(current.getDate() + 1);
    guard++;
  }
  return result;
}

/**
 * Xác định trạng thái điểm danh của một ngày cụ thể dựa trên:
 * 1. Ngày học bù (makeupDate) do BGH cài đặt -> LUÔN MỞ điểm danh (kể cả Thứ 7 / CN).
 * 2. Ngày nghỉ lễ / lịch nghỉ do BGH cài đặt -> KHÓA điểm danh & không tính ngày vắng.
 * 3. Cuối tuần thông thường (Thứ 7 / CN) -> KHÓA điểm danh & không tính ngày vắng.
 * 4. Ngày học bình thường (Thứ 2 - Thứ 6) -> MỞ điểm danh.
 */
export function getAttendanceDayInfo(
  dateStr: string,
  holidays: AttendanceHoliday[] = []
): AttendanceDayInfo {
  const dateObj = parseLocalDate(dateStr);
  const dayOfWeek = isNaN(dateObj.getTime()) ? 1 : dateObj.getDay();
  const dayNameVi = DAY_NAMES_VI[dayOfWeek] || '';
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

  // 1. Ưu tiên kiểm tra ngày Học bù (kể cả Thứ 7 / CN sẽ được MỞ điểm danh)
  const makeupForHoliday = (holidays || []).find(
    h => h.makeupDate && h.makeupDate === dateStr
  );
  if (makeupForHoliday) {
    return {
      dateStr,
      dayOfWeek,
      dayNameVi,
      isWeekend,
      isHoliday: false,
      isMakeupDay: true,
      makeupForHoliday,
      isBlocked: false,
      label: `Học bù (${makeupForHoliday.title})`
    };
  }

  // 2. Kiểm tra ngày Nghỉ lễ / Kế hoạch nghỉ do BGH thiết lập
  const matchedHoliday = (holidays || []).find(h => {
    if (!h.startDate) return false;
    const end = h.endDate || h.startDate;
    return dateStr >= h.startDate && dateStr <= end;
  });
  if (matchedHoliday) {
    return {
      dateStr,
      dayOfWeek,
      dayNameVi,
      isWeekend,
      isHoliday: true,
      holiday: matchedHoliday,
      isMakeupDay: false,
      isBlocked: true,
      label: matchedHoliday.title || 'Ngày nghỉ lễ'
    };
  }

  // 3. Cuối tuần thông thường
  if (isWeekend) {
    return {
      dateStr,
      dayOfWeek,
      dayNameVi,
      isWeekend: true,
      isHoliday: false,
      isMakeupDay: false,
      isBlocked: true,
      label: `${dayNameVi} (Cuối tuần)`
    };
  }

  // 4. Ngày học bình thường
  return {
    dateStr,
    dayOfWeek,
    dayNameVi,
    isWeekend: false,
    isHoliday: false,
    isMakeupDay: false,
    isBlocked: false,
    label: dayNameVi
  };
}

export function isAttendanceDayBlocked(
  dateStr: string,
  holidays: AttendanceHoliday[] = []
): boolean {
  return getAttendanceDayInfo(dateStr, holidays).isBlocked;
}

/**
 * Xoá triệt để 1 bản ghi điểm danh của 1 học sinh trong 1 ngày trên Firestore
 * (dùng deleteField() để tránh setDoc merge giữ lại key cũ)
 */
export async function deleteSingleStudentAttendanceInFirestore(
  studentId: string,
  dateStr: string
): Promise<void> {
  const docRef = doc(db, 'students', studentId);
  await updateDoc(docRef, {
    [`attendanceRecords.${dateStr}`]: deleteField()
  });
}

/**
 * Huỷ điểm danh hàng loạt (theo lớp hoặc toàn trường, 1 ngày hoặc nhiều ngày) trên Firestore.
 * Dùng writeBatch + deleteField() chia chunk 400 để tuân thủ giới hạn 500 ops/batch của Firestore.
 */
export async function clearAttendanceForStudentsInFirestore(
  studentsToCheck: Student[],
  datesToClear: string[]
): Promise<{ updatedStudentsCount: number; clearedRecordsCount: number }> {
  if (!studentsToCheck.length || !datesToClear.length) {
    return { updatedStudentsCount: 0, clearedRecordsCount: 0 };
  }

  const dateSet = new Set(datesToClear);
  const studentUpdates: Array<{ studentId: string; dates: string[] }> = [];
  let clearedRecordsCount = 0;

  studentsToCheck.forEach(student => {
    const records = student.attendanceRecords;
    if (!records) return;
    const matchedDates = Object.keys(records).filter(d => dateSet.has(d));
    if (matchedDates.length > 0) {
      studentUpdates.push({ studentId: student.id, dates: matchedDates });
      clearedRecordsCount += matchedDates.length;
    }
  });

  if (studentUpdates.length === 0) {
    return { updatedStudentsCount: 0, clearedRecordsCount: 0 };
  }

  const CHUNK_SIZE = 400;
  for (let i = 0; i < studentUpdates.length; i += CHUNK_SIZE) {
    const chunk = studentUpdates.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    chunk.forEach(({ studentId, dates }) => {
      const docRef = doc(db, 'students', studentId);
      const payload: Record<string, any> = {};
      dates.forEach(d => {
        payload[`attendanceRecords.${d}`] = deleteField();
      });
      batch.update(docRef, payload);
    });
    await batch.commit();
  }

  return {
    updatedStudentsCount: studentUpdates.length,
    clearedRecordsCount
  };
}
