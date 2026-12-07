// src/pages/Conflicts.jsx
import React, { useState, useMemo, useEffect, useCallback } from 'react'
import Pagination from '../components/Pagination'
import { useNavigate, useLocation } from 'react-router-dom'
import { useRole, ROLES } from '../components/RoleContext'
import { useApi } from '../api/client'

// ── Level → style config ──────────────────────────────────────────────────
const LEVEL_STYLES = {
  High: {
    bar: 'bg-red-500',
    badge: 'bg-red-50 text-red-600 border border-red-200',
    shadow: 'hover:shadow-red-100',
  },
  Medium: {
    bar: 'bg-amber-400',
    badge: 'bg-amber-50 text-amber-700 border border-amber-200',
    shadow: 'hover:shadow-amber-100',
  },
  Low: {
    bar: 'bg-emerald-500',
    badge: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    shadow: 'hover:shadow-emerald-100',
  },
}

const PRIORITY_STYLES = {
  Critical: 'text-red-600',
  High: 'text-tn-blue',
  Medium: 'text-amber-600',
  Low: 'text-emerald-600',
}

function formatDate(dateStr) {
  if (!dateStr) return '—'
  return new Date(dateStr).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

// ── Responsive page size (2 mobile / 4 tablet / 6 desktop) ────────────────
function useResponsivePageSize() {
  const getSize = () => {
    if (typeof window === 'undefined') return 6
    const w = window.innerWidth
    if (w < 768) return 2
    if (w < 1024) return 4
    return 6
  }

  const [pageSize, setPageSize] = useState(getSize)

  useEffect(() => {
    function handleResize() {
      setPageSize(getSize())
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  return pageSize
}

export default function Conflicts() {
  const navigate = useNavigate()
  const location = useLocation()
  const { role, user } = useRole()
  const { apiFetch } = useApi()

  const [rawConflicts, setRawConflicts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [toast, setToast] = useState(null)
  const pageSize = useResponsivePageSize()

  const [activeTab, setActiveTab] = useState(() => {
    return location.state?.activeTab || 'Pending'
  })

  // ── Show applied-change message coming back from Conflict Details ────────
  useEffect(() => {
    if (location.state?.activeTab) {
      setActiveTab(location.state.activeTab)
    }
    if (location.state?.appliedMessage) {
      setToast(location.state.appliedMessage)
      const timer = setTimeout(() => setToast(null), 3500)
      navigate(location.pathname, { replace: true, state: {} })
      return () => clearTimeout(timer)
    }
  }, [location.state, navigate, location.pathname])

  // ── Fetch Conflicts from Backend API ────────────────────────────────────
  const fetchConflicts = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetch('/conflicts?status=all')
      const items = res.conflicts || res.data || (Array.isArray(res) ? res : [])
      setRawConflicts(items)
    } catch (err) {
      console.error('Error loading conflicts from API:', err)
      setError(err.message || 'Failed to load conflicts from server.')
    } finally {
      setLoading(false)
    }
  }, [apiFetch])

  useEffect(() => {
    fetchConflicts()
  }, [fetchConflicts])

  // ── Role-based visibility ────────────────────────────────────────────────
  // The backend API already scopes for Department Heads, but we also enforce
  // user department matching client-side for consistent display.
  const normalizedRole = String(role || '').trim().toLowerCase()
  const isAdministrator = normalizedRole === ROLES.ADMINISTRATOR.toLowerCase()
  const isDepartmentHead = normalizedRole === ROLES.DEPARTMENT_HEAD.toLowerCase()
  const isDepartmentEmployee = normalizedRole === (ROLES.DEPARTMENT_EMPLOYEE || 'department employee').toLowerCase()
  const isDepartmentUser = isDepartmentHead || isDepartmentEmployee

  const userDepartment = user?.departmentId?.name || user?.department || ''

  const scopedConflicts = useMemo(() => {
    const nonDeleted = rawConflicts.filter((c) => c.status !== 'Deleted')
    if (isDepartmentUser && userDepartment) {
      return nonDeleted.filter(
        (c) =>
          c.tender1?.department === userDepartment ||
          c.tender2?.department === userDepartment ||
          (Array.isArray(c.tenders) && c.tenders.some((t) => t.department === userDepartment))
      )
    }
    return nonDeleted
  }, [isDepartmentUser, userDepartment, rawConflicts])

  // ── Tab count calculations ───────────────────────────────────────────────
  const counts = useMemo(() => {
    if (isAdministrator) {
      return {
        Pending: scopedConflicts.filter(
          (c) => !c.status || c.status === 'Pending' || c.status === 'Active' || c.status === 'Rechecking' || c.status === 'Requested'
        ).length,
        Resolved: scopedConflicts.filter((c) => c.status === 'Resolved').length,
        Rejected: scopedConflicts.filter((c) => c.status === 'Rejected').length,
      }
    }
    return {
      Pending: scopedConflicts.filter(
        (c) => !c.status || c.status === 'Pending' || c.status === 'Active'
      ).length,
      Requested: scopedConflicts.filter((c) => c.status === 'Requested').length,
      Resolved: scopedConflicts.filter((c) => c.status === 'Resolved').length,
      Rejected: scopedConflicts.filter((c) => c.status === 'Rejected').length,
      Rechecking: scopedConflicts.filter((c) => c.status === 'Rechecking').length,
    }
  }, [scopedConflicts, isAdministrator])

  // Department Head & Department Employee see 5 tabs: Pending, Requested, Resolved, Rejected, Rechecking.
  // Administrator sees first 3 tabs: Pending, Resolved, Rejected (with Pending showing Pending, Active, Rechecking, and Requested).
  const tabs = useMemo(() => {
    if (isAdministrator) {
      return [
        { id: 'Pending', label: 'Pending', count: counts.Pending || 0 },
        { id: 'Resolved', label: 'Resolved', count: counts.Resolved || 0 },
        { id: 'Rejected', label: 'Rejected', count: counts.Rejected || 0 },
      ]
    }
    return [
      { id: 'Pending', label: 'Pending', count: counts.Pending || 0 },
      { id: 'Requested', label: 'Requested', count: counts.Requested || 0 },
      { id: 'Resolved', label: 'Resolved', count: counts.Resolved || 0 },
      { id: 'Rejected', label: 'Rejected', count: counts.Rejected || 0 },
      { id: 'Rechecking', label: 'Rechecking', count: counts.Rechecking || 0 },
    ]
  }, [isAdministrator, counts])

  // Filter conflicts according to currently active tab
  const conflicts = useMemo(() => {
    return scopedConflicts.filter((c) => {
      const s = c.status || 'Pending'
      if (activeTab === 'Pending') {
        if (isAdministrator) {
          return s === 'Pending' || s === 'Active' || s === 'Rechecking' || s === 'Requested'
        }
        return s === 'Pending' || s === 'Active'
      }
      if (activeTab === 'Requested') return s === 'Requested'
      if (activeTab === 'Resolved') return s === 'Resolved'
      if (activeTab === 'Rejected') return s === 'Rejected'
      if (activeTab === 'Rechecking') return s === 'Rechecking'
      return true
    })
  }, [scopedConflicts, activeTab, isAdministrator])

  useEffect(() => {
    setCurrentPage(1)
  }, [role, activeTab, conflicts.length])

  const totalPages = Math.max(1, Math.ceil(conflicts.length / pageSize))

  const paginated = useMemo(() => {
    const start = (currentPage - 1) * pageSize
    return conflicts.slice(start, start + pageSize)
  }, [conflicts, currentPage, pageSize])

  function changePage(p) {
    setCurrentPage(p)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // ── View Details ─────────────────────────────────────────────────────────
  // Pass the exact conflict object from this card via navigation state so
  // ConflictDetails.jsx renders precisely what was clicked.
  function handleViewDetails(conflict) {
    navigate(`/conflicts/${conflict.id}`, {
      state: { conflict, fromTab: 'conflicts' },
    })
  }

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6 animate-fade-in min-h-screen">

      {/* ── Toast (shows message applied from Conflict Details) ─────────── */}
      {toast && (
        <div className="fixed top-6 right-6 z-50 animate-fade-in">
          <div className="flex items-center gap-3 px-5 py-3 rounded-xl shadow-lg border text-sm font-medium bg-emerald-50 text-emerald-700 border-emerald-200">
            <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{toast}</span>
            <button onClick={() => setToast(null)} className="ml-2 hover:opacity-70 transition-opacity">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* ── Page Header + Breadcrumb ─────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h1 className="text-xl font-display font-bold text-tn-navy flex items-center gap-2">
            Tender Conflicts
          </h1>
          <p className="text-sm text-tn-muted mt-0.5">
            Review potential conflicts between upcoming tenders before approval.
          </p>
        </div>
        <nav className="text-xs text-tn-muted flex items-center gap-1.5">
          <span>Home</span>
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <span className="text-tn-blue font-medium">Conflicts</span>
        </nav>
      </div>

      {/* ── Status Tabs Bar (Pending, Resolved, Rejected, Rechecking) ───────── */}
      <div className="w-full overflow-x-auto no-scrollbar scroll-smooth py-1 -my-1 touch-pan-x">
        <div className="inline-flex items-center bg-white border border-tn-border rounded-full p-1 shadow-sm gap-1 flex-nowrap min-w-max">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id)
                  setCurrentPage(1)
                }}
                className={[
                  'px-5 py-2 rounded-full text-sm font-semibold transition-all duration-200 flex items-center gap-2 flex-shrink-0 whitespace-nowrap',
                  isActive
                    ? 'bg-tn-navy text-white shadow-sm'
                    : 'text-tn-blue border border-tn-border bg-transparent hover:bg-tn-light',
                ].join(' ')}
              >
                {tab.id === 'Pending' && (
                  <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 8v4l2.5 2.5M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                )}
                {tab.id === 'Requested' && (
                  <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                  </svg>
                )}
                {tab.id === 'Resolved' && (
                  <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                  </svg>
                )}
                {tab.id === 'Rejected' && (
                  <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                )}
                {tab.id === 'Rechecking' && (
                  <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                  </svg>
                )}
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold flex-shrink-0 ${
                    isActive ? 'bg-white/20 text-white' : 'bg-tn-light text-tn-navy border border-tn-border/50'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {/* ── Conflicts Section ────────────────────────────────────────────── */}
      <section>
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-center bg-white rounded-xl border border-tn-border">
            <div className="w-10 h-10 border-4 border-tn-blue border-t-transparent rounded-full animate-spin mb-4" />
            <p className="text-sm text-tn-muted font-medium">Loading detected tender conflicts…</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-16 text-center bg-red-50/50 rounded-xl border border-red-200 p-6">
            <div className="w-12 h-12 rounded-full bg-red-100 flex items-center justify-center mb-3 text-red-600">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <p className="text-sm font-semibold text-red-700 mb-1">{error}</p>
            <button
              onClick={fetchConflicts}
              className="mt-3 px-4 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition-colors"
            >
              Retry
            </button>
          </div>
        ) : conflicts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center bg-white rounded-2xl border border-tn-border p-8 shadow-xs">
            <div className="w-14 h-14 rounded-full bg-tn-light flex items-center justify-center mb-3 text-tn-muted">
              <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <h3 className="text-base font-bold text-tn-navy">No {activeTab} Conflicts</h3>
            <p className="text-xs text-tn-muted mt-1 max-w-sm">
              {activeTab === 'Pending' && (isAdministrator ? 'There are currently no pending, active, requested, or rechecking conflicts awaiting review.' : 'There are currently no pending or active conflicts awaiting review.')}
              {activeTab === 'Requested' && 'No conflict resolution plans have been requested yet.'}
              {activeTab === 'Resolved' && 'No conflicts have been resolved yet.'}
              {activeTab === 'Rejected' && 'No conflict resolution plans have been rejected.'}
              {activeTab === 'Rechecking' && 'No conflicts have been sent back for rechecking.'}
            </p>
          </div>
        ) : (
          <>
            {/* Results header */}
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-tn-navy flex items-center gap-2">
                <svg className="w-4 h-4 text-tn-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
                {activeTab} Conflicts
                {isAdministrator && (
                  <span className="text-[10px] font-medium text-tn-muted bg-tn-light border border-tn-border px-2 py-0.5 rounded-full ml-1">
                    All Departments
                  </span>
                )}
              </h2>
              <span className="text-xs font-medium text-tn-muted bg-tn-light px-2.5 py-1 rounded-full border border-tn-border">
                {conflicts.length} {activeTab.toLowerCase()} conflict{conflicts.length !== 1 ? 's' : ''}
              </span>
            </div>

            {/* Cards grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
              {paginated.map((conflict) => {
                const styles = LEVEL_STYLES[conflict.level] || LEVEL_STYLES.Medium
                const impactItems = Array.isArray(conflict.impact) ? conflict.impact : []
                const s = conflict.status || 'Pending'
                const statusBadgeMap = {
                  Resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                  Rejected: 'bg-red-50 text-red-700 border-red-200',
                  Rechecking: 'bg-purple-50 text-purple-700 border-purple-200',
                  Requested: 'bg-blue-50 text-blue-700 border-blue-200',
                  Pending: 'bg-amber-50 text-amber-700 border-amber-200',
                  Active: 'bg-amber-50 text-amber-700 border-amber-200',
                }
                const displayStatus = s === 'Active' ? 'Pending' : s

                return (
                  <div
                    key={conflict.id}
                    className={[
                      'group flex flex-col bg-white rounded-xl border border-tn-border shadow-sm',
                      'hover:shadow-lg', styles.shadow,
                      'transition-all duration-300 ease-out hover:-translate-y-1 overflow-hidden',
                      'h-[540px]',
                    ].join(' ')}
                  >
                    {/* Top color indicator */}
                    <div className={`h-1.5 w-full flex-shrink-0 ${styles.bar}`} />

                    {/* Card Inner Flex Container */}
                    <div className="flex flex-col flex-1 min-h-0">
                      {/* Top Header (Level badge, status, ID, banners, Title) */}
                      <div className="p-4 pb-2 flex-shrink-0">
                        {/* Level badge + Status Badge + Conflict ID */}
                        <div className="flex items-center justify-between mb-2 gap-2">
                          <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold ${styles.badge}`}>
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8}
                                d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                            </svg>
                            {conflict.level} Conflict
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeMap[s] || statusBadgeMap.Pending}`}>
                              {displayStatus}
                            </span>
                            <span className="text-xs font-medium text-tn-muted font-mono">{conflict.id}</span>
                          </div>
                        </div>

                        {/* AI Combined Conflict Banner & Origin (Always occupies reserved space; invisible when not present) */}
                        {(() => {
                          const isCombined = Boolean(
                            conflict.isCombinedConflict &&
                            Array.isArray(conflict.combinedFromConflictIds) &&
                            conflict.combinedFromConflictIds.length > 0
                          )
                          const combinedList = isCombined
                            ? conflict.combinedFromConflictIds.join(' & ')
                            : ''
                          const tenderCount = conflict.combinedTenderCount || (Array.isArray(conflict.tenders) ? conflict.tenders.length : 3)

                          return (
                            <div
                              className={`mb-2 flex items-center gap-1.5 flex-wrap min-h-[26px] ${
                                isCombined ? '' : 'invisible select-none pointer-events-none'
                              }`}
                              aria-hidden={!isCombined}
                            >
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 text-white shadow-2xs">
                                <svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                                </svg>
                                ⚡ AI Combined ({tenderCount} Projects)
                              </span>
                              {isCombined && (
                                <span className="text-[10px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full truncate max-w-full" title={`Combined from ${combinedList}`}>
                                  Combined from {conflict.combinedFromConflictIds.length <= 3 ? combinedList : `${conflict.combinedFromConflictIds.slice(0, 2).join(' & ')} +${conflict.combinedFromConflictIds.length - 2} more`}
                                </span>
                              )}
                            </div>
                          )
                        })()}

                        {Boolean(conflict.isRelatedConflict && conflict.relatedConflictId && !conflict.isCombinedConflict) && (
                          <div className="mb-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                              <svg className="w-3 h-3 flex-shrink-0 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                              </svg>
                              Related to {conflict.relatedConflictId}
                            </span>
                          </div>
                        )}

                        {Boolean(conflict.autoRejectedDueToOngoing || (conflict.status === 'Rejected' && conflict.hasOngoingTender)) && (
                          <div className="mb-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                              <svg className="w-3 h-3 flex-shrink-0 text-rose-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                              </svg>
                              Auto-Rejected: Tender Commenced on Site
                            </span>
                          </div>
                        )}

                        {Boolean(conflict.hasOngoingTender && conflict.status !== 'Rejected') && (
                          <div className="mb-2">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                              Ongoing Tender Active: Newly Scheduled Dates
                            </span>
                          </div>
                        )}

                        {/* Title */}
                        <h3 className="text-tn-navy font-bold text-sm leading-snug line-clamp-1" title={conflict.title}>
                          {conflict.title}
                        </h3>
                      </div>

                      {/* Middle Scrollable Section (Overview, Tenders, Meta rows, Reason, Impact) */}
                      <div className="px-4 py-2 flex-1 overflow-y-auto conflict-card-scroll space-y-3 min-h-0">
                        {/* Overview */}
                        <p className="text-tn-muted text-xs leading-relaxed">
                          {conflict.overview}
                        </p>

                        {/* Tenders involved (Dynamic 2, 3, or more tenders) */}
                        <div className="space-y-1.5">
                          {(Array.isArray(conflict.tenders) && conflict.tenders.length > 0
                            ? conflict.tenders
                            : [conflict.tender1, conflict.tender2].filter(Boolean)
                          ).map((t, tIdx) => {
                            const dotColors = ['bg-blue-600', 'bg-emerald-600', 'bg-purple-600', 'bg-amber-600', 'bg-teal-600']
                            const dotColor = dotColors[tIdx % dotColors.length]
                            return (
                              <div key={tIdx} className="flex items-center justify-between gap-2 bg-slate-50/90 rounded-lg px-2.5 py-1.5 border border-slate-200/90 text-xs">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <span className={`w-2 h-2 rounded-full ${dotColor} flex-shrink-0`} />
                                  <span className="text-slate-900 font-semibold truncate text-[11.5px]" title={t.name}>
                                    {t.name}
                                  </span>
                                </div>
                                <span className="font-mono text-[10px] font-bold text-slate-700 bg-white border border-slate-200 px-1.5 py-0.5 rounded flex-shrink-0">
                                  {t.tenderCode}
                                </span>
                              </div>
                            )
                          })}
                        </div>

                        {/* Meta rows */}
                        <div className="space-y-1.5 text-xs text-tn-muted">
                          <div className="flex items-center gap-2">
                            <svg className="w-4 h-4 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6}
                                d="M4 21V5a1 1 0 011-1h8a1 1 0 011 1v16M14 21h6V9.5a1 1 0 00-.6-.9L15 6.7" />
                            </svg>
                            <span className="truncate">
                              {conflict.tender1?.department}
                              {conflict.tender1?.department !== conflict.tender2?.department
                                ? ` • ${conflict.tender2?.department}`
                                : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <svg className="w-4 h-4 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6}
                                d="M12 21s-7-6.1-7-11.5a7 7 0 0114 0C19 14.9 12 21 12 21z" />
                              <circle cx="12" cy="9.5" r="2.4" strokeWidth={1.6} />
                            </svg>
                            <span className="truncate">
                              {conflict.location?.district} District{conflict.location?.taluk ? `, ${conflict.location.taluk} Taluk` : ''}{conflict.location?.village ? `, ${conflict.location.village}` : ''}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <svg className="w-4 h-4 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <rect x="3.5" y="5" width="17" height="15.5" rx="2" strokeWidth={1.6} />
                              <path strokeLinecap="round" strokeWidth={1.6} d="M3.5 9.5h17M8 3v3.5M16 3v3.5" />
                            </svg>
                            <span>
                              {formatDate(conflict.tender1?.startDate)} vs {formatDate(conflict.tender2?.startDate)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <svg className="w-4 h-4 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <circle cx="12" cy="12" r="8.5" strokeWidth={1.6} />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M12 7.5V12l3 2" />
                            </svg>
                            <span>
                              Time Difference:{' '}
                              <span className="font-semibold text-tn-navy">{conflict.timeDifferenceDays} Days</span>
                            </span>
                          </div>
                        </div>

                        {/* Reason + Priority badges */}
                        <div className="flex flex-wrap gap-1.5">
                          <span className="px-2 py-1 rounded-md bg-tn-light border border-tn-border text-tn-navy text-[11px] font-semibold">
                            {conflict.reason}
                          </span>
                          <span className={`px-2 py-1 rounded-md bg-white border border-tn-border text-[11px] font-semibold ${PRIORITY_STYLES[conflict.priority] || 'text-tn-navy'}`}>
                            Priority: {conflict.priority}
                          </span>
                        </div>

                        {/* Estimated impact */}
                        <div>
                          <p className="text-[11px] text-tn-muted mb-1 font-medium">Estimated Impact</p>
                          <div className="flex flex-wrap gap-1.5">
                            {impactItems.map((item) => (
                              <span
                                key={item}
                                className="px-2 py-0.5 rounded-full bg-red-50 text-red-600 text-[10px] font-medium border border-red-100"
                              >
                                {item}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Bottom Static Action Footer */}
                      <div className="p-4 pt-2.5 flex-shrink-0 border-t border-slate-100 bg-white">
                        <p className="text-[11px] text-tn-muted mb-2 flex items-center justify-between">
                          <span>Last Updated:</span>
                          <span className="font-medium text-tn-navy">{formatDate(conflict.lastUpdated)}</span>
                        </p>
                        <button
                          onClick={() => handleViewDetails(conflict)}
                          className="w-full btn-secondary text-xs !py-2 flex items-center justify-center gap-1 focus:outline-none focus:ring-0 shadow-2xs hover:bg-[#0A2240] hover:text-white transition-colors"
                        >
                          View Details
                          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>

            {/* Pagination */}
            <div className="mt-6">
              <Pagination
                currentPage={currentPage}
                totalPages={totalPages}
                onPageChange={changePage}
              />
            </div>
          </>
        )}
      </section>
    </div>
  )
}
