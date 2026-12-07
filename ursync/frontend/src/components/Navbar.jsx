import React, { useState, useRef, useEffect } from 'react' //export hooks
import { Link } from 'react-router-dom'
import { useRole, ROLES, ROLE_LABELS, ROLE_COLORS } from './RoleContext'
import { useApi } from '../api/client'
import NotificationSidebar from './NotificationSidebar'
import logoImg from '../assets/Logo.png'

export default function Navbar({ onToggleSidebar }) {
  const { user, role, logout } = useRole()
  const { apiFetch } = useApi()
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [notificationSidebarOpen, setNotificationSidebarOpen] = useState(false)
  const [unreadNotifCount, setUnreadNotifCount] = useState(0)
  const dropdownRef = useRef(null)

  // Fetch unread notifications count
  useEffect(() => {
    if (role === ROLES.PUBLIC) return
    const fetchUnread = async () => {
      try {
        const res = await apiFetch('/notifications')
        if (res?.unreadCount != null) {
          setUnreadNotifCount(res.unreadCount)
        }
      } catch (err) {
        // quiet error on background check
      }
    }
    fetchUnread()
    const interval = setInterval(fetchUnread, 20000)
    return () => clearInterval(interval)
  }, [role, apiFetch])

  // Close dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(e) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const isLoggedIn = role !== ROLES.PUBLIC

  return (
    <header className="sticky top-0 z-40 bg-tn-navy shadow-md">
      <div className="flex items-center h-16 px-4 gap-3">

        {/* Hamburger — mobile/tablet only */}
        <button
          onClick={onToggleSidebar}
          className="lg:hidden flex items-center justify-center w-9 h-9 rounded-lg
                     text-white hover:bg-white/10 transition-colors"
          aria-label="Toggle sidebar"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        {/* Logo */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex-shrink-0 w-11 h-11 rounded-full bg-white p-0.5 shadow-sm
                          flex items-center justify-center select-none">
            <img
              src={logoImg}
              alt="URSYNC Logo"
              className="w-full h-full object-contain rounded-full"
            />
          </div>
          <div className="min-w-0">
            <p className="text-white font-display font-bold text-sm leading-tight truncate">
              URSYNC
            </p>
            <p className="text-white/90 text-xs leading-tight font-medium truncate">
              e-Tender Management System
            </p>
          </div>
        </div>

        <div className="flex-1" />

        {/* Right actions */}
        <div className="flex items-center gap-2">

          {/* Phone */}
          <a
            href="tel:18004251234"
            className="hidden sm:flex items-center gap-1.5 text-white/70 hover:text-white
                       text-xs transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21L8.5 10.5a11.049 11.049 0 005 5l1.113-1.724a1 1 0 011.21-.502l4.493 1.498A1 1 0 0121 15.72V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
            </svg>
            1800-425-1234
          </a>

          {/* Department Head / Admin Notification Bell */}
          {isLoggedIn && (
            <button
              onClick={() => setNotificationSidebarOpen(true)}
              className="relative flex items-center justify-center w-8 h-8 rounded-lg text-white hover:bg-white/10 transition-colors"
              title="Conflict Alerts & Inter-Dept Notifications"
              aria-label="Open notifications sidebar"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                />
              </svg>
              {unreadNotifCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 bg-red-500 text-white rounded-full text-[9px] font-bold flex items-center justify-center border-2 border-tn-navy">
                  {unreadNotifCount > 9 ? '9+' : unreadNotifCount}
                </span>
              )}
            </button>
          )}

          {/* User Account / Login button */}
          <div className="relative" ref={dropdownRef}>
            {isLoggedIn ? (
              <button
                onClick={() => setDropdownOpen((o) => !o)}
                className="flex items-center gap-2 text-white px-3 py-1.5 rounded-lg
                           text-xs font-semibold hover:bg-white/10 transition-colors
                           border border-white/20"
              >
                <div className="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-[10px] uppercase font-bold text-white">
                  {user?.fullName ? user.fullName[0] : 'U'}
                </div>
                <span className="hidden sm:inline max-w-[120px] truncate">
                  {user?.fullName || ROLE_LABELS[role]}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${ROLE_COLORS[role]}`}>
                  {ROLE_LABELS[role]}
                </span>
                <svg className="w-3 h-3 text-white/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
            ) : (
              <Link
                to="/login"
                className="flex items-center gap-1.5 bg-[#FFF2DB] text-[#0A2240] border border-[#FFE5BF] px-3.5 py-1.5 rounded-lg
                           text-xs font-bold hover:bg-[#FFE5BF] transition-all shadow-sm"
              >
                <svg className="w-3.5 h-3.5 text-[#0A2240]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                <span>Login</span>
              </Link>
            )}

            {/* Dropdown */}
            {isLoggedIn && dropdownOpen && (
              <div className="absolute right-0 top-full mt-2 w-64 bg-white rounded-xl
                              border border-tn-border shadow-xl z-50 overflow-hidden
                              animate-fade-in">

                {/* User Info Header */}
                <div className="px-4 py-3 bg-tn-light border-b border-tn-border">
                  <p className="text-xs font-bold text-tn-navy truncate">
                    {user?.fullName || 'Authenticated User'}
                  </p>
                  {user?.email && (
                    <p className="text-[11px] text-tn-muted truncate mt-0.5">
                      {user.email}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-1.5">
                    <span className="text-[10px] text-tn-muted font-medium">Role:</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${ROLE_COLORS[role]}`}>
                      {ROLE_LABELS[role]}
                    </span>
                  </div>
                </div>

                {/* Account Actions */}
                <div className="p-1">
                  <button
                    onClick={() => {
                      setDropdownOpen(false)
                      logout()
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs
                               text-red-600 hover:bg-red-50 rounded-lg transition-colors font-semibold text-left"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                            d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                    </svg>
                    Logout
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Gold accent bar */}
      <div className="h-0.5 bg-gradient-to-r from-[#FFE5BF] via-[#FFF2DB] to-[#FFE5BF]" />

      {/* Sliding Notification Sidebar for Department Heads & Admins */}
      <NotificationSidebar
        open={notificationSidebarOpen}
        onClose={() => setNotificationSidebarOpen(false)}
      />
    </header>
  )
}