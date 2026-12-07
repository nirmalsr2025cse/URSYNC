// src/routes/conflictMessageRoutes.js
// Routes for conflict chat conversations.
const express = require('express')
const router = express.Router()
const authMiddleware = require('../middleware/authMiddleware')
const {
  getMessages,
  postMessage,
  markAsRead,
  getUnreadCount,
  getParticipants,
} = require('../controllers/conflictMessageController')

// All conflict chat endpoints require authentication
router.use(authMiddleware)

// 1. Unread count (must precede parameterized /:conflictId to prevent collision)
router.get('/:conflictId/unread-count', getUnreadCount)

// 2. Chat participants
router.get('/:conflictId/participants', getParticipants)

// 3. Mark messages as read
router.post('/:conflictId/read', markAsRead)

// 4. Retrieve conversation history
router.get('/:conflictId', getMessages)

// 5. Post a new message
router.post('/:conflictId', postMessage)

module.exports = router
