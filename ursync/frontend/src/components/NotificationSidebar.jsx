// src/components/NotificationSidebar.jsx
import React, { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useApi } from '../api/client'
import { useRole } from './RoleContext'

function formatNotificationTime(isoStr) {
  if (!isoStr) return ''
  const date = new Date(isoStr)
  const now = new Date()
  const diffSec = Math.floor((now - date) / 1000)

  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function getTypeBadge(type) {
  switch (type) {
    case 'PLAN_APPROVAL_REQUEST':
      return 'bg-amber-100 text-amber-800 border-amber-300'
    case 'PLAN_APPROVED_BY_PEER':
    case 'ALL_DEPTS_APPROVED':
    case 'ADMIN_APPROVED':
      return 'bg-emerald-100 text-emerald-800 border-emerald-300'
    case 'PLAN_REJECTED_BY_PEER':
    case 'ADMIN_REJECTED':
      return 'bg-red-100 text-red-800 border-red-300'
    case 'ADMIN_RECHECK':
      return 'bg-purple-100 text-purple-800 border-purple-300'
    default:
      return 'bg-blue-100 text-tn-blue border-blue-300'
  }
}

function getTypeLabel(type) {
  switch (type) {
    case 'PLAN_APPROVAL_REQUEST':
      return 'Action Required'
    case 'PLAN_APPROVED_BY_PEER':
      return 'Peer Accepted'
    case 'ALL_DEPTS_APPROVED':
      return 'All Departments Approved'
    case 'ADMIN_APPROVED':
      return 'Approved by Admin'
    case 'ADMIN_REJECTED':
      return 'Rejected by Admin'
    case 'ADMIN_RECHECK':
      return 'Recheck Requested'
    default:
      return 'Notification'
  }
}

function getNotificationReason(notif) {
  if (!notif) return null
  if (notif.reason && String(notif.reason).trim()) {
    return String(notif.reason).trim()
  }
  if (notif.metadata?.reason && String(notif.metadata.reason).trim()) {
    return String(notif.metadata.reason).trim()
  }
  const msg = notif.message || ''
  const reasonMatch = msg.match(/Reason:\s*([^.]+)/i)
  if (reasonMatch && reasonMatch[1]) {
    return reasonMatch[1].trim()
  }
  const instructionMatch = msg.match(/Instructions:\s*([^.]+)/i)
  if (instructionMatch && instructionMatch[1]) {
    return instructionMatch[1].trim()
  }
  return null
}

export default function NotificationSidebar({ open, onClose, onActionComplete }) {
  const navigate = useNavigate()
  const { apiFetch } = useApi()
  const { user } = useRole()

  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [actionLoadingId, setActionLoadingId] = useState(null)
  const [rejectPromptId, setRejectPromptId] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  const [selectedNotification, setSelectedNotification] = useState(null)

  const fetchNotifications = useCallback(async () => {
    try {
      setLoading(true)
      const res = await apiFetch('/notifications')
      if (res?.success) {
        setNotifications(res.notifications || [])
        setUnreadCount(res.unreadCount || 0)
      }
    } catch (err) {
      console.error('Error fetching notifications:', err)
    } finally {
      setLoading(false)
    }
  }, [apiFetch])

  useEffect(() => {
    if (open) {
      fetchNotifications()
    }
  }, [open, fetchNotifications])

  // Periodic polling every 20 seconds while open or closed
  useEffect(() => {
    fetchNotifications()
    const interval = setInterval(fetchNotifications, 20000)
    return () => clearInterval(interval)
  }, [fetchNotifications])

  const handleMarkAsRead = async (id, e) => {
    if (e) e.stopPropagation()
    try {
      await apiFetch(`/notifications/${id}/read`, { method: 'PATCH' })
      setNotifications((prev) =>
        prev.map((n) => (n._id === id ? { ...n, status: 'read' } : n))
      )
      setUnreadCount((prev) => Math.max(0, prev - 1))
    } catch (err) {
      console.error('Failed to mark notification as read:', err)
    }
  }

  const handleMarkAllAsRead = async () => {
    try {
      await apiFetch('/notifications/mark-all-read', { method: 'POST' })
      setNotifications((prev) => prev.map((n) => ({ ...n, status: 'read' })))
      setUnreadCount(0)
    } catch (err) {
      console.error('Failed to mark all as read:', err)
    }
  }

  const handlePeerApprove = async (notif, e) => {
    if (e) e.stopPropagation()
    setActionLoadingId(notif._id)
    try {
      const res = await apiFetch(`/conflicts/${notif.conflictId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'dept-approve',
          planId: notif.planId,
          planTitle: notif.planTitle,
        }),
      })

      await handleMarkAsRead(notif._id)
      fetchNotifications()
      if (onActionComplete) onActionComplete(res.message)
      onClose()
      navigate('/conflicts', {
        state: {
          activeTab: 'Pending',
          appliedMessage: res.message || 'Plan accepted successfully.',
        },
      })
    } catch (err) {
      alert(err.message || 'Failed to approve plan.')
    } finally {
      setActionLoadingId(null)
    }
  }

  const handlePeerReject = async (notif, e) => {
    if (e) e.stopPropagation()
    if (!rejectReason.trim()) {
      alert('Please enter a reason for rejecting the plan.')
      return
    }

    setActionLoadingId(notif._id)
    try {
      const res = await apiFetch(`/conflicts/${notif.conflictId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'dept-reject',
          planId: notif.planId,
          planTitle: notif.planTitle,
          reason: rejectReason.trim(),
        }),
      })

      await handleMarkAsRead(notif._id)
      setRejectPromptId(null)
      setRejectReason('')
      fetchNotifications()
      if (onActionComplete) onActionComplete(res.message)
      onClose()
      navigate('/conflicts', {
        state: {
          activeTab: 'Pending',
          appliedMessage: res.message || 'Plan rejected.',
        },
      })
    } catch (err) {
      alert(err.message || 'Failed to reject plan.')
    } finally {
      setActionLoadingId(null)
    }
  }

  const handleNotificationClick = (notif) => {
    setSelectedNotification(notif)
    if (notif.status === 'unread') {
      handleMarkAsRead(notif._id)
    }
  }

  const handleOpenConflict = (conflictId) => {
    onClose()
    navigate(`/conflicts/${conflictId}`, {
      state: { fromTab: 'conflicts' },
    })
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 overflow-hidden animate-fade-in">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="fixed inset-y-0 right-0 max-w-full flex pl-10">
        <aside
          className="w-80 sm:w-96 bg-white shadow-2xl border-l border-tn-border flex flex-col h-full overflow-hidden"
          aria-label="Department Notifications Panel"
        >
          {/* Header */}
          <div className="bg-tn-navy text-white px-5 py-4 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center">
                <svg className="w-4 h-4 text-tn-gold" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                  />
                </svg>
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold">Notifications</h2>
                  {unreadCount > 0 && (
                    <span className="bg-red-500 text-white text-[10px] font-bold px-1.5 py-0.2 rounded-full">
                      {unreadCount} new
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-white/70">Conflict Alerts &amp; Inter-Dept Approvals</p>
              </div>
            </div>

            <button
              onClick={onClose}
              className="text-white/70 hover:text-white transition-colors p-1"
              aria-label="Close notifications panel"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Subheader bar */}
          <div className="px-5 py-2.5 bg-tn-light border-b border-tn-border flex items-center justify-between text-xs flex-shrink-0">
            <span className="text-tn-muted font-medium">
              {notifications.length} notification{notifications.length !== 1 ? 's' : ''}
            </span>
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllAsRead}
                className="text-tn-blue hover:text-tn-navy font-semibold text-[11px] transition-colors"
              >
                Mark all as read
              </button>
            )}
          </div>

          {/* Notifications List */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3.5 [scrollbar-width:thin]">
            {loading && notifications.length === 0 ? (
              <div className="py-16 text-center text-tn-muted text-xs">
                <div className="w-7 h-7 border-3 border-tn-blue border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                Loading alerts...
              </div>
            ) : notifications.length === 0 ? (
              <div className="py-20 text-center text-tn-muted">
                <div className="w-12 h-12 rounded-full bg-tn-light border border-tn-border flex items-center justify-center mx-auto mb-3 text-tn-muted">
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.6}
                      d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                    />
                  </svg>
                </div>
                <p className="text-xs font-semibold text-tn-navy">No New Notifications</p>
                <p className="text-[11px] text-tn-muted mt-1 max-w-[220px] mx-auto">
                  You will be notified here when conflicts require inter-department approval or state clearances.
                </p>
              </div>
            ) : (
              notifications.map((notif) => {
                const isUnread = notif.status === 'unread'
                const isApprovalReq = notif.type === 'PLAN_APPROVAL_REQUEST'
                const isPeerApproved = notif.type === 'PLAN_APPROVED_BY_PEER' || notif.type === 'ALL_DEPTS_APPROVED'
                const isRejected = notif.type === 'PLAN_REJECTED_BY_PEER' || notif.type === 'ADMIN_REJECTED'
                const isRecheck = notif.type === 'ADMIN_RECHECK'

                return (
                  <div
                    key={notif._id}
                    onClick={() => handleNotificationClick(notif)}
                    className={`rounded-xl border p-3.5 transition-all cursor-pointer relative ${
                      isUnread
                        ? 'bg-blue-50/40 border-blue-200 shadow-xs'
                        : 'bg-white border-tn-border hover:bg-tn-light/50'
                    }`}
                  >
                    {isUnread && (
                      <span className="absolute top-3 right-3 w-2 h-2 rounded-full bg-tn-blue" />
                    )}

                    <div className="flex items-start gap-2.5">
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${
                          isApprovalReq
                            ? 'bg-amber-100 text-amber-700'
                            : isPeerApproved
                            ? 'bg-emerald-100 text-emerald-700'
                            : isRejected
                            ? 'bg-red-100 text-red-600'
                            : isRecheck
                            ? 'bg-purple-100 text-purple-700'
                            : 'bg-blue-100 text-tn-blue'
                        }`}
                      >
                        {isApprovalReq ? (
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                          </svg>
                        ) : isPeerApproved ? (
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                          </svg>
                        ) : isRejected ? (
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        ) : (
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                          </svg>
                        )}
                      </div>

                      <div className="flex-1 min-w-0 pr-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[9px] font-bold font-mono px-1.5 py-0.2 rounded bg-tn-light border border-tn-border text-tn-navy">
                            {notif.conflictId}
                          </span>
                          <span className="text-[10px] text-tn-muted">
                            {formatNotificationTime(notif.createdAt)}
                          </span>
                        </div>

                        <p className="text-xs font-bold text-tn-navy mt-1 leading-snug">
                          {notif.title}
                        </p>
                        <p className="text-[11px] text-tn-muted mt-1 leading-relaxed">
                          {notif.message}
                        </p>

                        {/* Interactive Peer Action Area */}
                        {isApprovalReq && notif.actionRequired && (
                          <div
                            className="mt-3 pt-2.5 border-t border-tn-border/60 flex flex-col gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {rejectPromptId === notif._id ? (
                              <div className="space-y-2">
                                <input
                                  type="text"
                                  value={rejectReason}
                                  onChange={(e) => setRejectReason(e.target.value)}
                                  placeholder="State reason for declining..."
                                  className="w-full px-2.5 py-1.5 text-xs border border-tn-border rounded bg-white text-tn-navy focus:outline-none focus:ring-1 focus:ring-tn-blue"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => setRejectPromptId(null)}
                                    className="btn-secondary text-[10px] py-1 px-2.5"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    onClick={(e) => handlePeerReject(notif, e)}
                                    disabled={actionLoadingId === notif._id}
                                    className="bg-red-600 hover:bg-red-700 text-white text-[10px] font-semibold py-1 px-3 rounded shadow-xs"
                                  >
                                    Confirm Decline
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center gap-2">
                                <button
                                  onClick={(e) => handlePeerApprove(notif, e)}
                                  disabled={actionLoadingId === notif._id}
                                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold py-1.5 px-3 rounded-lg shadow-xs flex items-center justify-center gap-1 transition-colors"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                                  </svg>
                                  Accept Plan
                                </button>
                                <button
                                  onClick={() => setRejectPromptId(notif._id)}
                                  disabled={actionLoadingId === notif._id}
                                  className="flex-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-[11px] font-semibold py-1.5 px-3 rounded-lg shadow-xs flex items-center justify-center gap-1 transition-colors"
                                >
                                  Decline
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {/* Footer */}
          <div className="p-3 bg-tn-light border-t border-tn-border flex-shrink-0 text-center">
            <button
              onClick={() => {
                onClose()
                navigate('/conflicts')
              }}
              className="text-xs text-tn-blue hover:text-tn-navy font-semibold transition-colors"
            >
              Go to Tender Conflicts Dashboard &rarr;
            </button>
          </div>
        </aside>
      </div>

      {/* ── Notification Detail Modal with Blurred Backdrop ────────────── */}
      {selectedNotification && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50 backdrop-blur-md animate-fade-in"
          onClick={() => setSelectedNotification(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl border border-tn-border max-w-lg w-full overflow-hidden flex flex-col animate-scale-in"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="bg-tn-navy text-white px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0">
                  <svg className="w-4.5 h-4.5 text-tn-gold" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                    />
                  </svg>
                </div>
                <div>
                  <h3 className="text-sm font-bold leading-tight">Notification Alert</h3>
                  <p className="text-[10px] text-white/70 font-mono">
                    Conflict ID: {selectedNotification.conflictId} · {formatNotificationTime(selectedNotification.createdAt)}
                  </p>
                </div>
              </div>

              {/* Cross (x) Button to go back */}
              <button
                onClick={() => setSelectedNotification(null)}
                className="text-white/70 hover:text-white hover:bg-white/10 p-1.5 rounded-lg transition-colors"
                aria-label="Close notification details"
                title="Go back"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto [scrollbar-width:thin]">
              {/* Notification Title & Badge */}
              <div>
                <div className="flex items-center gap-2 mb-1.5">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getTypeBadge(selectedNotification.type)}`}>
                    {getTypeLabel(selectedNotification.type)}
                  </span>
                  <span className="text-[10px] font-mono text-tn-muted bg-tn-light px-2 py-0.5 rounded border border-tn-border">
                    {selectedNotification.conflictId}
                  </span>
                </div>
                <h4 className="text-base font-bold text-tn-navy leading-snug">
                  {selectedNotification.title}
                </h4>
              </div>

              {/* Notification Message in a separate div */}
              <div className="bg-tn-light/70 border border-tn-border rounded-xl p-4 text-xs space-y-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-tn-muted">
                  Notification Message
                </span>
                <p className="text-xs text-tn-navy leading-relaxed whitespace-pre-line font-medium">
                  {selectedNotification.message}
                </p>
              </div>

              {/* Reason (if notification has a reason) */}
              {getNotificationReason(selectedNotification) && (
                <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-4 text-xs text-amber-950 space-y-1.5">
                  <div className="flex items-center gap-1.5 font-bold text-amber-800 text-[11px] uppercase tracking-wide">
                    <svg className="w-4 h-4 text-amber-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Reason / Remarks
                  </div>
                  <p className="text-xs text-amber-900 leading-relaxed font-semibold pl-5">
                    {getNotificationReason(selectedNotification)}
                  </p>
                </div>
              )}

              {/* Proposed Plan Details (if applicable) */}
              {selectedNotification.planTitle && (
                <div className="bg-blue-50/60 border border-blue-200/80 rounded-xl p-3.5 text-xs text-tn-navy flex items-center justify-between">
                  <div>
                    <span className="text-[10px] text-tn-muted font-semibold uppercase">Proposed Plan</span>
                    <p className="font-bold text-tn-blue">{selectedNotification.planTitle}</p>
                    {selectedNotification.proposedDepartment && (
                      <p className="text-[11px] text-tn-muted">
                        By: {selectedNotification.proposedDepartment} ({selectedNotification.proposedBy || 'Department Head'})
                      </p>
                    )}
                  </div>
                  <span className="text-xs font-mono font-bold bg-white px-2 py-1 rounded border border-blue-200 text-tn-navy">
                    {selectedNotification.planId || 'PLAN'}
                  </span>
                </div>
              )}

              {/* Interactive Peer Action if required */}
              {selectedNotification.type === 'PLAN_APPROVAL_REQUEST' && selectedNotification.actionRequired && (
                <div className="pt-2 border-t border-tn-border space-y-2">
                  {rejectPromptId === selectedNotification._id ? (
                    <div className="space-y-2">
                      <textarea
                        rows={2}
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="State reason for declining this proposed plan..."
                        className="w-full px-3 py-2 text-xs border border-tn-border rounded-lg bg-white text-tn-navy focus:outline-none focus:ring-2 focus:ring-red-400"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => setRejectPromptId(null)}
                          className="btn-secondary text-xs px-3 py-1.5"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={(e) => {
                            handlePeerReject(selectedNotification, e)
                            setSelectedNotification(null)
                          }}
                          disabled={actionLoadingId === selectedNotification._id}
                          className="bg-red-600 hover:bg-red-700 text-white text-xs font-semibold py-1.5 px-3 rounded-lg shadow-xs"
                        >
                          Confirm Decline
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={(e) => {
                          handlePeerApprove(selectedNotification, e)
                          setSelectedNotification(null)
                        }}
                        disabled={actionLoadingId === selectedNotification._id}
                        className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold py-2 px-3 rounded-lg shadow-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                        </svg>
                        Accept &amp; Approve Plan
                      </button>
                      <button
                        onClick={() => setRejectPromptId(selectedNotification._id)}
                        disabled={actionLoadingId === selectedNotification._id}
                        className="flex-1 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold py-2 px-3 rounded-lg shadow-xs flex items-center justify-center gap-1.5 transition-colors"
                      >
                        Decline Plan
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="bg-tn-light px-5 py-3 border-t border-tn-border flex items-center justify-between">
              <button
                onClick={() => setSelectedNotification(null)}
                className="btn-secondary text-xs px-4 py-2"
              >
                Go Back
              </button>
              <button
                onClick={() => {
                  const conflictId = selectedNotification.conflictId
                  setSelectedNotification(null)
                  handleOpenConflict(conflictId)
                }}
                className="btn-primary text-xs px-4 py-2 flex items-center gap-1.5"
              >
                <span>View Conflict</span>
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
