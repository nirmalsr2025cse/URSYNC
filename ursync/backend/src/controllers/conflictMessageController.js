// src/controllers/conflictMessageController.js
// Handles conflict chat messages, participant access verification, read markers, and rate limiting.
const ConflictMessage = require('../models/ConflictMessage')
const { checkUserAccess, getConflictParticipants } = require('../services/conflictParticipantService')

// ── Configuration Constants ──────────────────────────────────────────────────
const CONFLICT_ID_REGEX = /^CNF-\d+$/
const MAX_MESSAGES_PER_MINUTE = 20
const RATE_LIMIT_WINDOW_MS = 60 * 1000
const MAX_MESSAGE_LENGTH = 1000
const DEFAULT_HISTORY_SAFETY_CAP = 1000

// In-memory sliding window rate limiter: Map<userId_or_email, timestamp[]>
const postRateLimiterMap = new Map()

/**
 * Validates rate limit for posting.
 * @param {string} userKey - User identifier (ID or email).
 * @returns {boolean} True if within limit, false if exceeded.
 */
function checkRateLimit(userKey) {
  const now = Date.now()
  const windowStart = now - RATE_LIMIT_WINDOW_MS

  let timestamps = postRateLimiterMap.get(userKey) || []
  timestamps = timestamps.filter((t) => t > windowStart)

  if (timestamps.length >= MAX_MESSAGES_PER_MINUTE) {
    postRateLimiterMap.set(userKey, timestamps)
    return false
  }

  timestamps.push(now)
  postRateLimiterMap.set(userKey, timestamps)
  return true
}

/**
 * Resets rate limit map (useful for automated testing).
 */
function resetRateLimiter() {
  postRateLimiterMap.clear()
}

/**
 * GET /api/conflict-messages/:conflictId
 * Retrieves message history in chronological order (oldest first).
 * Supports cursor pagination (?after=ISO_DATE and ?before=ISO_DATE) and safety cap.
 */
async function getMessages(req, res) {
  try {
    const { conflictId } = req.params
    if (!CONFLICT_ID_REGEX.test(conflictId)) {
      return res.status(400).json({ message: 'Invalid conflict ID format. Expected CNF-XXXX.' })
    }

    const access = await checkUserAccess(req.user, conflictId)
    if (!access.allowed) {
      return res.status(access.statusCode || 403).json({ message: access.reason })
    }

    const filter = { conflictId }

    if (req.query.after) {
      const afterDate = new Date(req.query.after)
      if (!isNaN(afterDate.getTime())) {
        filter.createdAt = { $gt: afterDate }
      }
    } else if (req.query.before) {
      const beforeDate = new Date(req.query.before)
      if (!isNaN(beforeDate.getTime())) {
        filter.createdAt = { $lt: beforeDate }
      }
    }

    const limit = Math.min(
      parseInt(req.query.limit, 10) || DEFAULT_HISTORY_SAFETY_CAP,
      DEFAULT_HISTORY_SAFETY_CAP
    )

    const totalMatching = await ConflictMessage.countDocuments(filter)
    const messages = await ConflictMessage.find(filter)
      .sort({ createdAt: 1 })
      .limit(limit)
      .lean()

    const truncated = totalMatching > limit

    return res.json({
      conflictId,
      messages: messages.map((m) => ({
        id: m._id.toString(),
        conflictId: m.conflictId,
        senderEmail: m.senderEmail,
        senderName: m.senderName,
        senderRole: m.senderRole,
        senderDepartmentId: m.senderDepartmentId,
        senderDepartmentName: m.senderDepartmentName,
        senderTag: m.senderTag,
        text: m.text,
        readBy: m.readBy || [],
        createdAt: m.createdAt,
      })),
      total: totalMatching,
      truncated,
    })
  } catch (err) {
    console.error('[ConflictMessage] getMessages error:', err)
    return res.status(500).json({ message: 'Failed to retrieve conflict messages.' })
  }
}

/**
 * POST /api/conflict-messages/:conflictId
 * Saves a new message. Enforces access, conflict status, rate limiting, and plain-text validation.
 * Sender identity is strictly bound to req.user on the server.
 */
async function postMessage(req, res) {
  try {
    const { conflictId } = req.params
    if (!CONFLICT_ID_REGEX.test(conflictId)) {
      return res.status(400).json({ message: 'Invalid conflict ID format. Expected CNF-XXXX.' })
    }

    const access = await checkUserAccess(req.user, conflictId)
    if (!access.allowed) {
      return res.status(access.statusCode || 403).json({ message: access.reason })
    }

    // A resolved conflict is read-only for everyone, including Administrator
    if (access.conflict.status === 'Resolved') {
      return res.status(400).json({
        message: 'This conflict has been resolved. The conversation is permanently read-only.',
      })
    }

    // Rate limit check
    const userKey = req.user._id ? req.user._id.toString() : req.user.email
    if (!checkRateLimit(userKey)) {
      return res.status(429).json({
        message: 'Rate limit exceeded. You can post a maximum of 20 messages per minute.',
      })
    }

    // Message text validation
    const rawText = req.body?.text
    if (typeof rawText !== 'string') {
      return res.status(400).json({ message: 'Message text must be a string.' })
    }

    // Strip HTML tags and trim
    const sanitizedText = rawText.replace(/<[^>]*>?/gm, '').trim()

    if (!sanitizedText) {
      return res.status(400).json({ message: 'Message text cannot be empty.' })
    }

    if (sanitizedText.length > MAX_MESSAGE_LENGTH) {
      return res.status(400).json({
        message: `Message text cannot exceed ${MAX_MESSAGE_LENGTH} characters (received ${sanitizedText.length}).`,
      })
    }

    // Save message with sender identity snapshot strictly from authenticated user
    const message = await ConflictMessage.create({
      conflictId,
      senderEmail: access.senderInfo.email,
      senderName: access.senderInfo.name,
      senderRole: access.senderInfo.role,
      senderDepartmentId: access.senderInfo.departmentId,
      senderDepartmentName: access.senderInfo.departmentName,
      senderTag: access.senderInfo.tag,
      text: sanitizedText,
      readBy: [access.senderInfo.email],
    })

    return res.status(201).json({
      id: message._id.toString(),
      conflictId: message.conflictId,
      senderEmail: message.senderEmail,
      senderName: message.senderName,
      senderRole: message.senderRole,
      senderDepartmentId: message.senderDepartmentId,
      senderDepartmentName: message.senderDepartmentName,
      senderTag: message.senderTag,
      text: message.text,
      readBy: message.readBy,
      createdAt: message.createdAt,
    })
  } catch (err) {
    console.error('[ConflictMessage] postMessage error:', err)
    return res.status(500).json({ message: 'Failed to post conflict message.' })
  }
}

/**
 * POST /api/conflict-messages/:conflictId/read
 * Marks all messages of the conflict as read by the current user.
 */
async function markAsRead(req, res) {
  try {
    const { conflictId } = req.params
    if (!CONFLICT_ID_REGEX.test(conflictId)) {
      return res.status(400).json({ message: 'Invalid conflict ID format.' })
    }

    const access = await checkUserAccess(req.user, conflictId)
    if (!access.allowed) {
      return res.status(access.statusCode || 403).json({ message: access.reason })
    }

    const email = req.user.email.toLowerCase()
    const updateResult = await ConflictMessage.updateMany(
      { conflictId, readBy: { $ne: email } },
      { $addToSet: { readBy: email } }
    )

    return res.json({
      success: true,
      markedCount: updateResult.modifiedCount || 0,
    })
  } catch (err) {
    console.error('[ConflictMessage] markAsRead error:', err)
    return res.status(500).json({ message: 'Failed to mark messages as read.' })
  }
}

/**
 * GET /api/conflict-messages/:conflictId/unread-count
 * Returns the count of messages in this conflict that haven't been read by the current user.
 */
async function getUnreadCount(req, res) {
  try {
    const { conflictId } = req.params
    if (!CONFLICT_ID_REGEX.test(conflictId)) {
      return res.status(400).json({ message: 'Invalid conflict ID format.' })
    }

    const access = await checkUserAccess(req.user, conflictId)
    if (!access.allowed) {
      return res.status(access.statusCode || 403).json({ message: access.reason })
    }

    const email = req.user.email.toLowerCase()
    const unreadCount = await ConflictMessage.countDocuments({
      conflictId,
      readBy: { $ne: email },
    })

    return res.json({
      conflictId,
      unreadCount,
    })
  } catch (err) {
    console.error('[ConflictMessage] getUnreadCount error:', err)
    return res.status(500).json({ message: 'Failed to get unread count.' })
  }
}

/**
 * GET /api/conflict-messages/:conflictId/participants
 * Returns the list of authorized conversation members (Department Heads + Administrators).
 */
async function getParticipants(req, res) {
  try {
    const { conflictId } = req.params
    if (!CONFLICT_ID_REGEX.test(conflictId)) {
      return res.status(400).json({ message: 'Invalid conflict ID format.' })
    }

    const access = await checkUserAccess(req.user, conflictId)
    if (!access.allowed) {
      return res.status(access.statusCode || 403).json({ message: access.reason })
    }

    return res.json({
      conflictId,
      participants: access.participants,
    })
  } catch (err) {
    console.error('[ConflictMessage] getParticipants error:', err)
    return res.status(500).json({ message: 'Failed to retrieve chat participants.' })
  }
}

module.exports = {
  getMessages,
  postMessage,
  markAsRead,
  getUnreadCount,
  getParticipants,
  resetRateLimiter,
}
