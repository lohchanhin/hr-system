import mongoose from 'mongoose';
import AttendanceRecord from '../models/AttendanceRecord.js';
import Employee from '../models/Employee.js';
import { recordAuditEvent } from '../services/auditService.js';
import { sendSafeError } from '../utils/requestSecurity.js';
import { createDateFromParts, getTimezone } from '../utils/timeWindow.js';

/**
 * 手動補登打卡（管理者、人資管理者）：員工忘了打卡、考勤機故障時，由管理者替員工補一筆打卡。
 * - 記錄的樣子與指紋匯入的完全相同（employee、action、timestamp、remark，沒有 punchKey），只是 source 為 'manual'，
 *   另外記下補登的人（createdBy）。工時、遲到早退、報表與薪資都不分來源，簽到取最早、簽退取最晚，補登的打卡照樣算進去。
 * - 時間是考勤時區（台灣）的日期與時間，精確到分鐘；不可晚於現在。
 * - 同一位員工、同一個動作、同一分鐘已經有打卡（不論來源）時不重複建立，與匯入的重複判斷相同。
 * - 只有手動補登的記錄可以修改、刪除；線上打卡與指紋匯入的記錄是原始資料，一律不能改。
 * - 新增、修改、刪除都寫入稽核記錄（誰、哪一位員工、改了什麼、原因）。
 */

// 與 AttendanceRecord.action 的 enum 相同（上班簽到、下班簽退、外出登記、休息）
export const MANUAL_PUNCH_ACTIONS = Object.freeze(['clockIn', 'clockOut', 'outing', 'breakIn']);
export const MANUAL_REASON_MAX_LENGTH = 200;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})$/;
const MS_PER_MINUTE = 60 * 1000;
// 太久以前的日期幾乎一定是打錯（例如 0202 年），不讓它進到薪資計算
const MIN_YEAR = 2000;

const EMPLOYEE_SELECT = 'name employeeId';

function toStringId(value) {
  if (!value) return '';
  if (typeof value === 'object' && value._id !== undefined) return String(value._id);
  return String(value);
}

class ManualPunchError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ManualPunchError';
    this.status = status;
  }
}

function fail(status, message) {
  throw new ManualPunchError(status, message);
}

// 'YYYY-MM-DD' + 'HH:mm'（台灣時間）轉成時間點；2/30、25:00 這種會被 Date.UTC 自動進位的值直接擋下
function parseManualTimestamp(dateText, timeText) {
  const dateMatch = DATE_PATTERN.exec(String(dateText ?? '').trim());
  if (!dateMatch) fail(400, '日期格式不正確，請使用 YYYY-MM-DD');
  const [year, month, day] = dateMatch.slice(1).map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    year < MIN_YEAR ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    fail(400, '日期不正確，請重新選擇');
  }
  const timeMatch = TIME_PATTERN.exec(String(timeText ?? '').trim());
  if (!timeMatch) fail(400, '時間格式不正確，請使用 HH:mm');
  const [hour, minute] = timeMatch.slice(1).map(Number);
  if (hour > 23 || minute > 59) fail(400, '時間不正確，請重新輸入');
  const timestamp = createDateFromParts({ year, month, day, hour, minute, second: 0 }, getTimezone());
  if (!timestamp || Number.isNaN(timestamp.getTime())) fail(400, '無法解析補登的日期時間');
  if (timestamp.getTime() > Date.now()) fail(400, '補登時間不可晚於現在');
  return timestamp;
}

function parseAction(value) {
  const action = typeof value === 'string' ? value.trim() : '';
  if (!action) fail(400, '請選擇打卡動作');
  if (!MANUAL_PUNCH_ACTIONS.includes(action)) fail(400, '打卡動作不正確');
  return action;
}

function parseReason(value) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (!reason) fail(400, '請填寫補登原因');
  if (reason.length > MANUAL_REASON_MAX_LENGTH) fail(400, `補登原因最多 ${MANUAL_REASON_MAX_LENGTH} 字`);
  return reason;
}

function parseRecordId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id || !mongoose.Types.ObjectId.isValid(id)) fail(400, '打卡記錄編號不正確');
  return id;
}

// 同一位員工、同一個動作、同一分鐘已經有打卡（不論來源）：與匯入的重複判斷相同（punchMinuteKey）
async function assertNotDuplicate({ employeeId, action, timestamp, excludeId }) {
  const minuteStart = Math.floor(timestamp.getTime() / MS_PER_MINUTE) * MS_PER_MINUTE;
  const duplicate = await AttendanceRecord.exists({
    employee: employeeId,
    action,
    timestamp: { $gte: new Date(minuteStart), $lt: new Date(minuteStart + MS_PER_MINUTE) },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  });
  if (duplicate) fail(409, '這位員工在同一分鐘已經有相同動作的打卡記錄，不需要重複補登');
}

async function loadManualRecord(id) {
  const record = await AttendanceRecord.findById(id);
  if (!record) fail(404, '找不到這筆打卡記錄，可能已被刪除，請重新查詢');
  if (record.source !== 'manual') {
    fail(403, '只有手動補登的打卡記錄可以修改或刪除；線上打卡與指紋匯入的記錄不能變更');
  }
  return record;
}

function snapshot(record) {
  return {
    employee: toStringId(record.employee),
    action: record.action,
    timestamp: record.timestamp instanceof Date ? record.timestamp.toISOString() : record.timestamp,
    reason: record.remark ?? '',
  };
}

function toResponse(record, employee) {
  const body = typeof record.toObject === 'function' ? record.toObject() : { ...record };
  delete body.punchKey;
  delete body.save;
  if (employee) {
    body.employee = { _id: employee._id, name: employee.name, employeeId: employee.employeeId };
  }
  return body;
}

function handleError(req, res, err, defaultMessage) {
  if (err instanceof ManualPunchError) {
    return res.status(err.status).json({ error: err.message });
  }
  return sendSafeError(req, res, err, { defaultMessage });
}

function resolveActorId(req) {
  const actorId = toStringId(req.user?.id);
  if (!actorId) fail(401, '登入狀態已失效，請重新登入');
  return actorId;
}

/** POST /api/attendance/manual：{ employee, action, date: 'YYYY-MM-DD', time: 'HH:mm', reason } */
export async function createManualRecord(req, res) {
  try {
    const actorId = resolveActorId(req);
    const body = req.body || {};
    const employeeId = typeof body.employee === 'string' ? body.employee.trim() : '';
    if (!employeeId) fail(400, '請選擇員工');
    if (!mongoose.Types.ObjectId.isValid(employeeId)) fail(400, '員工編號不正確');
    const action = parseAction(body.action);
    const timestamp = parseManualTimestamp(body.date, body.time);
    const reason = parseReason(body.reason);

    const employee = await Employee.findById(employeeId).select(EMPLOYEE_SELECT).lean();
    if (!employee) fail(404, '找不到這位員工，請重新選擇');

    await assertNotDuplicate({ employeeId: employee._id, action, timestamp });

    const record = new AttendanceRecord({
      employee: employee._id,
      action,
      timestamp,
      remark: reason,
      source: 'manual',
      createdBy: actorId,
    });
    await record.save();

    await recordAuditEvent({
      req,
      action: 'ATTENDANCE_MANUAL_CREATE',
      resourceType: 'AttendanceRecord',
      resourceId: record._id,
      summary: { ...snapshot(record), employeeNo: employee.employeeId ?? '', employeeName: employee.name ?? '' },
    });

    return res.status(201).json(toResponse(record, employee));
  } catch (err) {
    return handleError(req, res, err, '補登打卡失敗，請稍後再試');
  }
}

/** PUT /api/attendance/manual/:id：可改動作、日期、時間與原因；員工不能換（換人請刪除後重新補登） */
export async function updateManualRecord(req, res) {
  try {
    const actorId = resolveActorId(req);
    const id = parseRecordId(req.params?.id);
    const body = req.body || {};
    const action = parseAction(body.action);
    const timestamp = parseManualTimestamp(body.date, body.time);
    const reason = parseReason(body.reason);

    const record = await loadManualRecord(id);
    if (body.employee && toStringId(body.employee) !== toStringId(record.employee)) {
      fail(400, '補登的記錄不能更換員工，請刪除後重新補登');
    }
    const before = snapshot(record);

    await assertNotDuplicate({ employeeId: record.employee, action, timestamp, excludeId: record._id });

    record.action = action;
    record.timestamp = timestamp;
    record.remark = reason;
    record.updatedBy = actorId;
    record.updatedAt = new Date(Date.now());
    await record.save();

    await recordAuditEvent({
      req,
      action: 'ATTENDANCE_MANUAL_UPDATE',
      resourceType: 'AttendanceRecord',
      resourceId: record._id,
      summary: { before, after: snapshot(record) },
    });

    return res.json(toResponse(record));
  } catch (err) {
    return handleError(req, res, err, '修改補登打卡失敗，請稍後再試');
  }
}

/** DELETE /api/attendance/manual/:id */
export async function deleteManualRecord(req, res) {
  try {
    resolveActorId(req);
    const id = parseRecordId(req.params?.id);
    const record = await loadManualRecord(id);
    const before = snapshot(record);

    // 條件再帶 source：讀取與刪除之間不會變成刪到別的來源（source 本身也不可修改）
    await AttendanceRecord.deleteOne({ _id: record._id, source: 'manual' });

    await recordAuditEvent({
      req,
      action: 'ATTENDANCE_MANUAL_DELETE',
      resourceType: 'AttendanceRecord',
      resourceId: record._id,
      summary: before,
    });

    return res.json({ ok: true });
  } catch (err) {
    return handleError(req, res, err, '刪除補登打卡失敗，請稍後再試');
  }
}
