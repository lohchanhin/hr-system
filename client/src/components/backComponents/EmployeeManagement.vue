<!-- src/components/backComponents/EmployeeManagement.vue -->
<template>
  <div class="employee-management">
    <PageHeader title="員工管理">
      <template #stats>
        <span class="hr-stat" data-test="employee-stat-total">
          <span class="hr-stat__label">員工</span>
          <strong class="hr-stat__value">{{ employeeStats.total }}</strong>
        </span>
        <span class="hr-stat" data-test="employee-stat-active">
          <span class="hr-stat__label">在職</span>
          <strong class="hr-stat__value">{{ employeeStats.active }}</strong>
        </span>
      </template>
      <template #actions>
        <el-button type="primary" data-test="add-employee-button" @click="openEmployeeDialog()">新增員工</el-button>
      </template>
    </PageHeader>

    <!-- 工具列：搜尋與篩選在左，清單層級的動作在右 -->
    <div class="hr-toolbar employee-toolbar">
      <el-input v-model="searchQuery" placeholder="搜尋姓名、員工編號、Email" clearable class="employee-search"
        data-test="employee-search" />
      <!-- 手機：篩選收在「篩選」按鈕裡，清單才不會被五個下拉選單擠到第二屏 -->
      <el-button v-if="isMobile" data-test="employee-filter-toggle"
        @click="mobileFiltersVisible = !mobileFiltersVisible">
        {{ mobileFiltersVisible ? '收合篩選' : '篩選' }}{{ activeEmployeeFilterCount ? `（${activeEmployeeFilterCount}）` : '' }}
      </el-button>
      <template v-if="!isMobile || mobileFiltersVisible">
      <el-select v-model="organizationFilter" placeholder="機構" aria-label="篩選機構" clearable class="employee-filter"
        data-test="employee-filter-organization">
        <el-option v-for="org in orgList" :key="org._id" :label="org.name" :value="org._id" />
      </el-select>
      <el-select v-model="departmentFilter" placeholder="部門" aria-label="篩選部門" clearable filterable class="employee-filter"
        data-test="employee-filter-department">
        <el-option v-for="dept in departmentFilterOptions" :key="dept.value" :label="dept.label"
          :value="dept.value" />
      </el-select>
      <el-select v-model="subDepartmentFilter" placeholder="小單位" aria-label="篩選小單位" clearable filterable class="employee-filter"
        data-test="employee-filter-sub-department">
        <el-option v-for="unit in subDepartmentFilterOptions" :key="unit.value" :label="unit.label"
          :value="unit.value" />
      </el-select>
      <el-select v-model="statusFilter" placeholder="在職狀態" aria-label="篩選在職狀態" clearable class="employee-filter employee-filter--narrow"
        data-test="employee-filter-status">
        <el-option v-for="status in EMPLOYMENT_STATUS_OPTIONS" :key="status" :label="status" :value="status" />
      </el-select>
      <el-select v-model="roleFilter" placeholder="系統權限" aria-label="篩選系統權限" clearable class="employee-filter employee-filter--narrow"
        data-test="employee-filter-role">
        <el-option v-for="r in ROLE_OPTIONS" :key="r.value" :label="r.label" :value="r.value" />
      </el-select>
      </template>
      <el-button v-if="hasActiveEmployeeFilters" link type="primary" data-test="employee-filter-reset"
        @click="resetEmployeeFilters">清除篩選</el-button>

      <span class="hr-toolbar__spacer"></span>

      <el-button data-test="bulk-import-button" @click="openBulkImportDialog">批量匯入</el-button>
    </div>

    <div class="hr-section employee-list-section">
      <!-- 批量操作列：勾選員工後才出現，蓋在表頭上（勾選框右邊），不會把表格往下推 -->
      <div v-if="selectedEmployees.length > 0" class="employee-bulk-bar" data-test="employee-bulk-bar">
        <el-button type="danger" plain size="small" data-test="bulk-delete-button" :loading="bulkDeleting"
          @click="handleBulkDelete">批量刪除（已選 {{ bulkDeletableEmployees.length }} 位）</el-button>
        <el-button size="small" data-test="bulk-delete-clear-button" :disabled="bulkDeleting"
          @click="clearEmployeeSelection">取消選取</el-button>
      </div>
      <el-table ref="employeeTableRef" v-loading="employeeListLoading || employeeDialogLoading" :data="employeeList"
        row-key="_id" class="employee-table" :row-class-name="employeeRowClassName"
        @selection-change="handleEmployeeSelectionChange" @row-click="handleEmployeeRowClick">

        <!-- 勾選欄：用來批量刪除。reserve-selection 讓換頁後仍保留勾選；管理員列不可勾選 -->
        <el-table-column v-if="!isMobile" type="selection" width="44" reserve-selection
          :selectable="isEmployeeSelectable" />

        <el-table-column label="員工" :min-width="isCompactList ? 150 : 180">
          <template #default="{ row }">
            <div class="employee-info">
              <EmployeeAvatar :employee="row" :size="40" class="employee-avatar" />
              <div class="employee-details">
                <div class="employee-name">{{ row.name || '未設定' }}</div>
                <div class="employee-id">{{ row.employeeNo || '無編號' }}</div>
                <div v-if="isCompactList" class="employee-id">{{ employeeUnitText(row) }}</div>
              </div>
            </div>
          </template>
        </el-table-column>

        <el-table-column v-if="!isCompactList" label="機構／部門／小單位" min-width="180">
          <template #default="{ row }">
            <div class="employee-unit">{{ employeeUnitText(row) || '—' }}</div>
            <div v-if="organizationName(row.organization)" class="employee-unit-org">{{ organizationName(row.organization) }}</div>
          </template>
        </el-table-column>

        <el-table-column v-if="!isCompactList" label="職稱" min-width="100" show-overflow-tooltip>
          <template #default="{ row }">{{ getOptionLabel(titleOptions, row.title) || '—' }}</template>
        </el-table-column>

        <el-table-column v-if="!isCompactList" label="直屬主管" min-width="100" show-overflow-tooltip>
          <template #default="{ row }">{{ row.supervisorInfo?.name || '—' }}</template>
        </el-table-column>

        <el-table-column v-if="!isCompactList" label="系統權限" width="88">
          <template #default="{ row }">
            <el-tag :type="getRoleTagType(row.role)" effect="plain" disable-transitions>{{ getRoleLabel(row.role) }}</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="在職狀態" :width="isMobile ? 96 : 104">
          <template #default="{ row }">
            <el-tag :type="getStatusTagType(row.employmentStatus)" disable-transitions>{{ row.employmentStatus || '未設定' }}</el-tag>
          </template>
        </el-table-column>

        <el-table-column label="操作" :width="isMobile ? 64 : 108" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" data-test="employee-edit-button"
              @click.stop="openEmployeeDialog(row._id)">編輯</el-button>
            <el-button v-if="row.role !== 'admin' && !isMobile" link type="danger" data-test="employee-delete-button"
              :loading="deletingEmployeeId === row._id" @click.stop="deleteEmployee(row._id)">刪除</el-button>
          </template>
        </el-table-column>

        <template #empty>
          <div class="hr-empty" data-test="employee-empty">
            {{ hasActiveEmployeeFilters ? '找不到符合條件的員工，請調整搜尋或篩選條件' : '尚未建立員工，請按右上角「新增員工」或「批量匯入」' }}
          </div>
        </template>
      </el-table>

      <div class="employee-pagination">
        <span class="employee-result-count" data-test="employee-result-count">
          {{ hasActiveEmployeeFilters ? '符合條件' : '共' }} {{ employeePagination.total }} 位
        </span>
        <el-pagination background :layout="isMobile ? 'prev, pager, next' : 'sizes, prev, pager, next'"
          :pager-count="isMobile ? 5 : 7" :total="employeePagination.total"
          :current-page="employeePagination.page" :page-size="employeePagination.pageSize"
          :page-sizes="[20, 50, 100]" @current-change="handleEmployeePageChange"
          @size-change="handleEmployeePageSizeChange" />
      </div>
    </div>

    <!-- 員工資料對話框：最常用的欄位（基本資料、帳號與權限、任職）在第一個分頁，其餘依主題放在後面的分頁 -->
    <el-dialog v-model="employeeDialogVisible" :title="employeeDialogTitle" width="1040px"
      top="5vh" class="employee-dialog" :fullscreen="isMobile" :close-on-click-modal="false"
      :before-close="handleEmployeeDialogBeforeClose">
      <el-form ref="formRef" :model="employeeForm" :rules="rules" :validate-on-rule-change="false"
        label-position="top" class="employee-form" @validate="handleEmployeeFieldValidate">
        <el-tabs v-model="employeeDialogTab" class="employee-tabs">
          <!-- 基本資料：基本資料、帳號與權限、任職 -->
          <el-tab-pane name="basic">
            <template #label>
              <span class="tab-label" :class="{ 'has-error': employeeTabErrors.basic }" data-test="employee-tab-basic">
                基本資料<span v-if="employeeTabErrors.basic" class="tab-error-count">{{ employeeTabErrors.basic }}</span>
              </span>
            </template>

            <div class="tab-content">
              <section class="form-section">
                <h3 class="form-section__title">基本資料</h3>
                <div class="basic-layout">
                  <el-form-item label="個人照片" class="photo-upload-item">
                    <el-upload class="employee-photo-upload" :class="{ 'has-photo': employeeForm.photoList?.length }"
                      v-model:file-list="employeeForm.photoList"
                      :http-request="handlePhotoRequest" :before-upload="handlePhotoBeforeUpload"
                      :on-success="handlePhotoSuccess"
                      :on-remove="handlePhotoRemove" :on-exceed="handlePhotoExceed" list-type="picture-card"
                      :limit="1" accept="image/jpeg,image/png,image/gif,image/webp" :disabled="photoUploading">
                      <div class="upload-placeholder">{{ employeeForm.photoList?.length ? '更換照片' : '上傳照片' }}</div>
                    </el-upload>
                    <div class="hr-hint">JPEG／PNG／GIF／WebP，上限 5MB</div>
                  </el-form-item>
                  <div class="form-grid">
                    <el-form-item label="員工姓名" required prop="name">
                      <el-input v-model="employeeForm.name" placeholder="請輸入員工姓名" />
                    </el-form-item>
                    <el-form-item label="員工編號" required prop="employeeNo" :error="employeeServerFieldErrors.employeeNo">
                      <el-input v-model="employeeForm.employeeNo" placeholder="請輸入員工編號" />
                    </el-form-item>
                    <el-form-item label="性別" required prop="gender">
                      <el-select v-model="employeeForm.gender" placeholder="選擇性別">
                        <el-option label="男" value="M" />
                        <el-option label="女" value="F" />
                      </el-select>
                    </el-form-item>
                    <el-form-item label="Email" required prop="email" :error="employeeServerFieldErrors.email">
                      <el-input v-model="employeeForm.email" placeholder="請輸入Email" />
                    </el-form-item>
                    <el-form-item label="行動電話">
                      <el-input v-model="employeeForm.phone" placeholder="請輸入行動電話" />
                    </el-form-item>
                  </div>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">帳號與權限</h3>
                <div class="form-grid">
                  <el-form-item label="登入帳號" required prop="username" :error="employeeServerFieldErrors.username">
                    <el-input v-model="employeeForm.username" placeholder="請輸入登入帳號" autocomplete="off" />
                  </el-form-item>
                  <el-form-item label="登入密碼" :required="!isEditingEmployee" prop="password">
                    <el-input v-model="employeeForm.password" type="password" autocomplete="new-password"
                      :placeholder="isEditingEmployee ? '不修改請留空' : '請輸入密碼'" show-password />
                    <div v-if="isEditingEmployee" class="hr-hint">留空表示沿用原本的密碼；填寫新密碼會重設密碼並讓該員工重新登入。</div>
                  </el-form-item>
                  <el-form-item label="系統權限" required prop="role">
                    <el-radio-group v-model="employeeForm.role" class="role-radio-group">
                      <el-radio v-for="r in ROLE_OPTIONS" :key="r.value" :value="r.value">{{ r.label }}</el-radio>
                    </el-radio-group>
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">任職</h3>
                <div class="form-grid">
                  <el-form-item label="所屬機構" required prop="organization">
                    <el-select v-model="employeeForm.organization" placeholder="選擇機構" data-test="employee-organization">
                      <el-option v-for="org in orgList" :key="org._id" :label="org.name" :value="org._id" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="所屬部門" required prop="department">
                    <el-select v-model="employeeForm.department" placeholder="選擇部門" filterable
                      :disabled="!employeeForm.organization" data-test="employee-department">
                      <el-option v-for="dept in filteredDepartments" :key="dept._id" :label="dept.name"
                        :value="dept._id" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="小單位">
                    <el-select v-model="employeeForm.subDepartment" placeholder="選擇小單位" clearable value-on-clear=""
                      filterable :disabled="!employeeForm.department" data-test="employee-sub-department">
                      <el-option v-for="sd in filteredSubDepartments" :key="sd._id" :label="sd.name"
                        :value="sd._id" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="直屬主管">
                    <!-- 沒有輸入時列出同機構同部門的主管；輸入姓名或員工編號可搜尋全部在職員工（別的部門、機構的主任、總幹事、副院長） -->
                    <el-select v-model="employeeForm.supervisor" placeholder="選擇主管，或輸入姓名、員工編號搜尋" clearable
                      filterable remote remote-show-suffix :remote-method="searchSupervisors"
                      :loading="supervisorSearch.loading" class="supervisor-select" data-test="supervisor-select"
                      @visible-change="handleSupervisorDropdown">
                      <template #label="{ label, value }">
                        <span class="supervisor-option">
                          <EmployeeAvatar v-if="supervisorById.has(String(value))"
                            :employee="supervisorById.get(String(value))" :size="20" />
                          <span>{{ label }}</span>
                        </span>
                      </template>
                      <el-option v-for="sup in supervisorList" :key="sup._id"
                        :label="sup.employeeNo ? `${sup.name}（${sup.employeeNo}）` : sup.name" :value="sup._id">
                        <span class="supervisor-option-row">
                          <span class="supervisor-option">
                            <EmployeeAvatar :employee="sup" :size="20" />
                            <span>{{ sup.employeeNo ? `${sup.name}（${sup.employeeNo}）` : sup.name }}</span>
                          </span>
                          <span v-if="supervisorUnitLabel(sup)" class="supervisor-option-unit" data-test="supervisor-option-unit">{{ supervisorUnitLabel(sup) }}</span>
                        </span>
                      </el-option>
                    </el-select>
                  </el-form-item>
                  <el-form-item label="職稱">
                    <el-select v-model="employeeForm.title" placeholder="選擇職稱" clearable value-on-clear=""
                      filterable :disabled="!titleOptions.length">
                      <el-option v-for="option in titleOptions" :key="option.value" :label="option.label"
                        :value="option.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="在職狀態">
                    <el-select v-model="employeeForm.employmentStatus" placeholder="選擇狀態"
                      data-test="employee-employment-status">
                      <el-option v-for="status in EMPLOYMENT_STATUS_OPTIONS" :key="status" :label="status"
                        :value="status" />
                    </el-select>
                    <div v-if="isInactiveEmploymentStatus" class="hr-hint hr-hint--warning">離職員工與留職停薪的帳號無法登入</div>
                  </el-form-item>
                  <el-form-item label="到職日期">
                    <el-date-picker v-model="employeeForm.hireDate" type="date" placeholder="選擇到職日期"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                </div>
              </section>
            </div>
          </el-tab-pane>

          <!-- 任職與簽核：職務設定、聘任日期、簽核設定 -->
          <el-tab-pane name="employment" label="任職與簽核">
            <div class="tab-content">
              <section class="form-section">
                <h3 class="form-section__title">職務設定</h3>
                <div class="form-grid">
                  <el-form-item label="執業職稱">
                    <el-select v-model="employeeForm.practiceTitle" placeholder="選擇執業職稱" clearable
                      value-on-clear="" filterable :disabled="!practiceTitleOptions.length">
                      <el-option v-for="option in practiceTitleOptions" :key="option.value" :label="option.label"
                        :value="option.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="試用期（天）">
                    <el-input-number v-model="employeeForm.probationDays" :min="0" :max="365" :step="30"
                      :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="兼職人員">
                    <el-switch v-model="employeeForm.isPartTime" active-text="是" inactive-text="否" />
                  </el-form-item>
                  <el-form-item label="原住民身分">
                    <el-switch v-model="employeeForm.isIndigenous" active-text="是" inactive-text="否"
                      data-test="employee-is-indigenous" />
                    <div class="hr-hint">原住民族歲時祭儀每年 3 日，以「原民假」申請</div>
                  </el-form-item>
                  <el-form-item label="需要排班">
                    <el-switch v-model="employeeForm.requiresScheduling" active-text="是" inactive-text="否"
                      data-test="employee-requires-scheduling" />
                    <div class="hr-hint">不需排班的人假日制度預設為行政；主管不需排班時，班表完整性檢查不會要求排滿</div>
                  </el-form-item>
                  <el-form-item label="假日制度" class="span-all">
                    <el-select v-model="employeeForm.holidayRegime" placeholder="依預設" class="holiday-regime-select"
                      data-test="employee-holiday-regime">
                      <el-option v-for="option in HOLIDAY_REGIME_OPTIONS" :key="option.value || 'default'"
                        :label="option.label" :value="option.value" />
                    </el-select>
                    <div class="hr-hint">輪班：國定假日落在自己的休息日/例假時存入調休；行政：週一至週五上班，國定假日落在週末時存入調休（政府補假日為建議調休日）</div>
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">聘任日期</h3>
                <div class="form-grid">
                  <el-form-item label="起聘日期">
                    <el-date-picker v-model="employeeForm.appointDate" type="date" placeholder="選擇起聘日期"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                  <el-form-item label="離職日期">
                    <el-date-picker v-model="employeeForm.resignDate" type="date" placeholder="選擇離職日期"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                  <el-form-item label="解聘日期">
                    <el-date-picker v-model="employeeForm.dismissDate" type="date" placeholder="選擇解聘日期"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                  <el-form-item label="再任起聘">
                    <el-date-picker v-model="employeeForm.reAppointDate" type="date" placeholder="選擇再任起聘日期"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                  <el-form-item label="再任解聘">
                    <el-date-picker v-model="employeeForm.reDismissDate" type="date" placeholder="選擇再任解聘日期"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                  <el-form-item label="聘任備註" class="span-all">
                    <el-input v-model="employeeForm.employmentNote" type="textarea" :rows="2"
                      placeholder="請輸入聘任備註" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">簽核設定</h3>
                <div class="form-grid">
                  <el-form-item label="簽核角色">
                    <el-select v-model="employeeForm.signRole" placeholder="未設定" clearable value-on-clear=""
                      data-test="sign-role-select">
                      <el-option v-for="option in SIGN_ROLE_OPTIONS" :key="option.id"
                        :label="`${option.id}｜${option.label}`" :value="option.id">
                        <span class="option-title">{{ option.id }}｜{{ option.label }}</span>
                        <span class="option-desc">{{ option.description }}</span>
                      </el-option>
                    </el-select>
                  </el-form-item>
                  <el-form-item label="簽核層級">
                    <el-select v-model="employeeForm.signLevel" placeholder="未設定" clearable value-on-clear=""
                      data-test="sign-level-select">
                      <el-option v-for="level in SIGN_LEVEL_OPTIONS" :key="level.id"
                        :label="formatSignLevelLabel(level)" :value="level.id">
                        <span class="option-title">{{ level.id }}｜{{ level.label }}</span>
                        <span class="option-desc">{{ level.description }}</span>
                      </el-option>
                    </el-select>
                  </el-form-item>
                  <el-form-item label="員工標籤" class="span-all">
                    <el-select v-model="employeeForm.signTags" multiple filterable allow-create default-first-option
                      placeholder="選擇或新增標籤" class="tag-select" data-test="sign-tags-select"
                      @change="handleSignTagsChange">
                      <el-option v-for="t in signTagOptions" :key="t.name" :label="t.name" :value="t.name">
                        <span class="tag-option-name">{{ t.name }}</span>
                        <span v-if="formatSignTagMeta(t)" class="tag-option-meta">{{ formatSignTagMeta(t) }}</span>
                      </el-option>
                    </el-select>
                    <div class="hr-hint">流程的「標籤」關卡會找持有這個標籤的在職員工簽核；清單右側為目前持有人數與被幾個流程關卡使用。</div>
                  </el-form-item>
                </div>
              </section>
            </div>
          </el-tab-pane>

          <!-- 個人資料：身分、聯絡方式、緊急聯絡人、體檢 -->
          <el-tab-pane name="personal" label="個人資料">
            <div class="tab-content">
              <section class="form-section">
                <h3 class="form-section__title">身分資料</h3>
                <div class="form-grid">
                  <el-form-item label="生日">
                    <el-date-picker v-model="employeeForm.birthday" type="date" placeholder="選擇生日"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                  <el-form-item label="身分證號">
                    <el-input v-model="employeeForm.idNumber" placeholder="請輸入身分證號" />
                  </el-form-item>
                  <el-form-item label="出生地">
                    <el-input v-model="employeeForm.birthplace" placeholder="請輸入出生地" />
                  </el-form-item>
                  <el-form-item label="血型">
                    <el-select v-model="employeeForm.bloodType" placeholder="選擇血型" clearable value-on-clear="">
                      <el-option v-for="b in ABO_TYPES" :key="b" :value="b" :label="b" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="婚姻狀態">
                    <el-select v-model="employeeForm.maritalStatus" placeholder="選擇婚姻狀態" clearable
                      value-on-clear="">
                      <el-option label="未婚" value="未婚" />
                      <el-option label="已婚" value="已婚" />
                      <el-option label="離婚" value="離婚" />
                      <el-option label="喪偶" value="喪偶" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="扶養人數">
                    <el-input-number v-model="employeeForm.dependents" :min="0" :value-on-clear="0"
                      controls-position="right" />
                  </el-form-item>
                  <el-form-item label="語言能力">
                    <el-select v-model="employeeForm.languages" multiple filterable collapse-tags
                      collapse-tags-tooltip placeholder="選擇語言" :disabled="!languageOptions.length">
                      <el-option v-for="option in languageOptions" :key="option.value" :label="option.label"
                        :value="option.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="身心障礙等級">
                    <el-select v-model="employeeForm.disabilityLevel" placeholder="選擇等級" clearable
                      value-on-clear="" :disabled="!disabilityLevelOptions.length">
                      <el-option v-for="option in disabilityLevelOptions" :key="option.value" :label="option.label"
                        :value="option.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="身分註記">
                    <el-select v-model="employeeForm.identityCategory" multiple filterable collapse-tags
                      collapse-tags-tooltip placeholder="選擇身份別" :disabled="!identityCategoryOptions.length">
                      <el-option v-for="option in identityCategoryOptions" :key="option.value" :label="option.label"
                        :value="option.value" />
                    </el-select>
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">聯絡方式</h3>
                <div class="form-grid">
                  <el-form-item label="市內電話">
                    <el-input v-model="employeeForm.landline" placeholder="請輸入市內電話" />
                  </el-form-item>
                  <el-form-item label="LINE ID">
                    <el-input v-model="employeeForm.lineId" placeholder="請輸入LINE ID" />
                  </el-form-item>
                  <el-form-item label="戶籍地址" class="span-all">
                    <el-input v-model="employeeForm.householdAddress" placeholder="請輸入戶籍地址" />
                  </el-form-item>
                  <el-form-item label="聯絡地址" class="span-all">
                    <el-input v-model="employeeForm.contactAddress" placeholder="請輸入聯絡地址" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">緊急聯絡人</h3>
                <div v-for="contact in EMERGENCY_CONTACT_FIELDS" :key="contact.key" class="form-grid form-grid--four">
                  <el-form-item :label="`${contact.label}姓名`">
                    <el-input v-model="employeeForm[contact.key].name" placeholder="請輸入姓名" />
                  </el-form-item>
                  <el-form-item label="關係">
                    <el-select v-model="employeeForm[contact.key].relation" placeholder="選擇關係" clearable
                      value-on-clear="">
                      <el-option v-for="option in relationOptions" :key="`${contact.key}-${option.value}`"
                        :label="option.label" :value="option.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="電話一">
                    <el-input v-model="employeeForm[contact.key].phone1" placeholder="請輸入電話" />
                  </el-form-item>
                  <el-form-item label="電話二">
                    <el-input v-model="employeeForm[contact.key].phone2" placeholder="請輸入電話" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">身體檢查</h3>
                <div class="form-grid">
                  <el-form-item label="身高 (cm)">
                    <el-input-number v-model="employeeForm.height" :min="0" :max="250" :step="0.1" :precision="1"
                      :value-on-clear="null" controls-position="right" placeholder="請輸入身高" />
                  </el-form-item>
                  <el-form-item label="體重 (kg)">
                    <el-input-number v-model="employeeForm.weight" :min="0" :max="300" :step="0.1" :precision="1"
                      :value-on-clear="null" controls-position="right" placeholder="請輸入體重" />
                  </el-form-item>
                  <el-form-item label="體檢血型">
                    <el-select v-model="employeeForm.medicalBloodType" placeholder="選擇血型" clearable
                      value-on-clear="">
                      <el-option v-for="blood in ABO_TYPES" :key="`medical-${blood}`" :label="blood"
                        :value="blood" />
                    </el-select>
                  </el-form-item>
                </div>
              </section>
            </div>
          </el-tab-pane>

          <!-- 學經歷：學歷、役別、工作經歷、證照、教育訓練 -->
          <el-tab-pane name="background" label="學經歷與證照">
            <div class="tab-content">
              <section class="form-section">
                <h3 class="form-section__title">學歷</h3>
                <div class="form-grid">
                  <el-form-item label="教育程度">
                    <el-select v-model="employeeForm.educationLevel" placeholder="選擇教育程度" clearable
                      value-on-clear="" :disabled="!educationLevelOptions.length">
                      <el-option v-for="option in educationLevelOptions" :key="option.value" :label="option.label"
                        :value="option.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="學校名稱">
                    <el-input v-model="employeeForm.schoolName" placeholder="請輸入學校名稱" />
                  </el-form-item>
                  <el-form-item label="主修科系">
                    <el-input v-model="employeeForm.major" placeholder="請輸入主修科系" />
                  </el-form-item>
                  <el-form-item label="畢業狀態">
                    <el-select v-model="employeeForm.graduationStatus" placeholder="選擇畢業狀態" clearable
                      value-on-clear="" @clear="onGraduationStatusClear" :disabled="!graduationStatusOptions.length">
                      <el-option v-for="option in graduationStatusOptions" :key="option.value" :label="option.label"
                        :value="option.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="畢業年度">
                    <el-input v-model="employeeForm.graduationYear" placeholder="請輸入畢業年度" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">役別</h3>
                <div class="form-grid form-grid--four">
                  <el-form-item label="役別類型">
                    <el-select v-model="employeeForm.serviceType" placeholder="選擇或輸入役別類型" filterable allow-create
                      default-first-option clearable value-on-clear="">
                      <el-option v-for="type in SERVICE_TYPES" :key="type" :label="type" :value="type" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="軍種">
                    <el-input v-model="employeeForm.militaryBranch" placeholder="請輸入軍種" />
                  </el-form-item>
                  <el-form-item label="軍階">
                    <el-input v-model="employeeForm.militaryRank" placeholder="請輸入軍階" />
                  </el-form-item>
                  <el-form-item label="退伍年">
                    <el-input-number v-model="employeeForm.dischargeYear" :min="1900" :max="CURRENT_YEAR + 10"
                      :step="1" :value-on-clear="null" controls-position="right" placeholder="請輸入退伍年" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <div class="form-section__header">
                  <h3 class="form-section__title">工作經歷</h3>
                  <el-button size="small" data-test="add-experience-button" @click="addExperience">新增經歷</el-button>
                </div>
                <div v-if="!employeeForm.experiences.length" class="form-section__empty">尚無工作經歷</div>
                <div v-for="(exp, i) in employeeForm.experiences" :key="i" class="record-item">
                  <div class="form-grid form-grid--four">
                    <el-form-item label="單位名稱">
                      <el-input v-model="exp.unit" placeholder="請輸入單位名稱" />
                    </el-form-item>
                    <el-form-item label="職稱">
                      <el-input v-model="exp.title" placeholder="請輸入職稱" />
                    </el-form-item>
                    <el-form-item label="到職年月">
                      <el-date-picker v-model="exp.start" type="month" placeholder="選擇到職年月" format="YYYY/MM"
                        value-format="YYYY-MM" />
                    </el-form-item>
                    <el-form-item label="離職年月">
                      <el-date-picker v-model="exp.end" type="month" placeholder="選擇離職年月" format="YYYY/MM"
                        value-format="YYYY-MM" />
                    </el-form-item>
                  </div>
                  <el-button link type="danger" class="record-item__remove" @click="removeExperience(i)">刪除</el-button>
                </div>
              </section>

              <section class="form-section">
                <div class="form-section__header">
                  <h3 class="form-section__title">證照</h3>
                  <el-button size="small" data-test="add-license-button" @click="addLicense">新增證照</el-button>
                </div>
                <div v-if="!employeeForm.licenses.length" class="form-section__empty">尚無證照</div>
                <div v-for="(license, i) in employeeForm.licenses" :key="`license-${i}`" class="record-item">
                  <div class="form-grid form-grid--four">
                    <el-form-item label="證照名稱">
                      <el-input v-model="license.name" placeholder="請輸入證照名稱" />
                    </el-form-item>
                    <el-form-item label="證照字號">
                      <el-input v-model="license.number" placeholder="請輸入證照字號" />
                    </el-form-item>
                    <el-form-item label="核發日期">
                      <el-date-picker v-model="license.startDate" type="date" placeholder="選擇核發日期"
                        format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                    </el-form-item>
                    <el-form-item label="有效期限">
                      <el-date-picker v-model="license.endDate" type="date" placeholder="選擇有效期限"
                        format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                    </el-form-item>
                    <el-form-item label="證照檔案" class="span-all">
                      <el-upload v-model:file-list="license.fileList" action="#" multiple list-type="text"
                        :before-upload="handleAttachmentBeforeUpload" :http-request="handleAttachmentRequest"
                        :on-success="(res, file, fileList) => handleAttachmentSuccess('licenses', i, res, file, fileList)"
                        :on-remove="(file, fileList) => handleAttachmentRemove('licenses', i, file, fileList)">
                        <el-button size="small">上傳檔案</el-button>
                        <template #tip>
                          <div class="hr-hint">{{ ATTACHMENT_HINT }}</div>
                        </template>
                      </el-upload>
                    </el-form-item>
                  </div>
                  <el-button link type="danger" class="record-item__remove" @click="removeLicense(i)">刪除</el-button>
                </div>
              </section>

              <section class="form-section">
                <div class="form-section__header">
                  <h3 class="form-section__title">教育訓練</h3>
                  <el-button size="small" data-test="add-training-button" @click="addTraining">新增教育訓練</el-button>
                </div>
                <div v-if="!employeeForm.trainings.length" class="form-section__empty">尚無教育訓練紀錄</div>
                <div v-for="(training, i) in employeeForm.trainings" :key="`training-${i}`" class="record-item">
                  <div class="form-grid form-grid--four">
                    <el-form-item label="課程名稱">
                      <el-input v-model="training.course" placeholder="請輸入課程名稱" />
                    </el-form-item>
                    <el-form-item label="課程代碼">
                      <el-input v-model="training.courseNo" placeholder="請輸入課程代碼" />
                    </el-form-item>
                    <el-form-item label="上課日期">
                      <el-date-picker v-model="training.date" type="date" placeholder="選擇日期" format="YYYY/MM/DD"
                        value-format="YYYY-MM-DD" />
                    </el-form-item>
                    <el-form-item label="積分">
                      <el-input-number v-model="training.score" :min="0" :step="0.5" :value-on-clear="null"
                        controls-position="right" />
                    </el-form-item>
                    <el-form-item label="積分類別" class="span-all">
                      <el-select v-model="training.category" multiple collapse-tags collapse-tags-tooltip
                        placeholder="選擇積分類別">
                        <el-option v-for="option in creditCategoryOptions" :key="option.value"
                          :label="option.label" :value="option.value" />
                      </el-select>
                    </el-form-item>
                    <el-form-item label="訓練檔案" class="span-all">
                      <el-upload v-model:file-list="training.fileList" action="#" multiple list-type="text"
                        :before-upload="handleAttachmentBeforeUpload" :http-request="handleAttachmentRequest"
                        :on-success="(res, file, fileList) => handleAttachmentSuccess('trainings', i, res, file, fileList)"
                        :on-remove="(file, fileList) => handleAttachmentRemove('trainings', i, file, fileList)">
                        <el-button size="small">上傳檔案</el-button>
                        <template #tip>
                          <div class="hr-hint">{{ ATTACHMENT_HINT }}</div>
                        </template>
                      </el-upload>
                    </el-form-item>
                  </div>
                  <el-button link type="danger" class="record-item__remove" @click="removeTraining(i)">刪除</el-button>
                </div>
              </section>
            </div>
          </el-tab-pane>

          <!-- 薪資與假勤：薪資、投保、帳戶、每月調整、特休、調休 -->
          <el-tab-pane name="salary">
            <template #label>
              <span class="tab-label" :class="{ 'has-error': employeeTabErrors.salary }" data-test="employee-tab-salary">
                薪資與假勤<span v-if="employeeTabErrors.salary" class="tab-error-count">{{ employeeTabErrors.salary }}</span>
              </span>
            </template>

            <div class="tab-content">
              <section class="form-section">
                <h3 class="form-section__title">薪資</h3>
                <div class="form-grid">
                  <el-form-item label="薪資類別">
                    <el-select v-model="employeeForm.salaryType" placeholder="選擇類別" clearable value-on-clear="">
                      <el-option v-for="s in SALARY_TYPES" :key="s" :label="s" :value="s" />
                    </el-select>
                  </el-form-item>
                  <el-form-item label="薪資金額">
                    <el-input-number v-model="employeeForm.salaryAmount" :min="0" :step="1000" :value-on-clear="0"
                      controls-position="right" />
                  </el-form-item>
                  <el-form-item label="勞退自提" prop="laborPensionSelf">
                    <el-input-number v-model="employeeForm.laborPensionSelf" :min="0" :step="100" :value-on-clear="0"
                      controls-position="right" />
                  </el-form-item>
                  <el-form-item label="員工預支" prop="employeeAdvance">
                    <el-input-number v-model="employeeForm.employeeAdvance" :min="0" :step="100" :value-on-clear="0"
                      controls-position="right" />
                  </el-form-item>
                  <el-form-item label="自動計算加班費">
                    <el-switch v-model="employeeForm.autoOvertimeCalc" active-text="是" inactive-text="否"
                      data-test="employee-auto-overtime-calc" @change="autoOvertimeCalcTouched = true" />
                    <div class="hr-hint" data-test="employee-auto-overtime-calc-hint">{{ autoOvertimeCalcHint }}</div>
                  </el-form-item>
                  <el-form-item class="span-all" label="薪資項目" prop="salaryItems">
                    <el-select v-model="employeeForm.salaryItems" multiple collapse-tags collapse-tags-tooltip
                      placeholder="選擇薪資項目">
                      <el-option v-for="item in salaryItemOptionsForUI" :key="item.value" :label="item.label"
                        :value="item.value" />
                    </el-select>
                  </el-form-item>
                  <el-form-item v-for="item in selectedSalaryItemsForUI" :key="item.value"
                    :label="item.label" class="salary-item-amount-item">
                    <el-input-number v-model="employeeForm.salaryItemAmounts[item.value]" :min="0" :step="100"
                      :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">勞健保投保</h3>
                <div class="form-grid form-grid--four">
                  <el-form-item label="勞保投保薪資" prop="laborInsuredSalary">
                    <el-input-number v-model="employeeForm.laborInsuredSalary" :min="0" :step="1000"
                      :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="勞退投保薪資" prop="pensionInsuredSalary">
                    <el-input-number v-model="employeeForm.pensionInsuredSalary" :min="0" :step="1000"
                      :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="健保投保薪資" prop="healthInsuredSalary">
                    <el-input-number v-model="employeeForm.healthInsuredSalary" :min="0" :step="1000"
                      :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="眷口數（人）" prop="dependentCount">
                    <el-input-number v-model="employeeForm.dependentCount" :min="0" :step="1" :value-on-clear="0"
                      controls-position="right" />
                  </el-form-item>
                  <!-- 勞保費自付額：空白＝薪資計算時依勞保投保薪資的級距自動計算（投保薪資改了也會跟著變）；
                       有填就固定用填的金額。「帶入」把目前的試算值填進來再微調 -->
                  <el-form-item label="勞保費自付額" prop="monthlySalaryAdjustments.laborInsuranceFee" data-test="labor-insurance-fee">
                    <el-input-number v-model="employeeForm.monthlySalaryAdjustments.laborInsuranceFee" :min="0" :step="10"
                      :value-on-clear="null" controls-position="right"
                      :placeholder="laborInsuranceFeeEstimate != null ? `自動：${laborInsuranceFeeEstimate}` : '自動計算'" />
                    <div class="hr-hint" data-test="labor-insurance-fee-hint">
                      <template v-if="laborInsuranceFeeEstimate != null">
                        依投保薪資試算 {{ laborInsuranceFeeEstimate.toLocaleString() }} 元
                        <el-button link type="primary" size="small" data-test="labor-insurance-fee-apply"
                          @click="applyLaborInsuranceFeeEstimate">帶入</el-button>
                      </template>
                      <template v-else>空白＝依勞保投保薪資自動計算</template>
                    </div>
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">銀行帳戶</h3>
                <div class="form-grid form-grid--four">
                  <el-form-item label="薪資帳戶 A 銀行代碼/名稱">
                    <el-input v-model="employeeForm.salaryAccountA.bank" placeholder="請輸入銀行資訊" />
                  </el-form-item>
                  <el-form-item label="薪資帳戶 A 帳號">
                    <el-input v-model="employeeForm.salaryAccountA.acct" placeholder="請輸入帳號" />
                  </el-form-item>
                  <el-form-item label="薪資帳戶 B 銀行代碼/名稱">
                    <el-input v-model="employeeForm.salaryAccountB.bank" placeholder="請輸入銀行資訊" />
                  </el-form-item>
                  <el-form-item label="薪資帳戶 B 帳號">
                    <el-input v-model="employeeForm.salaryAccountB.acct" placeholder="請輸入帳號" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">每月薪資調整</h3>
                <p class="hr-hint form-section__hint">作為每月薪資計算的預設值，不必每次簽核。</p>
                <div class="form-grid">
                  <el-form-item label="健保費自付額" prop="monthlySalaryAdjustments.healthInsuranceFee">
                    <el-input-number v-model="employeeForm.monthlySalaryAdjustments.healthInsuranceFee"
                      :min="0" :step="50" :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="債權扣押" prop="monthlySalaryAdjustments.debtGarnishment">
                    <el-input-number v-model="employeeForm.monthlySalaryAdjustments.debtGarnishment"
                      :min="0" :step="100" :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="其他扣款" prop="monthlySalaryAdjustments.otherDeductions">
                    <el-input-number v-model="employeeForm.monthlySalaryAdjustments.otherDeductions"
                      :min="0" :step="100" :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="人力績效獎金" prop="monthlySalaryAdjustments.performanceBonus">
                    <el-input-number v-model="employeeForm.monthlySalaryAdjustments.performanceBonus"
                      :min="0" :step="100" :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="其他獎金" prop="monthlySalaryAdjustments.otherBonuses">
                    <el-input-number v-model="employeeForm.monthlySalaryAdjustments.otherBonuses"
                      :min="0" :step="100" :value-on-clear="0" controls-position="right" />
                  </el-form-item>
                  <el-form-item label="調整說明" class="span-all" prop="monthlySalaryAdjustments.notes">
                    <el-input v-model="employeeForm.monthlySalaryAdjustments.notes" type="textarea" :rows="2"
                      placeholder="請輸入薪資調整的說明或備註" />
                  </el-form-item>
                </div>
              </section>

              <section class="form-section">
                <h3 class="form-section__title">特休</h3>
                <p class="hr-hint form-section__hint">單位是小時（1 天 = 8 小時）；特休申請核准後系統會自動扣減。</p>
                <el-alert v-if="annualLeaveUnitNotice" type="warning" :closable="false" show-icon
                  class="annual-leave-unit-warning">
                  <template #title>{{ annualLeaveUnitNotice.title }}</template>
                  <p>{{ annualLeaveUnitNotice.message }}</p>
                  <el-checkbox v-model="employeeForm.annualLeave.unitConfirmed">{{ annualLeaveUnitNotice.confirmLabel }}</el-checkbox>
                </el-alert>
                <div class="form-grid form-grid--four">
                  <el-form-item label="年度特休總時數" prop="annualLeave.totalHours">
                    <el-input-number v-model="employeeForm.annualLeave.totalHours" :min="0" :max="3000" :step="0.5"
                      :precision="2" :value-on-clear="0" controls-position="right" placeholder="0" />
                    <div class="hr-hint">約 {{ annualLeaveDaysText(employeeForm.annualLeave?.totalHours) }} 天</div>
                  </el-form-item>
                  <el-form-item label="特休已使用時數" prop="annualLeave.usedHours">
                    <el-input-number v-model="employeeForm.annualLeave.usedHours" :min="0" :step="0.5"
                      :precision="2" :value-on-clear="0" controls-position="right" placeholder="0" />
                    <div class="hr-hint">
                      剩餘 {{ annualLeaveRemainingHours(employeeForm.annualLeave) }} 小時（約 {{ annualLeaveDaysText(annualLeaveRemainingHours(employeeForm.annualLeave)) }} 天）
                    </div>
                  </el-form-item>
                  <el-form-item label="年度" prop="annualLeave.year">
                    <el-input-number v-model="employeeForm.annualLeave.year" :min="2020" :max="2050" :step="1"
                      controls-position="right" :placeholder="String(CURRENT_YEAR)" />
                  </el-form-item>
                  <el-form-item label="請假期限" prop="annualLeave.expiryDate">
                    <el-date-picker v-model="employeeForm.annualLeave.expiryDate" type="date" placeholder="選擇請假期限日期"
                      format="YYYY/MM/DD" value-format="YYYY-MM-DD" />
                  </el-form-item>
                  <!-- 加班補休（以前叫「積假」、單位是天；改成小時，舊資料乘 8 換算）：人資維護總時數與已使用時數 -->
                  <el-form-item label="加班補休時數" prop="annualLeave.overtimeCompHours" data-test="overtime-comp-hours">
                    <el-input-number v-model="employeeForm.annualLeave.overtimeCompHours" :min="0" :max="3000" :step="0.5"
                      :precision="2" :value-on-clear="0" controls-position="right" placeholder="0" />
                    <div class="hr-hint">約 {{ annualLeaveDaysText(employeeForm.annualLeave?.overtimeCompHours) }} 天</div>
                  </el-form-item>
                  <el-form-item label="加班補休已使用時數" prop="annualLeave.overtimeCompUsedHours" data-test="overtime-comp-used-hours">
                    <el-input-number v-model="employeeForm.annualLeave.overtimeCompUsedHours" :min="0" :max="3000" :step="0.5"
                      :precision="2" :value-on-clear="0" controls-position="right" placeholder="0" />
                    <div class="hr-hint" data-test="overtime-comp-remaining">
                      剩餘 {{ overtimeCompRemainingHours(employeeForm.annualLeave) }} 小時（約 {{ annualLeaveDaysText(overtimeCompRemainingHours(employeeForm.annualLeave)) }} 天）
                    </div>
                  </el-form-item>
                  <el-form-item label="備註" class="span-all" prop="annualLeave.notes">
                    <el-input v-model="employeeForm.annualLeave.notes" type="textarea" :rows="2"
                      placeholder="請輸入特休相關備註" />
                  </el-form-item>
                </div>
              </section>

              <!-- 調休存摺（客戶稱為移休；取代以前人資手動填的「補休時數」）：國定假日適逢休息日／例假自動存入；
                   管理員可手動給予、扣除、作廢，並填寫員工在「我的調休」看得到的存摺備註（本人、直屬主管與管理員看得到，排班人員看不到） -->
              <section class="form-section" data-test="employee-comp-leave">
                <CompensatoryLeavePanel
                  v-if="employeeDialogTab === 'salary' && isEditingEmployee && editingEmployeeId"
                  :employee-id="editingEmployeeId"
                  title="調休存摺（移休）"
                  :can-manage="canManageCompLeave"
                />
                <template v-else-if="!isEditingEmployee">
                  <h3 class="form-section__title">調休存摺（移休）</h3>
                  <p class="hr-hint form-section__hint">員工建立後可在這裡查看調休存摺；國定假日適逢休息日／例假會自動存入調休，管理員也可以手動給予。</p>
                </template>
              </section>
            </div>
          </el-tab-pane>
        </el-tabs>
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button data-test="employee-cancel-button" @click="requestEmployeeDialogClose()">取消</el-button>
          <el-button type="primary" data-test="employee-save-button" :loading="employeeSaving"
            @click="saveEmployee">儲存</el-button>
        </div>
      </template>
    </el-dialog>

    <!-- 批量匯入：1 準備檔案 → 2 選擇檔案（立刻預覽）→ 3 匯入 → 結果 -->
    <el-dialog v-model="bulkImportDialogVisible" title="批量匯入員工" width="760px"
      top="5vh" class="bulk-import-dialog" :fullscreen="isMobile" :close-on-click-modal="false"
      :before-close="handleBulkImportDialogBeforeClose">
      <template v-if="!bulkImportDone">
        <section class="bulk-import-step">
          <h3 class="bulk-import-step__title">1. 準備檔案</h3>
          <el-alert type="info" show-icon :closable="false">
            <template #title>
              下載範本後依欄位填寫資料，或直接使用範本內建的 5 筆示範資料測試匯入流程。
            </template>
            <div>必填欄位：{{ bulkImportRequiredFieldNames.join('、') }}；沒有設定預設登入密碼時，身分證號也必填（作為初始密碼）。</div>
          </el-alert>
          <div class="bulk-import-step__actions">
            <el-button data-test="bulk-import-template-download" @click="downloadBulkImportTemplate">下載匯入範本</el-button>
            <el-button link type="primary" data-test="bulk-import-field-guide-toggle"
              @click="bulkImportFieldGuideVisible = !bulkImportFieldGuideVisible">
              {{ bulkImportFieldGuideVisible ? '收合欄位說明' : '查看欄位說明' }}
            </el-button>
          </div>
          <div v-if="bulkImportFieldGuideVisible" class="bulk-import-guide" data-test="bulk-import-field-guide">
            <table class="bulk-import-guide__table">
              <thead>
                <tr>
                  <th>Excel 欄位（英文）</th>
                  <th>欄位說明</th>
                  <th>必填</th>
                </tr>
              </thead>
              <tbody v-for="section in bulkImportTemplateSections" :key="section.title">
                <tr class="bulk-import-guide__group">
                  <td colspan="3">{{ section.title }}</td>
                </tr>
                <tr v-for="field in section.fields" :key="field.key">
                  <td><code class="bulk-import-header-code">{{ field.header }}</code></td>
                  <td>{{ field.displayDescription || field.description || field.label || field.header }}</td>
                  <td>{{ field.required ? '必填' : '' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="bulk-import-step">
          <h3 class="bulk-import-step__title">2. 選擇檔案</h3>
          <el-upload drag action="" :auto-upload="false" accept=".xlsx,.csv" :file-list="bulkImportUploadFileList"
            :limit="1" :on-change="handleBulkImportFileChange" :on-remove="handleBulkImportFileRemove"
            :on-exceed="handleBulkImportFileExceed" :disabled="bulkImportLoading">
            <div class="el-upload__text">
              將檔案拖曳至此或 <em>點此選擇</em>
            </div>
            <template #tip>
              <div class="hr-hint">支援 .xlsx、.csv，檔案大小上限 5MB；已選檔案時再選一個即可更換</div>
            </template>
          </el-upload>
        </section>

        <section class="bulk-import-step">
          <h3 class="bulk-import-step__title">3. 匯入設定</h3>
          <el-form :model="bulkImportForm" label-position="top" class="bulk-import-options">
            <div class="form-grid">
              <el-form-item label="新員工的系統權限" required>
                <el-select v-model="bulkImportForm.options.defaultRole" placeholder="請選擇預設權限">
                  <el-option v-for="role in ROLE_OPTIONS" :key="role.value" :label="role.label" :value="role.value" />
                </el-select>
              </el-form-item>
              <el-form-item label="預設登入密碼">
                <el-input v-model="bulkImportForm.options.resetPassword" type="password" show-password
                  autocomplete="new-password" placeholder="未設定則為該員工的身分證號" />
              </el-form-item>
              <el-form-item label="更新已存在的員工資料" class="span-all">
                <el-switch v-model="bulkImportForm.options.updateExisting" data-test="bulk-import-update-existing" />
                <div v-if="!bulkImportForm.options.updateExisting" class="hr-hint">
                  未開啟時，只要檔案裡有人已經存在就會停止匯入。
                </div>
                <div v-else class="hr-hint bulk-import-update-hint">
                  以員工編號（找不到時以 Email）比對系統裡已有的員工：已有的人「更新」檔案裡有填的欄位，
                  沒有的人才「新增」。檔案裡空白的欄位不會清掉原有資料；帳號、權限、Email 與密碼不會被更動。
                  例外：簽核標籤、簽核角色、簽核層級只要檔案裡有這個欄位就以檔案為準（填了會取代原有設定、儲存格空白會清空）。
                </div>
              </el-form-item>
            </div>
          </el-form>
        </section>
      </template>

      <div class="bulk-import-result" data-test="bulk-import-result"
        v-if="bulkImportDone || bulkImportPreview.length || bulkImportErrors.length || bulkImportErrorMessage || bulkImportWarnings.length">
        <el-alert v-if="bulkImportDone" type="success" :closable="false" show-icon class="bulk-import-done"
          data-test="bulk-import-done">
          <template #title>{{ bulkImportDoneTitle }}</template>
          <div>新帳號的登入帳號是員工編號；初始密碼是{{ bulkImportUsedDefaultPassword ? '剛才設定的預設登入密碼' : '該員工的身分證號' }}，請提醒員工登入後變更密碼。</div>
        </el-alert>

        <el-alert v-if="bulkImportErrors.length || bulkImportErrorMessage" type="error" :closable="false" show-icon class="bulk-import-error"
          data-test="bulk-import-errors">
          <template #title>{{ bulkImportErrorTitle }}</template>
          <ul v-if="bulkImportErrors.length" class="error-list">
            <li v-for="(error, idx) in bulkImportErrors" :key="idx">{{ error }}</li>
          </ul>
        </el-alert>

        <el-alert v-if="bulkImportWarnings.length" type="warning" :closable="false" show-icon
          class="bulk-import-warning" data-test="bulk-import-warnings">
          <template #title>匯入已完成，但有 {{ bulkImportWarnings.length }} 項資料已自動調整或略過，請抽查確認：</template>
          <ul class="error-list">
            <li v-for="(warning, idx) in bulkImportWarnings" :key="idx">{{ warning }}</li>
          </ul>
        </el-alert>

        <div v-if="bulkImportPreview.length" class="bulk-import-preview">
          <h4 class="bulk-import-preview__title">
            {{ bulkImportDone ? '匯入結果' : `預覽（共 ${bulkImportPreview.length} 筆，尚未匯入）` }}
          </h4>
          <p v-if="!bulkImportDone && bulkImportColumnSummary" class="hr-hint bulk-import-columns" data-test="bulk-import-columns">
            會匯入檔案裡的 {{ bulkImportColumnSummary.recognized.length }} 個欄位：{{ bulkImportColumnSummary.recognized.map(config => config.label).join('、') }}。
            <span v-if="bulkImportColumnSummary.unknown.length" class="hr-hint--warning">
              檔案裡系統不認得、不會匯入的欄位：{{ bulkImportColumnSummary.unknown.join('、') }}
            </span>
          </p>
          <el-table :data="bulkImportPreview" size="small" max-height="260">
            <el-table-column v-if="bulkImportPreview.some(item => item.action)" label="處理" width="72">
              <template #default="{ row }">
                <el-tag :type="row.action === 'updated' ? 'warning' : 'success'" size="small" disable-transitions>
                  {{ row.action === 'updated' ? '更新' : '新增' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="employeeNo" label="員工編號" width="120" />
            <el-table-column prop="name" label="姓名" width="120" />
            <el-table-column label="部門" min-width="120" show-overflow-tooltip>
              <template #default="{ row }">{{ row.departmentName || departmentName(row.department) }}</template>
            </el-table-column>
            <el-table-column v-if="bulkImportDone" label="權限" width="88">
              <template #default="{ row }">{{ getRoleLabel(row.role) }}</template>
            </el-table-column>
            <el-table-column v-else prop="status" label="人員狀態" width="110" />
            <el-table-column prop="email" label="Email" min-width="160" show-overflow-tooltip />
          </el-table>
        </div>
      </div>

      <template #footer>
        <template v-if="bulkImportDone">
          <el-button data-test="bulk-import-again" @click="restartBulkImport">匯入其他檔案</el-button>
          <el-button type="primary" data-test="bulk-import-finish" @click="finishBulkImport">完成</el-button>
        </template>
        <template v-else>
          <el-button @click="handleBulkImportDialogCancel">取消</el-button>
          <el-button type="primary" data-test="bulk-import-submit" :loading="bulkImportLoading"
            :disabled="!canSubmitBulkImport || bulkImportLoading" @click="submitBulkImport()">
            {{ bulkImportPreview.length ? `匯入 ${bulkImportPreview.length} 筆` : '匯入' }}
          </el-button>
        </template>
      </template>
    </el-dialog>

    <el-dialog v-model="referenceMappingDialogVisible" title="補齊機構／部門對應"
      width="640px" class="reference-mapping-dialog" :close-on-click-modal="false">
      <p class="reference-mapping-tip">
        檔案裡有系統對不到的機構、部門或小單位。請為每一筆指定既有的項目，或選擇忽略（該欄位留空）後重新匯入。
      </p>

      <!-- 外層先用 v-if 包住，裡面再單純 v-for -->
      <div v-if="referenceMappingDialogVisible">
        <!-- Vue 3 的 v-if 優先權高於 v-for，兩者寫在同一個元素上時 v-for 的
             區域變數（這裡是 section）在 v-if 求值當下還不存在，整段永遠不會
             渲染。改用 template v-for 搭配內層元素的 v-if 才能各自判斷每個
             section 是否有資料要顯示。 -->
        <template v-for="section in referenceMappingSectionsForUI" :key="section.type">
          <div v-if="section && Array.isArray(section.values) && section.values.length"
            class="reference-mapping-section">
            <h4 class="reference-mapping-title">
              {{ getReferenceMappingLabel(section.type) }}對應
            </h4>

            <div v-for="entry in section.values" :key="getReferenceEntryKey(entry)" class="reference-mapping-item">
              <div class="reference-mapping-info">
                <span class="reference-mapping-value">
                  {{ entry.value || '（空值）' }}
                </span>
                <span class="reference-mapping-rows">
                  出現於第 {{ (entry.rows || []).join('、') }} 列
                </span>
              </div>

              <el-radio-group v-model="getRefSel(section.type, getReferenceEntryKey(entry)).mode"
                class="reference-mapping-mode">
                <el-radio value="map">指定既有資料</el-radio>
                <el-radio value="ignore">忽略（這個欄位留空）</el-radio>
              </el-radio-group>

              <el-select v-if="getRefSel(section.type, getReferenceEntryKey(entry)).mode === 'map'"
                v-model="getRefSel(section.type, getReferenceEntryKey(entry)).targetId" placeholder="請選擇既有項目"
                class="reference-mapping-select" filterable clearable value-on-clear="">
                <el-option v-for="option in section.options" :key="option.id"
                  :label="buildReferenceOptionLabel(section.type, option)" :value="option.id" />
              </el-select>
            </div>
          </div>
        </template>

        <div v-if="!hasPendingReferenceMappings" class="reference-mapping-empty">
          所有參照皆已處理，請重新送出匯入。
        </div>
      </div>

      <template #footer>
        <el-button @click="referenceMappingDialogVisible = false" :disabled="referenceMappingSubmitting">
          取消
        </el-button>
        <el-button type="primary" :loading="referenceMappingSubmitting" @click="confirmReferenceMappings">
          套用並重新匯入
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, computed, watch, reactive, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { apiFetch, importEmployeesBulk } from '../../api'
import EmployeeAvatar from '../EmployeeAvatar.vue'
import PageHeader from '../PageHeader.vue'
import CompensatoryLeavePanel from '../CompensatoryLeavePanel.vue'
import { resolveUserRole } from '../../utils/roleResolver'
import { taiwanDateKey } from '../../utils/dateFormatter'
import { useIsMobile } from '../../utils/useIsMobile'
import { LEGACY_ANNUAL_LEAVE_DAYS_MAX, readAnnualLeaveHours } from '../../utils/leaveBalance'
import { HOLIDAY_REGIME_OPTIONS } from '../../constants/holidayCalendar'
import { useProfileStore } from '../../stores/profile'
import {
  acquireEmployeePhoto,
  getPhotoPath,
  invalidateEmployeePhoto,
  prepareEmployeePhotoFile,
  revokeEmployeePhotoUrl,
} from '../../utils/photoUrl'

// 常數定義
const CURRENT_YEAR = new Date().getFullYear()

// 畫面寬度小於 768px（手機）：對話框改全螢幕、篩選收合、不顯示勾選欄與刪除
const isMobile = useIsMobile()
// 畫面寬度小於 1024px（平板直放、手機）：側邊選單佔掉一部分寬度，清單只留關鍵欄位（部門／小單位併到姓名下方）
const isCompactList = useIsMobile('(max-width: 1023px)')

// 👉 搜尋查詢字串
const searchQuery = ref('')

// 👉 清單篩選（機構／部門／小單位／在職狀態／系統權限）。搜尋與篩選都交給伺服器查詢：
// 清單是分頁載入的，只在目前這一頁裡過濾會漏掉其他頁的人；伺服器的搜尋還包含職稱，
// 以前在前端又用姓名／編號／Email 過濾一次，只靠職稱找到的人會被濾掉，畫面變成空白但筆數不是 0
const organizationFilter = ref('')
const departmentFilter = ref(null)
const subDepartmentFilter = ref('')
const statusFilter = ref('')
const roleFilter = ref('')
const EMPLOYMENT_STATUS_OPTIONS = ['正職員工', '試用期員工', '離職員工', '留職停薪']

const sameId = (a, b) => String(a ?? '') === String(b ?? '')

// 👉 下拉選單的部門列表：選了機構就只列該機構的部門；沒選機構而且有多個機構時，名稱後面加上機構方便分辨
const departmentFilterOptions = computed(() => {
  const organization = organizationFilter.value
  const showOrganization = !organization && orgList.value.length > 1
  return departmentList.value
    .filter(department => !organization || sameId(department.organization, organization))
    .map(department => {
      const orgName = showOrganization ? organizationName(department.organization) : ''
      return { value: department._id, label: orgName ? `${department.name}（${orgName}）` : department.name }
    })
})

// 👉 下拉選單的小單位列表：選了部門就只列該部門的小單位；沒選部門時列出（所選機構的）全部小單位並帶上部門名稱
const subDepartmentFilterOptions = computed(() => {
  const department = departmentFilter.value
  const organization = organizationFilter.value
  return subDepartmentList.value
    .filter(unit => {
      if (department) return sameId(unit.department, department)
      if (!organization) return true
      const parent = departmentList.value.find(item => sameId(item._id, unit.department))
      return Boolean(parent) && sameId(parent.organization, organization)
    })
    .map(unit => {
      const deptName = department ? '' : departmentName(unit.department)
      return { value: unit._id, label: deptName ? `${deptName}／${unit.name}` : unit.name }
    })
})

const hasActiveEmployeeFilters = computed(() => Boolean(
  String(searchQuery.value ?? '').trim() ||
  organizationFilter.value ||
  departmentFilter.value ||
  subDepartmentFilter.value ||
  statusFilter.value ||
  roleFilter.value
))

// 搜尋以外、已經套用的篩選數量（手機的「篩選」按鈕上顯示）
const activeEmployeeFilterCount = computed(() =>
  [organizationFilter.value, departmentFilter.value, subDepartmentFilter.value, statusFilter.value, roleFilter.value]
    .filter(Boolean).length
)
const mobileFiltersVisible = ref(false)

function resetEmployeeFilters() {
  searchQuery.value = ''
  organizationFilter.value = ''
  departmentFilter.value = null
  subDepartmentFilter.value = ''
  statusFilter.value = ''
  roleFilter.value = ''
}


// ========= 新增：Excel/CSV 讀取與預覽核心 =========

const BULK_IMPORT_MAX_FILE_SIZE = 5 * 1024 * 1024

// Prefer the bundled dependency; a preloaded self-hosted build remains compatible.
async function loadXLSX() {
  if (typeof window !== 'undefined' && window && window.XLSX && window.XLSX.utils) {
    return window.XLSX
  }

  const mod = await import('xlsx')
  const XLSX = mod?.default || mod?.XLSX || mod
  if (XLSX?.utils && XLSX?.read) return XLSX

  throw new Error('XLSX_MODULE_INVALID_OR_NOT_FOUND')
}

function stripBOM(s = '') { return s.replace(/^\uFEFF/, '') }

function decodeText(buf) {
  try {
    // 先嘗試 UTF-8
    let s = new TextDecoder('utf-8', { fatal: false }).decode(buf)
    // 若前兩碼是 UTF-16LE BOM（0xFF 0xFE），再用 UTF-16LE 重新解
    if (s.length >= 2 && s.charCodeAt(0) === 0xFEFF) s = stripBOM(s)
    // 粗判：如果第一行幾乎都是 \0，代表可能用錯編碼，再試 UTF-16LE
    const zeroRatio = (s.slice(0, 64).match(/\x00/g) || []).length / Math.max(1, Math.min(64, s.length))
    if (zeroRatio > 0.2) throw new Error('maybe-utf16le')
    return stripBOM(s)
  } catch {
    // 再用 UTF-16LE 試一次
    try {
      return stripBOM(new TextDecoder('utf-16le', { fatal: false }).decode(buf))
    } catch {
      // 最後退回把 buffer 當 binary string
      let bin = ''
      const bytes = new Uint8Array(buf)
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
      return stripBOM(bin)
    }
  }
}

// 簡易 TSV/CSV 文字解析 → 二維陣列（只特別處理 tab；逗號交給 xlsx）
function parseTSVToRows(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter(l => l.length > 0)
  if (!lines.length) return []
  // 選分隔符：若 tab 欄位數量明顯多於逗號，採 tab
  const first = lines[0]
  const tabCount = (first.match(/\t/g) || []).length
  const commaCount = (first.match(/,/g) || []).length
  const delim = tabCount > commaCount ? '\t' : null
  if (!delim) return []  // 留給 xlsx 的 CSV 路徑處理
  return lines.map(line => line.split('\t'))
}


// 檔名副檔名（僅用於判斷提示，不影響解析）
function getFileExt(file) {
  const name = typeof file?.name === 'string' ? file.name : ''
  const m = name.match(/\.([^.]+)$/i)
  return m ? m[1].toLowerCase() : ''
}

// 讀取為 ArrayBuffer（給 XLSX.read 使用）
async function fileToArrayBuffer(file) {
  if (file.arrayBuffer) return await file.arrayBuffer()
  // Safari 舊版 fallback
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsArrayBuffer(file)
  })
}

// 將 1990/3/2、1990-3-2 這類轉為 1990-03-02；非日期字串原樣回傳
function normalizeDateLike(value) {
  if (value == null || value === '') return ''
  const s = String(value).trim().replace(/\./g, '-').replace(/\//g, '-')
  // 年-月-日（寬鬆）：yyyy-m-d 或 yy-m-d（只接受4碼年做轉換）
  const m = s.match(/^(\d{4})[-](\d{1,2})[-](\d{1,2})$/)
  if (!m) return s
  const yyyy = m[1]
  const mm = String(m[2]).padStart(2, '0')
  const dd = String(m[3]).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

// 將 TRUE/FALSE/Yes/No/1/0 等轉 JS boolean 或原字串（預覽可保留原始字樣）
// 這裡回傳字串 'TRUE'/'FALSE' 以符合你目前 CSV 範例；若要轉 boolean 可改為 true/false
function normalizeBoolLike(value) {
  if (value == null || value === '') return ''
  const s = String(value).trim().toLowerCase()
  // 與伺服器匯入相同：是／否也接受
  if (['true', 'yes', 'y', '1', '是'].includes(s)) return 'TRUE'
  if (['false', 'no', 'n', '0', '否'].includes(s)) return 'FALSE'
  return String(value) // 不動
}

// 將逗號分隔字串 -> 陣列（空白會被 trim）
function toCommaArray(value) {
  if (value == null || value === '') return []
  return String(value)
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
}

// 最近一次解析檔案得到的：資料從第幾列開始（表頭 1 列＋中文說明 0 或 1 列）、第 1 列的欄位名稱
let lastParsedDataRowOffset = 2
let lastParsedHeaders = []

// 第 2 列是不是範本的「中文說明列」：與伺服器（employeeBulkImportController 的 CHINESE_HEADER_HINTS）用同一組文字、
// 同樣要有 3 格以上相同才算，兩邊才會對同一份檔案得到同樣的筆數與列號。
// 以前前端一律把第 2 列當說明列丟掉：沒有說明列的檔案，預覽少一筆、列號也差一列，但伺服器其實會匯入那一筆
const BULK_IMPORT_DESCRIPTION_ROW_HINTS = new Set([
  '員工編號',
  '姓名',
  '電子郵件 (必填唯一)',
  '手機號碼',
  '部門 ID',
  '主管員工 ID',
  '人員狀態 (正職員工/試用期/離職/留職停薪)'
])

function isBulkImportDescriptionRow(cells) {
  if (!Array.isArray(cells)) return false
  const matches = cells.filter(cell => BULK_IMPORT_DESCRIPTION_ROW_HINTS.has(String(cell ?? '').trim())).length
  return matches >= 3
}

function sheetToObjects(XLSX, ws) {
  if (!ws) return []
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
  if (!Array.isArray(rows) || rows.length === 0) return []

  // 第1行：英文表頭；第2行：中文說明（丟棄）；第3行起：資料。
  // 沒有中文說明列的檔案（自己整理的精簡檔）第 2 行就是資料，伺服器也是這樣判斷，預覽的筆數與列號要一致
  const headerRow = (rows[0] || []).map(h => stripBOM(String(h ?? '').trim()))
  const hasDescriptionRow = isBulkImportDescriptionRow(rows[1])
  lastParsedDataRowOffset = hasDescriptionRow ? 2 : 1
  lastParsedHeaders = headerRow.filter(Boolean)
  const dataRows = rows.slice(hasDescriptionRow ? 2 : 1)

  const objects = []
  for (const r of dataRows) {
    if (!Array.isArray(r)) continue
    const empty = r.every(v => String(v ?? '').trim() === '')
    if (empty) continue
    const obj = {}
    for (let i = 0; i < headerRow.length; i++) {
      const key = headerRow[i] || `col_${i}`
      obj[key] = r[i] ?? ''
    }
    objects.push(obj)
  }
  return objects
}

function normalizeHeaderKey(s = '') { return stripBOM(String(s)).trim().toLowerCase() }
function autoFixColumnMappingsFromHeader(headerKeys = []) {
  // 讓 mapping 與實際 CSV 表頭自動對齊（忽略大小寫/空白/BOM）
  const normMap = new Map(headerKeys.map(k => [normalizeHeaderKey(k), k]))
  BULK_IMPORT_FIELD_CONFIGS.forEach(cfg => {
    const want = cfg.header || cfg.key
    const hit = normMap.get(normalizeHeaderKey(want))
    if (hit) bulkImportForm.columnMappings[cfg.key] = hit
  })
}

async function parseFileToRowObjects(file) {
  const XLSX = await loadXLSX()
  const buf = await fileToArrayBuffer(file)

  // 1) Excel 檔用 xlsx 的二進位路徑。CSV 不走這條路：以位元組讀 CSV 需要指定 codepage，
  //    而打包進來的 xlsx 沒有 codepage 對照表，每讀一次就在主控台印一則錯誤；不指定的話沒有 BOM 的 UTF-8 檔會變成亂碼。
  //    CSV 改由下面的文字路徑處理（自己用 TextDecoder 解碼，有沒有 BOM 都正確）
  if (getFileExt(file) !== 'csv') {
    try {
      const wb = XLSX.read(buf, { type: 'array' })
      const name = wb.SheetNames?.[0]
      const ws = name ? wb.Sheets[name] : null
      const objs = sheetToObjects(XLSX, ws)
      if (objs.length) {
        // 自動修正 mapping（避免大小寫/空白差異）
        autoFixColumnMappingsFromHeader(Object.keys(objs[0]))
        return objs
      }
    } catch (e) {
      // 落到文字路徑
    }
  }

  // 2) 文字路徑：處理 UTF-8 / UTF-16LE、tab 分隔
  const text = decodeText(buf)
  // 先嘗試 tab 解析
  const tsvRows = parseTSVToRows(text)
  if (tsvRows.length) {
    const headerRow = (tsvRows[0] || []).map(h => stripBOM(String(h ?? '').trim()))
    const descRow = tsvRows[1] || []
    // 判斷第二列是否中文說明列（與 xlsx / csv 的路徑、伺服器用同一個規則）；若是則丟掉
    const isDesc = isBulkImportDescriptionRow(descRow)
    lastParsedDataRowOffset = isDesc ? 2 : 1
    lastParsedHeaders = headerRow.filter(Boolean)
    const dataRows = isDesc ? tsvRows.slice(2) : tsvRows.slice(1)

    // 自動修正 mapping
    autoFixColumnMappingsFromHeader(headerRow)

    // 組物件
    const objects = dataRows.map(row => {
      const obj = {}
      for (let i = 0; i < headerRow.length; i++) obj[headerRow[i] || `col_${i}`] = row[i] ?? ''
      return obj
    }).filter(obj => Object.values(obj).some(v => String(v ?? '').trim() !== ''))

    if (objects.length) return objects
  }

  // 3) 最後再用 xlsx 的字串路徑讀 CSV（UTF-8/UTF-16LE 皆可）
  try {
    const wb2 = XLSX.read(text, { type: 'string' })
    const name2 = wb2.SheetNames?.[0]
    const ws2 = name2 ? wb2.Sheets[name2] : null
    const objs2 = sheetToObjects(XLSX, ws2)
    if (objs2.length) {
      autoFixColumnMappingsFromHeader(Object.keys(objs2[0]))
      return objs2
    }
  } catch (e) {
    // ignore
  }

  // 都失敗就回空陣列（上層會提示）
  return []
}

// 將 keys / pending / options 預先整理成可直接渲染的 sections
const referenceMappingSectionsForUI = computed(() =>
  (referenceMappingKeys.value || []).map(type => ({
    type,
    values: Array.isArray(referenceMappingPending[type]) ? referenceMappingPending[type] : [],
    options: Array.isArray(referenceMappingOptions[type]) ? referenceMappingOptions[type] : []
  }))
)

const hasPendingReferenceMappings = computed(() =>
  referenceMappingSectionsForUI.value.some(section => section.values.length > 0)
)





// 由 mapping（bulkImportForm.columnMappings）將「英文字段」→「系統內鍵名」
// 例：employeeNo <- row[employeeId]、name <- row[name]
function mapRowToFormShape(row, mappings) {
  // 先把所有你在 BULK_IMPORT_FIELD_CONFIGS 宣告的 key 都走一次
  const out = {}
  for (const cfg of BULK_IMPORT_FIELD_CONFIGS) {
    const sysKey = cfg.key                                   // e.g. 'employeeNo'
    const excelHeader = mappings?.[sysKey] || cfg.header     // e.g. 'employeeId'
    const raw = row[excelHeader]

    switch (sysKey) {
      // 日期欄位統一格式
      case 'birthday':
      case 'hireDate':
      case 'appointDate':
      case 'resignDate':
      case 'dismissDate':
      case 'reAppointDate':
      case 'reDismissDate':
        out[sysKey] = normalizeDateLike(raw)
        break

      // 布林/是非欄位
      case 'isPartTime':
      case 'isClocking':
      case 'isIndigenous':
        out[sysKey] = normalizeBoolLike(raw)
        break

      // 假日制度（輪班/行政）：只去掉空白，是否合法由伺服器檢查
      case 'holidayRegime':
        out[sysKey] = String(raw ?? '').trim()
        break

      // 多值欄位（逗號分隔）
      case 'languages':
      case 'identityCategory':
      case 'salaryItems':
        out[sysKey] = toCommaArray(raw)
        break

      // 簽核標籤：逗號、頓號、分號都可以分隔，並套用與後端相同的整理規則
      case 'signTags':
        out[sysKey] = normalizeSignTagList(String(raw ?? '').split(/[,，、;；\r\n]+/))
        break

      // 純數字
      case 'laborPensionSelf':
      case 'employeeAdvance':
      case 'probationDays':
      case 'dischargeYear':
      case 'annualLeave.totalHours':
      case 'annualLeave.usedHours':
      case 'annualLeave.totalDays':
      case 'annualLeave.usedDays':
      case 'annualLeave.accumulatedLeave':
      case 'annualLeave.overtimeCompHours':
      case 'annualLeave.overtimeCompUsedHours':
      case 'annualLeave.compensatoryHours':
      case 'laborInsuredSalary':
      case 'pensionInsuredSalary':
      case 'healthInsuredSalary':
      case 'dependentCount':
        out[sysKey] = (raw === '' || raw == null) ? '' : String(raw).replace(/[^\d.-]/g, '')
        break

      default:
        out[sysKey] = raw ?? ''
        break
    }
  }
  return out
}

// 驗證：檢查必填欄位有無缺漏，回傳錯誤訊息陣列
function validateRequired(mappedRows, { rowOffset = 0 } = {}) {
  const errors = []
  const requiredKeys = BULK_IMPORT_FIELD_CONFIGS.filter(f => f.required).map(f => f.key)

  mappedRows.forEach((obj, idx) => {
    const miss = requiredKeys.filter(k => obj[k] == null || String(obj[k]).trim() === '')
    if (miss.length) {
      const missLabels = miss
        .map(k => {
          const f = BULK_IMPORT_FIELD_CONFIGS.find(x => x.key === k)
          return f?.label || f?.description || f?.header || k
        })
        .join('、')

      // ✅ 真正 Excel 行號：前面有 2 行 header，所以 + 2
      const excelRowNo = idx + 1 + rowOffset
      errors.push(`第 ${excelRowNo} 列缺少必填欄位：${missLabels}`)
    }
  })
  return errors
}


// 產生你畫面需要的「簡易預覽」欄位（表格目前只顯示這些）
// 匯入前的預覽顯示檔案裡的「人員狀態」（status）；role 是匯入後伺服器回傳的系統權限，匯入前沒有
function buildPreviewList(mappedRows) {
  return mappedRows.map(o => ({
    employeeNo: o.employeeNo || o.employeeId || '',
    name: o.name || '',
    department: o.department || '',
    status: o.employmentStatus || o.status || '',
    role: '',
    email: o.email || ''
  }))
}

// 主流程：解析上傳檔 → 轉 mapping → 驗證 → 丟到畫面
async function parseAndPreviewBulkImport(file) {
  try {
    const ext = getFileExt(file)
    if (!['xlsx', 'csv'].includes(ext)) {
      ElMessage.warning('請上傳 .xlsx/.csv 檔案')
      return { ok: false }
    }

    lastParsedHeaders = []
    lastParsedDataRowOffset = 2
    const rowObjects = await parseFileToRowObjects(file) // 英文 header 的列
    if (!rowObjects.length) {
      bulkImportFileHeaders.value = []
      ElMessage.warning('檔案內容為空，或格式不符（請使用範本）')
      return { ok: false }
    }
    bulkImportFileHeaders.value = [...lastParsedHeaders]

    // 依使用者「欄位對應」把每一列轉成系統欄位形狀
    const mappedRows = rowObjects.map(r => mapRowToFormShape(r, bulkImportForm.columnMappings))

    // 整個必填欄位都不在檔案裡：說明缺哪一欄就好，不必每一列都列一次；
    // 欄位都在才逐列檢查有沒有空白（列號＝表頭 1 列＋中文說明 0 或 1 列之後）
    const missingColumns = bulkImportColumnSummary.value?.missingRequired ?? []
    const reqErrors = missingColumns.length
      ? [`檔案缺少必填欄位：${missingColumns.map(config => `${config.label}（${config.header}）`).join('、')}`]
      : validateRequired(mappedRows, { rowOffset: lastParsedDataRowOffset })

    // 建立預覽
    const preview = buildPreviewList(mappedRows)

    // 回填到 UI 狀態
    bulkImportPreview.value = preview
    bulkImportErrors.value = reqErrors
    bulkImportErrorMessage.value = ''
    // 檔案本身缺必填資料：送出去也只會被伺服器退回，先擋下來請使用者修正檔案
    bulkImportFileInvalid.value = reqErrors.length > 0
    return { ok: true }
  } catch (err) {
    console.error('解析匯入檔失敗：', err)
    ElMessage.error('解析匯入檔失敗，請確認檔案是否符合範本格式')
    return { ok: false, error: err }
  }
}

// ========= 修改：掛上到既有 on-change handler =========
async function handleBulkImportFileChange(uploadFile) {
  const raw = uploadFile?.raw || uploadFile   // ← 保底
  if (!raw) return

  const previousFile = bulkImportFile.value
  const previousUploadList = bulkImportUploadFileList.value.map(file => ({ ...file }))
  const extension = getFileExt(raw)
  if (!['xlsx', 'csv'].includes(extension)) {
    bulkImportUploadFileList.value = previousUploadList
    ElMessage.warning('請上傳 .xlsx/.csv 檔案')
    return
  }
  if (Number(raw.size) > BULK_IMPORT_MAX_FILE_SIZE) {
    bulkImportUploadFileList.value = previousUploadList
    ElMessage.warning('匯入檔案不可超過 5MB')
    return
  }

  const isReplacingExistingFile = Boolean(previousFile) && previousFile !== raw

  // 只有已經做過「參照對應」（手動指定機構／部門對應）時才需要確認：那是使用者花時間做的設定，換檔會清掉。
  // 單純換一份檔案（例如修正後重新選擇）不必多問一次
  const hasReferenceMappingWork =
    Object.values(resolvedReferenceValueMappings).some(map => Object.keys(map || {}).length > 0) ||
    Object.values(resolvedReferenceIgnores).some(list => Array.isArray(list) && list.length > 0)
  if (isReplacingExistingFile && hasReferenceMappingWork) {
    try {
      await ElMessageBox.confirm(
        '重新選擇檔案將清除目前的預覽資料與參照對應設定，是否繼續？',
        '確認更換匯入檔案',
        {
          type: 'warning',
          confirmButtonText: '重新選擇',
          cancelButtonText: '保留現況'
        }
      )
    } catch (error) {
      bulkImportUploadFileList.value = previousUploadList
      return
    }
  }

  resetBulkImportState({
    resetMappings: false,
    resetResolvedReferences: true,
    referenceKeys: REFERENCE_MAPPING_DEFAULT_KEYS
  })

  bulkImportFile.value = raw
  bulkImportUploadFileList.value = [uploadFile]

  await parseAndPreviewBulkImport(raw)
}

// =========（可選）移除檔案時順便清掉預覽 =========
function handleBulkImportFileRemove() {
  resetBulkImportState({
    resetMappings: false,
    resetResolvedReferences: true,
    referenceKeys: REFERENCE_MAPPING_DEFAULT_KEYS
  })
}

// 已經選了檔案時再選一個：el-upload 的 limit=1 只會丟出這個事件、把新檔案丟掉，
// 使用者得先找到小小的移除鈕才能換檔。這裡直接當成「更換檔案」處理
async function handleBulkImportFileExceed(files) {
  const picked = Array.from(files || [])[0]
  if (!picked) return
  await handleBulkImportFileChange({
    name: picked.name,
    size: picked.size,
    raw: picked,
    status: 'ready',
    uid: Date.now()
  })
}


const router = useRouter()

function extractOptionValue(option) {
  if (option === null || option === undefined) return ''
  if (typeof option === 'string') return option
  if (typeof option === 'number' || typeof option === 'boolean') return String(option)
  if (typeof option === 'object') {
    const value =
      option.code ??
      option.value ??
      option.name ??
      option.label ??
      (typeof option.toString === 'function' ? option.toString() : '')
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') return String(value)
    return ''
  }
  return ''
}

function createOptionListFromStrings(list = []) {
  const array = Array.isArray(list) ? list : [list]
  return array
    .map(item => {
      if (item === null || item === undefined) return null
      if (typeof item === 'object' && !Array.isArray(item)) {
        const label =
          item.name ??
          item.label ??
          item.value ??
          item.code ??
          (typeof item.toString === 'function' ? item.toString() : '')
        let value = item.code ?? item.value ?? ''
        if (!value && label) value = label
        if (!label && !value) return null
        const normalizedValue = typeof value === 'string' ? value : String(value)
        return {
          label: label || normalizedValue,
          value: normalizedValue
        }
      }
      const stringValue = String(item).trim()
      if (!stringValue) return null
      return { label: stringValue, value: stringValue }
    })
    .filter(Boolean)
}

function cloneOptionList(list = []) {
  return (Array.isArray(list) ? list : []).map(option => ({ ...option }))
}

function normalizeDictionaryOptions(options, fallback = []) {
  if (!Array.isArray(options)) return cloneOptionList(fallback)
  const normalized = createOptionListFromStrings(options)
  return normalized.length ? normalized : cloneOptionList(fallback)
}

function toOptionValueArray(value) {
  const list = Array.isArray(value)
    ? value
    : value === null || value === undefined || value === ''
      ? []
      : [value]
  return list
    .map(item => extractOptionValue(item))
    .filter(v => v !== '')
}

function getOptionLabel(optionsRefOrList, value) {
  const normalizedValue = extractOptionValue(value)
  if (!normalizedValue) return ''
  const options = Array.isArray(optionsRefOrList?.value)
    ? optionsRefOrList.value
    : Array.isArray(optionsRefOrList)
      ? optionsRefOrList
      : []
  const match = options.find(
    option => option.value === normalizedValue || option.label === normalizedValue
  )
  return match?.label ?? normalizedValue
}

/* 下拉選單選項：可改由後端「後臺控制 C0x」提供 ------------------------------ */
// 由權限小到大排列：最常選的「員工」在最前面
const ROLE_OPTIONS = [
  { label: '員工', value: 'employee' },
  { label: '主管', value: 'supervisor' },
  { label: '管理員', value: 'admin' },
]
const BULK_IMPORT_FIELD_CONFIGS = Object.freeze([
  {
    key: 'employeeNo',
    header: 'employeeId',
    label: '員工編號',
    description: '員工編號',
    required: true,
    category: '基本資料'
  },
  {
    key: 'name',
    header: 'name',
    label: '姓名',
    description: '姓名',
    required: true,
    category: '基本資料'
  },
  {
    key: 'gender',
    header: 'gender',
    label: '性別',
    description: '性別 (M=男, F=女, O=其他)',
    category: '基本資料'
  },
  {
    key: 'idNumber',
    header: 'idNumber',
    label: '身分證號',
    description: '身分證號',
    category: '基本資料'
  },
  {
    key: 'birthday',
    header: 'birthDate',
    label: '生日',
    description: '生日 (yyyy-mm-dd)',
    category: '基本資料'
  },
  {
    key: 'birthplace',
    header: 'birthPlace',
    label: '出生地',
    description: '出生地',
    category: '基本資料'
  },
  {
    key: 'bloodType',
    header: 'bloodType',
    label: '血型',
    description: '血型 (A/B/O/AB/HR)',
    category: '基本資料'
  },
  {
    key: 'languages',
    header: 'languages',
    label: '語言',
    description: '語言 (多個以逗號分隔)',
    category: '個人特質'
  },
  {
    key: 'disabilityLevel',
    header: 'disabilityLevel',
    label: '失能等級',
    description: '失能等級',
    category: '個人特質'
  },
  {
    key: 'identityCategory',
    header: 'identityCategory',
    label: '身分類別',
    description: '身分類別 (多個以逗號分隔)',
    category: '個人特質'
  },
  {
    key: 'maritalStatus',
    header: 'maritalStatus',
    label: '婚姻狀況',
    description: '婚姻狀況 (已婚/未婚/離婚/喪偶)',
    category: '家庭狀況'
  },
  {
    key: 'dependents',
    header: 'dependents',
    label: '扶養人數',
    description: '扶養人數',
    category: '家庭狀況'
  },
  {
    key: 'email',
    header: 'email',
    label: '電子郵件',
    description: '電子郵件 (必填唯一)',
    required: true,
    category: '聯絡資訊'
  },
  {
    key: 'phone',
    header: 'mobile',
    label: '手機號碼',
    description: '手機號碼',
    category: '聯絡資訊'
  },
  {
    key: 'landline',
    header: 'landline',
    label: '市話',
    description: '市話',
    category: '聯絡資訊'
  },
  {
    key: 'householdAddress',
    header: 'householdAddress',
    label: '戶籍地址',
    description: '戶籍地址',
    category: '聯絡資訊'
  },
  {
    key: 'contactAddress',
    header: 'contactAddress',
    label: '聯絡地址',
    description: '聯絡地址',
    category: '聯絡資訊'
  },
  {
    key: 'lineId',
    header: 'lineId',
    label: 'Line 帳號',
    description: 'Line 帳號',
    category: '聯絡資訊'
  },
  {
    key: 'organization',
    header: 'organization',
    label: '所屬機構',
    description: '所屬機構',
    category: '組織與職務'
  },
  {
    key: 'department',
    header: 'department',
    label: '部門 ID',
    description: '部門 ID',
    category: '組織與職務'
  },
  {
    key: 'subDepartment',
    header: 'subDepartment',
    label: '子部門 ID',
    description: '子部門 ID',
    category: '組織與職務'
  },
  {
    key: 'supervisor',
    header: 'supervisor',
    label: '主管員工 ID',
    description: '主管員工 ID',
    category: '組織與職務'
  },
  {
    key: 'title',
    header: 'title',
    label: '職稱',
    description: '職稱',
    category: '組織與職務'
  },
  {
    key: 'practiceTitle',
    header: 'practiceTitle',
    label: '執業職稱',
    description: '執業職稱',
    category: '組織與職務'
  },
  {
    key: 'employmentStatus',
    header: 'status',
    label: '人員狀態',
    description: '人員狀態 (正職員工/試用期/離職/留職停薪)',
    category: '雇用設定'
  },
  {
    key: 'probationDays',
    header: 'probationDays',
    label: '試用期天數',
    description: '試用期天數',
    category: '雇用設定'
  },
  {
    key: 'isPartTime',
    header: 'partTime',
    label: '是否兼職',
    description: '是否兼職 (TRUE/FALSE)',
    category: '雇用設定'
  },
  {
    key: 'isClocking',
    header: 'needClockIn',
    label: '是否需打卡',
    description: '是否需打卡 (TRUE/FALSE)',
    category: '雇用設定'
  },
  {
    key: 'holidayRegime',
    header: 'holidayRegime',
    label: '假日制度',
    description: '假日制度 (輪班/行政，空白依是否需排班)',
    category: '雇用設定'
  },
  {
    key: 'isIndigenous',
    header: 'isIndigenous',
    label: '原住民身分',
    description: '原住民身分 (TRUE/FALSE)',
    category: '雇用設定'
  },
  {
    key: 'educationLevel',
    header: 'education_level',
    label: '學歷程度',
    description: '學歷程度',
    category: '學歷資訊'
  },
  {
    key: 'schoolName',
    header: 'education_school',
    label: '畢業學校',
    description: '畢業學校',
    category: '學歷資訊'
  },
  {
    key: 'major',
    header: 'education_major',
    label: '主修科目',
    description: '主修科目',
    category: '學歷資訊'
  },
  {
    key: 'graduationStatus',
    header: 'education_status',
    label: '學歷狀態',
    description: '學歷狀態 (畢業/肄業)',
    category: '學歷資訊'
  },
  {
    key: 'graduationYear',
    header: 'education_graduationYear',
    label: '畢業年份',
    description: '畢業年份',
    category: '學歷資訊'
  },
  {
    key: 'serviceType',
    header: 'militaryService_type',
    label: '役別類型',
    description: '役別類型 (志願役/義務役)',
    category: '兵役資訊'
  },
  {
    key: 'militaryBranch',
    header: 'militaryService_branch',
    label: '軍種',
    description: '軍種',
    category: '兵役資訊'
  },
  {
    key: 'militaryRank',
    header: 'militaryService_rank',
    label: '軍階',
    description: '軍階',
    category: '兵役資訊'
  },
  {
    key: 'dischargeYear',
    header: 'militaryService_dischargeYear',
    label: '退伍年份',
    description: '退伍年份',
    category: '兵役資訊'
  },
  {
    key: 'emergency1.name',
    header: 'emergency1_name',
    label: '緊急聯絡人1 姓名',
    description: '緊急聯絡人1 姓名',
    category: '緊急聯絡人'
  },
  {
    key: 'emergency1.relation',
    header: 'emergency1_relation',
    label: '緊急聯絡人1 關係',
    description: '緊急聯絡人1 關係',
    category: '緊急聯絡人'
  },
  {
    key: 'emergency1.phone1',
    header: 'emergency1_phone1',
    label: '緊急聯絡人1 電話1',
    description: '緊急聯絡人1 電話1',
    category: '緊急聯絡人'
  },
  {
    key: 'emergency1.phone2',
    header: 'emergency1_phone2',
    label: '緊急聯絡人1 電話2',
    description: '緊急聯絡人1 電話2',
    category: '緊急聯絡人'
  },
  {
    key: 'emergency2.name',
    header: 'emergency2_name',
    label: '緊急聯絡人2 姓名',
    description: '緊急聯絡人2 姓名',
    category: '緊急聯絡人'
  },
  {
    key: 'emergency2.relation',
    header: 'emergency2_relation',
    label: '緊急聯絡人2 關係',
    description: '緊急聯絡人2 關係',
    category: '緊急聯絡人'
  },
  {
    key: 'emergency2.phone1',
    header: 'emergency2_phone1',
    label: '緊急聯絡人2 電話1',
    description: '緊急聯絡人2 電話1',
    category: '緊急聯絡人'
  },
  {
    key: 'emergency2.phone2',
    header: 'emergency2_phone2',
    label: '緊急聯絡人2 電話2',
    description: '緊急聯絡人2 電話2',
    category: '緊急聯絡人'
  },
  {
    key: 'hireDate',
    header: 'hireDate',
    label: '到職日期',
    description: '到職日期 (yyyy-mm-dd)',
    category: '任職期間'
  },
  {
    key: 'appointDate',
    header: 'startDate',
    label: '起聘日期',
    description: '起聘日期 (yyyy-mm-dd)',
    category: '任職期間'
  },
  {
    key: 'resignDate',
    header: 'resignationDate',
    label: '離職日期',
    description: '離職日期 (yyyy-mm-dd)',
    category: '任職期間'
  },
  {
    key: 'dismissDate',
    header: 'dismissalDate',
    label: '解聘日期',
    description: '解聘日期 (yyyy-mm-dd)',
    category: '任職期間'
  },
  {
    key: 'reAppointDate',
    header: 'rehireStartDate',
    label: '再任起聘',
    description: '再任起聘 (yyyy-mm-dd)',
    category: '任職期間'
  },
  {
    key: 'reDismissDate',
    header: 'rehireEndDate',
    label: '再任解聘',
    description: '再任解聘 (yyyy-mm-dd)',
    category: '任職期間'
  },
  {
    key: 'employmentNote',
    header: 'appointment_remark',
    label: '任職備註',
    description: '任職備註',
    category: '任職期間'
  },
  {
    key: 'salaryType',
    header: 'salaryType',
    label: '薪資類型',
    description: '薪資類型 (月薪/日薪/時薪)',
    category: '薪資與帳戶'
  },
  {
    key: 'salaryAmount',
    header: 'salaryAmount',
    label: '薪資金額',
    description: '薪資金額',
    category: '薪資與帳戶'
  },
  {
    key: 'laborPensionSelf',
    header: 'laborPensionSelf',
    label: '自提勞退 (%)',
    description: '自提勞退 (%)',
    category: '薪資與帳戶'
  },
  {
    key: 'employeeAdvance',
    header: 'employeeAdvance',
    label: '員工墊付金額',
    description: '員工墊付金額',
    category: '薪資與帳戶'
  },
  {
    key: 'salaryAccountA.bank',
    header: 'salaryAccountA_bank',
    label: '薪資帳戶A 銀行代號',
    description: '薪資帳戶A 銀行代號',
    category: '薪資與帳戶'
  },
  {
    key: 'salaryAccountA.acct',
    header: 'salaryAccountA_acct',
    label: '薪資帳戶A 帳號',
    description: '薪資帳戶A 帳號',
    category: '薪資與帳戶'
  },
  {
    key: 'salaryAccountB.bank',
    header: 'salaryAccountB_bank',
    label: '薪資帳戶B 銀行代號',
    description: '薪資帳戶B 銀行代號',
    category: '薪資與帳戶'
  },
  {
    key: 'salaryAccountB.acct',
    header: 'salaryAccountB_acct',
    label: '薪資帳戶B 帳號',
    description: '薪資帳戶B 帳號',
    category: '薪資與帳戶'
  },
  {
    key: 'salaryItems',
    header: 'salaryItems',
    label: '其他薪資項目',
    description: '其他薪資項目 (多個逗號分隔)',
    category: '薪資與帳戶'
  },
  {
    key: 'annualLeave.totalHours',
    header: 'annualLeave_totalHours',
    label: '年度特休總時數',
    description: '年度特休總時數（小時）',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.usedHours',
    header: 'annualLeave_usedHours',
    label: '已使用時數',
    description: '已使用時數（小時）',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.totalDays',
    header: 'annualLeave_totalDays',
    label: '年度特休總天數',
    description: '年度特休總天數（舊版欄位，單位是天；數字大於 40 會視為小時。建議改填「年度特休總時數」）',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.usedDays',
    header: 'annualLeave_usedDays',
    label: '已使用天數',
    description: '已使用天數（舊版欄位，單位是天；建議改填「已使用時數」）',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.overtimeCompHours',
    header: 'annualLeave_overtimeCompHours',
    label: '加班補休時數',
    description: '加班補休總時數（小時）',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.overtimeCompUsedHours',
    header: 'annualLeave_overtimeCompUsedHours',
    label: '加班補休已使用時數',
    description: '加班補休已使用時數（小時）',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.accumulatedLeave',
    header: 'annualLeave_accumulatedLeave',
    label: '積假',
    description: '積假（舊版欄位，單位是天；沒有填「加班補休時數」時乘 8 換成加班補休時數）',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.expiryDate',
    header: 'annualLeave_expiryDate',
    label: '請假期限',
    description: '請假期限 (yyyy-mm-dd，亦可填民國年如 116/12/09)',
    category: '特休與投保'
  },
  {
    key: 'annualLeave.compensatoryHours',
    header: 'annualLeave_compensatoryHours',
    label: '補休時數',
    description: '補休時數',
    category: '特休與投保'
  },
  {
    key: 'laborInsuredSalary',
    header: 'laborInsuredSalary',
    label: '勞保投保薪資',
    description: '勞保投保薪資',
    category: '特休與投保'
  },
  {
    key: 'pensionInsuredSalary',
    header: 'pensionInsuredSalary',
    label: '勞退投保薪資',
    description: '勞退投保薪資',
    category: '特休與投保'
  },
  {
    key: 'healthInsuredSalary',
    header: 'healthInsuredSalary',
    label: '健保投保薪資',
    description: '健保投保薪資',
    category: '特休與投保'
  },
  {
    key: 'dependentCount',
    header: 'dependentCount',
    label: '眷口數',
    description: '眷口數',
    category: '特休與投保'
  },
  {
    key: 'signTags',
    header: 'signTags',
    label: '簽核標籤',
    description: '簽核標籤 (多個以逗號、頓號或分號分隔，例：人資,排班負責人)',
    category: '簽核設定'
  },
  {
    key: 'signRole',
    header: 'signRole',
    label: '簽核角色',
    description: '簽核角色 (R001~R007，或：填報/覆核/審核/核定/知會/財務覆核/人資覆核)',
    category: '簽核設定'
  },
  {
    key: 'signLevel',
    header: 'signLevel',
    label: '簽核層級',
    description: '簽核層級 (U001~U005，或 L1~L5)',
    category: '簽核設定'
  }
])

function formatBulkImportDescription(config = {}) {
  const base =
    config.description || config.label || config.header || config.key || ''
  if (!config.required) return typeof base === 'string' ? base : String(base)
  const text = typeof base === 'string' ? base : String(base)
  return text.includes('必填') ? text : `${text} (必填)`
}

const BULK_IMPORT_REQUIRED_FIELDS = BULK_IMPORT_FIELD_CONFIGS.filter(item => item.required).map(
  item => item.key
)
const DEFAULT_BULK_IMPORT_COLUMN_MAPPINGS = Object.freeze(
  BULK_IMPORT_FIELD_CONFIGS.reduce((acc, field) => {
    acc[field.key] = field.header
    return acc
  }, {})
)
const BULK_IMPORT_TEMPLATE_SAMPLE_EMPLOYEES = Object.freeze([
  {
    employeeId: 'EMP-0001',
    name: '王曉明',
    gender: 'M',
    birthDate: '1990-03-12',
    email: 'import.hr001@example.com',
    mobile: '0912000001',
    organization: '總公司',
    department: 'HR001',
    title: '人資專員',
    status: '正職員工',
    hireDate: '2020-07-01',
    partTime: 'FALSE',
    needClockIn: 'TRUE',
    holidayRegime: '行政',
    isIndigenous: 'FALSE',
    lineId: 'hr-king',
    languages: '中文,英文',
    signTags: '人資',
    signRole: 'R007',
    signLevel: 'U001'
  },
  {
    employeeId: 'EMP-0002',
    name: '林語彤',
    gender: 'F',
    birthDate: '1994-08-25',
    email: 'import.hr002@example.com',
    mobile: '0912000002',
    organization: '台北院區',
    department: 'NUR101',
    title: '資深護理師',
    status: '試用期',
    hireDate: '2024-02-15',
    partTime: 'FALSE',
    needClockIn: 'TRUE',
    holidayRegime: '輪班',
    isIndigenous: 'TRUE',
    lineId: 'nurse-ruby',
    languages: '中文,台語',
    signTags: '排班負責人,支援單位主管'
  },
  {
    employeeId: 'EMP-0003',
    name: '陳建宇',
    gender: 'M',
    birthDate: '1988-11-05',
    email: 'import.hr003@example.com',
    mobile: '0912000003',
    organization: '總公司',
    department: 'IT001',
    title: '系統工程師',
    status: '正職員工',
    hireDate: '2019-11-20',
    partTime: 'FALSE',
    needClockIn: 'FALSE',
    lineId: 'it-jack',
    languages: '中文,英文'
  },
  {
    employeeId: 'EMP-0004',
    name: '吳雅珊',
    gender: 'F',
    birthDate: '1992-01-18',
    email: 'import.hr004@example.com',
    mobile: '0912000004',
    organization: '總公司',
    department: 'FIN201',
    title: '會計專員',
    status: '留職停薪',
    hireDate: '2018-04-09',
    partTime: 'TRUE',
    needClockIn: 'FALSE',
    lineId: 'fin-olivia',
    languages: '中文,英文'
  },
  {
    employeeId: 'EMP-0005',
    name: '張志強',
    gender: 'M',
    birthDate: '1985-06-30',
    email: 'import.hr005@example.com',
    mobile: '0912000005',
    organization: '新北院區',
    department: 'OPS301',
    title: '營運主管',
    status: '離職',
    hireDate: '2016-01-03',
    resignationDate: '2023-12-31',
    partTime: 'FALSE',
    needClockIn: 'TRUE',
    lineId: 'ops-alex',
    languages: '中文,英文'
  }
])
const BULK_IMPORT_TEMPLATE_FILENAME = 'employee-import-template.csv'
const bulkImportFieldConfigs = computed(() =>
  BULK_IMPORT_FIELD_CONFIGS.map(field => ({
    ...field,
    displayDescription: formatBulkImportDescription(field)
  }))
)
const PERMISSION_GRADE_OPTIONS = [
  { level: 'L1', description: '一般使用者 / 基層專員' },
  { level: 'L2', description: '資深專員 / 小組長' },
  { level: 'L3', description: '部門主管 / 課長' },
  { level: 'L4', description: '處室主管 / 協理' },
  { level: 'L5', description: '高階決策者 / 最高主管' }
] // 權限/職等：伺服器與前端都沒有任何功能讀取這個欄位（只存不用），編輯畫面不再顯示；
// 已存的值在編輯時原樣送回、匯入與 API 仍然接受。這份對照只用來把舊資料的寫法整理成 L1～L5

const titleOptions = ref([])
const practiceTitleOptions = ref([])
const languageOptions = ref([])
const disabilityLevelOptions = ref([])
const identityCategoryOptions = ref([])
const educationLevelOptions = ref([])
const graduationStatusOptions = ref([])
const relationOptions = ref([])
const creditCategoryOptions = ref([])
const salaryItemOptions = ref([])
const defaultBulkImportRole =
  ROLE_OPTIONS.find(option => option.value === 'employee')?.value ?? ROLE_OPTIONS[0]?.value ?? ''
const bulkImportDialogVisible = ref(false)
const bulkImportDialogCloseOptions = ref(null)
const bulkImportLoading = ref(false)
const bulkImportFile = ref(null)
const bulkImportUploadFileList = ref([])
const bulkImportPreview = ref([])
const bulkImportErrors = ref([])
const bulkImportWarnings = ref([])
// 伺服器這次回的失敗原因（顯示在錯誤清單的標題，訊息提示消失後仍看得到）
const bulkImportErrorMessage = ref('')
// 這份檔案已經匯入成功：畫面改顯示結果，不能再按一次匯入（再送一次只會因為員工已存在而失敗，或在更新模式下重複更新）
const bulkImportDone = ref(false)
const bulkImportResult = ref({ created: null, updated: null, usedDefaultPassword: false })
const bulkImportFieldGuideVisible = ref(false)
// 選檔後在瀏覽器檢查到必填欄位缺漏（還沒送到伺服器）
const bulkImportFileInvalid = ref(false)
// 檔案第 1 列的欄位名稱（讀不出來時是空陣列）
const bulkImportFileHeaders = ref([])
// 伺服器本來就允許不存在的欄位（找不到時會改用第 2 列的中文名稱比對，或直接略過）：這些對應一律照送
const BULK_IMPORT_SERVER_OPTIONAL_KEYS = new Set([
  'annualLeave.totalHours',
  'annualLeave.usedHours',
  'annualLeave.totalDays',
  'annualLeave.usedDays',
  'annualLeave.accumulatedLeave',
  'annualLeave.overtimeCompHours',
  'annualLeave.overtimeCompUsedHours',
  'annualLeave.expiryDate',
  'annualLeave.compensatoryHours',
  'laborInsuredSalary',
  'pensionInsuredSalary',
  'healthInsuredSalary',
  'dependentCount',
  'signTags',
  'signRole',
  'signLevel',
  'holidayRegime',
  'isIndigenous'
])

// 檔案裡有哪些欄位會被匯入、缺哪些必填欄位、有哪些欄位名稱系統不認得（不會匯入）
const bulkImportColumnSummary = computed(() => {
  const headers = bulkImportFileHeaders.value
  if (!headers.length) return null
  const present = new Set(headers.map(normalizeHeaderKey))
  const matched = new Set()
  const recognized = []
  const missingRequired = []
  BULK_IMPORT_FIELD_CONFIGS.forEach(config => {
    const header = normalizeHeaderKey(bulkImportForm.columnMappings[config.key] || config.header)
    if (present.has(header)) {
      recognized.push(config)
      matched.add(header)
    } else if (config.required) {
      missingRequired.push(config)
    }
  })
  const unknown = headers.filter(header => !/^col_\d+$/.test(header) && !matched.has(normalizeHeaderKey(header)))
  return { recognized, missingRequired, unknown }
})

// 送給伺服器的欄位對應：只送檔案裡真的有的欄位。
// 伺服器對每一個送去的對應都要求檔案裡有那一欄，以前一律送出全部 80 幾個對應，
// 只要檔案少了任何一個選填欄位（例如只整理了姓名、編號、Email、部門的精簡檔），整份就被退回，
// 錯誤訊息還是一長串「找不到對應欄位：birthday (birthDate)…」。讀不出表頭時維持原本的做法（全部照送）
function buildBulkImportMappingsForSubmit() {
  const summary = bulkImportColumnSummary.value
  if (!summary) return { ...bulkImportForm.columnMappings }
  const recognizedKeys = new Set(summary.recognized.map(config => config.key))
  const requiredKeys = new Set(BULK_IMPORT_REQUIRED_FIELDS)
  const knownKeys = new Set(BULK_IMPORT_FIELD_CONFIGS.map(config => config.key))
  const result = {}
  Object.entries(bulkImportForm.columnMappings).forEach(([key, header]) => {
    if (
      !knownKeys.has(key) ||
      requiredKeys.has(key) ||
      recognizedKeys.has(key) ||
      BULK_IMPORT_SERVER_OPTIONAL_KEYS.has(key)
    ) {
      result[key] = header
    }
  })
  return result
}
const bulkImportForm = reactive({
  columnMappings: { ...DEFAULT_BULK_IMPORT_COLUMN_MAPPINGS },
  options: {
    defaultRole: defaultBulkImportRole,
    resetPassword: '',
    sendWelcomeEmail: false,
    updateExisting: false
  }
})

const REFERENCE_MAPPING_DEFAULT_KEYS = Object.freeze(['organization', 'department', 'subDepartment'])
const REFERENCE_MAPPING_LABELS = Object.freeze({
  organization: '機構',
  department: '部門',
  subDepartment: '小單位'
})
const REFERENCE_MAPPING_KEY_ALIASES = Object.freeze({
  organization: ['organization', 'org', 'organizations'],
  department: ['department', 'dept', 'departments'],
  subDepartment: ['subDepartment', 'subdept', 'sub_department', 'subDepartments']
})
const REFERENCE_MAPPING_ALIAS_LOOKUP = Object.freeze(
  Object.entries(REFERENCE_MAPPING_KEY_ALIASES).reduce((acc, [canonical, aliases]) => {
    const list = Array.isArray(aliases) ? aliases : []
    list.concat(canonical).forEach(alias => {
      if (typeof alias === 'string' && alias.trim()) {
        acc[alias.trim().toLowerCase()] = canonical
      }
    })
    return acc
  }, {})
)

const referenceMappingDialogVisible = ref(false)
const referenceMappingDialogMessage = ref('')
const referenceMappingKeys = ref([...REFERENCE_MAPPING_DEFAULT_KEYS])
const referenceMappingPending = reactive({})
const referenceMappingOptions = reactive({})
const referenceMappingSelections = reactive({})
const resolvedReferenceValueMappings = reactive({})
const resolvedReferenceIgnores = reactive({})
const referenceMappingSubmitting = ref(false)

const hasBulkImportProgress = computed(() => {
  const hasFile = Boolean(bulkImportFile.value)
  const hasUploadList = (bulkImportUploadFileList.value || []).length > 0
  const hasPreview = (bulkImportPreview.value || []).length > 0
  const hasErrors = (bulkImportErrors.value || []).length > 0 || (bulkImportWarnings.value || []).length > 0
  const hasReferenceDialog = referenceMappingDialogVisible.value
  const hasReferenceMessage = Boolean(referenceMappingDialogMessage.value)
  const hasPendingReference = referenceMappingKeys.value.some(
    key => (referenceMappingPending[key] || []).length > 0
  )
  const hasResolvedReference =
    Object.values(resolvedReferenceValueMappings).some(map =>
      Object.keys(map || {}).length > 0
    ) ||
    Object.values(resolvedReferenceIgnores).some(list =>
      Array.isArray(list) && list.length > 0
    )

  const defaultMappingKeys = Object.keys(DEFAULT_BULK_IMPORT_COLUMN_MAPPINGS)
  const mappingKeys = new Set([
    ...defaultMappingKeys,
    ...Object.keys(bulkImportForm.columnMappings)
  ])
  const hasMappingChange = Array.from(mappingKeys).some(key => {
    const current = bulkImportForm.columnMappings[key] ?? ''
    const baseline = DEFAULT_BULK_IMPORT_COLUMN_MAPPINGS[key] ?? ''
    return current !== baseline
  })

  const hasOptionChange =
    bulkImportForm.options.defaultRole !== defaultBulkImportRole ||
    Boolean(bulkImportForm.options.resetPassword) ||
    Boolean(bulkImportForm.options.sendWelcomeEmail) ||
    Boolean(bulkImportForm.options.updateExisting)

  return (
    hasFile ||
    hasUploadList ||
    hasPreview ||
    hasErrors ||
    hasReferenceDialog ||
    hasReferenceMessage ||
    hasPendingReference ||
    hasResolvedReference ||
    hasMappingChange ||
    hasOptionChange
  )
})

updateReferenceMappingKeys(REFERENCE_MAPPING_DEFAULT_KEYS, {
  resetPending: true,
  resetOptions: true,
  resetSelections: true,
  resetResolved: true
})

function ensureReferenceMappingContainers(key) {
  if (!Array.isArray(referenceMappingPending[key])) {
    referenceMappingPending[key] = []
  }
  if (!Array.isArray(referenceMappingOptions[key])) {
    referenceMappingOptions[key] = []
  }
  if (!referenceMappingSelections[key] || typeof referenceMappingSelections[key] !== 'object') {
    referenceMappingSelections[key] = {}
  }
  if (!resolvedReferenceValueMappings[key] || typeof resolvedReferenceValueMappings[key] !== 'object') {
    resolvedReferenceValueMappings[key] = {}
  }
  if (!Array.isArray(resolvedReferenceIgnores[key])) {
    resolvedReferenceIgnores[key] = []
  }
}

function updateReferenceMappingKeys(keys = [], {
  resetPending = false,
  resetOptions = false,
  resetSelections = false,
  resetResolved = false
} = {}) {
  const mergedKeys = new Set([
    ...REFERENCE_MAPPING_DEFAULT_KEYS,
    ...(Array.isArray(keys) ? keys : [])
  ])

  referenceMappingKeys.value = Array.from(mergedKeys)

  const containers = [referenceMappingPending, referenceMappingOptions, referenceMappingSelections]
  containers.forEach(container => {
    Object.keys(container).forEach(key => {
      if (!mergedKeys.has(key)) {
        delete container[key]
      }
    })
  })

  const resolvedContainers = [resolvedReferenceValueMappings, resolvedReferenceIgnores]
  resolvedContainers.forEach(container => {
    Object.keys(container).forEach(key => {
      if (!mergedKeys.has(key)) {
        delete container[key]
      }
    })
  })

  referenceMappingKeys.value.forEach(key => {
    ensureReferenceMappingContainers(key)
    if (resetPending) referenceMappingPending[key] = []
    if (resetOptions) referenceMappingOptions[key] = []
    if (resetSelections) referenceMappingSelections[key] = {}
    if (resetResolved) {
      resolvedReferenceValueMappings[key] = {}
      resolvedReferenceIgnores[key] = []
    }
  })
}

function getReferenceMappingLabel(type) {
  if (type && REFERENCE_MAPPING_LABELS[type]) {
    return REFERENCE_MAPPING_LABELS[type]
  }
  const text = typeof type === 'string' ? type : ''
  if (!text.trim()) return '其他參照'
  const spaced = text
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

const bulkImportTemplateSections = computed(() => {
  const groups = new Map()
  bulkImportFieldConfigs.value.forEach(field => {
    const group = field.category || '其他欄位'
    if (!groups.has(group)) {
      groups.set(group, [])
    }
    groups.get(group).push(field)
  })
  return Array.from(groups.entries()).map(([title, fields]) => ({ title, fields }))
})

const bulkImportRequiredFieldNames = computed(() =>
  bulkImportFieldConfigs.value
    .filter(field => field.required)
    .map(field => field.label || field.description || field.header)
)

const missingBulkImportRequiredColumns = computed(() =>
  BULK_IMPORT_REQUIRED_FIELDS.filter(key => {
    const value = bulkImportForm.columnMappings[key]
    return typeof value !== 'string' || !value.trim()
  })
)

function escapeCsvValue(value) {
  if (value === null || value === undefined) return '""'
  const text = String(value).replace(/"/g, '""')
  return `"${text}"`
}

function buildBulkImportTemplateCsvContent() {
  const headerRow = bulkImportFieldConfigs.value.map(
    config => config.header || config.key
  )
  const descriptionRow = bulkImportFieldConfigs.value.map(
    config =>
      config.displayDescription ||
      config.description ||
      config.label ||
      config.header ||
      config.key
  )
  const sampleRows = BULK_IMPORT_TEMPLATE_SAMPLE_EMPLOYEES.map(sample =>
    headerRow.map(column => sample[column] ?? '')
  )
  const rows = [headerRow, descriptionRow, ...sampleRows]
  const csvBody = rows.map(row => row.map(escapeCsvValue).join(',')).join('\n')
  return `\ufeff${csvBody}`
}

function downloadBulkImportTemplate() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const csvContent = buildBulkImportTemplateCsvContent()
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const urlFactory =
    (window.URL && typeof window.URL.createObjectURL === 'function' && window.URL) ||
    (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL : null)

  if (!urlFactory) {
    ElMessage.warning('無法產生範本下載，請改用手動建立檔案')
    return
  }

  const url = urlFactory.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', BULK_IMPORT_TEMPLATE_FILENAME)
  document.body.appendChild(link)

  try {
    link.click()
  } finally {
    document.body.removeChild(link)
    if (typeof urlFactory.revokeObjectURL === 'function') {
      urlFactory.revokeObjectURL(url)
    }
  }
}
const isBulkImportReady = computed(
  () => Boolean(bulkImportFile.value) && missingBulkImportRequiredColumns.value.length === 0
)

const bulkImportErrorTitle = computed(() => {
  if (bulkImportErrorMessage.value) return `匯入失敗：${bulkImportErrorMessage.value}`
  if (bulkImportFileInvalid.value) return '檔案有以下問題，請修正後重新選擇檔案：'
  return '匯入時發現以下問題，請確認後重新處理：'
})

const canSubmitBulkImport = computed(() => isBulkImportReady.value && !bulkImportFileInvalid.value)

const bulkImportDoneTitle = computed(() => {
  const { created, updated } = bulkImportResult.value
  if (Number.isFinite(updated)) return `匯入完成：新增 ${created ?? 0} 筆、更新 ${updated} 筆`
  return bulkImportPreview.value.length ? `匯入完成：共 ${bulkImportPreview.value.length} 筆` : '匯入完成'
})

const bulkImportUsedDefaultPassword = computed(() => bulkImportResult.value.usedDefaultPassword)

const FALLBACK_TITLE_OPTIONS = createOptionListFromStrings([
  '護理師',
  '照顧服務員',
  '社工師',
  '物理治療師',
  '職能治療師',
  '行政人員'
]) // C03
const FALLBACK_PRACTICE_TITLE_OPTIONS = createOptionListFromStrings([
  '護理師',
  '社工師',
  '物理治療師',
  '職能治療師',
  '醫師'
]) // C04
const FALLBACK_LANGUAGE_OPTIONS = createOptionListFromStrings([
  '中文',
  '台語',
  '客語',
  '英語',
  '馬來語'
]) // C05
const FALLBACK_DISABILITY_LEVEL_OPTIONS = createOptionListFromStrings([
  '極重度',
  '重度身心障礙',
  '中度身心障礙',
  '輕度身心障礙'
]) // C06
const FALLBACK_IDENTITY_CATEGORY_OPTIONS = createOptionListFromStrings([
  '原住民',
  '新住民',
  '榮民'
]) // C07
const FALLBACK_EDUCATION_LEVEL_OPTIONS = createOptionListFromStrings([
  '博士',
  '碩士',
  '大學',
  '專科',
  '高中職',
  '國中以下'
]) // C08
const FALLBACK_GRADUATION_STATUS_OPTIONS = createOptionListFromStrings(['畢業', '肄業']) // C08-1
const FALLBACK_RELATION_OPTIONS = createOptionListFromStrings([
  '父',
  '母',
  '配偶',
  '子',
  '女',
  '兄',
  '姊',
  '弟',
  '妹',
  '其他'
]) // C09
const FALLBACK_CREDIT_CATEGORY_OPTIONS = createOptionListFromStrings([
  '院內',
  '院外',
  '線上',
  '研討會',
  '自學'
]) // C10
const FALLBACK_SALARY_ITEM_OPTIONS = createOptionListFromStrings([
  '本薪',
  '全勤',
  '加班費',
  '交通津貼',
  '伙食津貼',
  '績效獎金'
]) // C14

const DICTIONARY_OPTION_CONFIGS = [
  { key: 'C03', ref: titleOptions, fallback: FALLBACK_TITLE_OPTIONS, label: '職稱' },
  {
    key: 'C04',
    ref: practiceTitleOptions,
    fallback: FALLBACK_PRACTICE_TITLE_OPTIONS,
    label: '執業職稱'
  },
  { key: 'C05', ref: languageOptions, fallback: FALLBACK_LANGUAGE_OPTIONS, label: '語言能力' },
  {
    key: 'C06',
    ref: disabilityLevelOptions,
    fallback: FALLBACK_DISABILITY_LEVEL_OPTIONS,
    label: '身心障礙等級'
  },
  {
    key: 'C07',
    ref: identityCategoryOptions,
    fallback: FALLBACK_IDENTITY_CATEGORY_OPTIONS,
    label: '身分類別'
  },
  {
    key: 'C08',
    ref: educationLevelOptions,
    fallback: FALLBACK_EDUCATION_LEVEL_OPTIONS,
    label: '教育程度'
  },
  {
    key: 'C08-1',
    ref: graduationStatusOptions,
    fallback: FALLBACK_GRADUATION_STATUS_OPTIONS,
    label: '畢業狀態'
  },
  {
    key: 'C09',
    ref: relationOptions,
    fallback: FALLBACK_RELATION_OPTIONS,
    label: '緊急聯絡人稱謂'
  },
  {
    key: 'C10',
    ref: creditCategoryOptions,
    fallback: FALLBACK_CREDIT_CATEGORY_OPTIONS,
    label: '教育訓練積分類別'
  },
  {
    key: 'C14',
    ref: salaryItemOptions,
    fallback: FALLBACK_SALARY_ITEM_OPTIONS,
    label: '津貼項目'
  }
]

const DICTIONARY_MISSING_WARNING_SKIP_KEYS = new Set(['C08-1'])

function ensureDictionaryFallbacks({ notify = true } = {}) {
  const restored = []
  DICTIONARY_OPTION_CONFIGS.forEach(({ ref, fallback, label }) => {
    if (!Array.isArray(ref.value) || ref.value.length === 0) {
      ref.value = cloneOptionList(fallback)
      restored.push(label)
    }
  })
  if (notify && restored.length) {
    ElMessage.warning(`字典 ${restored.join('、')} 尚未設定，已套用預設選項`)
  }
  return restored
}

const SALARY_TYPES = ['月薪', '日薪', '時薪']
const SIGN_ROLE_OPTIONS = [
  { id: 'R001', label: '填報', description: '提出申請與初始資料填寫' },
  { id: 'R002', label: '覆核', description: '確認申請內容與佐證完整性' },
  { id: 'R003', label: '審核', description: '評估申請是否符合政策與規範' },
  { id: 'R004', label: '核定', description: '做出最終核准或駁回決策' },
  { id: 'R005', label: '知會', description: '接收流程進度並保留紀錄' },
  { id: 'R006', label: '財務覆核', description: '檢視成本預算與財務影響' },
  { id: 'R007', label: '人資覆核', description: '確保人事政策與法規符合' }
] // 簽核角色
const SIGN_LEVEL_OPTIONS = [
  { id: 'U001', label: 'L1', description: '單位承辦或第一層主管' },
  { id: 'U002', label: 'L2', description: '部門主管或組長' },
  { id: 'U003', label: 'L3', description: '處室主管或經理' },
  { id: 'U004', label: 'L4', description: '高階主管或副執行長' },
  { id: 'U005', label: 'L5', description: '執行長 / 院長 / 董事會' }
] // 簽核層級
// 預設流程範本會用到的標籤；只在標籤清單 API（/api/employees/sign-tags）失敗時當備援
const DEFAULT_TAGS = ['人資', '支援單位主管', '排班負責人', '財務覆核', '業務主管', '業務負責人']
const SERVICE_TYPES = ['義務役', '志願役', '替代役', '免役', '尚未服役']
const ABO_TYPES = ['A', 'B', 'O', 'AB', 'HR']                                                   // 依你的表格式


const SIGN_ROLE_ID_SET = new Set(SIGN_ROLE_OPTIONS.map(option => option.id))
const SIGN_ROLE_LABEL_TO_ID = new Map(SIGN_ROLE_OPTIONS.map(option => [option.label, option.id]))
  ;['填報人員', '覆核人員', '審核人員', '核定人員', '知會人員', '財務覆核人員', '人資覆核人員'].forEach((alias, index) => {
    const option = SIGN_ROLE_OPTIONS[index]
    if (option) SIGN_ROLE_LABEL_TO_ID.set(alias, option.id)
  })

const SIGN_LEVEL_ID_SET = new Set(SIGN_LEVEL_OPTIONS.map(level => level.id))
const SIGN_LEVEL_LABEL_TO_ID = new Map(SIGN_LEVEL_OPTIONS.map(level => [level.label, level.id]))

const PERMISSION_GRADE_LEVEL_SET = new Set(PERMISSION_GRADE_OPTIONS.map(option => option.level))
const PERMISSION_GRADE_LABEL_TO_LEVEL = new Map([
  ['一級', 'L1'],
  ['二級', 'L2'],
  ['三級', 'L3'],
  ['四級', 'L4'],
  ['五級', 'L5'],
  ['一般職等', 'L1'],
  ['資深職等', 'L2'],
  ['主管職等', 'L3'],
])

function normalizeSignRole(value) {
  if (!value && value !== 0) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return ''
    if (SIGN_ROLE_ID_SET.has(trimmed)) return trimmed
    const mapped = SIGN_ROLE_LABEL_TO_ID.get(trimmed)
    return mapped ?? trimmed
  }
  return value
}

function normalizeSignLevel(value) {
  if (!value && value !== 0) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return ''
    if (SIGN_LEVEL_ID_SET.has(trimmed)) return trimmed
    const mapped = SIGN_LEVEL_LABEL_TO_ID.get(trimmed)
    return mapped ?? trimmed
  }
  return value
}

function normalizePermissionGrade(value) {
  if (!value && value !== 0) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return ''
    if (PERMISSION_GRADE_LEVEL_SET.has(trimmed)) return trimmed
    const mapped = PERMISSION_GRADE_LABEL_TO_LEVEL.get(trimmed)
    return mapped ?? trimmed
  }
  return value
}

function formatSignLevelLabel(option) {
  if (!option) return ''
  return `${option.id}｜${option.label}`
}

/* 員工標籤 ------------------------------------------------------------------- */
// 與後端相同的整理規則（NFKC、去頭尾空白、壓縮空白、去空、去重）。
// 不整理的話「人資 」與「人資」會變成兩個不同標籤，簽核流程永遠找不到人。
function normalizeSignTagList(list) {
  const seen = new Set()
  const result = []
  ;(Array.isArray(list) ? list : []).forEach(item => {
    if (typeof item !== 'string' && typeof item !== 'number') return
    const tag = String(item).normalize('NFKC').replace(/\s+/g, ' ').trim()
    if (!tag || seen.has(tag)) return
    seen.add(tag)
    result.push(tag)
  })
  return result
}

// 標籤清單：預設先用流程範本需要的標籤，載入 /api/employees/sign-tags 成功後換成完整清單（含持有人數）
const signTagOptions = ref(DEFAULT_TAGS.map(name => ({ name, count: null, requiredByWorkflows: null })))

function formatSignTagMeta(tag) {
  const parts = []
  if (Number.isFinite(tag?.count)) parts.push(`${tag.count} 人持有`)
  if (Number.isFinite(tag?.requiredByWorkflows) && tag.requiredByWorkflows > 0) {
    parts.push(`${tag.requiredByWorkflows} 個流程關卡使用`)
  }
  return parts.join('・')
}

async function fetchSignTagOptions() {
  try {
    const res = await apiFetch('/api/employees/sign-tags')
    if (!res?.ok) return
    const payload = await res.json()
    const options = (Array.isArray(payload?.tags) ? payload.tags : [])
      .map(tag => ({
        name: normalizeSignTagList([tag?.name])[0] || '',
        count: Number.isFinite(Number(tag?.count)) ? Number(tag.count) : null,
        requiredByWorkflows: Number.isFinite(Number(tag?.requiredByWorkflows))
          ? Number(tag.requiredByWorkflows)
          : null
      }))
      .filter(tag => tag.name)
    if (options.length) signTagOptions.value = options
  } catch (error) {
    // 清單載入失敗時沿用預設標籤，不擋住員工表單
    console.warn('載入員工標籤清單失敗', error)
  }
}

// 自行輸入的標籤要先整理（el-select 的 allow-create 不會去掉前後空白）
function handleSignTagsChange(values) {
  employeeForm.value.signTags = normalizeSignTagList(values)
}

/* 狀態 --------------------------------------------------------------------- */
const employeeDialogTab = ref('basic')
const employeeList = ref([])
const employeeListLoading = ref(false)
// 按下「編輯」後正在載入該員工的完整資料（清單顯示 loading，避免以為沒反應又多按幾次）
const employeeDialogLoading = ref(false)
const deletingEmployeeId = ref('')
const employeeTableRef = ref(null)
const selectedEmployees = ref([])
const bulkDeleting = ref(false)
const employeePagination = reactive({
  total: 0,
  active: 0,
  page: 1,
  pageSize: 20,
  totalPages: 1,
})
// 頁首的統計：全體員工數與在職人數，不隨搜尋／篩選變動（符合條件的筆數顯示在清單下方）
const employeeStats = reactive({ total: 0, active: 0, loaded: false })
const departmentList = ref([])
const subDepartmentList = ref([])
const orgList = ref([])
const employeeDialogVisible = ref(false)
const photoUploading = ref(false)
const employeeSaving = ref(false)
let editEmployeeIndex = null
let editEmployeeId = ''
// 編輯中的員工 _id（畫面用：調休存摺依它載入）
const editingEmployeeId = ref('')
// 只有管理員能手動給予、扣除、作廢調休（伺服器也只開放管理員）；讀登入者的角色不經過 pinia（這個元件不依賴 store 啟動）
const canManageCompLeave = computed(() => editingEmployeeId.value !== '' && resolveUserRole({ defaultRole: 'employee' }) === 'admin')
// 「自動計算加班費」這次開視窗後有沒有被管理員切換過：新增員工時沒切換就不送，由伺服器套用預設值
const autoOvertimeCalcTouched = ref(false)
const autoOvertimeCalcHint = computed(() =>
  !isEditingEmployee.value && !autoOvertimeCalcTouched.value
    ? '不切換就套用薪資設定的新進員工預設'
    : '開啟後薪資才依核准的加班申請計算加班費'
)
// 編輯視窗打開當下的特休「已使用時數」與已套用的簽核單編號（新增員工時為 null）
let annualLeaveSnapshot = null
// 員工照片的顯示（列表頭像、編輯視窗的縮圖）都交給 utils/photoUrl 的共用快取與 EmployeeAvatar；
// 這裡只負責編輯視窗縮圖用到的那一份，以及選檔時產生的預覽網址
let dialogPhotoLease = null
let dialogPhotoGeneration = 0
const photoPreviewUrls = new Set()

function releaseDialogPhoto() {
  dialogPhotoGeneration += 1
  dialogPhotoLease?.release()
  dialogPhotoLease = null
}

function revokePhotoPreviews() {
  photoPreviewUrls.forEach(revokeEmployeePhotoUrl)
  photoPreviewUrls.clear()
}

// 清單與預覽顯示用的名稱：找得到就顯示名稱；找不到時，看起來像資料庫識別碼的值不顯示（一串 24 碼的字對使用者沒有意義），
// 其他文字（舊資料直接存名稱、匯入檔裡的部門代碼）原樣顯示
const looksLikeObjectId = value => /^[0-9a-fA-F]{24}$/.test(String(value ?? ''))

function lookupName(list, id) {
  if (id === undefined || id === null || id === '') return ''
  const hit = list.find(item => sameId(item?._id, id))
  if (hit) return hit.name ?? ''
  return looksLikeObjectId(id) ? '' : String(id)
}

const organizationName = id => lookupName(orgList.value, id)
const departmentName = id => lookupName(departmentList.value, id)
const subDepartmentName = id => lookupName(subDepartmentList.value, id)

// 清單的「部門／小單位」
function employeeUnitText(row) {
  return [departmentName(row?.department), subDepartmentName(row?.subDepartment)].filter(Boolean).join('／')
}

// 離職、留職停薪的列用淡色，掃清單時一眼分得出來
function employeeRowClassName({ row }) {
  return INACTIVE_SUPERVISOR_STATUSES.includes(row?.employmentStatus) ? 'employee-row is-inactive' : 'employee-row'
}

// 點列就開啟編輯（勾選框那一欄除外；操作欄的按鈕自己會擋掉事件）
function handleEmployeeRowClick(row, column) {
  if (column?.type === 'selection' || !row?._id) return
  openEmployeeDialog(row._id)
}

function resolveSubDepartmentId(item = {}) {
  return (
    item?._id ??
    item?.id ??
    item?.value ??
    item?.code ??
    (typeof item === 'string' ? item : '')
  )
}

function handle401(res) {
  if (res.status === 401) {
    ElMessage.error('登入逾時，請重新登入')
    router.push('/manager/login')
    return true
  }
  return false
}

/* 照片上傳處理 -------------------------------------------------------------- */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('READ_ERROR'))
    reader.readAsDataURL(file)
  })
}

function normalizePhotoUploadList(uploadFiles = []) {
  const normalized = uploadFiles
    .slice(-1)
    .map(file => {
      const response = file.response
      const responseUrl =
        (typeof response === 'object' && response !== null && 'url' in response && response.url) ||
        (typeof response === 'object' && response !== null && 'data' in response && response.data?.url) ||
        (typeof response === 'string' ? response : '')

      return {
        ...file,
        // Prefer responseUrl (base64 data URL) over file.url (blob URL)
        url: responseUrl || file.url || '',
        status: 'success',
        percentage: file.percentage ?? 100
      }
    })

  employeeForm.value.photoList = normalized
  employeeForm.value.photo = normalized.length ? normalized[0].url || '' : ''
}

// 選檔當下就檢查格式與大小（與伺服器規則一致），照片先縮到長邊 640px 以內再上傳；不合格直接說明原因，不要等到按儲存
async function handlePhotoBeforeUpload(rawFile) {
  const { file, error } = await prepareEmployeePhotoFile(rawFile)
  if (!file) {
    ElMessage.warning(error || '照片載入失敗，請重新選擇檔案')
    return false
  }
  return file
}

function createPhotoPreviewUrl(file) {
  const url = URL.createObjectURL(file)
  photoPreviewUrls.add(url)
  return url
}

async function handlePhotoRequest({ file, onSuccess, onError }) {
  photoUploading.value = true
  try {
    // 創建 Object URL 用於預覽，並保存原始檔案物件供後續上傳
    // Object URL 用於在界面顯示，原始檔案用於實際上傳
    onSuccess?.({ url: createPhotoPreviewUrl(file), raw: file })
  } catch (err) {
    onError?.(err)
    ElMessage.error('照片載入失敗，請重新選擇檔案')
  } finally {
    photoUploading.value = false
  }
}

function handlePhotoSuccess(response, uploadFile, uploadFiles) {
  // 保存原始檔案引用和預覽 URL
  if (typeof response === 'string') {
    uploadFile.url = response
  } else if (response && typeof response === 'object') {
    uploadFile.url = response.url || response?.data?.url || ''
    // 保存原始檔案物件供後續上傳使用
    if (response.raw) {
      uploadFile.raw = response.raw
    }
  }
  normalizePhotoUploadList(uploadFiles)
}

function handlePhotoRemove(_file, uploadFiles) {
  // 拿掉縮圖等於不再使用目前這張照片：已經載入的舊照片可以放開
  if (!uploadFiles?.length) releaseDialogPhoto()
  normalizePhotoUploadList(uploadFiles)
}

// 已經有照片時再選一張：直接換成新選的（el-upload 的 limit=1 會把新檔案丟掉，只剩這個事件）
async function handlePhotoExceed(files) {
  const picked = Array.from(files || [])[0]
  if (!picked) return
  const file = await handlePhotoBeforeUpload(picked)
  if (!file) return
  releaseDialogPhoto()
  revokePhotoPreviews()
  const url = createPhotoPreviewUrl(file)
  employeeForm.value.photoList = [{
    name: file.name || '員工照片',
    url,
    raw: file,
    uid: Date.now(),
    status: 'success',
    percentage: 100
  }]
  employeeForm.value.photo = url
}

// 照片載入前（或載入失敗時）縮圖用的灰色人像；storedPath 一律保留，儲存時才不會誤把照片清掉
const EMPLOYEE_PHOTO_PLACEHOLDER =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect width="96" height="96" fill="#e2e8f0"/>' +
    '<circle cx="48" cy="36" r="16" fill="#94a3b8"/><path d="M16 88c2-18 16-28 32-28s30 10 32 28z" fill="#94a3b8"/></svg>'
  )

function buildPhotoUploadFile(url, name = '', storedPath = '') {
  if (!url && !storedPath) return null
  return {
    name: name ? `${name} 照片` : '員工照片',
    url: url || EMPLOYEE_PHOTO_PLACEHOLDER,
    storedPath,
    status: 'success',
    percentage: 100
  }
}

// 編輯視窗的縮圖：經過共用快取以登入身分下載（/upload/employees 底下的檔案不能直接當圖片網址）
async function loadDialogPhoto(employeeId, storedPath) {
  releaseDialogPhoto()
  const generation = dialogPhotoGeneration
  try {
    // 縮圖卡片約 148px，向伺服器要 2 倍大的縮圖（384 檔位）就夠，不必下載幾 MB 的原檔（這份只用來顯示，不會重新上傳）
    const lease = await acquireEmployeePhoto(employeeId, storedPath, 384)
    if (generation !== dialogPhotoGeneration) {
      lease.release()
      return
    }
    dialogPhotoLease = lease
    const item = employeeForm.value.photoList?.[0]
    // el-upload 會在使用者按刪除或元件卸載時自己 revoke 縮圖的 blob 網址：不能把共用快取的網址交給它
    // （一 revoke，清單、簽核、排班、右上角所有顯示這位員工的頭像都會壞掉），用同一個 Blob 另外建立專屬的網址
    if (lease.blob && item && !item.raw && item.storedPath === storedPath) {
      employeeForm.value.photoList = [{ ...item, url: createPhotoPreviewUrl(lease.blob) }]
    }
  } catch {
    // 縮圖載入失敗就維持灰色人像，不影響其他欄位
  }
}

function normalizeAttachmentUrl(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return getPhotoPath(trimmed)
}

function extractUploadUrls(files = []) {
  return (Array.isArray(files) ? files : [files])
    .map(file => {
      if (!file) return ''
      if (typeof file === 'string') return normalizeAttachmentUrl(file)
      if (file.storedPath) return normalizeAttachmentUrl(file.storedPath)
      if (file.url) return normalizeAttachmentUrl(file.url)
      const response = file.response
      if (typeof response === 'string') return normalizeAttachmentUrl(response)
      if (typeof response === 'object' && response !== null) {
        if ('url' in response && response.url) return normalizeAttachmentUrl(response.url)
        if ('data' in response && response.data?.url) return normalizeAttachmentUrl(response.data.url)
      }
      return ''
    })
    .filter(url => typeof url === 'string' && url)
}

function extractPhotoUrls(files = []) {
  return extractUploadUrls(files).map(url => getPhotoPath(url)).filter(Boolean)
}

function normalizeAttachmentList(uploadFiles = [], namePrefix = '附件') {
  return (Array.isArray(uploadFiles) ? uploadFiles : [uploadFiles])
    .map((file, index) => {
      if (!file) return null
      if (typeof file === 'string') {
        return {
          name: `${namePrefix}${index + 1}`,
          url: file,
          status: 'success',
          percentage: 100,
          uid: `${namePrefix}-${index}`
        }
      }

      if (typeof file === 'object') {
        let url = file.url
        if (!url) {
          const response = file.response
          if (typeof response === 'string') url = response
          else if (response && typeof response === 'object') {
            url = response.url || response?.data?.url || ''
          }
        }
        if (!url) return null
        const normalized = {
          ...file,
          name: file.name || `${namePrefix}${index + 1}`,
          url,
          status: 'success',
          percentage: file.percentage ?? 100
        }
        if (!normalized.uid) normalized.uid = `${namePrefix}-${index}`
        return normalized
      }
      return null
    })
    .filter(file => file && typeof file.url === 'string' && file.url)
}

function buildAttachmentFileList(source, namePrefix = '附件') {
  if (!source) return []
  const list = Array.isArray(source) ? source : [source]
  return normalizeAttachmentList(list, namePrefix)
}

function ensureArrayValue(value) {
  if (Array.isArray(value)) return value.filter(v => v !== '' && v !== null && v !== undefined)
  if (value === '' || value === null || value === undefined) return []
  return [value]
}

function toNormalizedOptionValue(value) {
  if (value === '' || value === null || value === undefined) return ''
  return typeof value === 'string' ? value : String(value)
}

// 字典（C14）目前有的薪資項目
function getDictionarySalaryItemValueSet() {
  const source = Array.isArray(salaryItemOptions.value) ? salaryItemOptions.value : []
  return new Set(
    source
      .map(option => {
        if (option && typeof option === 'object') {
          const rawValue =
            option.value ??
            option.code ??
            option.name ??
            option.label ??
            (typeof option.toString === 'function' ? option.toString() : '')
          return toNormalizedOptionValue(rawValue)
        }
        return toNormalizedOptionValue(option)
      })
      .filter(Boolean)
  )
}

// 編輯中的員工原本就有、但字典裡已經沒有的薪資項目（字典改名或刪除項目之後留下的）。
// 以前開啟編輯視窗時就把這些項目濾掉，只是改個電話按儲存，員工的薪資項目與金額就被清空了（薪資匯出會讀這些項目）。
// 現在保留在選項裡並註明，要不要拿掉由人資自己決定
const preservedSalaryItems = ref([])

function rememberPreservedSalaryItems(values) {
  const dictionary = getDictionarySalaryItemValueSet()
  preservedSalaryItems.value = [...new Set(
    ensureArrayValue(values).map(toNormalizedOptionValue).filter(value => value && !dictionary.has(value))
  )]
}

// 可以選的薪資項目：字典裡的，加上這位員工原本就有的
function getSalaryItemValueSet() {
  const valueSet = getDictionarySalaryItemValueSet()
  preservedSalaryItems.value.forEach(value => valueSet.add(value))
  return valueSet
}

function filterValidSalaryItems(values) {
  const valueSet = getSalaryItemValueSet()
  return ensureArrayValue(values)
    .map(toNormalizedOptionValue)
    .filter(value => valueSet.has(value))
}

function areArraysShallowEqual(a = [], b = []) {
  if (a.length !== b.length) return false
  return a.every((item, index) => item === b[index])
}

function getAttachmentPrefix(type, index) {
  return type === 'licenses' ? `證照${index + 1}-附件` : `教育訓練${index + 1}-附件`
}

function updateAttachmentList(type, index, uploadFiles) {
  const target = type === 'licenses' ? employeeForm.value.licenses : employeeForm.value.trainings
  if (!Array.isArray(target) || !target[index]) return
  const prefix = getAttachmentPrefix(type, index)
  target[index].fileList = normalizeAttachmentList(uploadFiles, prefix)
}

// 附件是以 base64 放在員工資料裡一起送出的：太大的檔案在選檔時就擋下來，不要等到按儲存才整份被伺服器拒絕
function handleAttachmentBeforeUpload(file) {
  if (Number(file?.size) > ATTACHMENT_MAX_BYTES) {
    ElMessage.warning(`「${file?.name || '附件'}」超過 1MB，無法上傳；請壓縮後再試`)
    return false
  }
  return true
}

async function handleAttachmentRequest({ file, onSuccess, onError }) {
  try {
    const dataUrl = await readFileAsDataUrl(file)
    onSuccess?.({ url: dataUrl })
  } catch (err) {
    onError?.(err)
    ElMessage.error('檔案載入失敗，請重新選擇')
  }
}

function handleAttachmentSuccess(type, index, response, uploadFile, uploadFiles) {
  if (!uploadFile.url) {
    if (typeof response === 'string') uploadFile.url = response
    else if (response && typeof response === 'object') {
      uploadFile.url = response.url || response?.data?.url || uploadFile.url || ''
    }
  }
  updateAttachmentList(type, index, uploadFiles)
}

function handleAttachmentRemove(type, index, _file, uploadFiles) {
  updateAttachmentList(type, index, uploadFiles)
}

function toNumberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function normalizeSalaryItemAmounts(source = {}, selected = []) {
  const selectedValues = ensureArrayValue(selected).map(toNormalizedOptionValue).filter(Boolean)
  const amounts = source && typeof source === 'object' ? source : {}
  return selectedValues.reduce((acc, value) => {
    const num = toNumberOrNull(amounts[value])
    acc[value] = num ?? 0
    return acc
  }, {})
}

function areObjectsShallowEqual(a = {}, b = {}) {
  const aKeys = Object.keys(a || {})
  const bKeys = Object.keys(b || {})
  if (aKeys.length !== bKeys.length) return false
  return aKeys.every(key => a[key] === b[key])
}

function normalizeMonthlySalaryAdjustments(source = {}) {
  const adj = source && typeof source === 'object' ? source : {}
  const toNum = (v) => toNumberOrNull(v) ?? 0
  return {
    healthInsuranceFee: toNum(adj.healthInsuranceFee),
    // 勞保費自付額可以留空（null＝自動計算），不能補成 0（0 是「不扣勞保費」）
    laborInsuranceFee: toNumberOrNull(adj.laborInsuranceFee),
    debtGarnishment: toNum(adj.debtGarnishment),
    otherDeductions: toNum(adj.otherDeductions),
    performanceBonus: toNum(adj.performanceBonus),
    otherBonuses: toNum(adj.otherBonuses),
    notes: toStringOrEmpty(adj.notes)
  }
}

function toStringOrEmpty(value) {
  if (value === undefined || value === null) return ''
  return String(value)
}

// 日期欄位一律以「台灣的哪一天」（YYYY-MM-DD 字串）放進表單與送出，不經過瀏覽器所在的時區：
// - 以前日期選擇器給的是 Date 物件（瀏覽器當地的午夜），送出後變成 UTC 時間；瀏覽器不在台灣時區時，
//   到職日、生日會差一天；批量匯入存的是 UTC 午夜，在台灣以西的時區打開也會顯示成前一天。
// - 伺服器收到 YYYY-MM-DD 會存成 UTC 午夜，用台灣時間讀回來仍是同一天（薪資、排班都以台灣日期判斷到職／離職日）。
function toDateOrEmpty(value) {
  if (value === undefined || value === null || value === '') return ''
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value.trim()
  return taiwanDateKey(value, 'Asia/Taipei')
}

// 年月欄位（工作經歷的到職／離職年月）：YYYY-MM
function toMonthOrEmpty(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}$/.test(value.trim())) return value.trim()
  return toDateOrEmpty(value).slice(0, 7)
}

function formatExperiencesForForm(list = []) {
  if (!Array.isArray(list)) return []
  return list.map((item = {}) => ({
    unit: item?.unit ?? item?.organization ?? '',
    title: item?.title ?? '',
    start: toMonthOrEmpty(item?.start),
    end: toMonthOrEmpty(item?.end)
  }))
}

// 緊急聯絡人：伺服器可能回 null（只填了第二位）或缺欄位，表單一律用完整的物件
function normalizeEmergencyContact(contact) {
  const source = contact && typeof contact === 'object' ? contact : {}
  return {
    name: toStringOrEmpty(source.name),
    relation: toStringOrEmpty(source.relation),
    phone1: toStringOrEmpty(source.phone1),
    phone2: toStringOrEmpty(source.phone2)
  }
}

function formatLicensesForForm(list = []) {
  if (!Array.isArray(list)) return []
  return list.map((item = {}, index) => ({
    name: item?.name ?? '',
    number: item?.number ?? '',
    startDate: toDateOrEmpty(item?.startDate ?? item?.issueDate ?? ''),
    endDate: toDateOrEmpty(item?.endDate ?? item?.expiryDate ?? ''),
    fileList: buildAttachmentFileList(
      item?.fileList ?? item?.files ?? (item?.file ? [item.file] : []),
      `證照${index + 1}-附件`
    )
  }))
}

function formatTrainingsForForm(list = []) {
  if (!Array.isArray(list)) return []
  return list.map((item = {}, index) => ({
    course: item?.course ?? item?.name ?? '',
    courseNo: item?.courseNo ?? item?.code ?? '',
    date: toDateOrEmpty(item?.date ?? ''),
    category: toOptionValueArray(item?.category ?? item?.categories),
    score: toNumberOrNull(item?.score),
    fileList: buildAttachmentFileList(
      item?.fileList ?? item?.files ?? (item?.file ? [item.file] : []),
      `教育訓練${index + 1}-附件`
    )
  }))
}

/* 取資料 ------------------------------------------------------------------- */
async function loadItemSettings() {
  try {
    const res = await apiFetch('/api/other-control-settings/item-settings')
    if (handle401(res)) return
    if (!res.ok) throw new Error(`ITEM_SETTINGS_FETCH_FAILED_${res.status}`)
    const payload = await res.json()
    const dictionaryData =
      payload?.itemSettings && typeof payload.itemSettings === 'object'
        ? payload.itemSettings
        : payload && typeof payload === 'object' && !Array.isArray(payload)
          ? payload
          : {}
    const missingLabels = []
    DICTIONARY_OPTION_CONFIGS.forEach(({ key, ref, fallback, label }) => {
      const source = dictionaryData?.[key]
      if (
        (!Array.isArray(source) || !source.length) &&
        !DICTIONARY_MISSING_WARNING_SKIP_KEYS.has(key)
      ) {
        missingLabels.push(label)
      }
      ref.value = normalizeDictionaryOptions(source, fallback)
    })
    const uniqueMissing = [...new Set(missingLabels)].filter(Boolean)
    if (uniqueMissing.length) {
      ElMessage.warning(`字典 ${uniqueMissing.join('、')} 尚未設定，已套用預設選項`)
    }
  } catch (error) {
    console.warn('載入字典項目失敗：', error)
    ensureDictionaryFallbacks()
  }
}

async function fetchDepartments() {
  const res = await apiFetch('/api/departments')
  if (handle401(res)) return
  if (!res.ok) return
  const list = await res.json()
  departmentList.value = Array.isArray(list) ? list : []
}
// 小單位一律載入全部，再依部門過濾：清單的名稱、清單篩選、匯入時的參照對應都要用完整的清單。
// 以前編輯員工時會改成只載入「該員工部門」的小單位並蓋掉這份清單，之後其他部門的小單位就都對不到了
let subDepartmentRequestGeneration = 0
async function fetchSubDepartments() {
  const generation = ++subDepartmentRequestGeneration
  const res = await apiFetch('/api/sub-departments')
  if (handle401(res)) return
  if (!res.ok) return
  const list = await res.json()
  if (generation !== subDepartmentRequestGeneration) return
  subDepartmentList.value = Array.isArray(list) ? list : []
}
async function fetchOrganizations() {
  const res = await apiFetch('/api/organizations')
  if (handle401(res)) return
  if (!res.ok) return
  const list = await res.json()
  orgList.value = Array.isArray(list) ? list : []
}

// 員工的特休一律用小時顯示與編輯：伺服器已附上時數，舊格式的資料（只有天數欄位）在這裡換算，畫面不必判斷單位
function normalizeAnnualLeaveRecord(annualLeave) {
  if (!annualLeave || typeof annualLeave !== 'object') return annualLeave
  const hours = readAnnualLeaveHours(annualLeave)
  const { totalDays, usedDays, remainingDays, remainingHours, overtimeCompRemainingHours: _otcRemaining, ...rest } = annualLeave
  const legacyDays = Number(totalDays)
  const overtimeCompHours = toNumberOrNull(rest.overtimeCompHours)
  return {
    ...rest,
    // 加班補休（小時）：沒有填過的舊資料用積假（天）乘 8
    overtimeCompHours: overtimeCompHours ?? Math.round((Number(rest.accumulatedLeave) || 0) * 8 * 100) / 100,
    overtimeCompUsedHours: toNumberOrNull(rest.overtimeCompUsedHours) ?? 0,
    // 請假期限以台灣日期（YYYY-MM-DD）編輯與送出；原本沒有的就不補，免得把空白送出去
    ...(rest.expiryDate ? { expiryDate: toDateOrEmpty(rest.expiryDate) } : {}),
    totalHours: hours.totalHours,
    usedHours: hours.usedHours,
    unitSource: hours.unitSource || undefined,
    // 搬移時凍結的舊「年度特休總天數」：只用來向人資說明單位是怎麼推斷的（唯讀，不送回伺服器）
    legacyTotalDays: Number.isFinite(legacyDays) && legacyDays > 0 ? legacyDays : undefined
  }
}

// 單位待確認的提醒（unitSource 是 migrated-hours，人資勾選確認或改過總時數之前都會顯示）：
// - 舊的天數欄位數字超過 40（不可能是天數）：系統視為小時。
// - 舊的天數欄位數字不大，但整份資料裡有其他員工的數字明顯是小時（客戶把小時填在天數欄位）：
//   這位員工的數字當初被當成天數乘 8，現在標成待確認，請人資核對。
const annualLeaveUnitNotice = computed(() => {
  const leave = employeeForm.value?.annualLeave
  if (!leave || leave.unitSource !== 'migrated-hours' || leave.unitConfirmed) return null
  const legacyDays = Number(leave.legacyTotalDays)
  const convertedFromDays = legacyDays > 0 && legacyDays <= LEGACY_ANNUAL_LEAVE_DAYS_MAX &&
    Math.abs(Number(leave.totalHours) - legacyDays * 8) < 0.005
  if (convertedFromDays) {
    return {
      kind: 'converted-days',
      title: '舊資料的天數換算成小時，請確認',
      message: `這位員工原本的「年度特休總天數」是 ${legacyDays}，系統先當成 ${legacyDays} 天換算成 ${leave.totalHours} 小時；` +
        `但這份資料裡有其他員工的數字明顯是小時（超過特休的法定天數），客戶可能是把小時填在天數欄位。` +
        `若 ${legacyDays} 其實是小時，請把年度特休總時數改成 ${legacyDays}（已使用時數也請一併核對）；若總時數無誤請勾選確認。`,
      confirmLabel: '我已確認總時數正確'
    }
  }
  return {
    kind: 'hours',
    title: '由舊資料推斷為小時，請確認',
    message: `這位員工原本的「年度特休總天數」是 ${leave.totalHours}，系統已視為 ${leave.totalHours} 小時（不是天數，沒有乘 8）。` +
      `若無誤請勾選確認，不對請直接改成正確的時數。`,
    confirmLabel: '我已確認單位是小時'
  }
})

function annualLeaveRemainingHours(annualLeave) {
  if (!annualLeave || typeof annualLeave !== 'object') return 0
  const explicit = Number(annualLeave.remainingHours)
  if (annualLeave.remainingHours !== undefined && Number.isFinite(explicit)) return Math.max(Math.round(explicit * 100) / 100, 0)
  return Math.max(readAnnualLeaveHours(annualLeave).remainingHours, 0)
}

// 加班補休剩餘時數 = 總時數 - 已使用時數（不小於 0）
function overtimeCompRemainingHours(annualLeave) {
  const total = Number(annualLeave?.overtimeCompHours) || 0
  const used = Number(annualLeave?.overtimeCompUsedHours) || 0
  return Math.max(Math.round((total - used) * 100) / 100, 0)
}

function annualLeaveDaysText(hours) {
  const number = Number(hours)
  return Number.isFinite(number) ? String(Math.round((number / 8) * 100) / 100) : '0'
}

function normalizeEmployeeRecord(e = {}) {
  const appointment = e?.appointment ?? {}
  const monthlyAdjustments = normalizeMonthlySalaryAdjustments(
    e?.monthlySalaryAdjustments
  )
  const filteredSalaryItems = filterValidSalaryItems(e?.salaryItems)
  return {
    ...e,
    // 沒有特休資料的員工維持預設值（不要用 undefined 蓋掉）
    ...(e?.annualLeave && typeof e.annualLeave === 'object' ? { annualLeave: normalizeAnnualLeaveRecord(e.annualLeave) } : {}),
    employeeNo: e?.employeeNo ?? e?.employeeId ?? '',
    employmentStatus: e?.employmentStatus ?? e?.status ?? '',
    // 假日制度沒設定時顯示「依預設」（空字串），存檔送空字串會清除設定
    holidayRegime: ['roster', 'office'].includes(e?.holidayRegime) ? e.holidayRegime : '',
    isIndigenous: e?.isIndigenous === true,
    // 需要排班預設是（資料模型的預設值）、自動計算加班費預設否；一律整理成布林值再送回伺服器
    requiresScheduling: e?.requiresScheduling !== false,
    autoOvertimeCalc: e?.autoOvertimeCalc === true,
    birthday: toDateOrEmpty(e?.birthday ?? e?.birthDate),
    // 伺服器的欄位是 birthPlace（大寫 P），表單用的是 birthplace：以前沒有對應，編輯畫面的出生地永遠是空的，
    // 一按儲存就把空白送回去、洗掉原本的出生地
    birthplace: toStringOrEmpty(e?.birthplace ?? e?.birthPlace),
    // 試用期天數是數字（以前下拉選單的選項是字串，存回去變成字串、讀回來的數字又對不到選項）
    probationDays: toNumberOrNull(e?.probationDays) ?? 0,
    emergency1: normalizeEmergencyContact(e?.emergency1 ?? e?.emergencyContacts?.[0]),
    emergency2: normalizeEmergencyContact(e?.emergency2 ?? e?.emergencyContacts?.[1]),
    experiences: formatExperiencesForForm(e?.experiences),
    phone: e?.phone ?? e?.mobile ?? '',
    title: extractOptionValue(e?.title),
    practiceTitle: extractOptionValue(e?.practiceTitle),
    languages: toOptionValueArray(e?.languages),
    disabilityLevel: extractOptionValue(e?.disabilityLevel),
    identityCategory: toOptionValueArray(e?.identityCategory),
    permissionGrade: normalizePermissionGrade(e?.permissionGrade),
    signRole: normalizeSignRole(e?.signRole),
    signLevel: normalizeSignLevel(e?.signLevel),
    organization: e.organization?._id || e.organization || '',
    department: e.department?._id || e.department || '',
    subDepartment: e.subDepartment?._id || e.subDepartment || '',
    supervisor: e.supervisor?._id || e.supervisor || null,
    // 後端已把直屬主管帶成 { _id, name, employeeId }，上面攤平成 id 之後姓名就沒了，
    // 這裡另外留下來，讓編輯畫面能顯示主管姓名而不是一串 ObjectId。
    supervisorInfo:
      e.supervisor && typeof e.supervisor === 'object' && e.supervisor._id
        ? {
          _id: e.supervisor._id,
          name: e.supervisor.name ?? '',
          employeeNo: e.supervisor.employeeId ?? e.supervisor.employeeNo ?? ''
        }
        : null,
    laborPensionSelf: toNumberOrNull(e?.laborPensionSelf) ?? 0,
    employeeAdvance: toNumberOrNull(e?.employeeAdvance) ?? 0,
    salaryItems: filteredSalaryItems,
    salaryItemAmounts: normalizeSalaryItemAmounts(e?.salaryItemAmounts, filteredSalaryItems),
    height: toNumberOrNull(e?.medicalCheck?.height ?? e?.height),
    weight: toNumberOrNull(e?.medicalCheck?.weight ?? e?.weight),
    medicalBloodType: e?.medicalCheck?.bloodType ?? e?.medicalBloodType ?? '',
    educationLevel: extractOptionValue(e?.education?.level ?? e?.educationLevel),
    schoolName: e?.education?.school ?? e?.schoolName ?? '',
    major: e?.education?.major ?? e?.major ?? '',
    graduationStatus: extractOptionValue(e?.education?.status ?? e?.graduationStatus),
    graduationYear: toStringOrEmpty(
      e?.education?.graduationYear ?? e?.graduationYear ?? ''
    ),
    serviceType: e?.militaryService?.serviceType ?? e?.serviceType ?? '',
    militaryBranch: e?.militaryService?.branch ?? e?.militaryBranch ?? '',
    militaryRank: e?.militaryService?.rank ?? e?.militaryRank ?? '',
    dischargeYear: toNumberOrNull(
      e?.militaryService?.dischargeYear ?? e?.dischargeYear
    ),
    hireDate: toDateOrEmpty(appointment?.hireDate ?? e?.hireDate),
    appointDate: toDateOrEmpty(
      appointment?.appointDate ?? appointment?.startDate ?? e?.appointDate
    ),
    resignDate: toDateOrEmpty(
      appointment?.resignationDate ?? e?.resignDate
    ),
    dismissDate: toDateOrEmpty(
      appointment?.dismissalDate ?? e?.dismissDate
    ),
    reAppointDate: toDateOrEmpty(
      appointment?.reAppointDate ?? appointment?.rehireStartDate ?? e?.reAppointDate
    ),
    reDismissDate: toDateOrEmpty(
      appointment?.reDismissDate ?? appointment?.rehireEndDate ?? e?.reDismissDate
    ),
    employmentNote: toStringOrEmpty(
      appointment?.remark ?? e?.employmentNote ?? ''
    ),
    monthlySalaryAdjustments: monthlyAdjustments,
  }
}

let employeeListRequestGeneration = 0
// keepSelection：換頁 / 換每頁筆數時保留跨頁勾選；其餘任何重新載入（儲存、刪除、匯入、搜尋、篩選）
// 都會清掉勾選。reserve-selection 不會在資料更新時汰換或剔除舊的列物件，
// 留著會出現已被刪除（或權限已被改成管理員）的「幽靈列」，並被一起送去批量刪除。
// refreshStats：資料有異動（儲存、刪除、匯入）之後，頁首的全體統計也要更新
async function fetchEmployees({ keepSelection = false, refreshStats = false } = {}) {
  const generation = ++employeeListRequestGeneration
  const params = new URLSearchParams({
    page: String(employeePagination.page),
    pageSize: String(employeePagination.pageSize),
  })
  const search = String(searchQuery.value ?? '').trim()
  if (search) params.set('q', search)
  if (organizationFilter.value) params.set('organization', organizationFilter.value)
  if (departmentFilter.value) params.set('department', departmentFilter.value)
  if (subDepartmentFilter.value) params.set('subDepartment', subDepartmentFilter.value)
  if (statusFilter.value) params.set('status', statusFilter.value)
  if (roleFilter.value) params.set('role', roleFilter.value)
  const filtered = hasActiveEmployeeFilters.value

  employeeListLoading.value = true
  try {
    const res = await apiFetch(`/api/employees?${params.toString()}`)
    if (handle401(res)) return
    if (!res.ok) throw new Error('Failed to load employees')

    const payload = await res.json()
    if (generation !== employeeListRequestGeneration) return
    const list = Array.isArray(payload) ? payload : (payload.employees ?? [])
    const normalizedEmployees = list.map(normalizeEmployeeRecord)
    const pagination = payload.pagination ?? {}
    employeePagination.total = Number(pagination.total ?? normalizedEmployees.length)
    employeePagination.page = Number(pagination.page ?? employeePagination.page)
    employeePagination.pageSize = Number(pagination.pageSize ?? employeePagination.pageSize)
    employeePagination.totalPages = Number(pagination.totalPages ?? 1)
    employeePagination.active = Number(payload.summary?.active ?? normalizedEmployees.filter(
      employee => ['正職員工', '試用期員工'].includes(employee.employmentStatus)
    ).length)
    employeeList.value = normalizedEmployees
    if (!keepSelection) clearEmployeeSelection()
    if (!filtered) {
      // 沒有搜尋／篩選時，這份回應的總數就是全體統計
      employeeStats.total = employeePagination.total
      employeeStats.active = employeePagination.active
      employeeStats.loaded = true
    } else if (refreshStats || !employeeStats.loaded) {
      void fetchEmployeeStats()
    }
  } catch (error) {
    if (generation === employeeListRequestGeneration) {
      console.warn('載入員工清單失敗', error)
      ElMessage.error('載入員工清單失敗')
    }
  } finally {
    if (generation === employeeListRequestGeneration) {
      employeeListLoading.value = false
    }
  }
}

// 有搜尋／篩選時另外查一次全體人數（只要總數，每頁 1 筆就夠）；失敗就維持上一次的數字
async function fetchEmployeeStats() {
  try {
    const res = await apiFetch('/api/employees?page=1&pageSize=1')
    if (!res?.ok) return
    const payload = await res.json()
    const total = Number(payload?.pagination?.total)
    const active = Number(payload?.summary?.active)
    if (Number.isFinite(total)) employeeStats.total = total
    if (Number.isFinite(active)) employeeStats.active = active
    employeeStats.loaded = true
  } catch (error) {
    console.warn('載入員工統計失敗', error)
  }
}

function handleEmployeePageChange(page) {
  employeePagination.page = page
  fetchEmployees({ keepSelection: true })
}

function handleEmployeePageSizeChange(pageSize) {
  employeePagination.pageSize = pageSize
  employeePagination.page = 1
  fetchEmployees({ keepSelection: true })
}

let employeeSearchTimer = null
watch(searchQuery, () => {
  // 搜尋條件改變後，原本勾選的列可能已不在畫面上，必須清掉以免誤刪
  clearEmployeeSelection()
  employeePagination.page = 1
  clearTimeout(employeeSearchTimer)
  employeeSearchTimer = setTimeout(() => {
    // 防抖等待的 300ms 內畫面仍是舊資料，期間可能又勾了列，送出查詢前再清一次
    clearEmployeeSelection()
    fetchEmployees()
  }, 300)
})

watch([organizationFilter, departmentFilter, subDepartmentFilter, statusFilter, roleFilter], () => {
  // 上層換了之後，不屬於它的下層篩選一起清掉（清掉後這個 watcher 會再跑一次，那時才查詢，不會連發兩次）
  const department = departmentFilter.value
    ? departmentList.value.find(item => sameId(item._id, departmentFilter.value))
    : null
  if (department && organizationFilter.value && !sameId(department.organization, organizationFilter.value)) {
    departmentFilter.value = null
    return
  }
  const unit = subDepartmentFilter.value
    ? subDepartmentList.value.find(item => sameId(item._id, subDepartmentFilter.value))
    : null
  if (unit) {
    const parent = departmentList.value.find(item => sameId(item._id, unit.department))
    const wrongDepartment = departmentFilter.value && !sameId(unit.department, departmentFilter.value)
    const wrongOrganization = organizationFilter.value && parent && !sameId(parent.organization, organizationFilter.value)
    if (wrongDepartment || wrongOrganization) {
      subDepartmentFilter.value = ''
      return
    }
  }
  clearEmployeeSelection()
  employeePagination.page = 1
  fetchEmployees()
})

onMounted(() => {
  ensureDictionaryFallbacks({ notify: false })
  loadItemSettings()
  fetchDepartments()
  fetchEmployees()
  fetchOrganizations()
  fetchSubDepartments()
})

onBeforeUnmount(() => {
  clearTimeout(employeeSearchTimer)
  releaseDialogPhoto()
  revokePhotoPreviews()
})

// 關閉編輯視窗（儲存、取消、按 Esc 都一樣）：放開縮圖用的照片、回收選檔時產生的預覽網址
watch(employeeDialogVisible, visible => {
  if (visible) return
  releaseDialogPhoto()
  revokePhotoPreviews()
})

/* 表單模型（完整補齊） ------------------------------------------------------ */
const emptyEmployee = {
  username: '',
  password: '',
  role: 'employee',

  // 帳號/權限
  permissionGrade: '',

  // 簽核設定
  signRole: '',
  signTags: [],
  signLevel: '',

  // 基本資料
  employeeNo: '',
  name: '',
  gender: '',
  birthday: '',
  idNumber: '',
  birthplace: '',
  bloodType: '',
  languages: [],
  disabilityLevel: '',
  identityCategory: [],   // 改為多選陣列
  maritalStatus: '',
  dependents: 0,
  email: '',
  phone: '',
  landline: '',
  householdAddress: '',
  contactAddress: '',
  lineId: '',
  photo: '',
  photoList: [],

  // 部門/機構
  organization: '',
  department: '',
  supervisor: null,
  subDepartment: '',

  // 職業別
  title: '',
  practiceTitle: '',      // C04
  isPartTime: false,
  // 「需要打卡」目前沒有任何功能讀取（考勤、薪資都不看它），畫面上不顯示；
  // 新員工沿用資料模型的預設值（需要），編輯時原值原封不動送回
  isClocking: true,
  holidayRegime: '',      // 假日制度：'' 依預設（需排班＝輪班、不需排班＝行政）
  isIndigenous: false,
  requiresScheduling: true,   // 需要排班（預設是）
  autoOvertimeCalc: false,    // 自動計算加班費：開啟後薪資才依核准的加班申請計算加班費

  // 人員狀態
  employmentStatus: '正職員工',
  probationDays: 0,

  // 體檢
  height: null,
  weight: null,
  medicalBloodType: '',

  // 學歷
  educationLevel: '',
  schoolName: '',
  major: '',
  graduationStatus: '',
  graduationYear: '',

  // 役別
  serviceType: '',
  militaryBranch: '',
  militaryRank: '',
  dischargeYear: null,

  // 緊急聯絡人
  emergency1: { name: '', relation: '', phone1: '', phone2: '' },
  emergency2: { name: '', relation: '', phone1: '', phone2: '' },

  // 關鍵字
  keywords: '',

  // 經歷/證照/訓練
  experiences: [],
  licenses: [],
  trainings: [],

  // 聘任日期
  hireDate: '',
  appointDate: '',
  resignDate: '',
  dismissDate: '',
  reAppointDate: '',
  reDismissDate: '',
  employmentNote: '',

  // 薪資
  salaryType: '',
  salaryAmount: 0,
  laborPensionSelf: 0,
  employeeAdvance: 0,
  salaryAccountA: { bank: '', acct: '' },
  salaryAccountB: { bank: '', acct: '' },
  salaryItems: [],
  salaryItemAmounts: {},
  
  // 每月薪資調整項目
  monthlySalaryAdjustments: {
    healthInsuranceFee: 0,
    laborInsuranceFee: null,
    debtGarnishment: 0,
    otherDeductions: 0,
    performanceBonus: 0,
    otherBonuses: 0,
    notes: ''
  },

  // 勞健保投保資訊
  laborInsuredSalary: 0,
  pensionInsuredSalary: 0,
  healthInsuredSalary: 0,
  dependentCount: 0,

  // 特休管理（單位是小時，1 天 = 8 小時）
  annualLeave: {
    totalHours: 0,
    usedHours: 0,
    year: CURRENT_YEAR,
    compensatoryHours: 0,
    overtimeCompHours: 0,
    overtimeCompUsedHours: 0
  }
}
const employeeForm = ref({ ...emptyEmployee })
const formRef = ref()
const createNonNegativeRule = label => ({
  validator: (_rule, value) => {
    if (value === '' || value === null || value === undefined) return Promise.resolve()
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return Promise.reject(new Error(`請輸入正確的${label}`))
    }
    return Promise.resolve()
  },
  trigger: ['blur', 'change']
})
// 編輯既有員工時登入密碼是選填（留空＝沿用原密碼）；只有新增員工才必填
const isEditingEmployee = ref(false)
const rules = computed(() => ({
  username: [{ required: true, message: '請輸入登入帳號', trigger: 'blur' }],
  password: isEditingEmployee.value
    ? []
    : [{ required: true, message: '請輸入登入密碼', trigger: 'blur' }],
  role: [{ required: true, message: '請選擇系統權限', trigger: 'change' }],
  organization: [{ required: true, message: '請選擇所屬機構', trigger: 'change' }],
  department: [{ required: true, message: '請選擇所屬部門', trigger: 'change' }],
  gender: [{ required: true, message: '請選擇性別', trigger: 'change' }],
  name: [{ required: true, message: '請輸入員工姓名', trigger: 'blur' }],
  // 伺服器新增員工時一定要員工編號（批量匯入、排班、薪資都靠它對人），在畫面上就先擋
  employeeNo: [{ required: true, message: '請輸入員工編號', trigger: 'blur' }],
  email: [
    {
      required: true,
      message: '請輸入有效 Email',
      type: 'email',
      trigger: ['blur', 'change']
    }
  ],
  laborPensionSelf: [createNonNegativeRule('勞退自提')],
  employeeAdvance: [createNonNegativeRule('員工預支')],
  laborInsuredSalary: [createNonNegativeRule('勞保投保薪資')],
  pensionInsuredSalary: [createNonNegativeRule('勞退投保薪資')],
  healthInsuredSalary: [createNonNegativeRule('健保投保薪資')],
  dependentCount: [createNonNegativeRule('眷口數')],
  salaryItems: [
    {
      validator: (_rule, value) => {
        if (value === '' || value === null || value === undefined) return Promise.resolve()
        if (!Array.isArray(value)) {
          return Promise.reject(new Error('請選擇有效的薪資項目'))
        }
        const valueSet = getSalaryItemValueSet()
        const normalized = ensureArrayValue(value).map(toNormalizedOptionValue)
        const invalid = normalized.some(item => !valueSet.has(item))
        return invalid
          ? Promise.reject(new Error('請選擇有效的薪資項目'))
          : Promise.resolve()
      },
      trigger: 'change'
    }
  ]
}))

/* 派生 --------------------------------------------------------------------- */
const filteredDepartments = computed(() =>
  employeeForm.value.organization
    ? departmentList.value.filter(d => sameId(d.organization, employeeForm.value.organization))
    : []
)
const filteredSubDepartments = computed(() =>
  employeeForm.value.department
    ? subDepartmentList.value.filter(sd => sameId(sd.department, employeeForm.value.department))
    : []
)
// 直屬主管下拉選單的候選人。員工清單是分頁載入的，只靠目前這一頁找不到其他頁的主管，
// 所以另外向後端查「同機構同部門的主管」；再保證目前已設定的主管一定在選項內，
// 不然 el-select 找不到對應選項就會直接顯示 ObjectId。
const supervisorCandidates = ref([])
const currentSupervisorInfo = ref(null)
let supervisorCandidatesGeneration = 0

function toSupervisorOption(e = {}) {
  return {
    _id: e._id,
    name: e.name ?? '',
    employeeNo: e.employeeNo ?? e.employeeId ?? '',
    // 選項旁的小頭像用：照片路徑（沒有照片是空字串）
    photo: e.photo ?? ''
  }
}

async function fetchSupervisorCandidates() {
  const generation = ++supervisorCandidatesGeneration
  const { organization, department } = employeeForm.value
  if (!organization || !department) {
    supervisorCandidates.value = []
    return
  }
  const params = new URLSearchParams({
    role: 'supervisor',
    organization: String(organization),
    department: String(department),
    pageSize: String(100)
  })
  try {
    const res = await apiFetch(`/api/employees?${params.toString()}`)
    if (!res.ok) return
    const payload = await res.json()
    if (generation !== supervisorCandidatesGeneration) return
    const list = Array.isArray(payload) ? payload : (payload.employees ?? [])
    list.forEach(rememberSupervisorUnit)
    supervisorCandidates.value = list.map(toSupervisorOption)
  } catch (error) {
    console.warn('載入主管候選人失敗', error)
  }
}

// 直屬主管可以是任何機構、任何部門的在職員工（例如康協員工的主管是另一個機構的總幹事、各機構主任的主管是副院長）：
// 輸入姓名或員工編號時向後端搜尋全部員工（伺服器只擋本人、離職／停用的人），離職、留職停薪、帳號停用的人與本人不列出；
// 同機構同部門的主管排最前面，其次同部門、同機構，最後其他人。沒有輸入時和以前一樣只列同機構同部門的主管。
const INACTIVE_SUPERVISOR_STATUSES = ['離職員工', '留職停薪']
const SUPERVISOR_SEARCH_LIMIT = 50
const supervisorSearch = ref({ query: '', results: [], loading: false })
let supervisorSearchGeneration = 0
// 選項旁顯示的機構／部門：{ 員工 _id: { organization, department } }（搜尋結果、候選名單帶回來的）
const supervisorUnitById = ref(new Map())

function rememberSupervisorUnit(e = {}) {
  const id = e?._id ? String(e._id) : ''
  if (!id) return
  supervisorUnitById.value.set(id, {
    organization: String(e.organization?._id ?? e.organization ?? ''),
    department: String(e.department?._id ?? e.department ?? '')
  })
}

function supervisorUnitLabel(sup) {
  const id = sup?._id ? String(sup._id) : ''
  if (!id) return ''
  const listed = employeeList.value.find(e => String(e._id) === id)
  const unit = supervisorUnitById.value.get(id) ?? (listed ? { organization: String(listed.organization ?? ''), department: String(listed.department ?? '') } : null)
  if (!unit) return ''
  const orgName = orgList.value.find(o => String(o._id) === unit.organization)?.name ?? ''
  const deptName = departmentList.value.find(d => String(d._id) === unit.department)?.name ?? ''
  return [orgName, deptName].filter(Boolean).join('／')
}

function supervisorRank(e) {
  const { organization, department } = employeeForm.value
  const sameOrg = Boolean(organization) && String(e.organization?._id ?? e.organization ?? '') === String(organization)
  const sameDept = sameOrg && Boolean(department) && String(e.department?._id ?? e.department ?? '') === String(department)
  if (sameDept && e.role === 'supervisor') return 0
  if (sameDept) return 1
  if (sameOrg) return 2
  return 3
}

function isSelectableSupervisor(e) {
  if (!e?._id) return false
  if (editingEmployeeId.value && String(e._id) === String(editingEmployeeId.value)) return false
  if (e.accountEnabled === false) return false
  return !INACTIVE_SUPERVISOR_STATUSES.includes(e.status ?? e.employmentStatus)
}

async function searchSupervisors(query) {
  const text = String(query ?? '').trim()
  const generation = ++supervisorSearchGeneration
  if (!text) {
    supervisorSearch.value = { query: '', results: [], loading: false }
    return
  }
  supervisorSearch.value = { ...supervisorSearch.value, query: text, loading: true }
  try {
    const params = new URLSearchParams({ search: text, pageSize: String(SUPERVISOR_SEARCH_LIMIT) })
    const res = await apiFetch(`/api/employees?${params.toString()}`)
    if (generation !== supervisorSearchGeneration) return
    if (!res.ok) {
      supervisorSearch.value = { query: text, results: [], loading: false }
      return
    }
    const payload = await res.json()
    if (generation !== supervisorSearchGeneration) return
    const list = (Array.isArray(payload) ? payload : (payload.employees ?? [])).filter(isSelectableSupervisor)
    list.forEach(rememberSupervisorUnit)
    const ranked = list
      .map((e, index) => ({ e, index, rank: supervisorRank(e) }))
      .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
      .map(item => toSupervisorOption(item.e))
    supervisorSearch.value = { query: text, results: ranked, loading: false }
  } catch (error) {
    console.warn('搜尋直屬主管失敗', error)
    if (generation === supervisorSearchGeneration) supervisorSearch.value = { query: text, results: [], loading: false }
  }
}

// 收起下拉選單時回到預設的候選名單（同機構同部門的主管），下次打開不會停在上一次的搜尋結果
function handleSupervisorDropdown(visible) {
  if (!visible && supervisorSearch.value.query) {
    supervisorSearchGeneration += 1
    supervisorSearch.value = { query: '', results: [], loading: false }
  }
}

const supervisorList = computed(() => {
  const options = new Map()
  const addOption = option => {
    const key = option?._id ? String(option._id) : ''
    if (key && !options.has(key)) options.set(key, option)
  }
  const { organization, department, supervisor } = employeeForm.value
  if (supervisorSearch.value.query) {
    supervisorSearch.value.results.forEach(addOption)
  } else if (organization && department) {
    employeeList.value
      .filter(e => e.role === 'supervisor' && e.organization === organization && e.department === department)
      .map(toSupervisorOption)
      .forEach(addOption)
    supervisorCandidates.value.forEach(addOption)
  }
  if (supervisor && !options.has(String(supervisor))) {
    const known =
      (currentSupervisorInfo.value && String(currentSupervisorInfo.value._id) === String(supervisor)
        ? currentSupervisorInfo.value
        : null) ??
      employeeList.value.find(e => String(e._id) === String(supervisor))
    addOption(known ? toSupervisorOption(known) : { _id: supervisor, name: '（原直屬主管）', employeeNo: '' })
  }
  return Array.from(options.values())
})
// 下拉選單收起來時顯示的已選主管要靠 id 找回姓名與照片
const supervisorById = computed(() => new Map(supervisorList.value.map(option => [String(option._id), option])))

watch(
  () => [employeeForm.value.organization, employeeForm.value.department],
  () => {
    if (employeeDialogVisible.value) fetchSupervisorCandidates()
  }
)

const salaryItemOptionMap = computed(() => {
  const map = {}
  const source = Array.isArray(salaryItemOptions.value) ? salaryItemOptions.value : []
  source.forEach(option => {
    const value = toNormalizedOptionValue(
      option?.value ??
      option?.code ??
      option?.name ??
      option?.label ??
      (typeof option?.toString === 'function' ? option.toString() : '')
    )
    if (value) map[value] = option?.label ?? option?.name ?? value
  })
  return map
})

// 下拉選單的選項：字典的項目，後面接這位員工原本就有、字典已經沒有的項目
const salaryItemOptionsForUI = computed(() => {
  const dictionary = getDictionarySalaryItemValueSet()
  const legacy = preservedSalaryItems.value
    .filter(value => !dictionary.has(value))
    .map(value => ({ value, label: `${value}（字典已無此項目）` }))
  return [...(Array.isArray(salaryItemOptions.value) ? salaryItemOptions.value : []), ...legacy]
})

const selectedSalaryItemsForUI = computed(() =>
  ensureArrayValue(employeeForm.value.salaryItems)
    .map(value => {
      const normalized = toNormalizedOptionValue(value)
      if (!normalized) return null
      return {
        value: normalized,
        label: salaryItemOptionMap.value[normalized] || normalized
      }
    })
    .filter(Boolean)
)

function syncSalaryItemAmounts(selected = employeeForm.value.salaryItems) {
  const normalized = normalizeSalaryItemAmounts(employeeForm.value.salaryItemAmounts, selected)
  if (!areObjectsShallowEqual(employeeForm.value.salaryItemAmounts, normalized)) {
    employeeForm.value.salaryItemAmounts = normalized
  }
}

watch(bulkImportDialogVisible, visible => {
  if (!visible) {
    if (bulkImportDialogCloseOptions.value) {
      resetBulkImportState(bulkImportDialogCloseOptions.value)
      bulkImportDialogCloseOptions.value = null
    }
  } else {
    bulkImportDialogCloseOptions.value = null
  }
})

// 機構／部門／小單位的連動只處理「使用者在表單上改了上層」：
// - 換機構：原本的部門不屬於新機構就清掉（以前不會清，下拉選單顯示一串識別碼，存檔後員工掛在別的機構的部門底下）。
// - 換部門：原本的小單位不屬於新部門就清掉。
// - 直屬主管不跟著清：主管可以是其他部門、其他機構的人。
// 開啟視窗載入資料（employeeFormHydrating）時不動，免得清單還沒載完就把原本的值洗掉。
let employeeFormHydrating = false

watch(
  () => employeeForm.value.organization,
  organization => {
    if (employeeFormHydrating) return
    const currentDepartment = employeeForm.value.department
    if (!currentDepartment) return
    if (!organization) {
      employeeForm.value.department = ''
      return
    }
    // 清單裡找不到的部門（舊資料、清單還沒載入）不動，只處理確定屬於別的機構的
    const department = departmentList.value.find(item => sameId(item._id, currentDepartment))
    if (department && !sameId(department.organization, organization)) {
      employeeForm.value.department = ''
    }
  }
)

watch(
  () => employeeForm.value.department,
  (dept, prevDept) => {
    if (employeeFormHydrating || sameId(dept, prevDept)) return
    const currentSubDepartment = employeeForm.value.subDepartment
    if (!currentSubDepartment) return
    const stillValid = Boolean(dept) && subDepartmentList.value.some(
      sub => sameId(resolveSubDepartmentId(sub), currentSubDepartment) && sameId(sub.department, dept)
    )
    if (!stillValid) employeeForm.value.subDepartment = ''
  }
)

watch(
  () => employeeForm.value.salaryItems,
  value => {
    const rawArray = ensureArrayValue(value)
    const current = rawArray.map(toNormalizedOptionValue)
    const filtered = filterValidSalaryItems(current)
    if (!areArraysShallowEqual(filtered, current)) {
      employeeForm.value.salaryItems = filtered
      syncSalaryItemAmounts(filtered)
    } else if (!areArraysShallowEqual(current, rawArray)) {
      employeeForm.value.salaryItems = current
      syncSalaryItemAmounts(current)
    } else {
      syncSalaryItemAmounts(filtered)
    }
  },
  { deep: true }
)

watch(
  () => salaryItemOptions.value,
  () => {
    const rawArray = ensureArrayValue(employeeForm.value.salaryItems)
    const current = rawArray.map(toNormalizedOptionValue)
    const filtered = filterValidSalaryItems(current)
    if (!areArraysShallowEqual(filtered, current)) {
      employeeForm.value.salaryItems = filtered
      syncSalaryItemAmounts(filtered)
    } else if (!areArraysShallowEqual(current, rawArray)) {
      employeeForm.value.salaryItems = current
      syncSalaryItemAmounts(current)
    } else {
      syncSalaryItemAmounts(filtered)
    }
  },
  { deep: true }
)

/* 事件 --------------------------------------------------------------------- */
function onGraduationStatusClear() {
  employeeForm.value.graduationStatus = ''
}

function openBulkImportDialog() {
  bulkImportFieldGuideVisible.value = false
  bulkImportDialogVisible.value = true
}

async function requestBulkImportDialogClose({ resetMappings = true, done } = {}) {
  if (hasBulkImportProgress.value) {
    try {
      await ElMessageBox.confirm(
        '關閉後將清除目前的匯入檔案、預覽與對應設定，確定要離開？',
        '確認關閉匯入',
        {
          type: 'warning',
          confirmButtonText: '確認關閉',
          cancelButtonText: '繼續編輯'
        }
      )
    } catch (error) {
      return false
    }
  }

  bulkImportDialogCloseOptions.value = {
    resetMappings,
    resetReferenceData: true,
    resetResolvedReferences: true
  }

  if (typeof done === 'function') {
    done()
  } else {
    bulkImportDialogVisible.value = false
  }

  return true
}

async function handleBulkImportDialogCancel() {
  await requestBulkImportDialogClose()
}

async function handleBulkImportDialogBeforeClose(done) {
  // 匯入進行中不能關（關掉就看不到結果）；已經匯入完成就直接關，不必再問一次
  if (bulkImportLoading.value) return
  if (bulkImportDone.value) {
    finishBulkImport(done)
    return
  }
  await requestBulkImportDialogClose({ done })
}

// 匯入完成後按「完成」：資料已經寫入，沒有東西會遺失，直接關閉並清空
function finishBulkImport(done) {
  bulkImportDialogCloseOptions.value = {
    resetMappings: true,
    resetReferenceData: true,
    resetResolvedReferences: true
  }
  if (typeof done === 'function') done()
  else bulkImportDialogVisible.value = false
}

// 匯入完成後接著匯入另一份檔案：清空檔案與結果，回到選檔的步驟
function restartBulkImport() {
  resetBulkImportState({ resetMappings: true })
}

function resetBulkImportState({
  resetMappings = true,
  resetFile = true,
  resetPreview = true,
  resetErrors = true,
  resetUploadList = true,
  resetReferenceDialogs = true,
  resetReferenceData = true,
  resetResolvedReferences = resetMappings,
  resetOptions = resetMappings,
  referenceKeys
} = {}) {
  bulkImportLoading.value = false

  if (resetFile) {
    bulkImportFile.value = null
    bulkImportFileHeaders.value = []
  }
  if (resetUploadList) {
    bulkImportUploadFileList.value = []
  }
  if (resetPreview) {
    bulkImportPreview.value = []
  }
  if (resetErrors) {
    bulkImportErrors.value = []
    bulkImportWarnings.value = []
    bulkImportErrorMessage.value = ''
    bulkImportFileInvalid.value = false
  }
  // 換檔、移除檔案、關閉視窗都代表「這一份」的匯入結束了
  if (resetFile || resetPreview) {
    bulkImportDone.value = false
    bulkImportResult.value = { created: null, updated: null, usedDefaultPassword: false }
  }
  if (resetReferenceDialogs) {
    referenceMappingDialogVisible.value = false
    referenceMappingDialogMessage.value = ''
    referenceMappingSubmitting.value = false
  }

  if (resetReferenceData) {
    const targetKeys = Array.isArray(referenceKeys)
      ? referenceKeys
      : resetMappings
        ? REFERENCE_MAPPING_DEFAULT_KEYS
        : referenceMappingKeys.value
    updateReferenceMappingKeys(targetKeys, {
      resetPending: true,
      resetOptions: true,
      resetSelections: true,
      resetResolved: resetResolvedReferences
    })
  }

  if (resetMappings) {
    Object.keys(bulkImportForm.columnMappings).forEach(key => {
      if (!(key in DEFAULT_BULK_IMPORT_COLUMN_MAPPINGS)) {
        delete bulkImportForm.columnMappings[key]
      }
    })
    Object.entries(DEFAULT_BULK_IMPORT_COLUMN_MAPPINGS).forEach(([key, header]) => {
      bulkImportForm.columnMappings[key] = header
    })
  }

  if (resetOptions) {
    bulkImportForm.options.defaultRole = defaultBulkImportRole
    bulkImportForm.options.resetPassword = ''
    bulkImportForm.options.sendWelcomeEmail = false
    bulkImportForm.options.updateExisting = false
  }
}



function normalizeReferenceKeyClient(value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim().toLowerCase()
  if (typeof value === 'number') return String(value).trim().toLowerCase()
  return String(value).trim().toLowerCase()
}

function ensureNormalizedList(list = []) {
  const seen = new Set()
  const result = []
  list.forEach(item => {
    const normalized = normalizeReferenceKeyClient(item)
    if (!normalized || seen.has(normalized)) return
    seen.add(normalized)
    result.push(normalized)
  })
  return result
}

function buildReferenceSubmissionPayload() {
  const valueMappingsPayload = {}
  const ignorePayload = {}
  const keySet = new Set([
    ...referenceMappingKeys.value,
    ...Object.keys(resolvedReferenceValueMappings),
    ...Object.keys(resolvedReferenceIgnores)
  ])
  keySet.forEach(key => {
    ensureReferenceMappingContainers(key)
    valueMappingsPayload[key] = {}
    Object.entries(resolvedReferenceValueMappings[key] || {}).forEach(([normalized, target]) => {
      if (typeof target === 'string' && target.trim()) {
        valueMappingsPayload[key][normalized] = target
      }
    })
    ignorePayload[key] = ensureNormalizedList(resolvedReferenceIgnores[key])
  })
  return { valueMappingsPayload, ignorePayload }
}

function getReferenceEntryKey(entry) {
  if (!entry) return ''
  if (entry.normalizedValue) return entry.normalizedValue
  return normalizeReferenceKeyClient(entry.value)
}

function isObjectIdLike(text = '') {
  const normalized = String(text).trim()
  return /^[a-fA-F0-9]{24}$/.test(normalized) || /^object_[a-fA-F0-9]{24}$/.test(normalized)
}

function buildReferenceOptionLabel(type, option) {
  if (!option || typeof option !== 'object') return ''
  if (type === 'organization') {
    const parts = [option.name, option.unitName, option.orgCode, option.systemCode].filter(Boolean)
    if (parts.length) return parts.join(' / ')
  }
  if (type === 'department') {
    const orgParts = [option.organizationName, option.organizationCode, option.organizationUnitName]
      .map(text => (text == null ? '' : String(text).trim()))
      .filter(Boolean)
    const deptParts = [option.name, option.code].filter(Boolean)
    const segments = []
    if (orgParts.length) segments.push(orgParts.join('｜'))
    if (deptParts.length) segments.push(deptParts.join('｜'))
    if (!segments.length && option.organization) segments.push(String(option.organization))
    if (segments.length) return segments.join(' / ')
  }
  if (type === 'subDepartment') {
    const orgParts = [option.organizationName, option.organizationCode, option.organizationUnitName]
      .map(text => (text == null ? '' : String(text).trim()))
      .filter(Boolean)
    const deptParts = [option.departmentName, option.departmentCode]
      .map(text => (text == null ? '' : String(text).trim()))
      .filter(Boolean)
    const subParts = [option.name, option.code].filter(Boolean)
    const segments = []
    if (orgParts.length) segments.push(orgParts.join('｜'))
    if (deptParts.length) segments.push(deptParts.join('｜'))
    if (subParts.length) segments.push(subParts.join('｜'))
    if (!segments.length && option.department) segments.push(String(option.department))
    if (segments.length) return segments.join(' / ')
  }
  const candidates = [option.label, option.name, option.title, option.code, option.value, option.id]
    .map(x => (x == null ? '' : String(x).trim()))
    .filter(Boolean)
  const fallback = candidates.find(t => t) || ''
  if (!fallback) return ''
  if (isObjectIdLike(fallback)) {
    const hasMeaningfulLabel = [option.label, option.name, option.title, option.code, option.value]
      .map(x => (x == null ? '' : String(x).trim()))
      .some(text => text && !isObjectIdLike(text))
    if (!hasMeaningfulLabel) return '（缺少可辨識的標籤）'
  }
  return fallback
}


function _normKey(s = '') {
  return String(s).normalize('NFKC').replace(/^\uFEFF/, '').trim().toLowerCase()
}
function _candidateKeys(option, fields) {
  const out = new Set()
  fields.forEach(f => {
    const v = option?.[f]
    if (v != null && String(v).trim() !== '') out.add(_normKey(v))
  })
  return out
}

// 建立 options 索引（name / code / id / unitName 等都試）
function _buildIndex(list = [], fields = ['name', 'code', 'id', 'orgCode', 'unitName', 'systemCode']) {
  const idx = new Map()
    ; (list || []).forEach(opt => {
      _candidateKeys(opt, fields).forEach(k => {
        if (k && !idx.has(k)) idx.set(k, opt)
      })
    })
  return idx
}

// 取得現有資料清單做為 options（若後端缺 options）
function _getFallbackOptions(key) {
  const orgMap = new Map((orgList.value || []).map(o => {
    const id = o?._id ?? o?.id
    const key = id == null ? '' : String(id)
    return [key, o]
  }))
  const deptMap = new Map((departmentList.value || []).map(d => {
    const id = d?._id ?? d?.id
    const key = id == null ? '' : String(id)
    return [key, { ...d, organization: d?.organization ?? '' }]
  }))
  if (key === 'organization') {
    return (orgList.value || []).map(o => ({
      id: o._id ?? o.id ?? '',
      name: o.name ?? '',
      orgCode: o.orgCode ?? o.code ?? '',
      unitName: o.unitName ?? ''
    }))
  }
  if (key === 'department') {
    return (departmentList.value || []).map(d => ({
      id: d._id ?? d.id ?? '',
      name: d.name ?? '',
      code: d.code ?? '',
      organization: d.organization ?? '',
      organizationName: orgMap.get(String(d.organization ?? ''))?.name ?? '',
      organizationUnitName: orgMap.get(String(d.organization ?? ''))?.unitName ?? '',
      organizationCode: orgMap.get(String(d.organization ?? ''))?.orgCode ?? ''
    }))
  }
  if (key === 'subDepartment') {
    return (subDepartmentList.value || []).map(s => ({
      id: s._id ?? s.id ?? '',
      name: s.name ?? '',
      code: s.code ?? '',
      department: s.department ?? '',
      departmentName: deptMap.get(String(s.department ?? ''))?.name ?? '',
      departmentCode: deptMap.get(String(s.department ?? ''))?.code ?? '',
      organization: deptMap.get(String(s.department ?? ''))?.organization ?? s.organization ?? '',
      organizationName: (() => {
        const dept = deptMap.get(String(s.department ?? ''))
        const orgId = dept?.organization ?? s.organization ?? ''
        return orgMap.get(String(orgId))?.name ?? ''
      })(),
      organizationUnitName: (() => {
        const dept = deptMap.get(String(s.department ?? ''))
        const orgId = dept?.organization ?? s.organization ?? ''
        return orgMap.get(String(orgId))?.unitName ?? ''
      })(),
      organizationCode: (() => {
        const dept = deptMap.get(String(s.department ?? ''))
        const orgId = dept?.organization ?? s.organization ?? ''
        return orgMap.get(String(orgId))?.orgCode ?? ''
      })()
    }))
  }
  return []
}

/**
 * 自動匹配 missingReferences：
 * - organization：用 name / orgCode / id 對「總公司」「台北院區」等
 * - department：用 code / name / id 對「HR001」等
 * - subDepartment：用 code / name / id
 * 成功的會直接寫進 resolvedReferenceValueMappings，失敗的留給互動視窗。
 * 回傳 { unresolved, keysUsed }
 */
function autoResolveMissingReferences(missingRefs = {}) {
  const keys = Object.keys(missingRefs || {})
  const unresolved = {}

  keys.forEach(key => {
    const block = missingRefs[key] || {}
    const values = Array.isArray(block.values) ? block.values : []
    const options = (Array.isArray(block.options) && block.options.length)
      ? block.options
      : _getFallbackOptions(key)

    // 依不同類型設計索引欄位優先順序
    let fields = ['id', 'code', 'name']
    if (key === 'organization') fields = ['id', 'orgCode', 'name', 'unitName', 'systemCode']
    const idx = _buildIndex(options, fields)

    values.forEach(entry => {
      const raw = entry?.value ?? ''
      const norm = entry?.normalizedValue || _normKey(raw)
      if (!norm) return
      const hit = idx.get(norm)
        || idx.get(_normKey(String(raw))) // 再試一次
      if (hit?.id) {
        // 直接記到 resolved
        ensureReferenceMappingContainers(key)
        if (!resolvedReferenceValueMappings[key]) resolvedReferenceValueMappings[key] = {}
        resolvedReferenceValueMappings[key][norm] = String(hit.id)
        // 同時確保 ignore 清掉
        resolvedReferenceIgnores[key] = (resolvedReferenceIgnores[key] || []).filter(v => v !== norm)
      } else {
        // 留待互動
        if (!unresolved[key]) unresolved[key] = { values: [], options }
        unresolved[key].values.push(entry)
      }
    })
    // 若該 key 都解完，unresolved 無需保留
    if (unresolved[key] && unresolved[key].values.length === 0) delete unresolved[key]
  })

  return { unresolved, keysUsed: keys }
}


// 把後端回傳的 missingReferences 任意鍵名整理並保留未知類型
function normalizeMissingRefPayload(raw = {}) {
  const normalized = {}
  const keySet = new Set(REFERENCE_MAPPING_DEFAULT_KEYS)

  function normalizeBlock(block = {}) {
    const valueSource = Array.isArray(block?.values)
      ? block.values
      : Array.isArray(block) ? block : []
    const normValues = valueSource
      .map((item) => {
        if (item && typeof item === 'object') {
          const baseValue =
            item.value ?? item.name ?? item.label ?? item.code ?? item.id ?? item
          const rows = Array.isArray(item.rows) ? item.rows : []
          const normalizedValue = normalizeReferenceKeyClient(baseValue)
          return {
            ...item,
            value: baseValue,
            rows,
            normalizedValue
          }
        }
        const baseValue = item ?? ''
        return {
          value: baseValue,
          rows: [],
          normalizedValue: normalizeReferenceKeyClient(baseValue)
        }
      })
      .filter(entry => entry.value != null && String(entry.value).trim() !== '')

    const optionSource = Array.isArray(block?.options) ? block.options : []
    const normOptions = optionSource
      .map((option, index) => {
        // 物件型 options：優先用 _id / id / value / code / key / name / label
        if (option && typeof option === 'object') {
          const candidate =
            option._id ??
            option.id ??
            option.value ??
            option.code ??
            option.key ??
            option.name ??
            option.label ??
            ''
          const id = String(candidate || `option-${index}`)
          const hasMeaningfulLabel = ['label', 'name', 'title', 'code']
            .map(field => (option?.[field] == null ? '' : String(option?.[field]).trim()))
            .some(text => text)
          const idText = id.trim()
          const label = hasMeaningfulLabel
            ? (option.label ?? option.name ?? option.title ?? option.code ?? '')
            : isObjectIdLike(idText)
              ? '（缺少可辨識的標籤）'
              : (option.label ?? '')

          return {
            ...option,
            id,
            label: label || idText || `option-${index}`,
            name: option.name ?? label ?? idText ?? `option-${index}`
          }
        }

        // 字串型 options：直接當成文字 & id
        const text = option == null ? '' : String(option)
        const id = text.trim() ? text : `option-${index}`
        return {
          id,
          label: text.trim() || id,
          name: text.trim() || id
        }
      })
      .filter(option => {
        const hasLabel = ['label', 'name', 'title', 'code']
          .map(field => (option?.[field] == null ? '' : String(option?.[field]).trim()))
          .some(text => text)
        if (hasLabel) return true
        const idText = option?.id == null ? '' : String(option.id).trim()
        return Boolean(idText)
      })

    return { values: normValues, options: normOptions }
  }

  Object.entries(raw || {}).forEach(([rawKey, block]) => {
    if (rawKey == null) return
    const keyText = String(rawKey).trim()
    if (!keyText) return
    const canonical = REFERENCE_MAPPING_ALIAS_LOOKUP[keyText.toLowerCase()] || keyText
    keySet.add(canonical)
    normalized[canonical] = normalizeBlock(block)
  })

  keySet.forEach(key => {
    if (!normalized[key]) {
      normalized[key] = { values: [], options: [] }
    }
  })

  return { normalized, keys: Array.from(keySet) }
}


// 從目前待匯入的「映射後列」掃描未知的 org/department/subDepartment
function buildClientMissingRefs(mappedRows = []) {
  const knownOrg = new Set((orgList.value || []).map(o => (o._id ?? o.id ?? o.name ?? o).toString().trim().toLowerCase()))
  const knownDept = new Set((departmentList.value || []).map(d => (d.code ?? d._id ?? d.id ?? d.name ?? d).toString().trim().toLowerCase()))
  const knownSub = new Set((subDepartmentList.value || []).map(s => (s.code ?? s._id ?? s.id ?? s.name ?? s).toString().trim().toLowerCase()))

  const miss = {
    organization: new Map(),   // normalizedValue -> { value, rows:Set }
    department: new Map(),
    subDepartment: new Map()
  }

  mappedRows.forEach((row, idx) => {
    const rowNo = idx + 3; // 你的 CSV 是第3列開始才是資料
    const orgVal = row.organization ?? ''
    const deptVal = row.department ?? ''
    const subVal = row.subDepartment ?? ''

    if (orgVal) {
      const norm = normalizeReferenceKeyClient(orgVal)
      if (norm && !knownOrg.has(norm)) {
        if (!miss.organization.has(norm)) miss.organization.set(norm, { value: orgVal, rows: new Set() })
        miss.organization.get(norm).rows.add(rowNo)
      }
    }
    if (deptVal) {
      const norm = normalizeReferenceKeyClient(deptVal)
      if (norm && !knownDept.has(norm)) {
        if (!miss.department.has(norm)) miss.department.set(norm, { value: deptVal, rows: new Set() })
        miss.department.get(norm).rows.add(rowNo)
      }
    }
    if (subVal) {
      const norm = normalizeReferenceKeyClient(subVal)
      if (norm && !knownSub.has(norm)) {
        if (!miss.subDepartment.has(norm)) miss.subDepartment.set(norm, { value: subVal, rows: new Set() })
        miss.subDepartment.get(norm).rows.add(rowNo)
      }
    }
  })

  const toValueArray = (m) => Array.from(m.values()).map(v => ({
    value: v.value,
    rows: Array.from(v.rows),
    normalizedValue: normalizeReferenceKeyClient(v.value)
  }))

  // 用現有列表做 options
  const orgOptions = (orgList.value || []).map(o => ({
    id: o._id ?? o.id ?? '',
    name: o.name ?? '',
    orgCode: o.orgCode ?? o.code ?? '',
    unitName: o.unitName ?? ''
  }))
  const deptOptions = (departmentList.value || []).map(d => ({
    id: d._id ?? d.id ?? '',
    name: d.name ?? '',
    code: d.code ?? '',
    organization: d.organization ?? ''
  }))
  const subOptions = (subDepartmentList.value || []).map(s => ({
    id: s._id ?? s.id ?? '',
    name: s.name ?? '',
    code: s.code ?? '',
    department: s.department ?? ''
  }))

  return {
    organization: { values: toValueArray(miss.organization), options: orgOptions },
    department: { values: toValueArray(miss.department), options: deptOptions },
    subDepartment: { values: toValueArray(miss.subDepartment), options: subOptions }
  }
}

function getRefSel(type, k) {
  ensureReferenceMappingContainers(type)
  if (!referenceMappingSelections[type][k]) {
    // 預設是「指定既有資料」，但 target 先留空
    referenceMappingSelections[type][k] = { mode: 'map', targetId: '' }
  }
  return referenceMappingSelections[type][k]
}





function openReferenceMappingDialog(missingReferences = {}, message = '', keys = []) {
  referenceMappingDialogMessage.value = message || '部分欄位需要對應既有的組織/部門資料'
  referenceMappingSubmitting.value = false

  // 來源 keys：優先用呼叫端傳入；否則用物件的實際鍵；最後回到預設三鍵
  const dynamicKeys = (Array.isArray(keys) && keys.length ? keys : Object.keys(missingReferences || {}))
    .filter(k => typeof k === 'string' && k.trim() !== '')
  const finalKeys = dynamicKeys.length ? dynamicKeys : [...REFERENCE_MAPPING_DEFAULT_KEYS]

  // 先建立容器，再填資料；避免在對話框初次 render 前出現未初始化的取值
  updateReferenceMappingKeys(finalKeys, {
    resetPending: true,
    resetOptions: true,
    resetSelections: true
  })

  // 保底選項（後端沒給 options 時使用）
  const fallbackOptions = {
    organization: _getFallbackOptions('organization'),
    department: _getFallbackOptions('department'),
    subDepartment: _getFallbackOptions('subDepartment')
  }

  // ✅ 永遠先取 block，再讀 values/options
  referenceMappingKeys.value.forEach((key) => {
    const block = (missingReferences && typeof missingReferences === 'object') ? missingReferences[key] : undefined
    const values = Array.isArray(block?.values) ? block.values : []
    const optionsRaw = Array.isArray(block?.options) ? block.options : []
    const options = optionsRaw.length ? optionsRaw : (fallbackOptions[key] || [])

    ensureReferenceMappingContainers(key)
    referenceMappingPending[key] = values.map(item => ({ ...item }))   // copy
    referenceMappingOptions[key] = options.map(item => ({ ...item }))   // copy
    referenceMappingSelections[key] = {}

    values.forEach(entry => {
      const nk = getReferenceEntryKey(entry)
      const sel = getRefSel(key, nk) // 保證 selection 物件存在
      const existingTarget = resolvedReferenceValueMappings[key]?.[nk] || ''
      const existingIgnore = resolvedReferenceIgnores[key]?.includes(nk)
      if (existingIgnore) {
        sel.mode = 'ignore'
        sel.targetId = ''
      } else if (existingTarget) {
        sel.mode = 'map'
        sel.targetId = existingTarget
      } else {
        sel.mode = 'map'
        sel.targetId = ''
      }
    })
  })

  // 最後才打開對話框（避免初次 render 碰到未就緒資料）
  referenceMappingDialogVisible.value = true
}



async function submitBulkImport({ triggeredByMapping = false, autoResolved = false } = {}) {
  // 匯入進行中再按一次不重複送出（參照對應完成後的重送是同一次匯入的延續，不算重複）
  if (bulkImportLoading.value && !triggeredByMapping) return
  if (!bulkImportFile.value) {
    const tip = triggeredByMapping
      ? '原始檔案已重置，請重新選擇匯入檔案後再試'
      : '請先選擇要匯入的檔案'
    ElMessage.warning(tip)
    return
  }
  if (!isBulkImportReady.value) {
    ElMessage.warning('請確認必要欄位對應是否完整')
    return
  }
  if (bulkImportDone.value) {
    ElMessage.warning('這份檔案已經匯入完成；要再匯入請先選擇其他檔案')
    return
  }
  if (bulkImportFileInvalid.value) {
    ElMessage.warning('檔案裡有必填欄位沒有填，請修正檔案後重新選擇')
    return
  }
  bulkImportLoading.value = true
  bulkImportWarnings.value = []
  bulkImportErrorMessage.value = ''
  try {
    const formData = new FormData()
    formData.append('file', bulkImportFile.value)
    formData.append('mappings', JSON.stringify(buildBulkImportMappingsForSubmit()))
    formData.append('options', JSON.stringify(bulkImportForm.options))
    const { valueMappingsPayload, ignorePayload } = buildReferenceSubmissionPayload()
    formData.append('valueMappings', JSON.stringify(valueMappingsPayload))
    formData.append('ignore', JSON.stringify(ignorePayload))

    const res = await importEmployeesBulk(formData)
    let payload = {}
    try {
      payload = await res.json()
    } catch (error) {
      payload = {}
    }

    if (res.status === 409) {

      // 1) 正規化後端 payload
      const { normalized, keys: normalizedKeys } = normalizeMissingRefPayload(payload?.missingReferences || {})
      let finalRefs = normalized
      let finalKeys = normalizedKeys.length ? normalizedKeys : [...REFERENCE_MAPPING_DEFAULT_KEYS]

      // 2) 若後端沒給 values，就用檔案自行掃描未知值
      const allEmpty = finalKeys.every(key => !finalRefs[key]?.values?.length)
      if (allEmpty) {
        try {
          const rowObjects = await parseFileToRowObjects(bulkImportFile.value)
          const mappedRows = rowObjects.map(r => mapRowToFormShape(r, bulkImportForm.columnMappings))
          finalRefs = buildClientMissingRefs(mappedRows)
          finalKeys = Array.from(new Set([...finalKeys, ...Object.keys(finalRefs || {})]))
        } catch (e) {
          console.warn('client-side missing refs build failed:', e)
        }
      }

      // 3) 自動匹配可解決的
      const { unresolved, keysUsed } = autoResolveMissingReferences(finalRefs)
      const keysForDialog = (keysUsed && keysUsed.length) ? keysUsed : finalKeys

      // 若都解完 → 自動重送；否則開對應視窗處理剩下的
      const stillMissing = Object.values(unresolved).some(b => (b?.values?.length || 0) > 0)
      bulkImportErrors.value = Array.isArray(payload?.errors) ? payload.errors : []

      if (!stillMissing && !autoResolved) {
        // 全部解決：直接重送（不彈窗）。只自動重送一次：伺服器若還是回報對不到，就停下來讓使用者處理，不能一直重送
        await submitBulkImport({ triggeredByMapping: true, autoResolved: true })
      } else if (!stillMissing) {
        throw new Error(payload?.message || '匯入資料存在未對應的組織或部門資訊，請確認檔案內容後再試')
      } else {
        openReferenceMappingDialog(unresolved, payload?.message, keysForDialog)
        ElMessage.warning(payload?.message || '匯入資料存在未對應的組織或部門資訊，請完成對應後重新提交')
      }
      return
    }




    if (!res.ok) {
      bulkImportErrors.value = Array.isArray(payload?.errors) && payload.errors.length
        ? payload.errors
        // 檔案缺少必填欄位（missingColumns：{ key, header, label }）時寫出是哪幾欄、檔案第 1 列要有什麼
        : (Array.isArray(payload?.missingColumns) ? payload.missingColumns : [])
          .filter(Boolean)
          .map(column => `找不到必填欄位「${column.label || column.key}」（檔案第 1 列要有「${column.header}」）`)
      const rowInfo = typeof payload?.rowNumber === 'number'
        ? `（停在第 ${payload.rowNumber} 列）`
        : ''
      const baseMessage = payload?.message || payload?.error || '批量匯入失敗，請稍後再試'
      const message = rowInfo && !baseMessage.includes(rowInfo)
        ? `${baseMessage}${rowInfo}`
        : baseMessage
      throw new Error(message)
    }

    const serverPreview = Array.isArray(payload?.preview) ? payload.preview : null
    if (Array.isArray(serverPreview) && serverPreview.length) {
      bulkImportPreview.value = serverPreview
    }
    bulkImportErrors.value = Array.isArray(payload?.errors) ? payload.errors : []
    bulkImportWarnings.value = Array.isArray(payload?.warnings) ? payload.warnings : []

    const importSummary = Number.isFinite(payload?.updatedCount)
      ? `新增 ${payload.createdCount ?? 0} 筆、更新 ${payload.updatedCount} 筆`
      : ''
    if (bulkImportErrors.value.length) {
      ElMessage.warning('匯入完成，但有部分資料需要檢查')
    } else {
      ElMessage.success(importSummary ? `匯入成功：${importSummary}` : '匯入成功')
    }
    // 資料已經寫入：畫面改顯示結果，同一份檔案不能再送一次
    bulkImportResult.value = {
      created: Number.isFinite(payload?.createdCount) ? payload.createdCount : null,
      updated: Number.isFinite(payload?.updatedCount) ? payload.updatedCount : null,
      usedDefaultPassword: Boolean(String(bulkImportForm.options.resetPassword ?? '').trim())
    }
    bulkImportDone.value = true

    await fetchEmployees({ refreshStats: true })
    if (!bulkImportErrors.value.length) {
      referenceMappingDialogVisible.value = false
      referenceMappingDialogMessage.value = ''
    }
  } catch (error) {
    const message = error?.message || '批量匯入失敗，請稍後再試'
    bulkImportErrorMessage.value = message
    ElMessage.error(message)
  } finally {
    bulkImportLoading.value = false
  }
}

async function confirmReferenceMappings() {
  if (!bulkImportFile.value) {
    ElMessage.warning('原始檔案已重置，請重新選擇匯入檔案後再試')
    referenceMappingDialogVisible.value = false
    return
  }

  const keys = Array.from(new Set([
    ...referenceMappingKeys.value,
    ...Object.keys(referenceMappingPending)
  ]))
  const unresolved = []
  keys.forEach(key => {
    referenceMappingPending[key].forEach(entry => {
      const normalized = getReferenceEntryKey(entry)
      const selection = referenceMappingSelections[key][normalized]
      if (!selection || (selection.mode === 'map' && !selection.targetId)) {
        unresolved.push(entry.value || normalized)
      }
    })
  })

  if (unresolved.length) {
    ElMessage.warning('請為所有未對應的項目選擇既有資料或設定忽略')
    return
  }

  keys.forEach(key => {
    referenceMappingPending[key].forEach(entry => {
      const normalized = getReferenceEntryKey(entry)
      const selection = referenceMappingSelections[key][normalized]
      if (!selection) return
      if (selection.mode === 'ignore') {
        delete resolvedReferenceValueMappings[key][normalized]
        resolvedReferenceIgnores[key] = ensureNormalizedList([
          ...resolvedReferenceIgnores[key],
          normalized
        ])
      } else if (selection.mode === 'map' && selection.targetId) {
        resolvedReferenceValueMappings[key][normalized] = selection.targetId
        resolvedReferenceIgnores[key] = resolvedReferenceIgnores[key].filter(item => item !== normalized)
      }
    })
  })

  referenceMappingSubmitting.value = true
  try {
    await submitBulkImport({ triggeredByMapping: true })
  } finally {
    referenceMappingSubmitting.value = false
  }
}

/* 特休「已使用時數」會在簽核核准時由系統扣減（並記下已套用的簽核單）。
   編輯視窗開著的時候才核准的扣減，不能被視窗裡的舊數字蓋回去：
   打開視窗時記下當下的值，儲存時沒被管理員改過就不送，改過才送，並附上打開時的值讓伺服器只套用差額。 */
function snapshotAnnualLeave(annualLeave) {
  const source = annualLeave && typeof annualLeave === 'object' ? annualLeave : {}
  return {
    usedHours: toNumberOrNull(source.usedHours) ?? 0,
    appliedApprovalRequestIds: Array.isArray(source.appliedApprovalRequestIds)
      ? source.appliedApprovalRequestIds.map(id => String(id))
      : []
  }
}

// 特休以小時儲存。舊的天數欄位、伺服器換算出來的剩餘時數／天數都不送回去：
// 伺服器會把送來的天數乘 8 當成時數，舊欄位留在內容裡會把已使用時數蓋成舊值
const ANNUAL_LEAVE_READ_ONLY_FIELDS = ['totalDays', 'usedDays', 'remainingHours', 'remainingDays', 'unitSource', 'legacyTotalDays', 'overtimeCompRemainingHours']

function buildAnnualLeaveForUpdate(annualLeave, snapshot) {
  const result = { ...(annualLeave && typeof annualLeave === 'object' ? annualLeave : {}) }
  ANNUAL_LEAVE_READ_ONLY_FIELDS.forEach(key => delete result[key])
  delete result.usedHoursBase
  const usedHours = toNumberOrNull(result.usedHours) ?? 0
  if (usedHours === snapshot.usedHours) {
    delete result.usedHours
  } else {
    result.usedHours = usedHours
    result.usedHoursBase = snapshot.usedHours
  }

  const applied = Array.isArray(result.appliedApprovalRequestIds)
    ? result.appliedApprovalRequestIds.map(id => String(id))
    : []
  if (JSON.stringify(applied) === JSON.stringify(snapshot.appliedApprovalRequestIds)) {
    delete result.appliedApprovalRequestIds
  }
  return result
}

// 連按兩次「編輯」、或點了列又點按鈕時，只處理最後一次；前一次載入回來的資料不能蓋掉後開的那一位
let employeeDialogOpenGeneration = 0

// 勞保級距表（試算勞保費自付額用）：打開員工視窗時讀一次；沒有薪資權限或讀取失敗就不顯示試算
const laborInsuranceRates = ref([])
let laborInsuranceRatesRequested = false
async function loadLaborInsuranceRates() {
  if (laborInsuranceRatesRequested) return
  laborInsuranceRatesRequested = true
  try {
    const res = await apiFetch('/api/payroll/insurance/rates', {}, { autoRedirect: false })
    if (!res?.ok) return
    const data = await res.json().catch(() => null)
    laborInsuranceRates.value = Array.isArray(data) ? data : []
  } catch {
    // 讀不到就只顯示「空白＝自動計算」
  }
}

// 試算：與薪資計算相同的規則（勞保投保薪資，沒填時月薪的人用月薪），找大於等於它的最小級距，超過最高級取最高級
const laborInsuranceFeeEstimate = computed(() => {
  const rates = laborInsuranceRates.value.filter(rate => Number(rate?.insuredSalary) > 0)
  if (!rates.length) return null
  const form = employeeForm.value || {}
  const insured = Number(form.laborInsuredSalary)
  const monthly = form.salaryType === '月薪' ? Number(form.salaryAmount) : 0
  const target = insured > 0 ? insured : (monthly > 0 ? monthly : 0)
  if (!target) return null
  let match = null
  let top = null
  for (const rate of rates) {
    if (!top || Number(rate.insuredSalary) > Number(top.insuredSalary)) top = rate
    if (Number(rate.insuredSalary) >= target && (!match || Number(rate.insuredSalary) < Number(match.insuredSalary))) match = rate
  }
  const fee = Number((match ?? top)?.workerFee)
  return Number.isFinite(fee) ? Math.round(fee) : null
})

function applyLaborInsuranceFeeEstimate() {
  if (laborInsuranceFeeEstimate.value == null) return
  employeeForm.value.monthlySalaryAdjustments.laborInsuranceFee = laborInsuranceFeeEstimate.value
}

async function openEmployeeDialog(employeeId = null) {
  loadLaborInsuranceRates()
  const generation = ++employeeDialogOpenGeneration
  autoOvertimeCalcTouched.value = false
  ensureDictionaryFallbacks()
  employeeFormHydrating = true
  try {
    await loadEmployeeIntoDialog(employeeId, generation)
  } finally {
    if (generation === employeeDialogOpenGeneration) {
      employeeFormHydrating = false
      employeeDialogLoading.value = false
    }
  }
}

async function loadEmployeeIntoDialog(employeeId, generation) {
  const isStale = () => generation !== employeeDialogOpenGeneration
  if (employeeId !== null) {
    const index = employeeList.value.findIndex(e => e._id === employeeId)
    if (index === -1) {
      ElMessage.error('找不到該員工資料')
      return
    }
    employeeDialogLoading.value = true
    let detailResponse
    try {
      // 部門與小單位清單順便重新載入：表單的連動（換部門清小單位）要用最新的清單判斷
      ;[detailResponse] = await Promise.all([
        apiFetch(`/api/employees/${encodeURIComponent(employeeId)}`),
        fetchDepartments().catch(() => {}),
        fetchSubDepartments().catch(() => {})
      ])
    } catch (error) {
      console.warn('載入員工完整資料失敗', error)
      if (!isStale()) ElMessage.error('無法載入員工完整資料')
      return
    }
    if (isStale()) return
    if (handle401(detailResponse)) return
    if (!detailResponse.ok) {
      ElMessage.error(detailResponse.status === 404 ? '找不到該員工資料，可能已被刪除，請重新整理後再試' : '無法載入員工完整資料')
      return
    }
    const detail = await detailResponse.json()
    if (isStale()) return
    // 先記下這位員工原本就有、字典已經沒有的薪資項目，下面整理資料時才不會把它們濾掉
    rememberPreservedSalaryItems(detail?.salaryItems)
    const emp = normalizeEmployeeRecord(detail)
    editEmployeeIndex = index
    isEditingEmployee.value = true
    editEmployeeId = emp._id || ''
    editingEmployeeId.value = editEmployeeId
    currentSupervisorInfo.value = emp.supervisorInfo ?? null
    employeeAccessSnapshot = { role: emp.role, status: emp.employmentStatus }
    // 以 emptyEmployee 為基底，可避免漏欄位
    employeeForm.value = { ...structuredClone(emptyEmployee), ...emp, password: '', photoList: [] }
    annualLeaveSnapshot = snapshotAnnualLeave(employeeForm.value.annualLeave)
    delete employeeForm.value.supervisorInfo
    employeeForm.value.title = extractOptionValue(employeeForm.value.title)
    employeeForm.value.practiceTitle = extractOptionValue(employeeForm.value.practiceTitle)
    employeeForm.value.languages = toOptionValueArray(employeeForm.value.languages)
    employeeForm.value.disabilityLevel = extractOptionValue(employeeForm.value.disabilityLevel)
    employeeForm.value.permissionGrade = normalizePermissionGrade(employeeForm.value.permissionGrade)
    employeeForm.value.signRole = normalizeSignRole(employeeForm.value.signRole)
    employeeForm.value.signLevel = normalizeSignLevel(employeeForm.value.signLevel)
    employeeForm.value.signTags = normalizeSignTagList(employeeForm.value.signTags)
    employeeForm.value.photo = employeeForm.value.photo || ''
    // 縮圖先放灰色人像，真正的照片經過共用快取下載完再換上去（照片檔案不能直接用 /upload 網址顯示）
    releaseDialogPhoto()
    revokePhotoPreviews()
    const existingPhotoFile = buildPhotoUploadFile(
      '',
      employeeForm.value.name,
      employeeForm.value.photo,
    )
    employeeForm.value.photoList = existingPhotoFile ? [existingPhotoFile] : []
    if (employeeForm.value.photo) void loadDialogPhoto(editEmployeeId, employeeForm.value.photo)
    employeeForm.value.licenses = formatLicensesForForm(emp.licenses ?? [])
    employeeForm.value.trainings = formatTrainingsForForm(emp.trainings ?? [])
    employeeForm.value.laborPensionSelf =
      toNumberOrNull(employeeForm.value.laborPensionSelf) ?? 0
    employeeForm.value.employeeAdvance =
      toNumberOrNull(employeeForm.value.employeeAdvance) ?? 0
    employeeForm.value.salaryItems = filterValidSalaryItems(employeeForm.value.salaryItems)
    employeeForm.value.salaryItemAmounts = normalizeSalaryItemAmounts(
      emp.salaryItemAmounts ?? employeeForm.value.salaryItemAmounts,
      employeeForm.value.salaryItems
    )
    employeeForm.value.monthlySalaryAdjustments = normalizeMonthlySalaryAdjustments(
      emp.monthlySalaryAdjustments ?? employeeForm.value.monthlySalaryAdjustments
    )
    const education = emp.education ?? {}
    if (!employeeForm.value.educationLevel && education.level) {
      employeeForm.value.educationLevel = education.level
    }
    if (!employeeForm.value.schoolName && education.school) {
      employeeForm.value.schoolName = education.school
    }
    if (!employeeForm.value.major && education.major) {
      employeeForm.value.major = education.major
    }
    if (!employeeForm.value.graduationStatus && education.status) {
      employeeForm.value.graduationStatus = education.status
    }
    employeeForm.value.graduationYear = toStringOrEmpty(
      employeeForm.value.graduationYear || education.graduationYear || ''
    )
    employeeForm.value.identityCategory = toOptionValueArray(employeeForm.value.identityCategory)
    employeeForm.value.height = toNumberOrNull(emp.height ?? emp.medicalCheck?.height)
    employeeForm.value.weight = toNumberOrNull(emp.weight ?? emp.medicalCheck?.weight)
    employeeForm.value.medicalBloodType =
      emp.medicalBloodType ?? emp.medicalCheck?.bloodType ?? ''
    const service = emp.militaryService ?? {}
    employeeForm.value.serviceType =
      employeeForm.value.serviceType || service.serviceType || ''
    employeeForm.value.militaryBranch =
      employeeForm.value.militaryBranch || service.branch || ''
    employeeForm.value.militaryRank =
      employeeForm.value.militaryRank || service.rank || ''
    const dischargeYearSource =
      employeeForm.value.dischargeYear === '' ||
        employeeForm.value.dischargeYear === null ||
        employeeForm.value.dischargeYear === undefined
        ? service.dischargeYear
        : employeeForm.value.dischargeYear
    employeeForm.value.dischargeYear = toNumberOrNull(dischargeYearSource)
    employeeForm.value.department = emp.department?._id || emp.department || ''
    employeeForm.value.subDepartment = emp.subDepartment?._id || emp.subDepartment || ''
    employeeForm.value.educationLevel = extractOptionValue(employeeForm.value.educationLevel)
    employeeForm.value.graduationStatus = extractOptionValue(employeeForm.value.graduationStatus)
  } else {
    editEmployeeIndex = null
    isEditingEmployee.value = false
    editEmployeeId = ''
    editingEmployeeId.value = ''
    annualLeaveSnapshot = null
    currentSupervisorInfo.value = null
    employeeAccessSnapshot = null
    preservedSalaryItems.value = []
    employeeForm.value = { ...structuredClone(emptyEmployee) }
    employeeForm.value.licenses = []
    employeeForm.value.trainings = []
    releaseDialogPhoto()
    revokePhotoPreviews()
    // 新增時同樣用最新的部門與小單位清單（不必等它，下拉選單載入完會自己更新）
    void fetchDepartments().catch(() => {})
    void fetchSubDepartments().catch(() => {})
  }

  // 舊資料的部門可能直接存名稱：對得到就換成部門的識別碼
  if (
    employeeForm.value.department &&
    !/^[0-9a-fA-F]{24}$/.test(employeeForm.value.department)
  ) {
    const dept = departmentList.value.find(
      d => d.name === employeeForm.value.department
    )
    if (dept) employeeForm.value.department = dept._id
  }
  // 每次開啟都從第一個分頁（最常用的欄位）開始，上一位員工留下的錯誤標記一併清掉
  employeeDialogTab.value = 'basic'
  employeeFieldErrors.value = {}
  employeeServerFieldErrors.value = {}
  employeeDialogVisible.value = true
  supervisorSearchGeneration += 1
  supervisorSearch.value = { query: '', results: [], loading: false }
  void fetchSupervisorCandidates()
  void fetchSignTagOptions()
  // 表單值整批換掉時，上一次留下的紅字（例如新增員工按儲存後的「請輸入登入密碼」）會殘留在欄位上，
  // 編輯時選填的密碼還是紅的；等畫面更新完再清掉驗證狀態
  await nextTick()
  if (isStale()) return
  formRef.value?.clearValidate?.()
  // 記下開啟當下的內容：關閉前比對有沒有未儲存的變更
  employeeFormBaseline = employeeFormFingerprint()
}

// 驗證欄位所在的分頁：必填欄位在別的分頁時，使用者看不到錯誤，要幫他切過去
const EMPLOYEE_TAB_LABELS = {
  basic: '基本資料',
  employment: '任職與簽核',
  personal: '個人資料',
  background: '學經歷與證照',
  salary: '薪資與假勤'
}
// 所有必填欄位都在第一個分頁（基本資料）
const EMPLOYEE_FIELD_TABS = {
  username: 'basic',
  password: 'basic',
  role: 'basic',
  name: 'basic',
  employeeNo: 'basic',
  gender: 'basic',
  email: 'basic',
  organization: 'basic',
  department: 'basic'
}
function resolveEmployeeFieldTab(prop) {
  const key = String(prop ?? '')
  if (EMPLOYEE_FIELD_TABS[key]) return EMPLOYEE_FIELD_TABS[key]
  if (/^(laborPensionSelf|employeeAdvance|salaryItems|laborInsuredSalary|pensionInsuredSalary|healthInsuredSalary|dependentCount|monthlySalaryAdjustments|annualLeave)/.test(key)) {
    return 'salary'
  }
  return ''
}

// 目前有驗證錯誤的欄位 { 欄位: 訊息 }：欄位旁的紅字由 el-form 顯示，這裡用來在分頁標籤上標出「這一頁有幾個欄位要修正」
const employeeFieldErrors = ref({})

// 伺服器擋下的重複欄位（400 DUPLICATE_EMPLOYEE，field 是 employeeId｜username｜email）：紅字標在那個欄位旁（el-form-item 的 error），
// 改了那個欄位就拿掉。伺服器的 employeeId 是畫面上的「員工編號」（employeeNo）
const DUPLICATE_FIELD_PROPS = { employeeId: 'employeeNo', employeeNo: 'employeeNo', username: 'username', email: 'email' }
const employeeServerFieldErrors = ref({})

async function showEmployeeDuplicateField(data, message) {
  if (data?.code !== 'DUPLICATE_EMPLOYEE') return
  const prop = DUPLICATE_FIELD_PROPS[data.field]
  if (!prop) return
  // el-form-item 的 error 要從空字串變成訊息才會顯示：先清掉再設定（同一個欄位連續兩次重複時也看得到）
  employeeServerFieldErrors.value = {}
  await nextTick()
  employeeServerFieldErrors.value = { [prop]: message }
  employeeFieldErrors.value = { ...employeeFieldErrors.value, [prop]: message }
  const tab = resolveEmployeeFieldTab(prop)
  if (tab && tab !== employeeDialogTab.value) employeeDialogTab.value = tab
  await nextTick()
  try {
    formRef.value?.scrollToField?.(prop)
  } catch {
    // 捲動只是輔助
  }
}

watch(
  () => [employeeForm.value?.employeeNo, employeeForm.value?.username, employeeForm.value?.email],
  (next, prev = []) => {
    const props = ['employeeNo', 'username', 'email']
    const current = { ...employeeServerFieldErrors.value }
    let changed = false
    props.forEach((prop, index) => {
      if (current[prop] && next[index] !== prev[index]) {
        delete current[prop]
        changed = true
        const fieldErrors = { ...employeeFieldErrors.value }
        delete fieldErrors[prop]
        employeeFieldErrors.value = fieldErrors
      }
    })
    if (changed) employeeServerFieldErrors.value = current
  }
)
const employeeTabErrors = computed(() => {
  const counts = {}
  Object.keys(employeeFieldErrors.value).forEach(prop => {
    const tab = resolveEmployeeFieldTab(prop)
    if (tab) counts[tab] = (counts[tab] || 0) + 1
  })
  return counts
})

// el-form 每驗證一個欄位（失焦、改值、送出）都會通知：通過就拿掉標記
function handleEmployeeFieldValidate(prop, isValid, message) {
  const key = String(prop ?? '')
  if (!key) return
  const next = { ...employeeFieldErrors.value }
  if (isValid) delete next[key]
  else next[key] = message || '格式不正確'
  employeeFieldErrors.value = next
}

/* 編輯視窗：標題、未儲存變更的提醒 ------------------------------------------------ */
const employeeDialogTitle = computed(() => {
  if (!isEditingEmployee.value) return '新增員工'
  const form = employeeForm.value
  const label = [form.name, form.employeeNo ? `（${form.employeeNo}）` : ''].join('')
  return label ? `編輯員工：${label}` : '編輯員工'
})

const isInactiveEmploymentStatus = computed(() =>
  INACTIVE_SUPERVISOR_STATUSES.includes(employeeForm.value.employmentStatus)
)

// 表單內容的指紋：開啟時記一份，關閉前比對就知道有沒有改過。
// 照片的縮圖網址會在背景載入後換掉，不能算「改過」，所以只記「有沒有照片、是不是新選的檔案」
function employeeFormFingerprint() {
  const { photoList, photo, ...rest } = employeeForm.value || {}
  const first = Array.isArray(photoList) ? photoList[0] : null
  const photoState = !first
    ? 'none'
    : first.raw instanceof File
      ? `new:${first.raw.name}:${first.raw.size}`
      : 'stored'
  try {
    return JSON.stringify({ ...rest, __photo: photoState })
  } catch {
    return ''
  }
}
let employeeFormBaseline = ''
const hasUnsavedEmployeeChanges = () =>
  employeeFormBaseline !== '' && employeeFormBaseline !== employeeFormFingerprint()

// 取消、右上角的 X、Esc 都走這裡：有未儲存的變更先問，儲存成功後的關閉不經過這裡
async function requestEmployeeDialogClose(done) {
  if (employeeSaving.value) return false
  if (hasUnsavedEmployeeChanges()) {
    try {
      await ElMessageBox.confirm('有尚未儲存的變更，確定要關閉嗎？', '尚未儲存', {
        type: 'warning',
        confirmButtonText: '放棄變更',
        cancelButtonText: '繼續編輯'
      })
    } catch {
      return false
    }
  }
  employeeFormBaseline = ''
  if (typeof done === 'function') done()
  else employeeDialogVisible.value = false
  return true
}

function handleEmployeeDialogBeforeClose(done) {
  void requestEmployeeDialogClose(done)
}

function resolveOwnEmployeeId() {
  try {
    return sessionStorage.getItem('employeeId') || localStorage.getItem('employeeId') || ''
  } catch {
    return ''
  }
}
// 開啟視窗當下該員工的系統權限與在職狀態：管理員改自己的權限／狀態時要先提醒（儲存後會被登出）
let employeeAccessSnapshot = null

// 後端自己管理、不該由編輯畫面回寫的欄位（帳號啟用狀態、登入版本、時間戳記…），以及只在畫面上使用的欄位
const SERVER_MANAGED_EMPLOYEE_FIELDS = [
  '_id',
  'id',
  '__v',
  'createdAt',
  'updatedAt',
  'authVersion',
  'accountEnabled',
  'hasPhoto',
  '_photoObjectUrl'
]

// 伺服器回傳的巢狀原始資料：表單編輯的是攤平後的欄位（emergency1、hireDate、educationLevel…），原始的那一份不能再送回去。
// 尤其是 emergencyContacts：伺服器看到這個陣列就整個照寫，畫面上改的緊急聯絡人（emergency1 / emergency2）會被原本的資料蓋掉，
// 等於緊急聯絡人永遠改不了
const SERVER_SHAPED_EMPLOYEE_FIELDS = ['emergencyContacts', 'appointment', 'education', 'medicalCheck', 'militaryService']

// 送出的資料大小上限：伺服器的 JSON 上限是 2MB。證照／訓練附件是直接放在資料裡的（base64），太大會被伺服器整個拒絕
const EMPLOYEE_PAYLOAD_MAX_BYTES = 1.9 * 1024 * 1024
const ATTACHMENT_MAX_BYTES = 1024 * 1024
const ATTACHMENT_HINT = '單一檔案上限 1MB，全部附件合計約 1.4MB'

// 伺服器回的英文錯誤對照成中文；沒有對照到的就原樣顯示伺服器給的訊息，不要吞掉
const EMPLOYEE_SAVE_ERROR_TEXT = {
  'Invalid account state': '帳號狀態格式不正確',
  'Invalid email': 'Email 格式不正確',
  'Email is required': '請輸入 Email',
  'Name is required': '請輸入員工姓名',
  'Employee number is required': '請輸入員工編號',
  'Username is required': '請輸入登入帳號',
  'Password is required': '請輸入登入密碼',
  'At least one active administrator is required': '系統至少要保留一位可登入的管理員，這個帳號的權限與在職狀態不能變更',
  'Invalid role': '系統權限不正確',
  'Too many fields': '送出的欄位過多，請聯絡系統管理員',
  'Not found': '找不到該員工資料，可能已被刪除，請重新整理後再試',
  'Invalid employee id': '員工識別碼不正確，請重新整理後再試',
  'Internal server error': '伺服器發生錯誤，請稍後再試或聯絡系統管理員'
}

// 把失敗的回應整理成可以直接顯示的原因（伺服器有說明就用伺服器的，沒有才看狀態碼）；
// 已經讀過的回應內容可以用 data 傳進來（回應只能讀一次）
async function describeEmployeeSaveError(res, data = undefined) {
  if (data === undefined) {
    data = null
    try {
      data = await res?.json?.()
    } catch {
      // 回應不是 JSON（例如反向代理回的 HTML 錯誤頁）時改看狀態碼
    }
  }
  const serverText = typeof data?.error === 'string' ? data.error.trim() : ''
  const status = Number(res?.status)
  let message = ''
  if (EMPLOYEE_SAVE_ERROR_TEXT[serverText]) message = EMPLOYEE_SAVE_ERROR_TEXT[serverText]
  else if (/E11000|duplicate key/i.test(serverText)) message = '員工編號、帳號或 Email 已被其他員工使用'
  else if (/[一-鿿]/.test(serverText)) message = serverText
  else if (serverText) message = `儲存失敗：${serverText}`
  else if (status === 401) message = '登入已逾時，請重新登入後再試'
  else if (status === 403) message = '您沒有權限執行這個操作'
  else if (status === 413) message = '上傳的資料超過伺服器允許的大小，請換小一點的照片或移除部分證照／訓練附件'
  else if (status === 429) message = '操作太頻繁，請稍後再試'
  else if (status >= 500) message = '伺服器發生錯誤，請稍後再試或聯絡系統管理員'
  // 伺服器發生錯誤時附上錯誤代碼，方便管理員在伺服器紀錄中查到原因
  const requestId = typeof data?.requestId === 'string' ? data.requestId : ''
  if (message && requestId && status >= 500) message = `${message}（錯誤代碼 ${requestId}）`
  return message
}

// 管理員改的是自己的照片：前台 / 後台標題列的頭像要跟著更新，所以重新讀一次個人資料
function refreshOwnProfile(employeeId) {
  try {
    const ownId = sessionStorage.getItem('employeeId') || localStorage.getItem('employeeId')
    if (!ownId || String(ownId) !== String(employeeId)) return
    void useProfileStore().fetchProfile({ force: true }).catch(() => {})
  } catch {
    // 沒有 pinia（單元測試）或儲存空間不可用時略過
  }
}

async function saveEmployee() {
  if (employeeSaving.value) return
  employeeSaving.value = true
  try {
    await submitEmployee()
  } catch (error) {
    // 連線中斷（伺服器重啟、反向代理擋下過大的請求…）：沒有回應可以讀，也要讓使用者知道
    console.warn('儲存員工資料失敗', error)
    ElMessage.error('儲存失敗，請檢查網路後再試')
  } finally {
    employeeSaving.value = false
  }
}

async function submitEmployee() {
  let errors
  try {
    await formRef.value?.validate()
  } catch (err) {
    errors = err
  }
  if (errors) {
    // 同一欄位可能有多則錯誤；每個欄位只列一次，並標示它在哪個分頁
    const seen = new Set()
    const fields = []
    const fieldErrors = {}
    const currentTab = employeeDialogTab.value
    Object.entries(errors).forEach(([prop, list]) => {
      // 欄位就在眼前這個分頁時不必再註明分頁（紅字已經在欄位旁），在別的分頁才註明
      const fieldTab = resolveEmployeeFieldTab(prop)
      const tabLabel = fieldTab && fieldTab !== currentTab ? EMPLOYEE_TAB_LABELS[fieldTab] : ''
      ;[].concat(list ?? []).forEach(e => {
        const message = String(e?.message ?? '')
        if (message && !fieldErrors[prop]) fieldErrors[prop] = message
        const label = message.replace(/^請(?:輸入|選擇)(?:有效)?\s*/, '')
        if (!label || seen.has(label)) return
        seen.add(label)
        fields.push(tabLabel ? `${label}（${tabLabel}）` : label)
      })
    })
    // 紅字顯示在欄位旁（el-form），分頁標籤標出有幾個欄位要修正
    employeeFieldErrors.value = fieldErrors
    // 欄位在別的分頁時，切到第一個有問題的欄位所在的分頁
    const firstProp = Object.keys(errors)[0]
    const firstTab = resolveEmployeeFieldTab(firstProp)
    let hint = ''
    if (firstTab && firstTab !== employeeDialogTab.value) {
      employeeDialogTab.value = firstTab
      hint = `。已切換到「${EMPLOYEE_TAB_LABELS[firstTab]}」分頁。`
    }
    // 不用再多按一次「確定」的訊息提示，並捲到第一個有問題的欄位
    ElMessage.warning(`請補齊：${fields.join('、')}${hint}`)
    await nextTick()
    try {
      formRef.value?.scrollToField?.(firstProp)
    } catch {
      // 捲動只是輔助，欄位還沒畫出來（分頁剛切換）時略過
    }
    return
  }
  employeeFieldErrors.value = {}
  employeeServerFieldErrors.value = {}

  const form = employeeForm.value
  // 管理員改的是自己的權限或在職狀態：儲存後伺服器會讓目前的登入失效，改成非管理員就再也進不了後台，先問清楚
  if (editEmployeeIndex !== null && employeeAccessSnapshot && sameId(editEmployeeId, resolveOwnEmployeeId())) {
    const losesAdmin = employeeAccessSnapshot.role === 'admin' && form.role !== 'admin'
    const becomesInactive = !INACTIVE_SUPERVISOR_STATUSES.includes(employeeAccessSnapshot.status) &&
      INACTIVE_SUPERVISOR_STATUSES.includes(form.employmentStatus)
    if (losesAdmin || becomesInactive) {
      try {
        await ElMessageBox.confirm(
          becomesInactive
            ? '您正在把自己的在職狀態改成無法登入的狀態，儲存後會立刻被登出，而且無法再登入。確定要繼續嗎？'
            : '您正在取消自己的管理員權限，儲存後會立刻被登出，而且無法再進入後台管理。確定要繼續嗎？',
          '變更自己的權限',
          { type: 'warning', confirmButtonText: '確定變更', cancelButtonText: '取消' }
        )
      } catch {
        return
      }
    }
  }

  const payload = { ...form }
  payload.signTags = normalizeSignTagList(form.signTags)
  // 編輯既有員工時密碼是選填：留空代表沿用原密碼，絕對不能把空白密碼送出去
  if (editEmployeeIndex !== null && !String(form.password ?? '').trim()) {
    delete payload.password
  }
  // 編輯時「已使用時數」沒被管理員改過就不送，改過才送（並附上打開視窗時的值，伺服器只套用差額）
  if (editEmployeeIndex !== null && annualLeaveSnapshot && form.annualLeave) {
    payload.annualLeave = buildAnnualLeaveForUpdate(form.annualLeave, annualLeaveSnapshot)
  }
  payload.title = extractOptionValue(form.title)
  payload.practiceTitle = extractOptionValue(form.practiceTitle)
  
  SERVER_MANAGED_EMPLOYEE_FIELDS.forEach(key => delete payload[key])
  SERVER_SHAPED_EMPLOYEE_FIELDS.forEach(key => delete payload[key])

  // 檢查是否有新上傳的照片檔案
  let photoFile = null
  // 預覽用的 blob: / data: 網址不是已儲存的照片，不能當成 photo 送出
  const normalizedPhotoList = extractPhotoUrls(form.photoList).filter(url => !/^(blob|data):/i.test(url))
  if (form.photoList && form.photoList.length > 0) {
    const firstPhoto = form.photoList[0]
    // 如果有原始檔案物件（新上傳的照片），資料與照片檔放在同一個 multipart 請求一起送出
    if (firstPhoto.raw && firstPhoto.raw instanceof File) {
      photoFile = firstPhoto.raw
      delete payload.photoList
      delete payload.photo
    } else if (normalizedPhotoList.length) {
      // 否則使用現有的照片 URL（編輯時未更改照片）
      payload.photoList = normalizedPhotoList
      payload.photo = normalizedPhotoList[0]
    } else {
      // 不知道已儲存的路徑（例如只拿到 hasPhoto）：不動照片，也不能把預覽網址送出去
      delete payload.photoList
      delete payload.photo
    }
  } else if (editEmployeeIndex !== null) {
    payload.photoList = []
    payload.photo = ''
  } else {
    delete payload.photoList
    if (!form.photo) delete payload.photo
  }

  payload.languages = toOptionValueArray(form.languages)
  payload.identityCategory = toOptionValueArray(form.identityCategory)
  payload.disabilityLevel = extractOptionValue(form.disabilityLevel)
  payload.educationLevel = extractOptionValue(form.educationLevel)
  payload.graduationStatus = extractOptionValue(form.graduationStatus)
  payload.laborPensionSelf = toNumberOrNull(form.laborPensionSelf) ?? 0
  payload.employeeAdvance = toNumberOrNull(form.employeeAdvance) ?? 0
  payload.salaryItems = filterValidSalaryItems(form.salaryItems)
  payload.salaryItemAmounts = normalizeSalaryItemAmounts(
    form.salaryItemAmounts,
    payload.salaryItems
  )
  payload.monthlySalaryAdjustments = normalizeMonthlySalaryAdjustments(
    form.monthlySalaryAdjustments
  )
  payload.dischargeYear = toNumberOrNull(form.dischargeYear)
  payload.probationDays = toNumberOrNull(form.probationDays) ?? 0
  // 開關一律送布林值（欄位名稱與資料模型相同）
  payload.requiresScheduling = form.requiresScheduling !== false
  payload.autoOvertimeCalc = form.autoOvertimeCalc === true
  // 新增員工時沒動過「自動計算加班費」就不送：由伺服器套用薪資設定的新進員工預設值
  if (editEmployeeIndex === null && !autoOvertimeCalcTouched.value) delete payload.autoOvertimeCalc
  // 直屬主管：新增時沒選就不送；編輯時管理員把它清空，要明確送 null 才會取消（不送會沿用原本的主管）
  if (payload.supervisor === '' || payload.supervisor === null || payload.supervisor === undefined) {
    if (editEmployeeIndex !== null) payload.supervisor = null
    else delete payload.supervisor
  }

  const normalizedLicenses = (Array.isArray(form.licenses) ? form.licenses : [])
    .map(license => {
      const fileList = extractUploadUrls(license?.fileList ?? [])
      const name = typeof license?.name === 'string' ? license.name.trim() : license?.name ?? ''
      const number = typeof license?.number === 'string' ? license.number.trim() : license?.number ?? ''
      const startDate = license?.startDate || ''
      const endDate = license?.endDate || ''
      return {
        name,
        number,
        startDate,
        endDate,
        fileList
      }
    })
    .filter(license =>
      license.name ||
      license.number ||
      license.startDate ||
      license.endDate ||
      (Array.isArray(license.fileList) && license.fileList.length)
    )
  payload.licenses = normalizedLicenses

  const normalizedTrainings = (Array.isArray(form.trainings) ? form.trainings : [])
    .map(training => {
      const fileList = extractUploadUrls(training?.fileList ?? [])
      const categories = toOptionValueArray(training?.category ?? training?.categories)
      const course = typeof training?.course === 'string' ? training.course.trim() : training?.course ?? ''
      const courseNo = typeof training?.courseNo === 'string' ? training.courseNo.trim() : training?.courseNo ?? ''
      const date = training?.date || ''
      const scoreValue = toNumberOrNull(training?.score)
      const normalized = {
        course,
        courseNo,
        date,
        category: categories,
        fileList
      }
      if (scoreValue !== null) normalized.score = scoreValue
      return normalized
    })
    .filter(training =>
      training.course ||
      training.courseNo ||
      training.date ||
      (Array.isArray(training.category) && training.category.length) ||
      (Array.isArray(training.fileList) && training.fileList.length) ||
      training.score !== undefined
    )
  payload.trainings = normalizedTrainings

  const isCreate = editEmployeeIndex === null
  const url = isCreate ? '/api/employees' : `/api/employees/${encodeURIComponent(editEmployeeId)}`
  const method = isCreate ? 'POST' : 'PUT'
  const payloadJson = JSON.stringify(payload)
  if (payloadJson.length > EMPLOYEE_PAYLOAD_MAX_BYTES) {
    employeeDialogTab.value = 'background'
    ElMessage.error('證照與教育訓練的附件合計太大，伺服器無法接收；請移除或壓縮部分附件後再儲存')
    return
  }
  let requestInit
  if (photoFile) {
    // 有新照片：整份資料放在 data 這一個欄位（JSON 字串，布林值、數字、null 都保持原本的型別），另一個欄位是照片檔。
    // 不能把每個欄位各自放進 FormData：布林值會變成 'false' 字串、巢狀資料與 null 會走樣，欄位數也會超過伺服器上限。
    // 不設置 Content-Type，讓瀏覽器自動設置 multipart/form-data 和 boundary
    const formData = new FormData()
    formData.append('data', payloadJson)
    formData.append('photo', photoFile)
    requestInit = { method, body: formData }
  } else {
    requestInit = { method, headers: { 'Content-Type': 'application/json' }, body: payloadJson }
  }
  const res = await apiFetch(url, requestInit)

  if (!(res && res.ok)) {
    let data = null
    try {
      data = await res?.json?.()
    } catch {
      // 回應不是 JSON 時改看狀態碼
    }
    // 伺服器回的是中文說明（例如簽核角色不正確）就直接顯示，英文錯誤盡量轉成中文，否則維持通用訊息
    const message = (await describeEmployeeSaveError(res, data)) || '儲存失敗'
    ElMessage.error(message)
    await showEmployeeDuplicateField(data, message)
    return
  }

  let savedId = String(editEmployeeId || '')
  if (isCreate) {
    let created = null
    try {
      created = await res.json()
    } catch {
      // 讀不到新員工的識別碼時只是少了通知頭像更新，列表重新載入後仍會顯示最新資料
    }
    savedId = String(created?._id ?? created?.id ?? '')
  }

  // 換了照片、或把照片移除：作廢快取，所有正在顯示這位員工的頭像（列表、標題列…）立刻換成最新的
  const photoChanged = Boolean(photoFile) || (!isCreate && !form.photoList?.length)
  if (photoChanged && savedId) {
    invalidateEmployeePhoto(savedId)
    refreshOwnProfile(savedId)
  }

  await fetchEmployees({ refreshStats: true })
  employeeFormBaseline = ''
  employeeDialogVisible.value = false
  ElMessage.success('儲存成功')
}

async function deleteEmployee(employeeId) {
  const index = employeeList.value.findIndex(e => e._id === employeeId)
  if (index === -1) {
    ElMessage.error('找不到該員工資料')
    return
  }
  const emp = employeeList.value[index]

  // Prevent deleting admin accounts
  if (emp.role === 'admin') {
    ElMessage.warning('管理員帳戶不可刪除')
    return
  }

  // 同一位員工的刪除正在進行（查詢影響、等待確認、送出）時，再按一次不重複處理
  if (deletingEmployeeId.value) return
  deletingEmployeeId.value = emp._id
  try {
    await runSingleDelete(emp)
  } finally {
    deletingEmployeeId.value = ''
  }
}

async function runSingleDelete(emp) {
  // 刪除前先讓管理員看到「刪掉之後簽核會怎樣」；查詢失敗不擋刪除
  const impact = await fetchDeleteImpact([emp])
  if (!(await confirmSingleDelete(emp, impact))) return

  let res
  try {
    res = await apiFetch(`/api/employees/${emp._id}`, {
      method: 'DELETE'
    })
  } catch (error) {
    // 連線中斷時伺服器可能已經刪除：重新載入清單，讓畫面和資料庫一致
    console.warn('刪除員工失敗', error)
    ElMessage.error('刪除失敗，已重新載入員工列表，請確認結果後再試')
    await fetchEmployees({ refreshStats: true })
    return
  }
  if (handle401(res)) return

  if (res.ok) {
    await fetchEmployees({ refreshStats: true })
    ElMessage.success('刪除成功')
    const data = await res.json().catch(() => ({}))
    showDeleteImpactMessages(data?.impact ?? impact)
    const unassignedSubordinates = Number(data?.unassignedSubordinates) || 0
    if (unassignedSubordinates > 0) {
      ElMessage.info({
        message: `有 ${unassignedSubordinates} 位員工的直屬主管已被刪除，目前沒有直屬主管，請為他們重新指定。`,
        duration: 8000,
        showClose: true,
      })
    }
  } else {
    const data = await res.json().catch(() => ({}))
    ElMessage.error(data.error || '刪除失敗')
  }
}

/* 刪除前的簽核影響 ----------------------------------------------------------- */
// 向後端查詢「刪除這些員工之後，簽核會怎樣」（進行中的簽核單、直屬主管、流程關卡、標籤）。
// 只是提醒，不阻擋刪除：查詢失敗就回傳 null，確認視窗照常顯示。
async function fetchDeleteImpact(rows) {
  try {
    const res = await apiFetch('/api/employees/delete-impact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: rows.map(emp => String(emp._id)) }),
    })
    if (!res?.ok) return null
    const data = await res.json()
    const impact = data?.impact
    return impact && typeof impact === 'object' && !Array.isArray(impact) ? impact : null
  } catch (error) {
    console.warn('無法預覽刪除的簽核影響', error)
    return null
  }
}

function getDeleteImpactMessages(impact) {
  return Array.isArray(impact?.messages)
    ? impact.messages.filter(message => typeof message === 'string' && message.trim())
    : []
}

function appendDeleteImpactLines(lines, impact) {
  const messages = getDeleteImpactMessages(impact)
  if (!messages.length) return
  lines.push('', '【簽核影響】')
  messages.forEach(message => lines.push(`・${message}`))
}

function showDeleteImpactMessages(impact) {
  const messages = getDeleteImpactMessages(impact)
  if (!messages.length) return
  ElMessage.warning({ message: messages.join('；'), duration: 10000, showClose: true })
}

async function confirmSingleDelete(emp, impact) {
  const lines = [
    `即將刪除 ${formatBulkDeleteLabel(emp)}。`,
    '',
    '此操作無法復原，這位員工的帳號與資料將被永久刪除。',
    '考勤、薪資、排班等歷史紀錄不會一併刪除。',
    '若只是離職，建議改把狀態設為「離職員工」，歷史資料與報表才會完整。'
  ]
  appendDeleteImpactLines(lines, impact)
  try {
    await ElMessageBox.confirm(lines.join('\n'), '確認刪除員工', {
      type: 'warning',
      confirmButtonText: '刪除',
      cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger',
      customClass: 'bulk-delete-confirm',
      closeOnClickModal: false,
      autofocus: false,
    })
    return true
  } catch {
    return false
  }
}

/* 批量刪除 ----------------------------------------------------------------- */
const BULK_DELETE_MAX_IDS = 200 // 與後端 /api/employees/bulk-delete 的上限一致
const BULK_DELETE_LIST_PREVIEW_LIMIT = 5 // 確認視窗最多列出幾位姓名
const BULK_DELETE_TYPED_CONFIRM_THRESHOLD = 10 // 超過此人數需額外輸入確認字
const BULK_DELETE_CONFIRM_WORD = '刪除'
const BULK_DELETE_SKIPPED_LIST_LIMIT = 5 // 略過提示最多列出幾筆
const BULK_DELETE_SKIP_MESSAGES = {
  admin: '管理員帳戶不可刪除',
  self: '不能刪除自己的帳號',
  not_found: '找不到該員工（可能已被刪除）',
  changed: '資料狀態已變更，未刪除',
}

// 管理員列不可勾選（勾選框反灰）
function isEmployeeSelectable(row) {
  return row?.role !== 'admin'
}

// 真正會送出的列：排除管理員、沒有 _id 與重複者（即使管理員列被意外勾到也不會送出）
const bulkDeletableEmployees = computed(() => {
  const seen = new Set()
  return selectedEmployees.value.filter(emp => {
    const id = emp?._id ? String(emp._id) : ''
    if (!id || !isEmployeeSelectable(emp) || seen.has(id)) return false
    seen.add(id)
    return true
  })
})

function handleEmployeeSelectionChange(rows) {
  selectedEmployees.value = Array.isArray(rows) ? rows : []
}

function clearEmployeeSelection() {
  selectedEmployees.value = []
  // reserve-selection 會連其他頁的勾選一起保留，需透過表格本身清除
  employeeTableRef.value?.clearSelection?.()
}

function formatBulkDeleteLabel(emp) {
  return `${emp?.name || '未設定'}（${emp?.employeeNo || '無編號'}）`
}

function buildBulkDeleteConfirmMessage(rows, impact = null) {
  const lines = [`即將刪除 ${rows.length} 位員工：`]
  rows.slice(0, BULK_DELETE_LIST_PREVIEW_LIMIT).forEach(emp => lines.push(formatBulkDeleteLabel(emp)))
  if (rows.length > BULK_DELETE_LIST_PREVIEW_LIMIT) {
    lines.push(`…等共 ${rows.length} 位`)
  }
  lines.push(
    '',
    '此操作無法復原，這些員工的帳號與資料將被永久刪除。',
    '考勤、薪資、排班等歷史紀錄不會一併刪除。'
  )
  appendDeleteImpactLines(lines, impact)
  if (rows.length > BULK_DELETE_TYPED_CONFIRM_THRESHOLD) {
    lines.push('', `請在下方輸入「${BULK_DELETE_CONFIRM_WORD}」以確認。`)
  }
  return lines.join('\n')
}

// 回傳 true 代表使用者已確認；取消或關閉視窗一律回傳 false，不送出任何請求
async function confirmBulkDelete(rows, impact = null) {
  const message = buildBulkDeleteConfirmMessage(rows, impact)
  const options = {
    type: 'warning',
    confirmButtonText: '刪除',
    cancelButtonText: '取消',
    confirmButtonClass: 'el-button--danger',
    customClass: 'bulk-delete-confirm',
    closeOnClickModal: false,
    // 預設會自動聚焦在紅色的「確認刪除」，長按或連按 Enter 就會直接刪除
    autofocus: false,
  }
  try {
    if (rows.length > BULK_DELETE_TYPED_CONFIRM_THRESHOLD) {
      await ElMessageBox.prompt(message, '確認批量刪除', {
        ...options,
        inputPlaceholder: `請輸入「${BULK_DELETE_CONFIRM_WORD}」`,
        inputValidator: value =>
          String(value ?? '').trim() === BULK_DELETE_CONFIRM_WORD ||
          `請輸入「${BULK_DELETE_CONFIRM_WORD}」二字以確認`,
      })
    } else {
      await ElMessageBox.confirm(message, '確認批量刪除', options)
    }
    return true
  } catch {
    return false
  }
}

function buildBulkDeleteSkippedMessage(skipped, rows) {
  const knownById = new Map(rows.map(emp => [String(emp._id), emp]))
  const items = skipped.slice(0, BULK_DELETE_SKIPPED_LIST_LIMIT).map(item => {
    const known = knownById.get(String(item?._id)) || {}
    const label = formatBulkDeleteLabel({
      name: item?.name || known.name,
      employeeNo: item?.employeeNo || known.employeeNo,
    })
    const reason = item?.message || BULK_DELETE_SKIP_MESSAGES[item?.reason] || '未刪除'
    return `${label}：${reason}`
  })
  const more = skipped.length > items.length ? `；…等共 ${skipped.length} 位` : ''
  return `有 ${skipped.length} 位員工未刪除：${items.join('；')}${more}`
}

async function submitBulkDelete(rows) {
  let res
  try {
    res = await apiFetch('/api/employees/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: rows.map(emp => String(emp._id)) }),
    })
  } catch (error) {
    console.warn('批量刪除員工失敗', error)
    ElMessage.error('批量刪除失敗，已重新載入員工列表，請確認結果後再試')
    // 連線中斷時伺服器可能已經處理完，列表要重新載入才不會和資料庫不一致
    await fetchEmployees({ refreshStats: true })
    return
  }
  if (handle401(res)) return

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    ElMessage.error(data?.error || '批量刪除失敗')
    await fetchEmployees({ refreshStats: true })
    return
  }

  const skipped = Array.isArray(data.skipped) ? data.skipped : []
  const deletedCount = Number.isFinite(Number(data.deletedCount))
    ? Number(data.deletedCount)
    : (Array.isArray(data.deleted) ? data.deleted.length : 0)
  const unassignedSubordinates = Number(data.unassignedSubordinates) || 0

  if (deletedCount > 0) {
    ElMessage.success(`已刪除 ${deletedCount} 位員工`)
  } else if (skipped.length === 0) {
    ElMessage.info('沒有員工被刪除')
  }
  if (skipped.length > 0) {
    ElMessage.warning({
      message: buildBulkDeleteSkippedMessage(skipped, rows),
      duration: 8000,
      showClose: true,
    })
  }
  if (unassignedSubordinates > 0) {
    ElMessage.info({
      message: `有 ${unassignedSubordinates} 位員工的直屬主管已被刪除，目前沒有直屬主管，請為他們重新指定。`,
      duration: 8000,
      showClose: true,
    })
  }

  const serverWarnings = Array.isArray(data.warnings) ? data.warnings.filter(Boolean) : []
  if (serverWarnings.length > 0) {
    ElMessage.warning({ message: serverWarnings.join('；'), duration: 8000, showClose: true })
  }
  // 刪除前盤點到的簽核影響（等待簽核的單、失去簽核人的流程關卡…）
  showDeleteImpactMessages(data.impact)

  // 重新載入列表時會一併清掉勾選（已刪除的列不能再被送出）
  await fetchEmployees({ refreshStats: true })
}

let bulkDeleteBusy = false // 同步旗標：涵蓋「確認視窗開啟中」與「請求進行中」，避免重複送出
async function handleBulkDelete() {
  if (bulkDeleteBusy) return
  const rows = [...bulkDeletableEmployees.value]
  if (rows.length === 0) {
    ElMessage.warning('請先勾選要刪除的員工')
    return
  }
  if (rows.length > BULK_DELETE_MAX_IDS) {
    ElMessage.warning(`單次最多可批量刪除 ${BULK_DELETE_MAX_IDS} 位員工，請減少勾選數量`)
    return
  }

  bulkDeleteBusy = true
  try {
    // 先查「刪掉之後簽核會怎樣」並顯示在確認視窗；查詢失敗不擋刪除
    const impact = await fetchDeleteImpact(rows)
    if (!(await confirmBulkDelete(rows, impact))) return
    bulkDeleting.value = true
    await submitBulkDelete(rows)
  } finally {
    bulkDeleting.value = false
    bulkDeleteBusy = false
  }
}

function addExperience() {
  employeeForm.value.experiences.push({ unit: '', title: '', start: '', end: '' })
}
function removeExperience(i) {
  employeeForm.value.experiences.splice(i, 1)
}
function addLicense() {
  employeeForm.value.licenses.push({ name: '', number: '', startDate: '', endDate: '', fileList: [] })
}
function removeLicense(i) {
  employeeForm.value.licenses.splice(i, 1)
}
function addTraining() {
  employeeForm.value.trainings.push({
    course: '',
    courseNo: '',
    date: '',
    fileList: [],
    category: [],
    score: null
  })
}
function removeTraining(i) {
  employeeForm.value.trainings.splice(i, 1)
}

const EMERGENCY_CONTACT_FIELDS = [
  { key: 'emergency1', label: '聯絡人一' },
  { key: 'emergency2', label: '聯絡人二' }
]

// 標籤顏色：權限只有管理員、主管用主色標出來（紅、橘全站是「錯誤／需注意」的意思，不拿來標權限）；
// 狀態只有在職（綠）與試用（橘）用顏色，離職／留停用灰色
function getRoleTagType(role) {
  const typeMap = {
    'admin': 'primary',
    'supervisor': 'primary',
    'employee': 'info'
  }
  return typeMap[role] || 'info'
}

function getRoleLabel(role) {
  const labelMap = {
    'admin': '管理員',
    'supervisor': '主管',
    'employee': '員工'
  }
  return labelMap[role] || role
}

function getStatusTagType(status) {
  const typeMap = {
    '正職員工': 'success',
    '試用期員工': 'warning',
    '離職員工': 'info',
    '留職停薪': 'info'
  }
  // el-tag 沒有 'default' 這個類型（傳了會跳警告），沒設定狀態的用灰色
  return typeMap[status] || 'info'
}
</script>

<style scoped>
.employee-management {
  padding: 0;
}

/* 工具列 */
.employee-search {
  width: 190px;
}

.employee-filter {
  width: 124px;
}

.employee-filter--narrow {
  width: 108px;
}

/* 清單 */
.employee-list-section {
  position: relative;
  padding: 0;
  overflow: hidden;
}

.employee-bulk-bar {
  position: absolute;
  top: 0;
  left: 44px;
  right: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: var(--hr-space-sm);
  height: 40px;
  padding: 0 12px;
  background: var(--hr-gray-50);
}

.employee-table {
  width: 100%;
}

.employee-table :deep(th.el-table__cell) {
  background: var(--hr-gray-50);
  color: var(--hr-gray-600);
  font-weight: var(--hr-font-weight-semibold);
}

.employee-table :deep(.employee-row) {
  cursor: pointer;
}

.employee-table :deep(.employee-row.is-inactive) .employee-name,
.employee-table :deep(.employee-row.is-inactive) .employee-unit {
  color: var(--hr-gray-500);
}

.employee-info {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.employee-avatar {
  flex-shrink: 0;
}

.employee-details {
  flex: 1;
  min-width: 0;
}

.employee-name {
  font-weight: var(--hr-font-weight-semibold);
  color: var(--hr-gray-900);
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.employee-id,
.employee-unit-org {
  font-size: 12px;
  line-height: 1.4;
  color: var(--hr-gray-500);
}

.employee-unit {
  color: var(--hr-gray-800);
  line-height: 1.4;
}

.employee-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--hr-space-sm);
  padding: 12px var(--hr-space-md);
  border-top: 1px solid var(--hr-gray-200);
}

.employee-result-count {
  font-size: 13px;
  color: var(--hr-gray-600);
}

/* 確認視窗內容為多行純文字（不使用 HTML），需保留換行 */
:global(.bulk-delete-confirm .el-message-box__message) {
  white-space: pre-line;
}

/* 員工資料對話框 */
.employee-tabs :deep(.el-tabs__header) {
  margin-bottom: 0;
}

.tab-label.has-error {
  color: var(--el-color-danger);
}

.tab-error-count {
  display: inline-block;
  min-width: 18px;
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--el-color-danger);
  color: var(--hr-white);
  font-size: 12px;
  line-height: 18px;
  text-align: center;
}

.tab-content {
  max-height: calc(100vh - 290px);
  min-height: 320px;
  padding: var(--hr-space-md) 4px 0;
  overflow-y: auto;
}

.form-section {
  padding-bottom: var(--hr-space-sm);
  margin-bottom: var(--hr-space-md);
  border-bottom: 1px solid var(--hr-gray-200);
}

.form-section:last-child {
  margin-bottom: 0;
  border-bottom: 0;
}

.form-section__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--hr-space-sm);
  margin-bottom: 12px;
}

.form-section__title {
  margin: 0 0 12px;
  font-size: var(--hr-font-size-base);
  font-weight: var(--hr-font-weight-semibold);
  color: var(--hr-gray-900);
}

.form-section__header .form-section__title {
  margin-bottom: 0;
}

.form-section__hint {
  margin: -6px 0 12px;
}

.form-section__empty {
  padding-bottom: 12px;
  font-size: 13px;
  color: var(--hr-gray-500);
}

/* 欄位格線：依寬度自動排成 1～4 欄，手機是單欄 */
.form-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 0 var(--hr-space-md);
}

.form-grid--four {
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
}

.form-grid .span-all {
  grid-column: 1 / -1;
}

.form-grid :deep(.el-select),
.form-grid :deep(.el-date-editor),
.form-grid :deep(.el-input-number) {
  width: 100%;
}

.holiday-regime-select {
  max-width: 420px;
}

/* 欄位下方的說明一律另起一行（開關這類比較窄的元件旁邊不放說明） */
.form-grid .hr-hint,
.photo-upload-item .hr-hint {
  flex-basis: 100%;
}

/* 基本資料：照片在左、欄位在右；窄螢幕改成上下排 */
.basic-layout {
  display: flex;
  align-items: flex-start;
  gap: var(--hr-space-lg);
}

.basic-layout .form-grid {
  flex: 1;
  min-width: 0;
}

.photo-upload-item {
  flex: 0 0 150px;
}

.employee-photo-upload {
  display: inline-flex;
  flex-direction: column;
}

.employee-photo-upload :deep(.el-upload--picture-card),
.employee-photo-upload :deep(.el-upload-list--picture-card .el-upload-list__item) {
  width: 112px;
  height: 112px;
  margin: 0;
}

/* 已經有照片時，「上傳」的大方格縮成縮圖下方的一列「更換照片」，不再多佔一格的高度 */
.employee-photo-upload.has-photo :deep(.el-upload--picture-card) {
  height: 28px;
  margin-top: 6px;
  border-style: solid;
}

.upload-placeholder {
  font-size: 13px;
  color: var(--hr-gray-500);
}

.role-radio-group {
  display: flex;
  flex-wrap: wrap;
  gap: 4px var(--hr-space-md);
}

.role-radio-group :deep(.el-radio) {
  margin-right: 0;
}

.option-title {
  font-weight: var(--hr-font-weight-medium);
  color: var(--hr-gray-900);
}

.option-desc {
  margin-left: 12px;
  font-size: 12px;
  color: var(--hr-gray-500);
}

.supervisor-option {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 直屬主管選項：姓名（員工編號）右邊顯示機構／部門 */
.supervisor-option-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.supervisor-option-unit {
  font-size: 12px;
  color: var(--hr-gray-400);
  white-space: nowrap;
}

.supervisor-select,
.tag-select {
  width: 100%;
}

.tag-option-meta {
  float: right;
  margin-left: 16px;
  font-size: 12px;
  color: var(--hr-gray-400);
}

/* 工作經歷、證照、教育訓練的每一筆 */
.record-item {
  position: relative;
  padding: 12px 12px 0;
  margin-bottom: 12px;
  border: 1px solid var(--hr-gray-200);
  border-radius: var(--hr-radius-md);
}

.record-item__remove {
  position: absolute;
  top: 8px;
  right: 12px;
}

.annual-leave-unit-warning {
  margin-bottom: var(--hr-space-md);
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: var(--hr-space-sm);
}

/* 批量匯入 */
.bulk-import-step {
  margin-bottom: var(--hr-space-lg);
}

.bulk-import-step__title {
  margin: 0 0 var(--hr-space-sm);
  font-size: var(--hr-font-size-base);
  font-weight: var(--hr-font-weight-semibold);
  color: var(--hr-gray-900);
}

.bulk-import-step__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--hr-space-sm);
  margin-top: var(--hr-space-sm);
}

.bulk-import-guide {
  max-height: 280px;
  margin-top: var(--hr-space-sm);
  overflow: auto;
  border: 1px solid var(--hr-gray-200);
  border-radius: var(--hr-radius-md);
}

.bulk-import-guide__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.bulk-import-guide__table th,
.bulk-import-guide__table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--hr-gray-100);
  text-align: left;
  vertical-align: top;
}

.bulk-import-guide__table th {
  position: sticky;
  top: 0;
  background: var(--hr-gray-50);
  color: var(--hr-gray-600);
  font-weight: var(--hr-font-weight-semibold);
}

.bulk-import-guide__group td {
  background: var(--hr-gray-50);
  color: var(--hr-gray-700);
  font-weight: var(--hr-font-weight-semibold);
}

.bulk-import-header-code {
  font-family: var(--hr-font-family-mono);
  font-size: 12px;
  color: var(--hr-gray-800);
}

.bulk-import-update-hint {
  max-width: 640px;
}

.bulk-import-result {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.error-list {
  margin: 8px 0 0;
  padding-left: 20px;
  max-height: 180px;
  overflow-y: auto;
}

.bulk-import-columns {
  margin: 0 0 8px;
}

.bulk-import-preview__title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: var(--hr-font-weight-semibold);
  color: var(--hr-gray-900);
}

/* 參照對應 */
.reference-mapping-tip {
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--hr-gray-600);
}

.reference-mapping-section {
  margin-bottom: 16px;
}

.reference-mapping-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: var(--hr-font-weight-semibold);
  color: var(--hr-gray-900);
}

.reference-mapping-item {
  padding: 12px;
  margin-bottom: 12px;
  border: 1px solid var(--hr-gray-200);
  border-radius: var(--hr-radius-md);
}

.reference-mapping-info {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.reference-mapping-value {
  font-weight: var(--hr-font-weight-semibold);
  color: var(--hr-gray-900);
}

.reference-mapping-rows {
  font-size: 12px;
  color: var(--hr-gray-500);
}

.reference-mapping-mode {
  margin-bottom: 8px;
}

.reference-mapping-select {
  width: 100%;
}

.reference-mapping-empty {
  padding: 12px 0;
  text-align: center;
  color: var(--hr-gray-500);
}

/* 手機與窄螢幕 */
@media (max-width: 767px) {
  .employee-search,
  .employee-filter,
  .employee-filter--narrow {
    width: 100%;
  }

  .employee-toolbar .hr-toolbar__spacer {
    display: none;
  }

  .employee-pagination {
    justify-content: center;
  }

  .basic-layout {
    flex-direction: column;
    align-items: stretch;
    gap: 0;
  }

  .photo-upload-item {
    flex: none;
  }

  /* 全螢幕對話框：內容區自己捲動，底部按鈕固定看得到 */
  .tab-content {
    max-height: calc(100vh - 165px);
    max-height: calc(100dvh - 165px);
    min-height: 0;
  }
}
</style>
