// frontend/src/pages/AdminUserManagement.jsx
import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useRole, ROLES, ROLE_LABELS, ROLE_COLORS } from '../components/RoleContext'
import { useApi } from '../api/client'

export default function AdminUserManagement() {
  const { role } = useRole()
  const { apiFetch } = useApi()
  const navigate = useNavigate()

  const isAdministrator = role === ROLES.ADMINISTRATOR

  // ── States ────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState('create') // 'create' | 'directory'
  const [stats, setStats] = useState(null)
  const [meta, setMeta] = useState({ roles: [], departments: [], districts: [] })
  const [loadingMeta, setLoadingMeta] = useState(true)
  const [loadingStats, setLoadingStats] = useState(true)

  // Users Directory State
  const [users, setUsers] = useState([])
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [filterRole, setFilterRole] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [totalCount, setTotalCount] = useState(0)

  // Form State
  const initialFormData = {
    fullName: '',
    email: '',
    phone: '',
    password: '',
    roleId: '',
    departmentId: '',
    district: '',
    status: 'Active',
    accountType: 'Individual',
    panNumber: '',
    email_to_send: '',
  }
  const [formData, setFormData] = useState(initialFormData)
  const [showPassword, setShowPassword] = useState(false)
  const [formSubmitting, setFormSubmitting] = useState(false)
  const [formError, setFormError] = useState(null)
  const [formSuccess, setFormSuccess] = useState(null)

  // ── Fetch Metadata (Roles, Departments, Districts) ────────────────────────
  const fetchMeta = useCallback(async () => {
    try {
      setLoadingMeta(true)
      const res = await apiFetch('/admin/users/meta')
      if (res && res.success) {
        setMeta({
          roles: res.roles || [],
          departments: res.departments || [],
          districts: res.districts || [],
        })
        if (res.roles?.length > 0 && !formData.roleId) {
          setFormData((prev) => ({ ...prev, roleId: res.roles[0].id }))
        }
      }
    } catch (err) {
      console.error('Failed to load user metadata:', err)
    } finally {
      setLoadingMeta(false)
    }
  }, [apiFetch])

  // ── Fetch Role Statistics ────────────────────────────────────────────────
  const fetchStats = useCallback(async () => {
    try {
      setLoadingStats(true)
      const res = await apiFetch('/admin/users/stats')
      if (res && res.success) {
        setStats(res.stats)
      }
    } catch (err) {
      console.error('Failed to load user stats:', err)
    } finally {
      setLoadingStats(false)
    }
  }, [apiFetch])

  // ── Fetch User Directory ──────────────────────────────────────────────────
  const fetchUsers = useCallback(async () => {
    try {
      setLoadingUsers(true)
      const queryParams = new URLSearchParams({
        page: String(page),
        limit: '15',
        search: searchQuery,
        roleId: filterRole,
        status: filterStatus,
      })
      const res = await apiFetch(`/admin/users?${queryParams.toString()}`)
      if (res && res.success) {
        setUsers(res.users || [])
        setTotalPages(res.totalPages || 1)
        setTotalCount(res.total || 0)
      }
    } catch (err) {
      console.error('Failed to load users:', err)
    } finally {
      setLoadingUsers(false)
    }
  }, [apiFetch, page, searchQuery, filterRole, filterStatus])

  useEffect(() => {
    if (isAdministrator) {
      fetchMeta()
      fetchStats()
    }
  }, [isAdministrator, fetchMeta, fetchStats])

  useEffect(() => {
    if (isAdministrator && activeTab === 'directory') {
      fetchUsers()
    }
  }, [isAdministrator, activeTab, fetchUsers])

  // Handle Form Input Change
  const handleChange = (e) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
    if (formError) setFormError(null)
  }

  // Handle Submit
  const handleCreateUser = async (e) => {
    e.preventDefault()
    setFormError(null)
    setFormSuccess(null)

    // Basic Validation
    if (!formData.fullName.trim()) {
      setFormError('Please enter the user full name.')
      return
    }
    if (!formData.email.trim()) {
      setFormError('Please enter an official email address.')
      return
    }
    if (!formData.password || formData.password.length < 6) {
      setFormError('Password must be at least 6 characters long.')
      return
    }
    if (!formData.roleId) {
      setFormError('Please assign a valid role to the user.')
      return
    }

    try {
      setFormSubmitting(true)
      const res = await apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify(formData),
      })

      if (res && res.success) {
        setFormSuccess(res.message || 'User created successfully!')
        setFormData({
          ...initialFormData,
          roleId: meta.roles[0]?.id || '',
        })
        // Refresh Stats & Directory
        fetchStats()
        if (activeTab === 'directory') {
          fetchUsers()
        }
      } else {
        setFormError(res?.message || 'Failed to create user.')
      }
    } catch (err) {
      setFormError(err.message || 'Error occurred while creating user.')
    } finally {
      setFormSubmitting(false)
    }
  }

  // Selected Role Info for helper text
  const selectedRoleObj = useMemo(() => {
    return meta.roles.find((r) => r.id === formData.roleId) || null
  }, [meta.roles, formData.roleId])

  // If not Administrator, show Access Denied
  if (!isAdministrator) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center">
        <div className="w-16 h-16 mx-auto mb-4 bg-red-100 text-red-600 rounded-full flex items-center justify-center">
          <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <h2 className="text-xl font-bold text-tn-navy">Administrator Access Only</h2>
        <p className="text-sm text-tn-muted mt-2">
          This portal section is restricted exclusively to the State System Administrator.
        </p>
        <button
          onClick={() => navigate('/home')}
          className="mt-6 px-5 py-2.5 bg-tn-blue text-white rounded-xl text-sm font-semibold hover:bg-tn-navy transition-colors"
        >
          Return to Home
        </button>
      </div>
    )
  }

  return (
    <div className="p-4 md:p-6 lg:p-8 space-y-6 animate-fade-in min-h-screen font-sans">
      {/* ── Page Header + Breadcrumb ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-tn-navy flex items-center gap-2">
            Add New User &amp; Role Management
          </h1>
          <p className="text-sm text-tn-muted mt-0.5">
            Create and manage official personnel credentials across departments and state boards.
          </p>
        </div>
        <nav className="text-xs text-tn-muted flex items-center gap-1.5">
          <Link to="/home" className="hover:text-tn-blue transition-colors">Home</Link>
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
          </svg>
          <span className="text-tn-blue font-medium">Add New User</span>
        </nav>
      </div>

      {/* ── Section 1: Role-Wise User Counts (Metric Cards) ── */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold text-tn-navy uppercase tracking-wider flex items-center gap-1.5">
            <svg className="w-4 h-4 text-tn-blue" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            System Role Distribution &amp; User Counts
          </h2>
          <span className="text-[11px] text-slate-500 font-medium">
            Total Active Accounts: <strong className="text-tn-navy font-bold">{stats?.activeUsers || 0}</strong> / {stats?.totalUsers || 0}
          </span>
        </div>

        {loadingStats ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-24 bg-white rounded-2xl border border-tn-border animate-pulse p-4" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {(stats?.roleCounts || []).map((rc) => {
              const isAdmin = rc.roleName === 'administrator'
              return (
                <div
                  key={rc.roleName}
                  className={`bg-white rounded-2xl border p-4 flex flex-col justify-between transition-all duration-200 hover:shadow-md ${
                    isAdmin ? 'border-purple-200 bg-purple-50/20' : 'border-tn-border'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        isAdmin
                          ? 'bg-purple-100 text-purple-800 border border-purple-200'
                          : rc.count > 0
                          ? 'bg-blue-100 text-tn-blue'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {isAdmin ? 'PROTECTED' : `${rc.count} Registered`}
                    </span>
                    <span className="w-2 h-2 rounded-full bg-emerald-500" title="Active in DB" />
                  </div>

                  <div className="mt-2.5">
                    <div className="text-2xl font-black text-tn-navy font-mono">
                      {rc.count}
                    </div>
                    <div className="text-xs font-bold text-slate-700 truncate mt-0.5" title={rc.displayName}>
                      {rc.displayName}
                    </div>
                    <div className="text-[10px] text-tn-muted mt-0.5 truncate">
                      {isAdmin ? 'Admin creation locked' : `${rc.activeCount} active status`}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── Section 2: Action Tabs & Security Guard Banner ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
        {/* Swipeable Tabs */}
        <div className="w-full sm:w-auto overflow-x-auto no-scrollbar scroll-smooth py-1 -my-1 touch-pan-x">
          <div className="inline-flex items-center bg-white border border-tn-border rounded-full p-1 shadow-sm gap-1 flex-nowrap min-w-max">
            <button
              onClick={() => setActiveTab('create')}
              className={`px-5 py-2 rounded-full text-sm font-semibold transition-all duration-200 flex items-center gap-2 flex-shrink-0 whitespace-nowrap ${
                activeTab === 'create'
                  ? 'bg-tn-navy text-white shadow-sm'
                  : 'text-tn-blue border border-tn-border bg-transparent hover:bg-tn-light'
              }`}
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              <span>Create New User</span>
            </button>

            <button
              onClick={() => setActiveTab('directory')}
              className={`px-5 py-2 rounded-full text-sm font-semibold transition-all duration-200 flex items-center gap-2 flex-shrink-0 whitespace-nowrap ${
                activeTab === 'directory'
                  ? 'bg-tn-navy text-white shadow-sm'
                  : 'text-tn-blue border border-tn-border bg-transparent hover:bg-tn-light'
              }`}
            >
              <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
              </svg>
              <span>Registered Users Directory ({totalCount || stats?.totalUsers || 0})</span>
            </button>
          </div>
        </div>

        {/* Security Rule Pill */}
        <div className="flex items-center gap-2 text-xs bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 text-amber-900">
          <svg className="w-4 h-4 text-amber-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
          <span className="font-semibold">Security Policy:</span>
          <span>Administrator accounts cannot be spawned. Only departmental and operational roles can be added.</span>
        </div>
      </div>

      {/* ── TAB 1: CREATE NEW USER FORM ── */}
      {activeTab === 'create' && (
        <div className="bg-white rounded-xl border border-tn-border p-6 shadow-sm">
          <div className="border-b border-slate-100 pb-4 mb-6">
            <h3 className="text-base font-display font-bold text-tn-navy flex items-center gap-2">
              <svg className="w-5 h-5 text-tn-blue flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
              </svg>
              Register New Government User Account
            </h3>
            <p className="text-xs text-tn-muted mt-0.5">
              Fill in the user profile details according to the state personnel database. Administrator role creation is locked out.
            </p>
          </div>

          {/* Feedback Alerts */}
          {formSuccess && (
            <div className="mb-6 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl p-4 text-xs font-semibold flex items-center justify-between">
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 text-emerald-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                <span>{formSuccess}</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('directory')}
                className="text-emerald-900 underline hover:text-emerald-950 font-bold"
              >
                View in Directory &rarr;
              </button>
            </div>
          )}

          {formError && (
            <div className="mb-6 bg-red-50 border border-red-200 text-red-800 rounded-xl p-4 text-xs font-semibold flex items-center gap-2">
              <svg className="w-5 h-5 text-red-600 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              </svg>
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleCreateUser} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {/* Full Name */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  Full Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  name="fullName"
                  value={formData.fullName}
                  onChange={handleChange}
                  placeholder="e.g. Thiru S. Ramanathan"
                  required
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white placeholder-tn-muted focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                />
              </div>

              {/* Official Email */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  Official Email Address <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  name="email"
                  value={formData.email}
                  onChange={handleChange}
                  placeholder="e.g. ramanathan.s@tn.gov.in"
                  required
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white placeholder-tn-muted focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                />
              </div>

              {/* Phone Number */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  Mobile Number (10 Digits)
                </label>
                <input
                  type="tel"
                  name="phone"
                  value={formData.phone}
                  onChange={handleChange}
                  placeholder="e.g. 9840123456"
                  maxLength={10}
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white placeholder-tn-muted focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                />
              </div>

              {/* Initial Password */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  Initial Password <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    value={formData.password}
                    onChange={handleChange}
                    placeholder="Min. 6 characters"
                    required
                    className="w-full border border-tn-border rounded-lg pl-4 pr-11 py-2.5 text-sm text-tn-navy bg-white placeholder-tn-muted focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-2.5 text-slate-400 hover:text-slate-600 text-xs font-medium"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              {/* Role Selection (Excludes Administrator) */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans flex items-center justify-between">
                  <span>Assigned Role <span className="text-red-500">*</span></span>
                  <span className="text-[10px] text-amber-700 font-semibold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                    Admin Excluded
                  </span>
                </label>
                <select
                  name="roleId"
                  value={formData.roleId}
                  onChange={handleChange}
                  required
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                >
                  <option value="" disabled>Select User Role</option>
                  {meta.roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.displayName} ({r.name})
                    </option>
                  ))}
                </select>
                {selectedRoleObj && (
                  <p className="text-[11px] text-slate-500 mt-1 truncate">
                    {selectedRoleObj.description || `Grants ${selectedRoleObj.displayName} permissions.`}
                  </p>
                )}
              </div>

              {/* Department */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  State Department / Board
                </label>
                <select
                  name="departmentId"
                  value={formData.departmentId}
                  onChange={handleChange}
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                >
                  <option value="">-- No Specific Department --</option>
                  {meta.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.code})
                    </option>
                  ))}
                </select>
              </div>

              {/* District */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  District Jurisdiction
                </label>
                <select
                  name="district"
                  value={formData.district}
                  onChange={handleChange}
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                >
                  <option value="">-- State-wide (All Districts) --</option>
                  {meta.districts.map((dist) => (
                    <option key={dist.id} value={dist.id}>
                      {dist.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Account Status */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  Initial Account Status
                </label>
                <select
                  name="status"
                  value={formData.status}
                  onChange={handleChange}
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                >
                  <option value="Active">Active (Instant Login Access)</option>
                  <option value="PendingVerification">Pending Verification</option>
                  <option value="Inactive">Inactive / Suspended</option>
                </select>
              </div>

              {/* Account Type */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  Account Type
                </label>
                <select
                  name="accountType"
                  value={formData.accountType}
                  onChange={handleChange}
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                >
                  <option value="Individual">Individual Official</option>
                  <option value="Organization">Agency / Contractor Organization</option>
                </select>
              </div>

              {/* PAN Number */}
              <div>
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  PAN Number (Optional)
                </label>
                <input
                  type="text"
                  name="panNumber"
                  value={formData.panNumber}
                  onChange={handleChange}
                  placeholder="e.g. ABCDE1234F"
                  maxLength={10}
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white uppercase placeholder-tn-muted focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                />
              </div>

              {/* Alternate Notification Email */}
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-tn-navy mb-1.5 font-sans">
                  Alternate Notification Email (email_to_send)
                </label>
                <input
                  type="email"
                  name="email_to_send"
                  value={formData.email_to_send}
                  onChange={handleChange}
                  placeholder="e.g. official.records@tamilnadu.in"
                  className="w-full border border-tn-border rounded-lg px-4 py-2.5 text-sm text-tn-navy bg-white placeholder-tn-muted focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
                />
              </div>
            </div>

            {/* Form Actions */}
            <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setFormData(initialFormData)}
                className="btn-secondary font-sans"
              >
                Reset Form
              </button>
              <button
                type="submit"
                disabled={formSubmitting}
                className="btn-primary font-sans flex items-center gap-2"
              >
                {formSubmitting ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    <span>Creating Credential...</span>
                  </>
                ) : (
                  <>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    <span>Create User Credential</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── TAB 2: REGISTERED USERS DIRECTORY ── */}
      {activeTab === 'directory' && (
        <div className="bg-white rounded-xl border border-tn-border p-5 shadow-sm space-y-4 font-sans">
          {/* Search and Filters */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <svg className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                placeholder="Search by full name, email, or phone..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setPage(1)
                }}
                className="w-full pl-10 pr-4 py-2.5 border border-tn-border rounded-lg text-sm text-tn-navy focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 bg-white placeholder-tn-muted transition-all duration-200 font-sans"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={filterRole}
                onChange={(e) => {
                  setFilterRole(e.target.value)
                  setPage(1)
                }}
                className="border border-tn-border rounded-lg px-3 py-2.5 text-sm text-tn-navy bg-white focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
              >
                <option value="">All Roles</option>
                {meta.roles.map((r) => (
                  <option key={r.id} value={r.id}>{r.displayName}</option>
                ))}
              </select>

              <select
                value={filterStatus}
                onChange={(e) => {
                  setFilterStatus(e.target.value)
                  setPage(1)
                }}
                className="border border-tn-border rounded-lg px-3 py-2.5 text-sm text-tn-navy bg-white focus:outline-none focus:border-[#1A4A8C] focus:ring-2 focus:ring-[#1A4A8C]/20 transition-all duration-200 font-sans"
              >
                <option value="">All Statuses</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
                <option value="PendingVerification">Pending Verification</option>
              </select>
            </div>
          </div>

          {/* Users Table */}
          <div className="overflow-x-auto no-scrollbar rounded-xl border border-slate-200">
            <table className="w-full text-left text-sm text-slate-700">
              <thead className="bg-slate-50 text-xs font-semibold text-tn-navy uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">Official User</th>
                  <th className="px-4 py-3">Assigned Role</th>
                  <th className="px-4 py-3">Department &amp; District</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3">Account Type / PAN</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Registered On</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingUsers ? (
                  <tr>
                    <td colSpan={7} className="text-center py-10 text-slate-400">
                      Loading users directory...
                    </td>
                  </tr>
                ) : users.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-10 text-slate-500">
                      No users match the search criteria.
                    </td>
                  </tr>
                ) : (
                  users.map((u) => {
                    const isAdmin = u.role === 'administrator'
                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                        {/* User Identity */}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs flex-shrink-0 ${
                              isAdmin ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-tn-blue'
                            }`}>
                              {u.fullName?.charAt(0) || 'U'}
                            </div>
                            <div>
                              <div className="font-bold text-tn-navy truncate max-w-[180px]">
                                {u.fullName}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono truncate max-w-[180px]">
                                {u.email}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Role */}
                        <td className="px-4 py-3">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[10px] font-bold inline-block border ${
                              isAdmin
                                ? 'bg-purple-100 text-purple-800 border-purple-200'
                                : u.role === 'department_head'
                                ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                                : u.role === 'department_employee'
                                ? 'bg-blue-100 text-blue-800 border-blue-200'
                                : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {u.roleDisplayName || u.role}
                          </span>
                        </td>

                        {/* Department & District */}
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-800 truncate max-w-[180px]" title={u.department}>
                            {u.department || 'General Administration'}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {u.district ? `District: ${u.district}` : 'State-Wide'}
                          </div>
                        </td>

                        {/* Phone */}
                        <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                          {u.phone || '—'}
                        </td>

                        {/* Account Type / PAN */}
                        <td className="px-4 py-3 text-[11px]">
                          <span className="font-semibold text-slate-700">{u.accountType}</span>
                          {u.panNumber && (
                            <div className="text-[10px] font-mono text-slate-500 uppercase">
                              PAN: {u.panNumber}
                            </div>
                          )}
                        </td>

                        {/* Status */}
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              u.status === 'Active'
                                ? 'bg-emerald-100 text-emerald-800'
                                : u.status === 'PendingVerification'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {u.status}
                          </span>
                        </td>

                        {/* Registered Date */}
                        <td className="px-4 py-3 text-[11px] text-slate-500">
                          {u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            year: 'numeric',
                          }) : '—'}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
              <span className="text-slate-500">
                Page {page} of {totalPages} ({totalCount} total records)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-3 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="px-3 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
