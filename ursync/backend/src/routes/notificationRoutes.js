// src/routes/notificationRoutes.js
const express = require('express')
const router = express.Router()
const authMiddleware = require('../middleware/authMiddleware')
const notificationController = require('../controllers/notificationController')

router.use(authMiddleware)

router.get('/', notificationController.getNotifications)
router.patch('/:id/read', notificationController.markAsRead)
router.post('/mark-all-read', notificationController.markAllAsRead)

module.exports = router
