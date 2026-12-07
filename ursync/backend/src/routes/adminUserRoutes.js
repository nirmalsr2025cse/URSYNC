// backend/src/routes/adminUserRoutes.js
const express = require('express')
const router = express.Router()

const authMiddleware = require('../middleware/authMiddleware')
const requireRole = require('../middleware/requireRole')
const {
  getUserStats,
  getUserFormMeta,
  listUsers,
  createUser,
} = require('../controllers/adminUserController')

// All routes are strictly restricted to authenticated Administrator
router.use(authMiddleware, requireRole('administrator'))

router.get('/stats', getUserStats)
router.get('/meta', getUserFormMeta)
router.get('/', listUsers)
router.post('/', createUser)

module.exports = router
