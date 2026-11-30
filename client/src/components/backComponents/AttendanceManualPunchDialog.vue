<!-- 補登打卡：管理者替忘了打卡的員工新增（或修改）一筆手動補登的打卡，時間以台灣時間輸入 -->
<template>
  <el-dialog
    :model-value="modelValue"
    :title="editing ? '編輯補登打卡' : '補登打卡'"
    width="520px"
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    :show-close="!saving"
    :before-close="handleBeforeClose"
    data-test="manual-punch-dialog"
    @open="initForm"
  >
    <el-form ref="formRef" :model="form" label-width="72px" class="manual-punch-form" @submit.prevent>
      <el-form-item label="員工" required :error="errors.employee">
        <el-select
          v-model="form.employee"
          filterable
          placeholder="輸入姓名或員工編號搜尋"
          :disabled="editing"
          :loading="employeesLoading"
          class="manual-punch-field"
          data-test="manual-punch-employee"
        >
          <el-option v-for="emp in employeeOptions" :key="emp.value" :label="emp.label" :value="emp.value" />
        </el-select>
        <div v-if="editing" class="hr-hint">補登的記錄不能更換員工；要換人請刪除後重新補登</div>
      </el-form-item>
      <el-form-item label="動作" required :error="errors.action">
        <el-radio-group v-model="form.action" data-test="manual-punch-action">
          <el-radio-button v-for="option in MANUAL_PUNCH_ACTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </el-radio-button>
        </el-radio-group>
      </el-form-item>
      <el-form-item label="日期" required :error="errors.date">
        <el-date-picker
          v-model="form.date"
          type="date"
          value-format="YYYY-MM-DD"
          format="YYYY/MM/DD"
          placeholder="選擇日期"
          :clearable="false"
          :disabled-date="isFutureDate"
          class="manual-punch-field"
          data-test="manual-punch-date"
        />
      </el-form-item>
      <el-form-item label="時間" required :error="errors.time">
        <el-time-picker
          v-model="form.time"
          format="HH:mm"
          value-format="HH:mm"
          placeholder="HH:mm"
          class="manual-punch-field"
          data-test="manual-punch-time"
        />
      </el-form-item>
      <el-form-item label="原因" required :error="errors.reason">
        <el-input
          v-model="form.reason"
          type="textarea"
          :rows="3"
          :maxlength="MANUAL_REASON_MAX_LENGTH"
          show-word-limit
          placeholder="例如：忘記打卡，經主管確認 08:00 到班"
          data-test="manual-punch-reason"
        />
      </el-form-item>
    </el-form>

    <el-alert
      v-if="submitError"
      type="error"
      :closable="false"
      show-icon
      :title="submitError"
      data-test="manual-punch-error"
    />

    <template #footer>
      <el-button :disabled="saving" data-test="manual-punch-cancel" @click="requestClose">取消</el-button>
      <el-button type="primary" :loading="saving" data-test="manual-punch-save" @click="submit">儲存</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { apiFetch } from '../../api'
import { formatTaiwanTime, taiwanDateKey } from '../../utils/dateFormatter'
import {
  MANUAL_PUNCH_ACTIONS,
  MANUAL_REASON_MAX_LENGTH,
  buildManualPunchPayload,
  manualPunchErrorText,
  validateManualPunchForm
} from '../../utils/attendanceManualPunch'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  // /api/employees/attendance-import-options 的員工（_id、name、employeeId、status）
  employees: { type: Array, default: () => [] },
  employeesLoading: { type: Boolean, default: false },
  // 要修改的補登記錄；沒有時是新增
  record: { type: Object, default: null }
})

const emit = defineEmits(['update:modelValue', 'saved'])

const FIELDS = ['employee', 'action', 'date', 'time', 'reason']

const formRef = ref(null)
const saving = ref(false)
const submitError = ref('')
const form = reactive({ employee: '', action: 'clockIn', date: '', time: '', reason: '' })
const errors = reactive(Object.fromEntries(FIELDS.map((key) => [key, ''])))
// 按過「儲存」之後，改欄位時即時更新錯誤訊息（還沒按之前不打擾）
const validated = ref(false)
// 開啟時的內容，用來判斷關閉前有沒有尚未儲存的變更
let baseline = ''

const editing = computed(() => Boolean(props.record?._id))

// 離職員工也列出來：離職前最後幾天忘了打卡，結算薪資前仍要補登
const employeeOptions = computed(() => props.employees.map((emp) => ({
  value: emp._id,
  label: `${emp.name || emp.employeeId || emp._id}${emp.employeeId ? `（${emp.employeeId}）` : ''}${emp.status === '離職員工' ? '・離職' : ''}`
})))

function nowKey() {
  const now = new Date()
  return { date: taiwanDateKey(now), time: formatTaiwanTime(now) }
}

function pad(value) {
  return String(value).padStart(2, '0')
}

// 日期選擇器給的是裝置時區的當天 00:00；和台灣的今天比較，今天以後的日期不能選
function isFutureDate(date) {
  const key = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return key > nowKey().date
}

// 欄位檢查自己做（不用 el-form 的 rules），錯誤訊息用 el-form-item 的 error 顯示在欄位下方
function validate() {
  const result = validateManualPunchForm(form, nowKey(), { editing: editing.value })
  FIELDS.forEach((key) => { errors[key] = result[key] || '' })
  return !FIELDS.some((key) => errors[key])
}

watch(form, () => {
  if (validated.value) validate()
})

function snapshot() {
  return JSON.stringify(form)
}

function initForm() {
  const record = props.record
  if (record?._id) {
    Object.assign(form, {
      employee: record.employee?._id || record.employee || '',
      action: record.action || 'clockIn',
      date: taiwanDateKey(record.timestamp),
      time: formatTaiwanTime(record.timestamp),
      reason: record.remark || ''
    })
  } else {
    // 預設今天（台灣日期）；時間留空，避免沒注意就存成錯的時間
    Object.assign(form, { employee: '', action: 'clockIn', date: nowKey().date, time: '', reason: '' })
  }
  validated.value = false
  FIELDS.forEach((key) => { errors[key] = '' })
  submitError.value = ''
  saving.value = false
  baseline = snapshot()
}

function close() {
  emit('update:modelValue', false)
}

async function confirmDiscard() {
  if (snapshot() === baseline) return true
  try {
    await ElMessageBox.confirm('有尚未儲存的變更，確定要關閉嗎？', '尚未儲存', {
      type: 'warning',
      confirmButtonText: '放棄變更',
      cancelButtonText: '繼續編輯'
    })
    return true
  } catch {
    return false
  }
}

async function requestClose() {
  if (saving.value) return
  if (await confirmDiscard()) close()
}

async function handleBeforeClose(done) {
  if (saving.value) return
  if (await confirmDiscard()) done()
}

async function scrollToFirstError() {
  await nextTick()
  const root = formRef.value?.$el
  root?.querySelector?.('.el-form-item.is-error')?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
}

async function submit() {
  if (saving.value) return
  submitError.value = ''
  validated.value = true
  if (!validate()) {
    scrollToFirstError()
    return
  }

  const payload = buildManualPunchPayload(form, { editing: editing.value })
  const url = editing.value ? `/api/attendance/manual/${props.record._id}` : '/api/attendance/manual'
  saving.value = true
  try {
    const res = await apiFetch(url, {
      method: editing.value ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const data = await res.json().catch(() => null)
    if (!res.ok) {
      submitError.value = manualPunchErrorText(res.status, data)
      ElMessage.error(submitError.value)
      return
    }
    ElMessage.success(editing.value ? '已儲存補登打卡' : '已補登打卡')
    baseline = snapshot()
    emit('saved', data)
    close()
  } catch {
    submitError.value = '儲存失敗：網路連線異常，請確認網路後再試一次'
    ElMessage.error(submitError.value)
  } finally {
    saving.value = false
  }
}

defineExpose({ form, errors, submit, submitError, initForm })
</script>

<style scoped>
.manual-punch-field {
  width: 100%;
}

/* 動作按鈕在窄螢幕換行，不撐出橫向捲軸 */
.manual-punch-form :deep(.el-radio-group) {
  flex-wrap: wrap;
}
</style>
