// backend/controllers/employeeController.js
import Employee from '../models/Employee.js'   // ← 對齊你新的 model 檔名
import ShiftSchedule from '../models/ShiftSchedule.js'
import ApprovalRequest from '../models/approval_request.js'
import ApprovalWorkflow from '../models/approval_workflow.js'
import mongoose from 'mongoose'
import { leaveDaysFromCalendar, loadApprovedLeaveCalendar } from '../services/approvedLeaveCalendarService.js'
import { eligibleEmployeeFilter, isEligibleApprover } from '../services/approverEligibility.js'
import { normalizeSignTag, normalizeSignTags } from '../utils/signTags.js'
import { presentAnnualLeave, readAnnualLeaveHours } from '../utils/annualLeaveHours.js'
import { daysToHours, hoursToDays } from '../utils/leaveHours.js'
import { parseHolidayRegime } from '../services/holidayCalendarRules.js'
import { buildScheduleViewEmployeeFilter, getScheduleAccessSummaryForRequest } from '../services/scheduleAccessService.js'
import { loadNewEmployeeAutoOvertimeDefault } from '../services/payrollPolicyService.js'
import { sendSafeError } from '../utils/requestSecurity.js'
import { checkMinimumWageCompliance } from '../config/salaryConfig.js'
import {
  deleteEmployeePhoto,
  isManagedEmployeePhotoPath,
  normalizeStoredPhotoPath,
  readEmployeePhoto,
  statEmployeePhoto,
} from '../services/employeePhotoStorage.js'
import {
  employeePhotoThumbnailEtag,
  loadSharp,
  parseThumbnailSize,
  readEmployeePhotoThumbnail,
} from '../services/employeePhotoThumbnail.js'

/* ───────────────────────────── 小工具：型別轉換 ───────────────────────────── */
const isDefined = (v) => v !== undefined
const toDate = (v) => {
  if (v === '' || v === null || v === undefined) return undefined
  const d = new Date(v)
  return isNaN(d.getTime()) ? undefined : d
}
const toNum = (v) => {
  if (v === '' || v === null || v === undefined) return undefined
  const n = Number(v)
  return Number.isNaN(n) ? undefined : n
}
// 可以留空的金額（勞保費自付額）：空白、null、不是數字都視為「自動計算」（null），負數當 0
const toOptionalFee = (value) => {
  const number = toNum(value)
  return number === undefined ? null : Math.max(Math.round(number), 0)
}
// 加班補休總時數的輸入：有送 overtimeCompHours 就用（小時）；只送舊的積假（accumulatedLeave，天）就乘 8；都沒有回 undefined
const readOvertimeCompInput = (annualLeave) => {
  const hours = toNum(annualLeave?.overtimeCompHours)
  if (hours !== undefined) return Math.max(hours, 0)
  const days = toNum(annualLeave?.accumulatedLeave)
  if (days !== undefined) return Math.max(Math.round(days * 8 * 100) / 100, 0)
  return undefined
}
// 特休欄位（totalHours / usedHours）的輸入：有送時數就用時數；只送舊的天數欄位（舊版畫面）就乘 8 換成小時，不做任何猜測
const ANNUAL_LEAVE_UNIT_SOURCES = ['migrated-days', 'migrated-hours', 'entered']
// 同上，但不是數字（空白、亂打）就當作沒送（用在只拿來比對的 usedHoursBase）
const readAnnualLeaveHoursOptional = (annualLeave, hoursKey, daysKey) => {
  const hours = toNum(annualLeave?.[hoursKey])
  if (hours !== undefined) return hours
  const days = toNum(annualLeave?.[daysKey])
  return days === undefined ? undefined : daysToHours(days)
}
const readAnnualLeaveHoursInput = (annualLeave, hoursKey, daysKey) => {
  if (!annualLeave || typeof annualLeave !== 'object') return undefined
  if (annualLeave[hoursKey] !== undefined) return toNum(annualLeave[hoursKey]) ?? 0
  if (annualLeave[daysKey] !== undefined) return daysToHours(toNum(annualLeave[daysKey]) ?? 0)
  return undefined
}
const toArray = (v) => {
  if (v === undefined) return undefined
  if (Array.isArray(v)) return v
  if (v === '' || v === null) return []
  return [v]
}
const toStr = (v) => (v === '' || v === null || v === undefined ? '' : String(v))
// multipart 表單送來的布林值是字串；Boolean('false') 會是 true，所以字串要自己判讀
const FALSE_STRINGS = new Set(['', 'false', '0', 'off', 'no', 'null', 'undefined'])
const toBool = (v) => (typeof v === 'string' ? !FALSE_STRINGS.has(v.trim().toLowerCase()) : Boolean(v))
const isBlankPassword = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '')
const firstOr = (arr, fallback) => (Array.isArray(arr) && arr.length ? arr[0] : fallback)
// 帳號、員工編號：去掉前後空白（登入時帳號會先去空白，存進去的值帶空白就永遠登入不了）
const trimText = (v) => (typeof v === 'string' ? v.trim() : v)
// Email：去空白並轉小寫（批量匯入用小寫比對既有員工；大小寫不同會被當成另一個人再建一筆）
const normalizeEmailInput = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v)

const normalizeSalaryItemAmounts = (map = {}, salaryItems = []) => {
  const selected = (Array.isArray(salaryItems) ? salaryItems : [salaryItems])
    .map(toStr)
    .filter(Boolean)
  const source = map && typeof map === 'object' ? map : {}
  return selected.reduce((acc, key) => {
    const num = toNum(source[key])
    acc[key] = num ?? 0
    return acc
  }, {})
}

// 專用於 enum 欄位的值檢查
function sanitizeEnum(value, allowed) {
  if (value === '' || value === null || value === undefined) return undefined
  return allowed.includes(value) ? value : undefined
}

function extractUploadUrl(item) {
  if (!item) return undefined
  if (typeof item === 'string') return item
  if (typeof item === 'object') {
    if (item.url) return item.url
    const response = item.response
    if (typeof response === 'string') return response
    if (response && typeof response === 'object') {
      if (response.url) return response.url
      if (response.data && typeof response.data === 'object' && response.data.url) {
        return response.data.url
      }
    }
  }
  return undefined
}

function normalizeUploadList(list) {
  if (!Array.isArray(list)) {
    const single = extractUploadUrl(list)
    return single ? [single] : []
  }
  return list.map(extractUploadUrl).filter((url) => typeof url === 'string' && url)
}

const MARITAL_STATUSES = ['已婚', '未婚', '離婚', '喪偶']
const EMPLOYMENT_STATUSES = ['正職員工', '試用期員工', '離職員工', '留職停薪']
const BLOOD_TYPES = ['A', 'B', 'O', 'AB', 'HR']
const GRADUATION_STATUSES = ['畢業', '肄業']

/* 簽核設定：角色 R001~R007、層級 U001~U005（與前端 EmployeeManagement.vue 的選項一致） */
export const SIGN_ROLE_OPTIONS = Object.freeze([
  { id: 'R001', label: '填報' },
  { id: 'R002', label: '覆核' },
  { id: 'R003', label: '審核' },
  { id: 'R004', label: '核定' },
  { id: 'R005', label: '知會' },
  { id: 'R006', label: '財務覆核' },
  { id: 'R007', label: '人資覆核' },
])
export const SIGN_LEVEL_OPTIONS = Object.freeze([
  { id: 'U001', label: 'L1' },
  { id: 'U002', label: 'L2' },
  { id: 'U003', label: 'L3' },
  { id: 'U004', label: 'L4' },
  { id: 'U005', label: 'L5' },
])
const SIGN_ROLE_IDS = new Set(SIGN_ROLE_OPTIONS.map((option) => option.id))
const SIGN_LEVEL_IDS = new Set(SIGN_LEVEL_OPTIONS.map((option) => option.id))
const SIGN_ROLE_LABELS = new Map(SIGN_ROLE_OPTIONS.map((option) => [option.label, option.id]))
// 舊資料與匯入檔常寫成「覆核人員」「財務覆核人員」
SIGN_ROLE_OPTIONS.forEach((option) => SIGN_ROLE_LABELS.set(`${option.label}人員`, option.id))
const SIGN_LEVEL_LABELS = new Map(SIGN_LEVEL_OPTIONS.map((option) => [option.label, option.id]))
const MAX_SIGN_TAGS = 50
const MAX_SIGN_TAG_LENGTH = 50

// 回傳代碼（R001 / U001）、空字串（清空）、undefined（沒給）或 null（不認得）
function resolveSignCode(value, ids, labels) {
  if (value === undefined) return undefined
  if (value === null) return ''
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const text = String(value).normalize('NFKC').trim()
  if (!text) return ''
  const upper = text.toUpperCase()
  if (ids.has(upper)) return upper
  return labels.get(text) ?? labels.get(upper) ?? null
}
export const resolveSignRole = (value) => resolveSignCode(value, SIGN_ROLE_IDS, SIGN_ROLE_LABELS)
export const resolveSignLevel = (value) => resolveSignCode(value, SIGN_LEVEL_IDS, SIGN_LEVEL_LABELS)
const unknownToUndefined = (value) => (value === null ? undefined : value)

const describeInvalidValue = (value) => String(value).slice(0, 20)

/**
 * 檢查請求裡的簽核設定（角色／層級／標籤），不合格回傳中文錯誤訊息，合格回傳 null。
 * 角色與層級接受代碼或名稱（例如 R002 或「覆核」、U003 或 L3），空字串代表清空。
 */
export function validateSignSettings(body = {}) {
  if (isDefined(body.signRole) && resolveSignRole(body.signRole) === null) {
    return `簽核角色「${describeInvalidValue(body.signRole)}」不正確，請使用 R001～R007（填報、覆核、審核、核定、知會、財務覆核、人資覆核）`
  }
  if (isDefined(body.signLevel) && resolveSignLevel(body.signLevel) === null) {
    return `簽核層級「${describeInvalidValue(body.signLevel)}」不正確，請使用 U001～U005（L1～L5）`
  }
  if (isDefined(body.signTags)) {
    const list = toArray(body.signTags) ?? []
    const malformed = list.some(
      (item) => item !== null && item !== undefined && typeof item !== 'string' && typeof item !== 'number'
    )
    if (malformed) return '員工標籤格式不正確，請提供文字清單'
    const tags = normalizeSignTags(list)
    const tooLong = tags.find((tag) => tag.length > MAX_SIGN_TAG_LENGTH)
    if (tooLong) return `員工標籤「${tooLong.slice(0, 20)}…」太長，每個標籤最多 ${MAX_SIGN_TAG_LENGTH} 個字`
    if (tags.length > MAX_SIGN_TAGS) return `員工標籤最多 ${MAX_SIGN_TAGS} 個`
  }
  return null
}

// 假日制度（輪班／行政）：空白代表清除設定（改依「是否需要排班」決定），其他文字一律不接受
export function validateHolidayRegime(body = {}) {
  if (isDefined(body.holidayRegime) && parseHolidayRegime(body.holidayRegime) === undefined) {
    return '假日制度只能是「輪班」或「行政」'
  }
  return null
}

// 「自動計算加班費」（autoOvertimeCalc）與「需要排班」（requiresScheduling）：只接受布林值
// （舊版 multipart 表單送來的 'true'／'false' 字串也接受），其他值回 400，不會被當成 true 存進去
const PAYROLL_FLAG_FIELDS = { autoOvertimeCalc: '自動計算加班費', requiresScheduling: '需要排班' }
function parseStrictBoolean(value) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string' && ['true', 'false'].includes(value.trim().toLowerCase())) return value.trim().toLowerCase() === 'true'
  return undefined
}
export function validateEmployeeFlags(body = {}) {
  for (const [field, label] of Object.entries(PAYROLL_FLAG_FIELDS)) {
    if (isDefined(body[field]) && parseStrictBoolean(body[field]) === undefined) {
      return `「${label}」（${field}）只能是 true 或 false`
    }
  }
  return null
}

// 'roster' / 'office' 才寫入；空白（null）與不認得的值都不寫入
const holidayRegimeOrUndefined = (value) => {
  const regime = parseHolidayRegime(value)
  return regime === 'roster' || regime === 'office' ? regime : undefined
}

/* 把前端送來的 experiences/licenses/trainings 正規化成模型想要的形狀 */
function normalizeExperiences(list) {
  if (!Array.isArray(list)) return undefined
  return list.map((x = {}) => ({
    unit: x.unit ?? x.organization ?? '',
    title: x.title ?? '',
    start: toDate(x.start),
    end: toDate(x.end),
  }))
}
function normalizeLicenses(list) {
  if (!Array.isArray(list)) return undefined
  return list.map((x = {}) => {
    const fileList = normalizeUploadList(x.fileList ?? x.files ?? (x.file ? [x.file] : []))
    return {
      name: x.name ?? '',
      number: x.number ?? '',
      startDate: toDate(x.startDate ?? x.issueDate),
      endDate: toDate(x.endDate ?? x.expiryDate),
      // 前端 el-upload 習慣 fileList；model 以 alias 對應到 files
      fileList,
      file: extractUploadUrl(x.file) ?? firstOr(fileList, undefined), // 相容舊資料
    }
  })
}
function normalizeTrainings(list) {
  if (!Array.isArray(list)) return undefined
  return list.map((x = {}) => {
    const fileList = normalizeUploadList(x.fileList ?? x.files ?? (x.file ? [x.file] : []))
    return {
      course: x.course ?? x.name ?? '',
      courseNo: x.courseNo ?? x.code ?? '',
      date: toDate(x.date),
      fileList,
      category: toArray(x.category ?? x.categories) ?? [],
      score: toNum(x.score),
      file: extractUploadUrl(x.file) ?? firstOr(fileList, undefined), // 相容舊資料
    }
  })
}

/* 緊急聯絡人：四個欄位都存成文字；空白的一格仍佔位（第 1、2 位各自對應畫面的 emergency1 / emergency2） */
const toEmergencyContact = (c) => ({
  name: c?.name ?? '',
  relation: c?.relation ?? '',
  phone1: c?.phone1 ?? '',
  phone2: c?.phone2 ?? '',
})
const hasEmergencyContact = (c) => Boolean(c && (c.name || c.relation || c.phone1 || c.phone2))
// 陣列中間的洞補成空白聯絡人、尾端的空白聯絡人去掉（Mongoose 會把洞存成 null，或把後面的聯絡人往前擠）
function fillEmergencyContactGaps(list) {
  for (let index = 0; index < list.length; index += 1) {
    if (!list[index]) list[index] = toEmergencyContact()
  }
  while (list.length && !hasEmergencyContact(list[list.length - 1])) list.pop()
  return list
}

/* 依前端欄位建 Employee doc（建立用：盡量完整帶入）
   options.autoOvertimeCalcDefault：沒有送 autoOvertimeCalc 時用的值（薪資設定的「新進員工自動計算加班費」，由呼叫端讀好帶入）；
   沒帶就交給資料模型的預設值 */
export function buildEmployeeDoc(body = {}, { autoOvertimeCalcDefault } = {}) {
  const supervisor = body.supervisor === '' ? undefined : body.supervisor
  const autoOvertimeCalc = parseStrictBoolean(body.autoOvertimeCalc)

  // 聯絡人陣列：直接傳 emergencyContacts 也接受；畫面送的 emergency1 / emergency2 是使用者實際填的那兩位，
  // 兩種都送時以 emergency1 / emergency2 為準（各自對應第 1、2 位），和修改（buildEmployeePatch）同一套規則。
  // 只填第二位時第一位留空白佔位：以前陣列中間留洞，存檔後第二位聯絡人變成第一位
  const emergencyContacts = Array.isArray(body.emergencyContacts) ? body.emergencyContacts.map(toEmergencyContact) : []
  ;[body.emergency1, body.emergency2].forEach((contact, index) => {
    if (!contact || typeof contact !== 'object') return
    if (hasEmergencyContact(contact) || index < emergencyContacts.length) emergencyContacts[index] = toEmergencyContact(contact)
  })
  fillEmergencyContactGaps(emergencyContacts)

  const salaryItems = toArray(body.salaryItems) ?? []

  return {
    /* 帳號/權限/簽核 */
    username: trimText(body.username),
    // 新增時就選了「停用帳號」也要存（以前只有修改時才寫入，新增一律是啟用）
    accountEnabled: isDefined(body.accountEnabled) ? toBool(body.accountEnabled) : undefined,
    permissionGrade: body.permissionGrade,
    role: body.role,                     // employee/supervisor/admin
    signRole: unknownToUndefined(resolveSignRole(body.signRole)),
    signTags: normalizeSignTags(toArray(body.signTags)),
    signLevel: unknownToUndefined(resolveSignLevel(body.signLevel)),

    /* 基本資料 */
    employeeNo: trimText(body.employeeNo ?? body.employeeId), // alias → employeeId
    name: trimText(body.name),
    photo: body.photo ?? firstOr(body.photoList, undefined),
    gender: body.gender,                 // 'M' | 'F' | 'O'
    idNumber: body.idNumber,
    birthday: toDate(body.birthday),
    // schema 的欄位是 birthPlace（大寫 P）；以前寫成 birthplace，新增時出生地沒有存進去
    birthPlace: body.birthplace ?? body.birthPlace,
    bloodType: sanitizeEnum(body.bloodType, BLOOD_TYPES),           // A/B/O/AB/HR
    languages: toArray(body.languages) ?? [],
    disabilityLevel: body.disabilityLevel,
    identityCategory: toArray(body.identityCategory) ?? [], // C07 多選
    maritalStatus: sanitizeEnum(body.maritalStatus, MARITAL_STATUSES),
    dependents: toNum(body.dependents) ?? 0,

    /* 聯絡方式 */
    email: normalizeEmailInput(body.email),
    phone: body.phone,                   // alias → mobile
    landline: body.landline,
    householdAddress: body.householdAddress,
    contactAddress: body.contactAddress,
    lineId: body.lineId,

    /* 組織/部門/職稱 */
    organization: body.organization,
    department: body.department === '' ? undefined : body.department,
    subDepartment: body.subDepartment === '' ? undefined : body.subDepartment,
    supervisor,
    title: body.title,
    practiceTitle: body.practiceTitle,
    isPartTime: toBool(body.isPartTime),
    isClocking: toBool(body.isClocking),
    // 假日制度：沒填就不存，實際適用的制度依「是否需要排班」推算（resolveHolidayRegime）
    holidayRegime: isDefined(body.holidayRegime) ? holidayRegimeOrUndefined(body.holidayRegime) : undefined,
    isIndigenous: isDefined(body.isIndigenous) ? toBool(body.isIndigenous) : undefined,
    // 需要排班：沒送就用資料模型的預設值（需要）；以前這個欄位完全沒有寫入路徑，畫面的開關存不進去
    requiresScheduling: parseStrictBoolean(body.requiresScheduling),

    /* 人員狀態與試用 */
    employmentStatus: sanitizeEnum(body.employmentStatus ?? body.status, EMPLOYMENT_STATUSES),        // alias → status
    probationDays: toNum(body.probationDays) ?? 0,

    /* 體檢 */
    medicalCheck: {
      height: toNum(body.height),
      weight: toNum(body.weight),
      bloodType: sanitizeEnum(body.medicalBloodType, BLOOD_TYPES),
    },

    /* 學歷(C08) */
    education: {
      level: body.educationLevel,
      school: body.schoolName,
      major: body.major,
      status: sanitizeEnum(body.graduationStatus, GRADUATION_STATUSES),
      graduationYear: toNum(body.graduationYear),
    },

    /* 役別 */
    militaryService: {
      serviceType: body.serviceType,
      branch: body.militaryBranch,
      rank: body.militaryRank,
      dischargeYear: toNum(body.dischargeYear),
    },

    /* 聯絡人 */
    emergencyContacts,

    /* 關鍵字 */
    keywords: body.keywords,

    /* 經歷 / 證照 / 訓練 */
    experiences: normalizeExperiences(body.experiences) ?? [],
    licenses: normalizeLicenses(body.licenses) ?? [],
    trainings: normalizeTrainings(body.trainings) ?? [],

    /* 任職日期群：巢狀欄位的 alias 在這一層不會生效，一律寫 schema 真正的欄位名
       （以前寫 appointDate / reAppointDate / reDismissDate，新增時起聘、再任起聘、再任解聘日期都沒有存進去） */
    appointment: {
      hireDate: toDate(body.hireDate),
      startDate: toDate(body.appointDate),
      resignationDate: toDate(body.resignDate),
      dismissalDate: toDate(body.dismissDate),
      rehireStartDate: toDate(body.reAppointDate),
      rehireEndDate: toDate(body.reDismissDate),
      remark: body.employmentNote,
    },

    /* 薪資 */
    salaryType: body.salaryType,
    salaryAmount: toNum(body.salaryAmount) ?? 0,
    // 自動計算加班費：有送就照送的值；沒送用薪資設定的新進員工預設值（autoOvertimeCalcDefault）
    autoOvertimeCalc: autoOvertimeCalc ?? (typeof autoOvertimeCalcDefault === 'boolean' ? autoOvertimeCalcDefault : undefined),
    laborPensionSelf: toNum(body.laborPensionSelf) ?? 0,
    employeeAdvance: toNum(body.employeeAdvance) ?? 0,
    salaryAccountA: {
      bank: body?.salaryAccountA?.bank ?? '',
      acct: body?.salaryAccountA?.acct ?? '',
    },
    salaryAccountB: {
      bank: body?.salaryAccountB?.bank ?? '',
      acct: body?.salaryAccountB?.acct ?? '',
    },
    salaryItems,
    salaryItemAmounts: normalizeSalaryItemAmounts(body.salaryItemAmounts, salaryItems),
    monthlySalaryAdjustments: {
      healthInsuranceFee: toNum(body?.monthlySalaryAdjustments?.healthInsuranceFee) ?? 0,
      laborInsuranceFee: toOptionalFee(body?.monthlySalaryAdjustments?.laborInsuranceFee),
      debtGarnishment: toNum(body?.monthlySalaryAdjustments?.debtGarnishment) ?? 0,
      otherDeductions: toNum(body?.monthlySalaryAdjustments?.otherDeductions) ?? 0,
      performanceBonus: toNum(body?.monthlySalaryAdjustments?.performanceBonus) ?? 0,
      otherBonuses: toNum(body?.monthlySalaryAdjustments?.otherBonuses) ?? 0,
      notes: body?.monthlySalaryAdjustments?.notes ?? '',
    },

    /* 勞健保投保資訊 */
    laborInsuredSalary: toNum(body.laborInsuredSalary) ?? 0,
    pensionInsuredSalary: toNum(body.pensionInsuredSalary) ?? 0,
    healthInsuredSalary: toNum(body.healthInsuredSalary) ?? 0,
    dependentCount: toNum(body.dependentCount) ?? 0,

    /* 特休管理 (Annual Leave) */
    annualLeave: {
      // 特休以小時儲存；舊版畫面送來的天數（totalDays / usedDays）直接乘 8 換成小時
      totalHours: readAnnualLeaveHoursInput(body?.annualLeave, 'totalHours', 'totalDays') ?? 0,
      usedHours: readAnnualLeaveHoursInput(body?.annualLeave, 'usedHours', 'usedDays') ?? 0,
      unitSource: ANNUAL_LEAVE_UNIT_SOURCES.includes(body?.annualLeave?.unitSource) ? body.annualLeave.unitSource : 'entered',
      year: toNum(body?.annualLeave?.year) ?? new Date().getFullYear(),
      expiryDate: toDate(body?.annualLeave?.expiryDate),
      accumulatedLeave: toNum(body?.annualLeave?.accumulatedLeave) ?? 0,
      compensatoryHours: toNum(body?.annualLeave?.compensatoryHours) ?? 0,
      // 加班補休（小時）；只送舊的積假（天）時乘 8
      overtimeCompHours: readOvertimeCompInput(body?.annualLeave) ?? 0,
      overtimeCompUsedHours: Math.max(toNum(body?.annualLeave?.overtimeCompUsedHours) ?? 0, 0),
      notes: body?.annualLeave?.notes ?? '',
    },
  }
}

/* 產生 $set / $unset 用於部份更新（不會覆蓋未提供欄位） */
export function buildEmployeePatch(body = {}, existing = null) {
  const $set = {}
  const $unset = {}
  const $inc = {} // 只有特休已使用時數的差額更正會用到（見下方 annualLeave.usedHours）；沒有時不回傳

  const put = (k, v) => { if (isDefined(v)) $set[k] = v }
  const un = (k) => { $unset[k] = 1 }
  // 日期、數字、單選欄位：編輯畫面清空後送來的是 null（日期選擇器）或空字串 → 清除原本的值；
  // 有值就寫入；讀不懂的值（convert 回傳 undefined）和沒送的欄位都不動。
  // 以前清空的欄位直接被略過：畫面顯示儲存成功，但離職日期、生日等還留在資料庫，重新開啟又跑出來。
  const putOrClear = (k, raw, convert) => {
    if (!isDefined(raw)) return
    if (raw === '' || raw === null) un(k)
    else put(k, convert(raw))
  }

  // supervisor 特例：空字串或 null（編輯表單清除主管）→ unset
  if (isDefined(body.supervisor)) {
    if (body.supervisor === '' || body.supervisor === null) un('supervisor')
    else put('supervisor', body.supervisor)
  }

  // 帳號/權限/簽核
  // 帳號空白不寫入（沒有帳號的舊資料存檔時不會被寫成空字串；帳號不能在這裡清掉）
  if (trimText(body.username) !== '') put('username', trimText(body.username))
  if (isDefined(body.accountEnabled)) put('accountEnabled', toBool(body.accountEnabled))
  put('permissionGrade', body.permissionGrade)
  put('role', body.role)
  // 不認得的代碼由 controller 先擋下（validateSignSettings），這裡遇到就不寫入
  put('signRole', unknownToUndefined(resolveSignRole(body.signRole)))
  if (isDefined(body.signTags)) put('signTags', normalizeSignTags(toArray(body.signTags)))
  put('signLevel', unknownToUndefined(resolveSignLevel(body.signLevel)))

  // 基本資料
  put('employeeId', trimText(body.employeeNo ?? body.employeeId))
  put('name', trimText(body.name))
  put('photo', body.photo ?? firstOr(body.photoList, undefined))
  put('gender', body.gender)
  put('idNumber', body.idNumber)
  putOrClear('birthDate', body.birthday, toDate)
  put('birthPlace', body.birthplace)
  putOrClear('bloodType', body.bloodType, (value) => sanitizeEnum(value, BLOOD_TYPES))
  if (isDefined(body.languages)) put('languages', toArray(body.languages) ?? [])
  put('disabilityLevel', body.disabilityLevel)
  if (isDefined(body.identityCategory)) put('identityCategory', toArray(body.identityCategory) ?? [])
  putOrClear('maritalStatus', body.maritalStatus, (value) => sanitizeEnum(value, MARITAL_STATUSES))
  if (isDefined(body.dependents)) put('dependents', toNum(body.dependents))

  // 聯絡
  put('email', normalizeEmailInput(body.email))
  put('mobile', body.phone) // alias
  put('landline', body.landline)
  put('householdAddress', body.householdAddress)
  put('contactAddress', body.contactAddress)
  put('lineId', body.lineId)

  // 組織/職稱
  put('organization', body.organization)
  if (isDefined(body.department)) {
    if (body.department === '') un('department')
    else put('department', body.department)
  }
  if (isDefined(body.subDepartment)) {
    if (body.subDepartment === '') un('subDepartment')
    else put('subDepartment', body.subDepartment)
  }
  put('title', body.title)
  put('practiceTitle', body.practiceTitle)
  if (isDefined(body.isPartTime)) put('partTime', toBool(body.isPartTime))
  if (isDefined(body.isClocking)) put('needClockIn', toBool(body.isClocking))
  // 假日制度：空白（null）代表清除設定，改回依「是否需要排班」推算；不認得的值由 controller 先擋下（validateHolidayRegime）
  if (isDefined(body.holidayRegime)) {
    const regime = parseHolidayRegime(body.holidayRegime)
    if (regime === null) un('holidayRegime')
    else put('holidayRegime', holidayRegimeOrUndefined(body.holidayRegime))
  }
  if (isDefined(body.isIndigenous)) put('isIndigenous', toBool(body.isIndigenous))
  // 需要排班、自動計算加班費：有送才寫（不合格的值由 controller 先擋下，validateEmployeeFlags）
  put('requiresScheduling', parseStrictBoolean(body.requiresScheduling))
  put('autoOvertimeCalc', parseStrictBoolean(body.autoOvertimeCalc))

  // 狀態/試用
  put('status', sanitizeEnum(body.employmentStatus ?? body.status, EMPLOYMENT_STATUSES))
  if (isDefined(body.probationDays)) put('probationDays', toNum(body.probationDays))

  // 體檢
  putOrClear('medicalCheck.height', body.height, toNum)
  putOrClear('medicalCheck.weight', body.weight, toNum)
  putOrClear('medicalCheck.bloodType', body.medicalBloodType, (value) => sanitizeEnum(value, BLOOD_TYPES))

  // 學歷
  if (isDefined(body.educationLevel)) put('education.level', body.educationLevel)
  if (isDefined(body.schoolName)) put('education.school', body.schoolName)
  if (isDefined(body.major)) put('education.major', body.major)
  if (isDefined(body.graduationStatus)) {
    if (body.graduationStatus === '' || body.graduationStatus === null) {
      un('education.status')
    } else {
      const sanitizedStatus = sanitizeEnum(body.graduationStatus, GRADUATION_STATUSES)
      if (isDefined(sanitizedStatus)) put('education.status', sanitizedStatus)
    }
  }
  putOrClear('education.graduationYear', body.graduationYear, toNum)

  // 役別
  if (isDefined(body.serviceType)) put('militaryService.serviceType', body.serviceType)
  if (isDefined(body.militaryBranch)) put('militaryService.branch', body.militaryBranch)
  if (isDefined(body.militaryRank)) put('militaryService.rank', body.militaryRank)
  putOrClear('militaryService.dischargeYear', body.dischargeYear, toNum)

  // 聯絡人：若傳 emergencyContacts/1/2 任一，就重建整個陣列
  if (
    isDefined(body.emergencyContacts) ||
    isDefined(body.emergency1) ||
    isDefined(body.emergency2)
  ) {
    // 子文件（Mongoose）先轉成純物件：直接展開拿到的是內部欄位，讀不到姓名、電話
    const ec = Array.isArray(existing?.emergencyContacts)
      ? existing.emergencyContacts.map((x) => (typeof x?.toObject === 'function' ? x.toObject() : { ...x }))
      : []

    // 有送 emergencyContacts 陣列就以它為底（整個取代），否則以原本存的為底；
    // 再套上 emergency1 / emergency2（畫面實際編輯的兩位）。以前有陣列時 emergency1 / emergency2 完全被忽略：
    // 畫面把讀到的整筆資料原樣送回來時，剛改的緊急聯絡人被舊陣列蓋掉，卻顯示儲存成功
    const base = Array.isArray(body.emergencyContacts) ? body.emergencyContacts.map(toEmergencyContact) : ec
    // 沒有送的子欄位沿用原本的值（批量匯入的更新模式只帶有填的儲存格；編輯畫面四個欄位都會送，空字串＝清空）
    const mergeContact = (incoming, current) => ({
      name: incoming?.name ?? current?.name ?? '',
      relation: incoming?.relation ?? current?.relation ?? '',
      phone1: incoming?.phone1 ?? current?.phone1 ?? '',
      phone2: incoming?.phone2 ?? current?.phone2 ?? '',
    })
    if (isDefined(body.emergency1)) base[0] = mergeContact(body.emergency1, base[0])
    if (isDefined(body.emergency2)) base[1] = mergeContact(body.emergency2, base[1])
    $set.emergencyContacts = fillEmergencyContactGaps(base)
  }

  // 關鍵字
  if (isDefined(body.keywords)) put('keywords', body.keywords)

  // 經歷/證照/訓練：前端通常整包送
  if (isDefined(body.experiences)) put('experiences', normalizeExperiences(body.experiences) ?? [])
  if (isDefined(body.licenses)) put('licenses', normalizeLicenses(body.licenses) ?? [])
  if (isDefined(body.trainings)) put('trainings', normalizeTrainings(body.trainings) ?? [])

  // 任職日期群
  putOrClear('appointment.hireDate', body.hireDate, toDate)
  putOrClear('appointment.startDate', body.appointDate, toDate)
  putOrClear('appointment.resignationDate', body.resignDate, toDate)
  putOrClear('appointment.dismissalDate', body.dismissDate, toDate)
  putOrClear('appointment.rehireStartDate', body.reAppointDate, toDate)
  putOrClear('appointment.rehireEndDate', body.reDismissDate, toDate)
  if (isDefined(body.employmentNote)) put('appointment.remark', body.employmentNote)

  // 薪資
  if (isDefined(body.salaryType)) put('salaryType', body.salaryType)
  if (isDefined(body.salaryAmount)) put('salaryAmount', toNum(body.salaryAmount))
  if (isDefined(body.laborPensionSelf)) put('laborPensionSelf', toNum(body.laborPensionSelf))
  if (isDefined(body.employeeAdvance)) put('employeeAdvance', toNum(body.employeeAdvance))
  if (isDefined(body.salaryAccountA?.bank)) put('salaryAccountA.bank', body.salaryAccountA.bank)
  if (isDefined(body.salaryAccountA?.acct)) put('salaryAccountA.acct', body.salaryAccountA.acct)
  if (isDefined(body.salaryAccountB?.bank)) put('salaryAccountB.bank', body.salaryAccountB.bank)
  if (isDefined(body.salaryAccountB?.acct)) put('salaryAccountB.acct', body.salaryAccountB.acct)
  if (isDefined(body.salaryItems)) {
    const salaryItems = toArray(body.salaryItems) ?? []
    put('salaryItems', salaryItems)
    // 只送項目清單、沒有送金額（批量匯入的更新模式）：仍在清單裡的項目沿用原本的金額，
    // 不然每個津貼都會被寫成 0，下個月的薪資就少了這些固定津貼
    const amounts = isDefined(body.salaryItemAmounts) ? body.salaryItemAmounts : existing?.salaryItemAmounts
    put('salaryItemAmounts', normalizeSalaryItemAmounts(amounts, salaryItems))
  } else if (isDefined(body.salaryItemAmounts)) {
    const existingItems = existing?.salaryItems ?? []
    put('salaryItemAmounts', normalizeSalaryItemAmounts(body.salaryItemAmounts, existingItems))
  }
  if (isDefined(body.monthlySalaryAdjustments)) {
    const m = body.monthlySalaryAdjustments || {}
    put('monthlySalaryAdjustments.healthInsuranceFee', toNum(m.healthInsuranceFee) ?? 0)
    // 沒送這個欄位（舊版畫面）就不動；送空白／null 代表改回自動計算
    if (Object.prototype.hasOwnProperty.call(m, 'laborInsuranceFee')) {
      put('monthlySalaryAdjustments.laborInsuranceFee', toOptionalFee(m.laborInsuranceFee))
    }
    put('monthlySalaryAdjustments.debtGarnishment', toNum(m.debtGarnishment) ?? 0)
    put('monthlySalaryAdjustments.otherDeductions', toNum(m.otherDeductions) ?? 0)
    put('monthlySalaryAdjustments.performanceBonus', toNum(m.performanceBonus) ?? 0)
    put('monthlySalaryAdjustments.otherBonuses', toNum(m.otherBonuses) ?? 0)
    if (isDefined(m.notes)) put('monthlySalaryAdjustments.notes', m.notes ?? '')
  }

  // 特休管理 (Annual Leave)：特休以小時儲存（totalHours / usedHours）。
  // 舊版畫面只會送天數（totalDays / usedDays / usedDaysBase），直接乘 8 換成小時，不做任何猜測。
  if (isDefined(body.annualLeave)) {
    const al = body.annualLeave || {}
    const existingLeave = existing?.annualLeave
    const current = existingLeave ? readAnnualLeaveHours(existingLeave) : null
    const submittedTotal = readAnnualLeaveHoursInput(al, 'totalHours', 'totalDays')
    const submittedUsed = readAnnualLeaveHoursInput(al, 'usedHours', 'usedDays')
    if (submittedTotal !== undefined) put('annualLeave.totalHours', submittedTotal)
    // 資料還是舊格式（沒有時數欄位）：整組換成時數一起寫入，免得只寫一邊而漏掉另一邊
    if (current?.legacy) {
      if (submittedTotal === undefined) put('annualLeave.totalHours', current.totalHours)
      if (submittedUsed === undefined) put('annualLeave.usedHours', current.usedHours)
    }
    // 已使用時數會在簽核核准時被原子扣減（並記下 appliedApprovalRequestIds，這個欄位永遠不從編輯表單寫入）。
    // usedHours 的契約（編輯表單可以不送、整包送出、或附上開啟視窗當下的值 usedHoursBase）：
    // 1. 沒帶 usedHours：完全不碰，絕不 $set。
    // 2. usedHours 和目前存的相同：不寫入（剛好同時發生的扣減不會被舊值蓋回去）。
    // 3. usedHours 和目前存的不同，視為管理員的人工更正：
    //    - 沒帶 usedHoursBase，或目前存的值還是 usedHoursBase：直接 $set 成 usedHours。
    //    - 帶了 usedHoursBase，而且目前存的值已經不是 usedHoursBase（視窗開著的期間簽核核准又扣了時數）：
    //      只套用管理員自己改的差額，用 $inc 加上 (usedHours - usedHoursBase)，不會抹掉期間內的扣減；
    //      差額不會把已使用時數扣到小於 0（updateEmployee 在寫入後還會再補一次保險）。
    // usedHoursBase 只用來比對，不會寫進資料庫。
    if (submittedUsed !== undefined) {
      const storedUsedHours = current && !current.legacy ? current.usedHours : undefined
      const baseUsedHours = readAnnualLeaveHoursOptional(al, 'usedHoursBase', 'usedDaysBase')
      if (storedUsedHours === undefined || submittedUsed !== storedUsedHours) {
        if (storedUsedHours !== undefined && baseUsedHours !== undefined && baseUsedHours !== storedUsedHours) {
          const adjustment = Math.max(submittedUsed - baseUsedHours, -storedUsedHours)
          if (adjustment !== 0) $inc['annualLeave.usedHours'] = adjustment
        } else {
          put('annualLeave.usedHours', submittedUsed)
        }
      }
    }
    // 時數的來源：人資在系統內輸入、改過總時數，或勾選「確認」之後，就不再顯示「由舊資料推斷」的提醒
    if (ANNUAL_LEAVE_UNIT_SOURCES.includes(al.unitSource)) put('annualLeave.unitSource', al.unitSource)
    if (al.unitConfirmed === true || (submittedTotal !== undefined && current && submittedTotal !== current.totalHours)) {
      put('annualLeave.unitSource', 'entered')
    }
    if (isDefined(al.year)) put('annualLeave.year', toNum(al.year))
    putOrClear('annualLeave.expiryDate', al.expiryDate, toDate)
    if (isDefined(al.accumulatedLeave)) put('annualLeave.accumulatedLeave', toNum(al.accumulatedLeave) ?? 0)
    if (isDefined(al.compensatoryHours)) put('annualLeave.compensatoryHours', toNum(al.compensatoryHours) ?? 0)
    const overtimeCompHours = readOvertimeCompInput(al)
    if (overtimeCompHours !== undefined) put('annualLeave.overtimeCompHours', overtimeCompHours)
    if (isDefined(al.overtimeCompUsedHours)) put('annualLeave.overtimeCompUsedHours', Math.max(toNum(al.overtimeCompUsedHours) ?? 0, 0))
    if (isDefined(al.notes)) put('annualLeave.notes', al.notes ?? '')
  }

  // 勞健保投保資訊
  if (isDefined(body.laborInsuredSalary)) put('laborInsuredSalary', toNum(body.laborInsuredSalary))
  if (isDefined(body.pensionInsuredSalary)) put('pensionInsuredSalary', toNum(body.pensionInsuredSalary))
  if (isDefined(body.healthInsuredSalary)) put('healthInsuredSalary', toNum(body.healthInsuredSalary))
  if (isDefined(body.dependentCount)) put('dependentCount', toNum(body.dependentCount))

  return Object.keys($inc).length ? { $set, $unset, $inc } : { $set, $unset }
}

/* ─────────────────────────────── Controllers ─────────────────────────────── */

const SCHEDULE_VIEW_SELECT = '_id name employeeId photo title practiceTitle department subDepartment annualLeave supervisor role status requiresScheduling partTime'
const SUPERVISOR_VIEW_SELECT = '_id name employeeId photo title practiceTitle department subDepartment annualLeave supervisor role status requiresScheduling partTime organization appointment.hireDate'
const ADMIN_LIST_SELECT = '_id name employeeId username email mobile photo title practiceTitle department subDepartment organization supervisor role status annualLeave requiresScheduling partTime holidayRegime isIndigenous accountEnabled autoOvertimeCalc createdAt'
const EMPLOYEE_LIST_PAGE_SIZE = 20
const EMPLOYEE_LIST_MAX_PAGE_SIZE = 100
const EMPLOYEE_SEARCH_MAX_LENGTH = 100
const ACTIVE_EMPLOYMENT_STATUSES = ['正職員工', '試用期員工']

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const parsePositiveInteger = (value, fallback, maximum = Number.MAX_SAFE_INTEGER) => {
  const parsed = Number.parseInt(value, 10)
  if (!Number.isInteger(parsed) || parsed < 1) return fallback
  return Math.min(parsed, maximum)
}

const readSearchTerm = (value) => {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value !== 'string') return null
  const normalized = value.trim()
  return normalized.length <= EMPLOYEE_SEARCH_MAX_LENGTH ? normalized : null
}

const toEntityId = (value) => {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object' && value._id !== undefined && value._id !== value) {
    return toEntityId(value._id)
  }
  return typeof value.toString === 'function' ? value.toString() : String(value)
}

/**
 * 檢查要設定的直屬主管：必須是系統裡存在的員工、不能是本人（否則會自己簽自己），
 * 而且要是「可簽核」的人（K1：帳號啟用、不是離職／留職停薪）——否則員工送出需要主管簽核的申請時，那一關會永遠找不到人。
 * 空值（''、null）代表清除主管，一律放行。不合格回傳中文錯誤訊息，合格回傳 null。
 */
async function checkSupervisorAssignment(value, selfId) {
  if (value === undefined || value === null || value === '') return null
  const supervisorId = toEntityId(value)
  if (!/^[0-9a-fA-F]{24}$/.test(supervisorId)) return '直屬主管資料不正確，請重新選擇'
  if (selfId && toEntityId(selfId).toLowerCase() === supervisorId.toLowerCase()) {
    return '不能把自己設為直屬主管（會變成自己簽自己）'
  }
  if (await Employee.exists({ _id: supervisorId, ...eligibleEmployeeFilter() })) return null
  if (!(await Employee.exists({ _id: supervisorId }))) {
    return '找不到所選的直屬主管（可能已被刪除），請重新選擇'
  }
  return '所選的直屬主管已離職、停用或留職停薪，無法擔任簽核人，請重新選擇'
}

async function canReadEmployeeResource(req, employeeId) {
  const actorId = toEntityId(req.user?.id)
  const targetId = toEntityId(employeeId)
  if (!actorId || !targetId) return false
  if (req.user?.role === 'admin' || actorId === targetId) return true
  if (req.user?.role !== 'supervisor') return false
  return Boolean(await Employee.exists({ _id: targetId, supervisor: actorId }))
}

// 舊資料的照片可能存成完整網址（http://主機/upload/...），畫面送回來的是同一個檔案的 /upload 路徑：
// 這不是換了別人的檔案，不能被當成「照片必須直接上傳」擋下來
function isSameStoredPhoto(submittedPhoto, storedPhoto) {
  if (!storedPhoto || typeof submittedPhoto !== 'string') return false
  const stored = normalizeStoredPhotoPath(storedPhoto)
  return stored !== '' && stored === normalizeStoredPhotoPath(submittedPhoto)
}

async function deleteEmployeePhotoIfUnreferenced(photoPath, excludedEmployeeId) {
  // 舊資料可能存成完整網址（http://主機/upload/...）：以正規化後的 /upload 路徑判斷與刪除，
  // 引用檢查兩種寫法都要算，否則換照片或刪除員工後私有檔案會一直留在硬碟
  const normalized = normalizeStoredPhotoPath(photoPath)
  if (!normalized || !isManagedEmployeePhotoPath(normalized)) return
  const filter = { photo: photoPath === normalized ? normalized : { $in: [photoPath, normalized] } }
  if (excludedEmployeeId) filter._id = { $ne: excludedEmployeeId }
  if (await Employee.exists(filter)) return
  await deleteEmployeePhoto(normalized)
}

async function cleanupUnpersistedPhoto(req) {
  if (req.uploadedPhotoPath) await deleteEmployeePhoto(req.uploadedPhotoPath)
}

async function rejectWithPhotoCleanup(req, res, status, payload) {
  await cleanupUnpersistedPhoto(req).catch(() => {})
  return res.status(status).json(payload)
}

// 排班頁用的特休剩餘：時數為主，天數是 時數 / 8 的換算（資料還是舊的天數欄位時由 readAnnualLeaveHours 換算）
const resolveRemainingAnnualLeave = (annualLeave = {}) => {
  const remainingHours = Math.max(0, readAnnualLeaveHours(annualLeave).remainingHours)
  return { remainingDays: hoursToDays(remainingHours), remainingHours }
}

/**
 * 排班頁的員工名單範圍（view=schedule，非管理員）：條件由 scheduleAccessService 的 buildScheduleViewEmployeeFilter 決定，
 * 排班頁上方的「排班員工數」（GET /api/schedules/summary）用同一個條件，兩邊的人數才會一致。
 */
async function buildScheduleViewScope(req, actorId, actorRole, includeSelf) {
  const access = await getScheduleAccessSummaryForRequest(req)
  return buildScheduleViewEmployeeFilter(access, actorId, actorRole, includeSelf)
}

/** GET /api/employees?q=...&supervisor=...&organization=...&department=...&subDepartment=...&status=...&role=...&view=schedule */
export async function listEmployees(req, res) {
  try {
    const {
      q,
      supervisor,
      organization,
      department,
      subDepartment,
      status,
      role,
      view,
      page: pageRaw,
      pageSize: pageSizeRaw,
      month,
      search: searchRaw,
      jobType: jobTypeRaw,
      includeSelf,
    } = req.query
    const actorId = toEntityId(req.user?.id)
    const actorRole = req.user?.role
    if (!actorId) return res.status(401).json({ error: 'Invalid user' })
    const isScheduleView = view === 'schedule'
    const shouldIncludeSelf = includeSelf === true || includeSelf === 'true'
    const filter = {}
    const search = readSearchTerm(searchRaw ?? q)
    const jobType = readSearchTerm(jobTypeRaw)
    if (search === null || jobType === null) {
      return res.status(400).json({ error: 'Invalid search query' })
    }
    if (
      organization &&
      (typeof organization !== 'string' || organization.length > EMPLOYEE_SEARCH_MAX_LENGTH)
    ) {
      return res.status(400).json({ error: 'Invalid organization filter' })
    }

    const objectIdFilters = {
      ...(actorRole === 'admin' ? { supervisor } : {}),
      department,
      subDepartment,
    }
    const invalidObjectIdFilter = Object.entries(objectIdFilters)
      .find(([, value]) => value && !mongoose.isValidObjectId(value))
    if (invalidObjectIdFilter) {
      return res.status(400).json({ error: `Invalid ${invalidObjectIdFilter[0]} filter` })
    }
    if (role && role !== 'all' && !['employee', 'supervisor', 'admin'].includes(role)) {
      return res.status(400).json({ error: 'Invalid role filter' })
    }
    if (status && view !== 'schedule' && !EMPLOYMENT_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status filter' })
    }

    if (supervisor && actorRole === 'admin') filter.supervisor = supervisor
    if (organization) filter.organization = organization
    if (department) filter.department = department
    if (subDepartment) filter.subDepartment = subDepartment
    if (status && view !== 'schedule') filter.status = status
    if (role && role !== 'all') filter.role = role
    const andFilters = []
    if (isScheduleView && actorRole !== 'admin') {
      andFilters.push(await buildScheduleViewScope(req, actorId, actorRole, shouldIncludeSelf))
    } else if (actorRole === 'employee') {
      filter._id = actorId
    } else if (actorRole === 'supervisor') {
      andFilters.push({ $or: [{ _id: actorId }, { supervisor: actorId }] })
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i')
      andFilters.push({
        $or: [
          { name: rx },
          { employeeId: rx },
          { email: rx },
          { title: rx },
        ]
      })
    }
    if (jobType) {
      const rx = new RegExp(escapeRegex(jobType), 'i')
      andFilters.push({
        $or: [
          { practiceTitle: rx },
          { title: rx },
          { jobType: rx },
        ]
      })
    }
    if (andFilters.length === 1) {
      Object.assign(filter, andFilters[0])
    } else if (andFilters.length > 1) {
      filter.$and = andFilters
    }

    const page = parsePositiveInteger(pageRaw, 1)
    const pageSize = parsePositiveInteger(
      pageSizeRaw,
      isScheduleView ? 50 : EMPLOYEE_LIST_PAGE_SIZE,
      isScheduleView ? 200 : EMPLOYEE_LIST_MAX_PAGE_SIZE
    )
    let query = Employee.find(filter)

    if (isScheduleView) {
      query = query.select(SCHEDULE_VIEW_SELECT)
    } else if (actorRole === 'supervisor') {
      query = query
        .select(SUPERVISOR_VIEW_SELECT)
        .populate('supervisor', 'name employeeId')
    } else {
      query = query
        .select(ADMIN_LIST_SELECT)
        .populate('supervisor', 'name employeeId')
    }

    if (!isScheduleView) {
      const [total, active] = await Promise.all([
        Employee.countDocuments(filter),
        Employee.countDocuments({
          $and: [filter, { status: { $in: ACTIVE_EMPLOYMENT_STATUSES } }],
        }),
      ])
      const totalPages = Math.max(1, Math.ceil(total / pageSize))
      const safePage = Math.min(page, totalPages)
      const employees = await query
        .sort({ name: 1, employeeId: 1, _id: 1 })
        .skip((safePage - 1) * pageSize)
        .limit(pageSize)
        .lean()

      return res.json({
        // 特休一律附上時數（舊格式的資料由天數換算），畫面直接顯示時數
        employees: employees.map((employee) => (
          employee?.annualLeave && typeof employee.annualLeave === 'object'
            ? { ...employee, annualLeave: presentAnnualLeave(employee.annualLeave) }
            : employee
        )),
        pagination: {
          total,
          page: safePage,
          pageSize,
          totalPages,
        },
        summary: { active },
      })
    }

    const employees = await query
      .sort({ name: 1, employeeId: 1, _id: 1 })
      .lean()

    let scheduleEmployees = employees.map((employee) => ({
      ...employee,
      annualLeave: resolveRemainingAnnualLeave(employee.annualLeave),
    }))

    if (status && status !== 'all') {
      if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        return res.status(400).json({ error: 'month required for status filter' })
      }
      // 班表日期與請假日都以 UTC 午夜代表台灣的某一天，與 scheduleQueryController.listMonthlySchedules 相同；
      // 不依伺服器所在時區（TZ=UTC 與 TZ=Asia/Taipei 結果一致）
      const monthStart = new Date(`${month}-01T00:00:00.000Z`)
      const monthEnd = new Date(monthStart)
      monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1)
      const employeeIds = scheduleEmployees.map(item => item._id?.toString?.() || String(item._id))
      const statusMap = new Map(
        employeeIds.map(id => [id, { shiftDays: new Set(), leaveDays: new Set() }])
      )

      const schedules = await ShiftSchedule.find({
        employee: { $in: employeeIds },
        date: { $gte: monthStart, $lt: monthEnd },
      })
        .select('employee date shiftId')
        .lean()

      schedules.forEach((doc) => {
        const empId = doc.employee?.toString?.() || ''
        const entry = statusMap.get(empId)
        if (!entry) return
        if (!doc.shiftId) return
        const dayKey = doc.date instanceof Date
          ? doc.date.toISOString().slice(0, 10)
          : new Date(doc.date).toISOString().slice(0, 10)
        entry.shiftDays.add(dayKey)
      })

      // 請假日以台灣時間判斷（台灣 7/1 的假存成 2026-06-30T16:00:00.000Z）：直接用假勤日曆，
      // 它涵蓋預設的「請假」與自建的請假表單（含已停用的、換過欄位的），跨月的假單只取本月的日子
      if (employeeIds.length) {
        const leaveCalendar = await loadApprovedLeaveCalendar({ employeeIds, start: monthStart, end: monthEnd })
        employeeIds.forEach((id) => {
          statusMap.get(id).leaveDays = leaveDaysFromCalendar(leaveCalendar, id)
        })
      }

      const daysInMonth = new Date(monthEnd.getTime() - 24 * 60 * 60 * 1000).getUTCDate()
      scheduleEmployees = scheduleEmployees.filter((employee) => {
        const empId = employee._id?.toString?.() || String(employee._id)
        const entry = statusMap.get(empId) || { shiftDays: new Set(), leaveDays: new Set() }
        const hasLeave = entry.leaveDays.size > 0
        const filledDays = new Set([...entry.shiftDays, ...entry.leaveDays]).size
        const currentStatus = hasLeave ? 'onLeave' : (filledDays < daysInMonth ? 'unscheduled' : 'scheduled')
        return currentStatus === status
      })
    }

    const total = scheduleEmployees.length
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const safePage = Math.min(page, totalPages)
    const pagedEmployees = scheduleEmployees.slice((safePage - 1) * pageSize, safePage * pageSize)

    if (pageRaw !== undefined || pageSizeRaw !== undefined || status || searchRaw || jobTypeRaw) {
      return res.json({
        employees: pagedEmployees,
        pagination: {
          total,
          page: safePage,
          pageSize,
          totalPages,
        },
      })
    }

    return res.json(pagedEmployees)
  } catch (err) {
    if (err?.name === 'CastError') {
      return res.status(400).json({ error: 'Invalid employee query' })
    }
    console.error('Failed to list employees', { error: err?.name ?? 'Error' })
    return res.status(500).json({ error: '員工清單讀取失敗，請稍後再試' })
  }
}

export async function listEmployeesSchedule(req, res) {
  const scheduleReq = {
    ...req,
    query: {
      ...req.query,
      view: 'schedule',
    },
  }
  return listEmployees(scheduleReq, res)
}

export async function listEmployeeOptions(req, res) {
  try {
    const isAdmin = req.user?.role === 'admin'
    // photo 是儲存的路徑（沒有照片時是空字串），選單／清單用它決定要不要去載入大頭照；照片本身走 /:id/photo
    const projection = isAdmin
      ? 'name photo username signRole signTags signLevel organization department role status accountEnabled'
      : 'name photo'
    let employeeQuery = Employee.find(
      { username: { $exists: true, $ne: '' } },
      projection
    )
    if (isAdmin) employeeQuery = employeeQuery.populate('department', 'name')
    const employees = await employeeQuery.lean()
    const options = employees.map((e) => {
      const id = e._id?.toString?.() ?? e.id
      if (!isAdmin) {
        return {
          id,
          name: e.name,
          photo: e.photo ?? '',
          displayName: e.name,
        }
      }
      const dept = e.department && typeof e.department === 'object'
        ? { id: e.department._id?.toString?.() ?? e.department.id ?? e.department, name: e.department.name ?? '' }
        : null
      const signTags = Array.isArray(e.signTags) ? e.signTags.filter(Boolean) : []
      return {
        id,
        name: e.name,
        photo: e.photo ?? '',
        username: e.username,
        signRole: e.signRole ?? '',
        signLevel: e.signLevel ?? '',
        signTags,
        organization: e.organization ?? '',
        department: dept,
        role: e.role ?? '',
        // 流程設定畫面用來把離職／留職停薪／停用帳號的人反灰（不能被當成簽核人）
        status: e.status ?? '',
        accountEnabled: e.accountEnabled !== false,
        displayName: e.username ? `${e.name}（${e.username}）` : e.name,
      }
    })
    res.json(options)
  } catch (err) {
    sendSafeError(req, res, err, { defaultMessage: '讀取簽核人選項失敗' })
  }
}

// 流程預設範本會用到的標籤：即使還沒有人持有，也要出現在標籤清單，管理員才有得選
export const DEFAULT_WORKFLOW_SIGN_TAGS = Object.freeze([
  '人資',
  '支援單位主管',
  '排班負責人',
  '財務覆核',
  '業務主管',
  '業務負責人',
])

/**
 * GET /api/employees/sign-tags（管理員、主管）
 * 標籤詞彙表 = 員工身上的標籤 ∪ 已儲存流程關卡用到的標籤 ∪ 預設流程需要的標籤。
 * count 只算「可簽核」的持有者（帳號啟用且不是離職／留職停薪）；
 * requiredByWorkflows 是引用這個標籤的流程關卡數。
 */
export async function listSignTags(req, res) {
  try {
    const [employees, workflows] = await Promise.all([
      Employee.find({ 'signTags.0': { $exists: true } })
        .select('signTags accountEnabled status')
        .lean(),
      ApprovalWorkflow.find({ 'steps.approver_type': 'tag' })
        .select('steps.approver_type steps.approver_value')
        .lean(),
    ])

    const entries = new Map()
    const ensure = (name) => {
      if (!entries.has(name)) entries.set(name, { name, count: 0, requiredByWorkflows: 0 })
      return entries.get(name)
    }
    DEFAULT_WORKFLOW_SIGN_TAGS.forEach((name) => ensure(name))

    for (const employee of employees ?? []) {
      const eligible = isEligibleApprover(employee)
      for (const tag of normalizeSignTags(employee?.signTags)) {
        const entry = ensure(tag)
        if (eligible) entry.count += 1
      }
    }
    for (const workflow of workflows ?? []) {
      for (const step of workflow?.steps ?? []) {
        if (step?.approver_type !== 'tag') continue
        const values = Array.isArray(step.approver_value) ? step.approver_value : [step.approver_value]
        for (const tag of normalizeSignTags(values)) ensure(tag).requiredByWorkflows += 1
      }
    }

    const tags = [...entries.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
    res.json({ tags })
  } catch (err) {
    console.error('Failed to list sign tags', { error: err?.name ?? 'Error' })
    res.status(500).json({ error: '載入員工標籤失敗' })
  }
}

/**
 * 一次性整理：把已儲存的員工標籤統一成 K3 規則（NFKC、去頭尾空白、壓縮空白、去空、去重）。
 * 可以重複執行（已整理好的不會再動），只改 signTags 欄位，不碰其他欄位也不會讓登入失效。
 * 回傳被修正的員工人數；由 index.js 的 start() 在連上資料庫之後呼叫。
 */
export async function normalizeStoredSignTags() {
  const employees = await Employee.find({ 'signTags.0': { $exists: true } })
    .select('_id signTags')
    .lean()
  let updated = 0
  for (const employee of employees ?? []) {
    const current = Array.isArray(employee.signTags) ? employee.signTags : []
    const normalized = normalizeSignTags(current)
    const unchanged =
      normalized.length === current.length && normalized.every((tag, index) => tag === current[index])
    if (unchanged) continue
    await Employee.updateOne({ _id: employee._id }, { $set: { signTags: normalized } })
    updated += 1
  }
  // 流程關卡裡的標籤值也一併整理（舊資料有尾端空白、全形字）；失敗只記錄，不影響員工標籤的整理結果
  try {
    const healedSteps = await normalizeStoredWorkflowSignTags()
    if (healedSteps) console.log(`Normalized sign tags in ${healedSteps} workflow steps`)
  } catch (error) {
    console.error('Failed to normalize workflow sign tags', error?.name ?? 'Error')
  }
  return updated
}

/**
 * 把已儲存的流程裡「標籤」關卡的標籤值統一成 K3 規則（和員工標籤同一套；簽核人解析兩邊都會正規化，這裡只是讓資料本身也一致）。
 * 冪等：已整理好的關卡不會再動；只改 approver_value，用 arrayFilters 只鎖定值還沒整理的標籤關卡，
 * 不會覆蓋同時被管理員修改的其他關卡，也不改動 updatedAt。回傳被修正的關卡數。
 */
export async function normalizeStoredWorkflowSignTags() {
  const workflows = await ApprovalWorkflow.find({ 'steps.approver_type': 'tag' })
    .select('_id steps.approver_type steps.approver_value')
    .lean()
  let healed = 0
  for (const workflow of workflows ?? []) {
    for (const step of workflow?.steps ?? []) {
      if (step?.approver_type !== 'tag') continue
      const current = step.approver_value
      const normalized = Array.isArray(current) ? normalizeSignTags(current) : normalizeSignTag(current)
      const empty = Array.isArray(normalized) ? normalized.length === 0 : normalized === ''
      if (empty) continue // 空的標籤關卡是設定錯誤，不在這裡猜它的意思
      const unchanged = Array.isArray(current)
        ? normalized.length === current.length && normalized.every((tag, index) => tag === current[index])
        : normalized === current
      if (unchanged) continue
      const result = await ApprovalWorkflow.updateOne(
        { _id: workflow._id },
        { $set: { 'steps.$[step].approver_value': normalized } },
        { arrayFilters: [{ 'step.approver_type': 'tag', 'step.approver_value': current }], timestamps: false },
      )
      if (result?.modifiedCount !== 0) healed += 1
    }
  }
  return healed
}

export async function listAttendanceImportEmployeeOptions(req, res) {
  try {
    const employees = await Employee.find(
      {},
      '_id name email employeeId status'
    )
      .sort({ name: 1, employeeId: 1, _id: 1 })
      .limit(5000)
      .lean()
    return res.json(employees)
  } catch (err) {
    console.error('Failed to list attendance import options', { error: err?.name ?? 'Error' })
    return res.status(500).json({ error: '員工選單讀取失敗，請稍後再試' })
  }
}

/*
 * 員工編號不能和別的員工相同（匯入、報表、薪資匯出都用員工編號認人；資料庫沒有唯一索引，這裡先擋下一般的重複輸入）。
 * 可以用回傳 null；重複時回傳給管理員看的中文訊息。exceptId：修改時略過本人。
 */
async function checkEmployeeNoAvailable(employeeNo, exceptId = null) {
  const value = typeof employeeNo === 'string' || typeof employeeNo === 'number' ? String(employeeNo).trim() : ''
  if (!value) return null
  const filter = { employeeId: value }
  if (exceptId) filter._id = { $ne: exceptId }
  const taken = await Employee.countDocuments(filter)
  return taken > 0 ? `員工編號「${value}」已被其他員工使用，請改用別的編號` : null
}

/*
 * 新增、修改員工寫入失敗的回應。兩個請求同時用了同一個員工編號、帳號或 Email 時撞到唯一索引（E11000）：
 * 以前把資料庫原文（含集合與索引名稱）回給畫面；現在回中文並標出是哪一個欄位。其他錯誤照舊回原因。
 */
const DUPLICATE_FIELD_TEXT = { employeeId: '員工編號', username: '帳號', email: 'Email' }
function describeEmployeeWriteError(err) {
  if (err?.code === 11000) {
    const field = Object.keys(err.keyPattern || err.keyValue || {}).find((key) => DUPLICATE_FIELD_TEXT[key])
    return {
      error: field ? `${DUPLICATE_FIELD_TEXT[field]}已被其他員工使用，請改用別的${DUPLICATE_FIELD_TEXT[field]}` : '員工編號、帳號或 Email 已被其他員工使用',
      code: 'DUPLICATE_EMPLOYEE',
      ...(field ? { field } : {}),
    }
  }
  return { error: err?.message }
}

/** POST /api/employees */
export async function createEmployee(req, res) {
  let photoPersisted = false
  try {
    const body = req.body ?? {}
    const {
      name, email, role, username, password,
    } = body

    const employeeNo = body.employeeNo ?? body.employeeId

    if (!name) return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入員工姓名', code: 'NAME_REQUIRED' })
    if (!email) return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入 Email', code: 'EMAIL_REQUIRED' })
    if (!employeeNo || String(employeeNo).trim() === '') {
      return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入員工編號', code: 'EMPLOYEE_NO_REQUIRED' })
    }
    if (!username || (typeof username === 'string' && !username.trim())) {
      return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入登入帳號', code: 'USERNAME_REQUIRED' })
    }
    if (!password) return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入登入密碼', code: 'PASSWORD_REQUIRED' })
    if (typeof password !== 'string') return rejectWithPhotoCleanup(req, res, 400, { error: '密碼格式不正確' })
    const emailRegex = /^\S+@\S+\.\S+$/
    if (!emailRegex.test(email)) return rejectWithPhotoCleanup(req, res, 400, { error: 'Email 格式不正確', code: 'INVALID_EMAIL' })
    if (role !== undefined) {
      const validRoles = ['employee', 'supervisor', 'admin']
      if (!validRoles.includes(role)) return rejectWithPhotoCleanup(req, res, 400, { error: '系統權限不正確', code: 'INVALID_ROLE' })
    }
    if (body.photo && !req.uploadedPhotoPath) {
      return rejectWithPhotoCleanup(req, res, 400, { error: '新員工照片必須直接上傳' })
    }
    const signSettingsError = validateSignSettings(body)
    if (signSettingsError) return rejectWithPhotoCleanup(req, res, 400, { error: signSettingsError })
    const holidayRegimeError = validateHolidayRegime(body)
    if (holidayRegimeError) return rejectWithPhotoCleanup(req, res, 400, { error: holidayRegimeError })
    const flagError = validateEmployeeFlags(body)
    if (flagError) return rejectWithPhotoCleanup(req, res, 400, { error: flagError })
    const supervisorError = await checkSupervisorAssignment(body.supervisor)
    if (supervisorError) return rejectWithPhotoCleanup(req, res, 400, { error: supervisorError })

    const employeeNoError = await checkEmployeeNoAvailable(employeeNo)
    if (employeeNoError) return rejectWithPhotoCleanup(req, res, 400, { error: employeeNoError })

    // 沒有指定「自動計算加班費」時用薪資設定的新進員工預設值（GET /api/payroll/policy 的 overtime.newEmployeeAutoCalc）
    const autoOvertimeCalcDefault = isDefined(body.autoOvertimeCalc) ? undefined : await loadNewEmployeeAutoOvertimeDefault()
    const employeeDoc = buildEmployeeDoc(body, { autoOvertimeCalcDefault })
    employeeDoc.password = password

    const employee = await Employee.create(employeeDoc)
    photoPersisted = true

    const wageCheck = checkMinimumWageCompliance(employee.salaryAmount, employee.salaryType || '月薪', Boolean(employee.partTime))
    const payload = employee.toObject ? employee.toObject() : { ...employee }
    if (!wageCheck.compliant && wageCheck.warning) {
      payload.warnings = [wageCheck.warning]
    }
    res.status(201).json(payload)
  } catch (err) {
    if (!photoPersisted) await cleanupUnpersistedPhoto(req).catch(() => {})
    res.status(400).json(describeEmployeeWriteError(err))
  }
}

/** GET /api/employees/:id */
export async function getEmployee(req, res) {
  try {
    const actorId = toEntityId(req.user?.id)
    const targetId = toEntityId(req.params.id)
    const actorRole = req.user?.role
    if (!actorId) return res.status(401).json({ error: 'Invalid user' })
    if (actorRole === 'employee' && targetId !== actorId) {
      return res.status(404).json({ error: 'Not found' })
    }

    const limitedSupervisorView = actorRole === 'supervisor' && targetId !== actorId
    if (!mongoose.isValidObjectId(targetId)) {
      return res.status(400).json({ error: 'Invalid employee id' })
    }

    let employeeQuery = Employee.findById(targetId)
    if (limitedSupervisorView) employeeQuery = employeeQuery.select(SUPERVISOR_VIEW_SELECT)

    const employee = await employeeQuery.populate([
      { path: 'supervisor', select: 'name employeeId' },
      { path: 'department', select: 'name organization' },
      { path: 'subDepartment', select: 'name' },
    ])
    if (!employee) return res.status(404).json({ error: 'Not found' })
    if (limitedSupervisorView && toEntityId(employee.supervisor) !== actorId) {
      return res.status(404).json({ error: 'Not found' })
    }

    const normalizeReference = (entity, fallbackName = '') => {
      if (!entity) return entity
      const isObject = typeof entity === 'object'

      const toIdString = (value) => {
        if (value === null || value === undefined) return ''
        if (typeof value === 'string') return value
        if (typeof value === 'number') return String(value)
        if (typeof value === 'object') {
          if (typeof value.toString === 'function') {
            const str = value.toString()
            return str && str !== '[object Object]' ? str : ''
          }
          return ''
        }
        return ''
      }

      const rawId = isObject
        ? entity._id ?? entity.id ?? entity.value ?? entity
        : entity
      const idString = toIdString(rawId)

      if (isObject && 'name' in entity && entity.name !== undefined) {
        return {
          ...entity,
          _id: idString || entity._id,
        }
      }

      return {
        _id: idString,
        name: isObject && entity?.name ? entity.name : fallbackName,
      }
    }

    const result = typeof employee.toObject === 'function'
      ? employee.toObject({ virtuals: true })
      : employee

    if (result?.annualLeave && typeof result.annualLeave === 'object') {
      result.annualLeave = presentAnnualLeave(result.annualLeave)
    }

    if (result?.department) {
      const fallbackName =
        (typeof result.department === 'object' && result.department?.name) ||
        result.departmentName ||
        ''
      result.department = normalizeReference(result.department, fallbackName)
    }

    if (result?.subDepartment) {
      const fallbackName =
        (typeof result.subDepartment === 'object' && result.subDepartment?.name) ||
        result.subDepartmentName ||
        ''
      result.subDepartment = normalizeReference(result.subDepartment, fallbackName)
    }

    res.json(result)
  } catch (err) {
    if (err?.name !== 'CastError') {
      console.error('Failed to get employee', { error: err?.name ?? 'Error' })
    }
    res.status(400).json({ error: 'Invalid employee id' })
  }
}

// 沒有照片、檔案不見或 id 不正確都回 404；404 不可被瀏覽器快取，否則補上傳之後要等快取過期才看得到
function photoNotFound(res) {
  res.set('Cache-Control', 'no-store')
  return res.status(404).json({ error: 'Not found' })
}

function matchesIfNoneMatch(header, etag) {
  if (typeof header !== 'string' || !header.trim()) return false
  if (header.trim() === '*') return true
  return header.split(',').some((candidate) => candidate.trim().replace(/^W\//, '') === etag)
}

/**
 * GET /api/employees/:id/photo
 * 大頭照像員工通訊錄一樣，任何已登入的使用者都看得到（簽核、排班、出勤、選單到處都要顯示人頭）；
 * 其他員工資料仍依 canReadEmployeeResource 限制。檔案本身不能由 /upload 靜態路徑讀取（privateUploadGuard），
 * 只有這支需要登入的 API 能取得。
 * 快取：回應帶 ETag，沒有變就回 304。呼叫端帶 ?v=<目前照片的檔名> 時（換照片檔名就會變）可以放心快取 5 分鐘；
 * 沒帶或帶的是舊版本時每次都向伺服器確認，換照片之後不會看到舊圖。
 * 縮圖：?size=<像素>（48 ~ 512 的整數，伺服器往上取到固定檔位 48／96／160／256／384／512）回傳縮圖，頭像不必下載最大 5MB 的原檔。
 * 認證、ETag、304、快取規則與原圖完全相同；縮圖有自己的 ETag。?size 不是 48 ~ 512 的整數就忽略（回原圖）；
 * 伺服器沒有縮圖功能（sharp 載入不了）或這張圖做不出縮圖時，同樣回原圖，畫面照樣能用。
 */
export async function getEmployeePhoto(req, res) {
  try {
    if (!toEntityId(req.user?.id)) return res.status(401).json({ error: 'Invalid user' })

    const employee = await Employee.findById(req.params.id).select('photo')
    const storedPath = normalizeStoredPhotoPath(employee?.photo)
    const meta = storedPath ? await statEmployeePhoto(storedPath) : null
    if (!meta) return photoNotFound(res)

    // 沒有縮圖功能時 ETag 與內容都等同原圖，不要讓 ?size= 的網址多出一套驗證碼
    const thumbnailSize = parseThumbnailSize(req.query?.size)
    const size = thumbnailSize && (await loadSharp()) ? thumbnailSize : null
    const etag = size ? employeePhotoThumbnailEtag(storedPath, size, meta) : meta.etag

    const isCurrentVersion = req.query?.v === storedPath.split('/').pop()
    const headers = {
      'Cache-Control': isCurrentVersion ? 'private, max-age=300, must-revalidate' : 'private, no-cache',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Authorization',
    }
    if (matchesIfNoneMatch(req.headers?.['if-none-match'], etag)) {
      res.set(headers)
      return res.status(304).end()
    }

    const photo = (size && (await readEmployeePhotoThumbnail(storedPath, size, meta))) || (await readEmployeePhoto(storedPath))
    if (!photo) return photoNotFound(res)

    res.set({ ...headers, 'Content-Type': photo.mimeType })
    return res.send(photo.buffer)
  } catch (err) {
    // 格式不正確的 id（CastError）等同找不到；其他錯誤（讀檔權限…）是伺服器問題，記下錯誤代碼並回 500，不把系統訊息回給使用者
    if (err?.name === 'CastError') return photoNotFound(res)
    console.error('Failed to read employee photo', { error: err?.name ?? 'Error', code: err?.code })
    return res.status(500).json({ error: '載入照片失敗' })
  }
}

/** PUT /api/employees/:id */
export async function updateEmployee(req, res) {
  let photoPersisted = false
  try {
    const employee = await Employee.findById(req.params.id)
    if (!employee) {
      await cleanupUnpersistedPhoto(req).catch(() => {})
      return res.status(404).json({ error: 'Not found' })
    }

    const body = req.body ?? {}
    const previousPhoto = employee.photo
    if (
      isDefined(body.photo) && body.photo && body.photo !== previousPhoto &&
      !req.uploadedPhotoPath && !isSameStoredPhoto(body.photo, previousPhoto)
    ) {
      return res.status(400).json({ error: '員工照片必須直接上傳' })
    }

    // 若有驗證需求，沿用你原本的 email/role 檢核
    if (isDefined(body.email)) {
      if (!body.email) return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入 Email', code: 'EMAIL_REQUIRED' })
      const emailRegex = /^\S+@\S+\.\S+$/
      if (!emailRegex.test(body.email)) return rejectWithPhotoCleanup(req, res, 400, { error: 'Email 格式不正確', code: 'INVALID_EMAIL' })
    }
    if (isDefined(body.role)) {
      const validRoles = ['employee', 'supervisor', 'admin']
      if (!validRoles.includes(body.role)) return rejectWithPhotoCleanup(req, res, 400, { error: '系統權限不正確', code: 'INVALID_ROLE' })
    }
    // 密碼要是文字：先檢查，不然其他欄位已經存進去、最後設定密碼才出錯（回報失敗但資料改了一半）
    if (!isBlankPassword(body.password) && typeof body.password !== 'string') {
      return rejectWithPhotoCleanup(req, res, 400, { error: '密碼格式不正確' })
    }
    // 姓名、員工編號是必填：修改時也不能存成空白（新增時本來就會擋）
    if (isDefined(body.name) && (typeof body.name !== 'string' || !body.name.trim())) {
      return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入姓名' })
    }
    const nextEmployeeNo = body.employeeNo ?? body.employeeId
    if (isDefined(nextEmployeeNo)) {
      const text = typeof nextEmployeeNo === 'string' || typeof nextEmployeeNo === 'number' ? String(nextEmployeeNo).trim() : ''
      if (!text) return rejectWithPhotoCleanup(req, res, 400, { error: '請輸入員工編號' })
      // 只在編號「有變更」時檢查重複：原本就重複的舊資料不該擋住其他欄位的修改
      if (text !== String(employee.employeeId ?? '').trim()) {
        const employeeNoError = await checkEmployeeNoAvailable(text, employee._id)
        if (employeeNoError) return rejectWithPhotoCleanup(req, res, 400, { error: employeeNoError })
      }
    }
    if (isDefined(body.accountEnabled) && typeof body.accountEnabled !== 'boolean') {
      return rejectWithPhotoCleanup(req, res, 400, { error: '帳號狀態格式不正確', code: 'INVALID_ACCOUNT_STATE' })
    }
    const signSettingsError = validateSignSettings(body)
    if (signSettingsError) return rejectWithPhotoCleanup(req, res, 400, { error: signSettingsError })
    const holidayRegimeError = validateHolidayRegime(body)
    if (holidayRegimeError) return rejectWithPhotoCleanup(req, res, 400, { error: holidayRegimeError })
    const flagError = validateEmployeeFlags(body)
    if (flagError) return rejectWithPhotoCleanup(req, res, 400, { error: flagError })
    // 只在主管「有變更」時檢查：原本就存在的（可能已經失效的）設定不該擋住其他欄位的修改
    if (isDefined(body.supervisor) && toEntityId(body.supervisor) !== toEntityId(employee.supervisor)) {
      const supervisorError = await checkSupervisorAssignment(body.supervisor, employee._id)
      if (supervisorError) return rejectWithPhotoCleanup(req, res, 400, { error: supervisorError })
    }

    // 建立 $set/$unset patch
    const { $set, $unset, $inc: patchInc } = buildEmployeePatch(body, employee)

    // 照片欄位只在「真的換了照片」時才寫：編輯畫面每次存檔都會把目前的照片路徑原樣送回來，
    // 如果照樣寫入，同時有人換了照片的話，會被這一筆舊路徑蓋回去（新照片變孤兒、員工指向已被刪除的舊檔）
    if (isDefined($set.photo) && toStr($set.photo) === toStr(previousPhoto)) delete $set.photo
    const photoInPatch = isDefined($set.photo)
    // 舊資料存成完整網址、畫面送回同一個檔案的 /upload 路徑：只是改寫成正規路徑，檔案沒有換，不能刪舊檔
    const photoRewrittenOnly = photoInPatch && isSameStoredPhoto($set.photo, previousPhoto)
    const photoReplaced = photoInPatch && !photoRewrittenOnly

    const nextRole = $set.role ?? employee.role
    const nextStatus = $set.status ?? employee.status
    const nextAccountEnabled = $set.accountEnabled ?? employee.accountEnabled
    const removesAdminAccess =
      employee.role === 'admin' &&
      (
        nextRole !== 'admin' ||
        nextAccountEnabled === false ||
        ['離職員工', '留職停薪'].includes(nextStatus)
      )
    if (removesAdminAccess) {
      const remainingAdmins = await Employee.countDocuments({
        _id: { $ne: employee._id },
        role: 'admin',
        accountEnabled: { $ne: false },
        status: { $nin: ['離職員工', '留職停薪'] },
      })
      if (remainingAdmins === 0) {
        return rejectWithPhotoCleanup(req, res, 409, { error: '系統至少要保留一位可登入的管理員，這個帳號的權限與在職狀態不能變更', code: 'LAST_ADMIN' })
      }
    }

    // 套用更新
    const sessionFieldsChanged = ['role', 'status', 'accountEnabled'].some(
      (field) => isDefined($set[field]) && $set[field] !== employee[field]
    )
    const increments = { ...(patchInc || {}), ...(sessionFieldsChanged ? { authVersion: 1 } : {}) }
    const composeUpdate = () => {
      const composed = {}
      if (Object.keys($set).length) composed.$set = $set
      if (Object.keys($unset).length) composed.$unset = $unset
      if (Object.keys(increments).length) composed.$inc = increments
      return composed
    }
    const update = composeUpdate()
    if (Object.keys(update).length) {
      // 換照片時以「比對舊值再換」寫入（compare-and-swap）：條件帶上讀到的舊照片，兩個人同時換照片時只有一個寫得進去，
      // 輸的那一方不會動到任何欄位。沒換照片時條件只有 _id，行為與以前相同
      const filter = { _id: employee._id }
      if (photoInPatch) filter.photo = previousPhoto ? previousPhoto : { $in: [null, ''] }
      const result = await Employee.updateOne(filter, update)
      if (photoInPatch && result?.matchedCount === 0) {
        if (!photoReplaced) {
          // 只是改寫路徑的格式，不值得為它失敗：照片已經被別人換掉了，就不要動照片欄位，其餘欄位照常儲存
          delete $set.photo
          const rest = composeUpdate()
          if (Object.keys(rest).length) await Employee.updateOne({ _id: employee._id }, rest)
        } else {
          // 輸掉競爭：自己剛存的新檔案沒人引用了，收掉；回 409 讓使用者重新載入再改（員工已被刪除則是 404）。
          // 409 帶上目前真正存著的照片路徑，畫面可以直接換成它
          await cleanupUnpersistedPhoto(req).catch(() => {})
          const current = await Employee.findById(employee._id).select('photo')
          if (!current) return res.status(404).json({ error: 'Not found' })
          return res.status(409).json({
            error: '員工照片剛剛已被其他人更新，這次的修改沒有儲存，請重新整理頁面後再試',
            photo: current.photo ?? '',
          })
        }
      }
    }
    photoPersisted = true

    // 換照片成功（比對舊值再換，確認被換掉的正是 previousPhoto）：舊檔沒有別人引用就連同它的縮圖一起刪掉。
    // 刪不掉只記錄錯誤代碼：資料已經儲存，不能因為清檔失敗回報儲存失敗
    if (photoReplaced && previousPhoto) {
      try {
        await deleteEmployeePhotoIfUnreferenced(previousPhoto, employee._id)
      } catch (cleanupErr) {
        console.error('Failed to remove replaced employee photo', { error: cleanupErr?.name ?? 'Error', code: cleanupErr?.code })
      }
    }
    // 已使用時數的差額更正：讀取之後若又有人調低，不可變成負數（與 refundAnnualLeave 相同的保險）
    if (patchInc?.['annualLeave.usedHours'] < 0) {
      await Employee.updateOne(
        { _id: employee._id, 'annualLeave.usedHours': { $lt: 0 } },
        { $set: { 'annualLeave.usedHours': 0 } },
      )
    }

    // 取回最新
    const updated = await Employee.findById(employee._id)

    // 編輯員工時密碼是選填：空白代表「維持原密碼」，不能重設密碼，也不能讓現有登入失效
    if (!isBlankPassword(body.password)) {
      updated.password = body.password
      await updated.save()
    }

    const wageCheck = checkMinimumWageCompliance(updated.salaryAmount, updated.salaryType || '月薪', Boolean(updated.partTime))
    const payload = updated.toObject ? updated.toObject() : { ...updated }
    if (!wageCheck.compliant && wageCheck.warning) {
      payload.warnings = [wageCheck.warning]
    }
    res.json(payload)
  } catch (err) {
    if (!photoPersisted) await cleanupUnpersistedPhoto(req).catch(() => {})
    res.status(400).json(describeEmployeeWriteError(err))
  }
}

/* ─────────────────────── 刪除員工前的「簽核影響」盤點 ─────────────────────── */

const DELETE_IMPACT_MAX_REQUESTS = 5000
const DELETE_IMPACT_NAME_LIMIT = 3

const emptyDeleteImpact = () => ({
  pendingRequests: 0, // 正在等這些員工簽核的進行中簽核單數
  pendingApprovers: [], // [{ _id, name, employeeNo, requests }]
  subordinates: 0, // 直屬主管是這些員工、本身不在刪除名單內的人數
  workflowSteps: 0, // 流程關卡直接指定這些員工（使用者／指定主管）的數量
  lostTags: [], // [{ name, requiredByWorkflows }]：刪除後再也沒有可簽核持有者、而且有流程關卡在用的標籤
  incomplete: false, // 有一部分查詢失敗，數字可能偏少
  messages: [], // 給確認視窗直接顯示的中文說明
})

function formatImpactNames(items, describe) {
  const shown = items.slice(0, DELETE_IMPACT_NAME_LIMIT).map(describe).join('、')
  return items.length > DELETE_IMPACT_NAME_LIMIT ? `${shown}…等 ${items.length} 位` : shown
}

function buildDeleteImpactMessages(impact) {
  const messages = []
  if (impact.pendingRequests > 0) {
    const who = impact.pendingApprovers.length
      ? `（${formatImpactNames(impact.pendingApprovers, (item) => `${item.name || '未命名'}：${item.requests} 筆`)}）`
      : ''
    messages.push(
      `有 ${impact.pendingRequests} 筆進行中的簽核單正在等這些員工簽核${who}，刪除後這些單會失去簽核人而卡住，請先處理或改由管理員代簽。`
    )
  }
  if (impact.subordinates > 0) {
    messages.push(
      `有 ${impact.subordinates} 位員工的直屬主管是這次要刪除的人，刪除後他們沒有直屬主管，送出需要主管簽核的申請會被擋下，請重新指定主管。`
    )
  }
  if (impact.workflowSteps > 0) {
    messages.push(
      `有 ${impact.workflowSteps} 個簽核流程關卡直接指定了這些員工，刪除後該關卡找不到簽核人，請到流程設定改派。`
    )
  }
  if (impact.lostTags.length > 0) {
    const tags = impact.lostTags.map((tag) => `「${tag.name}」`).join('、')
    const stepCount = impact.lostTags.reduce((sum, tag) => sum + tag.requiredByWorkflows, 0)
    messages.push(
      `標籤${tags}目前只剩這些員工持有，刪除後沒有人可以簽核（共 ${stepCount} 個流程關卡使用），相關表單將無法送出。`
    )
  }
  if (impact.incomplete) {
    messages.push('部分簽核影響無法確認，請刪除後檢查簽核紀錄。')
  }
  return messages
}

/**
 * 盤點刪除這些員工之後，簽核會受到什麼影響（只查詢、不阻擋刪除，由管理員決定）。
 * ids：要刪除的員工 _id；docs：id → { name, employeeId }（用來顯示姓名，可省略）。
 * 任何一段查詢失敗都不會讓刪除失敗：失敗的部分記下 incomplete，其餘照常回報。
 */
export async function computeDeleteImpact(ids, docs = new Map()) {
  const impact = emptyDeleteImpact()
  const idList = [...new Set((ids ?? []).map((id) => toEntityId(id)).filter(Boolean))]
  if (!idList.length) return impact
  const idSet = new Set(idList.map((id) => id.toLowerCase()))

  const attempt = async (label, task) => {
    try {
      await task()
    } catch (error) {
      impact.incomplete = true
      console.error(`Delete impact: failed to check ${label}`, { error: error?.name ?? 'Error' })
    }
  }

  await attempt('pending approvals', async () => {
    const requests = await ApprovalRequest.find({
      status: 'pending',
      steps: {
        $elemMatch: {
          approvers: { $elemMatch: { approver: { $in: idList }, decision: 'pending' } },
        },
      },
    })
      .select('steps.approvers.approver steps.approvers.decision')
      .limit(DELETE_IMPACT_MAX_REQUESTS)
      .lean()

    const perEmployee = new Map()
    for (const request of requests ?? []) {
      const waitingOn = new Set()
      for (const step of request?.steps ?? []) {
        for (const approver of step?.approvers ?? []) {
          const id = toEntityId(approver?.approver).toLowerCase()
          if (approver?.decision === 'pending' && idSet.has(id)) waitingOn.add(id)
        }
      }
      if (!waitingOn.size) continue
      impact.pendingRequests += 1
      waitingOn.forEach((id) => perEmployee.set(id, (perEmployee.get(id) ?? 0) + 1))
    }
    impact.pendingApprovers = [...perEmployee.entries()]
      .map(([id, requests]) => {
        const doc = docs.get(id)
        return { _id: id, name: doc?.name ?? '', employeeNo: doc?.employeeId ?? '', requests }
      })
      .sort((a, b) => b.requests - a.requests)
  })

  await attempt('subordinates', async () => {
    const count = await Employee.countDocuments({
      supervisor: { $in: idList },
      _id: { $nin: idList },
    })
    impact.subordinates = Number(count) || 0
  })

  await attempt('workflow steps', async () => {
    const workflows = await ApprovalWorkflow.find({
      steps: {
        $elemMatch: {
          approver_type: { $in: ['user', 'manager'] },
          approver_value: { $in: idList },
        },
      },
    })
      .select('steps.approver_type steps.approver_value')
      .lean()
    for (const workflow of workflows ?? []) {
      for (const step of workflow?.steps ?? []) {
        if (step?.approver_type !== 'user' && step?.approver_type !== 'manager') continue
        const values = Array.isArray(step.approver_value) ? step.approver_value : [step.approver_value]
        if (values.some((value) => idSet.has(toEntityId(value).toLowerCase()))) impact.workflowSteps += 1
      }
    }
  })

  await attempt('sign tags', async () => {
    // 只看「可簽核」的持有者：離職／停用的人本來就不會被派到簽核單，刪掉他們不會改變什麼
    const held = normalizeSignTags(
      await Employee.distinct('signTags', { _id: { $in: idList }, ...eligibleEmployeeFilter() })
    )
    if (!held.length) return
    const stillHeld = new Set(
      normalizeSignTags(
        await Employee.distinct('signTags', {
          _id: { $nin: idList },
          ...eligibleEmployeeFilter(),
          signTags: { $in: held },
        })
      )
    )
    const lost = held.filter((tag) => !stillHeld.has(tag))
    if (!lost.length) return
    // 流程關卡裡存的標籤可能是還沒整理過的舊資料（尾端空白、全形字），不能用資料庫的精確比對（$in）：
    // 和 listSignTags 一樣載入所有有標籤關卡的流程，在記憶體裡正規化後再比對（執行時解析簽核人也是兩邊都正規化）
    const workflows = await ApprovalWorkflow.find({ 'steps.approver_type': 'tag' })
      .select('steps.approver_type steps.approver_value')
      .lean()
    const usage = new Map()
    for (const workflow of workflows ?? []) {
      for (const step of workflow?.steps ?? []) {
        if (step?.approver_type !== 'tag') continue
        const values = Array.isArray(step.approver_value) ? step.approver_value : [step.approver_value]
        for (const tag of normalizeSignTags(values)) usage.set(tag, (usage.get(tag) ?? 0) + 1)
      }
    }
    impact.lostTags = lost
      .filter((tag) => usage.get(tag) > 0)
      .map((tag) => ({ name: tag, requiredByWorkflows: usage.get(tag) }))
  })

  impact.messages = buildDeleteImpactMessages(impact)
  return impact
}

// 直屬主管指向「已不存在的人」的員工：清除主管欄位，回傳被清掉的人數
async function clearSupervisorReferences(goneIds) {
  const result = await Employee.updateMany(
    { supervisor: { $in: goneIds } },
    { $unset: { supervisor: 1 } }
  )
  return Number(result?.modifiedCount) || 0
}

/** DELETE /api/employees/:id */
export async function deleteEmployee(req, res) {
  try {
    const employee = await Employee.findById(req.params.id)
    if (!employee) return res.status(404).json({ error: 'Not found' })

    // Prevent deletion of admin accounts
    if (employee.role === 'admin') {
      return res.status(403).json({ error: '管理員帳戶不可刪除' })
    }

    // 刪除之前先盤點簽核影響（刪除後就查不到誰在等誰了）
    const employeeId = toEntityId(employee._id)
    const impact = await computeDeleteImpact(
      [employeeId],
      new Map([[employeeId.toLowerCase(), employee]])
    )

    const previousPhoto = employee.photo
    await employee.deleteOne()

    // 刪除已經完成：之後的善後（照片檔、別人的直屬主管）失敗只回報警告，不讓整個請求失敗，
    // 也不能因為照片檔刪不掉就略過清除直屬主管（與批量刪除一致）
    const warnings = []
    if (previousPhoto) {
      try {
        await deleteEmployeePhotoIfUnreferenced(previousPhoto, employee._id)
      } catch (photoErr) {
        console.error('Delete employee: failed to remove photo', { error: photoErr?.name ?? 'Error', code: photoErr?.code })
        warnings.push('員工照片檔案未能刪除，不影響這次刪除')
      }
    }

    // 別人的「直屬主管」不能繼續指向這個已不存在的人
    let unassignedSubordinates = 0
    try {
      unassignedSubordinates = await clearSupervisorReferences([employeeId])
    } catch (unsetErr) {
      console.error('Delete employee: failed to clear supervisor references', { error: unsetErr?.name ?? 'Error' })
      warnings.push('部分員工的直屬主管設定未能清除，請檢查原本隸屬已刪除主管的員工')
    }

    res.json({ success: true, unassignedSubordinates, impact, warnings })
  } catch (err) {
    sendSafeError(req, res, err, { defaultStatus: 400, defaultMessage: '刪除員工失敗' })
  }
}

const BULK_DELETE_MAX_IDS = 200
const OBJECT_ID_HEX_PATTERN = /^[0-9a-fA-F]{24}$/
const BULK_DELETE_SKIP_MESSAGES = {
  admin: '管理員帳戶不可刪除',
  self: '不能刪除自己的帳號',
  not_found: '找不到該員工（可能已被刪除）',
  changed: '資料狀態已變更，未刪除',
}

/** 把請求的 ids 驗證並去重；回傳 { ids } 或 { error } */
function parseBulkDeleteIds(rawIds) {
  if (!Array.isArray(rawIds)) return { error: '請提供要刪除的員工清單' }
  if (rawIds.length === 0) return { error: '請至少選擇一位員工' }
  if (rawIds.length > BULK_DELETE_MAX_IDS) {
    return { error: `單次最多可刪除 ${BULK_DELETE_MAX_IDS} 位員工` }
  }
  // 只接受 24 位十六進位字串：物件（例如 {"$ne":null}）一律拒絕，避免 NoSQL operator injection
  const invalid = rawIds.some((id) => typeof id !== 'string' || !OBJECT_ID_HEX_PATTERN.test(id))
  if (invalid) return { error: '員工編號格式不正確' }
  return { ids: [...new Set(rawIds.map((id) => id.toLowerCase()))] }
}

/** POST /api/employees/bulk-delete */
export async function bulkDeleteEmployees(req, res) {
  try {
    const parsed = parseBulkDeleteIds(req.body?.ids)
    if (parsed.error) return res.status(400).json({ error: parsed.error })
    const { ids } = parsed
    const actorId = toEntityId(req.user?.id)

    const found = await Employee.find({ _id: { $in: ids } })
      .select('_id name employeeId role photo')
    const docById = new Map((found ?? []).map((doc) => [toEntityId(doc._id).toLowerCase(), doc]))

    const toSummary = (id, doc) => ({
      _id: id,
      name: doc?.name ?? '',
      employeeNo: doc?.employeeId ?? '',
    })
    const skipped = []
    const skip = (id, doc, reason) => skipped.push({
      ...toSummary(id, doc),
      reason,
      message: BULK_DELETE_SKIP_MESSAGES[reason],
    })

    // 分類：找不到 / 自己 / 管理員 → 略過，其餘列為可刪除
    const deletable = []
    ids.forEach((id) => {
      const doc = docById.get(id)
      if (!doc) return skip(id, doc, 'not_found')
      if (actorId && id === actorId.toLowerCase()) return skip(id, doc, 'self')
      if (doc.role === 'admin') return skip(id, doc, 'admin')
      deletable.push({ id, doc })
    })

    const deleted = []
    const warnings = []
    let unassignedSubordinates = 0
    // 刪除之前先盤點簽核影響（刪除後就查不到誰在等誰了）；不阻擋刪除，結果隨回應帶回去
    const impact = deletable.length
      ? await computeDeleteImpact(deletable.map((item) => item.id), docById)
      : emptyDeleteImpact()

    if (deletable.length) {
      const deletableIds = deletable.map((item) => item.id)
      // 刪除條件再次排除 admin（縱深防禦，避免分類後角色被改成 admin）
      const deleteResult = await Employee.deleteMany({ _id: { $in: deletableIds }, role: { $ne: 'admin' } })

      // 從這裡開始資料已經被刪除：後續任何一步失敗都不能讓整個請求回報失敗，
      // 否則使用者會以為沒刪成功，而且重試時會因為「找不到」而跳過善後。
      // 不信任 deleteMany 的數量，重新查詢哪些仍然存在。
      try {
        const survivors = await Employee.find({ _id: { $in: deletableIds } }).select('_id')
        const survivorIds = new Set((survivors ?? []).map((doc) => toEntityId(doc._id).toLowerCase()))
        deletable.forEach(({ id, doc }) => {
          if (survivorIds.has(id)) skip(id, doc, 'changed')
          else deleted.push({ id, doc })
        })
      } catch (verifyErr) {
        console.error('Bulk delete: failed to verify deletion', { error: verifyErr?.name ?? 'Error' })
        deletable.forEach((item) => deleted.push(item))
        warnings.push('無法確認刪除結果，請重新整理員工列表檢查')
      }
      if (typeof deleteResult?.deletedCount === 'number' && deleteResult.deletedCount < deleted.length) {
        warnings.push('部分員工在這次操作前已被刪除，實際刪除的人數可能少於清單')
      }

      // 留下可追溯的紀錄：只記操作者與被刪除的 _id，不含個資
      console.info('Bulk delete employees', {
        actorId,
        requested: ids.length,
        deleted: deleted.length,
        deletedIds: deleted.map((item) => item.id),
      })

      // 照片清理失敗不影響整體結果；歷史資料（出勤/薪資/排班/簽核）與單筆刪除一樣不連動刪除
      for (const { id, doc } of deleted) {
        if (!doc.photo) continue
        try {
          await deleteEmployeePhotoIfUnreferenced(doc.photo, id)
        } catch (photoErr) {
          console.error('Failed to clean up employee photo', { error: photoErr?.name ?? 'Error' })
        }
      }
    }

    // 直屬主管指向「已不存在的人」的員工：清除主管欄位。同時處理這次找不到的 id，
    // 這樣上次刪除到一半失敗之後重試，也能把當時沒做完的善後補上。
    const goneIds = [
      ...deleted.map((item) => item.id),
      ...skipped.filter((item) => item.reason === 'not_found').map((item) => item._id),
    ]
    if (goneIds.length) {
      try {
        const result = await Employee.updateMany(
          { supervisor: { $in: goneIds } },
          { $unset: { supervisor: 1 } }
        )
        unassignedSubordinates = Number(result?.modifiedCount) || 0
      } catch (unsetErr) {
        console.error('Bulk delete: failed to clear supervisor references', { error: unsetErr?.name ?? 'Error' })
        warnings.push('部分員工的直屬主管設定未能清除，請檢查原本隸屬已刪除主管的員工')
      }
    }

    res.json({
      requested: ids.length,
      deletedCount: deleted.length,
      deleted: deleted.map(({ id, doc }) => toSummary(id, doc)),
      skipped,
      unassignedSubordinates,
      impact,
      warnings,
    })
  } catch (err) {
    // 到這裡通常是刪除之前就失敗；不把資料庫的內部錯誤訊息回給前端
    console.error('Bulk delete employees failed', { error: err?.name ?? 'Error' })
    res.status(500).json({ error: '批量刪除失敗，請重新整理員工列表確認結果後再試' })
  }
}

/**
 * POST /api/employees/delete-impact（僅管理員）
 * 刪除前預覽簽核影響，不會刪除或修改任何資料。管理員與操作者本人不會被刪除，所以不列入計算。
 */
export async function previewDeleteImpact(req, res) {
  try {
    const parsed = parseBulkDeleteIds(req.body?.ids)
    if (parsed.error) return res.status(400).json({ error: parsed.error })
    const actorId = toEntityId(req.user?.id).toLowerCase()

    const found = await Employee.find({ _id: { $in: parsed.ids } }).select('_id name employeeId role')
    const docs = new Map()
    const deletableIds = []
    for (const doc of found ?? []) {
      const id = toEntityId(doc._id).toLowerCase()
      docs.set(id, doc)
      if (doc.role === 'admin' || id === actorId) continue
      deletableIds.push(id)
    }

    const impact = await computeDeleteImpact(deletableIds, docs)
    res.json({ requested: parsed.ids.length, impact })
  } catch (err) {
    console.error('Delete impact preview failed', { error: err?.name ?? 'Error' })
    res.status(500).json({ error: '無法預覽刪除影響，請稍後再試' })
  }
}

/** POST /api/employees/set-supervisors */
export async function setSupervisors(req, res) {
  try {
    const { assignments } = req.body ?? {}
    if (!Array.isArray(assignments)) return res.status(400).json({ error: '主管設定的資料格式不正確，請重新整理後再試', code: 'INVALID_ASSIGNMENTS' })

    // 先全部檢查過再寫入，避免只套用了前幾筆。
    // 每一筆的員工都要是員工編號（24 碼字串）而且找得到：以前沒帶 employee（或帶 { $ne: null } 這種查詢條件）時，
    // 更新條件變成「任何一位員工」，資料庫裡第一位員工的主管就被改掉或清掉
    for (const [index, item] of assignments.entries()) {
      const employee = item?.employee
      if (typeof employee !== 'string' || !/^[0-9a-fA-F]{24}$/.test(employee)) {
        return res.status(400).json({ error: `第 ${index + 1} 筆沒有指定員工，或員工編號格式不正確` })
      }
    }
    // 主管必須存在、可簽核，也不能是本人
    for (const item of assignments) {
      const { employee, supervisor } = item ?? {}
      const supervisorError = await checkSupervisorAssignment(supervisor, employee)
      if (supervisorError) return res.status(400).json({ error: supervisorError })
    }
    for (const [index, item] of assignments.entries()) {
      if (!(await Employee.exists({ _id: item.employee }))) {
        return res.status(400).json({ error: `找不到第 ${index + 1} 筆要設定主管的員工（可能已被刪除），請重新整理後再試` })
      }
    }

    for (const item of assignments) {
      const { employee, supervisor } = item ?? {}
      if (supervisor === undefined) continue // 沒帶 supervisor 就是不變更
      // ''、null ＝清除主管
      const clears = supervisor === null || supervisor === ''
      await Employee.updateOne({ _id: employee }, clears ? { $unset: { supervisor: 1 } } : { supervisor })
    }

    res.json({ success: true })
  } catch (err) {
    sendSafeError(req, res, err, { defaultStatus: 400, defaultMessage: '批次指派主管失敗' })
  }
}

/* ─────────────────────────────── 特休管理 API ─────────────────────────────── */

import {
  getAnnualLeaveBalance,
  getAnnualLeaveHistory,
  setAnnualLeaveQuota,
  validateAnnualLeaveRequest
} from '../services/annualLeaveService.js'

/** GET /api/employees/:id/annual-leave - 查詢員工特休餘額 */
export async function getEmployeeAnnualLeave(req, res) {
  try {
    if (!await canReadEmployeeResource(req, req.params.id)) {
      return res.status(404).json({ error: 'Not found' })
    }
    const balance = await getAnnualLeaveBalance(req.params.id)
    res.json(balance)
  } catch (err) {
    sendSafeError(req, res, err, { defaultStatus: 400, defaultMessage: '查詢特休餘額失敗' })
  }
}

/** GET /api/employees/:id/annual-leave/history - 查詢員工特休使用記錄 */
export async function getEmployeeAnnualLeaveHistory(req, res) {
  try {
    if (!await canReadEmployeeResource(req, req.params.id)) {
      return res.status(404).json({ error: 'Not found' })
    }
    const year = req.query.year ? parseInt(req.query.year) : null
    const history = await getAnnualLeaveHistory(req.params.id, year)
    res.json(history)
  } catch (err) {
    sendSafeError(req, res, err, { defaultStatus: 400, defaultMessage: '查詢特休使用記錄失敗' })
  }
}

/** PATCH /api/employees/:id/annual-leave - 設定員工特休時數（管理員）。body：{ totalHours, year }；舊的 totalDays 視為天數、乘 8 換成小時 */
export async function setEmployeeAnnualLeave(req, res) {
  try {
    const { totalHours, totalDays, year } = req.body
    const hours = totalHours !== undefined ? Number(totalHours) : (totalDays !== undefined ? daysToHours(Number(totalDays)) : undefined)
    if (hours === undefined || !(hours >= 0)) {
      return res.status(400).json({ error: '特休總時數必須是 0 以上的數字', code: 'INVALID_TOTAL_HOURS' })
    }

    const employee = await setAnnualLeaveQuota(req.params.id, hours, year)
    res.json({
      success: true,
      annualLeave: employee.annualLeave
    })
  } catch (err) {
    sendSafeError(req, res, err, { defaultStatus: 400, defaultMessage: '設定特休時數失敗' })
  }
}

/** POST /api/employees/:id/annual-leave/validate - 驗證特休申請。body：{ hours }；舊的 days 視為天數、乘 8 換成小時 */
export async function validateEmployeeAnnualLeave(req, res) {
  try {
    const { hours: bodyHours, days } = req.body
    const hours = bodyHours !== undefined ? Number(bodyHours) : (days !== undefined ? daysToHours(Number(days)) : undefined)
    if (!hours || !(hours > 0)) {
      return res.status(400).json({ error: '時數必須是大於 0 的數字', code: 'INVALID_HOURS' })
    }

    const result = await validateAnnualLeaveRequest(req.params.id, hours)
    res.json(result)
  } catch (err) {
    sendSafeError(req, res, err, { defaultStatus: 400, defaultMessage: '驗證特休申請失敗' })
  }
}
