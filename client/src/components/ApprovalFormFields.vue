<!-- src/components/ApprovalFormFields.vue：簽核申請表單的動態欄位（申請頁與「修改並重新送出」共用） -->
<template>
  <div class="form-fields">
    <template v-for="fld in activeFields" :key="fld._id">
      <el-form-item
        :label="fld.label"
        :required="!!fld.required"
        :error="errorOf(fld)"
        :data-field-id="fld._id"
        class="form-field"
      >
        <!-- text -->
        <el-input
          v-if="fld.type_1==='text'"
          :model-value="modelValue[fld._id]"
          :placeholder="fld.placeholder || ''"
          class="field-input"
          @update:model-value="setValue(fld._id, $event)"
        />

        <!-- textarea -->
        <el-input
          v-else-if="fld.type_1==='textarea'"
          type="textarea"
          :rows="4"
          :model-value="modelValue[fld._id]"
          :placeholder="fld.placeholder || ''"
          class="field-textarea"
          @update:model-value="setValue(fld._id, $event)"
        />

        <!-- 請假「時數」（只有請假表單，leaveHours.enabled 不是 false）：以小時為單位（預設 0.5 的倍數），依起訖時間自動帶入，上限是所選期間最多可請的時數 -->
        <div v-else-if="isHoursField(fld)" class="hours-field" data-test="leave-hours-field">
          <el-input-number
            :model-value="modelValue[fld._id]"
            :min="hoursStep"
            :max="leaveHours.max"
            :step="hoursStep"
            :precision="hoursPrecision"
            :value-on-clear="null"
            :placeholder="fld.placeholder || '請假時數（小時）'"
            @update:model-value="setValue(fld._id, $event)"
          />
          <span class="hours-unit">小時</span>
          <div class="field-help">
            依起訖時間自動帶入，可調整（{{ hoursStep }} 小時為單位，每日最多 {{ leaveHours.maxHoursPerDay || 8 }} 小時）
          </div>
        </div>

        <!-- number：未填時保持空白（null），必填檢核才會生效 -->
        <el-input-number
          v-else-if="fld.type_1==='number'"
          :model-value="modelValue[fld._id]"
          :min="0"
          :step="1"
          :value-on-clear="null"
          :placeholder="fld.placeholder || '請輸入數字'"
          @update:model-value="setValue(fld._id, $event)"
        />

        <!-- select：手機上選項不多時不開搜尋（一點就跳出鍵盤，反而擋住選項） -->
        <el-select
          v-else-if="fld.type_1==='select'"
          :model-value="modelValue[fld._id]"
          :filterable="!isMobile || optionsOf(fld).length > 12"
          :placeholder="fld.placeholder || '請選擇'"
          class="field-control"
          @update:model-value="setValue(fld._id, $event)"
        >
          <el-option
            v-for="opt in optionsOf(fld)"
            :key="opt.value"
            :label="opt.label"
            :value="opt.value"
          />
        </el-select>
        <!-- 選到的選項有備註（字典項目裡設定，例如假別的「需附診斷證明」）：顯示在下拉下方，沒選或沒有備註就不顯示 -->
        <el-alert
          v-if="fld.type_1==='select' && selectedNoteOf(fld)"
          type="info"
          :closable="false"
          show-icon
          class="option-note"
          data-test="option-note"
        >
          <template #title><span class="option-note__text">{{ selectedNoteOf(fld) }}</span></template>
        </el-alert>

        <!-- checkbox：有選項是複選群組，沒有選項是單一勾選（是 / 否） -->
        <el-checkbox-group
          v-else-if="fld.type_1==='checkbox' && optionsOf(fld).length"
          :model-value="Array.isArray(modelValue[fld._id]) ? modelValue[fld._id] : []"
          @update:model-value="setValue(fld._id, $event)"
        >
          <el-checkbox v-for="opt in optionsOf(fld)" :key="opt.value" :value="opt.value">{{ opt.label }}</el-checkbox>
        </el-checkbox-group>
        <el-checkbox
          v-else-if="fld.type_1==='checkbox'"
          :model-value="!!modelValue[fld._id]"
          @update:model-value="setValue(fld._id, !!$event)"
        >{{ fld.placeholder || '是' }}</el-checkbox>

        <!-- date / time / datetime：選擇器上的時間一律當成台灣時間（見 setPickedValue）；手機不跳出鍵盤，直接點選 -->
        <el-date-picker
          v-else-if="fld.type_1==='date'"
          :model-value="pickerValue(fld)"
          type="date"
          format="YYYY/MM/DD"
          placeholder="選擇日期"
          :editable="!isMobile"
          class="field-control field-control--date"
          @update:model-value="setPickedValue(fld._id, $event)"
        />
        <el-time-picker
          v-else-if="fld.type_1==='time'"
          :model-value="pickerValue(fld)"
          format="HH:mm"
          placeholder="選擇時間"
          :editable="!isMobile"
          class="field-control field-control--date"
          @update:model-value="setPickedValue(fld._id, $event)"
        />
        <el-date-picker
          v-else-if="fld.type_1==='datetime'"
          :model-value="pickerValue(fld)"
          type="datetime"
          format="YYYY/MM/DD HH:mm"
          placeholder="選擇日期時間"
          :editable="!isMobile"
          class="field-control field-control--date"
          @update:model-value="setPickedValue(fld._id, $event)"
        />

        <div v-else-if="fld.type_1==='file'" class="file-field">
          <el-upload
            :auto-upload="false"
            :file-list="files[fld._id]"
            list-type="text"
            multiple
            :limit="MAX_ATTACHMENT_COUNT"
            :accept="ATTACHMENT_ACCEPT"
            :on-exceed="() => onFilesExceed(fld._id)"
            @update:file-list="setFiles(fld._id, $event)"
          >
            <el-button>選擇檔案</el-button>
            <template #tip>
              <div class="file-tip">最多 5 個檔案，每個 10 MB 以內（PDF、Word、Excel、圖片）</div>
            </template>
          </el-upload>
          <!-- 太大、類型不對或超過數量的檔案不會加入，直接在欄位下說明是哪一個檔案、為什麼 -->
          <ul v-if="fileProblems[fld._id]?.length" class="file-problems" data-test="file-problems">
            <li v-for="(problem, index) in fileProblems[fld._id]" :key="index">{{ problem }}</li>
          </ul>
          <div v-if="keptFor(fld).length" class="kept-attachments">
            目前附件（未選擇新檔案時會保留）：{{ keptFor(fld).map(item => item.name || '附件').join('、') }}
          </div>
        </div>

        <!-- user / department / org -->
        <el-select
          v-else-if="fld.type_1==='user'"
          :model-value="modelValue[fld._id]"
          filterable
          class="field-control"
          placeholder="選擇員工"
          @update:model-value="setValue(fld._id, $event)"
        >
          <el-option v-for="u in userOptions" :key="u.value" :label="u.label" :value="u.value" />
        </el-select>

        <el-select
          v-else-if="fld.type_1==='department'"
          :model-value="modelValue[fld._id]"
          filterable
          class="field-control"
          placeholder="選擇部門"
          @update:model-value="setValue(fld._id, $event)"
        >
          <el-option v-for="d in deptOptions" :key="d.value" :label="d.label" :value="d.value" />
        </el-select>

        <el-select
          v-else-if="fld.type_1==='org'"
          :model-value="modelValue[fld._id]"
          filterable
          class="field-control"
          placeholder="選擇機構"
          @update:model-value="setValue(fld._id, $event)"
        >
          <el-option v-for="o in orgOptions" :key="o.value" :label="o.label" :value="o.value" />
        </el-select>

        <!-- fallback -->
        <el-input
          v-else
          :model-value="modelValue[fld._id]"
          :placeholder="fld.placeholder || ''"
          @update:model-value="setValue(fld._id, $event)"
        />

        <!-- 欄位下方的補充內容（請假單：假別旁的剩餘時數、時數欄位下的超額提示） -->
        <div v-if="$slots['field-extra']" class="field-extra">
          <slot name="field-extra" :field="fld" />
        </div>
      </el-form-item>
    </template>
  </div>
</template>

<script setup>
import { computed, reactive } from 'vue'
import { normalizeFieldOptions, pickerDateToTaipeiInstant, taipeiInstantToPickerDate } from '../utils/approvalDisplay'
import { ATTACHMENT_ACCEPT, MAX_ATTACHMENT_COUNT, checkAttachmentFile, isActiveField, isLeaveHoursField } from '../utils/approvalForm'
import { useIsMobile } from '../utils/useIsMobile'

const props = defineProps({
  // 請假單的時數欄位設定：enabled 為 false 表示這張表單不是請假表單（例如客戶自建的加班／補休表單），
  // 「時數」就是一般的數字欄位；max 是所選期間最多可請的時數（讀得出起訖時間才有），其餘取自假別規則
  leaveHours: {
    type: Object,
    default: () => ({ enabled: true, max: undefined, maxHoursPerDay: 8, minUnitHours: 0.5 }),
  },
  fields: { type: Array, default: () => [] },
  modelValue: { type: Object, default: () => ({}) },
  files: { type: Object, default: () => ({}) },
  // 重新送出時，原本已上傳的附件（{ [fieldId]: [{ name, url }] }）
  keptAttachments: { type: Object, default: () => ({}) },
  userOptions: { type: Array, default: () => [] },
  deptOptions: { type: Array, default: () => [] },
  orgOptions: { type: Array, default: () => [] },
  // 欄位的錯誤訊息（{ [fieldId]: '請填寫…' }），顯示在欄位下方
  errors: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['update:modelValue', 'update:files'])

const activeFields = computed(() => props.fields.filter(isActiveField))
// 只有請假表單才用 0.5 小時為單位的時數輸入框；加班一天可以超過 8 小時，不能被請假的每日上限夾住
const isHoursField = (field) => props.leaveHours?.enabled !== false && isLeaveHoursField(field)
const hoursStep = computed(() => (Number(props.leaveHours?.minUnitHours) > 0 ? Number(props.leaveHours.minUnitHours) : 0.5))
const hoursPrecision = computed(() => {
  const text = String(hoursStep.value)
  return text.includes('.') ? text.split('.')[1].length : 0
})
const optionsOf = (field) => normalizeFieldOptions(field)
// 目前選到的選項的備註（下拉欄位）；沒選、選項不在清單裡或沒有備註時回傳空字串
const selectedNoteOf = (field) => {
  const value = props.modelValue[field._id]
  if (value === undefined || value === null || value === '') return ''
  const option = optionsOf(field).find(opt => String(opt.value) === String(value))
  return option?.note || ''
}
const keptFor = (field) => {
  const kept = props.keptAttachments?.[field._id]
  return Array.isArray(kept) ? kept : []
}

const isMobile = useIsMobile()
const errorOf = (field) => {
  const message = props.errors?.[field._id]
  return typeof message === 'string' ? message : ''
}

function setValue(fieldId, value) {
  emit('update:modelValue', { ...props.modelValue, [fieldId]: value })
}

// 日期／時間選擇器：表單資料存的是時間點（Date 或 ISO 字串），選擇器上顯示與點選的年月日時分一律是台灣時間
const pickerValue = (field) => taipeiInstantToPickerDate(props.modelValue[field._id])
function setPickedValue(fieldId, value) {
  setValue(fieldId, pickerDateToTaipeiInstant(value))
}

// 附件：選檔當下就檢查大小與類型（伺服器的限制相同），不合的檔案不加入並說明原因，不必等到送出才失敗
const fileProblems = reactive({})
function setFiles(fieldId, list) {
  const accepted = []
  const problems = []
  for (const item of Array.isArray(list) ? list : []) {
    const problem = checkAttachmentFile(item?.raw || item)
    if (problem) problems.push(problem)
    else accepted.push(item)
  }
  fileProblems[fieldId] = problems
  emit('update:files', { ...props.files, [fieldId]: accepted })
}
function onFilesExceed(fieldId) {
  fileProblems[fieldId] = [`最多 ${MAX_ATTACHMENT_COUNT} 個檔案，請先移除不需要的檔案再選擇`]
}
</script>

<style scoped>
.form-field {
  margin-bottom: 20px;
}

.field-input,
.field-textarea {
  border-radius: 8px;
}

/* 下拉與日期時間：桌機固定寬度，手機佔滿整列（不出現橫向捲軸） */
.field-control {
  width: 100%;
  max-width: 320px;
}
.field-control--date {
  max-width: 260px;
}
.form-field :deep(.el-date-editor.field-control) {
  width: 100%;
}
.field-extra {
  flex: 0 0 100%;
  width: 100%;
}
/* 選項備註：和下拉同寬（手機佔滿整列），多行備註保留換行 */
.option-note {
  flex: 0 0 100%;
  margin-top: 8px;
  max-width: 320px;
}
.option-note__text {
  white-space: pre-line;
  word-break: break-word;
  font-weight: normal;
  line-height: 1.6;
}
.file-field {
  width: 100%;
}
.file-problems {
  margin: 4px 0 0;
  padding-left: 18px;
  color: var(--el-color-danger, #f56c6c);
  font-size: 12px;
  line-height: 1.6;
}

@media (max-width: 767px) {
  .form-field {
    margin-bottom: 16px;
  }
  .field-control,
  .field-control--date,
  .option-note {
    max-width: none;
  }
  /* 點擊區至少 44px */
  .form-field :deep(.el-input__wrapper),
  .form-field :deep(.el-select__wrapper) {
    min-height: 44px;
  }
  .form-field :deep(.el-input-number) {
    width: 180px;
  }
}

.hours-unit {
  margin-left: 8px;
  color: #606266;
}

.field-help,
.file-tip,
.kept-attachments {
  color: #64748b;
  font-size: 12px;
  line-height: 1.6;
}
</style>
