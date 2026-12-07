// src/services/conflictNotificationService.js
const Notification = require('../models/Notification')
const User = require('../models/User')
const Role = require('../models/Role')
const Department = require('../models/Department')

/**
 * Creates a notification with automatic deduplication.
 * If a notification with the same dedupKey exists, it skips creation to satisfy:
 * "Don't send duplicate notification".
 */
async function sendNotification(data) {
  try {
    const { dedupKey } = data
    if (dedupKey) {
      const existing = await Notification.findOne({ dedupKey })
      if (existing) {
        return existing
      }
    }
    const notif = new Notification(data)
    await notif.save()
    return notif
  } catch (err) {
    // If unique key collision occurred concurrently, ignore
    if (err.code === 11000) {
      return null
    }
    console.error('[ConflictNotification] Error saving notification:', err.message)
    return null
  }
}

/**
 * Helper to get unique department names from a conflict document.
 */
function getInvolvedDepartments(conflictDoc) {
  const depts = new Set()
  if (conflictDoc.tender1?.department) depts.add(conflictDoc.tender1.department.trim())
  if (conflictDoc.tender2?.department) depts.add(conflictDoc.tender2.department.trim())
  return Array.from(depts)
}

/**
 * When a department head applies a plan:
 * If inter-department conflict, notify the OTHER department head(s) for approval.
 */
async function notifyPlanProposed({
  conflictDoc,
  plan,
  proposerUser,
  proposerDepartment,
}) {
  const depts = getInvolvedDepartments(conflictDoc)
  // If only 1 department involved, it's intra-department: no other department to notify
  if (depts.length <= 1) {
    return []
  }

  const relNote = conflictDoc.relatedConflictId
    ? ` (Note: This conflict is related to prior conflict ${conflictDoc.relatedConflictId})`
    : ''

  const results = []
  for (const dept of depts) {
    if (dept.toLowerCase() === (proposerDepartment || '').toLowerCase()) {
      continue // skip proposer
    }

    const dedupKey = `PROPOSE:${conflictDoc.conflictId}:${plan.id}:${dept}`
    const notif = await sendNotification({
      recipientDepartment: dept,
      recipientRole: 'department_head',
      conflictId: conflictDoc.conflictId,
      type: 'PLAN_APPROVAL_REQUEST',
      title: `Plan Approval Requested: ${plan.title}`,
      message: `${proposerDepartment || 'A department head'} has proposed resolution plan "${plan.title}" for conflict ${conflictDoc.conflictId}${relNote}. Your review and approval is required before it is forwarded to the Administrator.`,
      planId: plan.id,
      planTitle: plan.title,
      proposedBy: proposerUser?.fullName || 'Department Head',
      proposedDepartment: proposerDepartment,
      actionRequired: true,
      dedupKey,
      metadata: {
        conflictId: conflictDoc.conflictId,
        planId: plan.id,
      },
    })
    if (notif) results.push(notif)
  }
  return results
}

/**
 * When a peer department head approves the plan:
 * If all depts approved, notify Administrator and proposer.
 * If not all, notify proposer.
 */
async function notifyPlanPeerApproved({
  conflictDoc,
  plan,
  approverUser,
  approverDepartment,
  allApproved,
}) {
  const depts = getInvolvedDepartments(conflictDoc)
  const results = []

  const relNote = conflictDoc.relatedConflictId
    ? ` (Note: This conflict is related to prior conflict ${conflictDoc.relatedConflictId})`
    : ''

  if (allApproved) {
    // 1. Notify Administrator
    const adminKey = `ALL_APPROVED_ADMIN:${conflictDoc.conflictId}:${plan.id}`
    const adminNotif = await sendNotification({
      recipientRole: 'administrator',
      conflictId: conflictDoc.conflictId,
      type: 'ALL_DEPTS_APPROVED',
      title: `All Departments Approved Plan: ${plan.title}`,
      message: `All participating department heads (${depts.join(', ')}) have accepted resolution plan "${plan.title}" for conflict ${conflictDoc.conflictId}${relNote}. Ready for final Administrator state clearance.`,
      planId: plan.id,
      planTitle: plan.title,
      proposedBy: approverUser?.fullName || 'Department Head',
      proposedDepartment: approverDepartment,
      actionRequired: true,
      dedupKey: adminKey,
    })
    if (adminNotif) results.push(adminNotif)

    // 2. Notify all department heads
    for (const dept of depts) {
      const deptKey = `ALL_APPROVED_DEPT:${conflictDoc.conflictId}:${plan.id}:${dept}`
      const notif = await sendNotification({
        recipientDepartment: dept,
        recipientRole: 'department_head',
        conflictId: conflictDoc.conflictId,
        type: 'PLAN_APPROVED_BY_PEER',
        title: `Plan Accepted by All Departments: ${plan.title}`,
        message: `Plan "${plan.title}" for conflict ${conflictDoc.conflictId} has been agreed upon by all participating departments (${depts.join(', ')}). It is now awaiting final Administrator approval.`,
        planId: plan.id,
        planTitle: plan.title,
        dedupKey: deptKey,
      })
      if (notif) results.push(notif)
    }
  } else {
    // Notify proposer department
    const proposerDept = conflictDoc.appliedPlan?.proposedDepartment
    if (proposerDept) {
      const key = `PEER_APPROVED:${conflictDoc.conflictId}:${plan.id}:${approverDepartment}`
      const notif = await sendNotification({
        recipientDepartment: proposerDept,
        recipientRole: 'department_head',
        conflictId: conflictDoc.conflictId,
        type: 'PLAN_APPROVED_BY_PEER',
        title: `${approverDepartment} Accepted Plan`,
        message: `${approverDepartment} accepted proposed resolution plan "${plan.title}" for conflict ${conflictDoc.conflictId}.`,
        planId: plan.id,
        planTitle: plan.title,
        dedupKey: key,
      })
      if (notif) results.push(notif)
    }
  }

  return results
}

/**
 * When a department head rejects a proposed plan:
 * Notify all other department heads in this conflict.
 */
async function notifyPlanPeerRejected({
  conflictDoc,
  plan,
  rejecterUser,
  rejecterDepartment,
  reason,
}) {
  const depts = getInvolvedDepartments(conflictDoc)
  const results = []

  for (const dept of depts) {
    if (dept.toLowerCase() === (rejecterDepartment || '').toLowerCase()) continue

    const dedupKey = `PEER_REJECTED:${conflictDoc.conflictId}:${plan?.id || 'plan'}:${dept}:${Date.now()}`
    const notif = await sendNotification({
      recipientDepartment: dept,
      recipientRole: 'department_head',
      conflictId: conflictDoc.conflictId,
      type: 'PLAN_REJECTED_BY_PEER',
      title: `${rejecterDepartment} Rejected Proposed Plan`,
      message: `${rejecterDepartment} declined proposed plan "${plan?.title || 'Resolution Plan'}" for conflict ${conflictDoc.conflictId}. Reason: ${reason || 'Alternative plan requested.'} Please review and propose an updated plan.`,
      planId: plan?.id,
      planTitle: plan?.title,
      reason: reason || '',
      dedupKey,
      metadata: {
        reason: reason || '',
      },
    })
    if (notif) results.push(notif)
  }
  return results
}

/**
 * When Administrator Approves / Rejects / Rechecks:
 * Notify all department heads involved in the conflict.
 */
async function notifyAdminAction({
  conflictDoc,
  action, // 'approve' | 'reject' | 'recheck'
  reason,
  adminUser,
}) {
  const depts = getInvolvedDepartments(conflictDoc)
  const results = []

  const typeMap = {
    approve: 'ADMIN_APPROVED',
    reject: 'ADMIN_REJECTED',
    recheck: 'ADMIN_RECHECK',
  }
  const titleMap = {
    approve: 'Conflict Resolution Approved by Administrator',
    reject: 'Conflict Resolution Rejected by Administrator',
    recheck: 'Administrator Requested Recheck on Conflict',
  }

  const type = typeMap[action]
  const title = titleMap[action]

  for (const dept of depts) {
    // Unique dedup key per action event
    const dedupKey = `ADMIN_${action.toUpperCase()}:${conflictDoc.conflictId}:${dept}:${conflictDoc.updatedAt ? new Date(conflictDoc.updatedAt).getTime() : Date.now()}`
    let message = ''

    if (action === 'approve') {
      message = `Administrator (${adminUser?.fullName || 'State Admin'}) approved the resolution plan for conflict ${conflictDoc.conflictId}. The conflict has been marked as Resolved.`
    } else if (action === 'reject') {
      message = `Administrator rejected the proposed plan for conflict ${conflictDoc.conflictId}. Reason: ${reason || 'Plan declined.'}`
    } else if (action === 'recheck') {
      message = `Administrator requested rechecking for conflict ${conflictDoc.conflictId}. Instructions: ${reason || 'Please review schedule and propose alternative.'} Visible in your Rechecking tab.`
    }

    const notif = await sendNotification({
      recipientDepartment: dept,
      recipientRole: 'department_head',
      conflictId: conflictDoc.conflictId,
      type,
      title,
      message,
      reason: reason || '',
      dedupKey,
      metadata: {
        action,
        reason,
        adminName: adminUser?.fullName || 'State Admin',
      },
    })
    if (notif) results.push(notif)
  }

  return results
}

/**
 * When a department head manually updates tender dates:
 * Notify the OTHER department head(s) for approval.
 */
async function notifyManualScheduleProposed({
  conflictDoc,
  manualPlanType,
  proposerUser,
  proposerDepartment,
}) {
  const depts = getInvolvedDepartments(conflictDoc)
  if (depts.length <= 1) return []

  const relNote = conflictDoc.relatedConflictId
    ? ` (Note: This conflict is related to prior conflict ${conflictDoc.relatedConflictId})`
    : ''

  const results = []
  for (const dept of depts) {
    if (dept.toLowerCase() === (proposerDepartment || '').toLowerCase()) continue

    const dedupKey = `MANUAL_PROPOSE:${conflictDoc.conflictId}:${Date.now()}:${dept}`
    const notif = await sendNotification({
      recipientDepartment: dept,
      recipientRole: 'department_head',
      conflictId: conflictDoc.conflictId,
      type: 'PLAN_APPROVAL_REQUEST',
      title: `Manual Plan Approval Requested: ${manualPlanType || 'Manual Allocation'}`,
      message: `${proposerDepartment || 'A department head'} has manually adjusted schedules using "${manualPlanType || 'Manual Allocation'}" for conflict ${conflictDoc.conflictId}${relNote}. Your review and approval is required before forwarding to Administrator.`,
      planId: 'MANUAL-PLAN',
      planTitle: manualPlanType || 'Manual Allocation',
      proposedBy: proposerUser?.fullName || 'Department Head',
      proposedDepartment: proposerDepartment,
      actionRequired: true,
      dedupKey,
      metadata: {
        conflictId: conflictDoc.conflictId,
        planType: manualPlanType,
        isManual: true,
      },
    })
    if (notif) results.push(notif)
  }
  return results
}

module.exports = {
  sendNotification,
  getInvolvedDepartments,
  notifyPlanProposed,
  notifyPlanPeerApproved,
  notifyPlanPeerRejected,
  notifyAdminAction,
  notifyManualScheduleProposed,
}
