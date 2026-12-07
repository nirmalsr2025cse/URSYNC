// src/controllers/notificationController.js
const Notification = require('../models/Notification')
const Department = require('../models/Department')

async function getUserDeptName(req) {
  if (req.user?.departmentId && req.user.departmentId.name) {
    return req.user.departmentId.name
  }
  if (req.user?.departmentId) {
    const dept = await Department.findById(req.user.departmentId).lean()
    return dept?.name || null
  }
  return req.user?.department || null
}

/**
 * GET /api/notifications
 * Returns notifications for the current user based on role and department.
 */
async function getNotifications(req, res) {
  try {
    const userRole = String(req.role || '').toLowerCase()
    const isAdministrator = userRole === 'administrator'
    const userDept = await getUserDeptName(req)

    const query = {}

    if (isAdministrator) {
      query.$or = [
        { recipientRole: 'administrator' },
        { recipientRole: 'all' },
        { recipientUserId: req.user?._id },
      ]
    } else {
      // Department Head or employee
      const conditions = [
        { recipientRole: 'all' },
        { recipientUserId: req.user?._id },
      ]
      if (userDept) {
        conditions.push({
          recipientDepartment: new RegExp(`^${userDept.trim()}$`, 'i'),
        })
      }
      query.$or = conditions
    }

    const notifications = await Notification.find(query)
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()

    const unreadCount = notifications.filter((n) => n.status === 'unread').length

    return res.status(200).json({
      success: true,
      notifications,
      unreadCount,
    })
  } catch (err) {
    console.error('getNotifications error:', err)
    return res.status(500).json({ success: false, message: 'Failed to fetch notifications.' })
  }
}

/**
 * PATCH /api/notifications/:id/read
 * Mark a single notification as read.
 */
async function markAsRead(req, res) {
  try {
    const { id } = req.params
    const notif = await Notification.findByIdAndUpdate(
      id,
      { status: 'read' },
      { new: true }
    )
    if (!notif) {
      return res.status(404).json({ success: false, message: 'Notification not found.' })
    }
    return res.status(200).json({ success: true, notification: notif })
  } catch (err) {
    console.error('markAsRead error:', err)
    return res.status(500).json({ success: false, message: 'Failed to mark as read.' })
  }
}

/**
 * POST /api/notifications/mark-all-read
 * Mark all notifications for this user/dept as read.
 */
async function markAllAsRead(req, res) {
  try {
    const userRole = String(req.role || '').toLowerCase()
    const isAdministrator = userRole === 'administrator'
    const userDept = await getUserDeptName(req)

    const query = { status: 'unread' }

    if (isAdministrator) {
      query.$or = [
        { recipientRole: 'administrator' },
        { recipientRole: 'all' },
        { recipientUserId: req.user?._id },
      ]
    } else {
      const conditions = [
        { recipientRole: 'all' },
        { recipientUserId: req.user?._id },
      ]
      if (userDept) {
        conditions.push({
          recipientDepartment: new RegExp(`^${userDept.trim()}$`, 'i'),
        })
      }
      query.$or = conditions
    }

    await Notification.updateMany(query, { status: 'read' })

    return res.status(200).json({ success: true, message: 'All notifications marked as read.' })
  } catch (err) {
    console.error('markAllAsRead error:', err)
    return res.status(500).json({ success: false, message: 'Failed to mark all as read.' })
  }
}

module.exports = {
  getNotifications,
  markAsRead,
  markAllAsRead,
}
