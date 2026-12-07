// src/pages/ConflictDetails.jsx
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import { useRole, ROLES } from '../components/RoleContext'
import { useApi } from '../api/client'
import { MessageCircle } from "lucide-react";

// ── Helpers ─────────────────────────────────────────────────────────────────
function formatDate(d) {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  })
}

function formatDateTime(d) {
  if (!d) return '—'
  return new Date(d).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

const LEVEL_STYLES = {
  High:   { bg: 'bg-red-50',    border: 'border-red-200',    text: 'text-red-600',    icon: 'text-red-500'    },
  Medium: { bg: 'bg-amber-50',  border: 'border-amber-200',  text: 'text-amber-700',  icon: 'text-amber-500'  },
  Low:    { bg: 'bg-emerald-50',border: 'border-emerald-200',text: 'text-emerald-700',icon: 'text-emerald-500'},
}

const AI_INSIGHTS = [
  { icon: 'clock',    title: 'Location Proximity', text: 'Both projects share the same infrastructure corridor or adjacent zone.' },
  { icon: 'overlap',  title: 'Resource Overlap',   text: 'Concurrent schedules risk machinery contention and worker shortages.' },
  { icon: 'public',   title: 'Public Impact',      text: 'Simultaneous excavation risks road closure and severe transit congestion.' },
  { icon: 'weather',  title: 'Weather Factor',     text: 'Seasonal monsoon windows require strict completion before rain sets in.' },
]

const INSIGHT_ICON_PATHS = {
  clock:   'M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  overlap: 'M17 20.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM7 20.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM12 3l4 8H8l4-8z',
  public:  'M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87M9 7a4 4 0 118 0 4 4 0 01-8 0z',
  weather: 'M20 16.5A4.5 4.5 0 0015.5 12h-.34a6 6 0 10-9.32 6.02M8 21l2-3m3 3l2-3m-6 0h6',
}

// ── Tab bar ─────────────────────────────────────────────────────────────────
const TABS = [
  { id: 'conflict',  label: 'Conflict',   icon: 'warning' },
  { id: 'ai_suggest', label: 'AI Suggest', icon: 'sparkle' },
]

export default function ConflictDetails() {
  const navigate = useNavigate()
  const params = useParams()
  const location = useLocation()
  const { role, user } = useRole()
  const { apiFetch } = useApi()
  const messagesEndRef = useRef(null)

  const [conflictData, setConflictData] = useState(location.state?.conflict || null)
  const [loading, setLoading] = useState(!location.state?.conflict)
  const [error, setError] = useState(null)

  // ── Fetch fresh conflict from API (supports deep-linking / refresh) ──────
  const loadConflict = useCallback(async () => {
    const id = params.id || location.state?.conflict?.id
    if (!id) return

    try {
      if (!conflictData) setLoading(true)
      const res = await apiFetch(`/conflicts/${id}?allPlans=true`)
      const fresh = res.conflict || res.data || res
      setConflictData(fresh)
    } catch (err) {
      console.error('Error loading conflict details:', err)
      if (!conflictData) {
        setError(err.message || 'Failed to load conflict details.')
      }
    } finally {
      setLoading(false)
    }
  }, [params.id, location.state, apiFetch, conflictData])

  useEffect(() => {
    loadConflict()
  }, [loadConflict])

  const conflict = conflictData || location.state?.conflict

  // ── Role matching ────────────────────────────────────────────────────────
  const normalizedRole = String(role || '').trim().toLowerCase()
  const isAdministrator = normalizedRole === ROLES.ADMINISTRATOR.toLowerCase()
  const isDepartmentHead = normalizedRole === ROLES.DEPARTMENT_HEAD.toLowerCase()
  const isDepartmentEmployee = normalizedRole === (ROLES.DEPARTMENT_EMPLOYEE || 'department employee').toLowerCase()
  const isDepartmentUser = isDepartmentHead || isDepartmentEmployee

  const now = useMemo(() => new Date(), [])
  const isT1Started = useMemo(() => {
    return Boolean(conflict?.tender1?.isStarted || (conflict?.tender1?.startDate && new Date(conflict.tender1.startDate) <= now))
  }, [conflict, now])
  const isT2Started = useMemo(() => {
    return Boolean(conflict?.tender2?.isStarted || (conflict?.tender2?.startDate && new Date(conflict.tender2.startDate) <= now))
  }, [conflict, now])
  const isAutoRejectedDueToOngoing = useMemo(() => {
    return Boolean(
      conflict?.autoRejectedDueToOngoing ||
      (conflict?.status === 'Rejected' && (isT1Started || isT2Started)) ||
      (conflict?.status && conflict?.status !== 'Resolved' && (isT1Started || isT2Started))
    )
  }, [conflict, isT1Started, isT2Started])

  const canEdit = !isAutoRejectedDueToOngoing && (isDepartmentUser || isAdministrator)
  const applyChanges = !isAutoRejectedDueToOngoing && (isDepartmentUser || isAdministrator)

  const userDepartment = user?.departmentId?.name || user?.department || 'Highways Department'

  // Match which tender in this conflict belongs to the employee's department
  const myTender = useMemo(() => {
    if (!conflict) return { name: '', department: '', startDate: '' }
    if (conflict.tender1?.department === userDepartment) return conflict.tender1
    if (conflict.tender2?.department === userDepartment) return conflict.tender2
    return conflict.tender1 || {}
  }, [conflict, userDepartment])

  // All tenders in this conflict (supports 2, 3, or more tenders)
  const allTenders = useMemo(() => {
    if (!conflict) return []
    return (Array.isArray(conflict.tenders) && conflict.tenders.length > 0)
      ? conflict.tenders
      : [conflict.tender1, conflict.tender2].filter(Boolean)
  }, [conflict])

  // Tenders editable by the current user:
  // - Administrator can edit all unstarted tenders in the conflict.
  // - Department Head can only edit unstarted tenders belonging to their own department.
  // - If any tender is commenced, all editing in this conflict is locked.
  const editableTenders = useMemo(() => {
    if (!conflict || isAutoRejectedDueToOngoing) return []
    if (isAdministrator) return allTenders.filter(t => !t.isStarted && (!t.startDate || new Date(t.startDate) > now))
    const uDept = (userDepartment || '').trim().toLowerCase()
    return allTenders.filter((t) => {
      const tDept = (t.department || '').trim().toLowerCase()
      const isUnstarted = !t.isStarted && (!t.startDate || new Date(t.startDate) > now)
      return tDept && uDept && tDept === uDept && isUnstarted
    })
  }, [conflict, isAdministrator, allTenders, userDepartment, isAutoRejectedDueToOngoing, now])

  const [activeTab, setActiveTab] = useState('conflict')
  const [editModalOpen, setEditModalOpen] = useState(false)
  const [selectedPlanType, setSelectedPlanType] = useState('Sequential - Day Allocation for Tenders')
  const [editForm, setEditForm] = useState({})
  const [editSubmitting, setEditSubmitting] = useState(false)
  const [editError, setEditError] = useState(null)
  const [statusSubmitting, setStatusSubmitting] = useState(false)
  const [adminActionModal, setAdminActionModal] = useState({ open: false, action: null, title: '', reason: '' })
  const [aiCombiningModal, setAiCombiningModal] = useState({
    open: false,
    stage: 1,
    text: '',
    newConflictId: null,
    error: null,
  })
  const [peerRejectModal, setPeerRejectModal] = useState({ open: false, reason: '' })
  const [toast, setToast] = useState(null)
  const [allRecommendationsOpen, setAllRecommendationsOpen] = useState(false)

  // ── Messages / Conflict Chat ─────────────────────────────────────────────
  const [messagePanelOpen, setMessagePanelOpen] = useState(false)
  const [messages, setMessages] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [participants, setParticipants] = useState([])
  const [messageDraft, setMessageDraft] = useState('')
  const [chatLoading, setChatLoading] = useState(false)
  const [sendError, setSendError] = useState(null)
  const [notAllowedNotice, setNotAllowedNotice] = useState(null)
  const isNearBottomRef = useRef(true)

  const conflictId = conflict?.id || params.id

  function formatMessageTime(t) {
    if (!t) return ''
    return new Date(t).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
  }

  function getDaySeparator(dStr) {
    if (!dStr) return null
    const date = new Date(dStr)
    const today = new Date()
    const yesterday = new Date()
    yesterday.setDate(today.getDate() - 1)

    if (date.toDateString() === today.toDateString()) {
      return 'Today'
    }
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday'
    }
    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })
  }

  function getTagBadgeStyle(roleName, senderTag = '') {
    if (roleName === 'Administrator' || senderTag.includes('Administrator')) {
      return 'bg-purple-100 text-purple-800 border-purple-200'
    }
    if (senderTag.includes('Highways') || senderTag.includes('Road')) {
      return 'bg-blue-100 text-tn-blue border-blue-200'
    }
    if (senderTag.includes('Water') || senderTag.includes('TWAD') || senderTag.includes('PWD') || senderTag.includes('Public Works')) {
      return 'bg-emerald-100 text-emerald-800 border-emerald-200'
    }
    if (senderTag.includes('Electricity') || senderTag.includes('Power') || senderTag.includes('TANGEDCO')) {
      return 'bg-amber-100 text-amber-800 border-amber-200'
    }
    return 'bg-gray-100 text-gray-800 border-gray-200'
  }

  function handleChatScroll(e) {
    const el = e.currentTarget
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    isNearBottomRef.current = distanceToBottom < 60
  }

  // 1. Unread count refresh (runs on mount and every 15s while panel is closed)
  useEffect(() => {
    if (!conflictId) return

    let isMounted = true

    const fetchUnread = async () => {
      try {
        const res = await apiFetch(`/conflict-messages/${conflictId}/unread-count`)
        if (isMounted && typeof res?.unreadCount === 'number') {
          setUnreadCount(res.unreadCount)
        }
      } catch (err) {
        if (isMounted && String(err.message).includes('403')) {
          setNotAllowedNotice('You are not a participant in this conflict discussion.')
        }
      }
    }

    fetchUnread()

    if (messagePanelOpen) return // Paused while panel is open

    const interval = setInterval(fetchUnread, 15000)
    return () => {
      isMounted = false
      clearInterval(interval)
    }
  }, [conflictId, messagePanelOpen, apiFetch])

  // 2. Load history & participants and mark read when panel opens
  useEffect(() => {
    if (!messagePanelOpen || !conflictId) return

    let isMounted = true

    const loadPanelData = async () => {
      setChatLoading(true)
      setSendError(null)
      try {
        const [historyRes, participantsRes] = await Promise.all([
          apiFetch(`/conflict-messages/${conflictId}`),
          apiFetch(`/conflict-messages/${conflictId}/participants`).catch(() => ({ participants: [] })),
        ])

        if (!isMounted) return

        if (Array.isArray(historyRes?.messages)) {
          setMessages(historyRes.messages)
        }
        if (Array.isArray(participantsRes?.participants)) {
          setParticipants(participantsRes.participants)
        }

        // Mark all messages as read
        await apiFetch(`/conflict-messages/${conflictId}/read`, { method: 'POST' }).catch(() => {})
        if (isMounted) {
          setUnreadCount(0)
          setTimeout(() => {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
          }, 100)
        }
      } catch (err) {
        if (!isMounted) return
        if (String(err.message).includes('403')) {
          setNotAllowedNotice('Access denied: Only involved Department Heads and Administrators can view or post.')
        } else {
          setSendError(err.message || 'Could not load conversation.')
        }
      } finally {
        if (isMounted) setChatLoading(false)
      }
    }

    loadPanelData()

    return () => {
      isMounted = false
    }
  }, [messagePanelOpen, conflictId, apiFetch])

  // 3. Fast polling (every 3.5s) while panel is open
  useEffect(() => {
    if (!messagePanelOpen || !conflictId || notAllowedNotice) return

    let isMounted = true

    const pollNewMessages = async () => {
      setMessages((current) => {
        const lastMsg = current[current.length - 1]
        const lastTime = lastMsg?.createdAt || lastMsg?.time

        if (lastTime) {
          apiFetch(`/conflict-messages/${conflictId}?after=${encodeURIComponent(new Date(lastTime).toISOString())}`)
            .then(async (res) => {
              if (!isMounted || !Array.isArray(res?.messages) || res.messages.length === 0) return

              setMessages((prev) => {
                const existingIds = new Set(prev.map((m) => m.id))
                const fresh = res.messages.filter((m) => !existingIds.has(m.id))
                if (fresh.length === 0) return prev

                const updated = [...prev, ...fresh]

                if (isNearBottomRef.current) {
                  setTimeout(() => {
                    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
                  }, 50)
                }
                return updated
              })

              await apiFetch(`/conflict-messages/${conflictId}/read`, { method: 'POST' }).catch(() => {})
              if (isMounted) setUnreadCount(0)
            })
            .catch(() => {})
        }
        return current
      })
    }

    const pollInterval = setInterval(pollNewMessages, 3500)
    return () => {
      isMounted = false
      clearInterval(pollInterval)
    }
  }, [messagePanelOpen, conflictId, notAllowedNotice, apiFetch])

  async function handleSendMessage() {
    const text = messageDraft.trim()
    if (!text || !conflictId || notAllowedNotice || conflict?.status === 'Resolved') return

    setSendError(null)
    const tempId = `temp-${Date.now()}`
    const myEmail = user?.email?.toLowerCase() || ''
    const myName = user?.fullName || 'You'
    const myRole = role === ROLES.ADMINISTRATOR ? 'Administrator' : 'Department Head'
    const myTag = role === ROLES.ADMINISTRATOR ? 'Administrator' : `${userDepartment} · Department Head`

    const optimistic = {
      id: tempId,
      conflictId,
      senderEmail: myEmail,
      senderName: myName,
      senderRole: myRole,
      senderTag: myTag,
      text,
      createdAt: new Date().toISOString(),
      self: true,
      pending: true,
    }

    setMessages((prev) => [...prev, optimistic])
    setMessageDraft('')

    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }, 50)

    try {
      const saved = await apiFetch(`/conflict-messages/${conflictId}`, {
        method: 'POST',
        body: JSON.stringify({ text }),
      })

      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...saved, self: true } : m))
      )
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId))
      setSendError(err.message || 'Failed to send message.')
      setMessageDraft(text)
    }
  }

  function showToast(message) {
    setToast(message)
    setTimeout(() => setToast(null), 3000)
  }

  function handleSelectPlanType(planType) {
    setSelectedPlanType(planType)
    const t1Start = conflict.tender1?.startDate ? new Date(conflict.tender1.startDate) : new Date()
    const t1End = conflict.tender1?.closingDate ? new Date(conflict.tender1.closingDate) : new Date(t1Start.getTime() + 30 * 86400000)
    const t2Start = conflict.tender2?.startDate ? new Date(conflict.tender2.startDate) : new Date()
    const t2End = conflict.tender2?.closingDate ? new Date(conflict.tender2.closingDate) : new Date(t2Start.getTime() + 30 * 86400000)

    const isT1First = t1Start.getTime() <= t2Start.getTime()
    const earlierTender = isT1First ? conflict.tender1 : conflict.tender2
    const laterTender = isT1First ? conflict.tender2 : conflict.tender1
    const earlierEnd = isT1First ? t1End : t2End

    const nextDay = new Date(earlierEnd.getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0]

    setEditForm((prev) => {
      const nextForm = { ...prev }
      Object.keys(nextForm).forEach((code) => {
        const item = { ...nextForm[code] }
        if (planType === 'Sequential - Day Allocation for Tenders') {
          if (code === laterTender?.tenderCode) {
            item.startDate = nextDay
            item.reason = `Sequential - Day Allocation: Starts on ${nextDay} after preceding project concludes on site.`
          } else {
            item.reason = `Sequential - Day Allocation: Full exclusive site possession during Phase 1.`
          }
          item.timeRange = 'Full Daily Working Window (07:00 AM – 06:00 PM)'
          item.shift = 'Standard Day Shift'
        } else if (planType === 'Date range & Time range allocation') {
          if (code === earlierTender?.tenderCode) {
            item.timeRange = '06:00 AM – 02:00 PM'
            item.shift = 'Morning Shift (06:00 AM – 02:00 PM)'
            item.reason = `Time range allocation: Dedicated Morning Shift to prevent equipment gridlock.`
          } else {
            item.timeRange = '02:30 PM – 10:30 PM'
            item.shift = 'Evening Shift (02:30 PM – 10:30 PM)'
            item.reason = `Time range allocation: Dedicated Evening Shift to prevent equipment gridlock.`
          }
        } else if (planType === 'Dynamic Zone-Swapping & Sector Division') {
          item.reason = `Dynamic Zone-Swapping: Physical corridor sector demarcation with scheduled midpoint swap.`
          item.timeRange = code === earlierTender?.tenderCode ? '06:00 AM – 02:00 PM' : '02:30 PM – 10:30 PM'
          item.shift = code === earlierTender?.tenderCode ? 'Sector A (Morning Shift)' : 'Sector B (Evening Shift)'
        } else {
          item.reason = item.reason || 'Custom manual schedule adjustment.'
          item.timeRange = item.timeRange || 'Full Day Window'
          item.shift = item.shift || 'Standard Day Shift'
        }
        nextForm[code] = item
      })
      return nextForm
    })
  }

  function openEditModal() {
    if (!canEdit || conflict.status === 'Resolved' || isAutoRejectedDueToOngoing) return
    if (isDepartmentHead && conflict.status === 'Requested') return
    if (editableTenders.length === 0) {
      showToast(`You can only edit project dates for your department (${userDepartment || 'assigned'}).`)
      return
    }

    const t1Start = conflict.tender1?.startDate ? new Date(conflict.tender1.startDate) : new Date()
    const t1End = conflict.tender1?.closingDate ? new Date(conflict.tender1.closingDate) : new Date(t1Start.getTime() + 30 * 86400000)
    const t2Start = conflict.tender2?.startDate ? new Date(conflict.tender2.startDate) : new Date()
    const isT1First = t1Start.getTime() <= t2Start.getTime()
    const laterTender = isT1First ? conflict.tender2 : conflict.tender1
    const earlierEnd = isT1First ? t1End : (conflict.tender2?.closingDate ? new Date(conflict.tender2.closingDate) : new Date())
    const nextDay = new Date(earlierEnd.getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0]

    const initial = {}
    editableTenders.forEach((t) => {
      const code = t.tenderCode || t.id
      const origDateStr = t.startDate ? new Date(t.startDate).toISOString().split('T')[0] : ''
      const isLater = code === laterTender?.tenderCode
      const suggestedDate = isLater ? nextDay : origDateStr

      initial[code] = {
        tenderCode: code,
        tenderName: t.name,
        department: t.department,
        startDate: suggestedDate,
        originalDate: origDateStr,
        timeRange: 'Full Daily Working Window (07:00 AM – 06:00 PM)',
        shift: 'Standard Day Shift',
        reason: isLater
          ? `Sequential - Day Allocation: Starts on ${suggestedDate} after preceding project concludes on site.`
          : 'Sequential - Day Allocation: Full exclusive site possession during Phase 1.',
      }
    })
    setSelectedPlanType('Sequential - Day Allocation for Tenders')
    setEditForm(initial)
    setEditError(null)
    setEditModalOpen(true)
  }

  function handleCancelEdit() {
    setEditModalOpen(false)
    setEditError(null)
  }

  async function handleApplyEdit() {
    setEditError(null)
    if (!canEdit || conflict.status === 'Resolved' || isAutoRejectedDueToOngoing) return

    if (isDepartmentHead && conflict.status === 'Requested') {
      setEditError('Schedule changes cannot be modified by Department Head while conflict status is Requested.')
      return
    }

    if (isAdministrator && conflict.status !== 'Requested') {
      setEditError('Schedule changes can only be applied by Administrator when conflict status is Requested.')
      return
    }

    const updates = []

    for (const t of editableTenders) {
      const code = t.tenderCode || t.id
      const isStarted = Boolean(t.isStarted || (t.startDate && new Date(t.startDate) <= new Date()))
      if (isStarted) continue // Neglect started project as it cannot be rescheduled

      const item = editForm[code]
      if (!item) continue

      if (!item.startDate) {
        setEditError(`Please provide a valid start date for "${item.tenderName || code}".`)
        return
      }

      if (!item.reason || !item.reason.trim()) {
        setEditError(`Please provide a reason for the schedule change of "${item.tenderName || code}".`)
        return
      }

      updates.push({
        tenderCode: item.tenderCode,
        startDate: item.startDate,
        timeRange: item.timeRange || null,
        shift: item.shift || null,
        reason: item.reason.trim(),
      })
    }

    if (updates.length === 0) {
      setEditError('No unstarted project schedules to update. Started projects cannot be rescheduled.')
      return
    }

    setEditSubmitting(true)
    try {
      const res = await apiFetch(`/conflicts/${conflict.id}/edit-schedule`, {
        method: 'PATCH',
        body: JSON.stringify({
          updates,
          manualPlanType: selectedPlanType,
          planCreationMode: 'Manual',
        }),
      })

      if (res.conflict) {
        setConflict(res.conflict)
      }
      setEditModalOpen(false)
      setActiveTab('conflict')
      showToast(res.message || 'Manual schedule plan applied successfully.')
    } catch (err) {
      setEditError(err.message || 'Failed to update tender schedules.')
      setEditSubmitting(false)
    }
  }

  // ── Combine Related Conflicts with AI (Both in Pending/Rechecking) ─────────
  async function handleCombineConflicts() {
    setAiCombiningModal({
      open: true,
      stage: 1,
      text: 'Analyzing multi-tender spatial contention & GIS corridor alignment...',
      newConflictId: null,
      error: null,
    })

    try {
      setTimeout(() => {
        setAiCombiningModal((prev) => ({
          ...prev,
          stage: 2,
          text: 'Correlating overlapping milestone windows across all participating projects...',
        }))
      }, 700)

      setTimeout(() => {
        setAiCombiningModal((prev) => ({
          ...prev,
          stage: 3,
          text: 'Executing Dual-Model AI Engine to synthesize unified collision-free schedule...',
        }))
      }, 1400)

      const res = await apiFetch(`/conflicts/${conflict.id}/combine-related`, {
        method: 'POST',
        body: JSON.stringify({ relatedConflictId: conflict.relatedConflictId }),
      })

      if (!res.success) {
        throw new Error(res.message || 'Failed to combine conflicts')
      }

      setAiCombiningModal((prev) => ({
        ...prev,
        stage: 4,
        text: `Successfully combined into ${res.newConflictId || 'new conflict'}! Redirecting to Pending Conflicts...`,
        newConflictId: res.newConflictId,
      }))

      setTimeout(() => {
        setAiCombiningModal({ open: false, stage: 1, text: '', newConflictId: null, error: null })
        navigate('/conflicts', {
          replace: true,
          state: {
            activeTab: 'Pending',
            appliedMessage: `Conflicts ${conflict.conflictId} & ${conflict.relatedConflictId} were successfully combined into ${res.newConflictId || ''}.`,
          },
        })
      }, 1200)
    } catch (err) {
      console.error('Error combining conflicts:', err)
      setAiCombiningModal((prev) => ({
        ...prev,
        stage: 5,
        error: err.message || 'Failed to combine conflicts with AI.',
      }))
    }
  }

  // ── Decouple / Branch from Approved Conflict ──────────────────────────────
  async function handleBranchFromApproved() {
    setStatusSubmitting(true)
    try {
      const res = await apiFetch(`/conflicts/${conflict.id}/branch-from-approved`, {
        method: 'POST',
      })
      if (res.success) {
        navigate('/conflicts', {
          replace: true,
          state: {
            activeTab: 'Pending',
            appliedMessage: res.message || 'Decoupled conflict workflow initiated.',
          },
        })
      }
    } catch (err) {
      console.error('branch error:', err)
      showToast(err.message || 'Failed to branch from approved conflict.')
    } finally {
      setStatusSubmitting(false)
    }
  }

  async function handleApplyPlan(plan = activePlan) {
    if (!plan || conflict.status === 'Resolved' || isAutoRejectedDueToOngoing) {
      if (isAutoRejectedDueToOngoing) {
        showToast('Action locked: Conflict is automatically rejected because work has commenced on site.')
      }
      return
    }
    setStatusSubmitting(true)
    try {
      const res = await apiFetch(`/conflicts/${conflict.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'apply-plan',
          planId: plan.id,
          planTitle: plan.title,
        }),
      })
      navigate('/conflicts', {
        replace: true,
        state: {
          activeTab: 'Requested',
          appliedMessage: res.message || `Plan "${plan.title}" applied successfully. Status is now Requested.`,
        },
      })
    } catch (err) {
      showToast(err.message || 'Failed to propose plan.')
      setStatusSubmitting(false)
    }
  }

  async function handlePeerAction(action, plan = activePlan, peerReason = '') {
    if (isAutoRejectedDueToOngoing) {
      showToast('Action locked: Conflict is automatically rejected because work has commenced on site.')
      return
    }
    setStatusSubmitting(true)
    try {
      const res = await apiFetch(`/conflicts/${conflict.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          action,
          planId: plan?.id || activePlan.id,
          planTitle: plan?.title || activePlan.title,
          reason: peerReason,
        }),
      })

      navigate('/conflicts', {
        replace: true,
        state: {
          activeTab: 'Pending',
          appliedMessage: res.message || 'Action submitted successfully.',
        },
      })
    } catch (err) {
      showToast(err.message || 'Failed to submit action.')
      setStatusSubmitting(false)
    }
  }

  function openAdminActionModal(action, customPlan = null) {
    if (isAutoRejectedDueToOngoing) {
      showToast('Action locked: Conflict is automatically rejected because work has commenced on site.')
      return
    }
    const targetPlan = customPlan || conflict.appliedPlan || activePlan
    const planTitle = targetPlan?.title || conflict.manualPlanType || 'Manual Schedule Plan'
    if (action === 'approve') {
      const isStandalone = targetPlan?.planType === 'Standalone New Tender Shift' || targetPlan?.preservesPreviousConflict === true
      setAdminActionModal({
        open: true,
        action: 'approve',
        title: `Confirm Plan Approval: "${planTitle}"`,
        reason: `Approved by Administrator (${user?.fullName || 'State Admin'})`,
        isStandalone,
        plan: targetPlan,
      })
    } else if (action === 'reject') {
      setAdminActionModal({
        open: true,
        action: 'reject',
        title: `Reject Plan: "${planTitle}"`,
        reason: '',
        plan: targetPlan,
      })
    } else if (action === 'recheck') {
      setAdminActionModal({
        open: true,
        action: 'recheck',
        title: 'Request Recheck from Department Head',
        reason: '',
        plan: targetPlan,
      })
    }
  }

  async function handleAdminAction(action, plan = activePlan, reasonInput = '') {
    if (isAutoRejectedDueToOngoing) {
      showToast('Action locked: Conflict is automatically rejected because work has commenced on site.')
      return
    }
    const targetPlan = adminActionModal.plan || plan || conflict.appliedPlan || activePlan
    setStatusSubmitting(true)
    try {
      const payload = { action }
      let targetTab = 'Pending'
      if (action === 'approve') {
        payload.planId = targetPlan?.id || conflict.appliedPlan?.id || 'manual-plan'
        payload.planTitle = targetPlan?.title || conflict.appliedPlan?.title || conflict.manualPlanType || 'Manual Plan'
        payload.reason = reasonInput || `Approved by Administrator (${user?.fullName || 'State Admin'})`
        targetTab = 'Resolved'
      } else if (action === 'reject') {
        payload.reason = reasonInput || 'Rejected by Administrator.'
        targetTab = 'Rejected'
      } else if (action === 'recheck') {
        payload.reason = reasonInput || 'Sent back to Department Head for rechecking.'
        targetTab = 'Rechecking'
      }

      const res = await apiFetch(`/conflicts/${conflict.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      })

      setAdminActionModal({ open: false, action: null, title: '', reason: '' })
      navigate('/conflicts', {
        replace: true,
        state: {
          activeTab: targetTab,
          appliedMessage: res.message || `Conflict marked as ${targetTab}.`,
        },
      })
    } catch (err) {
      showToast(err.message || `Failed to process ${action}.`)
      setStatusSubmitting(false)
    }
  }

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
    });
  }, [messages]);

  // Loading state
  if (loading && !conflict) {
    return (
      <div className="p-4 md:p-6 lg:p-8 space-y-6 min-h-screen flex flex-col items-center justify-center">
        <div className="w-10 h-10 border-4 border-tn-blue border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-sm text-tn-muted font-medium">Loading conflict details…</p>
      </div>
    )
  }

  // Error state
  if (error && !conflict) {
    return (
      <div className="p-4 md:p-6 lg:p-8 space-y-6 min-h-screen">
        <button
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-tn-muted hover:text-tn-blue transition-colors w-fit"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Conflicts
        </button>
        <div className="bg-red-50 border border-red-200 rounded-2xl p-6 text-center">
          <p className="text-sm font-semibold text-red-700">{error}</p>
        </div>
      </div>
    )
  }

  if (!conflict) return null

  const styles = LEVEL_STYLES[conflict.level] || LEVEL_STYLES.Medium

  // Dynamic project durations and overlap
  const duration1 = parseInt(conflict.tender1?.duration) || 30
  const duration2 = parseInt(conflict.tender2?.duration) || 20
  const maxDur = Math.max(duration1, duration2, 1)
  const barWidth1 = Math.min(100, Math.max(25, Math.round((duration1 / maxDur) * 100)))
  const barWidth2 = Math.min(100, Math.max(25, Math.round((duration2 / maxDur) * 100)))
  const overlapDays = conflict.overlapDays || 1

  // Dynamic pairwise and multi-tender overlap calculations for all participating projects
  const tenderOverlaps = useMemo(() => {
    if (!allTenders || allTenders.length === 0) return { pairs: [], joint: null, tenderStats: [] }

    const COLOR_THEMES = [
      { bar: 'bg-tn-blue', text: 'text-tn-blue', badge: 'bg-blue-100 text-tn-navy border-blue-200', dot: 'bg-blue-600', fill: '#1E3A8A' },
      { bar: 'bg-emerald-500', text: 'text-emerald-700', badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', dot: 'bg-emerald-600', fill: '#10B981' },
      { bar: 'bg-purple-600', text: 'text-purple-700', badge: 'bg-purple-100 text-purple-800 border-purple-200', dot: 'bg-purple-600', fill: '#9333EA' },
      { bar: 'bg-amber-500', text: 'text-amber-700', badge: 'bg-amber-100 text-amber-800 border-amber-200', dot: 'bg-amber-600', fill: '#F59E0B' },
      { bar: 'bg-rose-500', text: 'text-rose-700', badge: 'bg-rose-100 text-rose-800 border-rose-200', dot: 'bg-rose-600', fill: '#F43F5E' },
      { bar: 'bg-teal-600', text: 'text-teal-700', badge: 'bg-teal-100 text-teal-800 border-teal-200', dot: 'bg-teal-600', fill: '#0D9488' },
    ]

    const tenderStats = allTenders.map((t, idx) => {
      let dur = parseInt(t.duration)
      if (!dur || isNaN(dur)) {
        if (t.startDate && t.closingDate) {
          const s = new Date(t.startDate).getTime()
          const e = new Date(t.closingDate).getTime()
          dur = Math.max(1, Math.round((e - s) / (1000 * 60 * 60 * 24)))
        } else {
          dur = 30
        }
      }
      return {
        ...t,
        idx,
        label: `Project ${idx + 1}`,
        durationDays: dur,
        theme: COLOR_THEMES[idx % COLOR_THEMES.length],
      }
    })

    const globalMaxDur = Math.max(...tenderStats.map((t) => t.durationDays), 1)
    const statsWithWidth = tenderStats.map((t) => ({
      ...t,
      barWidth: Math.min(100, Math.max(20, Math.round((t.durationDays / globalMaxDur) * 100))),
    }))

    // Calculate all pairwise combinations
    const pairs = []
    for (let i = 0; i < allTenders.length; i++) {
      for (let j = i + 1; j < allTenders.length; j++) {
        const tA = allTenders[i]
        const tB = allTenders[j]
        const sA = tA.startDate ? new Date(tA.startDate).getTime() : null
        const eA = tA.closingDate ? new Date(tA.closingDate).getTime() : null
        const sB = tB.startDate ? new Date(tB.startDate).getTime() : null
        const eB = tB.closingDate ? new Date(tB.closingDate).getTime() : null

        let overlapDays = 0
        let overlapStart = null
        let overlapEnd = null
        let hasOverlap = false

        if (sA && eA && sB && eB) {
          overlapStart = Math.max(sA, sB)
          overlapEnd = Math.min(eA, eB)
          if (overlapStart <= overlapEnd) {
            overlapDays = Math.round((overlapEnd - overlapStart) / (1000 * 60 * 60 * 24)) + 1
            hasOverlap = true
          }
        }

        pairs.push({
          tenderA: tA,
          tenderB: tB,
          indexA: i,
          indexB: j,
          labelA: `T${i + 1}`,
          labelB: `T${j + 1}`,
          codeA: tA.tenderCode || `Tender-${i + 1}`,
          codeB: tB.tenderCode || `Tender-${j + 1}`,
          deptA: tA.department || 'Dept',
          deptB: tB.department || 'Dept',
          themeA: COLOR_THEMES[i % COLOR_THEMES.length],
          themeB: COLOR_THEMES[j % COLOR_THEMES.length],
          hasOverlap,
          overlapDays,
          startDate: overlapStart,
          endDate: overlapEnd,
        })
      }
    }

    // Collective multi-tender joint intersection (if 3+ tenders)
    let joint = null
    if (allTenders.length >= 3) {
      const starts = allTenders.map((t) => (t.startDate ? new Date(t.startDate).getTime() : NaN)).filter((n) => !isNaN(n))
      const ends = allTenders.map((t) => (t.closingDate ? new Date(t.closingDate).getTime() : NaN)).filter((n) => !isNaN(n))
      if (starts.length === allTenders.length && ends.length === allTenders.length) {
        const maxStart = Math.max(...starts)
        const minEnd = Math.min(...ends)
        const hasJoint = maxStart <= minEnd
        const jointDays = hasJoint ? Math.round((minEnd - maxStart) / (1000 * 60 * 60 * 24)) + 1 : 0
        joint = {
          hasJoint,
          jointDays,
          startDate: hasJoint ? maxStart : null,
          endDate: hasJoint ? minEnd : null,
          count: allTenders.length,
        }
      }
    }

    return { tenderStats: statsWithWidth, pairs, joint }
  }, [allTenders])

  // Dynamic resolution plans from API
  const allPlans = Array.isArray(conflict.plans) ? conflict.plans : []
  const bestPlan = conflict.bestPlan || allPlans[0] || {
    id: 'PLAN-1',
    rank: 1,
    title: 'Sequential Handover: Staged Execution Order',
    description: 'Complete projects strictly one after another in sequential order.',
    effectiveness: 95,
    score: 95,
    tag: 'Best',
    tagColor: 'bg-emerald-100 text-emerald-700',
    rankColor: 'bg-emerald-500',
    planType: 'Sequential Handover & Milestone Execution',
    scheduleType: 'Sequential',
    effortLevel: 'Low',
    riskReduction: '-95%',
    delayDays: 20,
    costImpact: 'None',
    resourceImpact: 'Low',
    reasons: [
      'Eliminates 100% of concurrent on-site contractor collisions',
      'Provides guaranteed single-contractor right-of-way throughout construction',
      'Zero risk of freshly laid utilities being damaged by competing heavy machinery',
    ],
  }

  // Active selected plan state (user can click any plan to view its schedule & details)
  const [selectedPlanId, setSelectedPlanId] = useState(null)

  const activePlan = useMemo(() => {
    if (!allPlans.length) return bestPlan
    if (selectedPlanId) {
      const found = allPlans.find((p) => p.id === selectedPlanId)
      if (found) return found
    }
    return bestPlan || allPlans[0]
  }, [allPlans, selectedPlanId, bestPlan])

  // Target tender for active plan preview
  const targetTender = activePlan.targetProject === 'Project 1' ? conflict.tender1 : conflict.tender2

  const ongoingAnalysis = useMemo(() => {
    if (activePlan?.ongoingAnalysis) return activePlan.ongoingAnalysis
    if (conflict?.hasOngoingTender || conflict?.autoRejectedDueToOngoing || isT1Started || isT2Started) {
      const list = []
      if (isT1Started && conflict.tender1) {
        list.push({
          tenderCode: conflict.tender1.tenderCode,
          name: conflict.tender1.name,
          department: conflict.tender1.department,
          startDate: conflict.tender1.startDate,
          closingDate: conflict.tender1.closingDate,
        })
      }
      if (isT2Started && conflict.tender2) {
        list.push({
          tenderCode: conflict.tender2.tenderCode,
          name: conflict.tender2.name,
          department: conflict.tender2.department,
          startDate: conflict.tender2.startDate,
          closingDate: conflict.tender2.closingDate,
        })
      }
      return {
        hasOngoing: true,
        ongoingTendersList: list,
        whyPostponed: 'Work has commenced on site for active project(s). Commenced projects cannot be rescheduled; remaining unstarted projects are safely postponed with a clearance buffer.',
        bufferGapDays: activePlan?.bufferGapDays || 7,
      }
    }
    return null
  }, [activePlan, conflict, isT1Started, isT2Started])

  // NOTE: This confidence score is the raw machine learning conflict probability (0.0 to 1.0)
  // produced by Model 1 (LightGBM), representing statistical probability of clash.
  // The plan scores and rankings below are predicted by Model 2 (AI Plan Recommendation Ranker).
  const rawModelProb = conflict.conflictProbability != null ? conflict.conflictProbability : 0.88
  const bannerConfidence = `${Math.round(rawModelProb * 100)}%`

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6 animate-fade-in min-h-screen">

      {/* ── Toast ─────────────────────────────────────────────────────── */}
      {toast && (
        <div className="fixed top-6 right-6 z-50 animate-fade-in">
          <div className="flex items-center gap-3 px-5 py-3 rounded-xl shadow-lg border text-sm font-medium bg-emerald-50 text-emerald-700 border-emerald-200">
            <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{toast}</span>
          </div>
        </div>
      )}

      {/* ── Edit Modal ────────────────────────────────────────────────── */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 animate-fade-in p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-tn-border p-6 w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between pb-3 border-b border-tn-border flex-shrink-0">
              <div>
                <h3 className="text-base font-bold text-tn-navy">Edit Tender Schedule</h3>
                <p className="text-xs text-tn-muted mt-0.5">
                  Conflict ID: <span className="font-mono font-semibold text-tn-navy">{conflict.id}</span>
                  {(isDepartmentHead || isDepartmentEmployee) && (
                    <span> · Department: <span className="font-medium text-tn-blue">{userDepartment}</span></span>
                  )}
                </p>
              </div>
              <button
                onClick={handleCancelEdit}
                className="text-tn-muted hover:text-tn-navy transition-colors p-1"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {editError && (
              <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium flex items-center gap-2 flex-shrink-0">
                <svg className="w-4 h-4 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>{editError}</span>
              </div>
            )}

            {/* Suggested Plan Type Selection */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex-shrink-0 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-tn-navy flex items-center gap-1.5">
                  <svg className="w-3.5 h-3.5 text-tn-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  Suggest Plan Type to Apply:
                </span>
                <span className="text-[10px] text-tn-blue font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200 truncate max-w-[200px]">
                  {selectedPlanType}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => handleSelectPlanType('Sequential - Day Allocation for Tenders')}
                  className={`p-2 rounded-lg border text-left transition-all ${
                    selectedPlanType === 'Sequential - Day Allocation for Tenders'
                      ? 'bg-blue-50 border-tn-blue text-tn-blue font-semibold ring-1 ring-tn-blue'
                      : 'bg-white border-gray-200 text-tn-navy hover:bg-gray-50'
                  }`}
                >
                  <div className="font-bold flex items-center justify-between">
                    <span>1. Sequential Day Plan</span>
                    {selectedPlanType === 'Sequential - Day Allocation for Tenders' && <span className="text-tn-blue">✓</span>}
                  </div>
                  <div className="text-[10px] text-tn-muted mt-0.5 leading-tight">One tender completes, second starts after handoff.</div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectPlanType('Date range & Time range allocation')}
                  className={`p-2 rounded-lg border text-left transition-all ${
                    selectedPlanType === 'Date range & Time range allocation'
                      ? 'bg-blue-50 border-tn-blue text-tn-blue font-semibold ring-1 ring-tn-blue'
                      : 'bg-white border-gray-200 text-tn-navy hover:bg-gray-50'
                  }`}
                >
                  <div className="font-bold flex items-center justify-between">
                    <span>2. Date &amp; Time Range</span>
                    {selectedPlanType === 'Date range & Time range allocation' && <span className="text-tn-blue">✓</span>}
                  </div>
                  <div className="text-[10px] text-tn-muted mt-0.5 leading-tight">Morning (06:00–14:00) &amp; Evening (14:30–22:30) shifts.</div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectPlanType('Dynamic Zone-Swapping & Sector Division')}
                  className={`p-2 rounded-lg border text-left transition-all ${
                    selectedPlanType === 'Dynamic Zone-Swapping & Sector Division'
                      ? 'bg-blue-50 border-tn-blue text-tn-blue font-semibold ring-1 ring-tn-blue'
                      : 'bg-white border-gray-200 text-tn-navy hover:bg-gray-50'
                  }`}
                >
                  <div className="font-bold flex items-center justify-between">
                    <span>3. Dynamic Zone-Swap</span>
                    {selectedPlanType === 'Dynamic Zone-Swapping & Sector Division' && <span className="text-tn-blue">✓</span>}
                  </div>
                  <div className="text-[10px] text-tn-muted mt-0.5 leading-tight">Sector A &amp; B division with midpoint swap.</div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectPlanType('Custom Schedule Adjustment')}
                  className={`p-2 rounded-lg border text-left transition-all ${
                    selectedPlanType === 'Custom Schedule Adjustment'
                      ? 'bg-blue-50 border-tn-blue text-tn-blue font-semibold ring-1 ring-tn-blue'
                      : 'bg-white border-gray-200 text-tn-navy hover:bg-gray-50'
                  }`}
                >
                  <div className="font-bold flex items-center justify-between">
                    <span>4. Custom Date Input</span>
                    {selectedPlanType === 'Custom Schedule Adjustment' && <span className="text-tn-blue">✓</span>}
                  </div>
                  <div className="text-[10px] text-tn-muted mt-0.5 leading-tight">Freeform date &amp; justification input.</div>
                </button>
              </div>
            </div>

            {/* Scrollable list of editable tenders */}
            <div className="flex-1 overflow-y-auto py-3 space-y-3.5 pr-1 [scrollbar-width:thin]">
              <p className="text-xs text-tn-muted">
                {editableTenders.length > 1
                  ? `There are ${editableTenders.length} projects in this conflict belonging to your department. Set dates, shifts, and provide a reason for each project.`
                  : 'Verify suggested start date and provide mandatory reason for the schedule adjustment.'}
              </p>

              {editableTenders.map((tender, idx) => {
                const code = tender.tenderCode || tender.id
                const formItem = editForm[code] || {}
                const isStarted = Boolean(tender.isStarted || (tender.startDate && new Date(tender.startDate) <= new Date()))
                return (
                  <div key={code || idx} className="bg-tn-light/70 border border-tn-border rounded-xl p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[10px] font-semibold text-tn-blue bg-blue-100/70 border border-blue-200 px-2 py-0.5 rounded-full">
                            {code}
                          </span>
                          {isStarted && (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full">
                              🔒 Started (Locked)
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-bold text-tn-navy mt-1 leading-snug">{tender.name}</p>
                      </div>
                      <span className="text-[10px] text-tn-muted font-medium bg-white px-2 py-0.5 rounded border border-tn-border flex-shrink-0">
                        {tender.department}
                      </span>
                    </div>

                    {isStarted ? (
                      <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-1">
                        <p className="font-semibold text-amber-800 flex items-center gap-1.5">
                          <span>🔒</span> Project Commenced on Site ({formatDate(tender.startDate)})
                        </p>
                        <p className="text-[11px] text-amber-700 leading-relaxed">
                          This project is already underway. Its start date cannot be rescheduled. Only unstarted future tenders can have their schedules modified.
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* Time Range / Shift Field (if Time Range or Zone Swap selected) */}
                        {(selectedPlanType === 'Date range & Time range allocation' || selectedPlanType === 'Dynamic Zone-Swapping & Sector Division') && (
                          <div>
                            <label className="block text-xs font-semibold text-tn-navy mb-1">
                              Assigned Working Window &amp; Daily Shift
                            </label>
                            <select
                              value={formItem.shift || 'Morning Shift (06:00 AM – 02:00 PM)'}
                              onChange={(e) => {
                                const val = e.target.value
                                const tr = val.includes('Morning') ? '06:00 AM – 02:00 PM' :
                                           val.includes('Evening') ? '02:30 PM – 10:30 PM' :
                                           val.includes('Night') ? '10:00 PM – 05:00 AM' : '07:00 AM – 06:00 PM'
                                setEditForm((prev) => ({
                                  ...prev,
                                  [code]: { ...prev[code], shift: val, timeRange: tr },
                                }))
                              }}
                              className="w-full px-3 py-2 text-xs border border-tn-border rounded-lg bg-white text-tn-navy focus:outline-none focus:ring-2 focus:ring-tn-blue/30 focus:border-tn-blue"
                            >
                              <option value="Morning Shift (06:00 AM – 02:00 PM)">Morning Shift (06:00 AM – 02:00 PM)</option>
                              <option value="Evening Shift (02:30 PM – 10:30 PM)">Evening Shift (02:30 PM – 10:30 PM)</option>
                              <option value="Night Shift (10:00 PM – 05:00 AM)">Night Shift (10:00 PM – 05:00 AM)</option>
                              <option value="Full Daily Working Window (07:00 AM – 06:00 PM)">Full Daily Working Window (07:00 AM – 06:00 PM)</option>
                            </select>
                          </div>
                        )}

                        {/* Date Field */}
                        <div>
                          <label className="block text-xs font-semibold text-tn-navy mb-1">
                            Project Start Date <span className="text-red-500">*</span>
                          </label>
                          <input
                            type="date"
                            value={formItem.startDate || ''}
                            onChange={(e) => {
                              const val = e.target.value
                              setEditForm((prev) => ({
                                ...prev,
                                [code]: { ...prev[code], startDate: val },
                              }))
                            }}
                            className="w-full px-3 py-2 text-xs border border-tn-border rounded-lg bg-white text-tn-navy focus:outline-none focus:ring-2 focus:ring-tn-blue/30 focus:border-tn-blue"
                          />
                        </div>

                        {/* Reason Field */}
                        <div>
                          <label className="block text-xs font-semibold text-tn-navy mb-1">
                            Reason for Schedule Change <span className="text-red-500">*</span>
                          </label>
                          <textarea
                            rows={2}
                            placeholder={`Reason for changing ${code} start date (e.g., site preparation, utility clearance, avoiding overlap)...`}
                            value={formItem.reason || ''}
                            onChange={(e) => {
                              const val = e.target.value
                              setEditForm((prev) => ({
                                ...prev,
                                [code]: { ...prev[code], reason: val },
                              }))
                            }}
                            className="w-full px-3 py-2 text-xs border border-tn-border rounded-lg bg-white text-tn-navy focus:outline-none focus:ring-2 focus:ring-tn-blue/30 focus:border-tn-blue resize-none"
                          />
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>

            {/* Modal Footer */}
            <div className="pt-3 border-t border-tn-border flex items-center justify-end gap-3 flex-shrink-0">
              <button
                onClick={handleCancelEdit}
                disabled={editSubmitting}
                className="btn-secondary text-xs px-4 py-2"
              >
                Cancel
              </button>
              {(!isAdministrator || conflict.status === 'Requested') && conflict.status !== 'Resolved' && !(isDepartmentHead && conflict.status === 'Requested') ? (
                <button
                  onClick={handleApplyEdit}
                  disabled={editSubmitting}
                  className="btn-primary text-xs px-5 py-2 flex items-center gap-1.5 focus:outline-none focus:ring-0"
                >
                  {editSubmitting ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      Saving...
                    </>
                  ) : (
                    'Apply Schedule Changes'
                  )}
                </button>
              ) : (
                <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg font-medium">
                  {conflict.status === 'Resolved'
                    ? 'Conflict is Resolved. Schedule changes cannot be modified.'
                    : isDepartmentHead && conflict.status === 'Requested'
                    ? 'Schedule changes cannot be modified while conflict status is Requested.'
                    : 'Schedule changes can only be applied when status is Requested.'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Admin Action Modal (Recheck / Reject) ──────────────────────── */}
      {adminActionModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 animate-fade-in p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-tn-border p-6 w-full max-w-md flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-tn-border">
              <h3 className="text-base font-bold text-tn-navy">{adminActionModal.title}</h3>
              <button
                onClick={() => setAdminActionModal({ open: false, action: null, title: '', reason: '' })}
                className="text-tn-muted hover:text-tn-navy transition-colors p-1"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="py-4 space-y-3">
              {adminActionModal.action === 'approve' ? (
                <div className="space-y-3">
                  <div className={`p-3 rounded-xl border text-xs ${
                    adminActionModal.isStandalone
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      : 'bg-amber-50 border-amber-300 text-amber-950'
                  }`}>
                    <p className="font-bold mb-1 flex items-center gap-1.5">
                      <span>{adminActionModal.isStandalone ? '🛡️ Preserves Prior Conflict' : '⚠️ Supersedes & Archives Prior Conflict'}</span>
                    </p>
                    <p className="leading-relaxed">
                      {adminActionModal.isStandalone
                        ? `You have selected a Standalone plan. The incoming project schedule will be adjusted, and prior conflict ${conflict.relatedConflictId} WILL BE PRESERVED and not deleted.`
                        : `You have selected a combined resolution plan. Upon approval, prior conflict ${conflict.relatedConflictId} WILL BE SUPERSEDED AND ARCHIVED (soft-deleted). It will be removed from all active views.`}
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-tn-navy mb-1.5">
                      Approval Reason / Note
                    </label>
                    <textarea
                      rows={2}
                      value={adminActionModal.reason}
                      onChange={(e) =>
                        setAdminActionModal((prev) => ({ ...prev, reason: e.target.value }))
                      }
                      className="w-full px-3 py-2 text-xs border border-tn-border rounded-lg text-tn-navy focus:outline-none focus:ring-2 focus:ring-tn-blue/30 focus:border-tn-blue resize-none"
                    />
                  </div>
                </div>
              ) : (
                <>
                  <p className="text-xs text-tn-muted">
                    {adminActionModal.action === 'reject'
                      ? 'Please state the reason for rejecting this resolution plan. The conflict will be moved to the Rejected tab.'
                      : 'Please state the instructions or notes for the Department Head to recheck. The conflict will be moved to the Rechecking tab for the department.'}
                  </p>

                  <div>
                    <label className="block text-xs font-semibold text-tn-navy mb-1.5">
                      Reason / Notes <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      rows={3}
                      value={adminActionModal.reason}
                      onChange={(e) =>
                        setAdminActionModal((prev) => ({ ...prev, reason: e.target.value }))
                      }
                      placeholder={
                        adminActionModal.action === 'reject'
                          ? 'State why this plan cannot be approved (e.g., funding constraint, corridor clash)...'
                          : 'State what parameters need re-evaluation by the department...'
                      }
                      className="w-full px-3 py-2 text-xs border border-tn-border rounded-lg text-tn-navy focus:outline-none focus:ring-2 focus:ring-tn-blue/30 focus:border-tn-blue resize-none"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="pt-3 border-t border-tn-border flex items-center justify-end gap-3">
              <button
                onClick={() => setAdminActionModal({ open: false, action: null, title: '', reason: '' })}
                disabled={statusSubmitting}
                className="btn-secondary text-xs px-4 py-2"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (adminActionModal.action !== 'approve' && !adminActionModal.reason.trim()) {
                    showToast('Please enter a reason before submitting.')
                    return
                  }
                  handleAdminAction(adminActionModal.action, adminActionModal.plan || activePlan, adminActionModal.reason)
                }}
                disabled={statusSubmitting}
                className={`text-xs px-5 py-2 rounded-lg font-semibold text-white shadow-sm transition-colors flex items-center gap-1.5 focus:outline-none focus:ring-0 ${
                  adminActionModal.action === 'approve'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : adminActionModal.action === 'reject'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {statusSubmitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Submitting...
                  </>
                ) : adminActionModal.action === 'approve' ? (
                  'Confirm Approval'
                ) : adminActionModal.action === 'reject' ? (
                  'Confirm Rejection'
                ) : (
                  'Send for Recheck'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Peer Department Reject Modal ───────────────────────────────── */}
      {peerRejectModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 animate-fade-in p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-tn-border p-6 w-full max-w-md flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-tn-border">
              <h3 className="text-base font-bold text-tn-navy">Decline Proposed Resolution Plan</h3>
              <button
                onClick={() => setPeerRejectModal({ open: false, reason: '' })}
                className="text-tn-muted hover:text-tn-navy transition-colors p-1"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="py-4 space-y-3">
              <p className="text-xs text-tn-muted">
                Please state why your department cannot accept &quot;{conflict.appliedPlan?.title || 'this plan'}&quot;. A notification will be sent to the participating departments to coordinate an alternative plan.
              </p>

              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5">
                  Reason for Declining <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={3}
                  value={peerRejectModal.reason}
                  onChange={(e) =>
                    setPeerRejectModal((prev) => ({ ...prev, reason: e.target.value }))
                  }
                  placeholder="State your department's objection (e.g., machinery contention, schedule overlap, utility constraint)..."
                  className="w-full px-3 py-2 text-xs border border-tn-border rounded-lg text-tn-navy focus:outline-none focus:ring-2 focus:ring-tn-blue/30 focus:border-tn-blue resize-none"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-tn-border flex items-center justify-end gap-3">
              <button
                onClick={() => setPeerRejectModal({ open: false, reason: '' })}
                disabled={statusSubmitting}
                className="btn-secondary text-xs px-4 py-2"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (!peerRejectModal.reason.trim()) {
                    showToast('Please provide a reason before declining.')
                    return
                  }
                  handlePeerAction('dept-reject', conflict.appliedPlan, peerRejectModal.reason.trim())
                  setPeerRejectModal({ open: false, reason: '' })
                }}
                disabled={statusSubmitting}
                className="bg-red-600 hover:bg-red-700 text-white text-xs px-5 py-2 rounded-lg font-semibold shadow-sm transition-colors flex items-center gap-1.5 focus:outline-none focus:ring-0"
              >
                {statusSubmitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Submitting...
                  </>
                ) : (
                  'Confirm Decline'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Header ────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3">
        <button
          onClick={() => navigate(-1)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-tn-muted hover:text-tn-blue transition-colors w-fit"
        >
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Conflicts
        </button>

        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <h1 className="text-xl font-display font-bold text-tn-navy">Conflict Details</h1>
            <p className="text-sm text-tn-muted mt-0.5">
              {activeTab === 'conflict'
                ? 'Detailed analysis of conflicting upcoming tenders.'
                : 'AI-powered recommendations to resolve this conflict smartly.'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            {canEdit && activeTab === 'conflict' && conflict.status !== 'Resolved' && !isAutoRejectedDueToOngoing && !(isDepartmentHead && conflict.status === 'Requested') && (
              <button
                onClick={openEditModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-tn-blue hover:bg-tn-navy shadow-sm transition-colors duration-200"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
                Edit
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Top Alert Banner when Conflict is Auto-Rejected Due to Commenced Tender ── */}
      {isAutoRejectedDueToOngoing && (
        <div className="bg-red-50 border-2 border-red-300 rounded-xl p-4 shadow-sm animate-fade-in">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0 text-red-700 mt-0.5">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
            </div>
            <div className="flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-red-900">
                  Conflict Automatically Rejected — Tender Commenced on Site
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-200 text-red-800">
                  ACTIONS LOCKED
                </span>
              </div>
              <p className="text-xs text-red-800 mt-1 leading-relaxed">
                {conflict.rejectedReason || 'One or more tenders in this conflict have already started or exceeded their start date on site. Work on commenced tenders cannot be rescheduled or modified. All manual clearance actions (Approve, Reject, Recheck, Apply Plan, Edit Schedule) are permanently disabled.'}
              </p>
              {Array.isArray(conflict.ongoingTenderCodes) && conflict.ongoingTenderCodes.length > 0 && (
                <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold text-red-900">Active Commenced Works:</span>
                  {conflict.ongoingTenderCodes.map((code) => (
                    <span key={code} className="text-[10px] font-mono font-bold bg-white border border-red-300 text-red-800 px-2 py-0.5 rounded shadow-2xs">
                      {code}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Tab bar ───────────────────────────────────────────────────── */}
      <div className="w-full overflow-x-auto no-scrollbar scroll-smooth py-1 -my-1 touch-pan-x">
        <div className="inline-flex items-center bg-white border border-tn-border rounded-full p-1 shadow-sm gap-1 flex-nowrap min-w-max">
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={[
                  'px-6 py-2 rounded-full text-sm font-semibold transition-all duration-200 flex items-center gap-1.5 flex-shrink-0 whitespace-nowrap',
                  isActive
                    ? 'bg-tn-navy text-white shadow-sm'
                    : 'text-tn-blue border border-tn-border bg-transparent hover:bg-tn-light',
                ].join(' ')}
              >
              {tab.icon === 'warning' ? (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8}
                    d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                </svg>
              ) : (
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8}
                    d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                </svg>
              )}
              {tab.label}
            </button>
          )
        })}
        </div>
      </div>

      {/* ── Conflict Tab ──────────────────────────────────────────────── */}
      {activeTab === 'conflict' && (
        <div className="space-y-6">

          {/* Ongoing Tender Warning Slide — Minimalist Attractive Sliding Message */}
          {(conflict.ongoingWarningSlide || conflict.hasOngoingTender || conflict.autoRejectedDueToOngoing || isAutoRejectedDueToOngoing || isT1Started || isT2Started) && (
            <div className="bg-white/95 border border-slate-200/90 rounded-xl p-2.5 shadow-2xs flex items-center justify-between gap-3 overflow-hidden relative group hover:border-slate-300 transition-all">
              {/* Left Fixed Badge: Minimal Amber Accent */}
              <div className="flex items-center gap-2 flex-shrink-0 bg-amber-50/90 border border-amber-200/80 text-amber-900 px-2.5 py-1 rounded-lg shadow-2xs z-20">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                </span>
                <span className="text-[10.5px] font-bold uppercase tracking-wider">Ongoing Project Alert</span>
              </div>

              {/* Center: Sliding Message Track (Left-to-Right Loop with Edge Fades) */}
              <div className="relative flex-1 overflow-hidden py-0.5">
                {/* Edge fade gradients for seamless visual entry and exit */}
                <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-white via-white/80 to-transparent z-10" />
                <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white via-white/80 to-transparent z-10" />

                <div className="animate-slide-left-to-right cursor-default flex items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-tn-navy bg-slate-100 border border-slate-200/80 px-2 py-0.5 rounded shadow-2xs">
                    {conflict.ongoingTenderCodes?.[0] || (isT1Started ? conflict.tender1?.tenderCode : conflict.tender2?.tenderCode) || 'Tender'}
                  </span>
                  <span className="font-medium text-slate-700">
                    is actively ongoing on site. Tenders in this conflict will start on newly scheduled collision-free dates.
                  </span>
                  <span className="text-slate-400 font-bold">•</span>
                  <span className="text-[11px] text-amber-800 bg-amber-50/80 border border-amber-200/60 px-2 py-0.5 rounded font-semibold">
                    Safe Clearance Enforced
                  </span>
                </div>
              </div>

              {/* Right Fixed Badge: Minimal Status Tag */}
              <div className="flex items-center gap-1.5 flex-shrink-0 bg-slate-50 border border-slate-200/80 text-slate-700 px-2.5 py-1 rounded-lg text-[10.5px] font-semibold shadow-2xs z-20">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>Newly Created Schedule</span>
              </div>
            </div>
          )}

          {/* ── 1. AI COMBINED CONFLICT CELEBRATION & ORIGIN BANNER ── */}
          {Boolean(conflict.isCombinedConflict || (Array.isArray(conflict.combinedFromConflictIds) && conflict.combinedFromConflictIds.length > 0)) && (
            <div className="bg-gradient-to-r from-blue-50/90 via-indigo-50/80 to-purple-50/90 border border-indigo-200 rounded-2xl p-5 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center flex-shrink-0 text-white shadow-xs">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-sm text-indigo-950">
                        Unified Corridor Conflict ({conflict.combinedTenderCount || allTenders.length} Projects Combined)
                      </h3>
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-600 text-white shadow-2xs">
                        AI-CONSOLIDATED
                      </span>
                    </div>
                    <p className="text-xs text-indigo-800 mt-0.5">
                      {conflict.combinationNote ||
                        `Formed by combining ${conflict.combinedFromConflictIds?.join(' and ')}. All participating projects are aligned under one unified schedule.`}
                    </p>
                  </div>
                </div>
                {Array.isArray(conflict.combinedFromConflictIds) && conflict.combinedFromConflictIds.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-semibold text-slate-500">Source Conflicts:</span>
                    {conflict.combinedFromConflictIds.map((cid, cIdx) => (
                      <span key={cIdx} className="text-[10px] font-mono font-bold text-indigo-800 bg-white border border-indigo-200 px-2 py-0.5 rounded-md shadow-2xs">
                        {cid}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Participating Projects Corridor Strip */}
              <div className="bg-white/90 border border-indigo-100 rounded-xl p-3 text-xs space-y-2 shadow-2xs">
                <div className="text-[10.5px] font-bold text-indigo-950 uppercase tracking-wider flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-indigo-600" />
                  Participating Projects in this Consolidated Conflict:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {allTenders.map((t, idx) => (
                    <div key={idx} className="bg-slate-50/90 border border-slate-200/90 rounded-lg p-2 space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-900">
                        <span className="truncate">{t.name}</span>
                        <span className="text-slate-500 font-mono text-[10px] font-normal">{t.tenderCode}</span>
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-slate-600">
                        <span>{t.department}</span>
                        <span className="font-semibold text-indigo-900">{formatDate(t.startDate)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ── 2. RELATED CONFLICT IN PENDING/RECHECK: COMBINE ACTION BANNER ── */}
          {Boolean(conflict.canCombineWithRelated && !conflict.isCombinedConflict) && (
            <div className="bg-gradient-to-r from-blue-50/95 via-sky-50/80 to-indigo-50/95 border-2 border-blue-300 rounded-2xl p-5 shadow-sm space-y-3.5 animate-fade-in">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center flex-shrink-0 text-white shadow-xs animate-pulse">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                    </svg>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-sm text-tn-navy">
                        Related Conflict Detected: {conflict.relatedConflictId} ({conflict.relatedConflictStatus || 'Pending'})
                      </h3>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-tn-blue border border-blue-200">
                        ELIGIBLE TO COMBINE
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Project <strong className="text-tn-navy font-semibold">{conflict.relatedTenderCode || 'shared project'}</strong> participates in both conflicts.
                      Rather than reviewing separate individual conflicts, combine both into a single unified conflict with one optimal AI collective plan.
                    </p>
                  </div>
                </div>

                {/* Combine Action Button */}
                <button
                  onClick={handleCombineConflicts}
                  className="bg-gradient-to-r from-blue-600 via-indigo-600 to-emerald-600 hover:from-blue-700 hover:to-emerald-700 text-white font-bold px-4 py-2.5 rounded-xl shadow-md hover:shadow-lg transition-all flex items-center gap-2 text-xs flex-shrink-0 group"
                >
                  <svg className="w-4 h-4 text-amber-300 group-hover:rotate-12 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  <span>Combine Conflicts with AI</span>
                </button>
              </div>

              <div className="bg-white/80 border border-blue-100 rounded-xl p-3 text-xs text-slate-700 flex items-center justify-between flex-wrap gap-2">
                <span className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <svg className="w-3.5 h-3.5 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  Clicking combine will archive both {conflict.conflictId} &amp; {conflict.relatedConflictId} (status: Deleted) and generate one unified conflict in Pending tab.
                </span>
                <span className="text-[10.5px] font-mono text-indigo-700 font-semibold bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                  Status: Both in Pending / Recheck
                </span>
              </div>
            </div>
          )}

          {/* ── 3. RELATED CONFLICT IS APPROVED / RESOLVED ── */}
          {Boolean(conflict.isRelatedApproved && !conflict.relatedTenderStartedOrEnded && !conflict.isCombinedConflict) && (
            <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-5 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0 text-amber-800 shadow-xs">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-amber-950">
                      Related Conflict {conflict.relatedConflictId} is Approved
                    </h3>
                    <p className="text-xs text-amber-900 mt-0.5 leading-relaxed">
                      Project <strong className="font-semibold">{conflict.relatedTenderCode}</strong> is part of approved conflict <strong>{conflict.relatedConflictId}</strong>, but has <em>not yet commenced on site</em>.
                      You can create a decoupled conflict for the remaining unstarted tenders to avoid timeline deadlocks.
                    </p>
                  </div>
                </div>

                <button
                  onClick={handleBranchFromApproved}
                  disabled={statusSubmitting}
                  className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-3.5 py-2 rounded-xl text-xs transition-colors shadow-2xs flex-shrink-0 flex items-center gap-1.5"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  <span>Create Decoupled Conflict</span>
                </button>
              </div>
            </div>
          )}

          {/* ── 4. FALLBACK COMPOUND CONFLICT BANNER (When not combinable and not approved unstarted) ── */}
          {Boolean(
            (conflict.isRelatedConflict || conflict.relatedConflictId) &&
            !conflict.canCombineWithRelated &&
            !conflict.isCombinedConflict &&
            !(conflict.isRelatedApproved && conflict.relatedTenderStartedOrEnded) &&
            !conflict.isRelatedApproved
          ) && (
            <div className="bg-purple-50/90 border border-purple-200 rounded-2xl p-5 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-purple-100 flex items-center justify-center flex-shrink-0 text-purple-700">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-purple-950">
                      Compound Conflict: Related to Conflict {conflict.relatedConflictId}
                    </h3>
                    <p className="text-xs text-purple-800 mt-0.5">
                      {conflict.relatedConflictReason ||
                        `An incoming tender overlaps with projects involved in conflict ${conflict.relatedConflictId}.`}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-bold px-2.5 py-1 rounded-full bg-purple-200/80 text-purple-900 border border-purple-300">
                  COMPOUND CONFLICT
                </span>
              </div>
            </div>
          )}

          {/* Level banner */}
          <div className={`flex flex-col lg:flex-row lg:items-center gap-4 rounded-2xl border ${styles.border} ${styles.bg} px-5 py-4`}>
            <div className="flex items-center gap-3 lg:pr-5 lg:border-r lg:border-tn-border">
              <svg className={`w-8 h-8 flex-shrink-0 ${styles.icon}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6}
                  d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              <div>
                <div className="flex items-center gap-2">
                  <p className={`font-bold text-sm ${styles.text}`}>{conflict.level} Conflict</p>
                  {conflict.status && conflict.status !== 'Pending' && conflict.status !== 'Active' && (
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      conflict.status === 'Resolved' ? 'bg-emerald-100 text-emerald-800 border-emerald-300' :
                      conflict.status === 'Rejected' ? 'bg-red-100 text-red-800 border-red-300' :
                      conflict.status === 'Requested' ? 'bg-blue-100 text-blue-800 border-blue-300' :
                      conflict.status === 'Rechecking' ? 'bg-purple-100 text-purple-800 border-purple-300' :
                      'bg-amber-100 text-amber-800 border-amber-300'
                    }`}>
                      {conflict.status}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-tn-muted">Conflict ID: {conflict.id}</p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4 flex-1">
              <MiniStat label="Conflict Title" value={conflict.title} />
              <MiniStat label="Common Location" value={`${conflict.location?.district || 'URSYNC'}${conflict.location?.taluk ? `, ${conflict.location.taluk}` : ''}`} />
              <MiniStat label="Time Difference" value={`${conflict.timeDifferenceDays || 0} Days`} />
              <MiniStat label="Conflict Reason" value={conflict.reason} />
              <MiniStat label="Detected On" value={formatDateTime(conflict.createdAt || conflict.lastUpdated)} />
              <MiniStat label="Last Updated" value={formatDate(conflict.lastUpdated)} />
            </div>
          </div>

          {/* ── Manually Defined Plan Resolution & Clearance Card ───────── */}
          {(conflict.isManuallyCreatedPlan || conflict.planCreationMode === 'Manual') && (
            <div className="bg-white rounded-2xl border-2 border-indigo-200/90 shadow-sm p-5 md:p-6 space-y-5 animate-fade-in">
              {/* Card Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-indigo-100">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center flex-shrink-0 text-indigo-700">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                    </svg>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-base text-tn-navy">
                        {conflict.manualPlanType || conflict.appliedPlan?.title || 'Manual Schedule Plan'}
                      </h3>
                      <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-300 uppercase tracking-wide">
                        Manually Created Plan
                      </span>
                    </div>
                    <p className="text-xs text-tn-muted mt-1">
                      Proposed by <strong className="text-tn-navy">{conflict.appliedPlan?.proposedBy || 'Department Head'}</strong> on {formatDateTime(conflict.appliedPlan?.proposedAt || conflict.lastUpdated)}
                    </p>
                  </div>
                </div>

                {/* Status Badge */}
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <span className={`text-xs font-bold px-3 py-1 rounded-lg border ${
                    conflict.status === 'Resolved' ? 'bg-emerald-100 text-emerald-800 border-emerald-300' :
                    conflict.status === 'Rejected' ? 'bg-red-100 text-red-800 border-red-300' :
                    conflict.status === 'Requested' ? 'bg-blue-100 text-blue-800 border-blue-300' :
                    conflict.status === 'Rechecking' ? 'bg-purple-100 text-purple-800 border-purple-300' :
                    'bg-amber-100 text-amber-800 border-amber-300'
                  }`}>
                    {conflict.status === 'Requested' ? 'Awaiting Admin Clearance' :
                     conflict.status === 'Resolved' ? 'Plan Approved & Resolved' :
                     conflict.status === 'Rejected' ? 'Plan Rejected' :
                     conflict.status === 'Rechecking' ? 'Recheck Requested' :
                     conflict.allDeptsApproved ? 'All Depts Approved' : 'Waiting Peer Approval'}
                  </span>
                </div>
              </div>

              {/* Proposed Tender Schedule Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {Array.isArray(conflict.manualPlanDetails) && conflict.manualPlanDetails.length > 0 ? (
                  conflict.manualPlanDetails.map((item, idx) => {
                    const tender = [conflict.tender1, conflict.tender2].find(t => (t?.tenderCode || t?.id) === item.tenderCode)
                    return (
                      <div key={idx} className="bg-slate-50/90 border border-slate-200 rounded-xl p-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-xs text-tn-blue">{item.tenderCode}</span>
                          <span className="text-[10px] font-semibold text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200">
                            {tender?.department || 'Department Project'}
                          </span>
                        </div>
                        <p className="font-bold text-xs text-tn-navy truncate">{tender?.name || item.tenderCode}</p>
                        <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-slate-200/80">
                          <div>
                            <span className="text-slate-500 block text-[10px]">Proposed Start Date</span>
                            <span className="font-bold text-slate-800">{formatDate(item.startDate)}</span>
                          </div>
                          <div>
                            <span className="text-slate-500 block text-[10px]">Shift / Working Window</span>
                            <span className="font-medium text-slate-800">{item.shift || item.timeRange || 'Standard Day Window'}</span>
                          </div>
                        </div>
                        {item.reason && (
                          <div className="text-[11px] text-slate-600 bg-white rounded p-2 border border-slate-200/70">
                            <span className="font-semibold text-slate-700">Schedule Note: </span>
                            {item.reason}
                          </div>
                        )}
                      </div>
                    )
                  })
                ) : (
                  [conflict.tender1, conflict.tender2].filter(Boolean).map((t, idx) => (
                    <div key={idx} className="bg-slate-50/90 border border-slate-200 rounded-xl p-4 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-xs text-tn-blue">{t.tenderCode}</span>
                        <span className="text-[10px] font-semibold text-slate-500 bg-white px-2 py-0.5 rounded border border-slate-200">
                          {t.department}
                        </span>
                      </div>
                      <p className="font-bold text-xs text-tn-navy truncate">{t.name}</p>
                      <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-slate-200/80">
                        <div>
                          <span className="text-slate-500 block text-[10px]">Active Start Date</span>
                          <span className="font-bold text-slate-800">{formatDate(t.startDate)}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">Closing Date</span>
                          <span className="font-medium text-slate-800">{formatDate(t.closingDate)}</span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Departmental Approvals Tracker (for multi-department) */}
              {!conflict.isSameDepartment && Array.isArray(conflict.departmentApprovals) && conflict.departmentApprovals.length > 0 && (
                <div className="bg-indigo-50/60 border border-indigo-200/80 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-indigo-950 flex items-center gap-1.5">
                      <svg className="w-4 h-4 text-indigo-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                      </svg>
                      Department Head Approvals
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      conflict.allDeptsApproved
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}>
                      {conflict.allDeptsApproved ? 'ALL DEPARTMENTS APPROVED ✓' : 'AWAITING PEER APPROVAL ⏳'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    {conflict.departmentApprovals.map((deptApp, dIdx) => (
                      <div
                        key={dIdx}
                        className={`text-xs px-3 py-1.5 rounded-lg border flex items-center gap-2 ${
                          deptApp.approved
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold'
                            : 'bg-white border-amber-300 text-amber-900 font-medium'
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${deptApp.approved ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} />
                        <span>{deptApp.department}:</span>
                        <span>{deptApp.approved ? 'Approved ✓' : 'Pending Review ⏳'}</span>
                        {deptApp.approvedBy && (
                          <span className="text-[10px] text-slate-500 font-normal">({deptApp.approvedBy})</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* ── Action Buttons Section inside Conflict Tab ── */}
              <div className="pt-2 border-t border-slate-200">
                {isAutoRejectedDueToOngoing ? (
                  <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-800 font-medium flex items-center justify-between">
                    <span className="flex items-center gap-1.5 truncate">
                      <svg className="w-4 h-4 text-red-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                      </svg>
                      <span>Action Locked: Work commenced on site. Conflict is automatically rejected.</span>
                    </span>
                    <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded font-bold">LOCKED</span>
                  </div>
                ) : conflict.status === 'Resolved' ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5 text-xs text-emerald-800 font-medium flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-emerald-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                      </svg>
                      <span>Manual Plan Approved &amp; Resolved ({conflict.resolvedReason || 'Approved by State Admin'})</span>
                    </span>
                    <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2.5 py-1 rounded font-bold">RESOLVED</span>
                  </div>
                ) : conflict.status === 'Rejected' ? (
                  <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-xs text-red-800 font-medium flex items-center justify-between">
                    <span className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-red-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                      <span>Manual Plan Rejected: {conflict.rejectedReason || 'Rejected by Administrator'}</span>
                    </span>
                    <span className="text-[10px] bg-red-100 text-red-700 px-2.5 py-1 rounded font-bold">REJECTED</span>
                  </div>
                ) : isAdministrator ? (
                  <div className="space-y-3">
                    <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-tn-navy flex items-start gap-2">
                      <svg className="w-4 h-4 text-tn-blue flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <div>
                        <span className="font-semibold text-tn-blue">Administrator Action Required: </span>
                        <span>This schedule was manually updated by Department Head. Review proposed dates &amp; shifts and select an administrative decision below.</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        onClick={() => openAdminActionModal('approve', conflict.appliedPlan)}
                        disabled={statusSubmitting}
                        className="flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition-colors flex items-center justify-center gap-2 focus:outline-none focus:ring-0"
                      >
                        <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                        </svg>
                        <span>Approve Manual Plan</span>
                      </button>

                      <button
                        onClick={() => openAdminActionModal('recheck', conflict.appliedPlan)}
                        disabled={statusSubmitting}
                        className="flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 shadow-sm transition-colors flex items-center justify-center gap-2 focus:outline-none focus:ring-0"
                      >
                        <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                        </svg>
                        <span>Recheck</span>
                      </button>

                      <button
                        onClick={() => openAdminActionModal('reject', conflict.appliedPlan)}
                        disabled={statusSubmitting}
                        className="flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-red-600 hover:bg-red-700 shadow-sm transition-colors flex items-center justify-center gap-2 focus:outline-none focus:ring-0"
                      >
                        <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                        <span>Reject</span>
                      </button>
                    </div>
                  </div>
                ) : (isDepartmentHead || isDepartmentEmployee) ? (
                  /* Department Head / Employee Action Area */
                  <div>
                    {!conflict.isSameDepartment && !conflict.allDeptsApproved && !(conflict.departmentApprovals || []).find(d => (d.department || '').trim().toLowerCase() === (userDepartment || '').trim().toLowerCase())?.approved ? (
                      /* Peer Department Head needs to accept/decline */
                      <div className="space-y-3">
                        <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-tn-navy space-y-1">
                          <p className="font-bold text-tn-blue flex items-center gap-1.5">
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            Peer Department Manual Schedule Proposed
                          </p>
                          <p>
                            <span className="font-semibold">{conflict.appliedPlan?.proposedDepartment || 'Participating Department'}</span> has manually updated project dates under <span className="font-medium">&quot;{conflict.manualPlanType || conflict.appliedPlan?.title}&quot;</span>. Does your department agree with this schedule?
                          </p>
                        </div>

                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => handlePeerAction('dept-approve', conflict.appliedPlan)}
                            disabled={statusSubmitting}
                            className="flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition-colors flex items-center justify-center gap-2 focus:outline-none focus:ring-0"
                          >
                            <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                            </svg>
                            <span>Accept &amp; Approve</span>
                          </button>
                          <button
                            onClick={() => setPeerRejectModal({ open: true, reason: '' })}
                            disabled={statusSubmitting}
                            className="flex-1 py-2.5 px-4 rounded-xl text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 transition-colors flex items-center justify-center gap-2 focus:outline-none focus:ring-0"
                          >
                            <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                            <span>Decline</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-emerald-500" />
                          <span className="font-semibold text-slate-800">
                            {conflict.allDeptsApproved
                              ? 'All Department Heads Approved — Submitted to State Administrator'
                              : 'Your Department Accepted — Waiting for Peer Department Head Approval'}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-500 font-medium">Awaiting Admin Clearance</span>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {/* Conflicting Projects (Multi-Tender Support: 2, 3, 4+ Tenders) */}
          <div>
            <div className="flex items-center justify-between mb-1 gap-2 flex-wrap">
              <h2 className="font-bold text-tn-navy text-base">
                Participating Projects ({allTenders.length})
              </h2>
              {conflict.isCombinedConflict && (
                <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-2xs">
                  ⚡ AI-Consolidated Corridor
                </span>
              )}
            </div>
            <p className="text-xs text-tn-muted mb-4">
              {allTenders.length > 2
                ? `${allTenders.length} interconnected state tenders clashing along this civic corridor stretch`
                : 'Two upcoming tenders that are causing this conflict'}
            </p>

            {allTenders.length > 2 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {allTenders.map((t, idx) => (
                  <ProjectCard key={idx} label={`Project ${idx + 1}`} tender={t} />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-4 items-center">
                <ProjectCard label="Project 1" tender={conflict.tender1} />
                <div className="flex justify-center">
                  <div className="w-24 h-24 rounded-full bg-red-50 border-2 border-red-200 flex flex-col items-center justify-center text-red-500">
                    <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8}
                        d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                    </svg>
                    <span className="text-[11px] font-bold mt-1">CONFLICT</span>
                  </div>
                </div>
                <ProjectCard label="Project 2" tender={conflict.tender2} />
              </div>
            )}
          </div>

          {/* Timeline / Impact / Overview row with static balanced height & internal scroll */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
            {/* ── 1. Timeline Overlap Card ── */}
            <div className="bg-white rounded-2xl border border-tn-border p-5 h-[430px] flex flex-col justify-between shadow-sm">
              <div className="flex items-center justify-between mb-3 flex-shrink-0">
                <h3 className="font-bold text-tn-navy text-sm flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span>Timeline Overlap</span>
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-tn-navy border border-blue-200">
                  {allTenders.length > 2
                    ? `${allTenders.length} Projects (${tenderOverlaps.pairs.length} Pairs)`
                    : `${overlapDays} Days Clash`}
                </span>
              </div>

              {/* Scrollable middle container (prevents white space and handles N tenders) */}
              <div className="flex-1 overflow-y-auto pr-1 space-y-3.5 [scrollbar-width:thin] text-xs">
                {/* Duration Bars for each tender */}
                <div className="space-y-2.5 bg-slate-50/70 p-2.5 rounded-xl border border-slate-100">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    Project Scheduled Durations
                  </div>
                  {tenderOverlaps.tenderStats.map((t) => (
                    <div key={t.tenderCode || t.idx} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700 truncate max-w-[190px]" title={t.name}>
                          <span className={`inline-block w-2 h-2 rounded-full mr-1.5 ${t.theme.dot}`} />
                          {t.label} ({t.tenderCode})
                        </span>
                        <span className="font-mono font-bold text-slate-800 text-[11px]">
                          {t.durationDays} Days
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full ${t.theme.bar} rounded-full transition-all duration-500`}
                          style={{ width: `${t.barWidth}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Overlap Combinations Breakdown */}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold text-tn-navy uppercase tracking-wider flex items-center justify-between pt-0.5">
                    <span>Overlap Combinations ({tenderOverlaps.pairs.length})</span>
                    <span className="text-[10px] text-slate-500 font-semibold">
                      {tenderOverlaps.pairs.filter((p) => p.hasOverlap).length} Active Clashes
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {tenderOverlaps.pairs.map((pair, pIdx) => (
                      <div
                        key={pIdx}
                        className={`p-2.5 rounded-xl border transition-colors ${
                          pair.hasOverlap
                            ? 'bg-red-50/60 border-red-200'
                            : 'bg-emerald-50/40 border-emerald-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1 font-semibold text-slate-800 truncate">
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-900 border border-blue-200 flex-shrink-0">
                              {pair.labelA}
                            </span>
                            <span className={`text-xs ${pair.hasOverlap ? 'text-red-500' : 'text-slate-400'}`}>
                              {pair.hasOverlap ? '⚡' : '↔'}
                            </span>
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 flex-shrink-0">
                              {pair.labelB}
                            </span>
                            <span className="text-[11px] text-slate-700 truncate ml-1 font-mono">
                              {pair.codeA} vs {pair.codeB}
                            </span>
                          </div>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 border ${
                              pair.hasOverlap
                                ? 'bg-red-100 text-red-800 border-red-200'
                                : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {pair.hasOverlap ? `${pair.overlapDays} Days Overlap` : '0 Days (Disjoint)'}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-600 bg-white/70 px-2 py-0.5 rounded border border-slate-200/60">
                          <span className="text-slate-500">
                            {pair.hasOverlap ? 'Intersection Window:' : 'Schedule Separation:'}
                          </span>
                          <strong className={pair.hasOverlap ? 'text-red-700' : 'text-emerald-700'}>
                            {pair.hasOverlap
                              ? `${formatDate(pair.startDate)} – ${formatDate(pair.endDate)}`
                              : 'No Timeline Clash (Disjoint Schedule)'}
                          </strong>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Multi-Tender Joint Overlap (if 3+ tenders) */}
                {allTenders.length >= 3 && (
                  <div>
                    {tenderOverlaps.joint?.hasJoint ? (
                      <div className="p-2.5 rounded-xl border-2 border-red-300 bg-red-100/70 text-red-900 space-y-1">
                        <div className="flex items-center justify-between font-bold text-xs">
                          <span className="flex items-center gap-1.5">
                            <span className="text-sm">🚨</span>
                            <span>Tri-Party Simultaneous Overlap</span>
                          </span>
                          <span className="text-[10px] bg-red-200 text-red-900 font-extrabold px-2 py-0.5 rounded-full border border-red-300">
                            {tenderOverlaps.joint.jointDays} Days Triple Clash
                          </span>
                        </div>
                        <p className="text-[11px] text-red-800 leading-relaxed">
                          All <strong>{allTenders.length} state projects</strong> intersect concurrently between{' '}
                          <strong>{formatDate(tenderOverlaps.joint.startDate)}</strong> and{' '}
                          <strong>{formatDate(tenderOverlaps.joint.endDate)}</strong>.
                        </p>
                      </div>
                    ) : (
                      <div className="p-2.5 rounded-xl border border-blue-200 bg-blue-50/60 text-blue-900 space-y-1">
                        <div className="flex items-center justify-between font-bold text-xs">
                          <span className="flex items-center gap-1.5">
                            <span>ℹ️</span>
                            <span>No Simultaneous 3-Way Overlap</span>
                          </span>
                          <span className="text-[10px] bg-blue-100 text-blue-800 font-semibold px-2 py-0.5 rounded-full border border-blue-200">
                            Staggered / Chained Clashes
                          </span>
                        </div>
                        <p className="text-[11px] text-blue-800 leading-relaxed">
                          Projects conflict across pairwise handoffs or sub-phases without all three active at once on site.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Detailed Corridor Dynamics Explanation */}
                <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-800 space-y-1">
                  <div className="font-bold text-[11px] text-tn-navy flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5 text-tn-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>Corridor Conflict Dynamics</span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {conflict.overview ||
                      `Multi-utility contention along ${conflict.location?.district || 'URSYNC'}. Concurrent road excavation, pipeline installation, and electrical works require sequential handover or daytime splitting to prevent arterial blockages.`}
                  </p>
                </div>
              </div>

              {/* Bottom Summary Bar */}
              <div className="pt-2.5 border-t border-slate-100 flex-shrink-0">
                <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-xs text-red-600 font-semibold flex items-center justify-between">
                  <span>
                    {allTenders.length > 2 ? 'Total Participating Projects:' : 'Primary Overlap Duration:'}
                  </span>
                  <span className="bg-red-100 text-red-800 px-2.5 py-0.5 rounded font-bold">
                    {allTenders.length > 2
                      ? `${allTenders.length} Tenders In Conflict`
                      : `${overlapDays} Day${overlapDays !== 1 ? 's' : ''}`}
                  </span>
                </div>
              </div>
            </div>

            {/* ── 2. Impact Analysis Card ── */}
            <div className="bg-white rounded-2xl border border-tn-border p-5 h-[430px] flex flex-col justify-between shadow-sm">
              <div className="flex items-center justify-between mb-3 flex-shrink-0">
                <h3 className="font-bold text-tn-navy text-sm flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 19v-6a2 2 0 012-2h2a2 2 0 012 2v6m-9 0h14M5 19V9a2 2 0 012-2h10a2 2 0 012 2v10" />
                  </svg>
                  <span>Impact Analysis</span>
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-200">
                  {conflict.overallImpact || conflict.level || 'High'} Impact
                </span>
              </div>

              {/* Scrollable middle container */}
              <div className="flex-1 overflow-y-auto pr-1 space-y-3 [scrollbar-width:thin] text-xs">
                <div className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100">
                  <span className="text-tn-muted font-medium">Traffic Delay</span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-semibold ${
                      conflict.trafficDelayImpact === 'High'
                        ? 'bg-red-50 text-red-600 border border-red-200'
                        : conflict.trafficDelayImpact === 'Medium'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    {conflict.trafficDelayImpact || 'High'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100">
                  <span className="text-tn-muted font-medium">Construction Delay</span>
                  <span
                    className={`px-2 py-0.5 rounded-full font-semibold ${
                      conflict.constructionDelayImpact === 'High'
                        ? 'bg-red-50 text-red-600 border border-red-200'
                        : conflict.constructionDelayImpact === 'Medium'
                        ? 'bg-amber-50 text-amber-700 border border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}
                  >
                    {conflict.constructionDelayImpact || 'High'}
                  </span>
                </div>

                {/* Additional Impact Points (strictly deduplicated and excluding Traffic Delay & Construction Delay which are already featured above) */}
                {Array.from(
                  new Set(
                    (Array.isArray(conflict.impact) ? conflict.impact : [])
                      .map((item) => (typeof item === 'string' ? item : item?.label || item?.name || item?.title || ''))
                      .map((str) => str.trim())
                      .filter((str) => {
                        if (!str) return false
                        const lower = str.toLowerCase()
                        return lower !== 'traffic delay' &&
                               lower !== 'construction delay' &&
                               !lower.includes('traffic delay') &&
                               !lower.includes('construction delay')
                      })
                  )
                ).map((label, idx) => (
                  <div key={idx} className="p-2 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-700 font-medium leading-relaxed">{label}</span>
                      <span className="px-2 py-0.5 rounded-full font-semibold bg-red-50 text-red-600 border border-red-200 flex-shrink-0 ml-2">
                        {conflict.level || 'High'}
                      </span>
                    </div>
                  </div>
                ))}

                <div className="p-2.5 rounded-xl border border-blue-200 bg-blue-50/50 text-[11px] text-tn-navy leading-relaxed space-y-1">
                  <span className="font-bold text-tn-blue block">Unified Civic Governance:</span>
                  <span>
                    Consolidated resolution ensures zero multiple re-digging of freshly paved surfaces and protects public utility infrastructure.
                  </span>
                </div>
              </div>

              {/* Bottom Summary Bar */}
              <div className="pt-2.5 border-t border-slate-100 flex-shrink-0">
                <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-xs text-red-600 font-semibold text-center">
                  Overall Impact: {conflict.overallImpact || conflict.level || 'High'}
                </div>
              </div>
            </div>

            {/* ── 3. Conflict Overview + Risk Score Card ── */}
            <div className="bg-white rounded-2xl border border-tn-border p-5 h-[430px] flex flex-col justify-between shadow-sm">
              <div className="flex items-center justify-between mb-3 flex-shrink-0">
                <h3 className="font-bold text-tn-navy text-sm flex items-center gap-1.5">
                  <svg className="w-4 h-4 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span>Conflict Overview</span>
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                  AI Evaluated
                </span>
              </div>

              {/* Scrollable middle container */}
              <div className="flex-1 overflow-y-auto pr-1 space-y-3.5 [scrollbar-width:thin] text-xs">
                <div className="grid grid-cols-[1fr_auto] gap-3 items-center bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <div className="space-y-2 text-xs">
                    <OverviewRow label="Location Match" active={conflict.summary?.locationMatch} />
                    <OverviewRow label="Timeline Overlap" active={conflict.summary?.timelineMatch} />
                    <OverviewRow label="Resource Conflict" active={conflict.summary?.resourceConflict} />
                    <OverviewRow label="Department Conflict" active={conflict.summary?.departmentConflict} />
                    {allTenders.length > 2 && (
                      <OverviewRow label="Multi-Tender Alignment" active={true} />
                    )}
                  </div>
                  <RiskDonut
                    score={
                      conflict.riskScore != null
                        ? conflict.riskScore
                        : conflict.level === 'High'
                        ? 85
                        : conflict.level === 'Medium'
                        ? 55
                        : 25
                    }
                    level={conflict.level}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-100">
                    <span>Corridor Distance:</span>
                    <strong className="text-tn-navy font-semibold">
                      {conflict.distanceMeters ? `${conflict.distanceMeters} Meters` : `${conflict.distanceKm || 0.1} Km`}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-100">
                    <span>Detection Method:</span>
                    <strong className="text-tn-navy font-semibold uppercase">
                      {conflict.method === 'model' ? 'AI Spatial & ML Model' : 'Rule-Based Engine'}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-100">
                    <span>Participating Departments:</span>
                    <strong className="text-tn-navy font-semibold">
                      {new Set(allTenders.map((t) => t.department)).size} Departments
                    </strong>
                  </div>
                </div>
              </div>

              {/* Bottom Summary Bar */}
              <div className="pt-2.5 border-t border-slate-100 flex-shrink-0">
                <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-slate-700 font-semibold flex items-center justify-between">
                  <span>Corridor Risk Status:</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      conflict.level === 'High'
                        ? 'bg-red-100 text-red-800'
                        : conflict.level === 'Medium'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {conflict.level?.toUpperCase() || 'HIGH'} PRIORITY
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Additional Info + Activity Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-tn-border p-5">
              <h3 className="font-bold text-tn-navy text-sm mb-4">Additional Information</h3>
              <div className="grid grid-cols-2 gap-y-3 text-xs">
                <InfoItem label="Conflict Reason" value={conflict.reason} />
                <InfoItem
                  label="Departments Involved"
                  value={
                    conflict.tender1?.department === conflict.tender2?.department
                      ? '1 Department'
                      : '2 Departments'
                  }
                />
                <InfoItem label="Priority Level" value={conflict.priority} isBadge />
                <InfoItem label="Common Location" value={`${conflict.location?.district || 'URSYNC'}${conflict.location?.taluk ? `, ${conflict.location.taluk}` : ''}${conflict.location?.village ? `, ${conflict.location.village}` : ''}`} />
                <InfoItem label="Time Difference" value={`${conflict.timeDifferenceDays || 0} Days`} />
                <InfoItem label="Last Updated" value={formatDate(conflict.lastUpdated)} />
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-tn-border p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-tn-navy text-sm">Activity Log</h3>
                <span className="text-xs text-tn-muted font-medium">Automatic Detection</span>
              </div>
              <div className="space-y-3">
                {[
                  ...(conflict.scheduleChangeHistory || []).map((ch) => ({
                    time: formatDateTime(ch.changedAt),
                    text: `Rescheduled ${ch.tenderCode} to ${formatDate(ch.newStartDate)} (Reason: ${ch.reason})`,
                    by: ch.changedBy || 'Department Head',
                  })),
                  ...(conflict.appliedPlan ? [{
                    time: formatDateTime(conflict.appliedPlan.proposedAt),
                    text: `Proposed Resolution Plan: "${conflict.appliedPlan.title}"`,
                    by: conflict.appliedPlan.proposedBy || 'Department Head',
                  }] : []),
                  ...(conflict.status === 'Resolved' && conflict.resolvedAt ? [{
                    time: formatDateTime(conflict.resolvedAt),
                    text: `Conflict Approved & Resolved: ${conflict.resolvedReason || 'Approved by State Admin'}`,
                    by: 'Administrator',
                  }] : []),
                  ...(conflict.status === 'Rejected' && conflict.rejectedAt ? [{
                    time: formatDateTime(conflict.rejectedAt),
                    text: `Conflict Rejected: ${conflict.rejectedReason}`,
                    by: 'Administrator',
                  }] : []),
                  ...(conflict.status === 'Rechecking' && conflict.recheckRequestedAt ? [{
                    time: formatDateTime(conflict.recheckRequestedAt),
                    text: `Recheck Requested: ${conflict.recheckReason}`,
                    by: 'Administrator',
                  }] : []),
                  { time: formatDateTime(conflict.lastUpdated), text: 'Conflict details synchronized with tender updates', by: 'System' },
                  { time: formatDateTime(conflict.createdAt || conflict.lastUpdated), text: `Conflict detected via ${conflict.method === 'rules' ? 'rule heuristics' : 'machine learning model'}`, by: 'Nightly Cron' },
                  { time: formatDateTime(conflict.createdAt || conflict.lastUpdated), text: 'AI Resolution plans computed and ranked', by: 'Planning Engine' },
                ].map((log, idx) => (
                  <div key={idx} className="flex gap-3 text-xs">
                    <span className="w-1.5 h-1.5 rounded-full bg-tn-blue mt-1.5 flex-shrink-0" />
                    <div>
                      <p className="text-tn-navy font-medium">{log.text}</p>
                      <p className="text-tn-muted">{log.time} · by {log.by}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── AI Suggest Tab ────────────────────────────────────────────── */}
      {activeTab === 'ai_suggest' && (
        <div className="space-y-6">

          {/* Ongoing Tender Warning Slide — Minimalist Attractive Sliding Message */}
          {(conflict.ongoingWarningSlide || conflict.hasOngoingTender || conflict.autoRejectedDueToOngoing || isAutoRejectedDueToOngoing || isT1Started || isT2Started) && (
            <div className="bg-white/95 border border-slate-200/90 rounded-xl p-2.5 shadow-2xs flex items-center justify-between gap-3 overflow-hidden relative group hover:border-slate-300 transition-all">
              {/* Left Fixed Badge: Minimal Amber Accent */}
              <div className="flex items-center gap-2 flex-shrink-0 bg-amber-50/90 border border-amber-200/80 text-amber-900 px-2.5 py-1 rounded-lg shadow-2xs z-20">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                </span>
                <span className="text-[10.5px] font-bold uppercase tracking-wider">Ongoing Project Alert</span>
              </div>

              {/* Center: Sliding Message Track (Left-to-Right Loop with Edge Fades) */}
              <div className="relative flex-1 overflow-hidden py-0.5">
                {/* Edge fade gradients for seamless visual entry and exit */}
                <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-white via-white/80 to-transparent z-10" />
                <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-white via-white/80 to-transparent z-10" />

                <div className="animate-slide-left-to-right cursor-default flex items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-tn-navy bg-slate-100 border border-slate-200/80 px-2 py-0.5 rounded shadow-2xs">
                    {conflict.ongoingTenderCodes?.[0] || (isT1Started ? conflict.tender1?.tenderCode : conflict.tender2?.tenderCode) || 'Tender'}
                  </span>
                  <span className="font-medium text-slate-700">
                    is actively ongoing on site. Tenders in this conflict will start on newly scheduled collision-free dates.
                  </span>
                  <span className="text-slate-400 font-bold">•</span>
                  <span className="text-[11px] text-amber-800 bg-amber-50/80 border border-amber-200/60 px-2 py-0.5 rounded font-semibold">
                    Safe Clearance Enforced
                  </span>
                </div>
              </div>

              {/* Right Fixed Badge: Minimal Status Tag */}
              <div className="flex items-center gap-1.5 flex-shrink-0 bg-slate-50 border border-slate-200/80 text-slate-700 px-2.5 py-1 rounded-lg text-[10.5px] font-semibold shadow-2xs z-20">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>Newly Created Schedule</span>
              </div>
            </div>
          )}

          {/* AI Assistant banner */}
          <div className="rounded-2xl bg-tn-navy text-white p-6 flex flex-col lg:flex-row lg:items-center gap-6">
            <div className="flex items-center gap-4 lg:pr-6 lg:border-r lg:border-white/20">
              <div className="w-14 h-14 rounded-xl bg-white/10 flex items-center justify-center flex-shrink-0">
                <svg className="w-7 h-7 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6}
                    d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 7h10v10H7V7z" />
                </svg>
              </div>
              <div>
                <p className="font-bold text-sm">AI Conflict Assistant</p>
                <p className="text-xs text-white/70 max-w-xs">
                  Analyzed spatial proximity, timeline overlap, and department machinery clash to generate optimal mitigation plans.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 flex-1">
              <AiStat label="Model Confidence" value={bannerConfidence} sub="ML Clash Probability" />
              <AiStat label="Selected Plan" value={activePlan.tag || 'Good'} sub={`Rank #${activePlan.rank || 1}`} />
              <AiStat label="Impact Reduction" value={activePlan.riskReduction || '-85%'} sub="Potential Reduction" />
              <AiStat label="Effort Required" value={activePlan.effortLevel || 'Low'} sub="Implementation" />
              <AiStat label="Cost Impact" value={activePlan.costImpact || 'None'} sub="Financial Burden" />
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 items-stretch">
            {/* Box 1: All AI Resolution Plans (Selectable) */}
            <div className="bg-white rounded-2xl border border-tn-border p-5 flex flex-col h-[650px] shadow-xs min-w-0">
              <div className="flex-shrink-0 mb-3 pb-3 border-b border-tn-border/60">
                <div className="flex items-center justify-between mb-1">
                  <h3 className="font-bold text-tn-navy text-sm">AI Resolution Plans ({allPlans.length})</h3>
                  <span className="text-[10px] font-semibold text-tn-blue bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-full">
                    Model 2 Ranked
                  </span>
                </div>
                <p className="text-[11px] text-tn-muted">Click any plan to inspect schedule &amp; details</p>
              </div>
              
              <div className="flex-1 overflow-y-auto overflow-x-hidden pr-1.5 space-y-2.5 [scrollbar-width:thin] [scrollbar-color:#cbd5e1_transparent] min-w-0">
                {allPlans.map((sol) => {
                  const isSelected = activePlan.id === sol.id
                  return (
                    <div
                      key={sol.id || sol.rank}
                      onClick={() => setSelectedPlanId(sol.id)}
                      className={[
                        'flex items-start gap-3 border rounded-xl p-3 cursor-pointer transition-all duration-200',
                        isSelected
                          ? 'border-tn-blue bg-blue-50/50 shadow-xs ring-1 ring-tn-blue'
                          : 'border-tn-border/80 hover:border-tn-blue/40 hover:bg-tn-light/50',
                      ].join(' ')}
                    >
                      <span className={`w-6 h-6 rounded-full flex items-center justify-center text-white text-[11px] font-bold flex-shrink-0 ${sol.rankColor || 'bg-tn-navy'}`}>
                        {sol.rank}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className={`text-xs font-semibold ${isSelected ? 'text-tn-blue' : 'text-tn-navy'}`}>
                            {sol.title}
                          </p>
                          {isSelected && (
                            <span className="text-[9px] font-bold bg-tn-blue text-white px-1.5 py-0.2 rounded">
                              ACTIVE
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-tn-muted mt-0.5 line-clamp-2">{sol.description}</p>
                        
                        {/* Schedule badge */}
                        <div className="flex items-center gap-1.5 mt-2">
                          <span className="text-[9px] font-medium bg-gray-100 text-gray-700 px-1.5 py-0.5 rounded">
                            {sol.scheduleType === 'Sequential' ? 'Sequential Order' :
                             sol.scheduleType === 'DaySplitting' ? 'Day-Wise Split' :
                             sol.scheduleType === 'TimeSplitting' ? 'Time-Slot Split' : 'Staged Alignment'}
                          </span>
                          <span className="text-[9px] text-tn-muted">Effort: {sol.effortLevel}</span>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-xs font-bold text-tn-navy">{sol.effectiveness || sol.score}%</p>
                        <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${sol.tagColor}`}>{sol.tag}</span>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="flex-shrink-0 pt-3 border-t border-tn-border/60">
                {allPlans.length > 5 ? (
                  <button
                    onClick={() => setAllRecommendationsOpen(true)}
                    className="w-full btn-secondary text-xs flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                  >
                    View Full Plans Catalog ({allPlans.length})
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                ) : (
                  <p className="text-[11px] text-center text-tn-muted py-1 font-medium">
                    Showing all {allPlans.length} evaluated resolution plans
                  </p>
                )}
              </div>
            </div>

            {/* Box 2: AI Recommendation Details: Dynamic Based on Selected Plan */}
            <div className="bg-white rounded-2xl border border-tn-border p-5 flex flex-col h-[650px] shadow-xs min-w-0 max-w-full overflow-hidden">
              <div className="flex-shrink-0 mb-3 pb-3 border-b border-tn-border/60">
                <div className="flex items-center justify-between mb-1 gap-2 flex-wrap">
                  <h3 className="font-bold text-tn-navy text-sm">Plan Details &amp; Operational Schedule</h3>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {Boolean(conflict.isRelatedConflict || conflict.relatedConflictId) && (
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                        activePlan.planType === 'Standalone New Tender Shift' || activePlan.preservesPreviousConflict === true
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                          : 'bg-amber-50 text-amber-800 border-amber-300'
                      }`}>
                        {activePlan.planType === 'Standalone New Tender Shift' || activePlan.preservesPreviousConflict === true
                          ? `🛡️ Preserves ${conflict.relatedConflictId}`
                          : `⚠️ Supersedes ${conflict.relatedConflictId}`}
                      </span>
                    )}
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${activePlan.tagColor}`}>
                      {activePlan.tag} Option (Rank #{activePlan.rank})
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-tn-muted truncate">{activePlan.title}</p>
              </div>

              {/* Scrollable middle container */}
              <div className="flex-1 overflow-y-auto overflow-x-hidden pr-1.5 space-y-3.5 [scrollbar-width:thin] [scrollbar-color:#cbd5e1_transparent] min-w-0 max-w-full">

                {/* ONGOING PROJECTS & SAFETY CLEARANCE GAP ANALYSIS */}
                {Boolean(ongoingAnalysis?.hasOngoing || activePlan.ongoingTenders?.length > 0 || conflict.hasOngoingTender || conflict.autoRejectedDueToOngoing) && (
                  <div className="bg-red-50/70 border border-red-200 rounded-xl p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 font-bold text-red-900 text-xs">
                        <span className="w-2 h-2 rounded-full bg-red-600 animate-pulse" />
                        Live Site &amp; Clearance Gap Analysis
                      </div>
                      <span className="text-[10px] font-bold text-red-700 bg-red-100 px-2 py-0.5 rounded-full border border-red-200">
                        Site Work Commenced
                      </span>
                    </div>

                    {/* Ongoing tenders on site */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold text-red-800 uppercase tracking-wider">
                        Ongoing on Site (Cannot Reschedule):
                      </div>
                      {(ongoingAnalysis?.ongoingTendersList || activePlan.ongoingTenders || []).map((ot, oIdx) => (
                        <div key={oIdx} className="bg-white border border-red-200 rounded-lg p-2.5 shadow-2xs">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-tn-navy truncate mr-2">{ot.name || ot.tenderCode}</span>
                            <span className="text-[10px] font-mono font-bold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded flex-shrink-0">
                              {ot.tenderCode}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-tn-muted mt-1">
                            <span>Dept: <strong className="text-tn-navy">{ot.department || 'Department'}</strong></span>
                            <span>Started: <strong className="text-red-700">{formatDate(ot.startDate)}</strong></span>
                          </div>
                          {ot.closingDate && (
                            <div className="text-[10px] text-tn-muted mt-0.5 flex justify-end">
                              Est. Clearance: <strong className="ml-1 text-tn-navy">{formatDate(ot.closingDate)}</strong>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Postponed remaining tenders */}
                    {Array.isArray(activePlan.remainingTenders) && activePlan.remainingTenders.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-bold text-amber-800 uppercase tracking-wider">
                          Postponed Remaining Projects (Safe Sequence):
                        </div>
                        {activePlan.remainingTenders.map((rt, rIdx) => (
                          <div key={rIdx} className="bg-white border border-amber-200 rounded-lg p-2.5 shadow-2xs">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-tn-navy truncate mr-2">{rt.name || rt.tenderCode}</span>
                              <span className="text-[10px] font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded flex-shrink-0">
                                {rt.tenderCode}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-tn-muted mt-1">
                              <span>Rescheduled Start: <strong className="text-emerald-700">{formatDate(rt.proposedStartDate)}</strong></span>
                              <span>Target Completion: <strong className="text-tn-navy">{formatDate(rt.proposedClosingDate)}</strong></span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Reason for postponement & gap explanation */}
                    <div className="p-2.5 bg-white/90 border border-red-200 rounded-lg text-[11px] space-y-1 text-red-950">
                      <div className="font-bold flex items-center gap-1.5 text-red-800">
                        <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        Postponement Reason &amp; Safety Gap:
                      </div>
                      <p className="text-tn-navy leading-relaxed text-[11px]">
                        {ongoingAnalysis?.whyPostponed || 'Active civil works underway on site. Concurrently executing heavy machinery or excavation risks catastrophic infrastructure damage. Unstarted works are postponed with an enforced safety gap.'}
                      </p>
                      <div className="pt-1 border-t border-red-100 flex items-center justify-between text-[10px]">
                        <span className="font-semibold text-red-800">Buffer Gap Duration:</span>
                        <span className="font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                          +{ongoingAnalysis?.bufferGapDays || activePlan.bufferGapDays || 7} Days Gap Enforced
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* ── MULTI-TENDER CHAIN CORRIDOR OVERVIEW ── */}
                {(conflict.hasMultiTenderChain || (Array.isArray(activePlan.multiTenderChain) && activePlan.multiTenderChain.length > 2)) && (
                  <div className="bg-gradient-to-br from-indigo-50/80 via-white to-blue-50/80 border border-indigo-200/90 rounded-2xl p-4 space-y-3 shadow-xs min-w-0">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-lg bg-indigo-600/10 border border-indigo-200 flex items-center justify-center text-indigo-700 shadow-2xs">
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                          </svg>
                        </div>
                        <div>
                          <span className="text-[11px] font-bold text-indigo-950 uppercase tracking-wider block">
                            Multi-Tender Corridor Chain
                          </span>
                          <span className="text-[10px] text-indigo-700 font-medium">
                            Coordinated Civic Infrastructure Synchronization
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] font-bold text-indigo-700 bg-white border border-indigo-200 px-2.5 py-1 rounded-full shadow-2xs flex-shrink-0">
                        {activePlan.multiTenderChain?.length || (conflict.multiTenderChain?.length || 3)} Projects Connected
                      </span>
                    </div>

                    <p className="text-[11px] text-indigo-950/90 bg-white/90 border border-indigo-100/90 rounded-xl p-2.5 leading-relaxed shadow-2xs">
                      {conflict.chainDescription || 'Multiple tenders overlap in chronological sequences along this corridor stretch. Staged place dividing and automated zone swapping ensure downstream tenders proceed collision-free.'}
                    </p>

                    <div className="space-y-2.5">
                      {(activePlan.multiTenderChain && activePlan.multiTenderChain.length > 0 ? activePlan.multiTenderChain : (conflict.multiTenderChain || [])).map((ch, cIdx) => (
                        <div
                          key={cIdx}
                          className="bg-white border border-indigo-100/90 rounded-xl p-3 shadow-2xs hover:border-indigo-300 transition-all duration-200 min-w-0"
                        >
                          {/* Row 1: Step Index + Tender Code + Role Badge */}
                          <div className="flex items-center justify-between gap-2 flex-wrap pb-1 border-b border-indigo-50/80">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-5 h-5 rounded-full bg-gradient-to-tr from-indigo-700 to-indigo-500 text-white font-bold text-[10px] flex items-center justify-center flex-shrink-0 shadow-2xs">
                                {cIdx + 1}
                              </span>
                              <span className="font-mono font-bold text-tn-navy text-xs tracking-tight">
                                {ch.tenderCode}
                              </span>
                            </div>
                            <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/70 px-2.5 py-0.5 rounded-full flex-shrink-0">
                              {cIdx === 0 ? 'Anchor Project' : cIdx === 1 ? 'Primary Overlap' : `Phase ${cIdx + 1} Contractor`}
                            </span>
                          </div>

                          {/* Row 2: Tender Name & Department */}
                          <div className="mt-2 min-w-0">
                            <p className="text-xs font-bold text-slate-800 leading-snug break-words">
                              {ch.name || 'Civic Infrastructure Project'}
                            </p>
                            {ch.department && (
                              <p className="text-[10.5px] text-slate-500 mt-1 flex items-center gap-1.5 flex-wrap">
                                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 flex-shrink-0" />
                                <span className="font-medium text-slate-600">{ch.department}</span>
                              </p>
                            )}
                          </div>

                          {/* Row 3: Overlap Relation Banner */}
                          {ch.overlapRelation && (
                            <div className="mt-2.5 bg-indigo-50/70 border border-indigo-100 rounded-lg p-2.5 text-xs text-indigo-950 flex items-start gap-2">
                              <svg className="w-4 h-4 text-indigo-600 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                              </svg>
                              <div className="min-w-0 flex-1 leading-relaxed">
                                <span className="font-bold text-indigo-900 block sm:inline mr-1">
                                  {ch.overlapRelation.includes(':') ? ch.overlapRelation.split(':')[0] + ':' : 'Overlap Relation:'}
                                </span>
                                <span className="text-slate-700 break-words font-medium">
                                  {ch.overlapRelation.includes(':') ? ch.overlapRelation.split(':').slice(1).join(':').trim() : ch.overlapRelation}
                                </span>
                              </div>
                            </div>
                          )}

                          {/* Row 4: Scheduled Timeline */}
                          {(ch.startDate || ch.closingDate) && (
                            <div className="flex items-center justify-between text-[10px] text-slate-500 mt-2.5 pt-2 border-t border-slate-100 flex-wrap gap-1">
                              <span className="flex items-center gap-1 text-slate-500 font-medium">
                                <svg className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                </svg>
                                Mobilization Window:
                              </span>
                              <span className="font-bold text-tn-navy font-mono">
                                {formatDate(ch.startDate)} → {formatDate(ch.closingDate)}
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── ALL PLANS: SCHEDULE OVERVIEW FOR EACH TENDER ── */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-tn-navy uppercase tracking-wider flex items-center gap-1.5">
                      <svg className="w-3.5 h-3.5 text-tn-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      Tender Schedule Allocation (Per Project)
                    </span>
                    <span className="text-[10px] font-semibold text-tn-blue bg-blue-100 px-2 py-0.5 rounded-full">
                      {activePlan.scheduleType || 'Standard'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    {allTenders.map((t, tIdx) => {
                      const isT1 = tIdx === 0
                      const isT2 = tIdx === 1
                      const planSched = isT1
                        ? activePlan.tender1Schedule
                        : isT2
                        ? activePlan.tender2Schedule
                        : (Array.isArray(activePlan.tenderSchedules) ? activePlan.tenderSchedules[tIdx] : null)

                      const isOngoing = Boolean(planSched?.isOngoing || t.isStarted)
                      const tStart = planSched?.startDate || (isT2 ? (activePlan.proposedStartDate || t.startDate) : t.startDate)
                      const tClose = planSched?.closingDate || (isT2 ? (activePlan.proposedClosingDate || t.closingDate) : t.closingDate)
                      const shiftWin = planSched?.shiftWindow || (activePlan.scheduleType === 'TimeSplitting' ? (tIdx % 2 === 0 ? 'Morning Shift (06:00 AM – 02:00 PM)' : 'Evening Shift (02:30 PM – 10:30 PM)') : null)
                      const statusBadge = planSched?.status || (isOngoing ? 'Ongoing on Site' : (conflict.hasOngoingTender || isT1Started || isT2Started ? 'Newly Created Date' : 'Scheduled'))

                      return (
                        <div
                          key={t.tenderCode || tIdx}
                          className={`p-2.5 rounded-xl border flex flex-col justify-between ${
                            isOngoing
                              ? 'bg-red-50/70 border-red-200'
                              : (conflict.hasOngoingTender || isT1Started || isT2Started) && !isOngoing
                              ? 'bg-emerald-50/70 border-emerald-200'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-tn-navy truncate mr-1" title={t.name}>
                                {planSched?.name || t.name}
                              </span>
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${
                                  isOngoing
                                    ? 'bg-red-100 text-red-800'
                                    : (conflict.hasOngoingTender || isT1Started || isT2Started) && !isOngoing
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-blue-100 text-tn-blue'
                                }`}
                              >
                                {statusBadge}
                              </span>
                            </div>
                            <p className="text-[10px] text-tn-muted font-mono mt-0.5">
                              {t.tenderCode} • {t.department}
                            </p>
                          </div>

                          <div className="mt-2.5 space-y-1 text-[11px] pt-1.5 border-t border-slate-100">
                            <div className="flex justify-between">
                              <span className="text-tn-muted">Start Date:</span>
                              <strong
                                className={
                                  isOngoing
                                    ? 'text-red-700 font-bold'
                                    : (conflict.hasOngoingTender || isT1Started || isT2Started) && !isOngoing
                                    ? 'text-emerald-700 font-bold'
                                    : 'text-tn-navy'
                                }
                              >
                                {formatDate(tStart)}
                              </strong>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-tn-muted">End Date:</span>
                              <strong className="text-tn-navy">{formatDate(tClose)}</strong>
                            </div>
                            {shiftWin && (
                              <div className="flex justify-between text-[10px] text-amber-800 bg-amber-50 rounded px-1.5 py-0.5 mt-1 border border-amber-200">
                                <span>Assigned Window:</span>
                                <span className="font-bold">{shiftWin}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* 1. SEQUENTIAL HANDOVER VIEW */}
                {activePlan.scheduleType === 'Sequential' && (
                  <div className="space-y-3">
                    <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-3.5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-bold text-tn-blue uppercase tracking-wider">
                          Sequential Step-by-Step Flow
                        </span>
                        <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                          100% Collision-Free
                        </span>
                      </div>
                      
                      {(() => {
                        const steps = Array.isArray(activePlan.sequentialSteps) ? activePlan.sequentialSteps : []
                        const s1 = steps[0]
                        const sMilestone = steps.length > 2 ? steps[1] : null
                        const s2 = steps.length > 2 ? steps[2] : (steps.length === 2 ? steps[1] : null)

                        const p1Name = s1?.project || conflict.tender1?.name
                        const p1Start = s1?.startDate || conflict.tender1?.startDate
                        const p1End = s1?.endDate || conflict.tender1?.closingDate

                        const p2Name = s2?.project || conflict.tender2?.name
                        let p2Start = s2?.startDate || activePlan.proposedStartDate
                        if (!p2Start || (p1End && new Date(p2Start).getTime() <= new Date(p1End).getTime())) {
                          p2Start = p1End ? new Date(new Date(p1End).getTime() + 24 * 60 * 60 * 1000) : activePlan.proposedStartDate
                        }
                        const p2End = s2?.endDate || activePlan.proposedClosingDate

                        return (
                          <div className="space-y-2.5">
                            <div className="bg-white border border-blue-200/80 rounded-lg p-2.5 shadow-2xs">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-tn-navy">Step 1: {p1Name}</span>
                                <span className="text-[10px] font-semibold text-tn-blue">Phase 1</span>
                              </div>
                              <p className="text-[11px] text-tn-muted mt-1">
                                Full exclusive site possession from <strong className="text-tn-navy">{formatDate(p1Start)}</strong> to <strong className="text-tn-navy">{formatDate(p1End)}</strong>.
                              </p>
                            </div>

                            <div className="flex items-center justify-center gap-2 text-tn-muted text-[11px]">
                              <svg className="w-4 h-4 text-tn-blue animate-bounce" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
                              </svg>
                              <span className="font-semibold text-tn-navy">Milestone Handover &amp; Safety Cordon</span>
                              {(sMilestone?.startDate || p1End) && (
                                <span className="text-[10px] text-tn-muted">({formatDate(sMilestone?.startDate || p1End)})</span>
                              )}
                            </div>

                            <div className="bg-white border border-indigo-200/80 rounded-lg p-2.5 shadow-2xs">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-bold text-tn-navy">Step 2: {p2Name}</span>
                                <span className="text-[10px] font-semibold text-indigo-600">Phase 2</span>
                              </div>
                              <p className="text-[11px] text-tn-muted mt-1">
                                Commences on <strong className="text-indigo-700">{formatDate(p2Start)}</strong> after Phase 1 finishes &amp; handover sign-off{p2End ? ` (Target completion: ${formatDate(p2End)})` : ''}.
                              </p>
                            </div>
                          </div>
                        )
                      })()}
                    </div>
                  </div>
                )}

                {/* 2. DAY-WISE ALTERNATING & COMBINED SCHEDULE VIEW */}
                {activePlan.scheduleType === 'DaySplitting' && (
                  <div className="space-y-3">
                    <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-3.5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-bold text-purple-700 uppercase tracking-wider">
                          Day-Wise Alternating &amp; Joint Schedule
                        </span>
                        <span className="text-[10px] font-semibold text-purple-700 bg-purple-100 px-2 py-0.5 rounded-full">
                          Weekly Rotation
                        </span>
                      </div>

                      <div className="space-y-2 text-xs">
                        {(activePlan.daySchedule || [
                          { dayLabel: 'Days 1 & 2', project: conflict.tender1?.name, mode: 'Exclusive', activity: 'Heavy excavation and primary civil works.' },
                          { dayLabel: 'Days 3 & 4', project: conflict.tender2?.name, mode: 'Exclusive', activity: 'Underground conduit/pipeline laying.' },
                          { dayLabel: 'Days 5 & 6', project: 'Both Projects Combined', mode: 'Combined', activity: 'Joint backfilling and shared mechanical compaction.' },
                          { dayLabel: 'Day 7', project: 'Both Projects Combined', mode: 'Combined', activity: 'Road surface restoration & safety clearance.' },
                        ]).map((day, dIdx) => (
                          <div key={dIdx} className="bg-white border border-purple-200/80 rounded-lg p-2 shadow-2xs">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-tn-navy">{day.dayLabel}</span>
                              <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${
                                day.mode === 'Combined' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-tn-blue'
                              }`}>
                                {day.mode || 'Exclusive'}
                              </span>
                            </div>
                            <p className="text-[11px] font-medium text-tn-navy mt-0.5">{day.project}</p>
                            <p className="text-[10px] text-tn-muted mt-0.5">{day.activity}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 3. TIME-SLOT DAILY SHIFT SPLITTING VIEW */}
                {activePlan.scheduleType === 'TimeSplitting' && (
                  <div className="space-y-3">
                    <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-3.5">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider">
                          Intra-Day Time Allocation (24-Hour Schedule)
                        </span>
                        <span className="text-[10px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full">
                          Daily Split
                        </span>
                      </div>

                      <div className="space-y-2 text-xs">
                        {(activePlan.timeSchedule || [
                          { slot: 'Morning Shift', timeRange: '06:00 AM – 02:00 PM', project: conflict.tender1?.name, activity: 'Heavy excavation and primary civil works.' },
                          { slot: 'Evening Shift', timeRange: '02:30 PM – 10:30 PM', project: conflict.tender2?.name, activity: 'Secondary utility installation and cabling.' },
                          { slot: 'Cordon & Handover', timeRange: '10:30 PM – 11:30 PM', project: 'Joint Handover', activity: 'Equipment parking and safety check.' },
                          { slot: 'Night Window', timeRange: '11:30 PM – 06:00 AM', project: 'Transit / Curing', activity: 'Corridor transit & concrete setting.' },
                        ]).map((time, tIdx) => (
                          <div key={tIdx} className="bg-white border border-amber-200/80 rounded-lg p-2.5 shadow-2xs">
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-tn-navy flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-amber-500" />
                                {time.slot}
                              </span>
                              <span className="font-mono text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                {time.timeRange}
                              </span>
                            </div>
                            <p className="text-[11px] font-medium text-tn-navy mt-1">Assigned: {time.project}</p>
                            <p className="text-[10px] text-tn-muted mt-0.5">{time.activity}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 3.5 DYNAMIC MULTI-PHASE TIMELINE & AUTOMATED ZONE SWAPPING */}
                {(activePlan.scheduleType === 'DynamicPhased' || (Array.isArray(activePlan.multiPhaseSchedule) && activePlan.multiPhaseSchedule.length > 0)) && (
                  <div className="space-y-3">
                    <div className="bg-gradient-to-br from-teal-50/90 via-sky-50/70 to-emerald-50/90 border border-teal-200/90 rounded-xl p-3.5 shadow-2xs">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-teal-600 animate-pulse" />
                          <span className="text-[10px] font-bold text-teal-900 uppercase tracking-wider">
                            Dynamic Zone-Swapping &amp; Multi-Phase Timeline
                          </span>
                        </div>
                        <span className="text-[10px] font-semibold text-teal-800 bg-teal-100/90 border border-teal-300 px-2 py-0.5 rounded-full">
                          100% Collision-Free · Auto-Turnover
                        </span>
                      </div>

                      <p className="text-[11px] text-teal-950 mb-3 bg-white/80 border border-teal-100 rounded-lg p-2.5 leading-relaxed">
                        <strong>Rule Enforced:</strong> Early tender advances solo until second tender mobilization. The corridor is then demarcated into dedicated physical sectors with coordinated daily shifts. At the midpoint, contractors execute certified zone swap. <em>No tender enters the previously allocated zone without turnover sign-off.</em>
                      </p>

                      <div className="space-y-2.5">
                        {activePlan.multiPhaseSchedule?.map((ph, phIdx) => (
                          <div key={phIdx} className="relative">
                            {ph.isZoneSwap && (
                              <div className="mb-2 p-2.5 bg-gradient-to-r from-amber-500/10 via-amber-100 to-amber-500/10 border border-amber-300 rounded-lg text-center shadow-2xs">
                                <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-amber-900">
                                  <svg className="w-4 h-4 text-amber-700 animate-bounce" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                                  </svg>
                                  <span>Automated Zone Swap &amp; Certified Site Handover</span>
                                </div>
                                <p className="text-[10px] text-amber-900 mt-1 font-medium">
                                  {ph.swapMilestoneNote || 'Certified turnover sign-off required: Both contractors swap physical sectors. Prior excavations must be cordoned.'}
                                </p>
                              </div>
                            )}

                            <div className={`bg-white border rounded-xl p-3.5 shadow-2xs transition-all ${
                              ph.isZoneSwap ? 'border-amber-300 ring-1 ring-amber-200' : 'border-teal-200/80 hover:border-teal-300'
                            }`}>
                              <div className="flex items-center justify-between text-xs mb-1.5 gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                  <span className="w-2 h-2 rounded-full bg-teal-600 flex-shrink-0" />
                                  <span className="font-bold text-tn-navy leading-snug">{ph.phaseTitle}</span>
                                </div>
                                <span className={`text-[10px] font-semibold px-2.5 py-0.5 rounded-full flex-shrink-0 whitespace-nowrap shadow-2xs ${
                                  ph.phaseBadge === 'Solo Advance' ? 'bg-blue-100 text-tn-blue border border-blue-200' :
                                  ph.phaseBadge === 'Zone Swap' ? 'bg-amber-100 text-amber-800 border border-amber-200' :
                                  ph.phaseBadge === 'Place Divided' || ph.phaseBadge === 'Place Dividing' ? 'bg-teal-100 text-teal-800 border border-teal-200' :
                                  'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                }`}>
                                  {ph.phaseBadge || 'Active Phase'}
                                </span>
                              </div>

                              <div className="flex items-center justify-between text-[11px] text-tn-muted mb-2 pb-1.5 border-b border-gray-100 gap-2 flex-wrap">
                                <span className="flex items-center gap-1">
                                  <svg className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                  </svg>
                                  <span>Window: <strong className="text-tn-navy font-semibold">{formatDate(ph.startDate)}</strong> to <strong className="text-tn-navy font-semibold">{formatDate(ph.endDate)}</strong></span>
                                </span>
                                <span className="font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded text-[10px] flex-shrink-0">
                                  {ph.durationDays} Days
                                </span>
                              </div>

                              <p className="text-[11px] text-tn-muted mb-2 leading-relaxed">
                                {ph.description}
                              </p>

                              {ph.sectorAllocations && ph.sectorAllocations.length > 0 && (
                                <div className="space-y-2 mt-2.5 pt-2.5 border-t border-gray-100">
                                  {ph.sectorAllocations.map((sec, sIdx) => (
                                    <div
                                      key={sIdx}
                                      className="bg-slate-50/90 border border-slate-200/90 rounded-xl p-3 text-[11px] space-y-2 shadow-2xs hover:border-teal-300 transition-colors min-w-0"
                                    >
                                      {/* Top: Sector Badge & Tender Identity */}
                                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 pb-2 border-b border-slate-200/70">
                                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                          <span className="w-2 h-2 rounded-full bg-teal-600 flex-shrink-0" />
                                          <span className="font-bold font-mono text-tn-navy text-xs">
                                            {sec.tenderCode}
                                          </span>
                                          {sec.name && (
                                            <span className="text-[11px] text-slate-600 truncate font-medium max-w-[220px]" title={sec.name}>
                                              — {sec.name}
                                            </span>
                                          )}
                                        </div>
                                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-900 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-md shadow-2xs self-start sm:self-auto flex-shrink-0">
                                          <span className="w-1.5 h-1.5 rounded-full bg-teal-500" />
                                          {sec.sectorName}
                                        </span>
                                      </div>

                                      {/* Operating Shift */}
                                      <div className="flex items-center justify-between text-[11px] bg-white border border-slate-100 rounded-lg px-2.5 py-1.5 gap-2 flex-wrap">
                                        <span className="text-slate-600 font-medium flex items-center gap-1.5 flex-shrink-0">
                                          <svg className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                          </svg>
                                          Operating Shift:
                                        </span>
                                        <span className="font-semibold text-tn-navy text-right">
                                          {sec.workingWindow} {sec.dailyHours ? `(${sec.dailyHours})` : ''}
                                        </span>
                                      </div>

                                      {/* Scope / Activity */}
                                      {sec.activity && (
                                        <div className="text-[11px] text-slate-600 leading-relaxed px-0.5 pt-0.5 break-words">
                                          <strong className="text-slate-800 font-semibold">Scope: </strong>
                                          <span>{sec.activity}</span>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* 4. STANDARD SCHEDULE COMPARISON (FALLBACK / GENERAL) */}
                {activePlan.scheduleType !== 'Sequential' && activePlan.scheduleType !== 'DaySplitting' && activePlan.scheduleType !== 'TimeSplitting' && activePlan.scheduleType !== 'DynamicPhased' && (!activePlan.multiPhaseSchedule || activePlan.multiPhaseSchedule.length === 0) && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
                    <span className="inline-block text-[10px] font-semibold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full mb-2">
                      Optimized Execution Plan
                    </span>
                    <p className="text-sm font-bold text-tn-navy">{activePlan.title}</p>
                    <p className="text-xs text-tn-muted mb-3">{targetTender?.name}</p>

                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="text-tn-muted">Current Start Date</span>
                      <span className="font-semibold text-tn-navy">{formatDate(activePlan.currentStartDate || targetTender?.startDate)}</span>
                    </div>
                    <div className="flex justify-center my-1">
                      <svg className="w-4 h-4 text-tn-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v14m0 0l-5-5m5 5l5-5" />
                      </svg>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-tn-muted">Proposed Start Date</span>
                      <span className="font-semibold text-tn-navy flex items-center gap-1.5">
                        {formatDate(activePlan.proposedStartDate || targetTender?.startDate)}
                        {activePlan.delayDays > 0 && (
                          <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full">
                            +{activePlan.delayDays} Days
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                )}

                {/* Why is this plan effective */}
                <div className="bg-tn-light/80 border border-tn-border/50 rounded-xl p-3.5">
                  <p className="text-xs font-semibold text-tn-navy mb-2">Why this plan works best:</p>
                  <ul className="space-y-1.5 text-[11px] text-tn-muted">
                    {(activePlan.reasons || []).map((point, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <svg className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                        </svg>
                        <span>{point}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Operational Directives */}
                <div className="bg-blue-50/50 border border-blue-200/70 rounded-xl p-3 text-[11px] text-tn-navy">
                  <div className="flex items-center gap-1.5 font-semibold text-tn-blue mb-1">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    Operational Directives
                  </div>
                  <p className="text-tn-muted">
                    Both project executive engineers must sign off on the shared safety protocol prior to mobilizing heavy earth-moving equipment on site.
                  </p>
                </div>
              </div>

              {/* Pinned Action Button */}
              <div className="flex-shrink-0 pt-3 border-t border-tn-border/60">
                {(conflict.isManuallyCreatedPlan || conflict.planCreationMode === 'Manual') ? (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 space-y-2">
                    <div className="flex items-center gap-2 font-semibold text-tn-navy">
                      <svg className="w-4 h-4 text-tn-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <span>Manual Plan Active</span>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      This conflict is active under a <strong>Manually Updated Plan</strong> ({conflict.manualPlanType || 'Manual Plan'}).
                      Action buttons (Approve, Recheck, Reject) and departmental clearance controls are located in the <strong>Conflict Tab</strong>.
                    </p>
                    <button
                      onClick={() => setActiveTab('conflict')}
                      className="btn-secondary text-xs w-full py-1.5 flex items-center justify-center gap-1.5 text-tn-blue font-semibold hover:bg-white"
                    >
                      <span>Go to Conflict Tab</span>
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  </div>
                ) : isAdministrator ? (
                  <div className="space-y-2">
                    {/* Administrator Action Area */}
                    {isAutoRejectedDueToOngoing ? (
                      <div className="space-y-2">
                        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-800 font-medium flex items-center justify-between">
                          <span className="flex items-center gap-1.5 truncate">
                            <svg className="w-4 h-4 text-red-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                            </svg>
                            <span className="truncate">Auto-Rejected: <strong>Tender Commenced on Site (Actions Locked)</strong></span>
                          </span>
                          <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded font-bold flex-shrink-0 ml-1">
                            LOCKED
                          </span>
                        </div>
                      </div>
                    ) : conflict.status === 'Resolved' ? (
                      <div className="space-y-2">
                        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-800 font-medium flex items-center justify-between">
                          <span className="flex items-center gap-1.5 truncate">
                            <svg className="w-4 h-4 text-emerald-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                            </svg>
                            <span className="truncate">Resolved: <strong>{conflict.resolvedReason || 'Plan Approved'}</strong></span>
                          </span>
                          <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded font-bold flex-shrink-0 ml-1">
                            APPROVED
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => openAdminActionModal('recheck')}
                            disabled={statusSubmitting}
                            className="flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 transition-colors flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                          >
                            Recheck
                          </button>
                          <button
                            onClick={() => openAdminActionModal('reject')}
                            disabled={statusSubmitting}
                            className="flex-1 py-1.5 px-3 rounded-lg text-xs font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ) : conflict.status === 'Requested' ? (
                      <>
                        {conflict.appliedPlan ? (
                          <div className="p-2 bg-blue-50 border border-blue-200/80 rounded-lg text-[11px] text-tn-navy flex items-center justify-between">
                            <div className="truncate mr-1">
                              <span className="font-semibold text-tn-blue">Requested Plan:</span>{" "}
                              <span className="font-medium">"{conflict.appliedPlan.title}"</span>
                              {conflict.appliedPlan.proposedBy && (
                                <span className="text-[10px] text-tn-muted ml-1">({conflict.appliedPlan.proposedBy})</span>
                              )}
                            </div>
                            {conflict.appliedPlan.id === activePlan.id && (
                              <span className="text-[9px] bg-tn-blue text-white font-bold px-1.5 py-0.5 rounded flex-shrink-0">
                                ACTIVE
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px] text-tn-muted">
                            Review requested plan details and select an action for state administrative clearance:
                          </div>
                        )}

                        {Boolean(conflict.isRelatedConflict || conflict.relatedConflictId) && (
                          <div className={`p-2.5 rounded-xl border text-[11px] leading-relaxed space-y-1 ${
                            activePlan.planType === 'Standalone New Tender Shift' || activePlan.preservesPreviousConflict === true
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                              : 'bg-amber-50 border-amber-300 text-amber-950'
                          }`}>
                            <div className="flex items-center gap-1.5 font-bold">
                              <span>{activePlan.planType === 'Standalone New Tender Shift' || activePlan.preservesPreviousConflict === true ? '🛡️ Standalone Plan Selected' : '⚠️ Superseding Combined Plan Selected'}</span>
                            </div>
                            <p>
                              {activePlan.planType === 'Standalone New Tender Shift' || activePlan.preservesPreviousConflict === true
                                ? `Approving this plan will shift ONLY incoming project. Prior conflict ${conflict.relatedConflictId} WILL BE PRESERVED.`
                                : `Approving this plan will SUPERSEDE & ARCHIVE (soft-delete) prior conflict ${conflict.relatedConflictId}.`}
                            </p>
                          </div>
                        )}

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              if (conflict.isRelatedConflict || conflict.relatedConflictId) {
                                openAdminActionModal('approve')
                              } else {
                                handleAdminAction('approve', activePlan)
                              }
                            }}
                            disabled={statusSubmitting}
                            className="flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition-colors flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                            title={`Approve "${activePlan.title}"`}
                          >
                            <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                            </svg>
                            <span className="truncate">Approve</span>
                          </button>
                          <button
                            onClick={() => openAdminActionModal('recheck')}
                            disabled={statusSubmitting}
                            className="flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 shadow-sm transition-colors flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                          >
                            <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                            </svg>
                            <span className="truncate">Recheck</span>
                          </button>
                          <button
                            onClick={() => openAdminActionModal('reject')}
                            disabled={statusSubmitting}
                            className="flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold text-white bg-red-600 hover:bg-red-700 shadow-sm transition-colors flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                          >
                            <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                            <span className="truncate">Reject</span>
                          </button>
                        </div>
                      </>
                    ) : conflict.status === 'Rejected' ? (
                      <div className="space-y-2">
                        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-800 font-medium flex items-center justify-between">
                          <span className="flex items-center gap-1.5 truncate">
                            <svg className="w-4 h-4 text-red-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                            <span className="truncate">Rejected: <strong>{conflict.rejectedReason || 'Plan Rejected'}</strong></span>
                          </span>
                          <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded font-bold flex-shrink-0 ml-1">
                            REJECTED
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 bg-amber-50/80 border border-amber-200/80 rounded-xl text-xs text-amber-900 space-y-1">
                        <div className="flex items-center gap-2 font-semibold text-amber-800">
                          <svg className="w-4 h-4 flex-shrink-0 text-amber-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                          </svg>
                          Awaiting Resolution Plan Request
                        </div>
                        <p className="text-[11px] text-amber-700 leading-relaxed">
                          Conflict is currently <strong>{conflict.status || 'Pending'}</strong>. Administrative clearance (Approve, Recheck, Reject) will be available once the participating department proposes and requests a plan.
                        </p>
                      </div>
                    )}
                  </div>
                ) : (isDepartmentHead || isDepartmentEmployee) ? (
                  <div className="space-y-2">
                    {/* Department Head Action Area */}
                    {isAutoRejectedDueToOngoing ? (
                      <div className="space-y-2">
                        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-800 font-medium flex items-center justify-between">
                          <span className="flex items-center gap-1.5 truncate">
                            <svg className="w-4 h-4 text-red-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                            </svg>
                            <span className="truncate">Auto-Rejected: <strong>Tender Commenced on Site (Apply Plan Locked)</strong></span>
                          </span>
                          <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded font-bold flex-shrink-0 ml-1">
                            LOCKED
                          </span>
                        </div>
                      </div>
                    ) : conflict.status === 'Resolved' ? (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-800 font-medium flex items-center justify-between">
                        <span className="flex items-center gap-1.5 truncate">
                          <svg className="w-4 h-4 text-emerald-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                          </svg>
                          <span className="truncate">Plan Approved &amp; Resolved ({conflict.resolvedReason || 'Approved'})</span>
                        </span>
                        <span className="text-[10px] bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded font-bold flex-shrink-0 ml-1">
                          RESOLVED
                        </span>
                      </div>
                    ) : conflict.status === 'Rechecking' ? (
                      <div className="space-y-2">
                        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900">
                          <span className="font-semibold text-amber-800">Administrator Recheck Note:</span>{' '}
                          {conflict.recheckReason || 'Please review previously created plans and propose an updated plan.'}
                        </div>
                        <button
                          onClick={() => handleApplyPlan(activePlan)}
                          disabled={statusSubmitting}
                          className="w-full btn-primary text-xs focus:outline-none focus:ring-0 truncate flex items-center justify-center gap-2"
                        >
                          {statusSubmitting ? (
                            <>
                              <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                              Submitting...
                            </>
                          ) : (
                            `Apply "${activePlan.title}"`
                          )}
                        </button>
                      </div>
                    ) : conflict.appliedPlan && !conflict.isSameDepartment && !conflict.allDeptsApproved && !(conflict.departmentApprovals || []).find(d => (d.department || '').trim().toLowerCase() === (userDepartment || '').trim().toLowerCase())?.approved ? (
                      /* Peer Department Head needs to review and approve/reject */
                      <div className="space-y-2.5">
                        <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-[11px] text-tn-navy space-y-1">
                          <p className="font-bold text-tn-blue flex items-center gap-1.5">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                            </svg>
                            Peer Department Plan Proposed
                          </p>
                          <p>
                            <span className="font-semibold">{conflict.appliedPlan.proposedDepartment || 'Participating Department'}</span> has proposed{' '}
                            <span className="font-medium">"{conflict.appliedPlan.title}"</span>. Does your department agree to this schedule?
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handlePeerAction('dept-approve', conflict.appliedPlan)}
                            disabled={statusSubmitting}
                            className="flex-1 py-2 px-3 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm transition-colors flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                          >
                            <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                            </svg>
                            <span className="truncate">Accept &amp; Approve</span>
                          </button>
                          <button
                            onClick={() => setPeerRejectModal({ open: true, reason: '' })}
                            disabled={statusSubmitting}
                            className="flex-1 py-2 px-3 rounded-lg text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 transition-colors flex items-center justify-center gap-1 focus:outline-none focus:ring-0"
                          >
                            <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                            <span className="truncate">Decline</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {conflict.appliedPlan && (
                          <div className="p-2.5 bg-blue-50 border border-blue-200/80 rounded-lg text-[11px] text-tn-navy space-y-1.5">
                            <div className="flex items-center justify-between">
                              <div className="truncate mr-1">
                                <span className="font-semibold text-tn-blue">Proposed:</span>{" "}
                                <span className="font-medium">"{conflict.appliedPlan.title}"</span>
                              </div>
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${
                                conflict.allDeptsApproved
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}>
                                {conflict.allDeptsApproved ? 'ALL DEPTS APPROVED' : 'WAITING PEER APPROVAL'}
                              </span>
                            </div>

                            {!conflict.isSameDepartment && Array.isArray(conflict.departmentApprovals) && conflict.departmentApprovals.length > 0 && (
                              <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-blue-200/50">
                                {conflict.departmentApprovals.map((deptApp, dIdx) => (
                                  <span
                                    key={dIdx}
                                    className={`text-[9px] px-1.5 py-0.2 rounded font-medium ${
                                      deptApp.approved
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-gray-100 text-gray-700'
                                    }`}
                                  >
                                    {deptApp.department}: {deptApp.approved ? 'Approved ✓' : 'Pending ⏳'}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {conflict.status === 'Requested' && (
                          <div className="p-2 bg-blue-50 border border-blue-200 rounded-lg text-[11px] text-tn-navy flex items-center justify-between">
                            <span className="font-semibold text-tn-blue flex items-center gap-1.5">
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                              </svg>
                              Plan Requested
                            </span>
                            <span className="text-[10px] text-tn-muted font-medium">Awaiting Admin Clearance</span>
                          </div>
                        )}

                        {conflict.status === 'Rejected' && (
                          <div className="p-2 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800">
                            <span className="font-semibold">Rejection Note:</span> {conflict.rejectedReason || 'Previous plan rejected. Please propose alternative.'}
                          </div>
                        )}

                        {conflict.status !== 'Resolved' && !isAutoRejectedDueToOngoing && !(isDepartmentHead && conflict.status === 'Requested') && (
                          <button
                            onClick={() => handleApplyPlan(activePlan)}
                            disabled={statusSubmitting}
                            className="w-full btn-primary text-xs focus:outline-none focus:ring-0 truncate flex items-center justify-center gap-2"
                          >
                            {statusSubmitting ? (
                              <>
                                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                Submitting...
                              </>
                            ) : (
                              conflict.status === 'Requested'
                                ? `Re-apply / Change to "${activePlan.title}"`
                                : `Apply "${activePlan.title}"`
                            )}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <button
                    disabled
                    className="w-full btn-secondary text-xs opacity-60 cursor-not-allowed truncate"
                  >
                    Resolution Plan Under Review
                  </button>
                )}
              </div>
            </div>

            {/* Box 3: Impact Analysis of Selected Plan */}
            <div className="bg-white rounded-2xl border border-tn-border p-5 flex flex-col h-[650px] shadow-xs min-w-0">
              <div className="flex-shrink-0 mb-3 pb-3 border-b border-tn-border/60">
                <div className="flex items-center justify-between mb-1">
                  <h3 className="font-bold text-tn-navy text-sm">Impact Analysis of Selected Plan</h3>
                  <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-full">
                    Live Assessment
                  </span>
                </div>
                <p className="text-[11px] text-tn-muted">Impact projection tailored to {activePlan.title}</p>
              </div>

              {/* Scrollable right container */}
              <div className="flex-1 overflow-y-auto overflow-x-hidden pr-1.5 space-y-3.5 [scrollbar-width:thin] [scrollbar-color:#cbd5e1_transparent] min-w-0">
                {/* 4 Stat Cards */}
                <div className="grid grid-cols-2 gap-3">
                  <ImpactStat label="Conflict Risk" value={activePlan.riskReduction || '-85%'} sub="Significant Reduction" tone="emerald" />
                  <ImpactStat label="Timeline Shift" value={activePlan.delayDays > 0 ? `+${activePlan.delayDays} Days` : '0 Days'} sub={`For ${activePlan.targetProject || 'Corridor'}`} tone="amber" />
                  <ImpactStat label="Cost Impact" value={activePlan.costImpact || 'None'} sub="Implementation Cost" tone="blue" />
                  <ImpactStat label="Resource Impact" value={activePlan.resourceImpact || 'Low'} sub="Site Allocation" tone="blue" />
                </div>

                {/* Conflict Mitigation Progression Bar */}
                <div className="bg-tn-light/70 border border-tn-border/60 rounded-xl p-3">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-tn-navy">Risk Mitigation Efficacy</span>
                    <span className="font-bold text-emerald-600">{activePlan.effectiveness || activePlan.score}% Resolved</span>
                  </div>
                  <div className="h-2 rounded-full bg-gray-200 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                      style={{ width: `${activePlan.effectiveness || activePlan.score || 85}%` }}
                    />
                  </div>
                  <div className="flex justify-between items-center text-[10px] text-tn-muted mt-1.5">
                    <span>Base Clash: High</span>
                    <span>Residual: Safe / Controlled</span>
                  </div>
                </div>

                {/* Project Timelines */}
                <div className="border border-tn-border/60 rounded-xl p-3">
                  <p className="text-xs font-semibold text-tn-navy mb-2">Project Timelines &amp; Boundaries</p>
                  <div className="space-y-2 text-[11px] text-tn-muted">
                    <div className="flex items-start gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-tn-blue flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="font-medium text-tn-navy">{conflict.tender1?.name}</p>
                        <p className="text-[10px] text-tn-muted">Start: {formatDate(conflict.tender1?.startDate)} · Dept: {conflict.tender1?.department}</p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 flex-shrink-0 mt-0.5" />
                      <div>
                        <p className="font-medium text-tn-navy">{conflict.tender2?.name}</p>
                        <p className="text-[10px] text-tn-muted">Start: {formatDate(conflict.tender2?.startDate)} · Dept: {conflict.tender2?.department}</p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Safeguards & Inter-Agency Coordination */}
                <div className="border border-tn-border/60 rounded-xl p-3">
                  <p className="text-xs font-semibold text-tn-navy mb-2">Required Inter-Agency Clearances</p>
                  <ul className="space-y-1.5 text-[11px] text-tn-muted">
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                      Traffic Police Corridor Diversion NOC
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                      Underground GPR Utility Mapping Verification
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                      Dedicated Heavy Vehicle Staging &amp; Parking Zone
                    </li>
                    <li className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                      Daily Joint Supervisor Safety Handover Protocol
                    </li>
                  </ul>
                </div>
              </div>

              {/* Fixed Footer with Reassurance Banner */}
              <div className="flex-shrink-0 pt-3 border-t border-tn-border/60">
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700 font-medium flex items-center gap-2">
                  <svg className="w-4 h-4 flex-shrink-0 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span className="truncate">
                    {activePlan.scheduleType === 'Sequential' ? '100% overlap eliminated via sequential handover.' :
                     activePlan.scheduleType === 'DaySplitting' ? 'Coordinated day-wise execution eliminates dual machinery clash.' :
                     activePlan.scheduleType === 'TimeSplitting' ? 'Intra-day time slots ensure unobstructed corridor transit.' :
                     'No physical clashes after applying this plan.'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Additional AI Insights */}
          <div className="bg-white rounded-2xl border border-tn-border p-5">
            <h3 className="font-bold text-tn-navy text-sm mb-4">Additional AI Insights</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {AI_INSIGHTS.map((insight) => (
                <div key={insight.title} className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-tn-light flex items-center justify-center flex-shrink-0">
                    <svg className="w-4 h-4 text-tn-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={INSIGHT_ICON_PATHS[insight.icon]} />
                    </svg>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-tn-navy">{insight.title}</p>
                    <p className="text-[11px] text-tn-muted mt-0.5">{insight.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── View All Recommendations Panel ───────────────────────────── */}
      {allRecommendationsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 animate-fade-in p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-tn-border w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-tn-border flex-shrink-0">
              <div>
                <h3 className="text-base font-bold text-tn-navy">All AI Recommendations</h3>
                <p className="text-[11px] text-tn-muted mt-0.5">
                  {allPlans.length} suggestion{allPlans.length !== 1 ? 's' : ''} for {conflict.id}, ranked by effectiveness
                </p>
              </div>
              <button
                onClick={() => setAllRecommendationsOpen(false)}
                className="text-tn-muted hover:text-tn-navy transition-colors flex-shrink-0"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
              {allPlans.map((sol) => (
                <div
                  key={sol.id || sol.rank}
                  onClick={() => {
                    setSelectedPlanId(sol.id)
                    setAllRecommendationsOpen(false)
                  }}
                  className={`flex items-start gap-3 border rounded-xl p-3 cursor-pointer transition-all ${
                    activePlan.id === sol.id
                      ? 'border-tn-blue bg-blue-50/50 ring-1 ring-tn-blue shadow-sm'
                      : 'border-tn-border hover:bg-tn-light/60 hover:border-tn-blue/40'
                  }`}
                >
                  <span className={`w-6 h-6 rounded-full flex items-center justify-center text-white text-[11px] font-bold flex-shrink-0 ${sol.rankColor}`}>
                    {sol.rank}
                  </span>
                  <div className="flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="text-xs font-semibold text-tn-navy">{sol.title}</p>
                      {activePlan.id === sol.id && (
                        <span className="text-[9px] font-bold bg-tn-blue text-white px-1.5 py-0.2 rounded">ACTIVE</span>
                      )}
                    </div>
                    <p className="text-[11px] text-tn-muted mt-0.5">{sol.description}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-xs font-bold text-tn-navy">{sol.effectiveness || sol.score}%</p>
                    <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full ${sol.tagColor}`}>{sol.tag}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="px-5 py-3 border-t border-tn-border flex-shrink-0">
              <button
                onClick={() => setAllRecommendationsOpen(false)}
                className="w-full btn-secondary text-xs focus:outline-none focus:ring-0"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Floating Message Button ───────────────────────────────────── */}
      <button
        onClick={() => setMessagePanelOpen((open) => !open)}
        className="fixed bottom-6 right-6 z-40 w-14 h-14 rounded-full bg-tn-blue hover:bg-tn-navy shadow-lg flex items-center justify-center text-white transition-colors duration-200"
        title="Conflict Discussion"
      >
        <MessageCircle className="w-6 h-6" />
        {unreadCount > 0 && !messagePanelOpen && (
          <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white shadow-xs">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* ── Message Panel ─────────────────────────────────────────────── */}
      {messagePanelOpen && (
        <div className="fixed bottom-24 right-6 z-40 w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border border-tn-border flex flex-col overflow-hidden animate-fade-in max-h-[70vh]">
          {/* Header */}
          <div className="bg-tn-navy text-white px-4 py-3 flex items-center justify-between flex-shrink-0">
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-bold">Conflict Discussion</p>
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" title="Active Channel" />
              </div>
              <p className="text-[11px] text-white/70 truncate max-w-[240px] sm:max-w-[290px]">
                {conflict?.id} · {myTender?.name || 'Tender Coordination'}
              </p>
              {participants.length > 0 && (
                <div className="flex items-center gap-1 mt-1 flex-wrap">
                  <span className="text-[9px] text-white/60">Members:</span>
                  {participants.slice(0, 3).map((p, pIdx) => (
                    <span
                      key={pIdx}
                      className="text-[9px] bg-white/15 text-white/90 px-1.5 py-0.2 rounded truncate max-w-[120px]"
                      title={`${p.name} (${p.tag})`}
                    >
                      {p.tag}
                    </span>
                  ))}
                  {participants.length > 3 && (
                    <span className="text-[9px] text-white/60">+{participants.length - 3}</span>
                  )}
                </div>
              )}
            </div>
            <button
              onClick={() => setMessagePanelOpen(false)}
              className="text-white/70 hover:text-white transition-colors p-1"
              aria-label="Close discussion panel"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Messages scroll area */}
          <div
            onScroll={handleChatScroll}
            className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-tn-cream/40 [scrollbar-width:thin] [scrollbar-color:#cbd5e1_transparent]"
            style={{ minHeight: '240px' }}
          >
            {chatLoading && messages.length === 0 ? (
              <div className="flex items-center justify-center py-8 text-xs text-tn-muted">
                <svg className="w-4 h-4 animate-spin mr-2 text-tn-blue" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                Loading discussion history…
              </div>
            ) : messages.length === 0 ? (
              <div className="text-center py-8 text-xs text-tn-muted">
                <p className="font-semibold text-tn-navy mb-1">No messages yet</p>
                <p>Start a coordination discussion between involved department heads and administration.</p>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isSelf =
                  msg.self ||
                  (msg.senderEmail && user?.email && msg.senderEmail.toLowerCase() === user.email.toLowerCase())
                const prevMsg = idx > 0 ? messages[idx - 1] : null
                const currentDay = getDaySeparator(msg.createdAt || msg.time)
                const prevDay = prevMsg ? getDaySeparator(prevMsg.createdAt || prevMsg.time) : null
                const showDaySeparator = !prevDay || currentDay !== prevDay

                return (
                  <React.Fragment key={msg.id || idx}>
                    {showDaySeparator && (
                      <div className="flex justify-center my-2">
                        <span className="text-[10px] font-semibold text-tn-muted bg-white border border-tn-border px-2.5 py-0.5 rounded-full shadow-2xs">
                          {currentDay}
                        </span>
                      </div>
                    )}
                    <div className={`flex ${isSelf ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[85%] rounded-xl px-3 py-2 shadow-2xs ${
                          isSelf
                            ? 'bg-tn-blue text-white rounded-br-xs'
                            : 'bg-white border border-tn-border text-tn-navy rounded-bl-xs'
                        }`}
                      >
                        {!isSelf && (
                          <div className="flex items-center gap-1.5 flex-wrap mb-1">
                            <span className="text-[11px] font-bold text-tn-navy">
                              {msg.senderName || msg.sender}
                            </span>
                            <span
                              className={`text-[9px] font-semibold px-1.5 py-0.2 rounded border ${getTagBadgeStyle(
                                msg.senderRole,
                                msg.senderTag
                              )}`}
                            >
                              {msg.senderTag ||
                                (msg.senderRole === 'Administrator' ? 'Administrator' : 'Department Head')}
                            </span>
                          </div>
                        )}
                        <p className="text-xs leading-relaxed whitespace-pre-wrap break-words">{msg.text}</p>
                        <div
                          className={`flex items-center justify-end gap-1 text-[9px] mt-1 ${
                            isSelf ? 'text-white/75' : 'text-tn-muted'
                          }`}
                        >
                          <span>{formatMessageTime(msg.createdAt || msg.time)}</span>
                          {msg.pending && <span>· Sending…</span>}
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                )
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Send Box / Status Banner */}
          {conflict?.status === 'Resolved' ? (
            <div className="border-t border-tn-border p-3 bg-gray-50 text-center text-xs text-tn-muted font-medium flex-shrink-0">
              <span className="inline-flex items-center gap-1.5 text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                </svg>
                Conflict is resolved. Discussion is permanently read-only.
              </span>
            </div>
          ) : notAllowedNotice ? (
            <div className="border-t border-tn-border p-3 bg-red-50 text-center text-xs text-red-600 font-medium flex-shrink-0">
              {notAllowedNotice}
            </div>
          ) : (
            <div className="border-t border-tn-border p-3 flex flex-col gap-1.5 flex-shrink-0">
              {sendError && (
                <p className="text-[10px] text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                  {sendError}
                </p>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={messageDraft}
                  onChange={(e) => setMessageDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSendMessage()}
                  placeholder="Type a message (max 1000 chars)…"
                  maxLength={1000}
                  className="flex-1 px-3 py-2 text-xs border border-tn-border rounded-lg text-tn-navy focus:outline-none focus:ring-2 focus:ring-tn-blue/30 focus:border-tn-blue"
                />
                <button
                  onClick={handleSendMessage}
                  disabled={!messageDraft.trim()}
                  className="w-9 h-9 rounded-lg bg-tn-blue hover:bg-tn-navy disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center text-white flex-shrink-0 transition-colors"
                  title="Send message"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── AI COMBINING FULL-SCREEN ANIMATED PREDICTING MODAL ── */}
      {aiCombiningModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md animate-fade-in">
          <div className="bg-white rounded-3xl p-7 max-w-md w-full shadow-2xl border border-slate-100 space-y-6 relative overflow-hidden animate-scale-up">
            {/* Top gradient highlight bar */}
            <div className="absolute top-0 left-0 right-0 h-2 bg-gradient-to-r from-blue-600 via-indigo-600 to-emerald-500 animate-pulse" />

            {/* Glowing Orb Animation */}
            <div className="pt-2 flex flex-col items-center text-center">
              <div className="relative w-20 h-20 mb-4 flex items-center justify-center">
                <div className="absolute inset-0 rounded-full border-4 border-t-blue-600 border-r-indigo-500 border-b-emerald-400 border-l-transparent animate-spin" />
                <div className="w-12 h-12 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-lg text-lg">
                  {aiCombiningModal.stage === 4 ? (
                    <svg className="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M5 13l4 4L19 7" />
                    </svg>
                  ) : (
                    <svg className="w-6 h-6 text-amber-300 animate-bounce" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                  )}
                </div>
              </div>

              <h3 className="text-base font-bold text-tn-navy">
                {aiCombiningModal.stage === 4 ? 'Conflicts Successfully Combined!' : 'URSYNC AI Engine Processing'}
              </h3>
              <p className="text-xs text-slate-600 mt-1 max-w-xs leading-relaxed min-h-[36px]">
                {aiCombiningModal.text}
              </p>
            </div>

            {/* Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-[10.5px] font-semibold text-slate-500">
                <span>Multi-Tender Optimization Pipeline</span>
                <span>{aiCombiningModal.stage === 1 ? '25%' : aiCombiningModal.stage === 2 ? '50%' : aiCombiningModal.stage === 3 ? '85%' : '100%'}</span>
              </div>
              <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-600 via-indigo-600 to-emerald-500 transition-all duration-500 rounded-full"
                  style={{
                    width: aiCombiningModal.stage === 1 ? '25%' : aiCombiningModal.stage === 2 ? '50%' : aiCombiningModal.stage === 3 ? '85%' : '100%',
                  }}
                />
              </div>
            </div>

            {/* Step Checkmarks */}
            <div className="space-y-2 text-xs">
              <div className={`flex items-center gap-2 p-2 rounded-lg ${aiCombiningModal.stage >= 1 ? 'bg-blue-50/80 text-blue-900 font-semibold' : 'text-slate-400'}`}>
                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${aiCombiningModal.stage >= 1 ? 'bg-blue-600 text-white' : 'bg-slate-200'}`}>1</span>
                <span>Spatial coordinates &amp; timeline correlation</span>
              </div>
              <div className={`flex items-center gap-2 p-2 rounded-lg ${aiCombiningModal.stage >= 2 ? 'bg-indigo-50/80 text-indigo-900 font-semibold' : 'text-slate-400'}`}>
                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${aiCombiningModal.stage >= 2 ? 'bg-indigo-600 text-white' : 'bg-slate-200'}`}>2</span>
                <span>Mutual lane contention &amp; milestone overlap</span>
              </div>
              <div className={`flex items-center gap-2 p-2 rounded-lg ${aiCombiningModal.stage >= 3 ? 'bg-purple-50/80 text-purple-900 font-semibold' : 'text-slate-400'}`}>
                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${aiCombiningModal.stage >= 3 ? 'bg-purple-600 text-white' : 'bg-slate-200'}`}>3</span>
                <span>Synthesizing multi-project collective plan</span>
              </div>
              <div className={`flex items-center gap-2 p-2 rounded-lg ${aiCombiningModal.stage >= 4 ? 'bg-emerald-50 text-emerald-900 font-semibold' : 'text-slate-400'}`}>
                <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${aiCombiningModal.stage >= 4 ? 'bg-emerald-600 text-white' : 'bg-slate-200'}`}>4</span>
                <span>Archiving previous conflicts &amp; persisting unified plan</span>
              </div>
            </div>

            {aiCombiningModal.error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 space-y-2">
                <p className="font-semibold">{aiCombiningModal.error}</p>
                <button
                  onClick={() => setAiCombiningModal({ open: false, stage: 1, text: '', newConflictId: null, error: null })}
                  className="w-full py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Sub-components ───────────────────────────────────────────────────────────
function MiniStat({ label, value }) {
  return (
    <div>
      <p className="text-[10px] text-tn-muted uppercase tracking-wide">{label}</p>
      <p className="text-xs font-semibold text-tn-navy truncate" title={value}>{value}</p>
    </div>
  )
}

function ProjectCard({ label, tender }) {
  if (!tender) return null
  const isStarted = Boolean(tender.isStarted || (tender.startDate && new Date(tender.startDate) <= new Date()))
  return (
    <div className="bg-white rounded-2xl border border-tn-border overflow-hidden">
      <div className="px-4 pt-3 flex items-center justify-between gap-1 flex-wrap">
        <span className="text-[10px] font-semibold text-tn-blue bg-tn-light px-2 py-0.5 rounded-full">{label}</span>
        <div className="flex items-center gap-1 flex-wrap">
          {isStarted ? (
            <span className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
              🔒 Started (Locked)
            </span>
          ) : (
            <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
              🗓️ Unstarted
            </span>
          )}
          {tender.transferredFromConflictId && (
            <span className="text-[10px] font-semibold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-full">
              Transferred from {tender.transferredFromConflictId}
            </span>
          )}
        </div>
      </div>
      <div className="p-4 pt-2">
        <p className="font-bold text-sm text-tn-navy mb-2">{tender.name}</p>
        <div className="space-y-1 text-[11px] text-tn-muted">
          <p>Tender Code: <span className="text-tn-navy font-medium font-mono">{tender.tenderCode}</span></p>
          <p>Department: <span className="text-tn-navy font-medium">{tender.department}</span></p>
          <p>Start Date: <span className="text-tn-navy font-medium">{formatDate(tender.startDate)}</span></p>
          {tender.closingDate && (
            <p>Closing Date: <span className="text-tn-navy font-medium">{formatDate(tender.closingDate)}</span></p>
          )}
          {isStarted && (
            <p className="text-[10px] text-amber-700 font-medium pt-1">
              {tender.lockedReason || 'This project has already commenced on site and cannot be rescheduled.'}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function OverviewRow({ label, active }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-tn-muted">{label}</span>
      <span className={active ? 'text-emerald-600' : 'text-red-500'}>
        {active ? (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
          </svg>
        ) : (
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        )}
      </span>
    </div>
  )
}

function RiskDonut({ score, level }) {
  const radius = 30
  const circumference = 2 * Math.PI * radius
  const offset = circumference - (score / 100) * circumference
  const strokeColor = level === 'High' ? '#C0392B' : level === 'Medium' ? '#F59E0B' : '#1A7A3C'
  const badgeClass =
    level === 'High'
      ? 'text-red-600 bg-red-50'
      : level === 'Medium'
      ? 'text-amber-700 bg-amber-50'
      : 'text-emerald-700 bg-emerald-50'

  return (
    <div className="flex flex-col items-center">
      <svg width="80" height="80" viewBox="0 0 80 80">
        <circle cx="40" cy="40" r={radius} fill="none" stroke="#FFE5BF" strokeWidth="8" />
        <circle
          cx="40" cy="40" r={radius} fill="none" stroke={strokeColor} strokeWidth="8"
          strokeDasharray={circumference} strokeDashoffset={offset}
          strokeLinecap="round" transform="rotate(-90 40 40)"
        />
        <text x="40" y="37" textAnchor="middle" fontSize="14" fontWeight="bold" fill="#0A2240">{score}</text>
        <text x="40" y="49" textAnchor="middle" fontSize="8" fill="#6B7A8D">/100</text>
      </svg>
      <p className="text-[10px] font-semibold text-tn-navy mt-1">Risk Score</p>
      <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full mt-0.5 ${badgeClass}`}>
        {level} Risk
      </span>
    </div>
  )
}

function InfoItem({ label, value, isBadge }) {
  return (
    <div>
      <p className="text-tn-muted mb-0.5">{label}</p>
      {isBadge ? (
        <span className="inline-block text-[11px] font-semibold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
          {value}
        </span>
      ) : (
        <p className="font-semibold text-tn-navy">{value}</p>
      )}
    </div>
  )
}

function AiStat({ label, value, sub }) {
  return (
    <div className="bg-white/10 rounded-xl px-3 py-2.5 text-center">
      <p className="text-[10px] text-white/60 mb-1">{label}</p>
      <p className="text-sm font-bold text-white">{value}</p>
      <p className="text-[9px] text-white/50">{sub}</p>
    </div>
  )
}

function ImpactStat({ label, value, sub, tone }) {
  const toneMap = {
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-700',
    amber:   'bg-amber-50 border-amber-200 text-amber-700',
    blue:    'bg-blue-50 border-blue-200 text-tn-blue',
  }
  return (
    <div className={`rounded-xl border px-3 py-3 ${toneMap[tone] || toneMap.blue}`}>
      <p className="text-[10px] opacity-80 mb-1">{label}</p>
      <p className="text-base font-bold">{value}</p>
      <p className="text-[10px] opacity-70">{sub}</p>
    </div>
  )
}
