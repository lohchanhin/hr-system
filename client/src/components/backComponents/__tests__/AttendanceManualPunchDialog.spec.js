import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ElementPlus, { ElMessage, ElMessageBox } from 'element-plus'
import AttendanceManualPunchDialog from '../AttendanceManualPunchDialog.vue'
import * as api from '../../../api'
import { buildManualPunchPayload, manualPunchErrorText, validateManualPunchForm } from '../../../utils/attendanceManualPunch'

vi.mock('../../../api', () => ({
  apiFetch: vi.fn()
}))

const EMPLOYEES = [
  { _id: 'e1', name: '張雅惠', employeeId: 'EMP-0006', status: '正職員工' },
  { _id: 'e2', name: '李美玲', employeeId: 'EMP-0002', status: '離職員工' }
]

function respond(body, ok = true, status = 200) {
  return Promise.resolve({ ok, status, json: async () => body })
}

function lastRequest() {
  const [url, options] = api.apiFetch.mock.calls.at(-1)
  return { url, method: options.method, body: JSON.parse(options.body) }
}

// el-form-item 的錯誤訊息延遲約 100ms 才顯示（Element Plus 內部的 debounce）
async function waitForFieldMessages() {
  await new Promise((resolve) => setTimeout(resolve, 150))
  await flushPromises()
}

function dialogText() {
  return document.body.querySelector('[data-test="manual-punch-dialog"]')?.textContent ?? ''
}

describe('補登打卡對話框', () => {
  let wrapper

  async function open(props = {}) {
    wrapper = mount(AttendanceManualPunchDialog, {
      attachTo: document.body,
      props: { modelValue: false, employees: EMPLOYEES, ...props },
      global: { plugins: [ElementPlus] }
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    return wrapper
  }

  async function save() {
    await wrapper.vm.submit()
    await flushPromises()
  }

  beforeEach(() => {
    // 台灣時間 2026/11/30 12:00
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-30T04:00:00.000Z'))
    api.apiFetch.mockReset()
    api.apiFetch.mockImplementation(() => respond({ _id: 'r1', source: 'manual' }, true, 201))
    vi.spyOn(ElMessage, 'success').mockImplementation(() => {})
    vi.spyOn(ElMessage, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('新增：預設今天（台灣日期）與上班簽到，時間與原因留空；員工清單可搜尋、標示離職', async () => {
    await open()
    expect(wrapper.vm.form).toEqual({ employee: '', action: 'clockIn', date: '2026-11-30', time: '', reason: '' })
    expect(dialogText()).toContain('補登打卡')
    expect(dialogText()).toContain('上班簽到')
    expect(dialogText()).toContain('下班簽退')
    expect(dialogText()).toContain('外出登記')
    const options = wrapper.findAllComponents({ name: 'ElOption' }).map((option) => option.props('label'))
    expect(options).toEqual(['張雅惠（EMP-0006）', '李美玲（EMP-0002）・離職'])
  })

  it('沒選員工、沒填時間與原因時不送出，欄位旁顯示原因', async () => {
    await open()
    wrapper.vm.form.reason = '   '
    await save()

    expect(api.apiFetch).not.toHaveBeenCalled()
    expect(wrapper.vm.errors).toEqual({ employee: '請選擇員工', action: '', date: '', time: '請輸入時間', reason: '請填寫補登原因' })
    await waitForFieldMessages()
    const text = dialogText()
    expect(text).toContain('請選擇員工')
    expect(text).toContain('請輸入時間')
    expect(text).toContain('請填寫補登原因')
    expect(wrapper.emitted('saved')).toBeUndefined()
  })

  it('時間晚於現在（台灣時間）時不送出', async () => {
    await open()
    Object.assign(wrapper.vm.form, { employee: 'e1', date: '2026-11-30', time: '12:01', reason: '忘記打卡' })
    await save()

    expect(api.apiFetch).not.toHaveBeenCalled()
    await waitForFieldMessages()
    expect(dialogText()).toContain('補登時間不可晚於現在')

    wrapper.vm.form.time = '12:00'
    await save()
    expect(api.apiFetch).toHaveBeenCalledTimes(1)
  })

  it('儲存：送出員工、動作、日期、時間與去掉空白的原因；成功後通知頁面並關閉', async () => {
    await open()
    Object.assign(wrapper.vm.form, { employee: 'e1', action: 'clockOut', date: '2026-11-29', time: '17:30', reason: '  下班忘記簽退  ' })
    await save()

    expect(lastRequest()).toEqual({
      url: '/api/attendance/manual',
      method: 'POST',
      body: { employee: 'e1', action: 'clockOut', date: '2026-11-29', time: '17:30', reason: '下班忘記簽退' }
    })
    expect(ElMessage.success).toHaveBeenCalledWith('已補登打卡')
    expect(wrapper.emitted('saved')).toHaveLength(1)
    expect(wrapper.emitted('update:modelValue').at(-1)).toEqual([false])
  })

  it('伺服器拒絕時顯示中文原因並保留對話框；權限不足的英文回應換成中文', async () => {
    await open()
    Object.assign(wrapper.vm.form, { employee: 'e1', date: '2026-11-29', time: '08:00', reason: '忘記打卡' })

    api.apiFetch.mockImplementation(() => respond({ error: '這位員工在同一分鐘已經有相同動作的打卡記錄，不需要重複補登' }, false, 409))
    await save()
    expect(document.body.querySelector('[data-test="manual-punch-error"]').textContent)
      .toContain('這位員工在同一分鐘已經有相同動作的打卡記錄')
    expect(ElMessage.error).toHaveBeenCalledWith('這位員工在同一分鐘已經有相同動作的打卡記錄，不需要重複補登')
    expect(wrapper.emitted('saved')).toBeUndefined()

    api.apiFetch.mockImplementation(() => respond({ error: 'Forbidden' }, false, 403))
    await save()
    expect(wrapper.vm.submitError).toBe('您沒有補登打卡的權限，請洽系統管理員')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('編輯：帶入台灣時間的日期、時間與原因，員工不能改；只送動作、日期、時間、原因', async () => {
    await open({
      record: {
        _id: 'r9',
        employee: { _id: 'e1', name: '張雅惠' },
        action: 'clockIn',
        // 台灣 11/29 07:58
        timestamp: '2026-11-28T23:58:00.000Z',
        remark: '忘記打卡',
        source: 'manual'
      }
    })
    expect(dialogText()).toContain('編輯補登打卡')
    expect(wrapper.vm.form).toEqual({ employee: 'e1', action: 'clockIn', date: '2026-11-29', time: '07:58', reason: '忘記打卡' })
    expect(wrapper.findComponent({ name: 'ElSelect' }).props('disabled')).toBe(true)

    wrapper.vm.form.time = '08:00'
    await save()
    expect(lastRequest()).toEqual({
      url: '/api/attendance/manual/r9',
      method: 'PUT',
      body: { action: 'clockIn', date: '2026-11-29', time: '08:00', reason: '忘記打卡' }
    })
    expect(ElMessage.success).toHaveBeenCalledWith('已儲存補登打卡')
  })

  it('有填資料時按取消要先確認；沒有變更時直接關閉', async () => {
    await open()
    const confirm = vi.spyOn(ElMessageBox, 'confirm').mockRejectedValue('cancel')
    wrapper.vm.form.reason = '忘記打卡'
    await document.body.querySelector('[data-test="manual-punch-cancel"]').click()
    await flushPromises()
    expect(confirm).toHaveBeenCalled()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()

    wrapper.vm.form.reason = ''
    confirm.mockClear()
    await document.body.querySelector('[data-test="manual-punch-cancel"]').click()
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    expect(wrapper.emitted('update:modelValue').at(-1)).toEqual([false])
  })
})

describe('補登打卡的工具函式', () => {
  it('欄位檢查：必填、HH:mm、不可晚於現在、原因長度；修改時不檢查員工', () => {
    const now = { date: '2026-11-30', time: '12:00' }
    expect(validateManualPunchForm({ employee: '', action: '', date: '', time: '', reason: ' ' }, now)).toEqual({
      employee: '請選擇員工',
      action: '請選擇動作',
      date: '請選擇日期',
      time: '請輸入時間',
      reason: '請填寫補登原因'
    })
    const ok = { employee: 'e1', action: 'breakIn', date: '2026-11-30', time: '12:00', reason: '休息忘記登記' }
    expect(validateManualPunchForm(ok, now)).toEqual({})
    expect(validateManualPunchForm({ ...ok, time: '8:00' }, now)).toEqual({ time: '時間格式請用 HH:mm' })
    expect(validateManualPunchForm({ ...ok, time: '12:01' }, now)).toEqual({ time: '補登時間不可晚於現在' })
    expect(validateManualPunchForm({ ...ok, date: '2026-12-01', time: '00:00' }, now)).toEqual({ time: '補登時間不可晚於現在' })
    expect(validateManualPunchForm({ ...ok, reason: '字'.repeat(201) }, now)).toEqual({ reason: '原因最多 200 字' })
    expect(validateManualPunchForm({ ...ok, employee: '' }, now, { editing: true })).toEqual({})
  })

  it('新增送員工，修改不送；原因去掉空白', () => {
    const form = { employee: 'e1', action: 'outing', date: '2026-11-29', time: '10:00', reason: ' 外出洽公 ' }
    expect(buildManualPunchPayload(form)).toEqual({ employee: 'e1', action: 'outing', date: '2026-11-29', time: '10:00', reason: '外出洽公' })
    expect(buildManualPunchPayload(form, { editing: true })).toEqual({ action: 'outing', date: '2026-11-29', time: '10:00', reason: '外出洽公' })
  })

  it('伺服器的中文原因原樣使用，英文或沒有原因時依狀態碼說明', () => {
    expect(manualPunchErrorText(400, { error: '請填寫補登原因' })).toBe('請填寫補登原因')
    expect(manualPunchErrorText(403, { error: 'Forbidden' })).toBe('您沒有補登打卡的權限，請洽系統管理員')
    expect(manualPunchErrorText(404, null)).toBe('找不到這筆資料，可能已被刪除，請重新查詢')
    expect(manualPunchErrorText(500, { error: 'Internal' })).toBe('儲存失敗，請稍後再試')
  })
})
