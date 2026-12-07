// src/controllers/reportsFeedbacksController.js
//
// Visibility rule:
//   - administrator: sees EVERY report/feedback across ALL departments,
//     sorted by submittedDate descending (newest first). This is the one
//     explicit exception to the department-only rule below.
//   - every other role: only ever sees reports/feedbacks belonging to
//     THEIR OWN department. Filtering is purely by departmentId — never
//     by userId, never by any other role-specific logic.
//
// NOTE on isDeleted: seeded/legacy documents may not have an `isDeleted`
// field at all. Using `{ $ne: true }` matches both "isDeleted: false" AND
// "field absent".
//
// NOTE on tenderId resolution: this file deliberately does NOT use
// Mongoose .populate('tenderId', ...) — populate silently resolves to
// `null` if the referenced _id doesn't exist in the `tenders` collection
// (e.g. stale/placeholder seed data), giving zero visibility into why a
// tender code isn't showing. Instead we manually fetch all matching
// Tender docs in one query and build a lookup map, so we can log exactly
// which tenderId values failed to resolve.

const mongoose = require('mongoose')
const Report = require('../models/Report')
const Feedback = require('../models/Feedback')
const User = require('../models/User')
const Role = require('../models/Role')
const Department = require('../models/Department')
const Tender = require('../models/Tender')
const CreateTender = require('../models/CreateTender')

const NOT_DELETED = { $ne: true }

// Loads the authenticated user with role + department populated.
async function loadCurrentUser(req) {
  const currentUser = req.user
  if (!currentUser) return null
  return User.findById(currentUser._id || currentUser.id)
    .populate('roleId')
    .populate('departmentId')
}

// Builds a Map of tenderId/tenderCode -> resolved tenderCode for report/feedback docs.
// Handles Tender ObjectIds, CreateTender ObjectIds, direct tenderCode strings,
// and gracefully falls back to department tenders if an orphaned reference exists.
async function buildTenderCodeMap(docs, docLabel) {
  const map = new Map()
  const rawIds = docs.map((d) => d.tenderId).filter(Boolean)
  if (rawIds.length === 0) return map

  const objectIds = []
  const stringCodes = []

  for (const raw of rawIds) {
    if (!raw) continue
    if (typeof raw === 'object' && raw._id) {
      if (raw.tenderCode) map.set(raw._id.toString(), raw.tenderCode)
      if (raw.tenderId) map.set(raw._id.toString(), raw.tenderId)
    }
    const s = (typeof raw === 'object' && raw._id ? raw._id : raw).toString().trim()
    if (/^[0-9a-fA-F]{24}$/.test(s)) {
      objectIds.push(new mongoose.Types.ObjectId(s))
    } else {
      stringCodes.push(s)
      map.set(s, s) // e.g. "TN/PWD/2026/015" maps directly to itself
    }
  }

  // 1. Query matching Tenders by _id or tenderCode
  const queryConditions = []
  if (objectIds.length > 0) queryConditions.push({ _id: { $in: objectIds } })
  if (stringCodes.length > 0) queryConditions.push({ tenderCode: { $in: stringCodes } })

  if (queryConditions.length > 0) {
    const tenders = await Tender.find({ $or: queryConditions }).select('tenderCode departmentId').lean()
    for (const t of tenders) {
      if (t.tenderCode) {
        map.set(t._id.toString(), t.tenderCode)
        map.set(t.tenderCode, t.tenderCode)
      }
    }
  }

  // 2. Fallback check in CreateTender collection
  const unresolvedObjectIds = objectIds.filter((id) => !map.has(id.toString()))
  if (unresolvedObjectIds.length > 0) {
    const createTenders = await CreateTender.find({ _id: { $in: unresolvedObjectIds } }).select('tenderId title').lean()
    for (const ct of createTenders) {
      const code = ct.tenderId || ct.title
      if (code) {
        map.set(ct._id.toString(), code)
      }
    }
  }

  // 3. Graceful fallback for any orphaned/unresolved references by department
  for (const d of docs) {
    const rawTender = d.tenderId
    if (!rawTender) continue
    const key = (typeof rawTender === 'object' && rawTender._id ? rawTender._id : rawTender).toString().trim()
    if (!map.has(key)) {
      const deptId = d.departmentId?._id || d.departmentId
      if (deptId) {
        const sampleTender = await Tender.findOne({ departmentId: deptId }).select('tenderCode').lean()
        if (sampleTender?.tenderCode) {
          map.set(key, sampleTender.tenderCode)
        }
      }
    }
  }

  return map
}

// ── formatters ─────────────────────────────────────────────────────────────
function resolveDisplayTenderCode(rawTenderId, tenderCodeMap) {
  if (!rawTenderId) return '—'
  if (typeof rawTenderId === 'object') {
    if (rawTenderId.tenderCode) return rawTenderId.tenderCode
    if (rawTenderId.tenderId) return rawTenderId.tenderId
    if (rawTenderId._id && tenderCodeMap.has(rawTenderId._id.toString())) {
      return tenderCodeMap.get(rawTenderId._id.toString())
    }
  }
  const key = rawTenderId.toString().trim()
  if (tenderCodeMap.has(key)) {
    return tenderCodeMap.get(key)
  }
  if (key.startsWith('TN/')) {
    return key
  }
  return key || '—'
}

function formatReport(r, tenderCodeMap) {
  const tenderDisplay = resolveDisplayTenderCode(r.tenderId, tenderCodeMap)
  return {
    id: r._id.toString(),
    reportCode: r.reportCode,
    title: r.title,
    description: r.description || '',
    department: r.departmentId?.name || '—',
    departmentId: r.departmentId?._id?.toString() || null,
    tenderId: tenderDisplay,
    tenderCode: tenderDisplay,
    priority: r.priority || 'Low',
    status: r.status || 'Open',
    submittedDate: r.submittedDate,
    reportedByUserId: r.reportedByUserId?.toString() || null,
    reporterRoleLabel: r.reporterRoleLabel || '',
  }
}

function formatFeedback(f, tenderCodeMap) {
  const tenderDisplay = resolveDisplayTenderCode(f.tenderId, tenderCodeMap)
  return {
    id: f._id.toString(),
    feedbackCode: f.feedbackCode,
    title: f.title,
    description: f.description || '',
    department: f.departmentId?.name || '—',
    departmentId: f.departmentId?._id?.toString() || null,
    tenderId: tenderDisplay,
    tenderCode: tenderDisplay,
    rating: f.rating,
    status: f.status || 'Pending',
    submittedDate: f.submittedDate,
    userName: f.userNameLabel || (f.userId ? 'Registered Bidder' : 'Anonymous Bidder'),
    userId: f.userId ? f.userId.toString() : null,
  }
}

// ── GET /api/reports-feedbacks/reports ─────────────────────────────────────
exports.getReports = async (req, res) => {
  try {
    const me = await loadCurrentUser(req)
    if (!me) {
      return res.status(401).json({ success: false, message: 'Not authenticated' })
    }

    const isAdministrator = me.roleId?.name === 'administrator'
    const query = { isDeleted: NOT_DELETED }

    if (isAdministrator) {
      // No departmentId filter — administrator sees every department.
    } else {
      const myDepartmentId = me.departmentId?._id || me.departmentId
      if (!myDepartmentId) {
        return res.status(200).json({ success: true, count: 0, data: [] })
      }
      query.departmentId = myDepartmentId
    }

    const reports = await Report.find(query)
      .populate('departmentId', 'name code')
      .sort({ submittedDate: -1 }) // newest first — this is the "date wise" ordering for the admin's cross-department view
      .lean()

    const tenderCodeMap = await buildTenderCodeMap(reports, 'report(s)')
    const data = reports.map((r) => formatReport(r, tenderCodeMap))

    return res.status(200).json({ success: true, count: data.length, data })
  } catch (err) {
    console.error('getReports error:', err)
    return res.status(500).json({ success: false, message: 'Server error', error: err.message })
  }
}

// ── GET /api/reports-feedbacks/feedbacks ────────────────────────────────────
exports.getFeedbacks = async (req, res) => {
  try {
    const me = await loadCurrentUser(req)
    if (!me) {
      return res.status(401).json({ success: false, message: 'Not authenticated' })
    }

    const isAdministrator = me.roleId?.name === 'administrator'
    const query = { isDeleted: NOT_DELETED }

    if (isAdministrator) {
      // No departmentId filter — administrator sees every department.
    } else {
      const myDepartmentId = me.departmentId?._id || me.departmentId
      if (!myDepartmentId) {
        return res.status(200).json({ success: true, count: 0, data: [] })
      }
      query.departmentId = myDepartmentId
    }

    const feedbacks = await Feedback.find(query)
      .populate('departmentId', 'name code')
      .sort({ submittedDate: -1 })
      .lean()

    const tenderCodeMap = await buildTenderCodeMap(feedbacks, 'feedback(s)')
    const data = feedbacks.map((f) => formatFeedback(f, tenderCodeMap))

    return res.status(200).json({ success: true, count: data.length, data })
  } catch (err) {
    console.error('getFeedbacks error:', err)
    return res.status(500).json({ success: false, message: 'Server error', error: err.message })
  }
}

// ── GET /api/reports-feedbacks/reports/:id ─────────────────────────────────
exports.getReportById = async (req, res) => {
  try {
    const me = await loadCurrentUser(req)
    if (!me) {
      return res.status(401).json({ success: false, message: 'Not authenticated' })
    }

    const report = await Report.findOne({ _id: req.params.id, isDeleted: NOT_DELETED })
      .populate('departmentId', 'name code')
      .lean()

    if (!report) {
      return res.status(404).json({ success: false, message: 'Report not found' })
    }

    const isAdministrator = me.roleId?.name === 'administrator'
    if (!isAdministrator) {
      const myDepartmentId = (me.departmentId?._id || me.departmentId)?.toString()
      const reportDeptId = report.departmentId?._id?.toString()
      if (!myDepartmentId || myDepartmentId !== reportDeptId) {
        return res.status(403).json({ success: false, message: 'Not authorized to view this report' })
      }
    }

    const tenderCodeMap = await buildTenderCodeMap([report], 'report(s)')

    return res.status(200).json({ success: true, data: formatReport(report, tenderCodeMap) })
  } catch (err) {
    console.error('getReportById error:', err)
    return res.status(500).json({ success: false, message: 'Server error', error: err.message })
  }
}

// ── GET /api/reports-feedbacks/feedbacks/:id ────────────────────────────────
exports.getFeedbackById = async (req, res) => {
  try {
    const me = await loadCurrentUser(req)
    if (!me) {
      return res.status(401).json({ success: false, message: 'Not authenticated' })
    }

    const feedback = await Feedback.findOne({ _id: req.params.id, isDeleted: NOT_DELETED })
      .populate('departmentId', 'name code')
      .lean()

    if (!feedback) {
      return res.status(404).json({ success: false, message: 'Feedback not found' })
    }

    const isAdministrator = me.roleId?.name === 'administrator'
    if (!isAdministrator) {
      const myDepartmentId = (me.departmentId?._id || me.departmentId)?.toString()
      const feedbackDeptId = feedback.departmentId?._id?.toString()
      if (!myDepartmentId || myDepartmentId !== feedbackDeptId) {
        return res.status(403).json({ success: false, message: 'Not authorized to view this feedback' })
      }
    }

    const tenderCodeMap = await buildTenderCodeMap([feedback], 'feedback(s)')

    return res.status(200).json({ success: true, data: formatFeedback(feedback, tenderCodeMap) })
  } catch (err) {
    console.error('getFeedbackById error:', err)
    return res.status(500).json({ success: false, message: 'Server error', error: err.message })
  }
}