// scheduleRoutes.test.ts (或 .js)
// 整合版：含 list / create(upsert) / monthly / supervisor / export(pdf|excel) / batch / delete-old

import request from 'supertest';
import express from 'express';
import { jest } from '@jest/globals';
import { registerHolidayResolverModelMocks } from './helpers/holidayResolverMocks.js';
import { buildLeaveFieldServiceMock } from './helpers/leaveFieldServiceMock.js';
import { registerScheduleAccessModeMocks } from './helpers/scheduleAccessModeMocks.js';
import ExcelJS from 'exceljs';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-bytes';

/* ----------------------------- Mocks: Models ----------------------------- */
// 統一成物件型態，提供各端點會用到的方法
const mockShiftSchedule = {
  find: jest.fn(() => ({ populate: jest.fn().mockResolvedValue([]) })),
  countDocuments: jest.fn(),
  findOne: jest.fn(),
  create: jest.fn(),
  insertMany: jest.fn(),
  deleteMany: jest.fn(),
  updateMany: jest.fn(),
  findById: jest.fn(),
  findByIdAndDelete: jest.fn(),
  startSession: jest.fn(),
  bulkWrite: jest.fn(),
};

const mockApprovalRequest = { findOne: jest.fn(), find: jest.fn() };

const mockEmployee = { find: jest.fn(), findById: jest.fn() };
const mockAttendanceSetting = { findOne: jest.fn() };
// 「相關簽核」清單另外讀的表單與欄位
const mockFormTemplate = { find: jest.fn() };
const mockFormField = { find: jest.fn() };
const mockDepartment = { find: jest.fn() };
const mockHoliday = { find: jest.fn() };
const mockHolidayMoveSetting = { find: jest.fn() };
const mockHolidayRestResolution = { find: jest.fn() };
const mockScheduleDayMemo = {
  find: jest.fn(),
  findOneAndUpdate: jest.fn(),
  findOneAndDelete: jest.fn(),
};

const mockGetLeaveFieldIds = jest.fn();
// 設成陣列時，getAllLeaveFieldInfos 回傳這幾張請假表單（測多張請假表單用）；null 則由 mockGetLeaveFieldIds 的那一張推得
let mockAllLeaveForms = null;
const mockLeaveFieldService = buildLeaveFieldServiceMock(mockGetLeaveFieldIds, { getAllOverride: () => mockAllLeaveForms });
const mockIsTokenBlacklisted = jest.fn();
const mockAssertScheduleRuleCompliance = jest.fn();
const mockIsLaborRuleValidationError = jest.fn((error) => Array.isArray(error?.violations));

const createSelectResponse = (rows = []) => {
  const chain = {
    lean: jest.fn().mockResolvedValue(rows),
  };
  chain.then = (resolve) => Promise.resolve(rows).then(resolve);
  chain.catch = (reject) => Promise.resolve(rows).catch(reject);
  return chain;
};

const buildScheduleDoc = (data = {}) => {
  const doc = {
    _id: 'sch1',
    employee: 'e1',
    date: new Date('2023-01-01'),
    shiftId: 'old',
    department: 'd1',
    subDepartment: 'sd1',
    ...data,
  };
  doc.save = jest.fn().mockImplementation(function save() {
    return Promise.resolve({ ...this });
  });
  return doc;
};

const setupBatchPersistence = (existingRows = [], writtenRows = []) => {
  mockShiftSchedule.find
    .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(existingRows) })
    .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(writtenRows) });
  mockShiftSchedule.bulkWrite.mockResolvedValue({ acknowledged: true });
};

const buildPopulateChain = (value) => {
  const chain = {
    select: jest.fn(function select() {
      return chain;
    }),
    populate: jest.fn(function populate() {
      return chain;
    }),
    lean: jest.fn().mockResolvedValue(value),
  };
  return chain;
};

const toBuffer = (body) => {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (Array.isArray(body)) return Buffer.from(body);
  if (body && typeof body === 'object' && 'data' in body) {
    return Buffer.from(body.data);
  }
  const type = body === null
    ? 'null'
    : `${typeof body}:${body.constructor?.name ?? 'unknown'}`;
  throw new Error(`Unexpected response body type: ${type}`);
};

/* --------------------------- jest.mock 設定區 --------------------------- */


jest.unstable_mockModule('../src/models/ShiftSchedule.js', () => ({ default: mockShiftSchedule }));
jest.unstable_mockModule('../src/models/approval_request.js', () => ({ default: mockApprovalRequest }));
jest.unstable_mockModule('../src/models/Employee.js', () => ({ default: mockEmployee }));
jest.unstable_mockModule('../src/models/AttendanceSetting.js', () => ({ default: mockAttendanceSetting }));
jest.unstable_mockModule('../src/models/form_template.js', () => ({ default: mockFormTemplate }));
jest.unstable_mockModule('../src/models/form_field.js', () => ({ default: mockFormField }));
jest.unstable_mockModule('../src/models/Department.js', () => ({ default: mockDepartment }));
jest.unstable_mockModule('../src/models/Holiday.js', () => ({ default: mockHoliday }));
jest.unstable_mockModule('../src/models/HolidayMoveSetting.js', () => ({ default: mockHolidayMoveSetting }));
const holidayResolverMocks = await registerHolidayResolverModelMocks(jest);
// 測試用到的年度（2020–2030）公司行事曆都當作已核定：匯入不會多一則「尚未核定」提醒，也不會暫代固定日期的國定假日
holidayResolverMocks.CalendarYear.__setRows(Array.from({ length: 11 }, (_, index) => ({ year: 2020 + index, state: 'approved' })));
jest.unstable_mockModule('../src/models/HolidayRestResolution.js', () => ({ default: mockHolidayRestResolution }));
jest.unstable_mockModule('../src/models/ScheduleDayMemo.js', () => ({ default: mockScheduleDayMemo }));
jest.unstable_mockModule('../src/services/leaveFieldService.js', () => mockLeaveFieldService);
jest.unstable_mockModule('../src/services/laborRuleValidationService.js', () => ({
  assertScheduleRuleCompliance: mockAssertScheduleRuleCompliance,
  isLaborRuleValidationError: mockIsLaborRuleValidationError,
}));
jest.unstable_mockModule('../src/utils/tokenBlacklist.js', () => ({
  isTokenBlacklisted: mockIsTokenBlacklisted,
}));
// 這個檔案大多測主管排直屬部屬：2026/11 起要把排班權限存成「主管與排班人員」才有（預設只有排班人員能排班）
const scheduleAccessMode = await registerScheduleAccessModeMocks(jest);

let currentRole = 'supervisor';

/* --------------------------------- App --------------------------------- */
let app;
let scheduleRoutes;
let authorizeRoles;

beforeAll(async () => {
  ({ authorizeRoles } = await import('../src/middleware/auth.js'));
  scheduleRoutes = (await import('../src/routes/scheduleRoutes.js')).default;
  app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.user = { id: 'tester', role: currentRole };
    next();
  });
  app.use('/api/schedules', scheduleRoutes);
});

beforeEach(() => {
  currentRole = 'supervisor';
  scheduleAccessMode.allowSupervisors();
  mockShiftSchedule.find.mockReset();
  mockShiftSchedule.countDocuments.mockReset();
  mockShiftSchedule.countDocuments.mockResolvedValue(0);
  mockShiftSchedule.findOne.mockReset();
  mockShiftSchedule.create.mockReset();
  mockShiftSchedule.insertMany.mockReset();
  mockShiftSchedule.deleteMany.mockReset();
  mockShiftSchedule.updateMany.mockReset();
  mockShiftSchedule.findById.mockReset();
  mockShiftSchedule.findByIdAndDelete.mockReset();
  mockShiftSchedule.startSession.mockReset();
  mockShiftSchedule.bulkWrite.mockReset();
  mockScheduleDayMemo.find.mockReset();
  mockScheduleDayMemo.find.mockReturnValue({
    sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
  });
  mockScheduleDayMemo.findOneAndUpdate.mockReset();
  mockScheduleDayMemo.findOneAndDelete.mockReset();

  mockApprovalRequest.findOne.mockReset();
  mockApprovalRequest.find.mockReset();
  mockApprovalRequest.find.mockReturnValue({
    select: jest.fn().mockReturnThis(),
    populate: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue([]),
  });
  mockFormTemplate.find.mockReset();
  mockFormTemplate.find.mockReturnValue({
    select: jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue([
        { _id: 'form1', name: '請假', category: '人事類', semanticType: 'leave' },
        { _id: 'form2', name: '客戶請假單', category: '人事類', semanticType: 'leave' },
        { _id: 'form3', name: '加班申請', category: '人事類', semanticType: 'overtime' },
      ]),
    }),
  });
  mockFormField.find.mockReset();
  mockFormField.find.mockReturnValue({
    select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
  });
  mockAllLeaveForms = null;
  mockGetLeaveFieldIds.mockReset();
  mockGetLeaveFieldIds.mockResolvedValue({
    formId: 'form1',
    startId: 's',
    endId: 'e',
    typeId: 't',
    typeOptions: [],
  });
  mockIsTokenBlacklisted.mockReset();
  mockIsTokenBlacklisted.mockResolvedValue(false);
  mockAssertScheduleRuleCompliance.mockReset();
  mockAssertScheduleRuleCompliance.mockResolvedValue({ ok: true, violations: [] });
  mockIsLaborRuleValidationError.mockClear();
  mockEmployee.find.mockReset();
  mockEmployee.find.mockReturnValue({
    select: jest.fn().mockImplementation(() => createSelectResponse([])),
    lean: jest.fn().mockResolvedValue([]),
  });
  mockEmployee.findById.mockReset();
  mockEmployee.findById.mockImplementation(async (id) => {
    if (!id) return null;
    return { _id: id, role: currentRole, supervisor: 'tester' };
  });
  mockAttendanceSetting.findOne.mockReset();
  mockAttendanceSetting.findOne.mockReturnValue({
    lean: jest.fn().mockResolvedValue({
      shifts: [{ _id: 's1', name: 'Morning' }]
    })
  });
  mockDepartment.find.mockReset();
  mockDepartment.find.mockReturnValue({
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue([])
  });
  mockHoliday.find.mockReset();
  mockHoliday.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
  mockHolidayMoveSetting.find.mockReset();
  mockHolidayMoveSetting.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
  mockHolidayRestResolution.find.mockReset();
  mockHolidayRestResolution.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });

});

/* --------------------------------- Tests -------------------------------- */
describe('Schedule API', () => {
const buildScheduleAppWithRole = (role) => {
    const exportApp = express();
    exportApp.use(express.json());
    exportApp.use((req, res, next) => {
      currentRole = role;
      req.user = { id: 'tester', role };
      next();
    });
    exportApp.use(
      '/api/schedules',
      (req, res, next) => {
        if (req.method === 'GET') {
          if (req.path?.startsWith('/export')) {
            return authorizeRoles('admin', 'supervisor')(req, res, next);
          }
          return authorizeRoles('employee', 'supervisor', 'admin')(req, res, next);
        }
        return authorizeRoles('supervisor', 'admin')(req, res, next);
      },
      scheduleRoutes
    );
    return exportApp;
};

const buildAuthHeader = (role = 'supervisor', overrides = {}) => {
  currentRole = role;
  const payload = { id: 'tester', role, ver: 0, ...overrides };
  const token = jwt.sign(payload, process.env.JWT_SECRET || 'secret', {
    algorithm: 'HS256',
    issuer: 'hr-system',
    audience: 'hr-system-api',
  });
  return `Bearer ${token}`;
};

  it('lists schedules', async () => {
    const fakeSchedules = [{ shiftId: 's1', date: new Date('2023-01-01') }];
    mockShiftSchedule.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(fakeSchedules)
    });

    const res = await request(app).get('/api/schedules');

    expect(res.status).toBe(200);
    expect(res.body).toEqual([
      { shiftId: 's1', date: '2023/01/01', shiftName: 'Morning', shiftCode: '' }
    ]);
  });

  it('returns 500 if listing fails', async () => {
    mockShiftSchedule.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockRejectedValue(new Error('fail')),
    });

    const res = await request(app).get('/api/schedules');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'fail' });
  });

  it('creates schedule', async () => {
    const payload = { employee: 'e1', date: '2023-01-01', shiftId: 's1' };
    const fake = { ...payload, _id: '1' };

    mockShiftSchedule.findOne.mockResolvedValue(null);
    mockApprovalRequest.findOne.mockResolvedValue(null);
    mockShiftSchedule.create.mockResolvedValue(fake);

    const res = await request(app).post('/api/schedules').send(payload);

    expect(res.status).toBe(201);
    expect(mockShiftSchedule.create).toHaveBeenCalledWith({
      employee: payload.employee,
      date: new Date(payload.date),
      shiftId: payload.shiftId,
      department: undefined,
      subDepartment: undefined,
      needsReconfirm: true,
    });
    expect(res.body).toEqual(fake);
  });

  it('rejects creation if schedule exists', async () => {
    mockShiftSchedule.findOne.mockResolvedValue({ _id: '1', department: 'd1', shiftId: 'existing-shift' });
    const res = await request(app)
      .post('/api/schedules')
      .send({ employee: 'e1', date: '2023-01-01', shiftId: 's1' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'employee conflict',
      conflict: {
        employee: 'e1',
        date: '2023-01-01T00:00:00.000Z',
        existingScheduleId: '1',
        existingShiftId: 'existing-shift',
        requestedShiftId: 's1',
      },
    });
  });

  // 2026-11 複查（真的資料庫重現）：同一格同時新增兩次，後到的回了資料庫的 E11000 原文（含資料庫與集合名稱）
  it('同一格同時新增（撞到唯一索引）：回覆 employee conflict，不外洩資料庫錯誤訊息', async () => {
    mockShiftSchedule.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ _id: 'winner', shiftId: 'other-shift' });
    mockShiftSchedule.create.mockRejectedValue(Object.assign(
      new Error('E11000 duplicate key error collection: hr.shiftschedules index: employee_1_date_1 dup key'),
      { code: 11000 },
    ));

    const res = await request(app)
      .post('/api/schedules')
      .send({ employee: 'e1', date: '2023-01-01', shiftId: 's1' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'employee conflict',
      conflict: {
        employee: 'e1',
        date: '2023-01-01T00:00:00.000Z',
        existingScheduleId: 'winner',
        existingShiftId: 'other-shift',
        requestedShiftId: 's1',
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('E11000');
  });

  it('rejects creation if cross-department', async () => {
    mockShiftSchedule.findOne.mockResolvedValue({ _id: '1', department: 'd1' });
    const res = await request(app)
      .post('/api/schedules')
      .send({ employee: 'e1', date: '2023-01-01', shiftId: 's1', department: 'd2' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      error: 'department overlap',
      conflict: expect.objectContaining({
        employee: 'e1',
        date: '2023-01-01T00:00:00.000Z',
        existingScheduleId: '1',
        requestedShiftId: 's1',
      }),
    });
  });

  it('rejects creation if leave conflict', async () => {
    mockShiftSchedule.findOne.mockResolvedValue(null);
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{
        applicant_employee: 'e1',
        form_data: { s: '2023-01-01', e: '2023-01-01', t: '特休' },
      }]),
    });
    const res = await request(app)
      .post('/api/schedules')
      .send({ employee: 'e1', date: '2023-01-01', shiftId: 's1' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'leave conflict' });
  });


  it('lists schedules by month (with employee filter)', async () => {
    const fake = [{ shiftId: 's1', date: new Date('2023-01-02') }];
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockImplementation(() => createSelectResponse([{ _id: 'e1', name: '員工1' }])),
    });
    mockShiftSchedule.countDocuments.mockResolvedValue(1);
    mockShiftSchedule.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      populate: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(fake)
    });

    const res = await request(app).get('/api/schedules/monthly?month=2023-01&employee=e1');

    expect(res.status).toBe(200);
    expect(mockShiftSchedule.find).toHaveBeenCalled();
    expect(res.body).toEqual({
      schedules: [
        { shiftId: 's1', date: '2023/01/02', shiftName: 'Morning', shiftCode: '' }
      ],
      employees: [
        { _id: 'e1', name: '員工1', photo: '', department: '', subDepartment: '' },
      ],
      publishSummary: {
        status: 'draft',
        pendingEmployees: [],
        disputedEmployees: [],
        publishedAt: null,
        hasSchedules: true,
        totalEmployees: 0,
        allEmployeesConfirmed: false,
        currentRoundPendingEmployees: [],
        unaffectedConfirmedEmployees: [],
        unpublishedCount: 0,
      },
      pagination: {
        total: 1,
        page: 1,
        pageSize: 50,
        limit: 50,
        totalPages: 1,
      },
    });
  });

  it('拒絕員工使用主管篩選參數', async () => {
    const employeeApp = buildScheduleAppWithRole('employee');

    const res = await request(employeeApp)
      .get('/api/schedules/monthly?month=2023-01&supervisor=sup1');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden' });
    expect(mockEmployee.find).not.toHaveBeenCalled();
    expect(mockShiftSchedule.find).not.toHaveBeenCalled();
  });

  it('publishSummary 的待確認、有異議員工帶 photo（照片路徑），畫面才能在名字旁顯示大頭照', async () => {
    const supervisorApp = buildScheduleAppWithRole('supervisor');
    const photo = '/upload/employees/employee_alice.png';
    const fake = [
      {
        employee: { _id: 'emp1', name: '甲', photo },
        shiftId: 's1',
        date: new Date('2023-01-02'),
        state: 'pending_confirmation',
        employeeResponse: 'pending',
      },
      {
        employee: { _id: 'emp2', name: '乙' },
        shiftId: 's1',
        date: new Date('2023-01-03'),
        state: 'changes_requested',
        employeeResponse: 'disputed',
        responseNote: '想換班',
      },
    ];
    mockShiftSchedule.countDocuments.mockResolvedValue(2);
    mockShiftSchedule.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      populate: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(fake),
    });
    mockEmployee.find.mockReturnValue({ select: jest.fn().mockResolvedValue([{ _id: 'emp1' }, { _id: 'emp2' }]) });

    const res = await request(supervisorApp)
      .get('/api/schedules/monthly?month=2023-01&supervisor=tester');

    expect(res.status).toBe(200);
    expect(res.body.publishSummary.pendingEmployees).toEqual([
      expect.objectContaining({ id: 'emp1', name: '甲', photo, pendingCount: 1 }),
    ]);
    expect(res.body.publishSummary.disputedEmployees).toEqual([
      expect.objectContaining({ id: 'emp2', name: '乙', photo: '', disputedCount: 1 }),
    ]);
  });

  it('允許主管使用主管篩選參數', async () => {
    const supervisorApp = buildScheduleAppWithRole('supervisor');
    const fake = [{ employee: 'emp1', shiftId: 's1', date: new Date('2023-01-02') }];
    const leanMock = jest.fn().mockResolvedValue(fake);
    mockShiftSchedule.countDocuments.mockResolvedValue(1);
    mockShiftSchedule.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      populate: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: leanMock
    });
    const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }]);
    mockEmployee.find.mockReturnValue({ select: selectMock });

    const res = await request(supervisorApp)
      .get('/api/schedules/monthly?month=2023-01&supervisor=tester');

    expect(res.status).toBe(200);
    expect(selectMock).toHaveBeenCalledWith('_id');
    expect(mockShiftSchedule.find).toHaveBeenCalledWith(expect.objectContaining({
      employee: { $in: ['emp1'] }
    }));
    expect(res.body).toEqual({
      schedules: [
        { employee: 'emp1', shiftId: 's1', date: '2023/01/02', shiftName: 'Morning', shiftCode: '' }
      ],
      employees: [
        { _id: 'emp1', name: '', photo: '', department: '', subDepartment: '' },
      ],
      publishSummary: {
        status: 'draft',
        pendingEmployees: [],
        disputedEmployees: [],
        publishedAt: null,
        hasSchedules: true,
        totalEmployees: 1,
        allEmployeesConfirmed: false,
        // 這筆班表沒有 needsReconfirm（舊資料形狀）：和發布的查詢一樣算這一輪要確認的
        currentRoundPendingEmployees: [{ id: 'emp1', name: '' }],
        unaffectedConfirmedEmployees: [],
        unpublishedCount: 0,
      },
      pagination: {
        total: 1,
        page: 1,
        pageSize: 50,
        limit: 50,
        totalPages: 1,
      },
    });
  });

  it('可使用職別 + 部門 + 狀態複合篩選月排班', async () => {
    const matchedEmployees = [{ _id: 'e1', name: '王小明', department: 'd1', practiceTitle: '護理師' }];
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockImplementation(() => createSelectResponse(matchedEmployees)),
    });
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([]),
      }),
    });
    mockShiftSchedule.find
      .mockReturnValueOnce({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([]),
        }),
      })
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([]),
      });

    const res = await request(app)
      .get('/api/schedules/monthly?month=2023-01&department=d1&status=unscheduled&jobType=%E8%AD%B7%E7%90%86&search=%E7%8E%8B');

    expect(res.status).toBe(200);
    const employeeQuery = mockEmployee.find.mock.calls.at(-1)[0];
    expect(employeeQuery.department).toBe('d1');
    expect(Array.isArray(employeeQuery.$and)).toBe(true);
    expect(employeeQuery.$and).toHaveLength(2);
    expect(res.body.employees).toEqual([
      expect.objectContaining({ _id: 'e1', name: '王小明' }),
    ]);
  });


  it('creates schedules batch', async () => {
    setupBatchPersistence([], [{
      _id: '1', employee: 'e1', date: new Date('2023-01-01'), shiftId: 'day',
    }]);

    const payload = { schedules: [{ employee: 'e1', date: '2023-01-01', shiftId: 'day' }] };
    const res = await request(app).post('/api/schedules/batch').send(payload);

    expect(res.status).toBe(201);
    expect(mockShiftSchedule.bulkWrite).toHaveBeenCalledWith([
      expect.objectContaining({ updateOne: expect.objectContaining({
        filter: { employee: 'e1', date: new Date('2023-01-01') },
        upsert: true,
      }) }),
    ], { ordered: false });
  });

  it('creates schedules batch with department and subDepartment', async () => {
    setupBatchPersistence([], [{
      _id: '1',
      employee: 'e1',
      date: new Date('2023-01-01'),
      shiftId: 'day',
      department: 'd1',
      subDepartment: 'sd1',
    }]);

    const payload = {
      schedules: [
        {
          employee: 'e1',
          date: '2023-01-01',
          shiftId: 'day',
          department: 'd1',
          subDepartment: 'sd1'
        }
      ]
    };
    const res = await request(app).post('/api/schedules/batch').send(payload);

    expect(res.status).toBe(201);
    expect(mockShiftSchedule.bulkWrite.mock.calls[0][0][0].updateOne.update.$set)
      .toEqual(expect.objectContaining({ department: 'd1', subDepartment: 'sd1' }));
  });

  it('allows supervisor to include self in batch payload without duplicate lookups', async () => {
    setupBatchPersistence([], [
      { _id: 'new0', employee: 'tester', date: new Date('2023-01-01'), shiftId: 'day' },
      { _id: 'new1', employee: 'emp1', date: new Date('2023-01-02'), shiftId: 'night' },
    ]);

    const payload = {
      schedules: [
        { employee: 'tester', date: '2023-01-01', shiftId: 'day' },
        { employee: 'emp1', date: '2023-01-02', shiftId: 'night' },
        { employee: 'emp1', date: '2023-01-02', shiftId: 'night' },
      ]
    };

    const res = await request(app).post('/api/schedules/batch').send(payload);

    expect(res.status).toBe(201);
    expect(res.body).toEqual([
      expect.objectContaining({ employee: 'tester', shiftId: 'day' }),
      expect.objectContaining({ employee: 'emp1', shiftId: 'night' })
    ]);
    expect(mockEmployee.findById.mock.calls.filter(([id]) => id === 'emp1')).toHaveLength(1);
    expect(mockEmployee.findById.mock.calls.map(([id]) => id)).toEqual([
      'tester',
      'emp1'
    ]);
    expect(mockShiftSchedule.bulkWrite.mock.calls[0][0]).toHaveLength(2);
  });

  describe('publish and finalize workflow', () => {
    it('publishes schedules for a supervisor', async () => {
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', name: '王小明' },
          state: 'draft',
          employeeResponse: 'pending',
          date: new Date('2024-05-01'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });
      const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }]);
      mockEmployee.find.mockReturnValue({ select: selectMock });

      const res = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(200);
      expect(mockShiftSchedule.find).toHaveBeenCalledWith(expect.objectContaining({
        date: expect.any(Object),
        state: { $ne: 'finalized' },
        // 沒有 needsReconfirm 的舊資料也選得到
        needsReconfirm: { $ne: false },
      }));
      expect(mockShiftSchedule.updateMany).toHaveBeenCalledWith({
        _id: { $in: ['sch1'] },
      }, {
        $set: expect.objectContaining({
          state: 'pending_confirmation',
          employeeResponse: 'pending',
          responseNote: '',
        }),
      });
      expect(res.body).toEqual({
        updated: 1,
        employees: [
          {
            id: 'emp1',
            name: '王小明',
            response: 'pending',
            state: 'pending_confirmation',
          },
        ],
        publishedAt: expect.any(String),
        publishedMonth: '2024-05',
      });
    });

    // 客戶要求變更（「可以顯示規範，可是不要阻止發布」）：原本違規會回 400、班表維持草稿，現在照樣發布並回報違規
    it('publishes even when labor validation finds violations, and returns them with the 200', async () => {
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', employeeId: 'A0001', name: '王小明' },
          state: 'draft',
          employeeResponse: 'pending',
          publishedAt: null,
          date: new Date('2024-05-01'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });
      mockEmployee.find.mockReturnValue({
        select: jest.fn().mockResolvedValue([{ _id: 'emp1' }]),
      });
      const validationError = new Error('排班規範檢核未通過');
      validationError.status = 400;
      validationError.violations = [{
        rule: 'minimum-shift-gap',
        employee: 'emp1',
        date: '2024-05-01',
        message: '換班間隔不足 11 小時',
      }];
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(validationError);

      const res = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        updated: 1,
        employees: [
          { id: 'emp1', name: '王小明', response: 'pending', state: 'pending_confirmation' },
        ],
        publishedAt: expect.any(String),
        publishedMonth: '2024-05',
        violations: [{
          rule: 'minimum-shift-gap',
          employee: 'emp1',
          date: '2024-05-01',
          message: '換班間隔不足 11 小時',
          employeeCode: 'A0001',
          employeeName: '王小明',
        }],
      });
      expect(res.body).not.toHaveProperty('error');
      expect(mockShiftSchedule.updateMany).toHaveBeenCalledWith({
        _id: { $in: ['sch1'] },
      }, {
        $set: expect.objectContaining({
          state: 'pending_confirmation',
          employeeResponse: 'pending',
          responseNote: '',
        }),
      });
    });

    it('still blocks publishing (400, nothing changed) when the rule check fails for a reason that is not a labor rule', async () => {
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', name: '王小明' },
          state: 'draft',
          employeeResponse: 'pending',
          publishedAt: null,
          date: new Date('2024-05-01'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      mockEmployee.find.mockReturnValue({
        select: jest.fn().mockResolvedValue([{ _id: 'emp1' }]),
      });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(new Error('connection reset'));

      const res = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'connection reset' });
      expect(mockShiftSchedule.updateMany).not.toHaveBeenCalled();
      expect(docs[0]).toEqual(expect.objectContaining({
        state: 'draft',
        employeeResponse: 'pending',
        publishedAt: null,
      }));
    });

    it('blocks finalize when employees are pending', async () => {
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', name: '王小明' },
          state: 'pending_confirmation',
          employeeResponse: 'pending',
          responseNote: '',
          date: new Date('2024-05-02'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }]);
      mockEmployee.find.mockReturnValue({ select: selectMock });

      const res = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(409);
      // 訊息改成中文（畫面直接顯示這段文字），另外附上 code 給程式判斷
      expect(res.body).toEqual({
        error: '仍有員工尚未確認或提出異議，無法完成發布',
        code: 'UNCONFIRMED_EMPLOYEES',
        pendingEmployees: [
          expect.objectContaining({ id: 'emp1', name: '王小明' }),
        ],
        disputedEmployees: [],
      });
      expect(mockShiftSchedule.updateMany).not.toHaveBeenCalled();
    });

    it('carries the employee photo path in the unconfirmed-employees list', async () => {
      const photo = '/upload/employees/employee_alice.png';
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', name: '王小明', photo },
          state: 'pending_confirmation',
          employeeResponse: 'pending',
          responseNote: '',
          date: new Date('2024-05-02'),
        },
        {
          _id: 'sch2',
          employee: { _id: 'emp2', name: '李小華' },
          state: 'changes_requested',
          employeeResponse: 'disputed',
          responseNote: '想換班',
          date: new Date('2024-05-03'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      mockEmployee.find.mockReturnValue({ select: jest.fn().mockResolvedValue([{ _id: 'emp1' }, { _id: 'emp2' }]) });

      const res = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(409);
      expect(res.body.pendingEmployees).toEqual([expect.objectContaining({ id: 'emp1', photo })]);
      expect(res.body.disputedEmployees).toEqual([expect.objectContaining({ id: 'emp2', photo: '' })]);
    });

    it('finalizes schedules when all confirmed', async () => {
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', name: '王小明' },
          state: 'pending_confirmation',
          employeeResponse: 'confirmed',
          responseNote: '',
          date: new Date('2024-05-03'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }]);
      mockEmployee.find.mockReturnValue({ select: selectMock });

      const res = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ finalized: 1 });
      expect(mockShiftSchedule.updateMany).toHaveBeenCalledWith({
        _id: { $in: ['sch1'] },
      }, { $set: { state: 'finalized', needsReconfirm: false } });
    });

    it('returns complete non-blocking draft rule violations from the preflight endpoint', async () => {
      const docs = [{
        _id: 'sch1',
        employee: 'emp1',
        date: new Date('2024-05-03T00:00:00.000Z'),
        shiftId: 'night',
        department: 'd1',
      }];
      const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }]);
      mockEmployee.find.mockReturnValue({ select: selectMock });
      mockShiftSchedule.find.mockReturnValue({
        lean: jest.fn().mockResolvedValue(docs),
      });
      const validationError = new Error('排班規範檢核未通過');
      validationError.violations = Array.from({ length: 138 }, (_, index) => ({
        rule: 'minimum-shift-gap',
        employee: 'emp1',
        date: `2024-05-${String((index % 28) + 1).padStart(2, '0')}`,
        message: `CODEX_TEST violation ${index + 1}`,
      }));
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(validationError);

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2024-05&department=d1')
        .set('Authorization', buildAuthHeader('supervisor'));

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(false);
      expect(res.body.count).toBe(138);
      expect(res.body.violations).toHaveLength(138);
      expect(res.body.violations[137]).toEqual(expect.objectContaining({
        rule: 'minimum-shift-gap',
        employee: 'emp1',
        message: 'CODEX_TEST violation 138',
      }));
      expect(mockShiftSchedule.updateMany).not.toHaveBeenCalled();
    });

    // 客戶要求變更：原本完成發布遇到違規回 400、不鎖定，現在照樣完成發布並回報違規的完整內容
    it('finalizes even when labor validation finds violations, and returns the labor-rule details with the 200', async () => {
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', name: '王小明' },
          state: 'pending_confirmation',
          employeeResponse: 'confirmed',
          responseNote: '',
          date: new Date('2024-05-03'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });
      const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }]);
      mockEmployee.find.mockReturnValue({ select: selectMock });
      const validationError = new Error('排班規範檢核未通過');
      validationError.status = 400;
      validationError.violations = [
        {
          rule: 'minimum-shift-gap',
          employee: 'emp1',
          date: '2024-05-03',
          message: '2024-05-03 換班間隔僅 8 小時，至少須 11 小時',
        },
      ];
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(validationError);

      const res = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        finalized: 1,
        violations: [{
          rule: 'minimum-shift-gap',
          employee: 'emp1',
          date: '2024-05-03',
          message: '2024-05-03 換班間隔僅 8 小時，至少須 11 小時',
          employeeCode: '',
          employeeName: '王小明',
        }],
      });
      expect(mockShiftSchedule.updateMany).toHaveBeenCalledWith({
        _id: { $in: ['sch1'] },
      }, { $set: { state: 'finalized', needsReconfirm: false } });
    });

    it('still blocks finalize on unconfirmed employees before looking at the labor rules', async () => {
      const docs = [
        {
          _id: 'sch1',
          employee: { _id: 'emp1', name: '王小明' },
          state: 'changes_requested',
          employeeResponse: 'disputed',
          responseNote: '想換班',
          date: new Date('2024-05-03'),
        },
      ];
      mockShiftSchedule.find.mockReturnValue({
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(docs),
      });
      mockEmployee.find.mockReturnValue({ select: jest.fn().mockResolvedValue([{ _id: 'emp1' }]) });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(Object.assign(new Error('排班規範檢核未通過'), {
        violations: [{ rule: 'continuous-work-days', employee: 'emp1', message: '不得連續7日未安排休/例' }],
      }));

      const res = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(res.status).toBe(409);
      expect(res.body.disputedEmployees).toEqual([expect.objectContaining({ id: 'emp1' })]);
      expect(res.body).not.toHaveProperty('violations');
      expect(mockAssertScheduleRuleCompliance).not.toHaveBeenCalled();
      expect(mockShiftSchedule.updateMany).not.toHaveBeenCalled();
    });

    it('全員已確認後僅重新發布有異動員工', async () => {
      const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }, { _id: 'emp2' }]);
      mockEmployee.find.mockReturnValue({ select: selectMock });

      const firstRoundDocs = [
        {
          _id: 'sch-emp1',
          employee: { _id: 'emp1', name: '員工一' },
          state: 'draft',
          employeeResponse: 'pending',
          needsReconfirm: true,
          date: new Date('2024-05-01'),
        },
        {
          _id: 'sch-emp2',
          employee: { _id: 'emp2', name: '員工二' },
          state: 'draft',
          employeeResponse: 'pending',
          needsReconfirm: true,
          date: new Date('2024-05-01'),
        },
      ];
      const secondRoundDocs = [
        {
          _id: 'sch-emp2',
          employee: { _id: 'emp2', name: '員工二' },
          state: 'draft',
          employeeResponse: 'pending',
          needsReconfirm: true,
          date: new Date('2024-05-01'),
        },
      ];

      mockShiftSchedule.find
        .mockReturnValueOnce({
          populate: jest.fn().mockReturnThis(),
          lean: jest.fn().mockResolvedValue(firstRoundDocs),
        })
        .mockReturnValueOnce({
          populate: jest.fn().mockReturnThis(),
          lean: jest.fn().mockResolvedValue(secondRoundDocs),
        });
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 2 });

      const updateDoc = buildScheduleDoc({
        _id: 'sch-emp2',
        employee: 'emp2',
        date: new Date('2024-05-01'),
        shiftId: 'day',
        state: 'finalized',
        employeeResponse: 'confirmed',
        needsReconfirm: false,
      });
      mockShiftSchedule.findById.mockResolvedValue(updateDoc);
      mockApprovalRequest.findOne.mockResolvedValue(null);
      mockShiftSchedule.findOne.mockResolvedValue(null);

      const firstPublish = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(firstPublish.status).toBe(200);
      expect(firstPublish.body.updated).toBe(2);

      const updateRes = await request(app)
        .put('/api/schedules/sch-emp2')
        .send({ shiftId: 'night' });
      expect(updateRes.status).toBe(200);
      expect(updateDoc.save).toHaveBeenCalled();
      expect(updateRes.body.needsReconfirm).toBe(true);

      const secondPublish = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('supervisor'))
        .send({ month: '2024-05' });

      expect(secondPublish.status).toBe(200);
      expect(secondPublish.body).toEqual({
        updated: 1,
        employees: [
          {
            id: 'emp2',
            name: '員工二',
            response: 'pending',
            state: 'pending_confirmation',
          },
        ],
        publishedAt: expect.any(String),
        publishedMonth: '2024-05',
      });
    });
  });

  describe('employee schedule response', () => {
    const buildDoc = (overrides = {}) => ({
      _id: 'schX',
      state: 'pending_confirmation',
      employeeResponse: 'pending',
      responseNote: '',
      employee: { _id: 'empX', name: '回應員工' },
      save: jest.fn().mockImplementation(function save() {
        return Promise.resolve(this);
      }),
      populate: jest.fn().mockImplementation(function populate() {
        return Promise.resolve(this);
      }),
      $session: jest.fn().mockReturnThis(),
      ...overrides,
    });

    it('allows employee to confirm schedule', async () => {
      const doc = buildDoc({ _id: 'sch1', employee: { _id: 'emp1', name: '王小明' } });
      mockShiftSchedule.findById.mockReturnValue({
        populate: jest.fn().mockResolvedValue(doc),
      });

      const res = await request(app)
        .post('/api/schedules/sch1/respond')
        .set('Authorization', buildAuthHeader('employee', { id: 'emp1' }))
        .send({ response: 'confirm' });

      expect(res.status).toBe(200);
      expect(doc.save).toHaveBeenCalled();
      expect(res.body.employeeResponse).toBe('confirmed');
      expect(res.body.responseNote).toBe('');
      expect(res.body.state).toBe('pending_confirmation');
      expect(res.body.responseAt).toBeDefined();
    });

    it('allows supervisor to confirm own schedule', async () => {
      const doc = buildDoc({
        _id: 'sch-sup-1',
        employee: { _id: 'sup1', name: '主管本人' },
      });
      mockShiftSchedule.findById.mockReturnValue({
        populate: jest.fn().mockResolvedValue(doc),
      });

      const res = await request(app)
        .post('/api/schedules/sch-sup-1/respond')
        .set('Authorization', buildAuthHeader('supervisor', { id: 'sup1' }))
        .send({ response: 'confirm' });

      expect(res.status).toBe(200);
      expect(doc.save).toHaveBeenCalled();
      expect(res.body.employeeResponse).toBe('confirmed');
      expect(res.body.responseNote).toBe('');
    });

    it('requires dispute note when rejecting schedule', async () => {
      const doc = buildDoc({ _id: 'sch2', employee: { _id: 'emp2', name: '李小華' } });
      mockShiftSchedule.findById.mockReturnValue({
        populate: jest.fn().mockResolvedValue(doc),
      });

      const res = await request(app)
        .post('/api/schedules/sch2/respond')
        .set('Authorization', buildAuthHeader('employee', { id: 'emp2' }))
        .send({ response: 'dispute', note: '班別與請假衝突' });

      expect(res.status).toBe(200);
      expect(res.body.employeeResponse).toBe('disputed');
      expect(res.body.state).toBe('changes_requested');
      expect(res.body.responseNote).toBe('班別與請假衝突');
      expect(doc.save).toHaveBeenCalled();
    });

    it('rejects dispute without note', async () => {
      const doc = buildDoc({ _id: 'sch3', employee: { _id: 'emp3', name: '張大成' } });
      mockShiftSchedule.findById.mockReturnValue({
        populate: jest.fn().mockResolvedValue(doc),
      });

      const res = await request(app)
        .post('/api/schedules/sch3/respond')
        .set('Authorization', buildAuthHeader('employee', { id: 'emp3' }))
        .send({ response: 'dispute' });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'objection note required' });
      expect(doc.save).not.toHaveBeenCalled();
    });

    it('allows employee to confirm schedules in bulk', async () => {
      const doc1 = buildDoc({ _id: 'sch-b1', employee: { _id: 'empBulk', name: '員工A' } });
      const doc2 = buildDoc({ _id: 'sch-b2', employee: { _id: 'empBulk', name: '員工A' } });
      const sessionMock = {
        startTransaction: jest.fn().mockResolvedValue(),
        commitTransaction: jest.fn().mockResolvedValue(),
        abortTransaction: jest.fn().mockResolvedValue(),
        endSession: jest.fn().mockResolvedValue(),
      };
      mockShiftSchedule.startSession.mockResolvedValue(sessionMock);
      mockShiftSchedule.findById.mockImplementation((id) => ({
        populate: jest.fn().mockResolvedValue(id === 'sch-b1' ? doc1 : doc2),
      }));

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('employee', { id: 'empBulk' }))
        .send({ scheduleIds: ['sch-b1', 'sch-b2'], response: 'confirm' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        count: 2,
        schedules: expect.any(Array),
      });
      expect(doc1.employeeResponse).toBe('confirmed');
      expect(doc2.employeeResponse).toBe('confirmed');
      expect(sessionMock.startTransaction).toHaveBeenCalled();
      expect(sessionMock.commitTransaction).toHaveBeenCalled();
      expect(sessionMock.abortTransaction).not.toHaveBeenCalled();
    });

    // 2026-11 複查（真的資料庫重現）：其中一筆不能回覆時回 400，排在它前面的幾筆卻已經存成「已確認」
    it('批次回覆時其中一筆不能回覆（已完成發布）：整批都不存', async () => {
      const pending = buildDoc({ _id: 'sch-mix-1', employee: { _id: 'empMix', name: '員工M' } });
      const finalized = buildDoc({ _id: 'sch-mix-2', state: 'finalized', employee: { _id: 'empMix', name: '員工M' } });
      mockShiftSchedule.startSession.mockResolvedValue(null);
      mockShiftSchedule.findById.mockImplementation((id) => ({
        populate: jest.fn().mockResolvedValue(id === 'sch-mix-1' ? pending : finalized),
      }));

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('employee', { id: 'empMix' }))
        .send({ scheduleIds: ['sch-mix-1', 'sch-mix-2'], response: 'confirm' });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'schedule finalized' });
      expect(pending.save).not.toHaveBeenCalled();
      expect(finalized.save).not.toHaveBeenCalled();
    });

    it('批次回覆裡有別人的班表：整批都不存', async () => {
      const mine = buildDoc({ _id: 'sch-own-1', employee: { _id: 'empOwn', name: '員工O' } });
      const others = buildDoc({ _id: 'sch-own-2', employee: { _id: 'someoneElse', name: '別人' } });
      mockShiftSchedule.startSession.mockResolvedValue(null);
      mockShiftSchedule.findById.mockImplementation((id) => ({
        populate: jest.fn().mockResolvedValue(id === 'sch-own-1' ? mine : others),
      }));

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('employee', { id: 'empOwn' }))
        .send({ scheduleIds: ['sch-own-1', 'sch-own-2'], response: 'confirm' });

      expect(res.status).toBe(403);
      expect(mine.save).not.toHaveBeenCalled();
    });

    it('allows supervisor to confirm own schedules in bulk', async () => {
      const doc1 = buildDoc({ _id: 'sch-sup-b1', employee: { _id: 'supBulk', name: '主管A' } });
      const doc2 = buildDoc({ _id: 'sch-sup-b2', employee: { _id: 'supBulk', name: '主管A' } });
      const sessionMock = {
        startTransaction: jest.fn().mockResolvedValue(),
        commitTransaction: jest.fn().mockResolvedValue(),
        abortTransaction: jest.fn().mockResolvedValue(),
        endSession: jest.fn().mockResolvedValue(),
      };
      mockShiftSchedule.startSession.mockResolvedValue(sessionMock);
      mockShiftSchedule.findById.mockImplementation((id) => ({
        populate: jest.fn().mockResolvedValue(id === 'sch-sup-b1' ? doc1 : doc2),
      }));

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('supervisor', { id: 'supBulk' }))
        .send({ scheduleIds: ['sch-sup-b1', 'sch-sup-b2'], response: 'confirm' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        count: 2,
        schedules: expect.any(Array),
      });
      expect(doc1.employeeResponse).toBe('confirmed');
      expect(doc2.employeeResponse).toBe('confirmed');
      expect(sessionMock.commitTransaction).toHaveBeenCalled();
      expect(sessionMock.abortTransaction).not.toHaveBeenCalled();
    });

    it('falls back to non-transaction bulk confirmation when replica set unavailable', async () => {
      const doc1 = buildDoc({ _id: 'sch-rs-1', employee: { _id: 'empRS', name: '員工RS' } });
      const doc2 = buildDoc({ _id: 'sch-rs-2', employee: { _id: 'empRS', name: '員工RS' } });
      const sessionMock = {
        startTransaction: jest.fn().mockRejectedValue(
          Object.assign(
            new Error('Transaction numbers are only allowed on a replica set member or mongos'),
            { code: 20 },
          ),
        ),
        commitTransaction: jest.fn(),
        abortTransaction: jest.fn(),
        endSession: jest.fn().mockResolvedValue(),
      };
      mockShiftSchedule.startSession.mockResolvedValue(sessionMock);
      mockShiftSchedule.findById.mockImplementation((id) => ({
        populate: jest.fn().mockResolvedValue(id === 'sch-rs-1' ? doc1 : doc2),
      }));

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('employee', { id: 'empRS' }))
        .send({ scheduleIds: ['sch-rs-1', 'sch-rs-2'], response: 'confirm' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        count: 2,
        schedules: expect.any(Array),
      });
      expect(doc1.employeeResponse).toBe('confirmed');
      expect(doc2.employeeResponse).toBe('confirmed');
      expect(sessionMock.startTransaction).toHaveBeenCalledTimes(1);
      expect(sessionMock.commitTransaction).not.toHaveBeenCalled();
      expect(sessionMock.abortTransaction).not.toHaveBeenCalled();
      expect(sessionMock.endSession).toHaveBeenCalledTimes(1);
    });

    it('retries bulk confirmation without transaction when save fails due to replica set restrictions', async () => {
      const buildQuery = (doc) => ({
        session: jest.fn().mockReturnThis(),
        populate: jest.fn().mockResolvedValue(doc),
      });

      const sessionMock = {
        startTransaction: jest.fn().mockResolvedValue(),
        commitTransaction: jest.fn().mockResolvedValue(),
        abortTransaction: jest.fn().mockResolvedValue(),
        endSession: jest.fn().mockResolvedValue(),
      };

      mockShiftSchedule.startSession.mockResolvedValue(sessionMock);

      const replicaError = Object.assign(
        new Error('Transaction numbers are only allowed on a replica set member or mongos'),
        { code: 20 },
      );

      const doc1First = buildDoc({ _id: 'sch-save-1', employee: { _id: 'empSave', name: '員工RS' } });
      const doc2First = buildDoc({ _id: 'sch-save-2', employee: { _id: 'empSave', name: '員工RS' } });
      doc2First.save = jest.fn().mockRejectedValue(replicaError);

      const doc1Second = buildDoc({ _id: 'sch-save-1', employee: { _id: 'empSave', name: '員工RS' } });
      const doc2Second = buildDoc({ _id: 'sch-save-2', employee: { _id: 'empSave', name: '員工RS' } });

      mockShiftSchedule.findById
        .mockImplementationOnce(() => buildQuery(doc1First))
        .mockImplementationOnce(() => buildQuery(doc2First))
        .mockImplementationOnce(() => buildQuery(doc1Second))
        .mockImplementationOnce(() => buildQuery(doc2Second));

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('employee', { id: 'empSave' }))
        .send({ scheduleIds: ['sch-save-1', 'sch-save-2'], response: 'confirm' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        count: 2,
        schedules: expect.any(Array),
      });

      expect(doc1First.save).toHaveBeenCalledTimes(1);
      expect(doc2First.save).toHaveBeenCalledTimes(1);
      expect(doc1Second.save).toHaveBeenCalledTimes(1);
      expect(doc2Second.save).toHaveBeenCalledTimes(1);
      expect(doc1Second.employeeResponse).toBe('confirmed');
      expect(doc2Second.employeeResponse).toBe('confirmed');

      expect(sessionMock.abortTransaction).toHaveBeenCalledTimes(1);
      expect(sessionMock.commitTransaction).not.toHaveBeenCalled();
      expect(sessionMock.endSession).toHaveBeenCalledTimes(1);
      expect(mockShiftSchedule.findById).toHaveBeenCalledTimes(4);
    });

    it('aborts bulk response when schedule not owned by employee', async () => {
      const doc = buildDoc({ _id: 'sch-b3', employee: { _id: 'empOther', name: '其他人' } });
      const sessionMock = {
        startTransaction: jest.fn().mockResolvedValue(),
        commitTransaction: jest.fn().mockResolvedValue(),
        abortTransaction: jest.fn().mockResolvedValue(),
        endSession: jest.fn().mockResolvedValue(),
      };
      mockShiftSchedule.startSession.mockResolvedValue(sessionMock);
      mockShiftSchedule.findById.mockReturnValue({
        populate: jest.fn().mockResolvedValue(doc),
      });

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('employee', { id: 'empBulk' }))
        .send({ scheduleIds: ['sch-b3'], response: 'confirm' });

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'forbidden' });
      expect(sessionMock.abortTransaction).toHaveBeenCalled();
      expect(doc.save).not.toHaveBeenCalled();
    });

    it('requires note when disputing schedules in bulk', async () => {
      const doc = buildDoc({ _id: 'sch-b4', employee: { _id: 'empBulk', name: '員工B' } });
      const sessionMock = {
        startTransaction: jest.fn().mockResolvedValue(),
        commitTransaction: jest.fn().mockResolvedValue(),
        abortTransaction: jest.fn().mockResolvedValue(),
        endSession: jest.fn().mockResolvedValue(),
      };
      mockShiftSchedule.startSession.mockResolvedValue(sessionMock);
      mockShiftSchedule.findById.mockReturnValue({
        populate: jest.fn().mockResolvedValue(doc),
      });

      const res = await request(app)
        .post('/api/schedules/respond/bulk')
        .set('Authorization', buildAuthHeader('employee', { id: 'empBulk' }))
        .send({ scheduleIds: ['sch-b4'], response: 'dispute' });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'objection note required' });
      expect(sessionMock.abortTransaction).toHaveBeenCalled();
    });
  });

  it('rejects batch if schedule exists', async () => {
    const existing = buildScheduleDoc();
    setupBatchPersistence([existing], [{
      ...existing,
      shiftId: 'day',
      department: 'd2',
      subDepartment: 'sd2',
    }]);

    const payload = {
      schedules: [
        {
          employee: 'e1',
          date: '2023-01-01',
          shiftId: 'day',
          department: 'd2',
          subDepartment: 'sd2'
        }
      ]
    };

    const res = await request(app).post('/api/schedules/batch').send(payload);

    expect(res.status).toBe(201);
    expect(existing.save).not.toHaveBeenCalled();
    expect(mockShiftSchedule.bulkWrite).toHaveBeenCalledTimes(1);
    expect(res.body).toEqual([
      expect.objectContaining({
        _id: 'sch1',
        employee: 'e1',
        shiftId: 'day',
        department: 'd2',
        subDepartment: 'sd2'
      })
    ]);
  });

  it('keeps existing department info when override payload omits it', async () => {
    const existing = buildScheduleDoc({ department: 'd3', subDepartment: 'sd9' });
    setupBatchPersistence([existing], [{
      ...existing,
      shiftId: 'day',
      department: 'd3',
      subDepartment: 'sd9',
    }]);

    const payload = {
      schedules: [
        {
          employee: 'e1',
          date: '2023-01-01',
          shiftId: 'day'
        }
      ]
    };

    const res = await request(app).post('/api/schedules/batch').send(payload);

    expect(res.status).toBe(201);
    expect(existing.save).not.toHaveBeenCalled();
    const savedPayload = res.body[0];
    expect(savedPayload.department).toBe('d3');
    expect(savedPayload.subDepartment).toBe('sd9');
  });

  it('rejects batch if leave conflict', async () => {
    mockShiftSchedule.find.mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([]) });
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{
        applicant_employee: 'e1',
        form_data: { s: '2023-01-01', e: '2023-01-01', t: '特休' },
      }]),
    });
    const payload = { schedules: [{ employee: 'e1', date: '2023-01-01', shiftId: 'day' }] };
    const res = await request(app).post('/api/schedules/batch').send(payload);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'leave conflict' });
  });

  it('previews and commits the public schedule workbook without overwriting existing data', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow(['A001', '測試員工', '護理師', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());

    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{
        _id: 'e1', employeeId: 'A001', name: '測試員工', department: 'd1', subDepartment: 'sd1',
      }]),
    });
    mockAttendanceSetting.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        shifts: [
          { _id: 'day', code: 'D', name: '日班' },
          { _id: 'evening-1', code: 'E', name: '晚班一' },
          { _id: 'evening-2', code: 'F', name: 'ｅ' },
        ],
      }),
    });
    mockShiftSchedule.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });
    mockShiftSchedule.bulkWrite.mockResolvedValue({ upsertedCount: 1 });
    const draftViolation = {
      rule: 'minimum-shift-gap',
      employee: 'e1',
      date: '2026-07-01',
      message: 'CODEX_TEST 草稿换班间隔不足 11 小时',
    };
    const validationError = new Error('排班規範檢核未通過');
    validationError.violations = [draftViolation];
    mockAssertScheduleRuleCompliance.mockRejectedValue(validationError);

    const preview = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'preview')
      .attach('file', file, { filename: 'schedule.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

    expect(preview.status).toBe(200);
    // 預覽也會跑排班規範檢核（不寫入），回傳的規範問題與匯入後的格式相同
    expect(preview.body).toEqual(expect.objectContaining({
      scheduleDays: 1,
      errors: [],
      violations: [draftViolation],
    }));
    expect(mockShiftSchedule.bulkWrite).not.toHaveBeenCalled();
    expect(mockAssertScheduleRuleCompliance).toHaveBeenCalledTimes(1);

    const committed = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'commit')
      .attach('file', file, { filename: 'schedule.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

    expect(committed.status).toBe(201);
    expect(committed.body.imported).toBe(1);
    expect(committed.body.violations).toEqual([draftViolation]);
    expect(mockShiftSchedule.bulkWrite).toHaveBeenCalledTimes(1);
    // 一次預覽、一次匯入，匯入後的檢核要在寫入之後
    expect(mockAssertScheduleRuleCompliance).toHaveBeenCalledTimes(2);
    expect(mockShiftSchedule.bulkWrite.mock.invocationCallOrder[0])
      .toBeLessThan(mockAssertScheduleRuleCompliance.mock.invocationCallOrder[1]);
  });

  it('imports by normalized employee id when names are blank or incorrect', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow([' ａ００１ ', '', '護理師', 'D']);
    sheet.addRow(['A002', '已失效的舊姓名', '護理師', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());

    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        { _id: 'e1', employeeId: 'A001', name: '系統員工一', department: 'd1', subDepartment: 'sd1' },
        { _id: 'e2', employeeId: 'A002', name: '系統員工二', department: 'd1', subDepartment: 'sd1' },
      ]),
    });
    mockAttendanceSetting.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({ shifts: [{ _id: 'day', code: 'D', name: '日班' }] }),
    });
    mockShiftSchedule.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    mockShiftSchedule.bulkWrite.mockResolvedValue({ upsertedCount: 2 });

    const response = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'commit')
      .attach('file', file, {
        filename: 'schedule.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(response.status).toBe(201);
    // 檔案只有一天的日期欄位，每週一例一休不檢核，匯入會多一則「未檢核」提醒
    expect(response.body).toEqual(expect.objectContaining({
      imported: 2,
      warnings: [expect.objectContaining({ row: null, message: expect.stringContaining('未檢核每週一例一休') })],
    }));
    const operations = mockShiftSchedule.bulkWrite.mock.calls[0][0];
    expect(operations.map((operation) => operation.updateOne.update.$set.employee)).toEqual(['e1', 'e2']);
  });

  it('rejects imported employee ids that are ambiguous in the authorized employee scope', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow(['A001', '', '護理師', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());

    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        { _id: 'e1', employeeId: 'A001', name: '員工一', department: 'd1', subDepartment: 'sd1' },
        { _id: 'e2', employeeId: 'ａ００１', name: '員工二', department: 'd1', subDepartment: 'sd1' },
      ]),
    });

    const response = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'commit')
      .attach('file', file, {
        filename: 'schedule.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      error: '員工代號在系統內重複，請先修正員工資料',
      code: 'EMPLOYEE_ID_AMBIGUOUS',
      conflicts: [{ employeeId: 'A001', count: 2 }],
    });
    expect(mockShiftSchedule.bulkWrite).not.toHaveBeenCalled();
  });

  it('rejects normalized duplicate employee ids in the workbook before writing schedules', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow(['A001', '', '護理師', 'D']);
    sheet.addRow([' ａ００１ ', '舊姓名', '護理師', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());

    const response = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'commit')
      .attach('file', file, {
        filename: 'schedule.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(response.status).toBe(422);
    expect(response.body).toEqual(expect.objectContaining({
      code: 'WORKBOOK_EMPLOYEE_ID_CONFLICT',
      conflicts: [{ employeeId: 'A001', rows: [5, 6] }],
      errors: expect.arrayContaining([
        expect.objectContaining({ row: 5, code: 'A001' }),
        expect.objectContaining({ row: 6, code: 'A001' }),
      ]),
    }));
    expect(mockShiftSchedule.bulkWrite).not.toHaveBeenCalled();
  });

  it('rejects an unknown employee id without writing schedules', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow(['UNKNOWN-001', '', '護理師', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());

    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });
    mockAttendanceSetting.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({ shifts: [{ _id: 'day', code: 'D', name: '日班' }] }),
    });
    mockShiftSchedule.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });

    const response = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'commit')
      .attach('file', file, {
        filename: 'schedule.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(response.status).toBe(422);
    expect(response.body.errors).toEqual([
      expect.objectContaining({ code: 'UNKNOWN-001', message: expect.stringContaining('操作權限範圍') }),
    ]);
    expect(mockShiftSchedule.bulkWrite).not.toHaveBeenCalled();
  });

  it('reports overwrite conflicts in preview and overwrites only when explicitly enabled', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow(['A001', '測試員工', '護理師', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());
    const employee = { _id: 'e1', employeeId: 'A001', name: '測試員工', department: 'd1', subDepartment: 'sd1' };
    const existing = {
      _id: 'existing-1',
      employee: 'e1',
      date: new Date('2026-07-01T00:00:00.000Z'),
      shiftId: 'night',
      department: 'd1',
      subDepartment: 'sd1',
    };
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([employee]),
    });
    mockAttendanceSetting.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({ shifts: [{ _id: 'day', code: 'D', name: '日班' }] }),
    });
    mockShiftSchedule.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([existing]) });
    mockApprovalRequest.find.mockReturnValue({ select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue([]) });
    mockShiftSchedule.bulkWrite.mockResolvedValue({ modifiedCount: 1 });

    const preview = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'preview')
      .field('overwrite', 'false')
      .attach('file', Buffer.from(file), { filename: 'schedule.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

    expect(preview.status).toBe(200);
    expect(preview.body.overwriteCount).toBe(1);
    expect(preview.body.overwriteConflicts[0]).toEqual(expect.objectContaining({ day: 1 }));
    expect(mockShiftSchedule.bulkWrite).not.toHaveBeenCalled();

    const committed = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'commit')
      .field('overwrite', 'true')
      .attach('file', Buffer.from(file), { filename: 'schedule.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

    expect(committed.status).toBe(201);
    expect(committed.body.imported).toBe(1);
    expect(mockShiftSchedule.bulkWrite).toHaveBeenCalledTimes(1);
  });

  it('allows a supervisor to import their own row only when includeSelf is enabled', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow(['CODEX_TEST_A0077', 'CODEX 測試主管', '主管', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());
    const supervisor = {
      _id: 'tester', employeeId: 'CODEX_TEST_A0077', name: 'CODEX 測試主管', department: 'd1', subDepartment: 'sd1',
    };

    mockEmployee.find.mockImplementation((query) => ({
      select: jest.fn().mockImplementation(() => (
        query?.supervisor === 'tester'
          ? createSelectResponse([])
          : createSelectResponse([supervisor])
      )),
    }));
    mockAttendanceSetting.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({ shifts: [{ _id: 'day', code: 'D', name: '日班' }] }),
    });
    mockShiftSchedule.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });

    const withoutSelf = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('supervisor'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('includeSelf', 'false')
      .field('mode', 'preview')
      .attach('file', Buffer.from(file), {
        filename: 'schedule.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(withoutSelf.status).toBe(403);

    const preview = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('supervisor'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('includeSelf', 'true')
      .field('mode', 'preview')
      .attach('file', file, {
        filename: 'schedule.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(preview.status).toBe(200);
    expect(preview.body).toEqual(expect.objectContaining({ employees: 1, scheduleDays: 1, errors: [] }));
    expect(mockEmployee.find).toHaveBeenCalledWith(expect.objectContaining({
      department: 'd1',
      _id: { $in: expect.arrayContaining(['tester']) },
    }));
  });

  it('rejects schedule import when configured shift identifiers are ambiguous', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', 1]);
    sheet.addRow(['員工代號', '姓名', '星期', '三']);
    sheet.addRow(['A001', '測試員工', '護理師', 'D']);
    const file = Buffer.from(await workbook.xlsx.writeBuffer());

    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{
        _id: 'e1', employeeId: 'A001', name: '測試員工', department: 'd1', subDepartment: 'sd1',
      }]),
    });
    mockAttendanceSetting.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({
        shifts: [
          { _id: 'day', code: 'D', name: '日班' },
          { _id: 'evening', code: 'E', name: 'ｄ' },
        ],
      }),
    });

    const res = await request(app)
      .post('/api/schedules/import')
      .set('Authorization', buildAuthHeader('admin'))
      .field('month', '2026-07')
      .field('department', 'd1')
      .field('mode', 'preview')
      .attach('file', file, {
        filename: 'schedule.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SHIFT_IDENTIFIER_CONFLICT');
    expect(res.body.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ identifier: 'ｄ' }),
    ]));
    expect(mockShiftSchedule.bulkWrite).not.toHaveBeenCalled();
  });

  // 資料庫端的字串條件兩邊各放寬一天（台灣 7/1 的假存成 06-30T16:00Z），真正屬於哪一天在程式裡用台灣日期判斷
  it('lists leave approvals', async () => {
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnValue(createSelectResponse([{ _id: 'e1' }])),
    });
    const approvals = [{
      _id: 'a1',
      applicant_employee: { _id: 'e1', name: 'E1', photo: '/upload/employees/employee_e1.png' },
      form: 'form1',
      form_data: { s: '2023-01-01', e: '2023-01-02', t: '病假' },
      status: 'approved',
      createdAt: '2022-12-28T02:00:00.000Z'
    }];
    const populateMock = jest.fn().mockReturnThis();
    const selectMock = jest.fn().mockReturnThis();
    const leanMock = jest.fn().mockResolvedValue(approvals);
    mockApprovalRequest.find.mockReturnValue({
      select: selectMock,
      populate: populateMock,
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: leanMock,
    });
    const res = await request(app).get('/api/schedules/leave-approvals?month=2023-01&employee=e1');
    expect(res.status).toBe(200);
    expect(mockApprovalRequest.find).toHaveBeenCalledWith({
      applicant_employee: { $in: ['e1'] },
      form: 'form1',
      status: 'approved',
      'form_data.s': { $lt: '2023-02-02' },
      'form_data.e': { $gte: '2022-12-31' },
    });
    expect(selectMock).toHaveBeenCalledWith('applicant_employee applicant_department status form_data.t form_data.s form_data.e');
    // 日曆上的請假者與「相關簽核」清單的申請人都要能顯示大頭照，所以兩個查詢都帶 photo（照片路徑）
    expect(populateMock).toHaveBeenCalledWith({ path: 'applicant_employee', select: 'name department subDepartment photo' });
    expect(populateMock).not.toHaveBeenCalledWith({ path: 'applicant_employee', select: 'name department subDepartment' });
    // 兩個清單裡的請假者／申請人都帶 _id 與 photo（照片路徑）
    expect(res.body.leaves[0].employee).toEqual({ _id: 'e1', name: 'E1', photo: '/upload/employees/employee_e1.png' });
    expect(res.body.approvals[0].applicant_employee).toEqual(expect.objectContaining({ _id: 'e1', photo: '/upload/employees/employee_e1.png' }));
    // leaves[]（日曆用）維持只含核准請假的原本形狀；approvals[]（相關簽核清單）是統一的新形狀
    expect(res.body).toEqual({
      leaves: [{
        employee: approvals[0].applicant_employee,
        leaveType: '病假',
        startDate: '2023-01-01',
        endDate: '2023-01-02',
        status: 'approved'
      }],
      approvals: [{
        _id: 'a1',
        applicant_employee: approvals[0].applicant_employee,
        employee: approvals[0].applicant_employee,
        form: { _id: 'form1', name: '請假', category: '人事類', semanticType: 'leave' },
        status: 'approved',
        createdAt: '2022-12-28T02:00:00.000Z',
        isLeave: true,
        leaveType: '病假',
        startDate: '2023-01-01',
        endDate: '2023-01-02'
      }]
    });
  });

  it('lists the approved leave of every leave form (default 請假 and the customer form) with each form\'s own fields', async () => {
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnValue(createSelectResponse([{ _id: 'e1' }, { _id: 'e2' }])),
    });
    mockAllLeaveForms = [
      { formId: 'form1', startId: 's', endId: 'e', typeId: 't' },
      { formId: 'form2', startId: 'cs', endId: 'ce', typeId: 'ct', daysId: 'cd' },
    ];
    const defaultApproval = {
      _id: 'a1',
      applicant_employee: { _id: 'e1', name: 'E1' },
      form: 'form1',
      form_data: { s: '2023-01-01', e: '2023-01-02', t: '病假' },
      status: 'approved',
    };
    const customerApproval = {
      _id: 'a2',
      applicant_employee: { _id: 'e2', name: 'E2' },
      form: 'form2',
      form_data: { cs: '2023-01-10', ce: '2023-01-11', ct: '特休假', cd: 2 },
      status: 'approved',
    };
    const selectMocks = [];
    mockApprovalRequest.find.mockImplementation((filter) => {
      const select = jest.fn().mockReturnThis();
      selectMocks.push([filter.form, select]);
      // 每張請假表單各查一次核准的假單；沒指定表單的那一次是「相關簽核」清單，兩張表單的單都要在
      let rows = [defaultApproval, customerApproval];
      if (filter.form === 'form1') rows = [defaultApproval];
      else if (filter.form === 'form2') rows = [customerApproval];
      return {
        select,
        populate: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(rows),
      };
    });

    const res = await request(app).get('/api/schedules/leave-approvals?month=2023-01&employee=e1');

    expect(res.status).toBe(200);
    // 兩張請假表單各一次，加上「相關簽核」清單一次
    expect(mockApprovalRequest.find).toHaveBeenCalledTimes(3);
    expect(mockApprovalRequest.find).toHaveBeenCalledWith({
      applicant_employee: { $in: ['e1'] },
      form: 'form1',
      status: 'approved',
      'form_data.s': { $lt: '2023-02-02' },
      'form_data.e': { $gte: '2022-12-31' },
    });
    expect(mockApprovalRequest.find).toHaveBeenCalledWith({
      applicant_employee: { $in: ['e1'] },
      form: 'form2',
      status: 'approved',
      'form_data.cs': { $lt: '2023-02-02' },
      'form_data.ce': { $gte: '2022-12-31' },
    });
    expect(selectMocks.find(([form]) => form === 'form2')[1]).toHaveBeenCalledWith(
      'applicant_employee applicant_department status form_data.ct form_data.cs form_data.ce',
    );
    expect(res.body.leaves).toEqual([
      { employee: defaultApproval.applicant_employee, leaveType: '病假', startDate: '2023-01-01', endDate: '2023-01-02', status: 'approved' },
      { employee: customerApproval.applicant_employee, leaveType: '特休假', startDate: '2023-01-10', endDate: '2023-01-11', status: 'approved' },
    ]);
    expect(res.body.approvals.map((item) => item._id)).toEqual(['a1', 'a2']);
    expect(res.body.approvals.map((item) => [item.form.name, item.leaveType, item.isLeave])).toEqual([
      ['請假', '病假', true],
      ['客戶請假單', '特休假', true],
    ]);
  });

  it('returns no leaves and runs no leave-form query when there is no leave form at all', async () => {
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnValue(createSelectResponse([{ _id: 'e1' }])),
    });
    mockAllLeaveForms = [];

    const res = await request(app).get('/api/schedules/leave-approvals?month=2023-01&employee=e1');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ leaves: [], approvals: [] });
    // 沒有請假表單就不查核准的假單；只剩「相關簽核」清單那一次（不限表單、不限狀態）
    expect(mockApprovalRequest.find).toHaveBeenCalledTimes(1);
    const filter = mockApprovalRequest.find.mock.calls[0][0];
    expect(filter.status).toBeUndefined();
    expect(filter.form).toBeUndefined();
    expect(filter.applicant_employee).toEqual({ $in: ['e1'] });
  });

  it('applies the onLeave status filter to leave from every leave form', async () => {
    const matchedEmployees = [
      { _id: 'e1', name: 'A員工', department: 'd1' },
      { _id: 'e2', name: 'B員工', department: 'd1' },
      { _id: 'e3', name: 'C員工', department: 'd1' },
    ];
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockImplementation(() => createSelectResponse(matchedEmployees)),
    });
    mockAllLeaveForms = [
      { formId: 'form1', startId: 's', endId: 'e', typeId: 't' },
      { formId: 'form2', startId: 'cs', endId: 'ce', typeId: 'ct' },
    ];
    mockApprovalRequest.find.mockImplementation((filter) => ({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(filter.form === 'form1'
          ? [{ applicant_employee: 'e1', form_data: { s: '2023-01-05', e: '2023-01-06' } }]
          : [{ applicant_employee: 'e2', form_data: { cs: '2023-01-20', ce: '2023-01-20' } }]),
      }),
    }));
    mockShiftSchedule.find
      .mockReturnValueOnce({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      })
      .mockReturnValueOnce({
        select: jest.fn().mockReturnThis(),
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([]),
      });

    const res = await request(app).get('/api/schedules/monthly?month=2023-01&department=d1&status=onLeave');

    expect(res.status).toBe(200);
    expect(mockApprovalRequest.find).toHaveBeenCalledTimes(2);
    expect(res.body.employees.map((employee) => employee._id)).toEqual(['e1', 'e2']);
  });
  it('filters leave approvals by department and subDepartment in Mongo query', async () => {
    const employeeSelectMock = jest
      .fn()
      .mockImplementationOnce(() => createSelectResponse([{ _id: 'e1' }, { _id: 'e3' }]))
      .mockImplementationOnce(() => createSelectResponse([{ _id: 'e1' }, { _id: 'e3' }]));
    mockEmployee.find.mockReturnValue({ select: employeeSelectMock });
    const approvals = [
      {
        _id: 'a1',
        applicant_employee: { _id: 'e1', name: 'E1', department: 'd1', subDepartment: 'sd1' },
        form: 'form1',
        form_data: { s: '2023-01-05', e: '2023-01-06', t: '病假' },
        status: 'approved'
      }
    ];
    const populateMock = jest.fn().mockReturnThis();
    const selectMock = jest.fn().mockReturnThis();
    const leanMock = jest.fn().mockResolvedValue(approvals);
    mockApprovalRequest.find.mockReturnValue({
      select: selectMock,
      populate: populateMock,
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: leanMock,
    });

    const res = await request(app)
      .get('/api/schedules/leave-approvals?month=2023-01&department=d1&subDepartment=sd1');

    expect(res.status).toBe(200);
    expect(mockEmployee.find).toHaveBeenNthCalledWith(2, {
      _id: { $in: ['tester', 'e1', 'e3'] },
      department: 'd1',
      subDepartment: 'sd1',
    });
    expect(mockApprovalRequest.find).toHaveBeenCalledWith({
      applicant_employee: { $in: ['e1', 'e3'] },
      form: 'form1',
      status: 'approved',
      'form_data.s': { $lt: '2023-02-02' },
      'form_data.e': { $gte: '2022-12-31' },
    });
    expect(res.body.approvals).toHaveLength(1);
    expect(res.body.approvals.map((a) => a._id)).toEqual(['a1']);
    expect(res.body.leaves).toEqual([
      {
        employee: approvals[0].applicant_employee,
        leaveType: '病假',
        startDate: '2023-01-05',
        endDate: '2023-01-06',
        status: 'approved'
      }
    ]);
    expect(populateMock).toHaveBeenCalledWith({ path: 'applicant_employee', select: 'name department subDepartment photo' });
    // 「相關簽核」清單用同一份員工範圍（小單位條件），但不限狀態、表單
    const listFilter = mockApprovalRequest.find.mock.calls.map(([filter]) => filter).find((filter) => !filter.form);
    expect(listFilter.applicant_employee).toEqual({ $in: ['e1', 'e3'] });
    expect(listFilter.status).toBeUndefined();
    expect(res.body.approvals[0]).toEqual(expect.objectContaining({ _id: 'a1', isLeave: true, status: 'approved' }));
  });

  it('leave approvals include supervisor when includeSelf is true', async () => {
    const selectMock = jest.fn().mockResolvedValue([{ _id: 'emp1' }]);
    mockEmployee.find.mockReturnValue({ select: selectMock });
    const approvals = [];
    const populateMock = jest.fn().mockReturnThis();
    const approvalSelectMock = jest.fn().mockReturnThis();
    mockApprovalRequest.find.mockReturnValue({
      select: approvalSelectMock,
      populate: populateMock,
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(approvals),
    });

    const res = await request(app)
      .get('/api/schedules/leave-approvals?month=2023-01&supervisor=tester&includeSelf=true');

    expect(res.status).toBe(200);
    const queryArg = mockApprovalRequest.find.mock.calls[0][0];
    expect(queryArg.applicant_employee.$in).toEqual(expect.arrayContaining(['emp1', 'tester']));
    expect(queryArg).toEqual(expect.objectContaining({
      form: 'form1',
      status: 'approved',
      'form_data.s': { $lt: '2023-02-02' },
      'form_data.e': { $gte: '2022-12-31' },
    }));
    expect(populateMock).toHaveBeenCalledWith({ path: 'applicant_employee', select: 'name department subDepartment photo' });
    // 「相關簽核」清單的員工範圍與請假日曆完全相同（含主管本人）
    const listFilter = mockApprovalRequest.find.mock.calls.map(([filter]) => filter).find((filter) => !filter.form);
    expect(listFilter.applicant_employee.$in).toEqual(queryArg.applicant_employee.$in);
  });

  it('rejects leave approval queries for another supervisor scope', async () => {
    const res = await request(app)
      .get('/api/schedules/leave-approvals?month=2023-01&supervisor=other-supervisor');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'forbidden' });
    expect(mockApprovalRequest.find).not.toHaveBeenCalled();
  });

  // 刪除某日以前的全公司班表只有管理員（以前任何排班的人帶一位範圍內的員工就能清掉全公司的舊班表）
  it('refuses to delete old schedules for anyone but an administrator', async () => {
    mockShiftSchedule.deleteMany.mockResolvedValue({ deletedCount: 12 });
    // 主管（有排班權限、帶的是自己範圍內的員工）與員工角色都不行
    for (const role of ['supervisor', 'employee']) {
      const res = await request(app)
        .delete('/api/schedules/older-than?before=2021-01-01')
        .set('Authorization', buildAuthHeader(role))
        .send({ employee: 'tester' });
      expect(res.status).toBe(403);
    }
    expect(mockShiftSchedule.deleteMany).not.toHaveBeenCalled();
  });

  it('deletes old schedules', async () => {
    // 用本地陣列模擬資料，deleteMany 以條件計算刪除數
    const data = [
      { _id: '1', date: new Date('2020-01-01') },
      { _id: '2', date: new Date('2030-01-01') },
    ];

    mockShiftSchedule.deleteMany.mockImplementation(({ date }) => {
      const beforeDate = date.$lt;
      const remaining = data.filter((s) => s.date >= beforeDate);
      const deleted = data.length - remaining.length;
      data.length = 0;
      data.push(...remaining);
      return { deletedCount: deleted };
    });

    const res = await request(app)
      .delete('/api/schedules/older-than?before=2021-01-01')
      .set('Authorization', buildAuthHeader('admin'));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: 1 });
    expect(data).toHaveLength(1);
    expect(data[0]._id).toBe('2');
  });

  it('rejects deleting a schedule outside the supervisor scope', async () => {
    mockShiftSchedule.findById.mockResolvedValue({ _id: 'sch-outside', employee: 'emp-outside' });
    mockEmployee.findById.mockImplementation(async (id) => {
      if (id === 'tester') return { _id: 'tester', role: 'supervisor' };
      if (id === 'emp-outside') return { _id: 'emp-outside', supervisor: 'another-supervisor' };
      return null;
    });

    const res = await request(app).delete('/api/schedules/sch-outside');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
    expect(mockShiftSchedule.findByIdAndDelete).not.toHaveBeenCalled();
  });

  it('batch deletes only schedules resolved inside the authenticated scope', async () => {
    currentRole = 'admin';
    mockShiftSchedule.find.mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          { _id: 'schedule-1', employee: 'employee-1' },
          { _id: 'schedule-2', employee: 'employee-2' },
        ]),
      }),
    });
    mockShiftSchedule.deleteMany.mockResolvedValue({ deletedCount: 2 });

    const res = await request(app)
      .post('/api/schedules/batch-delete')
      .set('Authorization', buildAuthHeader('admin'))
      .send({ ids: ['schedule-1', 'schedule-2'] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: 2, ids: ['schedule-1', 'schedule-2'] });
    expect(mockShiftSchedule.deleteMany).toHaveBeenCalledWith({
      _id: { $in: ['schedule-1', 'schedule-2'] },
    });
  });

  it('lists and upserts schedule day memos for an administrator', async () => {
    currentRole = 'admin';
    mockScheduleDayMemo.find.mockReturnValue({
      sort: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([{
          _id: 'memo-1',
          date: new Date('2026-08-03T00:00:00.000Z'),
          content: 'CODEX_TEST 交班提醒',
          updatedAt: new Date('2026-08-01T00:00:00.000Z'),
        }]),
      }),
    });
    mockScheduleDayMemo.findOneAndUpdate.mockResolvedValue({
      _id: 'memo-1',
      content: 'CODEX_TEST 更新提醒',
      updatedAt: new Date('2026-08-02T00:00:00.000Z'),
    });

    const listed = await request(app)
      .get('/api/schedules/memos?month=2026-08&department=department-1')
      .set('Authorization', buildAuthHeader('admin'));
    expect(listed.status).toBe(200);
    expect(listed.body[0]).toEqual(expect.objectContaining({
      date: '2026-08-03',
      content: 'CODEX_TEST 交班提醒',
    }));

    const saved = await request(app)
      .put('/api/schedules/memos/2026-08-03')
      .set('Authorization', buildAuthHeader('admin'))
      .send({ department: 'department-1', content: 'CODEX_TEST 更新提醒' });
    expect(saved.status).toBe(200);
    expect(saved.body.content).toBe('CODEX_TEST 更新提醒');
    expect(mockScheduleDayMemo.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        date: new Date('2026-08-03T00:00:00.000Z'),
        department: 'department-1',
        subDepartment: null,
      }),
      { $set: { content: 'CODEX_TEST 更新提醒', updatedBy: 'tester' } },
      expect.objectContaining({ upsert: true, new: true })
    );
  });

  it('scopes the general schedule list to the current employee', async () => {
    currentRole = 'employee';
    const populate = jest.fn().mockReturnThis();
    const lean = jest.fn().mockResolvedValue([]);
    mockShiftSchedule.find.mockReturnValue({ populate, lean });

    const res = await request(app).get('/api/schedules');

    expect(res.status).toBe(200);
    expect(mockShiftSchedule.find).toHaveBeenCalledWith({ employee: { $in: ['tester'] } });
    expect(populate).toHaveBeenCalledWith(expect.objectContaining({
      path: 'employee',
      select: expect.not.stringContaining('salary'),
    }));
  });

  it('hides a schedule owned by another employee', async () => {
    currentRole = 'employee';
    const populate = jest.fn().mockResolvedValue({
      _id: 'sch-other',
      employee: { _id: 'someone-else', name: 'Other' },
    });
    mockShiftSchedule.findById.mockReturnValue({ populate });

    const res = await request(app).get('/api/schedules/sch-other');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  it('rejects export when employee calls endpoint', async () => {
    const exportApp = buildScheduleAppWithRole('employee');
    const res = await request(exportApp)
      .get('/api/schedules/export?month=2024-05&department=deptA');

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'Forbidden' });
    expect(mockShiftSchedule.find).not.toHaveBeenCalled();
  });

  it('scopes supervisor export to self and direct reports', async () => {
    const directReportSelect = jest.fn().mockReturnValue(createSelectResponse([{ _id: 'empA' }]));
    const exportEmployeeQuery = {
      select: jest.fn().mockReturnThis(),
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    mockEmployee.find
      .mockReturnValueOnce({ select: directReportSelect })
      .mockReturnValueOnce(exportEmployeeQuery);
    mockShiftSchedule.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });

    const exportApp = buildScheduleAppWithRole('supervisor');
    const res = await request(exportApp)
      .get('/api/schedules/export?month=2024-05&department=deptA&format=excel');

    expect(res.status).toBe(200);
    expect(mockEmployee.find).toHaveBeenNthCalledWith(2, {
      department: 'deptA',
      _id: { $in: ['tester', 'empA'] },
    });
  });

  it('exports filtered excel with custom filename', async () => {
    const exportApp = buildScheduleAppWithRole('admin');
    const allSchedules = [
      {
        employee: { _id: 'empA', name: 'Alice' },
        date: new Date('2024-05-10T00:00:00.000Z'),
        shiftId: 's1',
        department: 'deptA',
      },
      {
        employee: { name: 'Bob' },
        date: new Date('2024-06-01T00:00:00.000Z'),
        shiftId: 's1',
        department: 'deptA',
      },
      {
        employee: { name: 'Cara' },
        date: new Date('2024-05-05T00:00:00.000Z'),
        shiftId: 's2',
        department: 'deptB',
      },
    ];
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        { _id: { toString: () => 'empA' }, employeeId: 'A001', name: 'Alice', title: '', practiceTitle: '', subDepartment: { name: 'A單位' } },
      ]),
    });
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });

    mockShiftSchedule.find.mockImplementation((query) => {
      // 部門只用來篩選員工；班表依這些員工查（員工月中調單位時，舊單位排的班表也要匯出），不再比對班表上存的部門
      expect(query.department).toBeUndefined();
      expect(query.employee).toEqual({ $in: ['empA'] });
      expect(query.date.$gte.toISOString()).toBe(
        new Date('2024-05-01T00:00:00.000Z').toISOString()
      );
      expect(query.date.$lt.toISOString()).toBe(
        new Date('2024-06-01T00:00:00.000Z').toISOString()
      );

      const filtered = allSchedules.filter(
        (item) =>
          item.date >= query.date.$gte &&
          item.date < query.date.$lt &&
          query.employee.$in.includes(item.employee._id)
      );

      const chain = {
        populate: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(filtered),
      };
      return chain;
    });

    const res = await request(exportApp)
      .get('/api/schedules/export?month=2024-05&department=deptA&format=excel')
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="schedules-202405-deptA.xlsx"'
    );
    expect(mockShiftSchedule.find).toHaveBeenCalledTimes(1);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(toBuffer(res.body));
    const worksheet = workbook.getWorksheet('工作表1');
    expect(worksheet.rowCount).toBeGreaterThanOrEqual(6);
    expect(worksheet.getRow(2).getCell(1).value).toBe('備忘錄');
    expect(worksheet.getRow(3).getCell(1).value).toBe('行事曆');
    expect(worksheet.getRow(5).values.slice(1, 5)).toEqual(['員工代號', '姓名', '單位', '職稱／職位']);
    const dataRow = worksheet.getRow(6).values;
    expect(dataRow[1]).toBe('A001');
    expect(dataRow[2]).toBe('Alice');
    expect(dataRow[3]).toBe('A單位');
    expect(dataRow[4]).toBe('');
    expect(dataRow[14]).toBe('Morning');
  });

  describe('schedule overview', () => {
    it('requires admin role to access overview', async () => {
      currentRole = 'employee';

      const res = await request(app).get('/api/schedules/overview?month=2024-05');

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Forbidden' });
    });

    it('returns hierarchical overview data for the selected month', async () => {
      currentRole = 'admin';
      const month = '2024-05';
      const fakeSchedules = [
        {
          _id: 'sch-1',
          shiftId: 's1',
          date: new Date('2024-05-01T00:00:00.000Z'),
          employee: { _id: 'emp-1', name: 'Alice', title: '護理師', photo: '/upload/employees/employee_alice.png' },
          department: {
            _id: 'dept-1',
            name: '內科部',
            organization: { _id: 'org-1', name: '台北總院' },
          },
          subDepartment: { _id: 'sub-1', name: '急診一科' },
        },
        {
          _id: 'sch-2',
          shiftId: 's2',
          date: new Date('2024-05-02T00:00:00.000Z'),
          employee: { _id: 'emp-1', name: 'Alice', title: '護理師', photo: '/upload/employees/employee_alice.png' },
          department: {
            _id: 'dept-1',
            name: '內科部',
            organization: { _id: 'org-1', name: '台北總院' },
          },
          subDepartment: { _id: 'sub-1', name: '急診一科' },
        },
        {
          _id: 'sch-3',
          shiftId: 's2',
          date: new Date('2024-05-01T00:00:00.000Z'),
          employee: { _id: 'emp-2', name: 'Brian', title: '護理師' },
          department: {
            _id: 'dept-2',
            name: '外科部',
            organization: { _id: 'org-1', name: '台北總院' },
          },
          subDepartment: { _id: 'sub-2', name: '外科病房' },
        },
      ];

      mockAttendanceSetting.findOne.mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          shifts: [
            { _id: 's1', name: '早班' },
            { _id: 's2', name: '小夜班' },
          ],
        }),
      });
      mockShiftSchedule.find.mockReturnValue(buildPopulateChain(fakeSchedules));

      const res = await request(app).get(`/api/schedules/overview?month=${month}`);

      expect(res.status).toBe(200);
      expect(res.body.month).toBe(month);
      expect(Array.isArray(res.body.days)).toBe(true);
      expect(res.body.days[0]).toBe('2024-05-01');
      expect(res.body.organizations).toEqual([
        {
          id: 'org-1',
          name: '台北總院',
          departments: [
            {
              id: 'dept-1',
              name: '內科部',
              subDepartments: [
                {
                  id: 'dept-1::急診一科',
                  name: '急診一科',
                  sourceSubDepartmentIds: ['sub-1'],
                  employees: [
                    {
                      id: 'emp-1',
                      name: 'Alice',
                      title: '護理師',
                      photo: '/upload/employees/employee_alice.png',
                      schedules: [
                        { date: '2024-05-01', shiftId: 's1', shiftName: '早班' },
                        { date: '2024-05-02', shiftId: 's2', shiftName: '小夜班' },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              id: 'dept-2',
              name: '外科部',
              subDepartments: [
                {
                  id: 'dept-2::外科病房',
                  name: '外科病房',
                  sourceSubDepartmentIds: ['sub-2'],
                  employees: [
                    {
                      id: 'emp-2',
                      name: 'Brian',
                      title: '護理師',
                      photo: '',
                      schedules: [
                        { date: '2024-05-01', shiftId: 's2', shiftName: '小夜班' },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]);
    });

    it('returns empty result when organization has no departments', async () => {
      currentRole = 'admin';
      mockDepartment.find.mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([]),
      });

      const res = await request(app).get('/api/schedules/overview?month=2024-05&organization=org-x');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ month: '2024-05', days: expect.any(Array), organizations: [] });
      expect(res.body.days[0]).toBe('2024-05-01');
    });

    it('blocks non-admin when exporting overview', async () => {
      currentRole = 'employee';

      const res = await request(app)
        .get('/api/schedules/overview/export?month=2024-05&format=excel');

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Forbidden' });
      expect(mockShiftSchedule.find).not.toHaveBeenCalled();
    });

    it('validates month and format when exporting overview', async () => {
      currentRole = 'admin';

      const missingMonth = await request(app)
        .get('/api/schedules/overview/export?format=excel');
      expect(missingMonth.status).toBe(400);
      expect(missingMonth.body).toEqual({ error: 'month required' });

      const invalidFormat = await request(app)
        .get('/api/schedules/overview/export?month=2024-05&format=csv');
      expect(invalidFormat.status).toBe(400);
      expect(invalidFormat.body).toEqual({ error: 'format must be pdf or excel' });
      expect(mockShiftSchedule.find).not.toHaveBeenCalled();
    });

    it('exports overview schedules to excel', async () => {
      currentRole = 'admin';
      const month = '2024-05';
      const fakeSchedules = [
        {
          _id: 'sch-1',
          shiftId: 's1',
          date: new Date('2024-05-01T00:00:00.000Z'),
          employee: { _id: 'emp-1', name: 'Alice', title: '護理師' },
          department: {
            _id: 'dept-1',
            name: '內科部',
            organization: { _id: 'org-1', name: '台北總院' },
          },
          subDepartment: { _id: 'sub-1', name: '急診一科' },
        },
        {
          _id: 'sch-2',
          shiftId: 's2',
          date: new Date('2024-05-02T00:00:00.000Z'),
          employee: { _id: 'emp-1', name: 'Alice', title: '護理師' },
          department: {
            _id: 'dept-1',
            name: '內科部',
            organization: { _id: 'org-1', name: '台北總院' },
          },
          subDepartment: { _id: 'sub-1', name: '急診一科' },
        },
        {
          _id: 'sch-3',
          shiftId: 's2',
          date: new Date('2024-05-01T00:00:00.000Z'),
          employee: { _id: 'emp-2', name: 'Brian', title: '護理師' },
          department: {
            _id: 'dept-2',
            name: '外科部',
            organization: { _id: 'org-1', name: '台北總院' },
          },
          subDepartment: { _id: 'sub-2', name: '外科病房' },
        },
      ];

      mockAttendanceSetting.findOne.mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          shifts: [
            { _id: 's1', name: '早班' },
            { _id: 's2', name: '小夜班' },
          ],
        }),
      });
      mockShiftSchedule.find.mockReturnValue(buildPopulateChain(fakeSchedules));

      const res = await request(app)
        .get(`/api/schedules/overview/export?month=${month}&format=excel`)
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="schedule-overview-202405.xlsx"'
      );

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(toBuffer(res.body));
      const worksheet = workbook.getWorksheet('Overview');
      const dataRows = [];
      worksheet.eachRow((row, idx) => {
        if (idx > 1) {
          dataRows.push(row.values.slice(1));
        }
      });

      expect(dataRows).toHaveLength(3);
      expect(dataRows).toEqual(expect.arrayContaining([
        ['台北總院', '內科部', '急診一科', 'Alice', '護理師', '2024-05-01', '早班'],
        ['台北總院', '內科部', '急診一科', 'Alice', '護理師', '2024-05-02', '小夜班'],
        ['台北總院', '外科部', '外科病房', 'Brian', '護理師', '2024-05-01', '小夜班'],
      ]));
    });

    it('exports overview without department filter when only organization is provided', async () => {
      currentRole = 'admin';
      const month = '2024-05';
      const fakeSchedules = [
        {
          _id: 'sch-1',
          shiftId: 's1',
          date: new Date('2024-05-01T00:00:00.000Z'),
          employee: { _id: 'emp-1', name: 'Alice', title: '護理師' },
          department: {
            _id: 'dept-1',
            name: '內科部',
            organization: { _id: 'org-1', name: '台北總院' },
          },
          subDepartment: { _id: 'sub-1', name: '急診一科' },
        },
      ];

      mockDepartment.find.mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([
          { _id: 'dept-1', organization: 'org-1', name: '內科部' },
          { _id: 'dept-2', organization: 'org-1', name: '外科部' },
        ]),
      });

      mockAttendanceSetting.findOne.mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          shifts: [
            { _id: 's1', name: '早班' },
            { _id: 's2', name: '小夜班' },
          ],
        }),
      });
      mockShiftSchedule.find.mockReturnValue(buildPopulateChain(fakeSchedules));

      const res = await request(app)
        .get(`/api/schedules/overview/export?month=${month}&format=excel&organization=org-1`)
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      expect(res.status).toBe(200);
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="schedule-overview-202405-org-1.xlsx"'
      );
    });

    // 客戶回報「右上角 PDF 匯出亂碼」：以前這個匯出沒有註冊中文字型，pdfkit 用內建 Helvetica（沒有中文字）
    it('exports the overview PDF as a landscape month table with an embedded Traditional Chinese font', async () => {
      currentRole = 'admin';
      const { resolveTraditionalChinesePdfFont } = await import('../src/services/pdfFontService.js');
      const zlib = await import('node:zlib');
      const unit = (id, name) => ({ _id: id, name });
      const dept = { _id: 'dept-1', name: '內科部', organization: { _id: 'org-1', name: '台北總院' } };
      // 40 位人員：一頁放不下，要換頁並重印表頭
      const fakeSchedules = Array.from({ length: 40 }, (_, index) => ({
        _id: `sch-${index}`,
        shiftId: index % 2 ? 's2' : 's1',
        date: new Date(`2024-05-${String((index % 31) + 1).padStart(2, '0')}T00:00:00.000Z`),
        employee: { _id: `emp-${index}`, name: `王小明${index}`, title: '護理師' },
        department: dept,
        subDepartment: unit('sub-1', '急診一科'),
      }));
      mockAttendanceSetting.findOne.mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          shifts: [
            { _id: 's1', name: '早班' },
            { _id: 's2', name: '小夜班' },
          ],
        }),
      });
      mockShiftSchedule.find.mockReturnValue(buildPopulateChain(fakeSchedules));

      const res = await request(app)
        .get('/api/schedules/overview/export?month=2024-05&format=pdf')
        .buffer(true)
        .parse((response, callback) => {
          const chunks = [];
          response.on('data', (chunk) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        });

      if (!resolveTraditionalChinesePdfFont()) {
        // 伺服器沒有中文字型：明確回報原因，不產生一份全是亂碼的 PDF
        expect(res.status).toBe(503);
        expect(res.body.code).toBe('PDF_FONT_MISSING');
        return;
      }
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toBe('attachment; filename="schedule-overview-202405.pdf"');
      const pdf = toBuffer(res.body);
      const raw = pdf.toString('latin1');
      expect(raw.startsWith('%PDF')).toBe(true);
      // 內嵌的 CID 字型（Type0）才有中文字；以前只有 Helvetica
      expect(raw).toMatch(/\/Subtype\s*\/Type0/);
      // A4 橫式，人多時換頁
      expect(raw).toMatch(/\/MediaBox\s*\[0 0 841\.89 595\.28\]/);
      expect((raw.match(/\/Type\s*\/Page\b/g) || []).length).toBeGreaterThan(1);

      // 解開所有壓縮的 stream，ToUnicode 對照表要有畫面上的中文字：班（73ed）、早（65e9）、夜（591c）、王（738b）
      const inflated = [];
      const streamPattern = /stream\r?\n/g;
      let match;
      while ((match = streamPattern.exec(raw))) {
        const start = match.index + match[0].length;
        const end = raw.indexOf('endstream', start);
        if (end < 0) break;
        try {
          inflated.push(zlib.inflateSync(pdf.subarray(start, end)).toString('latin1'));
        } catch {
          // 不是 Flate 壓縮的 stream（例如字型檔本身）就略過
        }
      }
      const toUnicode = inflated.filter((text) => text.includes('begincmap')).join('\n').toLowerCase();
      ['73ed', '65e9', '591c', '738b'].forEach((hex) => expect(toUnicode).toContain(`<${hex}>`));
    });
  });

  // These two routes gate whether a supervisor is allowed to finalize/publish
  // a month's schedule. Unlike the rest of this file, checkCanFinalize here
  // exercises the real scheduleValidationService completeness logic (only the
  // Employee/ShiftSchedule/ApprovalRequest models are mocked) instead of
  // stubbing it out, since prior to this there was zero test coverage -- not
  // even through a mock -- for either endpoint.
  describe('finalize gating endpoints', () => {
    const allDaysOf = (month) => {
      const start = new Date(`${month}-01T00:00:00.000Z`);
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      const days = [];
      for (let d = new Date(start); d < end; d.setUTCDate(d.getUTCDate() + 1)) {
        days.push(new Date(d));
      }
      return days;
    };

    it('reports canFinalize true when every scheduled employee has a shift on every day of the month', async () => {
      const month = '2025-02'; // 28 days, keeps the fixture small
      mockEmployee.find.mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue([{ _id: 'e1', name: 'Alice', role: 'employee' }]),
      });
      mockShiftSchedule.find.mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue(allDaysOf(month).map((date) => ({ employee: 'e1', date, shiftId: 's1' }))),
      });

      const res = await request(app)
        .get(`/api/schedules/can-finalize?month=${month}`)
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        canFinalize: true,
        reason: 'All employees have complete schedules',
        incompleteEmployees: [],
      });
    });

    it('reports canFinalize false and names the incomplete employee when days are missing', async () => {
      const month = '2025-02';
      const daysMissingOne = allDaysOf(month).slice(0, -1); // every day except the last
      mockEmployee.find.mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue([{ _id: 'e1', name: 'Alice', role: 'employee' }]),
      });
      mockShiftSchedule.find.mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue(daysMissingOne.map((date) => ({ employee: 'e1', date, shiftId: 's1' }))),
      });

      const res = await request(app)
        .get(`/api/schedules/can-finalize?month=${month}`)
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body.canFinalize).toBe(false);
      expect(res.body.reason).toBe('1 employee(s) have incomplete schedules');
      expect(res.body.incompleteEmployees).toHaveLength(1);
      expect(res.body.incompleteEmployees[0]).toEqual(expect.objectContaining({
        employeeId: 'e1',
        missingDays: expect.arrayContaining([expect.any(String)]),
      }));
    });

    it('rejects can-finalize with a 400 (a request problem, it used to be a 500) on an invalid month', async () => {
      const res = await request(app)
        .get('/api/schedules/can-finalize?month=not-a-month')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Invalid month format/);
    });

    // 沒有待發布的草稿時會再查一次已完成發布的班表（完成發布後的檢核），兩次都沒有才回「沒有違規」
    it('validateScheduleRules returns ok with no violations when there are no draft or finalized schedules in scope', async () => {
      mockShiftSchedule.find
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([]) })
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([]) });

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2025-02')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true, count: 0, violations: [] });
      expect(mockAssertScheduleRuleCompliance).not.toHaveBeenCalled();
      expect(mockShiftSchedule.find).toHaveBeenCalledTimes(2);
      expect(mockShiftSchedule.find.mock.calls[1][0]).toEqual(expect.objectContaining({ state: 'finalized' }));
    });

    // 完成發布不再被排班規範擋下：整個月都已鎖定時，排班檢核改檢核已鎖定的班表，不能回「已通過」
    it('validateScheduleRules checks the finalized schedules of a locked month and still reports their violations', async () => {
      const lockedDoc = {
        _id: 'sch1', employee: 'e1', date: new Date('2025-02-10'), shiftId: 's1', department: 'd1', subDepartment: 'sd1', state: 'finalized',
      };
      mockShiftSchedule.find
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([]) })
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([lockedDoc]) });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(Object.assign(new Error('排班規範檢核未通過'), {
        violations: [{ employee: 'e1', rule: 'continuous-work-days', message: '不得連續7日未安排休/例', dates: ['2025-02-10'] }],
      }));

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2025-02&department=d1&subDepartment=sd1')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body).toEqual(expect.objectContaining({ ok: false, count: 1, finalized: true }));
      expect(res.body.violations[0]).toEqual(expect.objectContaining({ employee: 'e1', rule: 'continuous-work-days' }));
      // 第一次查待發布的草稿，第二次只換成已完成發布的班表：同月份、同部門／單位，不再要求 needsReconfirm
      const [draftQuery, lockedQuery] = mockShiftSchedule.find.mock.calls.map(([query]) => query);
      // needsReconfirm 沒有值的舊資料也算（$ne: false）
      expect(draftQuery).toEqual(expect.objectContaining({ state: { $ne: 'finalized' }, needsReconfirm: { $ne: false } }));
      expect(lockedQuery).toEqual({
        date: draftQuery.date,
        department: 'd1',
        subDepartment: 'sd1',
        state: 'finalized',
      });
      expect(mockAssertScheduleRuleCompliance).toHaveBeenCalledWith(expect.objectContaining({
        candidateSchedules: [expect.objectContaining({ _id: 'sch1', employee: 'e1' })],
        strictWeeklyRest: true,
      }));
      expect(mockShiftSchedule.updateMany).not.toHaveBeenCalled();
    });

    it('validateScheduleRules marks a passing locked month as finalized too, and keeps checking only drafts while any are open', async () => {
      mockShiftSchedule.find
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue([]) })
        .mockReturnValueOnce({
          lean: jest.fn().mockResolvedValue([
            { _id: 'sch1', employee: 'e1', date: new Date('2025-02-10'), shiftId: 's1', state: 'finalized' },
          ]),
        });

      const locked = await request(app)
        .get('/api/schedules/rules/validate?month=2025-02')
        .set('Authorization', buildAuthHeader('admin'));

      expect(locked.status).toBe(200);
      expect(locked.body).toEqual({ ok: true, count: 0, violations: [], finalized: true });

      mockShiftSchedule.find.mockReset();
      mockShiftSchedule.find.mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue([
          { _id: 'sch2', employee: 'e1', date: new Date('2025-02-11'), shiftId: 's1', state: 'draft', needsReconfirm: true },
        ]),
      });

      const open = await request(app)
        .get('/api/schedules/rules/validate?month=2025-02')
        .set('Authorization', buildAuthHeader('admin'));

      expect(open.body).toEqual({ ok: true, count: 0, violations: [] });
      expect(mockShiftSchedule.find).toHaveBeenCalledTimes(1);
    });

    it('validateScheduleRules surfaces labor-rule violations reported by the compliance check', async () => {
      mockShiftSchedule.find.mockReturnValueOnce({
        lean: jest.fn().mockResolvedValue([
          { _id: 'sch1', employee: 'e1', date: new Date('2025-02-10'), shiftId: 's1', department: 'd1', subDepartment: 'sd1' },
        ]),
      });
      const violationError = Object.assign(new Error('labor rule violated'), {
        violations: [{ employee: 'e1', rule: 'WEEKLY_REST', message: '單週應有一日例假' }],
      });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(violationError);

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2025-02')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(false);
      expect(res.body.count).toBe(1);
      expect(res.body.violations[0]).toEqual(expect.objectContaining({
        rule: 'WEEKLY_REST',
        employee: 'e1',
        message: '單週應有一日例假',
      }));
    });
  });
});

/* ------------- 跨月週「目前無法判斷」提醒、兼職人員免排班規範的回應 ------------- */
describe('Schedule API pending boundary weeks and part-time notice', () => {
  const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const buildAuthHeader = (role = 'supervisor') => {
    currentRole = role;
    const token = jwt.sign({ id: 'tester', role, ver: 0 }, process.env.JWT_SECRET || 'secret', {
      algorithm: 'HS256',
      issuer: 'hr-system',
      audience: 'hr-system-api',
    });
    return `Bearer ${token}`;
  };
  const pending = (overrides = {}) => ({
    rule: 'weekly-rest-pending',
    employee: 'e1',
    weekStart: '2026-06-29',
    weekEnd: '2026-07-05',
    regularRestCount: 0,
    restDayCount: 0,
    missingDates: ['2026-06-29', '2026-06-30'],
    missingMonths: ['2026-06'],
    message: '跨月週（2026-06-29～2026-07-05）：2026-06-29～2026-06-30 尚未排班，暫時無法判斷每週一例一休（目前缺例假、休息日）；2026年6月 班表排定後會重新檢核',
    ...overrides,
  });

  /** 公版格式的班表檔：dayCount 個日期欄位，每個員工每天都是 D */
  async function buildWorkbookFile(employeeIds, dayCount = 1, code = 'D') {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('工作表1');
    const days = Array.from({ length: dayCount }, (_, index) => index + 1);
    sheet.addRow(['公版班表']);
    sheet.addRow(['', '', '行事曆']);
    sheet.addRow(['', '', '日期', ...days]);
    sheet.addRow(['員工代號', '姓名', '星期', ...days.map(() => '')]);
    employeeIds.forEach((employeeId) => sheet.addRow([employeeId, '', '護理師', ...days.map(() => code)]));
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  function prepareImport(employees) {
    mockEmployee.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(employees),
    });
    mockAttendanceSetting.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue({ shifts: [{ _id: 'day', code: 'D', name: '日班' }] }),
    });
    mockShiftSchedule.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    mockApprovalRequest.find.mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    });
    mockShiftSchedule.bulkWrite.mockResolvedValue({ upsertedCount: employees.length });
  }

  const importRequest = (file, mode = 'preview') => request(app)
    .post('/api/schedules/import')
    .set('Authorization', buildAuthHeader('admin'))
    .field('month', '2026-07')
    .field('department', 'd1')
    .field('mode', mode)
    .attach('file', file, { filename: 'schedule.xlsx', contentType: xlsxType });

  const employeeRow = (overrides = {}) => ({
    _id: 'e1', employeeId: 'A001', name: '王小明', department: 'd1', subDepartment: 'sd1', ...overrides,
  });

  describe('GET /rules/validate', () => {
    const oneDraft = () => mockShiftSchedule.find.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue([
        { _id: 'sch1', employee: 'e1', date: new Date('2026-07-01'), shiftId: 's1', department: 'd1', subDepartment: 'sd1' },
      ]),
    });

    it('lists the weeks that cannot be judged yet without turning the check into a failure', async () => {
      oneDraft();
      mockAssertScheduleRuleCompliance.mockResolvedValueOnce({
        ok: true, violations: [], pendingWeeks: [pending({ employee: { toString: () => 'e1' } })],
      });

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2026-07')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      // ok / count / violations 只代表違規；待判斷的週別另外放，不會擋發布
      expect(res.body).toEqual({
        ok: true,
        count: 0,
        violations: [],
        pendingWeeks: [expect.objectContaining({ employee: 'e1', weekStart: '2026-06-29', date: '2026-06-29' })],
      });
    });

    it('returns the pending weeks next to the violations when both exist', async () => {
      oneDraft();
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(Object.assign(new Error('排班規範檢核未通過'), {
        violations: [{ employee: 'e1', rule: 'continuous-work-days', message: '不得連續7日未安排休/例', dates: ['2026-07-01'] }],
        pendingWeeks: [pending()],
      }));

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2026-07')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(false);
      expect(res.body.count).toBe(1);
      expect(res.body.pendingWeeks).toEqual([expect.objectContaining({ weekStart: '2026-06-29', date: '2026-06-29' })]);
    });

    it('adds the employee code and name to each pending week so employees outside the loaded page are named', async () => {
      oneDraft();
      const hexId = '64b64b64b64b64b64b64b64b';
      mockEmployee.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([{ _id: hexId, employeeId: 'A0141', name: '陳小玲' }]),
        }),
      });
      mockAssertScheduleRuleCompliance.mockResolvedValueOnce({
        ok: true, violations: [], pendingWeeks: [pending({ employee: hexId })],
      });

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2026-07')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.body.pendingWeeks).toEqual([
        expect.objectContaining({ employee: hexId, employeeCode: 'A0141', employeeName: '陳小玲' }),
      ]);
      expect(mockEmployee.find).toHaveBeenCalledWith({ _id: { $in: [hexId] } });
    });

    // 發布前的確認視窗用這份預檢結果：員工不在目前載入的那一頁（分頁、搜尋）時也要看得到代號與姓名
    it('adds the employee code and name to each violation so the release confirm dialog names employees outside the loaded page', async () => {
      oneDraft();
      const hexId = '64b64b64b64b64b64b64b64b';
      const otherHexId = '75c75c75c75c75c75c75c75c';
      mockEmployee.find.mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([{ _id: hexId, employeeId: 'N001', name: '王違規' }]),
        }),
      });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(Object.assign(new Error('排班規範檢核未通過'), {
        violations: [
          { employee: { _id: hexId }, rule: 'continuous-work-days', message: '不得連續7日未安排休/例', dates: ['2026-07-09'] },
          { employee: otherHexId, rule: 'shift-gap', message: '班與班間隔不足', date: '2026-07-10' },
        ],
      }));

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2026-07')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body.count).toBe(2);
      expect(res.body.violations[0]).toEqual(expect.objectContaining({
        employee: hexId, employeeCode: 'N001', employeeName: '王違規', rule: 'continuous-work-days',
      }));
      // 查不到的員工維持原樣（畫面再用已載入的名單或 id 顯示）
      expect(res.body.violations[1]).toEqual(expect.objectContaining({ employee: otherHexId, rule: 'shift-gap' }));
      expect(res.body.violations[1]).not.toHaveProperty('employeeName');
      expect(mockEmployee.find).toHaveBeenCalledWith({ _id: { $in: [hexId, otherHexId] } });
    });

    it('still returns every violation when looking up the employee names fails', async () => {
      oneDraft();
      const hexId = '64b64b64b64b64b64b64b64b';
      mockEmployee.find.mockImplementation(() => { throw new Error('db down'); });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(Object.assign(new Error('排班規範檢核未通過'), {
        violations: [{ employee: hexId, rule: 'continuous-work-days', message: '不得連續7日未安排休/例' }],
      }));

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2026-07')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(false);
      expect(res.body.violations).toEqual([expect.objectContaining({ employee: hexId, rule: 'continuous-work-days' })]);
      expect(res.body.violations[0]).not.toHaveProperty('employeeName');
    });

    it('still returns the pending weeks when looking up the employee names fails', async () => {
      oneDraft();
      const hexId = '64b64b64b64b64b64b64b64b';
      mockEmployee.find.mockImplementation(() => { throw new Error('db down'); });
      mockAssertScheduleRuleCompliance.mockResolvedValueOnce({
        ok: true, violations: [], pendingWeeks: [pending({ employee: hexId })],
      });

      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2026-07')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.status).toBe(200);
      expect(res.body.pendingWeeks).toEqual([expect.objectContaining({ employee: hexId, weekStart: '2026-06-29' })]);
      expect(res.body.pendingWeeks[0]).not.toHaveProperty('employeeName');
    });

    it('omits pendingWeeks entirely when nothing is pending', async () => {
      oneDraft();
      const res = await request(app)
        .get('/api/schedules/rules/validate?month=2026-07')
        .set('Authorization', buildAuthHeader('admin'));

      expect(res.body).toEqual({ ok: true, count: 0, violations: [] });
    });
  });

  describe('publish and finalize', () => {
    const publishDocs = () => mockShiftSchedule.find.mockReturnValue({
      populate: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{
        _id: 'sch1',
        employee: { _id: 'e1', name: '王小明' },
        state: 'pending_confirmation',
        employeeResponse: 'confirmed',
        date: new Date('2026-07-01'),
      }]),
    });

    it('publishes and reports the weeks that cannot be judged yet', async () => {
      publishDocs();
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });
      mockAssertScheduleRuleCompliance.mockResolvedValueOnce({ ok: true, violations: [], pendingWeeks: [pending()] });

      const res = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('admin'))
        .send({ month: '2026-07' });

      expect(res.status).toBe(200);
      expect(res.body.updated).toBe(1);
      expect(res.body.pendingWeeks).toEqual([expect.objectContaining({ employee: 'e1', weekStart: '2026-06-29' })]);
      expect(mockShiftSchedule.updateMany).toHaveBeenCalled();
    });

    it('finalizes and reports the weeks that cannot be judged yet', async () => {
      publishDocs();
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });
      mockAssertScheduleRuleCompliance.mockResolvedValueOnce({ ok: true, violations: [], pendingWeeks: [pending()] });

      const res = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('admin'))
        .send({ month: '2026-07' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ finalized: 1, pendingWeeks: [expect.objectContaining({ weekStart: '2026-06-29' })] });
    });

    it('keeps the response bodies unchanged when nothing is pending', async () => {
      publishDocs();
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });

      const published = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('admin'))
        .send({ month: '2026-07' });
      const finalized = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('admin'))
        .send({ month: '2026-07' });

      expect(published.body).not.toHaveProperty('pendingWeeks');
      expect(finalized.body).toEqual({ finalized: 1 });
    });

    // 客戶要求變更：違規原本擋發布（400），現在照樣發布，違規與待判斷週別一起隨 200 回報
    it('publishes despite a violation and returns the violation together with the pending weeks', async () => {
      publishDocs();
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(Object.assign(new Error('排班規範檢核未通過'), {
        status: 400,
        violations: [{ rule: 'continuous-work-days', employee: 'e1', startDate: '2026-07-01', message: '不得連續7日未安排休/例' }],
        pendingWeeks: [pending()],
      }));

      const res = await request(app)
        .post('/api/schedules/publish')
        .set('Authorization', buildAuthHeader('admin'))
        .send({ month: '2026-07' });

      expect(res.status).toBe(200);
      expect(res.body.updated).toBe(1);
      expect(res.body.violations).toEqual([expect.objectContaining({
        rule: 'continuous-work-days',
        employee: 'e1',
        date: '2026-07-01',
        employeeName: '王小明',
        message: '不得連續7日未安排休/例',
      })]);
      expect(res.body.pendingWeeks).toEqual([expect.objectContaining({ weekStart: '2026-06-29' })]);
      expect(mockShiftSchedule.updateMany).toHaveBeenCalledWith(
        { _id: { $in: ['sch1'] } },
        { $set: expect.objectContaining({ state: 'pending_confirmation' }) },
      );
    });

    it('finalizes despite a violation and returns the violation together with the pending weeks', async () => {
      publishDocs();
      mockShiftSchedule.updateMany.mockResolvedValue({ modifiedCount: 1 });
      mockAssertScheduleRuleCompliance.mockRejectedValueOnce(Object.assign(new Error('排班規範檢核未通過'), {
        violations: [{ rule: 'weekly-one-regular-rest-one-rest-day', employee: 'e1', weekStart: '2026-07-13', message: '該週沒有例假' }],
        pendingWeeks: [pending()],
      }));

      const res = await request(app)
        .post('/api/schedules/publish/finalize')
        .set('Authorization', buildAuthHeader('admin'))
        .send({ month: '2026-07' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        finalized: 1,
        violations: [expect.objectContaining({ employee: 'e1', date: '2026-07-13', weekStart: '2026-07-13', message: '該週沒有例假' })],
        pendingWeeks: [expect.objectContaining({ weekStart: '2026-06-29' })],
      });
      expect(mockShiftSchedule.updateMany).toHaveBeenCalledWith(
        { _id: { $in: ['sch1'] } },
        { $set: { state: 'finalized', needsReconfirm: false } },
      );
    });
  });

  describe('schedule import', () => {
    it('returns the pending weeks on preview and on commit, and never blocks the import with them', async () => {
      prepareImport([employeeRow()]);
      mockAssertScheduleRuleCompliance.mockResolvedValue({ ok: true, violations: [], pendingWeeks: [pending()] });
      const file = await buildWorkbookFile(['A001'], 31);

      const preview = await importRequest(file, 'preview');
      expect(preview.status).toBe(200);
      expect(preview.body.pendingWeeks).toEqual([expect.objectContaining({ employee: 'e1', weekStart: '2026-06-29' })]);
      expect(preview.body.violations).toEqual([]);
      expect(preview.body.warnings).toEqual([]);
      expect(mockShiftSchedule.bulkWrite).not.toHaveBeenCalled();

      const committed = await importRequest(file, 'commit');
      expect(committed.status).toBe(201);
      expect(committed.body.imported).toBe(31);
      expect(committed.body.pendingWeeks).toEqual([expect.objectContaining({ weekStart: '2026-06-29' })]);
      // 檢核的是整個月，每週一例一休要檢核
      expect(mockAssertScheduleRuleCompliance.mock.calls.map(([args]) => args.strictWeeklyRest)).toEqual([true, true]);
    });

    it('returns the pending weeks together with violations', async () => {
      prepareImport([employeeRow()]);
      const violation = { rule: 'continuous-work-days', employee: 'e1', message: '不得連續7日未安排休/例' };
      mockAssertScheduleRuleCompliance.mockRejectedValue(Object.assign(new Error('排班規範檢核未通過'), {
        violations: [violation],
        pendingWeeks: [pending()],
      }));

      const preview = await importRequest(await buildWorkbookFile(['A001'], 31), 'preview');

      expect(preview.status).toBe(200);
      expect(preview.body.violations).toEqual([violation]);
      expect(preview.body.pendingWeeks).toEqual([expect.objectContaining({ weekStart: '2026-06-29' })]);
    });

    it('adds no pendingWeeks key when there is nothing to judge later', async () => {
      prepareImport([employeeRow()]);

      const preview = await importRequest(await buildWorkbookFile(['A001'], 31), 'preview');
      const committed = await importRequest(await buildWorkbookFile(['A001'], 31), 'commit');

      expect(preview.body).not.toHaveProperty('pendingWeeks');
      expect(committed.body).not.toHaveProperty('pendingWeeks');
    });

    it('says so when the file has fewer day columns than the month and the weekly check is therefore skipped', async () => {
      prepareImport([employeeRow()]);

      const partial = await importRequest(await buildWorkbookFile(['A001'], 28), 'preview');
      const whole = await importRequest(await buildWorkbookFile(['A001'], 31), 'preview');

      expect(partial.status).toBe(200);
      expect(partial.body.warnings).toEqual([
        expect.objectContaining({
          row: null,
          message: '此檔案只有 28 天的日期欄位（2026-07 共 31 天），未檢核每週一例一休；請補齊整月日期欄位後再匯入，才能完整檢核',
        }),
      ]);
      expect(whole.body.warnings).toEqual([]);
      expect(mockAssertScheduleRuleCompliance.mock.calls.map(([args]) => args.strictWeeklyRest)).toEqual([false, true]);
    });

    it('lists part-time employees of the file as exempt but still hands every candidate to the rule check', async () => {
      prepareImport([
        employeeRow({ _id: 'e1', employeeId: 'A001', name: '王小明', partTime: true }),
        employeeRow({ _id: 'e2', employeeId: 'A002', name: '李大華', partTime: false }),
        employeeRow({ _id: 'e3', employeeId: 'A003', name: '舊資料' }),
      ]);

      const preview = await importRequest(await buildWorkbookFile(['A001', 'A002', 'A003'], 31), 'preview');

      expect(preview.status).toBe(200);
      expect(preview.body.ruleExemptEmployees).toEqual([{ employeeId: 'A001', name: '王小明' }]);
      // 免檢核由檢核服務統一處理（單一出口），控制器不先濾掉
      const args = mockAssertScheduleRuleCompliance.mock.calls[0][0];
      expect([...new Set(args.candidateSchedules.map((item) => item.employee))]).toEqual(['e1', 'e2', 'e3']);
    });

    it('reports an empty exempt list when nobody in the file is part-time', async () => {
      prepareImport([employeeRow()]);

      const preview = await importRequest(await buildWorkbookFile(['A001'], 31), 'preview');

      expect(preview.body.ruleExemptEmployees).toEqual([]);
    });

    it('still blocks a part-time employee’s file on data errors such as an unknown shift code', async () => {
      prepareImport([employeeRow({ partTime: true })]);

      const preview = await importRequest(await buildWorkbookFile(['A001'], 31, 'ZZ'), 'preview');

      expect(preview.status).toBe(422);
      expect(preview.body.errors.length).toBeGreaterThan(0);
      expect(preview.body.ruleExemptEmployees).toEqual([{ employeeId: 'A001', name: '王小明' }]);
      expect(mockAssertScheduleRuleCompliance).not.toHaveBeenCalled();
    });
  });
});
