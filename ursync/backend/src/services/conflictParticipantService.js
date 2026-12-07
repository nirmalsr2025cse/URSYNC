// src/services/conflictParticipantService.js
// Resolves participants and enforces access rules for tender conflict chats.
// Strictly additive — reads from existing models without modifying them.
const mongoose = require('mongoose')
const Conflict = require('../models/Conflict')
const Tender = require('../models/Tender')
const Department = require('../models/Department')
const User = require('../models/User')
const Role = require('../models/Role')

/**
 * Extracts all unique department ObjectIds involved in a given conflict.
 * Handles conflicts involving any number of tenders / departments.
 *
 * @param {Object} conflict - The Conflict mongoose document or lean object.
 * @returns {Promise<mongoose.Types.ObjectId[]>} Array of unique department ObjectIds.
 */
async function resolveInvolvedDepartmentIds(conflict) {
  const tenderSnapshots = [conflict.tender1, conflict.tender2].filter(Boolean)
  const deptIdSet = new Set()

  for (const t of tenderSnapshots) {
    if (t.departmentId) {
      deptIdSet.add(t.departmentId.toString())
      continue
    }

    // Fallback: look up tender by tenderCode to retrieve departmentId
    if (t.tenderCode) {
      const liveTender = await Tender.findOne({ tenderCode: t.tenderCode }).select('departmentId').lean()
      if (liveTender?.departmentId) {
        deptIdSet.add(liveTender.departmentId.toString())
        continue
      }
    }

    // Fallback: look up department by name
    if (t.department && t.department !== 'Unknown') {
      const liveDept = await Department.findOne({ name: t.department }).select('_id').lean()
      if (liveDept?._id) {
        deptIdSet.add(liveDept._id.toString())
      }
    }
  }

  return Array.from(deptIdSet).map((idStr) => new mongoose.Types.ObjectId(idStr))
}

/**
 * Returns full participant info for a conflict conversation:
 * - Administrators (all active system administrators)
 * - Department Heads of all departments involved in the conflict
 *
 * @param {string|Object} conflictIdOrDoc
 * @returns {Promise<{ conflict: Object, involvedDepartmentIds: string[], participants: Array }>}
 */
async function getConflictParticipants(conflictIdOrDoc) {
  let conflict
  if (typeof conflictIdOrDoc === 'string') {
    conflict = await Conflict.findOne({ conflictId: conflictIdOrDoc }).lean()
  } else {
    conflict = conflictIdOrDoc
  }

  if (!conflict) {
    return null
  }

  const involvedDeptObjectIds = await resolveInvolvedDepartmentIds(conflict)
  const involvedDeptIdStrings = involvedDeptObjectIds.map((id) => id.toString())

  // Find Role documents for administrator and department_head
  const [adminRole, deptHeadRole] = await Promise.all([
    Role.findOne({ name: 'administrator' }).lean(),
    Role.findOne({ name: 'department_head' }).lean(),
  ])

  const queries = []

  // Active Administrators
  if (adminRole?._id) {
    queries.push(
      User.find({
        roleId: adminRole._id,
        status: 'Active',
        isDeleted: false,
      })
        .select('fullName email departmentId')
        .populate('departmentId', 'name code')
        .lean()
    )
  } else {
    queries.push(Promise.resolve([]))
  }

  // Active Department Heads belonging to involved departments
  if (deptHeadRole?._id && involvedDeptObjectIds.length > 0) {
    queries.push(
      User.find({
        roleId: deptHeadRole._id,
        departmentId: { $in: involvedDeptObjectIds },
        status: 'Active',
        isDeleted: false,
      })
        .select('fullName email departmentId')
        .populate('departmentId', 'name code')
        .lean()
    )
  } else {
    queries.push(Promise.resolve([]))
  }

  const [admins, deptHeads] = await Promise.all(queries)

  const participants = []

  for (const adm of admins) {
    participants.push({
      name: adm.fullName,
      email: adm.email.toLowerCase(),
      role: 'Administrator',
      department: 'State Administration',
      departmentId: null,
      tag: 'Administrator',
    })
  }

  for (const dh of deptHeads) {
    const deptName = dh.departmentId?.name || 'Department'
    participants.push({
      name: dh.fullName,
      email: dh.email.toLowerCase(),
      role: 'Department Head',
      department: deptName,
      departmentId: dh.departmentId?._id ? dh.departmentId._id.toString() : null,
      tag: `${deptName} · Department Head`,
    })
  }

  return {
    conflict,
    involvedDepartmentIds: involvedDeptIdStrings,
    participants,
  }
}

/**
 * Checks if the requesting authenticated user has access to this conflict chat.
 *
 * Rules:
 * - Administrator: Always allowed in every conflict chat.
 * - Department Head: Allowed ONLY if their department is involved in the conflict.
 * - All other roles (employee, public, financial, tender authority): Not allowed (403).
 *
 * @param {Object} reqUser - The authenticated req.user populated with roleId and departmentId.
 * @param {string|Object} conflictIdOrDoc - Conflict ID or document.
 * @returns {Promise<{ allowed: boolean, statusCode?: number, reason?: string, senderInfo?: Object, conflict?: Object }>}
 */
async function checkUserAccess(reqUser, conflictIdOrDoc) {
  if (!reqUser) {
    return { allowed: false, statusCode: 401, reason: 'Authentication required.' }
  }

  const details = await getConflictParticipants(conflictIdOrDoc)
  if (!details) {
    return { allowed: false, statusCode: 404, reason: 'Conflict not found.' }
  }

  const { conflict, involvedDepartmentIds, participants } = details

  // Resolve user role name
  const userRoleName = (reqUser.roleId?.name || reqUser.role || '').toLowerCase()

  // 1. Administrator
  if (userRoleName === 'administrator') {
    return {
      allowed: true,
      conflict,
      involvedDepartmentIds,
      participants,
      senderInfo: {
        email: reqUser.email.toLowerCase(),
        name: reqUser.fullName,
        role: 'Administrator',
        departmentId: null,
        departmentName: '',
        tag: 'Administrator',
      },
    }
  }

  // 2. Department Head
  if (userRoleName === 'department_head') {
    const userDeptId = reqUser.departmentId?._id
      ? reqUser.departmentId._id.toString()
      : reqUser.departmentId
      ? reqUser.departmentId.toString()
      : null

    if (userDeptId && involvedDepartmentIds.includes(userDeptId)) {
      const deptName = reqUser.departmentId?.name || 'Department'
      return {
        allowed: true,
        conflict,
        involvedDepartmentIds,
        participants,
        senderInfo: {
          email: reqUser.email.toLowerCase(),
          name: reqUser.fullName,
          role: 'Department Head',
          departmentId: reqUser.departmentId?._id || reqUser.departmentId,
          departmentName: deptName,
          tag: `${deptName} · Department Head`,
        },
      }
    }

    return {
      allowed: false,
      statusCode: 403,
      reason: 'Access denied. You are not a Department Head for any department involved in this conflict.',
      conflict,
      participants,
    }
  }

  // 3. Other roles
  return {
    allowed: false,
    statusCode: 403,
    reason: 'Access denied. Only involved Department Heads and Administrators can participate in conflict discussions.',
    conflict,
    participants,
  }
}

module.exports = {
  resolveInvolvedDepartmentIds,
  getConflictParticipants,
  checkUserAccess,
}
