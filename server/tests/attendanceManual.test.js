// 管理者手動補登打卡（POST／PUT／DELETE /api/attendance/manual）：
// 只有管理者、人資管理者可以用；記錄與指紋匯入的樣子相同（source 為 manual），工時與遲到早退照樣算進去；每一次變更都寫稽核記錄。
// 時間都是真實的 UTC：台灣 08:00 = 00:00Z。「現在」固定為台灣 2026/11/30 12:00。
import request from 'supertest';
import express from 'express';
import { jest } from '@jest/globals';

const saveMock = jest.fn();
const mockAttendanceRecord = jest.fn().mockImplementation((data = {}) => ({
  _id: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  ...data,
  save: saveMock,
}));
mockAttendanceRecord.find = jest.fn();
mockAttendanceRecord.exists = jest.fn();
mockAttendanceRecord.findById = jest.fn();
mockAttendanceRecord.deleteOne = jest.fn();

const mockEmployee = { findById: jest.fn(), find: jest.fn() };
const mockRecordAuditEvent = jest.fn();

jest.unstable_mockModule('../src/models/AttendanceRecord.js', () => ({ default: mockAttendanceRecord }));
jest.unstable_mockModule('../src/models/Employee.js', () => ({ default: mockEmployee }));
jest.unstable_mockModule('../src/models/AttendanceManagementSetting.js', () => ({ default: { findOne: jest.fn() } }));
jest.unstable_mockModule('../src/models/ShiftSchedule.js', () => ({ default: { find: jest.fn() } }));
jest.unstable_mockModule('../src/models/AttendanceSetting.js', () => ({ default: { findOne: jest.fn() } }));
jest.unstable_mockModule('../src/services/auditService.js', () => ({ recordAuditEvent: mockRecordAuditEvent }));

const EMPLOYEE_ID = '507f1f77bcf86cd799439011';
const ADMIN_ID = '507f1f77bcf86cd799439099';
const RECORD_ID = '507f1f77bcf86cd799439022';
const EMPLOYEE = { _id: EMPLOYEE_ID, name: '張雅惠', employeeId: 'EMP-0006' };

let app;
let currentUser;
let calculateWorkHours;
let calculateLateEarlyCount;

function mockEmployeeLookup(employee) {
  mockEmployee.findById.mockReturnValue({
    select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(employee) }),
  });
}

function validBody(extra = {}) {
  return { employee: EMPLOYEE_ID, action: 'clockIn', date: '2026-11-29', time: '08:00', reason: '忘記打卡，主管確認', ...extra };
}

function manualDoc(extra = {}) {
  return {
    _id: RECORD_ID,
    employee: EMPLOYEE_ID,
    action: 'clockIn',
    timestamp: new Date('2026-11-29T00:00:00.000Z'),
    remark: '忘記打卡',
    source: 'manual',
    createdBy: ADMIN_ID,
    save: saveMock,
    ...extra,
  };
}

beforeAll(async () => {
  const attendanceRoutes = (await import('../src/routes/attendanceRoutes.js')).default;
  ({ calculateWorkHours } = await import('../src/services/workHoursCalculationService.js'));
  ({ calculateLateEarlyCount } = await import('../src/services/attendanceDeductionService.js'));
  app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (currentUser) req.user = currentUser;
    next();
  });
  app.use('/api/attendance', attendanceRoutes);
});

beforeEach(() => {
  mockAttendanceRecord.mockClear();
  saveMock.mockReset();
  saveMock.mockResolvedValue(undefined);
  mockAttendanceRecord.exists.mockReset();
  mockAttendanceRecord.exists.mockResolvedValue(null);
  mockAttendanceRecord.findById.mockReset();
  mockAttendanceRecord.deleteOne.mockReset();
  mockAttendanceRecord.deleteOne.mockResolvedValue({ deletedCount: 1 });
  mockEmployee.findById.mockReset();
  mockEmployeeLookup(EMPLOYEE);
  mockRecordAuditEvent.mockReset();
  mockRecordAuditEvent.mockResolvedValue(null);
  currentUser = { id: ADMIN_ID, role: 'admin' };
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-30T04:00:00.000Z'));
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('補登打卡：權限', () => {
  it.each(['employee', 'supervisor', 'payroll_admin', 'auditor'])('%s 不能補登（403），也不會建立記錄', async (role) => {
    currentUser = { id: EMPLOYEE_ID, role };
    const res = await request(app).post('/api/attendance/manual').send(validBody());
    expect(res.status).toBe(403);
    expect(mockAttendanceRecord).not.toHaveBeenCalled();
    expect(mockRecordAuditEvent).not.toHaveBeenCalled();
  });

  it('員工也不能修改、刪除補登的記錄', async () => {
    currentUser = { id: EMPLOYEE_ID, role: 'employee' };
    const put = await request(app).put(`/api/attendance/manual/${RECORD_ID}`).send(validBody());
    const del = await request(app).delete(`/api/attendance/manual/${RECORD_ID}`);
    expect(put.status).toBe(403);
    expect(del.status).toBe(403);
    expect(mockAttendanceRecord.findById).not.toHaveBeenCalled();
    expect(mockAttendanceRecord.deleteOne).not.toHaveBeenCalled();
  });

  it.each(['admin', 'hr_admin'])('%s 可以補登（201）', async (role) => {
    currentUser = { id: ADMIN_ID, role };
    const res = await request(app).post('/api/attendance/manual').send(validBody());
    expect(res.status).toBe(201);
  });

  it('員工自己的線上打卡仍然只能打自己的、用伺服器時間（POST /api/attendance 不受影響）', async () => {
    currentUser = { id: EMPLOYEE_ID, role: 'employee' };
    const res = await request(app).post('/api/attendance').send({ employee: ADMIN_ID, action: 'clockIn' });
    expect(res.status).toBe(403);
  });
});

describe('補登打卡：新增', () => {
  it('台灣時間的日期與時間存成 source manual，記下補登的人與原因，並寫入稽核記錄', async () => {
    const res = await request(app).post('/api/attendance/manual').send(validBody({ reason: '  忘記打卡，主管確認  ' }));

    expect(res.status).toBe(201);
    expect(mockAttendanceRecord).toHaveBeenCalledTimes(1);
    // 與指紋匯入的記錄同樣的欄位（沒有 punchKey），多了補登的人
    expect(mockAttendanceRecord.mock.calls[0][0]).toEqual({
      employee: EMPLOYEE_ID,
      action: 'clockIn',
      timestamp: new Date('2026-11-29T00:00:00.000Z'),
      remark: '忘記打卡，主管確認',
      source: 'manual',
      createdBy: ADMIN_ID,
    });
    expect(saveMock).toHaveBeenCalledTimes(1);
    expect(res.body).toEqual(expect.objectContaining({
      source: 'manual',
      action: 'clockIn',
      remark: '忘記打卡，主管確認',
      employee: { _id: EMPLOYEE_ID, name: '張雅惠', employeeId: 'EMP-0006' },
    }));
    expect(res.body.punchKey).toBeUndefined();

    // 重複判斷：同一位員工、同一個動作、同一分鐘（不論來源）
    expect(mockAttendanceRecord.exists).toHaveBeenCalledWith({
      employee: EMPLOYEE_ID,
      action: 'clockIn',
      timestamp: { $gte: new Date('2026-11-29T00:00:00.000Z'), $lt: new Date('2026-11-29T00:01:00.000Z') },
    });

    expect(mockRecordAuditEvent).toHaveBeenCalledTimes(1);
    expect(mockRecordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'ATTENDANCE_MANUAL_CREATE',
      resourceType: 'AttendanceRecord',
      resourceId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      summary: expect.objectContaining({
        employee: EMPLOYEE_ID,
        employeeNo: 'EMP-0006',
        action: 'clockIn',
        timestamp: '2026-11-29T00:00:00.000Z',
        reason: '忘記打卡，主管確認',
      }),
    }));
  });

  it('外出登記、休息也可以補登；凌晨的時間換算成前一天的 UTC', async () => {
    const res = await request(app).post('/api/attendance/manual').send(validBody({ action: 'outing', date: '2026-11-30', time: '00:05' }));
    expect(res.status).toBe(201);
    expect(mockAttendanceRecord.mock.calls[0][0]).toEqual(expect.objectContaining({
      action: 'outing',
      timestamp: new Date('2026-11-29T16:05:00.000Z'),
    }));
  });

  it.each([
    [{ employee: '' }, 400, '請選擇員工'],
    [{ employee: 'not-an-id' }, 400, '員工編號不正確'],
    [{ action: '' }, 400, '請選擇打卡動作'],
    [{ action: 'clockOutt' }, 400, '打卡動作不正確'],
    [{ date: '2026/11/29' }, 400, '日期格式不正確，請使用 YYYY-MM-DD'],
    [{ date: '2026-02-30' }, 400, '日期不正確，請重新選擇'],
    [{ date: '1999-12-31' }, 400, '日期不正確，請重新選擇'],
    [{ time: '8:00' }, 400, '時間格式不正確，請使用 HH:mm'],
    [{ time: '24:00' }, 400, '時間不正確，請重新輸入'],
    [{ reason: '   ' }, 400, '請填寫補登原因'],
    [{ reason: '字'.repeat(201) }, 400, '補登原因最多 200 字'],
    // 現在是台灣 11/30 12:00
    [{ date: '2026-11-30', time: '12:01' }, 400, '補登時間不可晚於現在'],
    [{ date: '2026-12-01', time: '08:00' }, 400, '補登時間不可晚於現在'],
  ])('驗證：%j → %i %s', async (extra, status, message) => {
    const res = await request(app).post('/api/attendance/manual').send(validBody(extra));
    expect(res.status).toBe(status);
    expect(res.body.error).toBe(message);
    expect(saveMock).not.toHaveBeenCalled();
    expect(mockRecordAuditEvent).not.toHaveBeenCalled();
  });

  it('現在這一分鐘可以補登', async () => {
    const res = await request(app).post('/api/attendance/manual').send(validBody({ date: '2026-11-30', time: '12:00' }));
    expect(res.status).toBe(201);
  });

  it('找不到員工時回 404', async () => {
    mockEmployeeLookup(null);
    const res = await request(app).post('/api/attendance/manual').send(validBody());
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('找不到這位員工，請重新選擇');
    expect(saveMock).not.toHaveBeenCalled();
  });

  it('同一分鐘已經有相同動作的打卡（例如指紋匯入的）時回 409，不重複建立', async () => {
    mockAttendanceRecord.exists.mockResolvedValue({ _id: 'existing' });
    const res = await request(app).post('/api/attendance/manual').send(validBody());
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('這位員工在同一分鐘已經有相同動作的打卡記錄，不需要重複補登');
    expect(saveMock).not.toHaveBeenCalled();
    expect(mockRecordAuditEvent).not.toHaveBeenCalled();
  });

  it('資料庫錯誤時回中文訊息，不寫稽核記錄', async () => {
    saveMock.mockRejectedValue(Object.assign(new Error('boom'), { name: 'MongoServerError' }));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).post('/api/attendance/manual').send(validBody());
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('補登打卡失敗，請稍後再試');
    expect(mockRecordAuditEvent).not.toHaveBeenCalled();
  });
});

describe('補登打卡：修改與刪除（只限手動補登的記錄）', () => {
  it('修改動作、時間與原因，記下修改的人，稽核記錄有修改前後', async () => {
    const doc = manualDoc();
    mockAttendanceRecord.findById.mockResolvedValue(doc);

    const res = await request(app)
      .put(`/api/attendance/manual/${RECORD_ID}`)
      .send({ action: 'clockOut', date: '2026-11-29', time: '17:30', reason: '下班忘記簽退' });

    expect(res.status).toBe(200);
    expect(doc).toEqual(expect.objectContaining({
      action: 'clockOut',
      timestamp: new Date('2026-11-29T09:30:00.000Z'),
      remark: '下班忘記簽退',
      updatedBy: ADMIN_ID,
      source: 'manual',
      createdBy: ADMIN_ID,
    }));
    expect(saveMock).toHaveBeenCalledTimes(1);
    // 重複判斷排除自己
    expect(mockAttendanceRecord.exists).toHaveBeenCalledWith(expect.objectContaining({
      employee: EMPLOYEE_ID,
      action: 'clockOut',
      _id: { $ne: RECORD_ID },
    }));
    expect(mockRecordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'ATTENDANCE_MANUAL_UPDATE',
      resourceId: RECORD_ID,
      summary: {
        before: { employee: EMPLOYEE_ID, action: 'clockIn', timestamp: '2026-11-29T00:00:00.000Z', reason: '忘記打卡' },
        after: { employee: EMPLOYEE_ID, action: 'clockOut', timestamp: '2026-11-29T09:30:00.000Z', reason: '下班忘記簽退' },
      },
    }));
  });

  it.each(['online', 'import', undefined])('來源為 %s 的記錄不能修改、刪除（403）', async (source) => {
    mockAttendanceRecord.findById.mockResolvedValue(manualDoc({ source }));

    const put = await request(app).put(`/api/attendance/manual/${RECORD_ID}`).send(validBody());
    const del = await request(app).delete(`/api/attendance/manual/${RECORD_ID}`);

    expect(put.status).toBe(403);
    expect(put.body.error).toContain('只有手動補登的打卡記錄可以修改或刪除');
    expect(del.status).toBe(403);
    expect(saveMock).not.toHaveBeenCalled();
    expect(mockAttendanceRecord.deleteOne).not.toHaveBeenCalled();
    expect(mockRecordAuditEvent).not.toHaveBeenCalled();
  });

  it('修改時不能換員工；修改成與其他打卡同一分鐘時回 409', async () => {
    mockAttendanceRecord.findById.mockResolvedValue(manualDoc());
    const otherEmployee = await request(app)
      .put(`/api/attendance/manual/${RECORD_ID}`)
      .send(validBody({ employee: '507f1f77bcf86cd799439033' }));
    expect(otherEmployee.status).toBe(400);
    expect(otherEmployee.body.error).toBe('補登的記錄不能更換員工，請刪除後重新補登');

    mockAttendanceRecord.exists.mockResolvedValue({ _id: 'other' });
    const duplicate = await request(app).put(`/api/attendance/manual/${RECORD_ID}`).send(validBody());
    expect(duplicate.status).toBe(409);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it('刪除補登的記錄並寫入稽核記錄；找不到記錄回 404', async () => {
    mockAttendanceRecord.findById.mockResolvedValue(manualDoc());
    const res = await request(app).delete(`/api/attendance/manual/${RECORD_ID}`);
    expect(res.status).toBe(200);
    expect(mockAttendanceRecord.deleteOne).toHaveBeenCalledWith({ _id: RECORD_ID, source: 'manual' });
    expect(mockRecordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: 'ATTENDANCE_MANUAL_DELETE',
      resourceId: RECORD_ID,
      summary: { employee: EMPLOYEE_ID, action: 'clockIn', timestamp: '2026-11-29T00:00:00.000Z', reason: '忘記打卡' },
    }));

    mockAttendanceRecord.findById.mockResolvedValue(null);
    const missing = await request(app).delete(`/api/attendance/manual/${RECORD_ID}`);
    expect(missing.status).toBe(404);

    const badId = await request(app).delete('/api/attendance/manual/xyz');
    expect(badId.status).toBe(400);
    expect(badId.body.error).toBe('打卡記錄編號不正確');
  });
});

describe('補登的打卡照樣算進工時與遲到早退（與指紋匯入相同）', () => {
  const DAY = { _id: 'day', code: '日', name: '日班', semanticType: 'work', startTime: '08:00', endTime: '17:00', breakDuration: 60 };
  const SETTING = {
    shifts: [DAY],
    abnormalRules: { lateGrace: 0, earlyLeaveGrace: 0 },
    actionBuffers: {
      clockIn: { earlyMinutes: 60, lateMinutes: 240 },
      clockOut: { earlyMinutes: 240, lateMinutes: 120 },
    },
  };
  const SCHEDULE = { _id: 'sched-1021', employee: EMPLOYEE_ID, date: new Date('2026-10-21T00:00:00.000Z'), shiftId: 'day' };

  async function createManual(action, time) {
    mockAttendanceRecord.mockClear();
    const res = await request(app).post('/api/attendance/manual').send(validBody({ action, date: '2026-10-21', time }));
    expect(res.status).toBe(201);
    return mockAttendanceRecord.mock.calls[0][0];
  }

  it('補登 08:20 簽到、16:30 簽退：算出勤與工時，也算遲到、早退，來源標示手動補登', async () => {
    const clockIn = await createManual('clockIn', '08:20');
    const clockOut = await createManual('clockOut', '16:30');

    const hours = await calculateWorkHours(EMPLOYEE_ID, '2026-10-01', {
      employee: { _id: EMPLOYEE_ID },
      attendanceSetting: SETTING,
      schedules: [SCHEDULE],
      attendanceRecords: [clockIn, clockOut],
    });
    expect(hours.workDays).toBe(1);
    expect(hours.dailyDetails[0]).toEqual(expect.objectContaining({
      date: '2026-10-21',
      hasAttendance: true,
      clockInTime: '2026-10-21T00:20:00.000Z',
      clockOutTime: '2026-10-21T08:30:00.000Z',
      clockInSource: 'manual',
      clockOutSource: 'manual',
    }));

    const lateEarly = await calculateLateEarlyCount(EMPLOYEE_ID, '2026-10', {
      attendanceSetting: SETTING,
      schedules: [SCHEDULE],
      attendanceRecords: [clockIn, clockOut],
    });
    expect(lateEarly.lateDetails.map((item) => item.minutesLate)).toEqual([20]);
    expect(lateEarly.earlyLeaveDetails.map((item) => item.minutesEarly)).toEqual([30]);
  });
});
