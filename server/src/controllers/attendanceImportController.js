import ExcelJS from 'exceljs'
import { StringDecoder } from 'node:string_decoder'
import { Readable } from 'stream'
import { TextDecoder } from 'util'
import mongoose from 'mongoose'
import AttendanceRecord from '../models/AttendanceRecord.js'
import Employee from '../models/Employee.js'
import { punchMinuteKey } from '../services/attendancePunchService.js'

const DEFAULT_COLUMN_MAPPINGS = Object.freeze({
  userId: 'USERID',
  timestamp: 'CHECKTIME',
  type: 'CHECKTYPE',
  remark: 'REMARK',
  name: 'NAME'
})

const REQUIRED_MAPPING_KEYS = ['userId', 'timestamp', 'type']

const TYPE_MAPPINGS = {
  I: 'clockIn',
  O: 'clockOut',
  '上班簽到': 'clockIn',
  '下班簽退': 'clockOut',
  '上班': 'clockIn',
  '下班': 'clockOut',
  // 打卡機記錄不區分平日/加班，加班費另由簽核單申請計算，故視同一般上下班簽到退。
  '加班簽到': 'clockIn',
  '加班簽退': 'clockOut'
}

const SUPPORTED_ACTIONS = new Set(['clockIn', 'clockOut', 'outing', 'breakIn'])

const DEFAULT_TIMEZONE = 'Asia/Taipei'

const PREVIEW_SAMPLE_LIMIT = 50
// 回傳「有問題的列」（失敗、重複、找不到員工）的上限；超過時回應帶 issuesTruncated: true
const ISSUE_ROW_LIMIT = 5000
const RAW_CELL_DISPLAY_LENGTH = 60
const INSERT_BATCH_SIZE = 500
// 一批裡超過這麼多位員工、時間又橫跨超過這麼久，比對既有打卡時改成逐列查自己那一分鐘（見 flushPending）
const SCATTERED_BATCH_EMPLOYEES = 5
const SCATTERED_BATCH_SPAN_MS = 3 * 24 * 60 * 60 * 1000

const ENCODING_UTF8 = 'utf8'
const ENCODING_UTF8_BOM = 'utf8-bom'
const ENCODING_UTF16LE = 'utf16le'
const ENCODING_UTF16BE = 'utf16be'

// 匯入途中寫入（或比對既有打卡）失敗：和「檔案讀不了」分開回報
class AttendanceStoreError extends Error {
  constructor(cause) {
    super('考勤資料寫入失敗')
    this.name = 'AttendanceStoreError'
    this.cause = cause
  }
}

class MissingColumnError extends Error {
  constructor(columns) {
    super('匯入檔案缺少必要欄位')
    this.name = 'MissingColumnError'
    this.columns = columns
  }
}

/* 錯誤說明裡引用的儲存格原文（太長的截斷）；空白回傳空字串 */
function displayRawCell(value) {
  if (value === null || value === undefined) return ''
  let text
  if (value instanceof Date) text = Number.isNaN(value.getTime()) ? '無效的日期' : value.toISOString()
  else if (typeof value === 'object') text = JSON.stringify(value)
  else text = String(value)
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > RAW_CELL_DISPLAY_LENGTH ? `${text.slice(0, RAW_CELL_DISPLAY_LENGTH)}…` : text
}

function parseJsonField(value, fallback) {
  if (!value) return fallback
  if (typeof value === 'object') return value
  try {
    const parsed = JSON.parse(value)
    return parsed ?? fallback
  } catch (error) {
    return fallback
  }
}

function toPlainCellValue(cell) {
  if (!cell) return ''
  // Excel 的日期時間儲存格：ExcelJS 給的是 Date（以 UTC 表示檔案裡的時間），直接交給 parseTimestamp。
  // 以前先取 cell.text，日期儲存格會變成「Tue Nov 10 2026 16:00:00 GMT+0800 (...)」這種字串，每一列都回「CHECKTIME 格式不支援」
  if (cell.value instanceof Date) return cell.value
  if (cell.value && typeof cell.value === 'object' && cell.value.result instanceof Date) return cell.value.result
  if (cell.text !== undefined) return String(cell.text).trim()
  if (cell.value === null || cell.value === undefined) return ''
  if (cell.value instanceof Date) return cell.value
  if (typeof cell.value === 'object' && cell.value.result !== undefined) {
    return typeof cell.value.result === 'string'
      ? cell.value.result.trim()
      : cell.value.result
  }
  if (typeof cell.value === 'string') return cell.value.trim()
  return cell.value
}

function excelSerialToDate(serial) {
  if (typeof serial !== 'number') return null
  const excelEpoch = new Date(Date.UTC(1899, 11, 30))
  const millis = Math.round(serial * 24 * 60 * 60 * 1000)
  if (Number.isNaN(millis)) return null
  return new Date(excelEpoch.getTime() + millis)
}

function normalizeIdentifier(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  return String(value).trim()
}

function detectBufferEncoding(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 2) {
    return ENCODING_UTF8
  }

  const first = buffer[0]
  const second = buffer[1]

  if (first === 0xff && second === 0xfe) {
    return ENCODING_UTF16LE
  }
  if (first === 0xfe && second === 0xff) {
    return ENCODING_UTF16BE
  }
  if (buffer.length >= 3 && first === 0xef && second === 0xbb && buffer[2] === 0xbf) {
    return ENCODING_UTF8_BOM
  }

  return ENCODING_UTF8
}

// 內容是有效的 UTF-8（含純英數）回傳 null；不是的話當成 Big5 解碼，解不出來（執行環境沒有 Big5）也回傳 null，維持原本的讀法
function decodeBig5WhenNotUtf8(buffer) {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    return null
  } catch {
    // 不是 UTF-8
  }
  try {
    return new TextDecoder('big5').decode(buffer)
  } catch {
    return null
  }
}

function createUploadStreamFactory(buffer, { isCsv }) {
  if (!isCsv) {
    return () => Readable.from([buffer])
  }

  const encoding = detectBufferEncoding(buffer)

  if (encoding === ENCODING_UTF16LE || encoding === ENCODING_UTF16BE) {
    const decoder = new TextDecoder(encoding === ENCODING_UTF16LE ? 'utf-16le' : 'utf-16be')
    let text = decoder.decode(buffer)
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1)
    }
    const normalized = text
    return () => Readable.from([normalized])
  }

  let payload = buffer
  if (encoding === ENCODING_UTF8_BOM) {
    payload = buffer.slice(3)
  } else {
    // 沒有 BOM、內容又不是有效的 UTF-8：台灣的考勤機與 Excel「另存 CSV」常見的是 Big5（ANSI）。
    // 以前一律當 UTF-8 讀，中文變成亂碼：姓名對不到員工、「上班簽到」無法判斷，「下午 05:30」還會被當成清晨 05:30 存進去
    const big5Text = decodeBig5WhenNotUtf8(buffer)
    if (big5Text !== null) {
      return () => Readable.from([big5Text])
    }
  }

  return () => {
    const stream = Readable.from([payload])
    stream.setEncoding('utf8')
    return stream
  }
}

// 每個時區的 Intl.DateTimeFormat 只建一次：每一列（而且檔案會讀兩遍）都重建的話，5 萬筆的檔案光建 formatter 就要好幾秒
const zoneFormatters = new Map()

function getZoneFormatter(timeZone) {
  let formatter = zoneFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
    zoneFormatters.set(timeZone, formatter)
  }
  return formatter
}

function createDateFromParts(parts, timeZone) {
  const { year, month, day, hour = 0, minute = 0, second = 0 } = parts
  if (!year || !month || !day) return null
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second)
  const baseDate = new Date(naiveUtc)
  const formatter = getZoneFormatter(timeZone)
  const partsResult = formatter.formatToParts(baseDate).reduce((acc, part) => {
    if (part.type !== 'literal') acc[part.type] = part.value
    return acc
  }, {})
  const tzUtc = Date.UTC(
    Number(partsResult.year),
    Number(partsResult.month) - 1,
    Number(partsResult.day),
    Number(partsResult.hour) === 24 ? 0 : Number(partsResult.hour),
    Number(partsResult.minute),
    Number(partsResult.second)
  )
  const offset = tzUtc - baseDate.getTime()
  return new Date(naiveUtc - offset)
}

function processHourWithAmPm(hour, ampmIndicator) {
  let hourNumber = Number(hour)
  if (Number.isNaN(hourNumber)) {
    return null
  }
  if (ampmIndicator === 'AM' && hourNumber === 12) {
    hourNumber = 0
  } else if (ampmIndicator === 'PM' && hourNumber < 12) {
    // 已經是 24 小時制又帶「下午」（例如 下午 17:30）時不再加 12，否則會變成隔天清晨
    hourNumber += 12
  }
  return hourNumber
}

const DATE_TIME_RANGE_ERROR = '打卡時間的日期或時間超出範圍'

// 月、日、時、分、秒都要在合理範圍內。Date.UTC 會自動進位（2/30 變 3/2、13 月變隔年 1 月、24:00 變隔天），
// 不檢查的話打錯的日期會被悄悄存成另一天的打卡
function isValidDateTimeParts(year, month, day, hour, minute, second) {
  if (![year, month, day, hour, minute, second].every(Number.isInteger)) return false
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) return false
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return false
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59
}

// 民國年（2 到 3 位數）換成西元年
function toGregorianYear(year) {
  const value = Number(year)
  return String(year).length <= 3 ? value + 1911 : value
}

function createDateResult(year, month, day, hour, minute, second, timeZone) {
  if (!isValidDateTimeParts(Number(year), Number(month), Number(day), Number(hour), Number(minute), second ? Number(second) : 0)) {
    return { value: null, error: DATE_TIME_RANGE_ERROR }
  }
  return {
    value: createDateFromParts(
      {
        year: Number(year),
        month: Number(month),
        day: Number(day),
        hour,
        minute: Number(minute),
        second: second ? Number(second) : 0
      },
      timeZone
    ),
    error: null
  }
}

function parseDateTimeString(value, timeZone) {
  if (typeof value !== 'string') {
    return { value: null, error: '打卡時間不是文字' }
  }
  const text = value.trim()
  if (!text) {
    return { value: null, error: '打卡時間是空白' }
  }

  // 20261110083000／202611100830（考勤機常見的緊湊格式）：長度 12 或 14 的純數字，不是 Excel 序號
  const compactMatch = text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/)
  if (compactMatch) {
    const [, year, month, day, hour, minute, second] = compactMatch
    return createDateResult(year, month, day, Number(hour), minute, second, timeZone)
  }

  // 民國 115 年 11 月 10 日、2026年11月10日、115.11.10、2026.11.10 先整理成 年/月/日；小數秒（08:00:00.000）捨去
  const normalizedText = text
    .replace(/^(?:中華民國|民國)\s*/, '')
    .replace(/^(\d{2,4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/, '$1/$2/$3 ')
    .replace(/^(\d{2,4})\.(\d{1,2})\.(\d{1,2})(?=\s|T|$)/, '$1/$2/$3')
    .replace(/(:\d{2}:\d{2})[.,]\d{1,6}/, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  const textWithoutT = normalizedText.replace('T', ' ')

  // 只有日期（沒有時間）：當天 00:00。以前交給 new Date() 解析，結果會隨伺服器的時區不同（台灣時區的主機上 2026/11/10 變成前一天 16:00）
  const dateOnlyMatch = textWithoutT.match(/^(\d{3,4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch
    return createDateResult(toGregorianYear(year), month, day, 0, '0', '0', timeZone)
  }

  const ampmMatch = textWithoutT.match(
    /^(?<year>\d{3,4})[-/](?<month>\d{1,2})[-/](?<day>\d{1,2})\s*(?:(?<prefix>上午|下午)\s*)?(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2}))?\s*(?<suffix>上午|下午|AM|PM)?$/i
  )
  if (ampmMatch?.groups) {
    const { month, day, hour, minute, second, prefix, suffix } = ampmMatch.groups
    const year = toGregorianYear(ampmMatch.groups.year)
    const indicator = prefix ?? suffix
    let normalizedIndicator = null
    if (indicator) {
      if (indicator === '上午') normalizedIndicator = 'AM'
      else if (indicator === '下午') normalizedIndicator = 'PM'
      else normalizedIndicator = indicator.toUpperCase()
    }

    const hourNumber = processHourWithAmPm(hour, normalizedIndicator)
    if (hourNumber === null) {
      return { value: null, error: '打卡時間的時、分不正確' }
    }

    return createDateResult(year, month, day, hourNumber, minute, second, timeZone)
  }

  // Flexible pattern to handle corrupted AM/PM indicators (e.g., "下��" instead of "下午")
  // Pattern explanation:
  // - [^\d\s:]+: Captures non-digit, non-space, non-colon characters (the corrupted indicator)
  // - Allows spaces before and after the indicator for flexibility
  // - This catches cases where encoding issues corrupt Chinese characters
  const flexibleMatch = textWithoutT.match(
    /^(?<year>\d{3,4})[-/](?<month>\d{1,2})[-/](?<day>\d{1,2})\s+(?<indicator>[^\d\s:]+)?\s*(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2}))?$/
  )
  if (flexibleMatch?.groups) {
    const { month, day, hour, minute, second, indicator } = flexibleMatch.groups
    const year = toGregorianYear(flexibleMatch.groups.year)
    let normalizedIndicator = null
    
    if (indicator) {
      const indicatorUpper = indicator.toUpperCase()
      // Check for valid AM/PM indicators
      if (indicator === '上午' || indicatorUpper === 'AM') {
        normalizedIndicator = 'AM'
      } else if (indicator === '下午' || indicatorUpper === 'PM') {
        normalizedIndicator = 'PM'
      } else if (indicator.includes('上')) {
        // Corrupted "上午" (morning) - Use includes() to detect "上" anywhere in corrupted string
        // e.g., "上��", "��上", "上�午" all contain "上" and likely mean AM
        normalizedIndicator = 'AM'
      } else if (indicator.includes('下')) {
        // Corrupted "下午" (afternoon/evening) - Use includes() to detect "下" anywhere
        // e.g., "下��", "��下", "下�午" all contain "下" and likely mean PM
        normalizedIndicator = 'PM'
      } else if (indicatorUpper.startsWith('A')) {
        normalizedIndicator = 'AM'
      } else if (indicatorUpper.startsWith('P')) {
        normalizedIndicator = 'PM'
      }
    }

    const hourNumber = processHourWithAmPm(hour, normalizedIndicator)
    if (hourNumber === null) {
      return { value: null, error: '打卡時間的時、分不正確' }
    }

    return createDateResult(year, month, day, hourNumber, minute, second, timeZone)
  }

  const hasTimezone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(text)
  if (hasTimezone) {
    const parsed = new Date(text)
    if (Number.isNaN(parsed.getTime())) {
      return { value: null, error: '打卡時間含時區但格式不正確' }
    }
    return { value: parsed, error: null }
  }

  const usMatch = textWithoutT.match(
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM|上午|下午)?)?$/i
  )
  if (usMatch) {
    const [, month, day, year, hour = '0', minute = '0', second = '0', marker] = usMatch
    const indicator = marker ? ({ 上午: 'AM', 下午: 'PM' }[marker] || marker.toUpperCase()) : null
    return createDateResult(year, month, day, processHourWithAmPm(hour, indicator), minute, second, timeZone)
  }

  // 其他寫法（例如 Nov 10 2026 08:00）：沒有時區資訊的字串 JavaScript 以伺服器的時區解析，所以取回的也要是本地時間的年月日時分，
  // 才是檔案上寫的時間；以前取 UTC 的欄位，伺服器時區不是 UTC 時整批差了好幾個小時
  const parsedLocal = /^\d/.test(normalizedText) ? new Date(NaN) : new Date(normalizedText)
  if (!Number.isNaN(parsedLocal.getTime())) {
    return createDateResult(
      parsedLocal.getFullYear(),
      parsedLocal.getMonth() + 1,
      parsedLocal.getDate(),
      parsedLocal.getHours(),
      parsedLocal.getMinutes(),
      String(parsedLocal.getSeconds()),
      timeZone
    )
  }

  return { value: null, error: '打卡時間格式不支援' }
}

export function parseTimestamp(value, timeZone) {
  if (value === null || value === undefined) {
    return { value: null, error: '缺少打卡時間' }
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return { value: null, error: '打卡時間不是有效的日期' }
    }
    // Excel 的時間是小數（一天的幾分之幾），換算後可能是 07:59:59.999：四捨五入到秒
    const rounded = new Date(Math.round(value.getTime() / 1000) * 1000)
    const parts = {
      year: rounded.getUTCFullYear(),
      month: rounded.getUTCMonth() + 1,
      day: rounded.getUTCDate(),
      hour: rounded.getUTCHours(),
      minute: rounded.getUTCMinutes(),
      second: rounded.getUTCSeconds()
    }
    const converted = createDateFromParts(parts, timeZone)
    if (!converted) {
      return { value: null, error: '打卡時間無法轉換為指定時區' }
    }
    return { value: converted, error: null }
  }
  if (typeof value === 'number') {
    const asDate = excelSerialToDate(value)
    if (asDate) {
      return parseTimestamp(asDate, timeZone)
    }
    const epochDate = new Date(value)
    if (Number.isNaN(epochDate.getTime())) {
      return { value: null, error: '打卡時間的數字不是有效的 Excel 日期' }
    }
    return { value: epochDate, error: null }
  }
  if (typeof value === 'string') {
    const numericLike = value.trim()
    if (/^[+-]?\d+(?:\.\d+)?$/.test(numericLike) && !/^\d{12}(?:\d{2})?$/.test(numericLike)) {
      const numericValue = Number(numericLike)
      if (!Number.isNaN(numericValue)) {
        return parseTimestamp(numericValue, timeZone)
      }
    }
    const direct = parseDateTimeString(value, timeZone)
    if (direct.value) {
      return direct
    }
    return { value: null, error: direct.error }
  }
  return { value: null, error: '打卡時間格式不支援' }
}
function normalizeAction(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return ''
    if (text === '1') return 'clockIn'
    if (text === '0') return 'clockOut'
    // Check for Chinese text mappings first
    if (TYPE_MAPPINGS[text]) return TYPE_MAPPINGS[text]
    const upper = text.toUpperCase()
    if (TYPE_MAPPINGS[upper]) return TYPE_MAPPINGS[upper]
    if (SUPPORTED_ACTIONS.has(text)) return text
    if (SUPPORTED_ACTIONS.has(upper.charAt(0).toLowerCase() + upper.slice(1))) {
      return upper.charAt(0).toLowerCase() + upper.slice(1)
    }
    if (SUPPORTED_ACTIONS.has(upper.toLowerCase())) return upper.toLowerCase()
  }
  if (typeof value === 'number') {
    if (value === 1) return 'clockIn'
    if (value === 0) return 'clockOut'
  }
  return ''
}

function collectCandidate(identifier, hints, sets) {
  if (!identifier) return
  const text = identifier.trim()
  if (!text) return
  const { employeeIds, emails, objectIds, names } = sets
  if (hints === 'email' || text.includes('@')) {
    emails.add(text.toLowerCase())
  }
  if (hints === '_id') {
    if (mongoose.Types.ObjectId.isValid(text)) objectIds.add(text)
    return
  }
  if (mongoose.Types.ObjectId.isValid(text)) {
    objectIds.add(text)
  }
  if (hints === 'employeeId') {
    employeeIds.add(text)
    return
  }
  if (hints === 'name') {
    names.add(text)
    return
  }
  employeeIds.add(text)
}

function resolveEmployeeByCompositeKey(identifier, name, employeeMaps) {
  // First try composite key (employeeId + name)
  if (identifier && name) {
    const compositeKey = `${identifier}|${name}`
    const employee = employeeMaps.byCompositeKey.get(compositeKey)
    if (employee) return employee
  }
  
  // If composite key fails, try identifier alone
  if (identifier) {
    const byId = employeeMaps.byEmployeeId.get(identifier) ||
                 employeeMaps.byEmail.get(identifier.toLowerCase()) ||
                 employeeMaps.byObjectId.get(identifier)
    if (byId) return byId
  }
  
  // 這個編號有好幾位員工、又分不出是哪一位：不再用姓名猜，交給管理者指定
  if (identifier && employeeMaps.ambiguousEmployeeIds?.has(identifier)) return null

  // If name is provided and identifier lookup failed, try name alone but only if there's exactly one match
  if (name) {
    const nameMatches = employeeMaps.byName.get(name)
    if (nameMatches && nameMatches.length === 1) {
      return nameMatches[0]
    }
  }
  
  return null
}

function resolveMappedEmployee(mapping, maps) {
  if (!mapping) return null
  if (typeof mapping === 'string') {
    const key = mapping.trim()
    if (!key) return null
    return (
      maps.byObjectId.get(key) ||
      maps.byEmployeeId.get(key) ||
      maps.byEmail.get(key.toLowerCase()) ||
      null
    )
  }
  if (typeof mapping !== 'object') return null
  if (mapping.action === 'ignore') return 'ignore'
  if (typeof mapping._id === 'string') {
    const target = mapping._id.trim()
    if (target) return maps.byObjectId.get(target) || null
  }
  if (typeof mapping.id === 'string') {
    const target = mapping.id.trim()
    if (target) return maps.byObjectId.get(target) || null
  }
  if (typeof mapping.employeeId === 'string') {
    const target = mapping.employeeId.trim()
    if (target) return maps.byEmployeeId.get(target) || null
  }
  if (typeof mapping.email === 'string') {
    const target = mapping.email.trim().toLowerCase()
    if (target) return maps.byEmail.get(target) || null
  }
  if (typeof mapping.value === 'string') {
    return resolveMappedEmployee(mapping.value, maps)
  }
  return null
}

// 員工編號沒有唯一限制：離職後編號被沿用、同一個人重新到職另建一筆資料時，同一個編號會有好幾位員工。
// 只有一位不是離職員工就用他；分不出來的回傳 null（列為缺少對應員工，由管理者在匯入畫面指定），
// 以前是後讀到的那一位蓋掉前面的，打卡可能整批記到已離職的那一筆資料上
function pickUnambiguousEmployee(candidates = []) {
  if (candidates.length <= 1) return candidates[0] ?? null
  const active = candidates.filter(employee => employee?.status !== '離職員工')
  return active.length === 1 ? active[0] : null
}

function collapseCandidates(candidatesByKey, ambiguousKeys = null) {
  const resolved = new Map()
  candidatesByKey.forEach((candidates, key) => {
    const employee = pickUnambiguousEmployee(candidates)
    if (employee) resolved.set(key, employee)
    else if (ambiguousKeys) ambiguousKeys.add(key)
  })
  return resolved
}

function pushCandidate(map, key, employee) {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push(employee)
}

function buildEmployeeMaps(employees = []) {
  const employeeIdCandidates = new Map()
  const byEmail = new Map()
  const byObjectId = new Map()
  const byName = new Map()
  const compositeCandidates = new Map()

  employees.forEach(employee => {
    const id = String(employee._id)
    byObjectId.set(id, employee)
    if (employee.employeeId) {
      const empId = String(employee.employeeId).trim()
      pushCandidate(employeeIdCandidates, empId, employee)
      // Create composite key: employeeId + name
      if (employee.name) {
        const compositeKey = `${empId}|${String(employee.name).trim()}`
        pushCandidate(compositeCandidates, compositeKey, employee)
      }
    }
    if (employee.email) {
      byEmail.set(String(employee.email).trim().toLowerCase(), employee)
    }
    if (employee.name) {
      const name = String(employee.name).trim()
      // Store all employees with the same name in an array
      if (!byName.has(name)) {
        byName.set(name, [])
      }
      byName.get(name).push(employee)
    }
  })

  const ambiguousEmployeeIds = new Set()
  const byEmployeeId = collapseCandidates(employeeIdCandidates, ambiguousEmployeeIds)
  const byCompositeKey = collapseCandidates(compositeCandidates)
  return { byEmployeeId, byEmail, byObjectId, byName, byCompositeKey, ambiguousEmployeeIds }
}

function registerHeader(headerMap, header, colNumber) {
  if (header === null || header === undefined) return
  const text = String(header).trim()
  if (!text) return
  headerMap.set(text, colNumber)
  headerMap.set(text.toUpperCase(), colNumber)
}

function buildHeaderMapFromRow(row) {
  const headerMap = new Map()
  row.eachCell((cell, colNumber) => {
    const value = toPlainCellValue(cell)
    if (value !== undefined && value !== null) {
      registerHeader(headerMap, value, colNumber)
    }
  })
  return headerMap
}

function buildHeaderMapFromValues(values = []) {
  const headerMap = new Map()
  values.forEach((value, index) => {
    if (value !== undefined && value !== null) {
      registerHeader(headerMap, value, index + 1)
    }
  })
  return headerMap
}

function findMissingColumns(headerMap, mappings) {
  return REQUIRED_MAPPING_KEYS
    .map(key => ({ key, header: mappings[key] }))
    .filter(({ header }) => typeof header === 'string' && header.trim())
    .filter(({ header }) => {
      const original = header.trim()
      const upper = original.toUpperCase()
      return !headerMap.has(original) && !headerMap.has(upper)
    })
    .map(({ key, header }) => `${key} (${header})`)
}

function getColumnIndex(headerMap, header) {
  if (typeof header !== 'string') return null
  const trimmed = header.trim()
  if (!trimmed) return null
  if (headerMap.has(trimmed)) return headerMap.get(trimmed)
  const upper = trimmed.toUpperCase()
  if (headerMap.has(upper)) return headerMap.get(upper)
  return null
}

function isMeaningfulValue(value) {
  if (value === null || value === undefined) return false
  if (typeof value === 'string') return value.trim().length > 0
  if (value instanceof Date) return true
  return true
}

function buildRowRecord({
  rowNumber,
  headerMap,
  headerPairs,
  timezone,
  getValue
}) {
  const extracted = {}
  let hasValue = false
  headerPairs.forEach(([key, header]) => {
    if (typeof header !== 'string' || !header.trim()) return
    const col = getColumnIndex(headerMap, header)
    if (!col) return
    const value = getValue(col)
    extracted[key] = value
    if (!hasValue && isMeaningfulValue(value)) {
      hasValue = true
    }
  })

  if (!hasValue) {
    return null
  }

  const userIdRaw = extracted.userId
  const nameRaw = extracted.name
  const timestampRaw = extracted.timestamp
  const typeRaw = extracted.type
  const remarkRaw = extracted.remark

  const identifier = normalizeIdentifier(userIdRaw)
  const name = normalizeIdentifier(nameRaw)
  const action = normalizeAction(typeRaw)
  const timestampResult = parseTimestamp(timestampRaw, timezone)

  return {
    rowNumber,
    identifier,
    name,
    rawUserId: userIdRaw,
    rawName: nameRaw,
    action,
    rawAction: typeRaw,
    timestamp: timestampResult.value,
    timestampError: timestampResult.error,
    rawTimestamp: timestampRaw,
    remark: remarkRaw ?? ''
  }
}

// 欄位分隔符號：一般是逗號；考勤機匯出的文字檔常以 Tab 分隔（標題列沒有逗號、卻有 Tab 時就用 Tab）
function detectCsvDelimiter(headerLine) {
  const text = String(headerLine ?? '')
  return !text.includes(',') && text.includes('\t') ? '\t' : ','
}

function parseCsvLine(line, delimiter = ',') {
  const result = []
  let current = ''
  let inQuotes = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"'
        index += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (char === delimiter && !inQuotes) {
      result.push(current)
      current = ''
    } else {
      current += char
    }
  }
  result.push(current)
  return result.map(value => (typeof value === 'string' ? value.trim() : value))
}

async function iterateXlsxRecords({ createStream, headerPairs, mappings, timezone, onRow }) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.read(createStream())
  const worksheet = workbook.worksheets[0]
  if (!worksheet) return

  const headerMap = buildHeaderMapFromRow(worksheet.getRow(1))
  const missingColumns = findMissingColumns(headerMap, mappings)
  if (missingColumns.length) {
    throw new MissingColumnError(missingColumns)
  }

  const maxRow = worksheet.actualRowCount || worksheet.rowCount
  for (let rowNumber = 2; rowNumber <= maxRow; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber)
    const getValue = col => toPlainCellValue(row.getCell(col))
    const record = buildRowRecord({
      rowNumber,
      headerMap,
      headerPairs,
      timezone,
      getValue
    })
    if (!record) continue
    // eslint-disable-next-line no-await-in-loop
    await onRow(record)
  }
}

// 把 createUploadStreamFactory 產生的串流（已處理 BOM 與 UTF-16）整個讀成文字
async function readStreamText(stream) {
  const decoder = new StringDecoder('utf8')
  let text = ''
  for await (const chunk of stream) {
    text += typeof chunk === 'string' ? chunk : decoder.write(chunk)
  }
  return text + decoder.end()
}

// 依換行切成一行一行，與原本的 readline 相同：\r\n、\n、單獨的 \r 都算換行，檔案最後的換行不多出一行空白列
function splitCsvLines(text) {
  if (!text) return []
  const lines = text.split(/\r\n|\n|\r/)
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

async function iterateCsvRecords({ createStream, headerPairs, mappings, timezone, onRow }) {
  // 不用 readline 的 async iterator：Node 24 上整個檔案只有一個 chunk、超過約 1024 行的 CSV
  // 會在讀到一半時丟出「readline was closed」（5000 筆的檔案預覽、匯入都回 400「無法讀取匯入檔案」）。
  // 改成先讀成文字再逐行處理，引號、BOM、編碼的處理與原本相同（引號內不支援換行，與原本一樣）。
  const lines = splitCsvLines(await readStreamText(createStream()))

  let headerMap = null
  let rowNumber = 0
  let delimiter = ','
  for (const line of lines) {
    rowNumber += 1
    if (!headerMap) {
      delimiter = detectCsvDelimiter(line)
      const headers = parseCsvLine(line, delimiter)
      headerMap = buildHeaderMapFromValues(headers)
      const missingColumns = findMissingColumns(headerMap, mappings)
      if (missingColumns.length) {
        throw new MissingColumnError(missingColumns)
      }
      continue
    }

    if (!line || !line.trim()) {
      continue
    }

    const values = parseCsvLine(line, delimiter)
    const getValue = col => {
      const value = values[col - 1]
      if (value === undefined || value === null) return ''
      return typeof value === 'string' ? value : String(value)
    }
    const record = buildRowRecord({
      rowNumber,
      headerMap,
      headerPairs,
      timezone,
      getValue
    })
    if (!record) continue
    // eslint-disable-next-line no-await-in-loop
    await onRow(record)
  }
}

async function iterateRecords({
  createStream,
  isCsv,
  headerPairs,
  mappings,
  timezone,
  onRow
}) {
  if (isCsv) {
    await iterateCsvRecords({ createStream, headerPairs, mappings, timezone, onRow })
    return
  }
  await iterateXlsxRecords({ createStream, headerPairs, mappings, timezone, onRow })
}

// 可以匯入考勤的角色：與路由（attendanceRoutes 的 authorizeRoles）及手動補登相同。以前這裡只放行 admin，人資管理員在路由放行後仍被擋下
const ATTENDANCE_IMPORT_ROLES = new Set(['admin', 'hr_admin'])

export async function importAttendanceRecords(req, res) {
  if (!req.user || !ATTENDANCE_IMPORT_ROLES.has(req.user.role)) {
    res.status(403).json({ error: '僅限管理者或人資管理員匯入考勤資料', message: '僅限管理者或人資管理員匯入考勤資料' })
    return
  }

  if (!req.file || !req.file.buffer) {
    res.status(400).json({ message: '缺少上傳檔案' })
    return
  }

  const mappingsPayload = parseJsonField(req.body?.mappings, DEFAULT_COLUMN_MAPPINGS)
  const mappings = { ...DEFAULT_COLUMN_MAPPINGS, ...(mappingsPayload || {}) }

  const missingMappingKeys = REQUIRED_MAPPING_KEYS.filter(key => {
    const header = mappings[key]
    return typeof header !== 'string' || !header.trim()
  })
  if (missingMappingKeys.length) {
    res.status(400).json({
      message: '欄位對應缺少必要欄位',
      errors: missingMappingKeys.map(key => `缺少欄位對應：${key}`)
    })
    return
  }

  const optionPayload = parseJsonField(req.body?.options, {})
  const dryRun = Boolean(optionPayload?.dryRun)
  const requestedTimezone = typeof optionPayload?.timezone === 'string' && optionPayload.timezone.trim()
    ? optionPayload.timezone.trim()
    : DEFAULT_TIMEZONE

  let timezone = DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: requestedTimezone })
    timezone = requestedTimezone
  } catch (error) {
    timezone = DEFAULT_TIMEZONE
  }

  const userMappingPayload = parseJsonField(req.body?.userMappings, {}) || {}
  const ignoreList = parseJsonField(req.body?.ignoreUsers, []) || []
  const ignoreSet = new Set(
    Array.isArray(ignoreList)
      ? ignoreList.map(value => normalizeIdentifier(value)).filter(Boolean)
      : []
  )

  const headerPairs = Object.entries(mappings)
  const isCsv =
    req.file.mimetype === 'text/csv' || req.file.originalname?.toLowerCase().endsWith('.csv')

  const streamFactory = createUploadStreamFactory(req.file.buffer, { isCsv })

  const identifiers = new Set()
  const names = new Set()
  let totalRowsFirstPass = 0
  try {
    await iterateRecords({
      createStream: streamFactory,
      isCsv,
      headerPairs,
      mappings,
      timezone,
      onRow: record => {
        totalRowsFirstPass += 1
        if (record.identifier) {
          identifiers.add(record.identifier)
        }
        if (record.name) {
          names.add(record.name)
        }
      }
    })
  } catch (error) {
    if (error instanceof MissingColumnError) {
      res.status(400).json({
        message: '匯入檔案缺少必要欄位',
        errors: error.columns.map(name => `找不到欄位：${name}`)
      })
      return
    }
    res.status(400).json({ message: '無法讀取匯入檔案', errors: [error.message] })
    return
  }

  if (!totalRowsFirstPass) {
    res.status(400).json({ message: '匯入檔案沒有資料', errors: [] })
    return
  }

  const mappingEntries = new Map()
  Object.entries(userMappingPayload).forEach(([key, value]) => {
    const normalized = normalizeIdentifier(key)
    if (normalized) {
      mappingEntries.set(normalized, value)
    }
  })

  const employeeIdSet = new Set()
  const emailSet = new Set()
  const objectIdSet = new Set()
  const nameSet = new Set()

  identifiers.forEach(identifier =>
    collectCandidate(identifier, null, {
      employeeIds: employeeIdSet,
      emails: emailSet,
      objectIds: objectIdSet,
      names: nameSet
    })
  )
  names.forEach(name =>
    collectCandidate(name, 'name', {
      employeeIds: employeeIdSet,
      emails: emailSet,
      objectIds: objectIdSet,
      names: nameSet
    })
  )
  mappingEntries.forEach(value => {
    if (!value) return
    if (typeof value === 'string') {
      collectCandidate(value, null, {
        employeeIds: employeeIdSet,
        emails: emailSet,
        objectIds: objectIdSet,
        names: nameSet
      })
      return
    }
    if (typeof value === 'object') {
      if (typeof value._id === 'string') {
        collectCandidate(value._id, '_id', {
          employeeIds: employeeIdSet,
          emails: emailSet,
          objectIds: objectIdSet,
          names: nameSet
        })
      }
      if (typeof value.id === 'string') {
        collectCandidate(value.id, '_id', {
          employeeIds: employeeIdSet,
          emails: emailSet,
          objectIds: objectIdSet,
          names: nameSet
        })
      }
      if (typeof value.employeeId === 'string') {
        collectCandidate(value.employeeId, 'employeeId', {
          employeeIds: employeeIdSet,
          emails: emailSet,
          objectIds: objectIdSet,
          names: nameSet
        })
      }
      if (typeof value.email === 'string') {
        collectCandidate(value.email, 'email', {
          employeeIds: employeeIdSet,
          emails: emailSet,
          objectIds: objectIdSet,
          names: nameSet
        })
      }
      if (typeof value.value === 'string') {
        collectCandidate(value.value, null, {
          employeeIds: employeeIdSet,
          emails: emailSet,
          objectIds: objectIdSet,
          names: nameSet
        })
      }
    }
  })

  const queryConditions = []
  if (employeeIdSet.size) {
    queryConditions.push({ employeeId: { $in: Array.from(employeeIdSet) } })
  }
  if (emailSet.size) {
    queryConditions.push({ email: { $in: Array.from(emailSet) } })
  }
  if (objectIdSet.size) {
    queryConditions.push({ _id: { $in: Array.from(objectIdSet) } })
  }
  if (nameSet.size) {
    queryConditions.push({ name: { $in: Array.from(nameSet) } })
  }

  let employees = []
  if (queryConditions.length) {
    employees = await Employee.find({ $or: queryConditions })
      .select('_id name email employeeId status')
      .lean()
  }
  const employeeMaps = buildEmployeeMaps(employees)

  const missingUserMap = new Map()
  const previewSamples = []
  const uniqueUsers = new Set()
  let readyCount = 0
  let missingCount = 0
  let ignoredCount = 0
  let errorCount = 0
  let duplicateCount = 0
  let importedCount = 0
  let totalRows = 0
  // 匯入只新增、不修改也不刪除既有的打卡（線上打卡、先前匯入的指紋記錄都保留）。
  // 同一位員工、同一個動作、同一分鐘的打卡視為重複：資料庫已經有（不論來源）或同一個檔案裡出現過，就略過並計入「重複略過」，
  // 所以同一個檔案再匯入一次不會多出任何記錄。預覽（dryRun）也會比對，讓管理者先看到會略過幾筆。
  const seenPunchKeys = new Set()
  const pendingRows = []

  // 有問題的列（驗證失敗、找不到員工、重複略過）全部列出（最多 ISSUE_ROW_LIMIT 筆，超過時 issuesTruncated）：
  // 以前只有預覽的前 50 筆看得到原因，第 51 列以後哪幾列沒匯入、為什麼，畫面上都查不到
  const issueRows = []
  let issueCount = 0
  const recordIssue = (sampleEntry) => {
    issueCount += 1
    if (issueRows.length < ISSUE_ROW_LIMIT) issueRows.push(sampleEntry)
  }

  const markDuplicate = (sampleEntry, reason) => {
    duplicateCount += 1
    sampleEntry.status = 'duplicate'
    sampleEntry.duplicateReason = reason
    recordIssue(sampleEntry)
  }

  const flushPending = async () => {
    if (!pendingRows.length) return
    const rows = pendingRows.splice(0, pendingRows.length)
    const employeeIds = new Set()
    let minTime = Number.POSITIVE_INFINITY
    let maxTime = Number.NEGATIVE_INFINITY
    rows.forEach(({ doc }) => {
      employeeIds.add(String(doc.employee))
      const time = doc.timestamp.getTime()
      if (time < minTime) minTime = time
      if (time > maxTime) maxTime = time
    })
    const minuteMs = 60 * 1000
    const minuteStart = time => Math.floor(time / minuteMs) * minuteMs
    // 這一批的時間範圍很長、員工又多（檔案沒有依時間或員工排序）時，「這批員工 × 整段時間」幾乎是整個檔案期間的所有打卡，
    // 每一批都重讀一次（5 萬筆的亂序檔案重複匯入要將近一分鐘）。這時改成只查每一列自己那一分鐘。
    const scattered = employeeIds.size > SCATTERED_BATCH_EMPLOYEES && maxTime - minTime > SCATTERED_BATCH_SPAN_MS
    const existingFilter = scattered
      ? {
          $or: rows.map(({ doc }) => ({
            employee: doc.employee,
            timestamp: {
              $gte: new Date(minuteStart(doc.timestamp.getTime())),
              $lt: new Date(minuteStart(doc.timestamp.getTime()) + minuteMs)
            }
          }))
        }
      : {
          employee: { $in: Array.from(employeeIds) },
          timestamp: {
            $gte: new Date(minuteStart(minTime)),
            $lt: new Date(minuteStart(maxTime) + minuteMs)
          }
        }
    const existing = await AttendanceRecord.find(existingFilter)
      .select('employee action timestamp')
      .lean()
    const existingKeys = new Set(
      (existing || []).map(item => punchMinuteKey(item.employee, item.action, item.timestamp))
    )

    const toInsert = []
    rows.forEach(({ doc, key, sampleEntry }) => {
      if (existingKeys.has(key)) {
        markDuplicate(sampleEntry, '系統已有同一時間（同一分鐘）的打卡記錄')
        return
      }
      toInsert.push(doc)
    })
    if (!dryRun && toInsert.length) {
      await AttendanceRecord.insertMany(toInsert)
      importedCount += toInsert.length
    }
  }

  const processRow = async record => {
    totalRows += 1
    if (record.identifier) uniqueUsers.add(record.identifier)

    const timestampIso =
      record.timestamp instanceof Date ? record.timestamp.toISOString() : null

    const sampleEntry = {
      rowNumber: record.rowNumber,
      userId: record.identifier,
      rawUserId: record.rawUserId,
      action: record.action,
      rawAction: record.rawAction,
      timestamp: timestampIso,
      rawTimestamp: record.rawTimestamp,
      remark: record.remark,
      timestampError: record.timestampError ?? null
    }

    // 錯誤說明用畫面上的欄位名稱（員工編號／打卡時間／打卡類型）並附上檔案裡的原文，人資才找得到是哪一格寫錯
    const errors = []
    if (!record.identifier) {
      errors.push('缺少員工編號')
    }
    if (!record.timestamp) {
      const rawTimestamp = displayRawCell(record.rawTimestamp)
      const reason = record.timestampError || '打卡時間無法解析'
      errors.push(rawTimestamp ? `${reason}：「${rawTimestamp}」` : '缺少打卡時間')
    }
    if (!record.action) {
      const rawAction = displayRawCell(record.rawAction)
      errors.push(rawAction ? `無法判斷打卡類型：「${rawAction}」（可用 I／O、上班簽到／下班簽退）` : '缺少打卡類型')
    }

    if (errors.length) {
      errorCount += 1
      sampleEntry.errors = errors
      sampleEntry.status = 'error'
      recordIssue(sampleEntry)
      console.error('attendance-import: validation failed', {
        rowNumber: record.rowNumber,
        userId: record.identifier || null,
        rawUserId: record.rawUserId ?? null,
        rawAction: record.rawAction ?? null,
        rawTimestamp: record.rawTimestamp ?? null,
        timestampError: record.timestampError ?? null,
        errors
      })
    } else if (ignoreSet.has(record.identifier)) {
      ignoredCount += 1
      sampleEntry.errors = []
      sampleEntry.status = 'ignored'
    } else {
      const mapping = mappingEntries.get(record.identifier)
      const mappedEmployee = resolveMappedEmployee(mapping, employeeMaps)

      if (mappedEmployee === 'ignore') {
        ignoredCount += 1
        sampleEntry.errors = []
        sampleEntry.status = 'ignored'
      } else {
        const employee =
          mappedEmployee ||
          resolveEmployeeByCompositeKey(record.identifier, record.name, employeeMaps)

        if (!employee) {
          missingCount += 1
          sampleEntry.errors = []
          sampleEntry.status = 'missing'
          recordIssue(sampleEntry)
          const missingEntry = missingUserMap.get(record.identifier) || {
            identifier: record.identifier,
            count: 0,
            rows: [],
            samples: [],
            // 員工編號重複、無法判斷是哪一位時附上原因，匯入畫面的「缺少對應員工」清單可以直接指定
            ...(employeeMaps.ambiguousEmployeeIds.has(record.identifier)
              ? { reason: '這個員工編號有多位員工使用，請指定要對應的員工' }
              : {})
          }
          missingEntry.count += 1
          missingEntry.rows.push(record.rowNumber)
          if (missingEntry.samples.length < 5) {
            missingEntry.samples.push({
              timestamp: sampleEntry.timestamp,
              action: sampleEntry.action,
              remark: sampleEntry.remark
            })
          }
          missingUserMap.set(record.identifier, missingEntry)
          console.warn('attendance-import: employee not found', {
            rowNumber: record.rowNumber,
            userId: record.identifier,
            rawUserId: record.rawUserId ?? null,
            rawAction: record.rawAction ?? null,
            rawTimestamp: record.rawTimestamp ?? null,
            reason: '找不到對應員工'
          })
        } else {
          readyCount += 1
          sampleEntry.errors = []
          sampleEntry.status = 'ready'
          sampleEntry.employee = {
            _id: String(employee._id),
            name: employee.name || '',
            email: employee.email || '',
            employeeId: employee.employeeId || ''
          }

          const key = punchMinuteKey(employee._id, record.action, record.timestamp)
          if (seenPunchKeys.has(key)) {
            markDuplicate(sampleEntry, '檔案中已有同一時間（同一分鐘）的打卡')
          } else {
            seenPunchKeys.add(key)
            pendingRows.push({
              key,
              sampleEntry,
              doc: {
                employee: employee._id,
                action: record.action,
                timestamp: record.timestamp,
                remark: record.remark ?? '',
                source: 'import'
              }
            })
            if (pendingRows.length >= INSERT_BATCH_SIZE) {
              try {
                await flushPending()
              } catch (error) {
                throw new AttendanceStoreError(error)
              }
            }
          }
        }
      }
    }

    if (previewSamples.length < PREVIEW_SAMPLE_LIMIT) {
      previewSamples.push(sampleEntry)
    }
  }

  try {
    await iterateRecords({
      createStream: streamFactory,
      isCsv,
      headerPairs,
      mappings,
      timezone,
      onRow: processRow
    })
  } catch (error) {
    if (error instanceof MissingColumnError) {
      res.status(400).json({
        message: '匯入檔案缺少必要欄位',
        errors: error.columns.map(name => `找不到欄位：${name}`)
      })
      return
    }
    if (error instanceof AttendanceStoreError) {
      // 超過一批（500 筆）的檔案在中途寫入失敗：以前回 400「無法讀取匯入檔案」，看不出前面幾批其實已經存進去了
      console.error('attendance-import: failed to store records', error.cause?.name ?? 'Error')
      res.status(500).json({
        message: dryRun || !importedCount
          ? '考勤資料寫入失敗，請稍後再試'
          : `考勤資料寫入失敗：已新增 ${importedCount} 筆，其餘尚未匯入；請稍後用同一個檔案再匯入一次（已有的打卡會自動略過）`,
        errors: [],
        summary: { importedCount: dryRun ? 0 : importedCount, duplicateCount }
      })
      return
    }
    res.status(400).json({ message: '無法讀取匯入檔案', errors: [error.message] })
    return
  }

  if (!totalRows) {
    res.status(400).json({ message: '匯入檔案沒有資料', errors: [] })
    return
  }

  try {
    await flushPending()
  } catch (error) {
    console.error('attendance-import: failed to store records', error?.name ?? 'Error')
    res.status(500).json({
      message: '考勤資料寫入失敗，請稍後再試',
      errors: [],
      summary: { importedCount: dryRun ? 0 : importedCount, duplicateCount }
    })
    return
  }

  // readyCount 是已對應到員工的筆數（含重複略過）；duplicateCount 是其中與既有打卡或檔案內重複而略過的筆數
  const summary = {
    totalRows,
    readyCount,
    missingCount,
    ignoredCount,
    errorCount,
    duplicateCount,
    uniqueUserCount: uniqueUsers.size,
    importedCount: dryRun ? 0 : importedCount
  }

  const response = {
    dryRun,
    timezone,
    summary,
    preview: previewSamples,
    // 所有有問題的列（依列號排序，最多 ISSUE_ROW_LIMIT 筆）；欄位與 preview 的每一列相同
    issues: issueRows.sort((a, b) => (a.rowNumber ?? 0) - (b.rowNumber ?? 0)),
    issueCount,
    issuesTruncated: issueCount > issueRows.length,
    missingUsers: Array.from(missingUserMap.values())
  }

  if (!dryRun) {
    const failureReasons = []
    if (errorCount) {
      failureReasons.push(`${errorCount} 筆資料驗證失敗`)
    }
    if (missingCount) {
      failureReasons.push(`${missingCount} 筆資料缺少對應員工`)
    }
    if (ignoredCount && !readyCount) {
      failureReasons.push(`${ignoredCount} 筆資料被設定為忽略`)
    }
    if (!failureReasons.length && !readyCount) {
      failureReasons.push('沒有任何可匯入的資料')
    }

    // 全部都是已經有的打卡（例如同一個檔案再匯入一次）：不是錯誤，只是沒有新資料
    if (summary.importedCount === 0 && duplicateCount && !failureReasons.length) {
      response.message = `沒有新的打卡記錄：${duplicateCount} 筆與既有打卡記錄重複，已略過`
      res.json(response)
      return
    }
    if (duplicateCount) {
      failureReasons.push(`${duplicateCount} 筆與既有打卡記錄重複，已略過`)
    }

    if (summary.importedCount === 0) {
      const baseMessage = errorCount > 0 ? '匯入失敗' : '所有資料均未匯入'
      const detail = failureReasons.join('、')
      response.message = detail ? `${baseMessage}：${detail}` : baseMessage
      if (failureReasons.length) {
        response.failureReasons = failureReasons
      }
      const statusCode = errorCount > 0 || readyCount === 0 ? 400 : 200
      res.status(statusCode).json(response)
      return
    }
  }

  if (!dryRun && missingUserMap.size) {
    response.message = '部分資料因缺少對應員工未匯入'
  } else if (!dryRun) {
    response.message = '考勤資料匯入完成'
  } else {
    response.message = '預覽成功'
  }
  if (!dryRun && duplicateCount) {
    response.message += `（新增 ${importedCount} 筆，重複略過 ${duplicateCount} 筆）`
  }

  res.json(response)
}
