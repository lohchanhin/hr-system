<template>
  <div class="schedule-overview-page">
    <PageHeader title="班表總覽" subtitle="依機構、部門與小單位檢視每月排班" />

    <!-- 一列工具列：篩選在左、匯出在右 -->
    <div class="hr-toolbar overview-toolbar">
      <el-date-picker
        v-model="selectedMonth"
        type="month"
        value-format="YYYY-MM"
        format="YYYY/MM"
        placeholder="選擇月份"
        aria-label="月份"
        :clearable="false"
        class="filter-control filter-control--month"
        @change="triggerOverviewReload"
      />
      <!-- 週檢視一次看 7 天；月檢視把整個月放在同一張表（橫向捲動、姓名固定在左邊） -->
      <el-radio-group v-model="viewMode" class="view-mode-switch" aria-label="檢視方式" data-test="view-mode-switch">
        <el-radio-button value="week" data-test="view-mode-week">週檢視</el-radio-button>
        <el-radio-button value="month" data-test="view-mode-month">月檢視</el-radio-button>
      </el-radio-group>
      <el-select
        v-model="selectedOrganization"
        placeholder="全部機構"
        aria-label="機構"
        clearable
        class="filter-control"
        @change="onOrganizationChange"
      >
        <el-option
          v-for="org in organizations"
          :key="org._id || org.id"
          :label="org.name"
          :value="toId(org._id || org.id)"
        />
      </el-select>
      <el-select
        v-model="selectedDepartment"
        placeholder="全部部門"
        aria-label="部門"
        clearable
        class="filter-control"
        @change="onDepartmentChange"
      >
        <el-option
          v-for="dept in filteredDepartments"
          :key="dept._id"
          :label="dept.name"
          :value="toId(dept._id)"
        />
      </el-select>
      <el-select
        v-model="selectedSubDepartment"
        placeholder="全部小單位"
        aria-label="小單位"
        clearable
        class="filter-control"
        @change="triggerOverviewReload"
      >
        <el-option
          v-for="unit in filteredSubDepartments"
          :key="unit._id"
          :label="unit.name"
          :value="toId(unit._id)"
        />
      </el-select>
      <span v-if="hasOverviewData" class="overview-count" data-test="overview-count">{{ overviewEmployeeCount }} 位人員</span>
      <span class="hr-toolbar__spacer"></span>
      <el-button
        data-test="export-excel"
        :loading="exportLoading && exportFormat === 'excel'"
        :disabled="isExportDisabled"
        @click="handleExport('excel')"
      >
        匯出 Excel
      </el-button>
      <el-button
        data-test="export-pdf"
        :loading="exportLoading && exportFormat === 'pdf'"
        :disabled="isExportDisabled"
        @click="handleExport('pdf')"
      >
        匯出 PDF
      </el-button>
    </div>

    <el-alert
      v-if="errorMessage"
      type="error"
      :closable="false"
      show-icon
      class="message-block"
    >
      {{ errorMessage }}
      <el-button link type="primary" class="retry-button" data-test="overview-retry" @click="retryLoad">重新載入</el-button>
    </el-alert>

    <el-skeleton v-if="loading" animated :rows="4" class="overview-skeleton" />

    <!-- 載入失敗時只顯示錯誤訊息，不再同時顯示「沒有資料」 -->
    <p v-else-if="!hasOverviewData && !errorMessage" class="hr-empty empty-state" data-test="overview-empty">
      這個月份與範圍沒有班表。請調整上方的月份或篩選條件；班表在前台「排班管理」建立。
    </p>

    <div v-else-if="hasOverviewData" class="overview-results">
      <el-collapse v-model="activeOrganizations" class="organization-collapse">
        <el-collapse-item
          v-for="org in overviewData"
          :key="org.id"
          :name="org.id"
          class="organization-block"
          data-test="organization-block"
        >
          <template #title>
            <header class="organization-header">
              <h2 class="organization-title">{{ org.name }}</h2>
              <span class="organization-meta">{{ org.departments.length }} 個部門</span>
            </header>
          </template>

          <el-collapse v-model="activeDepartments[org.id]" class="department-collapse">
            <el-collapse-item
              v-for="dept in org.departments"
              :key="dept.id"
              :name="dept.id"
              class="department-block"
              data-test="department-block"
            >
              <template #title>
                <header class="department-header">
                  <h3 class="department-title">{{ dept.name }}</h3>
                  <span class="department-meta">{{ dept.subDepartments.length }} 個小單位</span>
                </header>
              </template>

              <div
                v-for="unit in dept.subDepartments"
                :key="unit.id"
                class="unit-card"
                data-test="subdepartment-block"
              >
                <div class="unit-header">
                  <h4 class="unit-title">{{ unit.name }}</h4>
                  <span class="unit-meta">{{ unit.employees.length }} 位人員</span>
                </div>
                <div class="unit-toolbar">
                  <div v-if="!isMonthView" class="day-window-controls" data-test="day-window-controls">
                    <el-button size="small" :disabled="dayWindowStart <= 0" @click="moveDayWindow(-dayWindowSize)">
                      前 {{ dayWindowSize }} 天
                    </el-button>
                    <span class="day-window-range">{{ visibleDayRangeLabel }}</span>
                    <el-button
                      size="small"
                      :disabled="dayWindowStart + dayWindowSize >= days.length"
                      @click="moveDayWindow(dayWindowSize)"
                    >
                      後 {{ dayWindowSize }} 天
                    </el-button>
                  </div>
                  <el-select
                    :model-value="unitPageSize(unit)"
                    size="small"
                    class="unit-page-size"
                    @change="size => setUnitPageSize(unit, size)"
                  >
                    <el-option :value="25" label="25 筆/頁" />
                    <el-option :value="50" label="50 筆/頁" />
                    <el-option :value="100" label="100 筆/頁" />
                  </el-select>
                </div>
                <div class="unit-table-wrapper">
                  <el-table
                    :data="getUnitPageRows(unit)"
                    border
                    stripe
                    class="overview-table"
                    :class="{ 'overview-table--month': isMonthView }"
                    :key="`${unit.id}-table-${viewMode}`"
                  >
                    <el-table-column prop="name" label="姓名" fixed="left" :min-width="isMonthView ? 110 : 140">
                      <template #default="{ row }">
                        <div class="overview-person">
                          <EmployeeAvatar :employee="row" :size="24" class="overview-person-avatar" />
                          <span>{{ row.name }}</span>
                        </div>
                      </template>
                    </el-table-column>
                    <el-table-column prop="title" label="職稱" :min-width="isMonthView ? 90 : 140" />
                    <el-table-column
                      v-for="day in visibleDays"
                      :key="`${unit.id}-${day}`"
                      :label="formatDayLabel(day)"
                      :min-width="isMonthView ? 56 : 110"
                      :class-name="isWeekendDay(day) ? 'is-weekend' : ''"
                      :label-class-name="isWeekendDay(day) ? 'is-weekend' : ''"
                      :align="isMonthView ? 'center' : 'left'"
                    >
                      <!-- 月檢視的欄位窄：表頭分兩行（日期、星期） -->
                      <template v-if="isMonthView" #header>
                        <span class="month-day-head" data-test="month-day-head">
                          <span class="month-day-head__date">{{ formatDayNumber(day) }}</span>
                          <span class="month-day-head__weekday">{{ formatWeekday(day) }}</span>
                        </span>
                      </template>
                      <template #default="{ row }">
                        <span class="shift-label" :class="{ empty: !row.entries[day], 'shift-label--compact': isMonthView }">
                          {{ row.entries[day] || '—' }}
                        </span>
                      </template>
                    </el-table-column>
                  </el-table>
                </div>
                <el-pagination
                  v-if="getUnitRows(unit).length > unitPageSize(unit)"
                  class="unit-pagination"
                  background
                  layout="prev, pager, next"
                  :page-size="unitPageSize(unit)"
                  :current-page="unitCurrentPage(unit)"
                  :total="getUnitRows(unit).length"
                  @current-change="page => setUnitCurrentPage(unit, page)"
                />
              </div>
            </el-collapse-item>
          </el-collapse>
        </el-collapse-item>
      </el-collapse>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import dayjs from 'dayjs'
import { ElMessage } from 'element-plus'
import { apiFetch } from '@/api'
import EmployeeAvatar from '@/components/EmployeeAvatar.vue'
import PageHeader from '@/components/PageHeader.vue'

const selectedMonth = ref(dayjs().format('YYYY-MM'))
const selectedOrganization = ref('')
const selectedDepartment = ref('')
const selectedSubDepartment = ref('')

const organizations = ref([])
const departments = ref([])
const subDepartments = ref([])

const loading = ref(false)
const errorMessage = ref('')
const days = ref([])
const overviewData = ref([])
const referenceLoaded = ref(false)
const exportLoading = ref(false)
const exportFormat = ref('')
const activeOrganizations = ref([])
const activeDepartments = ref({})
const unitRowsMap = ref({})
const unitPageMap = ref({})
const unitPageSizeMap = ref({})
const dayWindowSize = 7
const dayWindowStart = ref(0)
let requestSequence = 0

// 週檢視／月檢視：記在這台瀏覽器，下次打開沿用。
// 無痕視窗或封鎖網站資料時 localStorage 會丟錯，讀寫失敗就用預設的週檢視，不影響頁面
const VIEW_MODE_STORAGE_KEY = 'hr.scheduleOverview.viewMode'

function readStoredViewMode() {
  try {
    return window.localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'month' ? 'month' : 'week'
  } catch (error) {
    return 'week'
  }
}

const viewMode = ref(readStoredViewMode())
const isMonthView = computed(() => viewMode.value === 'month')

watch(viewMode, mode => {
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode)
  } catch (error) {
    // 存不了就只在這次瀏覽有效
  }
})

const toId = value => {
  if (!value && value !== 0) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    if (value?._id) return String(value._id)
    if (value?.id) return String(value.id)
  }
  return String(value)
}

const filteredDepartments = computed(() => {
  const targetOrg = selectedOrganization.value
  if (!targetOrg) return departments.value
  return departments.value.filter(dept => toId(dept.organization) === targetOrg)
})

const filteredSubDepartments = computed(() => {
  const targetDept = selectedDepartment.value
  const targetOrg = selectedOrganization.value
  return subDepartments.value.filter(sub => {
    const parentId = toId(sub.department)
    if (targetDept) {
      return parentId === targetDept
    }
    if (!targetOrg) return true
    const dept = departments.value.find(item => toId(item._id) === parentId)
    return dept ? toId(dept.organization) === targetOrg : false
  })
})

const hasOverviewData = computed(() => {
  return overviewData.value.some(org =>
    org.departments.some(dept => dept.subDepartments.some(unit => unit.employees.length))
  )
})

// 目前列出的人數（工具列上的一個數字）：同一個人出現在多個小單位（例如支援其他單位的班）只算一次
const overviewEmployeeCount = computed(() => {
  const seen = new Set()
  overviewData.value.forEach(org => {
    org.departments.forEach(dept => {
      dept.subDepartments.forEach(unit => {
        unit.employees.forEach(emp => seen.add(emp.id || `name:${emp.name || ''}`))
      })
    })
  })
  return seen.size
})

const isExportDisabled = computed(() => {
  return !selectedMonth.value || loading.value || exportLoading.value || !referenceLoaded.value
})

const visibleDays = computed(() => {
  if (isMonthView.value) return days.value
  return days.value.slice(dayWindowStart.value, dayWindowStart.value + dayWindowSize)
})

const visibleDayRangeLabel = computed(() => {
  if (!visibleDays.value.length) return '無日期'
  const first = formatDayLabel(visibleDays.value[0])
  const last = formatDayLabel(visibleDays.value[visibleDays.value.length - 1])
  return `${first} - ${last}`
})

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六']

// 日期欄的標題：月/日（星期）
const formatDayLabel = day => {
  const date = dayjs(day)
  if (!date.isValid()) return day
  return `${date.format('MM/DD')}(${WEEKDAY_LABELS[date.day()]})`
}

// 月檢視的兩行表頭：日期數字、星期
const formatDayNumber = day => {
  const date = dayjs(day)
  return date.isValid() ? String(date.date()) : day
}

const formatWeekday = day => {
  const date = dayjs(day)
  return date.isValid() ? WEEKDAY_LABELS[date.day()] : ''
}

// 週六、週日的欄位底色不同，週檢視與月檢視一致（PDF 匯出也一樣）
const isWeekendDay = day => {
  const date = dayjs(day)
  return date.isValid() && (date.day() === 0 || date.day() === 6)
}

const buildTableRows = unit => {
  // Pre-create empty entries object once
  const emptyEntries = {}
  days.value.forEach(day => {
    emptyEntries[day] = ''
  })
  
  return unit.employees
    .map(emp => {
      // Create a shallow copy of empty entries
      const entries = { ...emptyEntries }
      
      // Build schedule map directly using pre-initialized entries
      ;(emp.schedules || []).forEach(item => {
        entries[item.date] = item.shiftName || ''
      })
      
      return {
        id: emp.id,
        name: emp.name,
        photo: emp.photo,
        hasPhoto: emp.hasPhoto,
        title: emp.title || '',
        entries
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant', { sensitivity: 'base' }))
}

function rebuildUnitRowsCache() {
  const cache = {}
  const pageMap = { ...unitPageMap.value }
  const pageSizeMap = { ...unitPageSizeMap.value }
  overviewData.value.forEach(org => {
    org.departments.forEach(dept => {
      dept.subDepartments.forEach(unit => {
        cache[unit.id] = buildTableRows(unit)
        if (!pageSizeMap[unit.id]) pageSizeMap[unit.id] = 50
        // 換月份或篩選後人數變少：停在的頁次超過最後一頁時回到最後一頁
        //（以前頁次留在原地，表格是空的，分頁列又因為只剩一頁而不顯示，看起來像這個單位沒有人）
        const lastPage = Math.max(1, Math.ceil(cache[unit.id].length / pageSizeMap[unit.id]))
        pageMap[unit.id] = Math.min(Math.max(1, Number(pageMap[unit.id]) || 1), lastPage)
      })
    })
  })
  unitRowsMap.value = cache
  unitPageMap.value = pageMap
  unitPageSizeMap.value = pageSizeMap
}

const getUnitRows = unit => unitRowsMap.value[unit.id] || []
const unitCurrentPage = unit => unitPageMap.value[unit.id] || 1
const unitPageSize = unit => unitPageSizeMap.value[unit.id] || 50

function setUnitCurrentPage(unit, page) {
  unitPageMap.value = {
    ...unitPageMap.value,
    [unit.id]: page
  }
}

function setUnitPageSize(unit, size) {
  unitPageSizeMap.value = {
    ...unitPageSizeMap.value,
    [unit.id]: size
  }
  setUnitCurrentPage(unit, 1)
}

function getUnitPageRows(unit) {
  const rows = getUnitRows(unit)
  const pageSize = unitPageSize(unit)
  const page = unitCurrentPage(unit)
  const start = (page - 1) * pageSize
  return rows.slice(start, start + pageSize)
}

function moveDayWindow(offset) {
  const maxStart = Math.max(0, days.value.length - dayWindowSize)
  const next = Math.min(maxStart, Math.max(0, dayWindowStart.value + offset))
  dayWindowStart.value = next
}

// ---------- 通用 response 處理 ----------

async function parseResponse(res, fallbackMessage) {
  if (!res.ok) {
    let message = fallbackMessage
    try {
      const payload = await res.json()
      message = payload?.error || payload?.message || message
    } catch (error) {
      // ignore
    }
    throw new Error(message)
  }
  return res.json()
}

async function parseBlobResponse(res, fallbackMessage) {
  if (!res.ok) {
    let message = fallbackMessage
    try {
      const payload = await res.json()
      message = payload?.error || payload?.message || message
    } catch (error) {
      // ignore
    }
    throw new Error(message)
  }
  return res.blob()
}



// ---------- 載入參考資料（機構 / 部門 / 小單位） ----------

async function loadReferenceData() {
  try {
    const [orgRes, deptRes, subRes] = await Promise.all([
      apiFetch('/api/organizations'),
      apiFetch('/api/departments'),
      apiFetch('/api/sub-departments')
    ])

    const [orgData, deptData, subData] = await Promise.all([
      parseResponse(orgRes, '無法載入機構資料'),
      parseResponse(deptRes, '無法載入部門資料'),
      parseResponse(subRes, '無法載入小單位資料')
    ])

    organizations.value = Array.isArray(orgData) ? orgData : []
    departments.value = Array.isArray(deptData) ? deptData : []
    subDepartments.value = Array.isArray(subData) ? subData : []
    referenceLoaded.value = true
  } catch (err) {
    const message = err?.message || '無法載入必要資料'
    errorMessage.value = message
    ElMessage.error(message)
  }
}


// ---------- 把重複的小單位 / 員工合併（避免 A 出現兩塊、主管獨立一塊） ----------
function normalizeOverviewOrganizations(rawOrgs) {
  if (!Array.isArray(rawOrgs)) return []

  return rawOrgs.map(org => {
    const normalizedDepts = Array.isArray(org.departments)
      ? org.departments.map(dept => {
          // 依小單位 id（沒有就用 name）合併
          const unitMap = new Map()
          const rawUnits = Array.isArray(dept.subDepartments) ? dept.subDepartments : []

          rawUnits.forEach(unit => {
            if (!unit) return
            const unitKey = unit.id || `name:${unit.name || ''}`

            let holder = unitMap.get(unitKey)
            if (!holder) {
              holder = {
                ...unit,
                // 用 Map 暫存員工，避免重複
                _employeesMap: new Map()
              }
              holder.employees = []
              unitMap.set(unitKey, holder)
            }

            const employees = Array.isArray(unit.employees) ? unit.employees : []
            employees.forEach(emp => {
              if (!emp) return
              const empKey = emp.id || `name:${emp.name || ''}`
              const empMap = holder._employeesMap
              const existing = empMap.get(empKey)

              if (!existing) {
                empMap.set(empKey, {
                  ...emp,
                  schedules: Array.isArray(emp.schedules) ? [...emp.schedules] : []
                })
              } else if (Array.isArray(emp.schedules) && emp.schedules.length) {
                const prev = Array.isArray(existing.schedules) ? existing.schedules : []
                // 簡單合併班表（不特別去重日期，原本就只取第一個）
                existing.schedules = prev.concat(emp.schedules)
              }
            })
          })

          const mergedUnits = Array.from(unitMap.values()).map(holder => {
            const { _employeesMap, ...rest } = holder
            return {
              ...rest,
              employees: Array.from(_employeesMap.values())
            }
          })

          return {
            ...dept,
            subDepartments: mergedUnits
          }
        })
      : []

    return {
      ...org,
      departments: normalizedDepts
    }
  })
}


// ---------- 載入班表總覽 ----------

async function loadOverview() {
  if (!referenceLoaded.value || !selectedMonth.value) return
  const currentToken = ++requestSequence
  loading.value = true
  errorMessage.value = ''

  try {
    const params = new URLSearchParams({ month: selectedMonth.value })
    if (selectedOrganization.value) params.set('organization', selectedOrganization.value)
    if (selectedDepartment.value) params.set('department', selectedDepartment.value)
    if (selectedSubDepartment.value) params.set('subDepartment', selectedSubDepartment.value)

    const res = await apiFetch(`/api/schedules/overview?${params.toString()}`)
    const data = await parseResponse(res, '無法載入班表總覽資料')
    if (currentToken !== requestSequence) return

    const rawDays = Array.isArray(data?.days) ? data.days : []
    const rawOrgs = Array.isArray(data?.organizations) ? data.organizations : []

    days.value = rawDays
    // ✅ 這裡先把重複的小單位 / 員工合併掉
    overviewData.value = normalizeOverviewOrganizations(rawOrgs)
    dayWindowStart.value = 0
    rebuildUnitRowsCache()
    
    // Initialize collapse state - expand first organization and its first department by default
    if (overviewData.value.length > 0) {
      const firstOrg = overviewData.value[0]
      activeOrganizations.value = [firstOrg.id]
      
      // Initialize department collapse states for each organization
      const newActiveDepartments = {}
      overviewData.value.forEach(org => {
        if (org.id === firstOrg.id && org.departments.length > 0) {
          newActiveDepartments[org.id] = [org.departments[0].id]
        } else {
          newActiveDepartments[org.id] = []
        }
      })
      activeDepartments.value = newActiveDepartments
    } else {
      activeOrganizations.value = []
      activeDepartments.value = {}
    }
  } catch (err) {
    if (currentToken !== requestSequence) return
    const message = err?.message || '載入班表總覽失敗'
    errorMessage.value = message
    overviewData.value = []
    days.value = []
    unitRowsMap.value = {}
    unitPageMap.value = {}
    unitPageSizeMap.value = {}
    ElMessage.error(message)
  } finally {
    if (currentToken === requestSequence) {
      loading.value = false
    }
  }
}


// ---------- 篩選切換 ----------

function triggerOverviewReload() {
  loadOverview()
}

// 載入失敗後重試：機構、部門、小單位還沒載入成功就先重新載入
async function retryLoad() {
  errorMessage.value = ''
  if (!referenceLoaded.value) await loadReferenceData()
  await loadOverview()
}

function onOrganizationChange() {
  if (!filteredDepartments.value.some(dept => toId(dept._id) === selectedDepartment.value)) {
    selectedDepartment.value = ''
  }
  selectedSubDepartment.value = ''
  loadOverview()
}

function onDepartmentChange() {
  if (!filteredSubDepartments.value.some(unit => toId(unit._id) === selectedSubDepartment.value)) {
    selectedSubDepartment.value = ''
  }
  loadOverview()
}

// ---------- 匯出相關 ----------

function findNameById(list, id) {
  if (!id) return ''
  const match = list.value.find(item => toId(item._id || item.id) === id)
  return match?.name || ''
}

function buildExportFilename(format) {
  const extension = format === 'pdf' ? 'pdf' : 'xlsx'
  const orgName = findNameById(organizations, selectedOrganization.value) || '全部機構'
  const deptName = findNameById(departments, selectedDepartment.value) || '全部部門'
  const subName = findNameById(subDepartments, selectedSubDepartment.value) || '全部小單位'
  return `班表總覽_${selectedMonth.value}_${orgName}_${deptName}_${subName}.${extension}`
}

async function handleExport(format) {
  if (!selectedMonth.value) {
    ElMessage.error('請先選擇月份')
    return
  }

  exportLoading.value = true
  exportFormat.value = format

  try {
    const params = new URLSearchParams({ month: selectedMonth.value })
    if (selectedOrganization.value) params.set('organization', selectedOrganization.value)
    if (selectedDepartment.value) params.set('department', selectedDepartment.value)
    if (selectedSubDepartment.value) params.set('subDepartment', selectedSubDepartment.value)
    params.set('format', format)

    const res = await apiFetch(`/api/schedules/overview/export?${params.toString()}`)
    const blob = await parseBlobResponse(res, '匯出失敗')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = buildExportFilename(format)
    link.click()
    URL.revokeObjectURL(url)
  } catch (err) {
    const message = err?.message || '匯出失敗'
    ElMessage.error(message)
  } finally {
    exportLoading.value = false
    exportFormat.value = ''
  }
}

// ---------- 初始化 ----------

onMounted(async () => {
  await loadReferenceData()
  await loadOverview()
})
</script>


<style scoped>
.schedule-overview-page {
  --header-bg-color: #ecfeff;

  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 100%;
}

/* 這一頁的區塊間距由 gap（12px）決定：頁首再補 4px，和其他頁一樣是頁首下方 16px */
.schedule-overview-page :deep(.hr-page-header) {
  margin-bottom: 4px;
}

.overview-toolbar {
  margin-bottom: 0;
}

.overview-toolbar .filter-control {
  width: 180px;
}

/* 月份選擇器的最外層不是它自己的根元素，要用 :deep 才套得到 */
.overview-toolbar :deep(.filter-control--month) {
  --el-date-editor-width: 140px;

  width: 140px;
}

.overview-toolbar .el-button {
  margin-left: 0;
}

.view-mode-switch {
  flex: 0 0 auto;
}

.overview-count {
  color: var(--hr-gray-500);
  font-size: 13px;
  white-space: nowrap;
}

.message-block {
  border-radius: 8px;
}

.retry-button {
  margin-left: 8px;
  vertical-align: baseline;
}

.overview-skeleton {
  border: 1px solid var(--hr-gray-200);
  border-radius: 8px;
  padding: 16px;
  background: #fff;
}

.empty-state {
  margin: 0;
  border: 1px solid var(--hr-gray-200);
  border-radius: 8px;
  background: #fff;
}

.overview-results {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.organization-collapse {
  border: none;
}

.organization-collapse :deep(.el-collapse-item__header) {
  background: transparent;
  border: none;
  padding: 0;
  height: auto;
}

.organization-collapse :deep(.el-collapse-item__wrap) {
  background: transparent;
  border: none;
}

.organization-collapse :deep(.el-collapse-item__content) {
  padding: 0;
}

.organization-block {
  background: #fff;
  border: 1px solid var(--hr-gray-200);
  border-radius: 8px;
  padding: 12px 16px;
  margin-bottom: 12px;
}

.organization-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  padding: 8px 0;
}

.organization-title {
  margin: 0;
  font-size: 16px;
  color: #0f172a;
}

.organization-meta {
  color: #64748b;
}

.department-collapse {
  border: none;
  margin-top: 12px;
}

.department-collapse :deep(.el-collapse-item__header) {
  background: transparent;
  border: none;
  padding: 0;
  height: auto;
}

.department-collapse :deep(.el-collapse-item__wrap) {
  background: transparent;
  border: none;
}

.department-collapse :deep(.el-collapse-item__content) {
  padding: 0;
}

.department-block {
  padding-top: 16px;
  border-top: 1px solid #e2e8f0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-bottom: 12px;
}

.department-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  padding: 8px 0;
}

.department-title {
  margin: 0;
  font-size: 15px;
  color: #1e293b;
}

.department-meta {
  color: #94a3b8;
  font-size: 14px;
}

.unit-card {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 12px;
  background: #fff;
}

.unit-card + .unit-card {
  margin-top: 12px;
}

.unit-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 12px;
}

.unit-title {
  margin: 0;
  font-size: 14px;
  color: #0f172a;
}

.unit-meta {
  font-size: 14px;
  color: #64748b;
}

.unit-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.day-window-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.day-window-range {
  font-size: 13px;
  color: #475569;
}

.unit-page-size {
  width: 120px;

  /* 月檢視沒有前後 7 天的按鈕：每頁筆數仍靠右 */
  margin-left: auto;
}

.unit-table-wrapper {
  overflow-x: auto;
  
  /* Enhanced scrollbar styling for better visibility */
  &::-webkit-scrollbar {
    height: 14px;
  }
  
  &::-webkit-scrollbar-track {
    background: #f1f5f9;
    border-radius: 8px;
  }
  
  &::-webkit-scrollbar-thumb {
    background: #475569;
    border-radius: 8px;
    border: 2px solid #f1f5f9;
    
    &:hover {
      background: #334155;
    }
    
    &:active {
      background: #1e293b;
    }
  }
}

.unit-pagination {
  margin-top: 12px;
  justify-content: flex-end;
}

.overview-table {
  min-width: 600px;
  
  /* Fixed header for better visibility when scrolling */
  :deep(.el-table__header-wrapper) {
    position: sticky;
    top: 0;
    z-index: 10;
    background: var(--header-bg-color);
  }
  
  :deep(.el-table__fixed-header-wrapper) {
    z-index: 11;
  }
}

.overview-person {
  display: flex;
  align-items: center;
  gap: 8px;
}

.overview-person-avatar {
  flex: 0 0 auto;
}

.shift-label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 80px;
  padding: 4px 8px;
  border-radius: 8px;
  background: #e0f2fe;
  color: #0f172a;
  font-size: 13px;
  font-weight: 500;
}

.shift-label.empty {
  background: #f1f5f9;
  color: #94a3b8;
}

/* 週六、週日：表頭字用紅色、格子灰底（蓋過 stripe 的隔列底色） */
.overview-table :deep(th.el-table__cell.is-weekend) {
  color: var(--hr-error);
}

.overview-table :deep(.el-table__body td.el-table__cell.is-weekend) {
  background: var(--hr-gray-100);
}

/* 月檢視：整個月一張表，欄位縮窄；姓名欄固定在左邊，其餘橫向捲動 */
.overview-table--month :deep(.el-table__cell .cell) {
  padding: 0 4px;
}

.overview-table--month :deep(.el-table__cell) {
  padding: 4px 0;
}

.month-day-head {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  line-height: 1.2;
}

.month-day-head__date {
  font-weight: 600;
}

.month-day-head__weekday {
  font-size: 12px;
  font-weight: 400;
}

.shift-label.shift-label--compact {
  min-width: 0;
  padding: 2px 4px;
  border-radius: 4px;
  font-size: 12px;
  line-height: 1.3;
}

@media (max-width: 768px) {
  .overview-toolbar .filter-control,
  .overview-toolbar :deep(.filter-control--month) {
    flex: 1 1 140px;
    width: auto;
  }

  .overview-table {
    min-width: 520px;
  }
}
</style>
