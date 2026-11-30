import { Router } from 'express'
import { listRecords, createRecord, getPunchWindowSetting } from '../controllers/attendanceController.js'
import { createUploadMiddleware } from '../middleware/upload.js'
import { authorizeRoles } from '../middleware/auth.js'
import { importAttendanceRecords } from '../controllers/attendanceImportController.js'
import { createManualRecord, updateManualRecord, deleteManualRecord } from '../controllers/attendanceManualController.js'

const router = Router()
// 考勤機與 Excel 另存的 CSV 常是 Big5：考勤匯入的控制器會自己解碼（attendanceImportController），上傳檢查也要放行
const uploadMiddleware = createUploadMiddleware({ allowBig5Csv: true })

router.get('/punch-window', getPunchWindowSetting)
router.get('/', listRecords)
router.post('/', createRecord)
router.post('/import', authorizeRoles('admin', 'hr_admin'), uploadMiddleware, importAttendanceRecords)
// 手動補登打卡：與考勤匯入相同，只有管理者、人資管理者可以替員工新增（以及修改、刪除補登的記錄）
const manualPunchRoles = authorizeRoles('admin', 'hr_admin')
router.post('/manual', manualPunchRoles, createManualRecord)
router.put('/manual/:id', manualPunchRoles, updateManualRecord)
router.delete('/manual/:id', manualPunchRoles, deleteManualRecord)

export default router
