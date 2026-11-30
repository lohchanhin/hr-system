// 字典選項的備註（例如假別的「需附診斷證明」）：員工在簽核申請選到這個選項時會看到。
// 字典的儲存（otherControlSettingsStore）與寫入驗證（otherControlSettingController）共用同一個上限與規則。
export const MAX_DICTIONARY_NOTE_LENGTH = 500

/**
 * 備註的正規化：去掉前後空白；空白或不是文字回傳 ''。
 * 超過上限時截斷：寫入時控制器已經擋下過長的備註，這裡是讀取舊資料或手動改過資料庫時的保險。
 */
export function normalizeDictionaryNote(value) {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, MAX_DICTIONARY_NOTE_LENGTH)
}
