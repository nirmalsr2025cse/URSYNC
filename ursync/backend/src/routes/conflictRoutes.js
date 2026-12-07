// src/routes/conflictRoutes.js
const express = require('express')
const router = express.Router()
const authMiddleware = require('../middleware/authMiddleware')
const requireRole = require('../middleware/requireRole')
const conflictController = require('../controllers/conflictController')

// GET /api/conflicts - List all conflicts (role-scoped for Department Heads, unrestricted for Administrators)
router.get('/', authMiddleware, conflictController.getConflicts)

// GET /api/conflicts/:conflictId - Granular conflict view with resolution plans
router.get('/:conflictId', authMiddleware, conflictController.getConflictById)

// PATCH /api/conflicts/:conflictId/status - Update conflict status (approve/reject/recheck by Admin, apply by Dept Head)
router.patch('/:conflictId/status', authMiddleware, conflictController.updateConflictStatus)

// PATCH /api/conflicts/:conflictId/edit-schedule - Edit department project date with reason
router.patch('/:conflictId/edit-schedule', authMiddleware, conflictController.editTenderSchedule)

// POST /api/conflicts/:conflictId/combine-related - Combine two related pending/rechecking conflicts with AI
router.post('/:conflictId/combine-related', authMiddleware, conflictController.combineRelatedConflicts)

// POST /api/conflicts/:conflictId/branch-from-approved - Decouple unstarted tender from approved conflict
router.post('/:conflictId/branch-from-approved', authMiddleware, conflictController.branchFromApprovedConflict)

// POST /api/conflicts/trigger-detection - On-demand conflict detection run (Administrators only)
router.post('/trigger-detection', authMiddleware, requireRole('administrator'), conflictController.triggerDetection)

module.exports = router
