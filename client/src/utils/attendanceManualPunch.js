// 出勤管理的「補登打卡」：管理者替員工補一筆打卡（後端 POST／PUT／DELETE /api/attendance/manual，記錄的來源為 manual）。
// 時間一律是台灣時間的日期（YYYY-MM-DD）與時間（HH:mm），由伺服器換算成時間點。

// 與後端 AttendanceRecord.action 相同的四種動作
export const MANUAL_PUNCH_ACTIONS = Object.freeze([
  { value: 'clockIn', label: '上班簽到' },
  { value: 'clockOut', label: '下班簽退' },
  { value: 'outing', label: '外出登記' },
  { value: 'breakIn', label: '休息' }
])

export const MANUAL_REASON_MAX_LENGTH = 200

const HAS_CHINESE_RE = /[㐀-鿿＀-￯]/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export function isValidPunchTime(value) {
  return TIME_RE.test(String(value ?? ''))
}

/**
 * 檢查補登的欄位，回傳 { 欄位: 錯誤訊息 }（沒有錯誤是空物件）。
 * now 是台灣時間的 { date: 'YYYY-MM-DD', time: 'HH:mm' }：補登時間不可晚於現在（伺服器也會再檢查一次）
 */
export function validateManualPunchForm(form, now, { editing = false } = {}) {
  const errors = {}
  if (!editing && !form.employee) errors.employee = '請選擇員工'
  if (!MANUAL_PUNCH_ACTIONS.some((option) => option.value === form.action)) errors.action = '請選擇動作'
  if (!form.date) errors.date = '請選擇日期'
  if (!form.time) errors.time = '請輸入時間'
  else if (!isValidPunchTime(form.time)) errors.time = '時間格式請用 HH:mm'
  else if (form.date && now && `${form.date} ${form.time}` > `${now.date} ${now.time}`) errors.time = '補登時間不可晚於現在'
  const reason = String(form.reason ?? '').trim()
  if (!reason) errors.reason = '請填寫補登原因'
  else if (reason.length > MANUAL_REASON_MAX_LENGTH) errors.reason = `原因最多 ${MANUAL_REASON_MAX_LENGTH} 字`
  return errors
}

/** 送給伺服器的資料：原因去掉頭尾空白；修改時不送員工（補登的記錄不能換人） */
export function buildManualPunchPayload(form, { editing = false } = {}) {
  const payload = {
    action: form.action,
    date: form.date,
    time: form.time,
    reason: String(form.reason ?? '').trim()
  }
  return editing ? payload : { employee: form.employee, ...payload }
}

/**
 * 伺服器回應轉成給使用者看的中文訊息：伺服器的中文原因原樣顯示；
 * 權限不足（角色檢查回的是英文 Forbidden）等沒有中文原因的情況依狀態碼說明
 */
export function manualPunchErrorText(status, data, fallback = '儲存失敗，請稍後再試') {
  const text = typeof data?.error === 'string' ? data.error.trim() : ''
  if (text && HAS_CHINESE_RE.test(text)) return text
  if (status === 401) return '登入已逾時，請重新登入'
  if (status === 403) return '您沒有補登打卡的權限，請洽系統管理員'
  if (status === 404) return '找不到這筆資料，可能已被刪除，請重新查詢'
  if (status === 409) return '同一分鐘已經有相同動作的打卡記錄'
  return fallback
}
