// src/controllers/conflictController.js
/**
 * Conflict API Controller
 * -----------------------
 * Handles endpoints for listing conflicts and viewing granular details.
 *
 * Scoping:
 *   - Department Head: Scoped to conflicts involving their own department.
 *   - Administrator: Unrestricted visibility across all state departments.
 *
 * Shaping:
 *   - Reshapes documents to precisely match the interface expected by the UI.
 *   - Formats id, title, overview, reason, level, priority, tender1, tender2,
 *     location, timeDifferenceDays, impact array, summary, riskScore, overlapDays,
 *     distanceKm, conflictProbability, impact levels, plans, and bestPlan.
 */

const mongoose = require('mongoose')
const Conflict = require('../models/Conflict')
const Department = require('../models/Department')
const { runConflictDetection, autoRejectOngoingConflicts } = require('../services/conflictDetectionService')
const conflictNotificationService = require('../services/conflictNotificationService')

/**
 * Normalizes a Conflict document into the exact object shape required by the UI.
 */
function toUIConflict(doc, includeAllPlans = false) {
  const d = doc.toObject ? doc.toObject() : doc

  const rawPlans = Array.isArray(d.plans) ? d.plans : []
  const plans = rawPlans.map((p) => ({
    ...p,
    preservesPreviousConflict: Boolean(p.preservesPreviousConflict),
    supersedesPreviousConflict: p.preservesPreviousConflict ? false : Boolean(p.supersedesPreviousConflict || d.relatedConflictId),
    relatedConflictId: p.relatedConflictId || d.relatedConflictId || null,
    bufferGapDays: p.bufferGapDays || 0,
    ongoingAnalysis: p.ongoingAnalysis || null,
    ongoingTenders: Array.isArray(p.ongoingTenders) ? p.ongoingTenders : [],
    remainingTenders: Array.isArray(p.remainingTenders) ? p.remainingTenders : [],
    tender1Schedule: p.tender1Schedule || null,
    tender2Schedule: p.tender2Schedule || null,
    ongoingWarningSlide: p.ongoingWarningSlide || null,
    multiPhaseSchedule: Array.isArray(p.multiPhaseSchedule) ? p.multiPhaseSchedule : [],
    multiTenderChain: Array.isArray(p.multiTenderChain) ? p.multiTenderChain : [],
  }))

  const bestPlan = plans.length > 0 ? plans[0] : null
  const now = new Date()
  const isT1Started = Boolean(d.tender1?.isStarted || (d.tender1?.startDate && new Date(d.tender1.startDate) <= now))
  const isT2Started = Boolean(d.tender2?.isStarted || (d.tender2?.startDate && new Date(d.tender2.startDate) <= now))
  const isStartedConflict = isT1Started || isT2Started
  const autoRejectedDueToOngoing = Boolean(d.autoRejectedDueToOngoing || (isStartedConflict && d.status !== 'Resolved'))
  const effectiveStatus = isStartedConflict && d.status !== 'Resolved' ? 'Rejected' : d.status

  return {
    id: d.conflictId || d._id?.toString() || '',
    _id: d._id ? d._id.toString() : (d.conflictId || ''),
    conflictId: d.conflictId,
    pairKey: d.pairKey,
    status: effectiveStatus,
    level: d.level,
    priority: d.priority,
    title: d.title,
    overview: d.overview,
    reason: d.reason,
    riskScore: d.riskScore,
    conflictProbability: d.conflictProbability,
    method: d.method,
    distanceKm: d.distanceKm,
    distanceMeters: d.distanceMeters,
    overlapDays: d.overlapDays,
    timeDifferenceDays: d.timeDifferenceDays,
    trafficDelayImpact: d.trafficDelayImpact,
    constructionDelayImpact: d.constructionDelayImpact,
    overallImpact: d.overallImpact,
    impact: Array.isArray(d.impact) ? d.impact : [],
    summary: {
      locationMatch: Boolean(d.summary?.locationMatch),
      timelineMatch: Boolean(d.summary?.timelineMatch),
      resourceConflict: Boolean(d.summary?.resourceConflict),
      departmentConflict: Boolean(d.summary?.departmentConflict),
    },
    location: {
      district: d.location?.district || 'Tamil Nadu',
      taluk: d.location?.taluk || '',
      village: d.location?.village || '',
    },
    relatedConflictId: d.relatedConflictId || null,
    relatedConflictReason: d.relatedConflictReason || null,
    isRelatedConflict: Boolean(d.relatedConflictId && d.isRelatedConflict !== false),
    supersededByConflictId: d.supersededByConflictId || null,
    transferredTenders: Array.isArray(d.transferredTenders) ? d.transferredTenders : [],
    isCombinedConflict: Boolean(d.isCombinedConflict && Array.isArray(d.combinedFromConflictIds) && d.combinedFromConflictIds.length > 0),
    combinedFromConflictIds: Array.isArray(d.combinedFromConflictIds) ? d.combinedFromConflictIds : [],
    combinedTenderCount: d.combinedTenderCount || (Array.isArray(d.tenders) && d.tenders.length > 0 ? d.tenders.length : 2),
    combinationNote: d.combinationNote || null,
    relatedConflictStatus: d.relatedConflictStatus || null,
    relatedTenderCode: d.relatedTenderCode || null,
    relatedTenderStartedOrEnded: Boolean(d.relatedTenderStartedOrEnded),
    autoRejectedDueToOngoing,
    ongoingTenderCodes: Array.isArray(d.ongoingTenderCodes) && d.ongoingTenderCodes.length > 0
      ? d.ongoingTenderCodes
      : [isT1Started ? d.tender1?.tenderCode : null, isT2Started ? d.tender2?.tenderCode : null].filter(Boolean),
    hasOngoingTender: isT1Started || isT2Started || autoRejectedDueToOngoing,
    hasMultiTenderChain: Boolean(d.hasMultiTenderChain),
    chainDescription: d.chainDescription || null,
    multiTenderChain: Array.isArray(d.multiTenderChain) ? d.multiTenderChain : [],
    ongoingWarningSlide: d.ongoingWarningSlide || (
      (isT1Started || isT2Started || autoRejectedDueToOngoing || (Array.isArray(d.ongoingTenderCodes) && d.ongoingTenderCodes.length > 0))
        ? `${(Array.isArray(d.ongoingTenderCodes) && d.ongoingTenderCodes[0]) || (isT1Started ? d.tender1?.tenderCode : d.tender2?.tenderCode) || 'Tender'} is ongoing now . So , The Tenders in this conflict will start in Newly created Date .`
        : null
    ),
    tender1: {
      id: d.tender1?.tenderId?.toString() || '',
      tenderCode: d.tender1?.tenderCode || '',
      name: d.tender1?.name || '',
      department: d.tender1?.department || '',
      category: d.tender1?.category || '',
      district: d.tender1?.district || '',
      location: d.tender1?.location || '',
      taluk: d.tender1?.taluk || '',
      village: d.tender1?.village || '',
      latitude: d.tender1?.latitude,
      longitude: d.tender1?.longitude,
      startDate: d.tender1?.startDate,
      closingDate: d.tender1?.closingDate,
      duration: d.tender1?.duration || '',
      estimatedValue: d.tender1?.estimatedValue || 0,
      isStarted: isT1Started,
      canReschedule: !isT1Started,
      transferredFromConflictId: d.tender1?.transferredFromConflictId || null,
      lockedReason: isT1Started ? (d.tender1?.lockedReason || `Project commenced on site (${new Date(d.tender1.startDate).toISOString().split('T')[0]}). Cannot be rescheduled.`) : null,
      workingTimeRange: d.tender1?.workingTimeRange || null,
      dailyShift: d.tender1?.dailyShift || null,
      workingHoursPerDay: d.tender1?.workingHoursPerDay || null,
      workingDays: d.tender1?.workingDays || null,
      workMode: d.tender1?.workMode || null,
      workZone: d.tender1?.workZone || null,
      executionPhase: d.tender1?.executionPhase || null,
      bufferGapDays: d.tender1?.bufferGapDays || 0,
    },
    tender2: {
      id: d.tender2?.tenderId?.toString() || '',
      tenderCode: d.tender2?.tenderCode || '',
      name: d.tender2?.name || '',
      department: d.tender2?.department || '',
      category: d.tender2?.category || '',
      district: d.tender2?.district || '',
      location: d.tender2?.location || '',
      taluk: d.tender2?.taluk || '',
      village: d.tender2?.village || '',
      latitude: d.tender2?.latitude,
      longitude: d.tender2?.longitude,
      startDate: d.tender2?.startDate,
      closingDate: d.tender2?.closingDate,
      duration: d.tender2?.duration || '',
      estimatedValue: d.tender2?.estimatedValue || 0,
      isStarted: isT2Started,
      canReschedule: !isT2Started,
      transferredFromConflictId: d.tender2?.transferredFromConflictId || null,
      lockedReason: isT2Started ? (d.tender2?.lockedReason || `Project commenced on site (${new Date(d.tender2.startDate).toISOString().split('T')[0]}). Cannot be rescheduled.`) : null,
      workingTimeRange: d.tender2?.workingTimeRange || null,
      dailyShift: d.tender2?.dailyShift || null,
      workingHoursPerDay: d.tender2?.workingHoursPerDay || null,
      workingDays: d.tender2?.workingDays || null,
      workMode: d.tender2?.workMode || null,
      workZone: d.tender2?.workZone || null,
      executionPhase: d.tender2?.executionPhase || null,
      bufferGapDays: d.tender2?.bufferGapDays || 0,
    },
    tenders: (Array.isArray(d.tenders) && d.tenders.length > 0)
      ? d.tenders.map((t, idx) => {
          const tStarted = Boolean(t.isStarted || (t.startDate && new Date(t.startDate) <= now))
          const tEnded = Boolean(t.closingDate && new Date(t.closingDate) <= now)
          return {
            id: t.tenderId?.toString() || `tender-${idx}`,
            tenderCode: t.tenderCode || '',
            name: t.name || t.title || '',
            department: t.department || 'Department',
            category: t.category || 'Works',
            district: t.district || 'Tamil Nadu',
            location: t.location || '',
            taluk: t.taluk || '',
            village: t.village || '',
            startDate: t.startDate,
            closingDate: t.closingDate,
            duration: t.duration || '',
            estimatedValue: t.estimatedValue || 0,
            isStarted: tStarted,
            isEnded: tEnded,
            canReschedule: !tStarted,
            transferredFromConflictId: t.transferredFromConflictId || null,
            lockedReason: tStarted ? (t.lockedReason || `Project commenced on site (${new Date(t.startDate).toISOString().split('T')[0]}). Locked.`) : null,
          }
        })
      : [d.tender1, d.tender2].filter(Boolean).map((t, idx) => {
          const tStarted = Boolean(t.isStarted || (t.startDate && new Date(t.startDate) <= now))
          const tEnded = Boolean(t.closingDate && new Date(t.closingDate) <= now)
          return {
            id: t.tenderId?.toString() || `tender-${idx}`,
            tenderCode: t.tenderCode || '',
            name: t.name || t.title || '',
            department: t.department || 'Department',
            category: t.category || 'Works',
            district: t.district || 'Tamil Nadu',
            location: t.location || '',
            taluk: t.taluk || '',
            village: t.village || '',
            startDate: t.startDate,
            closingDate: t.closingDate,
            duration: t.duration || '',
            estimatedValue: t.estimatedValue || 0,
            isStarted: tStarted,
            isEnded: tEnded,
            canReschedule: !tStarted,
            transferredFromConflictId: t.transferredFromConflictId || null,
            lockedReason: tStarted ? (t.lockedReason || `Project commenced on site (${new Date(t.startDate).toISOString().split('T')[0]}). Locked.`) : null,
          }
        }),
    plans,
    planCount: rawPlans.length,
    bestPlan,
    appliedPlan: d.appliedPlan || null,
    planCreationMode: d.planCreationMode || (d.isManuallyCreatedPlan ? 'Manual' : (d.appliedPlan ? 'AI' : 'None')),
    isManuallyCreatedPlan: Boolean(d.isManuallyCreatedPlan || d.planCreationMode === 'Manual'),
    manualPlanType: d.manualPlanType || d.appliedPlan?.manualPlanType || null,
    manualPlanDetails: d.manualPlanDetails || null,
    departmentApprovals: Array.isArray(d.departmentApprovals) ? d.departmentApprovals : [],
    interDeptApprovalStatus: d.interDeptApprovalStatus || 'None',
    isSameDepartment: Boolean(
      d.tender1?.department &&
      d.tender2?.department &&
      d.tender1.department.trim().toLowerCase() === d.tender2.department.trim().toLowerCase()
    ),
    allDeptsApproved: Boolean(
      d.interDeptApprovalStatus === 'AllDeptsApproved' ||
      (Array.isArray(d.departmentApprovals) &&
        d.departmentApprovals.length > 0 &&
        d.departmentApprovals.every((x) => x.approved)) ||
      (d.tender1?.department &&
        d.tender2?.department &&
        d.tender1.department.trim().toLowerCase() === d.tender2.department.trim().toLowerCase())
    ),
    resolvedAt: d.resolvedAt || null,
    resolvedReason: d.resolvedReason || null,
    rejectedAt: d.rejectedAt || null,
    rejectedReason: d.rejectedReason || null,
    recheckRequestedAt: d.recheckRequestedAt || null,
    recheckReason: d.recheckReason || null,
    scheduleChangeHistory: Array.isArray(d.scheduleChangeHistory) ? d.scheduleChangeHistory : [],
    lastUpdated: d.lastUpdated || d.updatedAt || new Date().toISOString(),
  }
}

/**
 * GET /api/conflicts
 * Query: status (Pending | Active | Resolved | Rejected | Rechecking | all), page, limit
 */
async function getConflicts(req, res) {
  try {
    // 0. Auto-reject conflicts where tenders have commenced on site
    await autoRejectOngoingConflicts().catch((err) =>
      console.error('autoRejectOngoingConflicts error in getConflicts:', err)
    )

    const { status = 'all', page, limit } = req.query
    const query = {}

    // 1. Status Filter
    if (status && status.toLowerCase() !== 'all') {
      const s = status.trim()
      const userRole = String(req.role || '').toLowerCase()
      const isAdministrator = userRole === 'administrator'

      if (s.toLowerCase() === 'deleted') {
        // Soft-deleted conflicts must never be shown in UI anywhere
        return res.status(200).json({ success: true, conflicts: [], data: [], total: 0 })
      }

      if (isAdministrator && (s.toLowerCase() === 'pending' || s.toLowerCase() === 'active')) {
        query.status = { $in: ['Pending', 'Active', 'Rechecking', 'Requested'] }
      } else if (s.toLowerCase() === 'pending' || s.toLowerCase() === 'active') {
        query.status = { $in: ['Pending', 'Active'] }
      } else {
        query.status = s
      }
    } else {
      query.status = { $ne: 'Deleted' }
    }

    // 2. Role-based Department Scoping
    // Department Head / Employee: only see conflicts involving their own department
    const userRole = String(req.role || '').toLowerCase()
    const isAdministrator = userRole === 'administrator'

    if (!isAdministrator && req.user) {
      let deptName = null
      if (req.user.departmentId && req.user.departmentId.name) {
        deptName = req.user.departmentId.name
      } else if (req.user.departmentId) {
        const deptDoc = await Department.findById(req.user.departmentId).lean()
        deptName = deptDoc?.name
      }

      if (deptName) {
        query.$or = [
          { 'tender1.department': deptName },
          { 'tender2.department': deptName },
          { 'tender1.departmentId': req.user.departmentId },
          { 'tender2.departmentId': req.user.departmentId },
        ]
      }
    }

    // 3. Execution & Sorting (Sorted by highest riskScore first)
    const findQuery = Conflict.find(query).sort({ riskScore: -1, createdAt: -1 })

    // Fetch active non-deleted conflict IDs to validate relatedConflictId references
    const activeConflicts = await Conflict.find({ status: { $ne: 'Deleted' } }).select('conflictId').lean()
    const activeConflictIdSet = new Set(activeConflicts.map((c) => c.conflictId))

    const sanitizeRelatedConflict = (doc) => {
      if (doc && doc.relatedConflictId && !activeConflictIdSet.has(doc.relatedConflictId)) {
        doc.relatedConflictId = null
        doc.isRelatedConflict = false
        doc.relatedConflictReason = null
      }
      return doc
    }

    // Optional server-side pagination if params supplied
    if (page && limit) {
      const pageNum = Math.max(1, parseInt(page, 10))
      const limitNum = Math.max(1, parseInt(limit, 10))
      const total = await Conflict.countDocuments(query)

      const docs = await findQuery.skip((pageNum - 1) * limitNum).limit(limitNum)
      const data = docs.map((doc) => toUIConflict(sanitizeRelatedConflict(doc), false))

      return res.status(200).json({
        success: true,
        conflicts: data,
        data,
        total,
        page: pageNum,
        totalPages: Math.ceil(total / limitNum),
      })
    }

    // Default: return all matching for responsive frontend client-side pagination
    const docs = await findQuery
    const data = docs.map((doc) => toUIConflict(sanitizeRelatedConflict(doc), false))

    return res.status(200).json({
      success: true,
      conflicts: data,
      data,
      total: data.length,
    })
  } catch (err) {
    console.error('getConflicts error:', err)
    return res.status(500).json({ success: false, message: 'Failed to retrieve conflicts.' })
  }
}

/**
 * GET /api/conflicts/:conflictId
 * Query: allPlans=true
 */
async function getConflictById(req, res) {
  try {
    const { conflictId } = req.params
    const includeAllPlans = req.query.allPlans === 'true' || req.query.allPlans === '1'

    // Match by conflictId (e.g. "CNF-1001") or MongoDB _id
    const query = {
      $or: [
        { conflictId: conflictId },
      ],
    }

    if (conflictId.match(/^[0-9a-fA-F]{24}$/)) {
      query.$or.push({ _id: conflictId })
    }

    const doc = await Conflict.findOne(query)
    if (!doc || doc.status === 'Deleted') {
      return res.status(404).json({ success: false, message: `Conflict "${conflictId}" not found.` })
    }

    // Auto-reject if work has commenced and status is still unresolved
    const now = new Date()
    const isT1Started = Boolean(doc.tender1?.isStarted || (doc.tender1?.startDate && new Date(doc.tender1.startDate) <= now))
    const isT2Started = Boolean(doc.tender2?.isStarted || (doc.tender2?.startDate && new Date(doc.tender2.startDate) <= now))
    if ((isT1Started || isT2Started) && ['Active', 'Pending', 'Requested', 'Rechecking'].includes(doc.status)) {
      doc.status = 'Rejected'
      doc.autoRejectedDueToOngoing = true
      doc.rejectedAt = new Date()
      doc.rejectedReason = 'Automatically rejected: Work has commenced on site for one or more involved tenders.'
      await doc.save()
    }

    // Department Head check
    const userRole = String(req.role || '').toLowerCase()
    const isAdministrator = userRole === 'administrator'

    if (!isAdministrator && req.user) {
      let deptName = req.user.departmentId?.name
      if (!deptName && req.user.departmentId) {
        const deptDoc = await Department.findById(req.user.departmentId).lean()
        deptName = deptDoc?.name
      }

      if (deptName) {
        const involvesDept =
          doc.tender1?.department === deptName ||
          doc.tender2?.department === deptName ||
          String(doc.tender1?.departmentId) === String(req.user.departmentId) ||
          String(doc.tender2?.departmentId) === String(req.user.departmentId)

        if (!involvesDept) {
          return res.status(403).json({ success: false, message: 'Access denied to conflict details for another department.' })
        }
      }
    }

    const formatted = toUIConflict(doc, includeAllPlans)

    // Lookup real-time status of related conflict if linked
    const targetRelId = doc.relatedConflictId
    let relDoc = null
    if (targetRelId) {
      relDoc = await Conflict.findOne({
        conflictId: targetRelId,
        status: { $ne: 'Deleted' },
      }).lean()
    }

    if (!relDoc) {
      // Find any other pending/recheck conflict sharing a tender
      const myCodes = [doc.tender1?.tenderCode, doc.tender2?.tenderCode].filter(Boolean)
      relDoc = await Conflict.findOne({
        _id: { $ne: doc._id },
        status: { $in: ['Pending', 'Active', 'Rechecking'] },
        $or: [
          { 'tender1.tenderCode': { $in: myCodes } },
          { 'tender2.tenderCode': { $in: myCodes } },
          { relatedConflictId: doc.conflictId },
        ],
      }).lean()
    }

    if (relDoc) {
      formatted.relatedConflictId = relDoc.conflictId
      formatted.relatedConflictStatus = relDoc.status
      formatted.relatedConflictTitle = relDoc.title

      const docTenderCodes = [doc.tender1?.tenderCode, doc.tender2?.tenderCode].filter(Boolean)
      const relTenderCodes = [relDoc.tender1?.tenderCode, relDoc.tender2?.tenderCode].filter(Boolean)
      const sharedCode = docTenderCodes.find((c) => relTenderCodes.includes(c))
      formatted.relatedTenderCode = sharedCode || null

      let relTender = null
      if (relDoc.tender1?.tenderCode === sharedCode) relTender = relDoc.tender1
      else if (relDoc.tender2?.tenderCode === sharedCode) relTender = relDoc.tender2

      if (relTender) {
        const tStart = relTender.startDate ? new Date(relTender.startDate) : null
        const tEnd = relTender.closingDate ? new Date(relTender.closingDate) : null
        const isStarted = tStart && tStart <= now
        const isEnded = tEnd && tEnd <= now
        formatted.relatedTenderStartedOrEnded = Boolean(isStarted || isEnded)
        formatted.relatedTenderIsStarted = Boolean(isStarted)
        formatted.relatedTenderIsEnded = Boolean(isEnded)
      }

      // Can combine if BOTH are in Pending/Active/Rechecking
      const isCurPending = ['Pending', 'Active', 'Rechecking'].includes(formatted.status)
      const isRelPending = ['Pending', 'Active', 'Rechecking'].includes(relDoc.status)
      formatted.canCombineWithRelated = Boolean(isCurPending && isRelPending)
      formatted.isRelatedApproved = relDoc.status === 'Resolved'
    } else {
      formatted.relatedConflictId = null
      formatted.isRelatedConflict = false
      formatted.relatedConflictReason = null
      formatted.canCombineWithRelated = false
      formatted.isRelatedApproved = false
    }

    return res.status(200).json({
      success: true,
      conflict: formatted,
      data: formatted,
    })
  } catch (err) {
    console.error('getConflictById error:', err)
    return res.status(500).json({ success: false, message: 'Failed to load conflict details.' })
  }
}

/**
 * POST /api/conflicts/trigger-detection
 * Manual on-demand detection trigger (Restricted to Administrators)
 */
async function triggerDetection(req, res) {
  try {
    const summary = await runConflictDetection({ source: 'api-trigger', triggeredBy: req.user?.email })
    return res.status(200).json({
      success: true,
      message: 'Conflict detection routine completed.',
      summary,
    })
  } catch (err) {
    console.error('triggerDetection error:', err)
    return res.status(500).json({ success: false, message: err.message || 'Detection failed.' })
  }
}

/**
 * Updates MongoDB Tender documents based on an approved conflict plan.
 * Only modifies tenders whose start date is strictly in the future (not started yet).
 */
/**
 * Updates MongoDB Tender documents based on an approved conflict plan when accepted by Admin.
 * - Does not remove any existing fields from the tender documents.
 * - Only modifies values and adds new directives (e.g. workingTimeRange, dailyShift, workingDays, workZone, executionPhase, bufferGapDays).
 * - Only modifies schedule dates for tenders that have not yet commenced on site.
 */
async function updateTenderDatesFromPlan(doc, plan, adminUser) {
  const Tender = require('../models/Tender')
  const updatesMade = []
  const now = new Date()

  if (!plan) return updatesMade

  const t1 = doc.tender1
  const t2 = doc.tender2
  const pType = String(plan.planType || '')
  const sType = String(plan.scheduleType || '')

  // Per-tender field buckets to update/add
  const t1Updates = {}
  const t2Updates = {}

  // 1. Time-Slot Daily Shift Splitting
  if (sType === 'TimeSplitting' || pType.includes('Time-Slot Daily')) {
    const slot1 = plan.timeSchedule?.[0] || { slot: 'Morning Shift', timeRange: '06:00 AM – 02:00 PM' }
    const slot2 = plan.timeSchedule?.[1] || { slot: 'Evening Shift', timeRange: '02:30 PM – 10:30 PM' }

    t1Updates.workingTimeRange = slot1.timeRange || '06:00 AM – 02:00 PM'
    t1Updates.dailyShift = slot1.slot || 'Morning Shift'
    t1Updates.workingHoursPerDay = '8 Hours'
    t1Updates.workMode = 'Exclusive Intra-Day Shift'

    t2Updates.workingTimeRange = slot2.timeRange || '02:30 PM – 10:30 PM'
    t2Updates.dailyShift = slot2.slot || 'Evening Shift'
    t2Updates.workingHoursPerDay = '8 Hours'
    t2Updates.workMode = 'Exclusive Intra-Day Shift'
  }

  // 2. Night-Shift Execution
  else if (pType.includes('Night-Shift')) {
    const isT2Later = new Date(t2?.startDate).getTime() >= new Date(t1?.startDate).getTime()
    const nightTarget = isT2Later ? t2Updates : t1Updates
    const dayTarget = isT2Later ? t1Updates : t2Updates

    nightTarget.workingTimeRange = '10:00 PM – 05:00 AM'
    nightTarget.dailyShift = 'Night Shift'
    nightTarget.workingHoursPerDay = '7 Hours'
    nightTarget.workMode = 'Night Shift Excavation & Off-Peak Mobilization'

    dayTarget.workingTimeRange = '07:00 AM – 06:00 PM'
    dayTarget.dailyShift = 'Day Shift'
    dayTarget.workingHoursPerDay = '11 Hours'
    dayTarget.workMode = 'Daytime Transit & Normal Hours'
  }

  // 3. Day-Wise Alternating & Combined Schedule
  else if (sType === 'DaySplitting' || pType.includes('Day-Wise Alternating')) {
    t1Updates.workingDays = 'Days 1 & 2 (Weekly Rotation; Days 5–7 Combined)'
    t1Updates.workMode = 'Alternating & Combined'
    t1Updates.dailyShift = 'Full Day Window'

    t2Updates.workingDays = 'Days 3 & 4 (Weekly Rotation; Days 5–7 Combined)'
    t2Updates.workMode = 'Alternating & Combined'
    t2Updates.dailyShift = 'Full Day Window'
  }

  // Dynamic Zone-Swapping & Multi-Phase Allocation
  else if (pType.includes('Dynamic Zone-Swapping') || sType === 'DynamicPhased' || (Array.isArray(plan.multiPhaseSchedule) && plan.multiPhaseSchedule.length > 0)) {
    const s1 = new Date(t1?.startDate).getTime()
    const s2 = new Date(t2?.startDate).getTime()
    const isT2Later = s2 >= s1

    const earlyUpdates = isT2Later ? t1Updates : t2Updates
    const laterUpdates = isT2Later ? t2Updates : t1Updates

    earlyUpdates.executionPhase = 'Multi-Phase: Solo Advance -> Sector A -> Swaps to Sector B'
    earlyUpdates.workZone = 'Sector A (Midpoint Swap to Sector B)'
    earlyUpdates.workMode = 'Dynamic Zone-Swapped Multi-Phase Execution'
    earlyUpdates.dailyShift = 'Morning Shift (06:00 AM – 02:00 PM)'
    earlyUpdates.workingTimeRange = '06:00 AM – 02:00 PM'
    earlyUpdates.workingHoursPerDay = '8 Hours'

    laterUpdates.executionPhase = 'Multi-Phase: Midpoint Mobilization -> Sector B -> Swaps to Sector A'
    laterUpdates.workZone = 'Sector B (Midpoint Swap to Sector A)'
    laterUpdates.workMode = 'Dynamic Zone-Swapped Multi-Phase Execution'
    laterUpdates.dailyShift = 'Evening Shift (02:30 PM – 10:30 PM)'
    laterUpdates.workingTimeRange = '02:30 PM – 10:30 PM'
    laterUpdates.workingHoursPerDay = '8 Hours'
  }

  // 4. Split Work Zones
  else if (pType.includes('Split Work Zones')) {
    t1Updates.workZone = 'Sector 1 (Flank A / Western Corridor)'
    t1Updates.workMode = 'Physical Zone Demarcation'

    t2Updates.workZone = 'Sector 2 (Flank B / Eastern Corridor)'
    t2Updates.workMode = 'Physical Zone Demarcation'
  }

  // 5. Sequential Handover Plan (sequentialSteps)
  else if (sType === 'Sequential' || pType.includes('Sequential Handover') || (Array.isArray(plan.sequentialSteps) && plan.sequentialSteps.length > 0)) {
    const s1 = new Date(t1?.startDate).getTime()
    const s2 = new Date(t2?.startDate).getTime()
    const isT2Later = s2 >= s1

    const earlyUpdates = isT2Later ? t1Updates : t2Updates
    const laterUpdates = isT2Later ? t2Updates : t1Updates

    earlyUpdates.executionPhase = 'Phase 1 (Initial Possession & Excavation)'
    earlyUpdates.workMode = 'Exclusive Site Corridor'

    laterUpdates.executionPhase = 'Phase 2 (Post-Handover Execution)'
    laterUpdates.workMode = 'Exclusive Site Corridor'

    const step3 = (plan.sequentialSteps || []).find((s) => s.step === 3)
    if (step3?.startDate && step3?.endDate) {
      laterUpdates.startDate = new Date(step3.startDate)
      laterUpdates.closingDate = new Date(step3.endDate)
    } else if (plan.proposedStartDate && plan.proposedClosingDate) {
      laterUpdates.startDate = new Date(plan.proposedStartDate)
      laterUpdates.closingDate = new Date(plan.proposedClosingDate)
    }
  }

  // 6. Ongoing Project Clearance & Postponement
  else if (pType.includes('Ongoing Project Clearance')) {
    const isT1Started = t1?.startDate && new Date(t1.startDate) <= now
    const isT2Started = t2?.startDate && new Date(t2.startDate) <= now

    if (isT1Started && !isT2Started) {
      t1Updates.executionPhase = 'Phase 1: Ongoing Work on Site'
      t1Updates.workMode = 'Active Possession (Cannot Reschedule)'

      t2Updates.executionPhase = 'Phase 2: Postponed for Safety Clearance'
      t2Updates.bufferGapDays = plan.bufferGapDays || 7
      t2Updates.workMode = 'Postponed with Clearance Buffer'
      if (plan.proposedStartDate) t2Updates.startDate = new Date(plan.proposedStartDate)
      if (plan.proposedClosingDate) t2Updates.closingDate = new Date(plan.proposedClosingDate)
    } else if (isT2Started && !isT1Started) {
      t2Updates.executionPhase = 'Phase 1: Ongoing Work on Site'
      t2Updates.workMode = 'Active Possession (Cannot Reschedule)'

      t1Updates.executionPhase = 'Phase 2: Postponed for Safety Clearance'
      t1Updates.bufferGapDays = plan.bufferGapDays || 7
      t1Updates.workMode = 'Postponed with Clearance Buffer'
      if (plan.proposedStartDate) t1Updates.startDate = new Date(plan.proposedStartDate)
      if (plan.proposedClosingDate) t1Updates.closingDate = new Date(plan.proposedClosingDate)
    }
  }

  // 7. Standalone New Tender Shift or Reschedule Later Project
  else if (pType.includes('Standalone New Tender Shift') || pType.includes('Reschedule Later Project') || plan.targetProject) {
    const targetCode = plan.targetProject
    const targetUpdates = (t1?.tenderCode === targetCode) ? t1Updates : ((t2?.tenderCode === targetCode) ? t2Updates : t2Updates)
    if (plan.proposedStartDate) targetUpdates.startDate = new Date(plan.proposedStartDate)
    if (plan.proposedClosingDate) targetUpdates.closingDate = new Date(plan.proposedClosingDate)
    targetUpdates.workMode = 'Timeline Shifted'
    targetUpdates.executionPhase = 'Rescheduled Execution Window'
  }

  // 8. Coordinated Trenching & Duct Sharing
  else if (pType.includes('Coordinated Trenching') || pType.includes('Duct Sharing')) {
    t1Updates.workMode = 'Shared Utility Trench'
    t1Updates.workZone = 'Shared Multi-Compartment Conduit'
    t2Updates.workMode = 'Shared Utility Trench'
    t2Updates.workZone = 'Shared Multi-Compartment Conduit'
  }

  // 9. Manual Plan Details (Sequential - Day Allocation, Date range & Time range allocation)
  if (doc.isManuallyCreatedPlan || doc.planCreationMode === 'Manual' || plan.manualPlanDetails || doc.manualPlanDetails) {
    const details = plan.manualPlanDetails || doc.manualPlanDetails || {}
    const t1Manual = details[t1?.tenderCode] || {}
    const t2Manual = details[t2?.tenderCode] || {}

    if (t1Manual.startDate && (!t1?.startDate || new Date(t1.startDate) > now)) {
      t1Updates.startDate = new Date(t1Manual.startDate)
      if (t1Manual.closingDate) t1Updates.closingDate = new Date(t1Manual.closingDate)
    }
    if (t1Manual.timeRange) t1Updates.workingTimeRange = t1Manual.timeRange
    if (t1Manual.shift) t1Updates.dailyShift = t1Manual.shift
    if (t1Manual.workMode) t1Updates.workMode = t1Manual.workMode

    if (t2Manual.startDate && (!t2?.startDate || new Date(t2.startDate) > now)) {
      t2Updates.startDate = new Date(t2Manual.startDate)
      if (t2Manual.closingDate) t2Updates.closingDate = new Date(t2Manual.closingDate)
    }
    if (t2Manual.timeRange) t2Updates.workingTimeRange = t2Manual.timeRange
    if (t2Manual.shift) t2Updates.dailyShift = t2Manual.shift
    if (t2Manual.workMode) t2Updates.workMode = t2Manual.workMode
  }

  // General fallback: apply explicit per-tender schedule dates if present on plan
  if (plan.tender1Schedule?.startDate && !t1Updates.startDate && (!t1?.startDate || new Date(t1.startDate) > now)) {
    t1Updates.startDate = new Date(plan.tender1Schedule.startDate)
    if (plan.tender1Schedule.closingDate) t1Updates.closingDate = new Date(plan.tender1Schedule.closingDate)
  }
  if (plan.tender2Schedule?.startDate && !t2Updates.startDate && (!t2?.startDate || new Date(t2.startDate) > now)) {
    t2Updates.startDate = new Date(plan.tender2Schedule.startDate)
    if (plan.tender2Schedule.closingDate) t2Updates.closingDate = new Date(plan.tender2Schedule.closingDate)
  }

  // Helper to apply updates to a tender in MongoDB without removing existing fields
  async function applyUpdatesToTender(tenderCode, fieldsToApply) {
    if (!tenderCode) return
    const liveTender = await Tender.findOne({ tenderCode })
    if (!liveTender) return

    const oldStart = liveTender.startDate ? new Date(liveTender.startDate) : null
    const oldClose = liveTender.closingDate ? new Date(liveTender.closingDate) : null
    const isUnstarted = !liveTender.startDate || new Date(liveTender.startDate) > now

    // Apply values to existing or new fields (never remove existing fields)
    for (const [key, value] of Object.entries(fieldsToApply)) {
      if (value === undefined) continue
      // For date updates, only update unstarted tenders
      if ((key === 'startDate' || key === 'closingDate') && !isUnstarted) {
        continue
      }
      liveTender.set(key, value)
    }

    // Always attach applied conflict plan metadata
    liveTender.set('appliedConflictPlan', {
      conflictId: doc.conflictId,
      planId: plan.id,
      planTitle: plan.title,
      planType: plan.planType,
      appliedAt: new Date(),
      appliedBy: adminUser?.fullName || 'Administrator',
    })

    await liveTender.save()

    // Sync snapshot in Conflict document
    const snapshot = (t1?.tenderCode === tenderCode) ? t1 : ((t2?.tenderCode === tenderCode) ? t2 : null)
    if (snapshot) {
      for (const [key, value] of Object.entries(fieldsToApply)) {
        if (value === undefined) continue
        if ((key === 'startDate' || key === 'closingDate') && !isUnstarted) {
          continue
        }
        snapshot[key] = value
      }
    }

    // Audit history log
    doc.scheduleChangeHistory = doc.scheduleChangeHistory || []
    doc.scheduleChangeHistory.push({
      tenderCode,
      tenderName: liveTender.title || liveTender.name,
      department: snapshot?.department || 'Department',
      oldStartDate: oldStart,
      newStartDate: liveTender.startDate,
      reason: `Directives & schedule updated upon approval of Plan "${plan.title}"`,
      changedBy: adminUser?.fullName || 'Administrator',
      changedAt: new Date(),
    })

    updatesMade.push({
      tenderCode,
      newStart: liveTender.startDate,
      newClose: liveTender.closingDate,
      workingTimeRange: liveTender.workingTimeRange,
      dailyShift: liveTender.dailyShift,
      workMode: liveTender.workMode,
      workZone: liveTender.workZone,
    })
  }

  // Apply updates to both involved tenders
  if (t1?.tenderCode) {
    await applyUpdatesToTender(t1.tenderCode, t1Updates)
  }
  if (t2?.tenderCode) {
    await applyUpdatesToTender(t2.tenderCode, t2Updates)
  }

  // Recalculate overlapDays after applying changes
  if (doc.tender1?.startDate && doc.tender1?.closingDate && doc.tender2?.startDate && doc.tender2?.closingDate) {
    const s1 = new Date(doc.tender1.startDate).getTime()
    const c1 = new Date(doc.tender1.closingDate).getTime()
    const s2 = new Date(doc.tender2.startDate).getTime()
    const c2 = new Date(doc.tender2.closingDate).getTime()

    const overlapStart = Math.max(s1, s2)
    const overlapEnd = Math.min(c1, c2)
    const overlapMs = Math.max(0, overlapEnd - overlapStart)
    doc.overlapDays = Math.ceil(overlapMs / (1000 * 60 * 60 * 24))
  }

  return updatesMade
}

/**
 * PATCH /api/conflicts/:conflictId/status
 * Handles plan approval, rejection, rechecking, or application.
 */
async function updateConflictStatus(req, res) {
  try {
    const { conflictId } = req.params
    const { action, planId, planTitle, reason } = req.body

    const doc = await Conflict.findOne({
      $or: [{ conflictId }, { _id: mongoose.isValidObjectId(conflictId) ? conflictId : null }],
    })

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Conflict not found.' })
    }

    const now = new Date()
    const isT1Started = Boolean(doc.tender1?.isStarted || (doc.tender1?.startDate && new Date(doc.tender1.startDate) <= now))
    const isT2Started = Boolean(doc.tender2?.isStarted || (doc.tender2?.startDate && new Date(doc.tender2.startDate) <= now))

    if (doc.autoRejectedDueToOngoing || isT1Started || isT2Started) {
      if (doc.status !== 'Rejected') {
        doc.status = 'Rejected'
        doc.autoRejectedDueToOngoing = true
        doc.rejectedAt = new Date()
        doc.rejectedReason = 'Automatically rejected: Work has commenced on site for one or more involved tenders.'
        await doc.save()
      }
      return res.status(400).json({
        success: false,
        message: 'This conflict has been automatically rejected because work has already commenced on site for one or more involved tenders. Plan application, approval, and schedule changes are permanently locked.',
      })
    }

    const userRole = String(req.role || '').toLowerCase()
    const isAdministrator = userRole === 'administrator'

    let userDeptName = 'Department'
    if (req.user?.departmentId && req.user.departmentId.name) {
      userDeptName = req.user.departmentId.name
    } else if (req.user?.departmentId) {
      const deptDoc = await Department.findById(req.user.departmentId).lean()
      if (deptDoc?.name) userDeptName = deptDoc.name
    } else if (req.user?.department) {
      userDeptName = req.user.department
    }

    const dept1 = (doc.tender1?.department || '').trim()
    const dept2 = (doc.tender2?.department || '').trim()
    const distinctDepts = Array.from(new Set([dept1, dept2].filter(Boolean)))
    const isSameDept = distinctDepts.length <= 1

    // ── ACTION: apply-plan (Propose or apply a resolution plan) ────────────
    if (action === 'apply-plan') {
      const selectedPlan = (doc.plans || []).find((p) => p.id === planId) || {
        id: planId || 'PLAN-1',
        title: planTitle || 'Resolution Plan',
      }

      doc.appliedPlan = {
        id: selectedPlan.id,
        title: planTitle || selectedPlan.title,
        proposedBy: req.user?.fullName || 'Department Head',
        proposedDepartment: userDeptName,
        proposedAt: new Date(),
      }
      doc.planCreationMode = 'AI'
      doc.isManuallyCreatedPlan = false
      doc.manualPlanType = null
      doc.manualPlanDetails = null

      if (isSameDept || isAdministrator) {
        // Intra-department conflict: "If conflicts occur in same deparment i don't want to send"
        // Directly marks as agreed by departments and forwards to Administrator
        doc.interDeptApprovalStatus = 'AllDeptsApproved'
        doc.departmentApprovals = [
          {
            department: dept1 || userDeptName,
            approved: true,
            approvedBy: req.user?.fullName,
            approvedAt: new Date(),
          },
        ]
        if (doc.status !== 'Resolved') {
          doc.status = 'Requested'
        }
        await doc.save()

        return res.status(200).json({
          success: true,
          message: `Plan "${doc.appliedPlan.title}" applied successfully. Conflict marked as Requested.`,
          conflict: toUIConflict(doc, true),
        })
      } else {
        // Inter-department conflict: Needs approval from other department head(s) before Administrator
        doc.interDeptApprovalStatus = 'PendingOtherDepts'
        doc.departmentApprovals = distinctDepts.map((d) => ({
          department: d,
          approved: d.toLowerCase() === userDeptName.toLowerCase(),
          approvedBy: d.toLowerCase() === userDeptName.toLowerCase() ? req.user?.fullName : null,
          approvedAt: d.toLowerCase() === userDeptName.toLowerCase() ? new Date() : null,
          rejected: false,
          rejectedReason: null,
        }))

        if (doc.status !== 'Resolved') {
          doc.status = 'Requested'
        }
        await doc.save()

        // Send notifications to the OTHER department head(s) in this conflict
        await conflictNotificationService.notifyPlanProposed({
          conflictDoc: doc,
          plan: doc.appliedPlan,
          proposerUser: req.user,
          proposerDepartment: userDeptName,
        })

        const otherDepts = distinctDepts.filter((d) => d.toLowerCase() !== userDeptName.toLowerCase())
        return res.status(200).json({
          success: true,
          message: `Plan "${doc.appliedPlan.title}" applied and marked as Requested. Sent notification to ${otherDepts.join(', ')} for approval.`,
          conflict: toUIConflict(doc, true),
        })
      }
    }

    // ── ACTION: dept-approve (Peer department head accepts proposed plan) ─
    if (action === 'dept-approve') {
      doc.departmentApprovals = doc.departmentApprovals || []
      let entry = doc.departmentApprovals.find(
        (d) => d.department.toLowerCase() === userDeptName.toLowerCase()
      )

      if (entry) {
        entry.approved = true
        entry.approvedBy = req.user?.fullName || 'Department Head'
        entry.approvedAt = new Date()
        entry.rejected = false
        entry.rejectedReason = null
      } else {
        doc.departmentApprovals.push({
          department: userDeptName,
          approved: true,
          approvedBy: req.user?.fullName || 'Department Head',
          approvedAt: new Date(),
          rejected: false,
          rejectedReason: null,
        })
      }

      const allApproved =
        doc.departmentApprovals.length >= distinctDepts.length &&
        distinctDepts.every((d) =>
          doc.departmentApprovals.some((a) => a.department.toLowerCase() === d.toLowerCase() && a.approved)
        )

      if (allApproved) {
        doc.interDeptApprovalStatus = 'AllDeptsApproved'
        if (doc.status !== 'Resolved') {
          doc.status = 'Requested'
        }
      }
      await doc.save()

      await conflictNotificationService.notifyPlanPeerApproved({
        conflictDoc: doc,
        plan: doc.appliedPlan || { id: planId || 'PLAN-1', title: planTitle || 'Resolution Plan' },
        approverUser: req.user,
        approverDepartment: userDeptName,
        allApproved,
      })

      return res.status(200).json({
        success: true,
        message: allApproved
          ? `All participating department heads have approved! Plan forwarded to Administrator for final approval.`
          : `Plan approved by ${userDeptName}. Waiting for remaining department approvals.`,
        conflict: toUIConflict(doc, true),
      })
    }

    // ── ACTION: dept-reject (Peer department head declines proposed plan) ─
    if (action === 'dept-reject') {
      doc.interDeptApprovalStatus = 'DeptRejected'
      let entry = (doc.departmentApprovals || []).find(
        (d) => d.department.toLowerCase() === userDeptName.toLowerCase()
      )
      if (entry) {
        entry.rejected = true
        entry.rejectedReason = reason || 'Declined by peer department head.'
      }

      await doc.save()

      await conflictNotificationService.notifyPlanPeerRejected({
        conflictDoc: doc,
        plan: doc.appliedPlan,
        rejecterUser: req.user,
        rejecterDepartment: userDeptName,
        reason,
      })

      return res.status(200).json({
        success: true,
        message: `Proposed plan declined. Notification sent to participating departments to discuss alternatives.`,
        conflict: toUIConflict(doc, true),
      })
    }

    // ── ACTION: approve (Administrator approves plan) ──────────────────────
    if (action === 'approve') {
      if (!isAdministrator) {
        return res.status(403).json({ success: false, message: 'Only Administrators can approve conflict resolution plans.' })
      }
      doc.status = 'Resolved'
      doc.resolvedAt = new Date()
      doc.resolvedReason = reason || `Approved by Administrator (${req.user?.fullName || 'State Admin'})`
      if (planId) {
        doc.appliedPlan = doc.appliedPlan || {}
        doc.appliedPlan.id = planId
        if (planTitle) doc.appliedPlan.title = planTitle
      }

      const chosenPlan = (doc.plans || []).find((p) => p.id === (planId || doc.appliedPlan?.id)) || doc.appliedPlan || {}

      // Update tender documents in MongoDB with the adjusted schedule
      await updateTenderDatesFromPlan(doc, chosenPlan, req.user)

      // Compound / Related Conflict Resolution handling:
      // If the plan is standalone, preserve previous conflict.
      // If the plan is combined, soft-delete previous conflict.
      if (doc.relatedConflictId) {
        const isStandalonePlan = chosenPlan.planType === 'Standalone New Tender Shift' || chosenPlan.preservesPreviousConflict === true
        if (!isStandalonePlan) {
          const prevDoc = await Conflict.findOne({
            $or: [{ conflictId: doc.relatedConflictId }, { _id: mongoose.isValidObjectId(doc.relatedConflictId) ? doc.relatedConflictId : null }],
          })
          if (prevDoc) {
            prevDoc.status = 'Deleted'
            prevDoc.deletedAt = new Date()
            prevDoc.deletedReason = `Superseded by approval of new resolution plan for compound conflict ${doc.conflictId}`
            prevDoc.supersededByConflictId = doc.conflictId
            await prevDoc.save()
          }
        }
      }

      await doc.save()

      await conflictNotificationService.notifyAdminAction({
        conflictDoc: doc,
        action: 'approve',
        reason: doc.resolvedReason,
        adminUser: req.user,
      })

      return res.status(200).json({
        success: true,
        message: 'Conflict resolution plan approved successfully. Conflict marked Resolved.',
        conflict: toUIConflict(doc, true),
      })
    }

    // ── ACTION: reject (Administrator rejects plan) ────────────────────────
    if (action === 'reject') {
      if (!isAdministrator) {
        return res.status(403).json({ success: false, message: 'Only Administrators can reject conflict resolution plans.' })
      }
      doc.status = 'Rejected'
      doc.rejectedAt = new Date()
      doc.rejectedReason = reason || 'Rejected by Administrator.'
      await doc.save()

      await conflictNotificationService.notifyAdminAction({
        conflictDoc: doc,
        action: 'reject',
        reason: doc.rejectedReason,
        adminUser: req.user,
      })

      return res.status(200).json({
        success: true,
        message: 'Conflict resolution plan rejected.',
        conflict: toUIConflict(doc, true),
      })
    }

    // ── ACTION: recheck (Administrator sends back for recheck) ─────────────
    if (action === 'recheck') {
      if (!isAdministrator) {
        return res.status(403).json({ success: false, message: 'Only Administrators can request rechecking.' })
      }
      doc.status = 'Rechecking'
      doc.recheckRequestedAt = new Date()
      doc.recheckReason = reason || 'Sent back for rechecking by Department Head.'
      doc.interDeptApprovalStatus = 'None' // Reset so Department Head can propose alternative plan
      await doc.save()

      await conflictNotificationService.notifyAdminAction({
        conflictDoc: doc,
        action: 'recheck',
        reason: doc.recheckReason,
        adminUser: req.user,
      })

      return res.status(200).json({
        success: true,
        message: 'Conflict sent back to Department Head for rechecking.',
        conflict: toUIConflict(doc, true),
      })
    }

    return res.status(400).json({ success: false, message: 'Invalid action provided.' })
  } catch (err) {
    console.error('updateConflictStatus error:', err)
    return res.status(500).json({ success: false, message: 'Failed to update conflict status.' })
  }
}

/**
 * PATCH /api/conflicts/:conflictId/edit-schedule
 * Allows Department Heads to change their department project date and requires a reason.
 * If multiple projects belong to the user's department, allows updating each with its own reason.
 * Administrators can edit any project with a reason.
 */
async function editTenderSchedule(req, res) {
  try {
    const { conflictId } = req.params
    const { updates, manualPlanType } = req.body // array of { tenderCode, startDate, reason, timeRange, shift }
    const chosenPlanType = manualPlanType || 'Sequential - Day Allocation for Tenders'

    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ success: false, message: 'No schedule updates provided.' })
    }

    const doc = await Conflict.findOne({
      $or: [{ conflictId }, { _id: mongoose.isValidObjectId(conflictId) ? conflictId : null }],
    })

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Conflict not found.' })
    }

    const now = new Date()
    const isT1Started = Boolean(doc.tender1?.isStarted || (doc.tender1?.startDate && new Date(doc.tender1.startDate) <= now))
    const isT2Started = Boolean(doc.tender2?.isStarted || (doc.tender2?.startDate && new Date(doc.tender2.startDate) <= now))

    if (doc.autoRejectedDueToOngoing || isT1Started || isT2Started) {
      if (doc.status !== 'Rejected') {
        doc.status = 'Rejected'
        doc.autoRejectedDueToOngoing = true
        doc.rejectedAt = new Date()
        doc.rejectedReason = 'Automatically rejected: Work has commenced on site for one or more involved tenders.'
        await doc.save()
      }
      return res.status(400).json({
        success: false,
        message: 'This conflict has been automatically rejected because work has already commenced on site for one or more involved tenders. Plan application, approval, and schedule changes are permanently locked.',
      })
    }

    const userRole = String(req.role || '').toLowerCase()
    const isAdministrator = userRole === 'administrator'

    let userDeptName = null
    if (req.user?.departmentId && req.user.departmentId.name) {
      userDeptName = req.user.departmentId.name
    } else if (req.user?.departmentId) {
      const deptDoc = await Department.findById(req.user.departmentId).lean()
      userDeptName = deptDoc?.name
    }

    const Tender = require('../models/Tender')

    for (const item of updates) {
      const { tenderCode, startDate, reason } = item
      if (!tenderCode || !startDate) {
        return res.status(400).json({ success: false, message: 'Tender code and start date are required.' })
      }
      if (!reason || !reason.trim()) {
        return res.status(400).json({
          success: false,
          message: `Reason is required for changing schedule of tender ${tenderCode}.`,
        })
      }

      const liveTender = await Tender.findOne({ tenderCode })
      if (!liveTender) {
        return res.status(404).json({ success: false, message: `Tender ${tenderCode} not found.` })
      }

      // Check whether project has already started on site
      if (liveTender.startDate && new Date(liveTender.startDate) <= new Date()) {
        return res.status(400).json({
          success: false,
          message: `Project ${tenderCode} has already commenced on site (${new Date(liveTender.startDate).toISOString().split('T')[0]}). Only unstarted tenders can be rescheduled.`,
        })
      }

      // Permission check: Department Head can ONLY edit their own department project!
      if (!isAdministrator) {
        const liveDept = await Department.findById(liveTender.departmentId).lean()
        const liveDeptName = liveDept?.name
        if (liveDeptName !== userDeptName && String(liveTender.departmentId) !== String(req.user?.departmentId)) {
          return res.status(403).json({
            success: false,
            message: `You can only modify tenders belonging to your department (${userDeptName || 'assigned'}). Tender ${tenderCode} belongs to ${liveDeptName || 'another department'}.`,
          })
        }
      }

      const newStart = new Date(startDate)
      const oldStart = liveTender.startDate ? new Date(liveTender.startDate) : null

      // Maintain duration
      let durationDays = parseInt(liveTender.duration, 10)
      if (!durationDays && liveTender.closingDate && oldStart) {
        durationDays = Math.round((new Date(liveTender.closingDate) - oldStart) / (1000 * 60 * 60 * 24))
      }
      if (durationDays > 0) {
        const newClose = new Date(newStart.getTime() + durationDays * 24 * 60 * 60 * 1000)
        liveTender.closingDate = newClose
      }
      liveTender.startDate = newStart
      await liveTender.save()

      // Update snapshots in Conflict
      if (doc.tender1?.tenderCode === tenderCode) {
        doc.tender1.startDate = newStart
        if (liveTender.closingDate) doc.tender1.closingDate = liveTender.closingDate
      }
      if (doc.tender2?.tenderCode === tenderCode) {
        doc.tender2.startDate = newStart
        if (liveTender.closingDate) doc.tender2.closingDate = liveTender.closingDate
      }

      // Audit log
      doc.scheduleChangeHistory = doc.scheduleChangeHistory || []
      doc.scheduleChangeHistory.push({
        tenderCode,
        tenderName: liveTender.title || liveTender.name,
        department: userDeptName || 'Department',
        oldStartDate: oldStart,
        newStartDate: newStart,
        reason: reason.trim(),
        changedBy: req.user?.fullName || req.user?.email || 'User',
        changedAt: new Date(),
      })
    }

    // Recalculate overlapDays
    if (doc.tender1?.startDate && doc.tender1?.closingDate && doc.tender2?.startDate && doc.tender2?.closingDate) {
      const s1 = new Date(doc.tender1.startDate).getTime()
      const c1 = new Date(doc.tender1.closingDate).getTime()
      const s2 = new Date(doc.tender2.startDate).getTime()
      const c2 = new Date(doc.tender2.closingDate).getTime()

      const overlapStart = Math.max(s1, s2)
      const overlapEnd = Math.min(c1, c2)
      const overlapMs = Math.max(0, overlapEnd - overlapStart)
      doc.overlapDays = Math.ceil(overlapMs / (1000 * 60 * 60 * 24))
    }

    // Record as Manually Created Plan
    doc.planCreationMode = 'Manual'
    doc.isManuallyCreatedPlan = true
    doc.manualPlanType = chosenPlanType
    doc.manualPlanDetails = doc.manualPlanDetails || {}

    const firstUpdate = updates[0] || {}
    doc.appliedPlan = {
      id: 'MANUAL-PLAN',
      title: `Manual Plan: ${chosenPlanType}`,
      proposedBy: req.user?.fullName || 'Department Head',
      proposedDepartment: userDeptName || 'Department',
      proposedAt: new Date(),
      scheduleType: (chosenPlanType.includes('Sequential') || chosenPlanType.includes('Day Allocation')) ? 'Sequential' : (chosenPlanType.includes('Time range') ? 'TimeSplitting' : 'Standard'),
      manualPlanType: chosenPlanType,
      timeRange: firstUpdate.timeRange || null,
      dailyShift: firstUpdate.shift || null,
    }

    for (const item of updates) {
      doc.manualPlanDetails[item.tenderCode] = {
        startDate: item.startDate,
        timeRange: item.timeRange || null,
        shift: item.shift || null,
        reason: item.reason,
      }
    }

    const involvedDepts = conflictNotificationService.getInvolvedDepartments(doc)
    const isSingleDept = involvedDepts.length <= 1

    if (isAdministrator) {
      doc.interDeptApprovalStatus = 'AllDeptsApproved'
      doc.status = 'Requested'
    } else {
      // Department Head
      doc.departmentApprovals = involvedDepts.map((d) => ({
        department: d,
        approved: d.toLowerCase() === (userDeptName || '').toLowerCase(),
        approvedBy: d.toLowerCase() === (userDeptName || '').toLowerCase() ? req.user?.fullName : null,
        approvedAt: d.toLowerCase() === (userDeptName || '').toLowerCase() ? new Date() : null,
        rejected: false,
        rejectedReason: null,
      }))

      if (isSingleDept) {
        doc.interDeptApprovalStatus = 'AllDeptsApproved'
        doc.status = 'Requested'
        // Send notification to Administrator
        await conflictNotificationService.sendNotification({
          recipientRole: 'administrator',
          conflictId: doc.conflictId,
          type: 'ALL_DEPTS_APPROVED',
          title: `Manual Plan Submitted: ${chosenPlanType}`,
          message: `${userDeptName} has submitted a manual schedule plan ("${chosenPlanType}") for conflict ${doc.conflictId}. Awaiting final Administrator clearance.`,
          planId: 'MANUAL-PLAN',
          planTitle: chosenPlanType,
          proposedBy: req.user?.fullName || 'Department Head',
          proposedDepartment: userDeptName,
          actionRequired: true,
          dedupKey: `MANUAL_ADMIN_CLEARANCE:${doc.conflictId}:${Date.now()}`,
        })
      } else {
        doc.interDeptApprovalStatus = 'PendingOtherDepts'
        doc.status = 'Requested'
        // Send notification to the OTHER department head(s)
        await conflictNotificationService.notifyManualScheduleProposed({
          conflictDoc: doc,
          manualPlanType: chosenPlanType,
          proposerUser: req.user,
          proposerDepartment: userDeptName,
        })
      }
    }

    await doc.save()

    return res.status(200).json({
      success: true,
      message: isSingleDept || isAdministrator
        ? `Manual schedule plan ("${chosenPlanType}") submitted and forwarded to Administrator for approval.`
        : `Manual schedule plan ("${chosenPlanType}") submitted. Notification sent to peer department head(s) for approval.`,
      conflict: toUIConflict(doc, true),
    })
  } catch (err) {
    console.error('editTenderSchedule error:', err)
    return res.status(500).json({ success: false, message: 'Failed to update tender schedule.' })
  }
}

/**
 * POST /api/conflicts/:conflictId/combine-related
 * Combines two related conflicts in Pending/Rechecking into a single unified conflict with an AI collective plan.
 * Soft-deletes both original conflicts (status: 'Deleted').
 */
async function combineRelatedConflicts(req, res) {
  try {
    const { conflictId } = req.params
    const { relatedConflictId: explicitRelatedId } = req.body || {}

    // 1. Locate Conflict A
    const conflictA = await Conflict.findOne({
      $or: [{ conflictId }, ...(conflictId.match(/^[0-9a-fA-F]{24}$/) ? [{ _id: conflictId }] : [])],
    })

    if (!conflictA || conflictA.status === 'Deleted') {
      return res.status(404).json({ success: false, message: `Conflict "${conflictId}" not found or already deleted.` })
    }

    // 2. Locate Conflict B (Related Conflict)
    let conflictB = null
    const targetRelatedId = explicitRelatedId || conflictA.relatedConflictId

    if (targetRelatedId) {
      conflictB = await Conflict.findOne({
        $or: [{ conflictId: targetRelatedId }, ...(targetRelatedId.match(/^[0-9a-fA-F]{24}$/) ? [{ _id: targetRelatedId }] : [])],
        status: { $ne: 'Deleted' },
      })
    }

    if (!conflictB) {
      // Find any other pending/rechecking conflict sharing a tender
      const codes = [conflictA.tender1?.tenderCode, conflictA.tender2?.tenderCode].filter(Boolean)
      conflictB = await Conflict.findOne({
        _id: { $ne: conflictA._id },
        status: { $in: ['Pending', 'Active', 'Rechecking'] },
        $or: [
          { 'tender1.tenderCode': { $in: codes } },
          { 'tender2.tenderCode': { $in: codes } },
          { relatedConflictId: conflictA.conflictId },
        ],
      })
    }

    if (!conflictB || conflictB.status === 'Deleted') {
      return res.status(400).json({
        success: false,
        message: 'No active related pending/recheck conflict found to combine with.',
      })
    }

    // 3. Verify both are in Pending/Active/Rechecking
    const validStatuses = ['Pending', 'Active', 'Rechecking']
    if (!validStatuses.includes(conflictA.status) || !validStatuses.includes(conflictB.status)) {
      return res.status(400).json({
        success: false,
        message: `Both conflicts must be in Pending or Rechecking status to combine. Conflict A is "${conflictA.status}", Conflict B is "${conflictB.status}".`,
      })
    }

    // 4. Gather all participating tenders from both conflicts
    const tendersA = (Array.isArray(conflictA.tenders) && conflictA.tenders.length > 0)
      ? conflictA.tenders
      : [conflictA.tender1, conflictA.tender2].filter(Boolean)

    const tendersB = (Array.isArray(conflictB.tenders) && conflictB.tenders.length > 0)
      ? conflictB.tenders
      : [conflictB.tender1, conflictB.tender2].filter(Boolean)

    // Deduplicate by tenderCode
    const tenderMap = new Map()
    for (const t of [...tendersA, ...tendersB]) {
      if (t && t.tenderCode && !tenderMap.has(t.tenderCode)) {
        tenderMap.set(t.tenderCode, t.toObject ? t.toObject() : t)
      }
    }

    const uniqueTenders = Array.from(tenderMap.values())
    if (uniqueTenders.length < 2) {
      return res.status(400).json({ success: false, message: 'Insufficient unique tenders to form a combined conflict.' })
    }

    // Sort chronologically by start date
    uniqueTenders.sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())

    // 5. Generate unified AI plans
    const t1 = uniqueTenders[0]
    const t2 = uniqueTenders[1]
    const remainingChain = uniqueTenders.slice(2).map((t, idx) => ({
      tenderCode: t.tenderCode,
      name: t.name || t.title,
      department: t.department,
      startDate: t.startDate,
      closingDate: t.closingDate,
      overlapRelation: `Phase ${idx + 3} Corridor Contractor`,
    }))

    const { evaluateRiskAndImpact, generateResolutionPlans } = require('../services/conflictPlanService')
    const { resolveCategoryInfo, computeCategoryConflictScore } = require('../config/conflictCategoryConfig')

    const catInfoA = resolveCategoryInfo(t1.category || 'Works')
    const catInfoB = resolveCategoryInfo(t2.category || 'Works')
    const catConflict = computeCategoryConflictScore(catInfoA, catInfoB)

    const distM = conflictA.distanceMeters || conflictB.distanceMeters || 1200
    const overlapDays = Math.max(conflictA.overlapDays || 30, conflictB.overlapDays || 30)
    const riskData = evaluateRiskAndImpact(t1, t2, distM, overlapDays, catInfoA, catInfoB, catConflict)

    const plans = await generateResolutionPlans(
      t1,
      t2,
      distM,
      overlapDays,
      catInfoA,
      catInfoB,
      riskData,
      null,
      remainingChain
    )

    // 6. Allocate new guaranteed unique atomic Conflict ID
    const { getNextSequence } = require('../models/Counter')
    let newConflictId = null
    while (!newConflictId) {
      const seq = await getNextSequence('conflict')
      const candidateId = `CNF-${1000 + seq}`
      const exists = await Conflict.findOne({ conflictId: candidateId })
      if (!exists) {
        newConflictId = candidateId
      }
    }
    const now = new Date()

    // 7. Soft-delete conflictA and conflictB
    conflictA.status = 'Deleted'
    conflictA.deletedAt = now
    conflictA.deletedReason = `Merged and superseded by combined conflict ${newConflictId}`
    conflictA.supersededByConflictId = newConflictId
    await conflictA.save()

    conflictB.status = 'Deleted'
    conflictB.deletedAt = now
    conflictB.deletedReason = `Merged and superseded by combined conflict ${newConflictId}`
    conflictB.supersededByConflictId = newConflictId
    await conflictB.save()

    // 8. Create new Combined Conflict document
    const crypto = require('crypto')
    const pairKey = `COMBINED__${newConflictId}__${uniqueTenders.map((t) => t.tenderCode.replace(/[^a-zA-Z0-9]/g, '_')).sort().join('__')}`
    const signature = crypto.createHash('sha256').update(pairKey).digest('hex')

    const newConflict = await Conflict.create({
      conflictId: newConflictId,
      pairKey,
      signature,
      status: 'Pending',
      isCombinedConflict: true,
      combinedFromConflictIds: [conflictA.conflictId, conflictB.conflictId],
      combinedTenderCount: uniqueTenders.length,
      combinationNote: `Combined from ${conflictA.conflictId} and ${conflictB.conflictId} with ${uniqueTenders.length} participating projects.`,
      title: `Multi-Tender Corridor Conflict (${uniqueTenders.length} Projects Combined)`,
      overview: `Consolidated corridor conflict merging ${conflictA.conflictId} and ${conflictB.conflictId}. All ${uniqueTenders.length} participating projects (${uniqueTenders.map((t) => t.tenderCode).join(', ')}) are synchronized under a single unified collision-free AI resolution plan.`,
      reason: `Mutual spatial and corridor contention across multiple tenders: ${uniqueTenders.map((t) => t.tenderCode).join(', ')} along shared civic infrastructure.`,
      level: riskData.level || 'High',
      priority: riskData.priority || 'High',
      riskScore: Math.min(98, Math.max(75, Math.round((conflictA.riskScore + conflictB.riskScore) / 2 + 5))),
      conflictProbability: Math.min(0.99, Math.max(conflictA.conflictProbability || 0.85, conflictB.conflictProbability || 0.85)),
      method: 'model',
      distanceKm: conflictA.distanceKm || 1.2,
      distanceMeters: distM,
      overlapDays,
      timeDifferenceDays: Math.min(conflictA.timeDifferenceDays || 10, conflictB.timeDifferenceDays || 10),
      trafficDelayImpact: 'High',
      constructionDelayImpact: 'High',
      overallImpact: 'High',
      impact: [
        `Corridor contention across ${uniqueTenders.length} state infrastructure projects.`,
        `Consolidated scheduling prevents cumulative public traffic disruption and utility strikes.`,
        `Single unified milestone handover enforced across all contractors.`,
      ],
      summary: {
        locationMatch: true,
        timelineMatch: true,
        resourceConflict: true,
        departmentConflict: true,
      },
      location: conflictA.location || conflictB.location || { district: 'Tamil Nadu' },
      tender1: t1,
      tender2: t2,
      tenders: uniqueTenders,
      hasMultiTenderChain: uniqueTenders.length > 2,
      chainDescription: `Multi-tender corridor chain with ${uniqueTenders.length} projects: ${uniqueTenders.map((t) => `${t.tenderCode} (${t.department})`).join(' ↔ ')}`,
      multiTenderChain: uniqueTenders.map((t, idx) => ({
        tenderCode: t.tenderCode,
        name: t.name || t.title,
        department: t.department,
        startDate: t.startDate,
        closingDate: t.closingDate,
        overlapRelation: idx === 0 ? 'Corridor Anchor' : idx === 1 ? 'Phase 2 Contractor' : `Phase ${idx + 1} Chain Contractor`,
      })),
      plans,
      planCount: plans.length,
      lastUpdated: now,
      lastSeenAt: now,
    })

    // 9. Send notifications if supported
    if (typeof conflictNotificationService.notifyConflictCreated === 'function') {
      conflictNotificationService.notifyConflictCreated(newConflict).catch((err) =>
        console.error('Notification error in combineRelatedConflicts:', err)
      )
    }

    const formatted = toUIConflict(newConflict, true)
    return res.status(201).json({
      success: true,
      message: `Conflicts ${conflictA.conflictId} and ${conflictB.conflictId} successfully combined into ${newConflictId}!`,
      newConflictId,
      newConflict: formatted,
      combinedConflict: formatted,
    })
  } catch (err) {
    console.error('combineRelatedConflicts error:', err)
    return res.status(500).json({ success: false, message: err.message || 'Failed to combine related conflicts.' })
  }
}

/**
 * POST /api/conflicts/:conflictId/branch-from-approved
 * For an unstarted tender clashing with an approved conflict where the related tender has not yet started.
 * Creates a clean decoupled conflict for other unstarted tenders.
 */
async function branchFromApprovedConflict(req, res) {
  try {
    const { conflictId } = req.params

    const conflict = await Conflict.findOne({
      $or: [{ conflictId }, ...(conflictId.match(/^[0-9a-fA-F]{24}$/) ? [{ _id: conflictId }] : [])],
      status: { $ne: 'Deleted' },
    })

    if (!conflict) {
      return res.status(404).json({ success: false, message: `Conflict "${conflictId}" not found.` })
    }

    const unstartedTender = !conflict.tender1?.isStarted ? conflict.tender1 : conflict.tender2
    const now = new Date()

    conflict.recheckRequestedAt = now
    conflict.recheckReason = `Decoupled conflict workflow initiated for unstarted project ${unstartedTender?.tenderCode}.`
    await conflict.save()

    return res.status(200).json({
      success: true,
      message: `Decoupled conflict workflow initiated for unstarted project ${unstartedTender?.tenderCode}.`,
      newConflictId: conflict.conflictId,
      conflict: toUIConflict(conflict, true),
    })
  } catch (err) {
    console.error('branchFromApprovedConflict error:', err)
    return res.status(500).json({ success: false, message: err.message || 'Failed to branch from approved conflict.' })
  }
}

module.exports = {
  getConflicts,
  getConflictById,
  triggerDetection,
  updateConflictStatus,
  editTenderSchedule,
  combineRelatedConflicts,
  branchFromApprovedConflict,
  toUIConflict,
}
