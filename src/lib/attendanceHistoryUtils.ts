import { collection, doc, getDocs, limit, orderBy, query, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { AttendanceHistoryLog, SchoolClass, Student } from '../data';
import { parseAttendanceTime } from './attendanceStatsUtils';
import { formatDateVN, getDayNameVi } from './attendanceScheduleUtils';

const HISTORY_COLLECTION = 'attendance_history';

export type AttendanceHistoryCategory = 'bgh' | 'ontime' | 'late';

export interface ClassDayHistoryRow {
  key: string;
  date: string; // YYYY-MM-DD
  dayNameVi: string; // Thứ 2..Chủ Nhật
  dateVN: string; // DD/MM/YYYY
  time: string; // HH:mm:ss
  timeSeconds: number;
  classId: string;
  className: string;
  actorName: string;
  actorRole: string;
  isBGH: boolean;
  isOnTime: boolean;
  category: AttendanceHistoryCategory;
  isLegacyFallback?: boolean;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  totalStudents: number;
  markedCount: number;
}

export function getCutoffSeconds(cutoffTimeStr: string = '07:45'): number {
  if (cutoffTimeStr && /^\d{2}:\d{2}$/.test(cutoffTimeStr)) {
    const [h, m] = cutoffTimeStr.split(':').map(Number);
    if (!isNaN(h) && !isNaN(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return h * 3600 + m * 60;
    }
  }
  return 7 * 3600 + 45 * 60;
}

export function classifyAttendanceHistory(
  actorRole: string | undefined,
  timeStr: string | undefined,
  cutoffTimeStr: string = '07:45'
): { isBGH: boolean; isOnTime: boolean; category: AttendanceHistoryCategory; formattedTime: string; seconds: number } {
  const isBGH = actorRole === 'admin';
  const parsed = parseAttendanceTime(timeStr);
  const cutoffSec = getCutoffSeconds(cutoffTimeStr);
  const seconds = parsed ? parsed.seconds : 0;
  const formattedTime = parsed ? parsed.formatted : (timeStr || '—');
  const isOnTime = parsed ? parsed.seconds <= cutoffSec : true;

  const category: AttendanceHistoryCategory = isBGH
    ? 'bgh'
    : isOnTime
    ? 'ontime'
    : 'late';

  return { isBGH, isOnTime, category, formattedTime, seconds };
}

/**
 * Ghi nhận 1 bản ghi lịch sử thao tác điểm danh lên Firestore (không chặn UI nếu lỗi mạng)
 */
export async function recordAttendanceHistoryLog(
  payload: Omit<AttendanceHistoryLog, 'id' | 'timestamp'>
): Promise<void> {
  try {
    const timestamp = new Date().toISOString();
    const id = `ah_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const cleanDoc: Record<string, any> = {
      id,
      date: payload.date,
      time: payload.time,
      timestamp,
      classId: payload.classId,
      className: payload.className,
      actorName: payload.actorName,
      actorRole: payload.actorRole,
      actionType: payload.actionType
    };
    if (payload.actorId) cleanDoc.actorId = payload.actorId;
    if (payload.studentId) cleanDoc.studentId = payload.studentId;
    if (payload.studentName) cleanDoc.studentName = payload.studentName;
    if (payload.status) cleanDoc.status = payload.status;
    if (payload.reason) cleanDoc.reason = payload.reason;
    if (typeof payload.affectedCount === 'number') cleanDoc.affectedCount = payload.affectedCount;

    await setDoc(doc(db, HISTORY_COLLECTION, id), cleanDoc);
  } catch (err) {
    console.warn('Không thể ghi lịch sử điểm danh lên Firestore:', err);
  }
}

/**
 * Tải nhật ký thao tác điểm danh gần nhất (giới hạn 250 bản ghi để tối ưu quota Firestore)
 */
export async function fetchAttendanceHistoryLogs(maxItems: number = 250): Promise<AttendanceHistoryLog[]> {
  try {
    const q = query(
      collection(db, HISTORY_COLLECTION),
      orderBy('timestamp', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    return snap.docs.map(d => ({ ...(d.data() as AttendanceHistoryLog), id: d.id }));
  } catch (err) {
    console.warn('Không thể tải nhật ký điểm danh từ Firestore:', err);
    return [];
  }
}

/**
 * Tổng hợp lịch sử điểm danh theo từng Lớp + Ngày từ dữ liệu điểm danh học sinh & nhật ký Firestore
 */
export function buildClassDayHistoryRows(
  students: Student[],
  classes: SchoolClass[],
  logs: AttendanceHistoryLog[],
  cutoffTimeStr: string = '07:45'
): ClassDayHistoryRow[] {
  const classMap = new Map<string, SchoolClass>();
  classes.forEach(c => classMap.set(c.id, c));

  // Đếm tổng sĩ số từng lớp
  const classTotalMap = new Map<string, number>();
  students.forEach(s => {
    if (s.isDeleted) return;
    classTotalMap.set(s.classId, (classTotalMap.get(s.classId) || 0) + 1);
  });

  // Lập chỉ mục log mới nhất theo classId + date để ưu tiên lấy chính xác người điểm danh
  const latestLogByClassDate = new Map<string, AttendanceHistoryLog>();
  for (const log of logs) {
    if (log.actionType === 'unmark_student') continue;
    const key = `${log.classId}__${log.date}`;
    const existing = latestLogByClassDate.get(key);
    if (!existing || (log.timestamp || '').localeCompare(existing.timestamp || '') > 0) {
      latestLogByClassDate.set(key, log);
    }
  }

  // Gom dữ liệu từ attendanceRecords của từng học sinh
  const groupMap = new Map<
    string,
    {
      classId: string;
      date: string;
      presentCount: number;
      absentCount: number;
      lateCount: number;
      markedCount: number;
      latestTimeSeconds: number;
      latestTimeFormatted: string;
      latestRawTime: string;
      latestMarkedBy?: string;
      latestMarkedByRole?: string;
      hasAnyBGH: boolean;
      bghActorName?: string;
    }
  >();

  students.forEach(s => {
    if (s.isDeleted || !s.attendanceRecords) return;
    Object.entries(s.attendanceRecords).forEach(([dateStr, rec]) => {
      if (!rec || !rec.status) return;
      const key = `${s.classId}__${dateStr}`;
      let entry = groupMap.get(key);
      if (!entry) {
        entry = {
          classId: s.classId,
          date: dateStr,
          presentCount: 0,
          absentCount: 0,
          lateCount: 0,
          markedCount: 0,
          latestTimeSeconds: -1,
          latestTimeFormatted: '',
          latestRawTime: '',
          hasAnyBGH: false
        };
        groupMap.set(key, entry);
      }

      entry.markedCount++;
      if (rec.status === 'present') entry.presentCount++;
      else if (rec.status === 'absent') entry.absentCount++;
      else if (rec.status === 'late' || rec.status === 'leave_early') entry.lateCount++;

      if (rec.markedByRole === 'admin') {
        entry.hasAnyBGH = true;
        if (rec.markedBy) entry.bghActorName = rec.markedBy;
      }

      const parsed = parseAttendanceTime(rec.time);
      const sec = parsed ? parsed.seconds : 0;
      if (sec >= entry.latestTimeSeconds) {
        entry.latestTimeSeconds = sec;
        entry.latestTimeFormatted = parsed ? parsed.formatted : (rec.time || '');
        entry.latestRawTime = rec.time || '';
        if (rec.markedBy) entry.latestMarkedBy = rec.markedBy;
        if (rec.markedByRole) entry.latestMarkedByRole = rec.markedByRole;
      } else if (!entry.latestMarkedBy && rec.markedBy) {
        entry.latestMarkedBy = rec.markedBy;
        entry.latestMarkedByRole = rec.markedByRole;
      }
    });
  });

  const rows: ClassDayHistoryRow[] = [];

  groupMap.forEach((entry, key) => {
    const cls = classMap.get(entry.classId);
    const className = cls?.name || 'Lớp học';
    const matchedLog = latestLogByClassDate.get(key);

    // Xác định người điểm danh & vai trò (ưu tiên metadata mới nhất trên bản ghi hoặc log Firestore)
    let actorRole = entry.latestMarkedByRole || matchedLog?.actorRole || '';
    let actorName = entry.latestMarkedBy || matchedLog?.actorName || '';
    let isLegacyFallback = false;

    if (!actorRole && entry.hasAnyBGH) {
      actorRole = 'admin';
      actorName = entry.bghActorName || 'Ban Giám Hiệu';
    }

    if (!actorName) {
      isLegacyFallback = true;
      actorRole = 'teacher';
      actorName = cls?.homeroomTeacher ? `${cls.homeroomTeacher} (GVCN)` : 'Giáo viên lớp';
    }

    const effectiveTime = entry.latestTimeFormatted || matchedLog?.time || entry.latestRawTime || '—';
    const { isBGH, isOnTime, category, formattedTime, seconds } = classifyAttendanceHistory(
      actorRole,
      effectiveTime,
      cutoffTimeStr
    );

    rows.push({
      key,
      date: entry.date,
      dayNameVi: getDayNameVi(entry.date),
      dateVN: formatDateVN(entry.date),
      time: formattedTime,
      timeSeconds: seconds,
      classId: entry.classId,
      className,
      actorName: isBGH && !actorName.toLowerCase().includes('bgh') && !actorName.toLowerCase().includes('ban giám hiệu')
        ? `${actorName} (BGH)`
        : actorName,
      actorRole,
      isBGH,
      isOnTime,
      category,
      isLegacyFallback,
      presentCount: entry.presentCount,
      absentCount: entry.absentCount,
      lateCount: entry.lateCount,
      totalStudents: classTotalMap.get(entry.classId) || entry.markedCount,
      markedCount: entry.markedCount
    });
  });

  // Sắp xếp mới nhất lên trên (theo ngày giảm dần, rồi giờ giảm dần, rồi tên lớp)
  rows.sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    const timeCmp = b.timeSeconds - a.timeSeconds;
    if (timeCmp !== 0) return timeCmp;
    return a.className.localeCompare(b.className, 'vi', { numeric: true });
  });

  return rows;
}
