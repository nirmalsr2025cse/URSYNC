// src/pages/ApplyTenderForm.jsx
//
// This form now has THREE modes:
//
//   1. APPLY MODE (unchanged behavior) — reached via /apply-tenders/apply/:tenderCode
//      or with location.state.tenderCode. Loads a Tender, lets the bidder
//      fill it out, and Save/Next persist a draft + finally submit into
//      bidderlists (temp-applications backend, untouched).
//
//   2. EDIT MODE — reached from AppliedTenders.jsx's "Edit Tender"
//      button, via location.state = { isEdit: true, applicationId }. Loads
//      the already-submitted permanent record straight from bidderlists
//      (GET /api/applied-tenders/:applicationId) and only shows
//      Cancel + Save (no Next/submit step, since the application already
//      exists) — Save does PUT /api/applied-tenders/:applicationId.
//
//   3. VIEW MODE — reached from AppliedTenders.jsx's "View" button via
//      location.state = { isView: true, applicationId }. Loads the same
//      permanent bidderlists record but renders every field as read-only
//      and hides the Save/Next actions so the user can review the
//      submitted details.
//
// Everything else (sections, validation, ImageUploadBox, etc.) is shared
// between all modes.
//
// NOTE ON DECLARATION DATE: the "Date" field in Section 3 is always
// locked to today's local date. It is never user-editable (readOnly +
// disabled in every mode, including apply mode), it is force-set to
// today whenever a tender/draft/application loads or reloads, and it is
// force-set to today again immediately before every save/submit — so a
// stale saved value can never be displayed or persisted.

import React, { useState, useEffect, useRef } from 'react'
import { useNavigate, useLocation, useParams } from 'react-router-dom'
import { useApi } from '../api/client'

// Single source of truth for the backend base URL, shared by persistDraft
// AND the authenticated file-view fetch in ImageUploadBox.
const API_BASE = (import.meta.env?.VITE_API_BASE_URL) || 'http://localhost:5000/api'

// ── Helpers ───────────────────────────────────────────────────────────────────
function isDeadlinePassed(deadline) {
  if (!deadline) return false
  return new Date(deadline) < new Date()
}

// yyyy-mm-dd in the user's local timezone — the format <input type="date">
// requires. Using local getFullYear/Month/Date (not toISOString) avoids the
// date shifting by a day for users east/west of UTC.
function todayLocalISODate() {
  const d = new Date()
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

// PDFs can't be shown with <img>; everything else (jpeg/png) can.
function isPdf(contentType, file) {
  if (contentType) return contentType === 'application/pdf'
  if (file) return file.type === 'application/pdf'
  return false
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function Toast({ toast }) {
  if (!toast) return null
  const isError = toast.type === 'error'
  return (
    <div className={[
      'fixed top-20 right-4 z-50 px-4 py-3 rounded-xl shadow-lg text-sm font-semibold',
      'flex items-center gap-2 max-w-xs',
      isError
        ? 'bg-red-50 text-red-700 border border-red-200'
        : 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    ].join(' ')}>
      <span className={[
        'w-2 h-2 rounded-full flex-shrink-0',
        isError ? 'bg-red-500' : 'bg-emerald-500',
      ].join(' ')} />
      {toast.msg}
    </div>
  )
}

// ── Section Wrapper ───────────────────────────────────────────────────────────
function Section({ title, icon, children }) {
  return (
    <div className="bg-white border border-[#FFE5BF] rounded-2xl overflow-hidden">
      <div className="flex items-center gap-3 px-5 py-4 border-b border-[#FFE5BF] bg-[#FFFAF3]">
        <div className="w-8 h-8 rounded-lg bg-[#0A2240] flex items-center justify-center flex-shrink-0">
          {icon}
        </div>
        <h2 className="text-sm font-bold text-[#0A2240]">{title}</h2>
      </div>
      <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
        {children}
      </div>
    </div>
  )
}

// ── Field Wrapper ─────────────────────────────────────────────────────────────
function Field({ label, required, error, full, children }) {
  return (
    <div data-field-error={error ? 'true' : undefined} className={full ? 'sm:col-span-2' : ''}>
      <label className="block text-xs font-semibold text-[#0A2240] mb-1.5">
        {label}{required && <span className="text-[#F62440] ml-0.5">*</span>}
      </label>
      {children}
      {error && (
        <p className="text-[10px] text-[#F62440] mt-1 flex items-center gap-1">
          <svg className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          {error}
        </p>
      )}
    </div>
  )
}

const iconProps = {
  className: 'w-4 h-4 text-white',
  fill: 'none',
  stroke: 'currentColor',
  viewBox: '0 0 24 24',
}

// ── JPEG/PNG/PDF Upload box (supports camera capture on mobile/tablet) ───────
// (Unchanged from the apply flow — reused as-is in edit mode.)
function ImageUploadBox({ label, file, existingUrl, existingName, existingContentType, removed = false, disabled, onChange, capture = 'environment' }) {
  const inputRef = useRef(null)
  const [previewUrl, setPreviewUrl] = useState(null)
  const [fileError, setFileError] = useState('')
  const [viewLoading, setViewLoading] = useState(false)

  const [viewerOpen, setViewerOpen] = useState(false)
  const [viewerSrc, setViewerSrc] = useState(null)
  const [viewerType, setViewerType] = useState(null)
  const [viewerIsBlobUrl, setViewerIsBlobUrl] = useState(false)

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null)
      return
    }
    if (isPdf(null, file)) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  useEffect(() => {
    if (!viewerOpen) return
    function onKeyDown(e) {
      if (e.key === 'Escape') closeViewer()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewerOpen])

  useEffect(() => {
    return () => {
      if (viewerIsBlobUrl && viewerSrc) URL.revokeObjectURL(viewerSrc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const effectiveExistingUrl = removed ? null : existingUrl
  const hasStoredFile = Boolean(file || effectiveExistingUrl)
  const pdfSelected = isPdf(removed ? null : existingContentType, file)

  function handleFiles(fileList) {
    const picked = fileList && fileList[0]
    if (!picked) return

    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf']
    if (!allowed.includes(picked.type)) {
      setFileError('Only JPEG, PNG, or PDF files are allowed.')
      onChange(null)
      return
    }
    if (picked.size > 10 * 1024 * 1024) {
      setFileError('File must be under 10MB.')
      onChange(null)
      return
    }
    setFileError('')
    onChange(picked)
  }

  function handleRemove(e) {
    e.stopPropagation()
    onChange(null)
    setFileError('')
    if (inputRef.current) inputRef.current.value = ''
  }

  function closeViewer() {
    setViewerOpen(false)
    if (viewerIsBlobUrl && viewerSrc) URL.revokeObjectURL(viewerSrc)
    setViewerSrc(null)
    setViewerType(null)
    setViewerIsBlobUrl(false)
  }

  async function handleView(e) {
    e.stopPropagation()

    if (file) {
      const url = previewUrl || URL.createObjectURL(file)
      setViewerSrc(url)
      setViewerType(file.type)
      setViewerIsBlobUrl(false)
      setViewerOpen(true)
      return
    }

    if (!effectiveExistingUrl) return

    setViewLoading(true)
    setFileError('')
    try {
      const token = localStorage.getItem('token')
      const res = await fetch(`${API_BASE}${effectiveExistingUrl}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!res.ok) {
        throw new Error(res.status === 403
          ? 'You do not have access to this file.'
          : 'Could not load the file.')
      }
      const blob = await res.blob()
      const blobUrl = URL.createObjectURL(blob)
      setViewerSrc(blobUrl)
      setViewerType(existingContentType || blob.type)
      setViewerIsBlobUrl(true)
      setViewerOpen(true)
    } catch (err) {
      setFileError(err.message || 'Could not open the file.')
    } finally {
      setViewLoading(false)
    }
  }

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/jpg,image/png,application/pdf"
        capture={capture}
        disabled={disabled}
        onChange={(e) => handleFiles(e.target.files)}
        className="hidden"
      />
      <div
        onClick={() => !disabled && inputRef.current?.click()}
        className={[
          'w-full rounded-xl border transition-colors overflow-hidden',
          fileError ? 'border-[#F62440]' : 'border-[#FFE5BF]',
          disabled
            ? 'bg-[#FFF2DB] cursor-not-allowed'
            : 'bg-white cursor-pointer hover:bg-[#FFF2DB]',
        ].join(' ')}
      >
        {hasStoredFile ? (
          <div className="flex items-center gap-3 px-3 py-2">
            {!pdfSelected && previewUrl ? (
              <img src={previewUrl} alt={label} className="w-12 h-12 object-cover rounded-lg border border-[#FFE5BF] flex-shrink-0" />
            ) : !pdfSelected && !file && effectiveExistingUrl && !existingContentType?.includes('pdf') ? (
              <div className="w-12 h-12 flex-shrink-0 rounded-lg border border-[#FFE5BF] bg-[#FFF2DB] flex items-center justify-center">
                <svg className="w-5 h-5 text-[#1A4A8C]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14M4 8h.01M4 4h16a1 1 0 011 1v14a1 1 0 01-1 1H4a1 1 0 01-1-1V5a1 1 0 011-1z" />
                </svg>
              </div>
            ) : (
              <div className="w-12 h-12 flex-shrink-0 rounded-lg border border-[#FFE5BF] bg-[#FFF2DB] flex items-center justify-center">
                <svg className="w-5 h-5 text-[#1A4A8C]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
                </svg>
              </div>
            )}

            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-[#0A2240] truncate">
                {file ? file.name : (existingName || 'Previously uploaded')}
              </p>
              <p className="text-[10px] text-[#6B7A8D]">
                {file ? `${(file.size / 1024).toFixed(0)} KB — tap box to replace` : 'Saved earlier — tap box to replace'}
              </p>
            </div>

            {(file || effectiveExistingUrl) && (
              <button
                type="button"
                onClick={handleView}
                disabled={viewLoading}
                title="View uploaded file"
                className="w-7 h-7 flex-shrink-0 flex items-center justify-center rounded-full bg-[#E9F1FF] text-[#1A4A8C] hover:bg-[#d7e6ff] disabled:opacity-50"
              >
                {viewLoading ? (
                  <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                ) : (
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                          d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                          d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                  </svg>
                )}
              </button>
            )}

            {!disabled && (
              <button
                type="button"
                onClick={handleRemove}
                title="Remove"
                className="w-6 h-6 flex-shrink-0 flex items-center justify-center rounded-full bg-red-50 text-red-500 hover:bg-red-100"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 px-4 py-2.5">
            <svg className="w-4 h-4 text-[#1A4A8C] flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-8-8l4-4m0 0l4 4m-4-4v12" />
            </svg>
            <span className="text-[#6B7A8D] text-xs">
              {disabled ? 'No file uploaded' : 'Tap to upload or take a photo (JPEG, PNG, or PDF)'}
            </span>
          </div>
        )}
      </div>
      {fileError && <p className="text-[10px] text-[#F62440] mt-1">{fileError}</p>}

      {viewerOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onClick={closeViewer}
        >
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-3xl h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#FFE5BF] flex-shrink-0">
              <p className="text-sm font-semibold text-[#0A2240] truncate pr-4">
                {file ? file.name : (existingName || label)}
              </p>
              <button
                type="button"
                onClick={closeViewer}
                title="Close"
                className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-full bg-[#FFF2DB] text-[#0A2240] hover:bg-[#FFE5BF]"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-[#FFFAF3] flex items-center justify-center p-2">
              {viewerType === 'application/pdf' ? (
                <iframe src={viewerSrc} title={label} className="w-full h-full rounded-lg border-0" />
              ) : (
                <img src={viewerSrc} alt={label} className="max-w-full max-h-full object-contain rounded-lg" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── Main Form ─────────────────────────────────────────────────────────────────
export default function ApplyTenderForm() {
  const navigate   = useNavigate()
  const location   = useLocation()
  const { tenderCode: tenderCodeParam } = useParams()
  const { apiFetch } = useApi()

  // ── Mode detection ────────────────────────────────────────────────────
  // EDIT MODE: came from AppliedTenders.jsx's "Edit Tender" button.
  // VIEW MODE: came from AppliedTenders.jsx's "View" button.
  const isEditMode = Boolean(location.state?.isEdit)
  const isViewMode = Boolean(location.state?.isView)
  const applicationId = location.state?.applicationId

  // APPLY MODE: URL param is the source of truth (works on refresh/bookmark/
  // share); location.state.tenderCode is only a fast-path fallback.
  const tenderCode = tenderCodeParam
    ? decodeURIComponent(tenderCodeParam)
    : location.state?.tenderCode

  const [tender,        setTender]        = useState(null)
  const [tenderLoading,  setTenderLoading]  = useState(true)
  const [tenderError,    setTenderError]    = useState(null)

  // In edit mode the underlying tender may already be Completed — that's
  // fine, editing a submitted application isn't the same as applying to a
  // new one, so isClosed never disables edit-mode fields. In view mode we
  // also block the form completely so the user can review the record.
  const isClosed = isViewMode || (!isEditMode && tender ? isDeadlinePassed(tender.applicationDeadline) : false)

  const [saving,  setSaving]  = useState(false)
  const [leavingAction, setLeavingAction] = useState(null) // 'save' | 'discard' | null
  const [leaveModalOpen, setLeaveModalOpen] = useState(false)
  const [toast,   setToast]   = useState(null)
  const [errors,  setErrors]  = useState({})
  const [termsModal, setTermsModal] = useState(null) // { applicationId }
  const [paymentTermsAccepted, setPaymentTermsAccepted] = useState(false)

  // ── APPLY MODE: fetch the real tender from the backend by tenderCode ────
  useEffect(() => {
    if (isEditMode || isViewMode) return // edit/view modes load their own record below
    if (!tenderCode) {
      setTenderLoading(false)
      setTenderError('No tender specified.')
      return
    }
    setTenderLoading(true)
    setTenderError(null)
    Promise.all([
      apiFetch('/apply-tenders/' + encodeURIComponent(tenderCode)),
      apiFetch('/applied-tenders?tab=applied').catch(() => ({ data: [] })),
    ])
      .then(([res, appliedRes]) => {
        const t = res.data || null
        const appliedList = appliedRes?.data || []
        const alreadyApplied = t && appliedList.some(
          (a) => String(a._id) === String(t._id) || String(a.id) === String(t.tenderCode)
        )
        if (alreadyApplied) {
          navigate('/apply-tenders', { replace: true })
          return
        }
        setTender(t)
      })
      .catch((err) => setTenderError(err.message || 'Failed to load tender.'))
      .finally(() => setTenderLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenderCode, isEditMode])

  // ── EDIT MODE: fetch the permanent bidderlists record ────────────────────
  useEffect(() => {
    if (!isEditMode && !isViewMode) return
    if (!applicationId) {
      setTenderLoading(false)
      setTenderError('No application specified.')
      return
    }
    setTenderLoading(true)
    setTenderError(null)
    apiFetch('/applied-tenders/' + encodeURIComponent(applicationId))
      .then((res) => {
        const data = res.data
        if (!data) {
          setTenderError('Application not found.')
          return
        }
        setTender(data.tender || null)
        // declarationDate is always forced to today on load — never trust
        // the previously-saved value, regardless of what formData holds.
        setForm((p) => ({ ...p, ...data.formData, declarationDate: todayLocalISODate() }))
        setSavedDocuments(data.documents || [])
        setSavedSignatureUrl(data.signatureUrl || null)
        setSavedSignatureContentType(data.signatureContentType || null)
        setDraftLoaded(true)
      })
      .catch((err) => setTenderError(err.message || 'Failed to load application.'))
      .finally(() => setTenderLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId, isEditMode])

  // ── Persist the current tenderCode (APPLY MODE only) so downstream pages
  // can recover and route the user back into THIS exact form if they land
  // there without proper router state.
  useEffect(() => {
    if (!isEditMode && tenderCode) {
      sessionStorage.setItem('lastTenderCode', tenderCode)
    }
  }, [tenderCode, isEditMode])

  // ── Districts dropdown data ────────────────────────────────────────────
  const FALLBACK_TN_DISTRICTS = [
    'Ariyalur', 'Chengalpattu', 'Chennai', 'Coimbatore', 'Cuddalore',
    'Dharmapuri', 'Dindigul', 'Erode', 'Kallakurichi', 'Kanchipuram',
    'Kanyakumari', 'Karur', 'Krishnagiri', 'Madurai', 'Mayiladuthurai',
    'Nagapattinam', 'Namakkal', 'Nilgiris', 'Perambalur', 'Pudukkottai',
    'Ramanathapuram', 'Ranipet', 'Salem', 'Sivaganga', 'Tenkasi',
    'Thanjavur', 'Theni', 'Thoothukudi', 'Tiruchirappalli', 'Tirunelveli',
    'Tirupathur', 'Tiruppur', 'Tiruvallur', 'Tiruvannamalai', 'Tiruvarur',
    'Vellore', 'Viluppuram', 'Virudhunagar',
  ]
  const [districts] = useState(FALLBACK_TN_DISTRICTS)

  // ── APPLY MODE: load any previously-saved (unsubmitted) draft ───────────
  // NOTE: temp-applications are referenced by the tender's Mongo `_id`.
  const [draftLoaded, setDraftLoaded] = useState(false)
  const [savedDocuments, setSavedDocuments] = useState([]) // [{label, url, originalName, contentType}]
  const [savedSignatureUrl, setSavedSignatureUrl] = useState(null)
  const [savedSignatureContentType, setSavedSignatureContentType] = useState(null)

  useEffect(() => {
    if (isEditMode || isViewMode) return // edit/view modes use the dedicated effect above
    if (!tender?._id) return
    apiFetch('/temp-applications/' + encodeURIComponent(tender._id))
      .then((res) => {
        if (res.data) {
          // declarationDate is always forced to today on load — never
          // trust the previously-saved value, regardless of what
          // formData holds.
          setForm((p) => ({ ...p, ...res.data.formData, declarationDate: todayLocalISODate() }))
          setSavedDocuments(res.data.documents || [])
          setSavedSignatureUrl(res.data.signatureUrl || null)
          setSavedSignatureContentType(res.data.signatureContentType || null)
        }
      })
      .catch(() => {
        // No saved draft yet, or failed to load — start blank, not fatal.
      })
      .finally(() => setDraftLoaded(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tender, isEditMode])

  // ── Form state ────────────────────────────────────────────────────────────
  const [form, setForm] = useState({
    // Section 1 — Applicant
    applicantName:      '',
    fatherName:         '',
    companyName:        '',
    companyRegNo:       '',
    gstNumber:          '',
    panNumber:          '',
    email:              '',
    mobile:             '',
    alternateMobile:    '',
    userId:             '',
    address:            '',
    district:           '',
    state:              'Tamil Nadu',
    pinCode:            '',
    // Section 2 — Tender (pre-filled, read-only)
    tenderId:           '',
    tenderName:         '',
    department:         '',
    tenderCategory:     '',
    projectLocation:    '',
    projectDuration:    '',
    bidAmount:          '',
    emdAmount:          '',
    securityDeposit:    '',
    experienceYears:    '',
    prevGovtProjects:   '',
    technicalQual:      '',
    financialCapacity:  '',
    // Section 3 — Declaration
    acceptTerms:        false,
    applicantSignature: '',
    declarationDate:    '',
    remarks:            '',
  })

  // ── Uploaded files (JPEG, PNG, or PDF) ─────────────────────────────────────
  const [documentFiles, setDocumentFiles] = useState({})
  const [removedDocLabels, setRemovedDocLabels] = useState([])
  const [signatureFile, setSignatureFile] = useState(null)
  const [signatureRemoved, setSignatureRemoved] = useState(false)

  function setDocumentFile(label, file) {
    setDocumentFiles((prev) => ({ ...prev, [label]: file }))
    if (file) {
      setRemovedDocLabels((prev) => prev.filter((l) => l !== label))
      setErrors((p) => (p[`doc:${label}`] ? { ...p, [`doc:${label}`]: '' } : p))
    } else {
      setRemovedDocLabels((prev) => (prev.includes(label) ? prev : [...prev, label]))
    }
  }

  function handleSignatureChange(file) {
    setSignatureFile(file)
    if (file) {
      setSignatureRemoved(false)
      setErrors((p) => (p.digitalSignature ? { ...p, digitalSignature: '' } : p))
    } else {
      setSignatureRemoved(true)
    }
  }

  // Once the tender arrives, populate the read-only Section 2 fields (and userId if present in storage).
  useEffect(() => {
    if (!tender) return
    let storedUserId = ''
    try {
      const rawUser = localStorage.getItem('user')
      if (rawUser) {
        const parsed = JSON.parse(rawUser)
        storedUserId = parsed?._id || parsed?.id || parsed?.userId || ''
      }
    } catch {}
    setForm((p) => ({
      ...p,
      userId:           p.userId || storedUserId || '',
      tenderId:         p.tenderId || tender.id || tender.tenderCode || '',
      tenderName:       p.tenderName || tender.projectName || tender.title || '',
      department:       p.department || tender.department || '',
      tenderCategory:   p.tenderCategory || tender.category || '',
      projectLocation:  p.projectLocation || tender.location || '',
      projectDuration:  p.projectDuration || tender.projectDuration?.toString() || tender.duration || '',
      emdAmount:        p.emdAmount || tender.emdAmount || '',
      declarationDate:  todayLocalISODate(), // always today, never the saved/loaded value
    }))
  }, [tender])

  function set(key, val) {
    setForm((p) => ({ ...p, [key]: val }))
    if (errors[key]) setErrors((p) => ({ ...p, [key]: '' }))
  }

  // ── Strict Validation (All fields + 7 docs + digital signature mandatory; only Additional Documents & Remarks optional)
  const REQUIRED_DOCUMENTS = [
    'PAN Card Upload',
    'GST Certificate Upload',
    'Registration Certificate',
    'Experience Certificate',
    'Financial Statement',
    'Technical Proposal',
    'Commercial Proposal',
  ]

  function hasDocument(label) {
    if (documentFiles[label]) return true
    if (removedDocLabels.includes(label)) return false
    return savedDocuments.some((d) => d.label === label && d.url)
  }

  function hasSignatureUpload() {
    if (signatureFile) return true
    if (signatureRemoved) return false
    return Boolean(savedSignatureUrl)
  }

  function validate() {
    const e = {}
    const NAME_REGEX = /^[A-Za-z][A-Za-z .'-]{1,99}$/
    const REG_NO_REGEX = /^[A-Za-z0-9/-]{6,25}$/
    const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
    const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/
    const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const MOBILE_REGEX = /^[6-9]\d{9}$/
    const USER_ID_REGEX = /^[A-Za-z0-9._@-]{3,64}$/
    const PIN_REGEX = /^[1-9][0-9]{5}$/

    const val = (k) => (form[k] === null || form[k] === undefined ? '' : String(form[k]).trim())
    const parseAmt = (k) => {
      const cleaned = val(k).replace(/,/g, '')
      if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN
      return parseFloat(cleaned)
    }

    if (!val('applicantName')) e.applicantName = 'Applicant name is required.'
    else if (!NAME_REGEX.test(val('applicantName'))) e.applicantName = 'Enter a valid applicant name (letters, spaces, ., \', -).'

    if (!val('fatherName')) e.fatherName = 'Father name is required.'
    else if (!NAME_REGEX.test(val('fatherName'))) e.fatherName = 'Enter a valid father name (letters, spaces, ., \', -).'

    if (!val('companyName')) e.companyName = 'Company name is required.'
    else if (val('companyName').length < 2 || val('companyName').length > 150) e.companyName = 'Company name must be 2 to 150 characters.'

    const regNo = val('companyRegNo').toUpperCase()
    if (!regNo) e.companyRegNo = 'Company registration number is required.'
    else if (!REG_NO_REGEX.test(regNo)) e.companyRegNo = 'Enter 6-25 alphanumeric characters (letters, digits, -, /).'

    const gst = val('gstNumber').toUpperCase()
    if (!gst) e.gstNumber = 'GST number is required.'
    else if (!GST_REGEX.test(gst)) e.gstNumber = 'Enter a valid 15-character GSTIN (e.g. 33AABCU9603R1ZT).'

    const pan = val('panNumber').toUpperCase()
    if (!pan) e.panNumber = 'PAN number is required.'
    else if (!PAN_REGEX.test(pan)) e.panNumber = 'Enter a valid 10-character PAN (e.g. ABCDE1234F).'

    if (!val('email')) e.email = 'Email address is required.'
    else if (!EMAIL_REGEX.test(val('email'))) e.email = 'Enter a valid email address.'

    const mob = val('mobile').replace(/\s+/g, '')
    if (!mob) e.mobile = 'Mobile number is required.'
    else if (!MOBILE_REGEX.test(mob)) e.mobile = 'Enter a valid 10-digit Indian mobile number (starting 6-9).'

    const altMob = val('alternateMobile').replace(/\s+/g, '')
    if (!altMob) e.alternateMobile = 'Alternate mobile number is required.'
    else if (!MOBILE_REGEX.test(altMob)) e.alternateMobile = 'Enter a valid 10-digit alternate mobile number (starting 6-9).'
    else if (mob && altMob === mob) e.alternateMobile = 'Alternate mobile must differ from primary mobile.'

    if (!val('userId')) e.userId = 'Portal User ID is required.'
    else if (!USER_ID_REGEX.test(val('userId'))) e.userId = 'User ID must be 3-64 characters (letters, digits, ., _, @, -).'

    if (!val('address')) e.address = 'Registered office address is required.'
    else if (val('address').length < 10) e.address = 'Address must be at least 10 characters.'

    if (!val('district')) e.district = 'District is required.'

    const pin = val('pinCode').replace(/\s+/g, '')
    if (!pin) e.pinCode = 'PIN code is required.'
    else if (!PIN_REGEX.test(pin)) e.pinCode = 'Enter a valid 6-digit Indian PIN code.'

    const bid = parseAmt('bidAmount')
    if (!val('bidAmount')) e.bidAmount = 'Bid amount is required.'
    else if (Number.isNaN(bid) || bid <= 0) e.bidAmount = 'Enter a valid positive bid amount.'

    const emd = parseAmt('emdAmount')
    if (!val('emdAmount')) e.emdAmount = 'EMD amount is required.'
    else if (Number.isNaN(emd) || emd <= 0) e.emdAmount = 'Enter a valid positive EMD amount.'

    const sec = parseAmt('securityDeposit')
    if (!val('securityDeposit')) e.securityDeposit = 'Security deposit amount is required.'
    else if (Number.isNaN(sec) || sec <= 0) e.securityDeposit = 'Enter a valid positive security deposit.'

    const exp = val('experienceYears')
    if (!exp) e.experienceYears = 'Experience (years) is required.'
    else if (!/^\d+$/.test(exp) || Number(exp) < 0 || Number(exp) > 100) e.experienceYears = 'Enter whole years between 0 and 100.'

    if (!val('prevGovtProjects')) e.prevGovtProjects = 'Previous government projects detail is required.'
    else if (val('prevGovtProjects').length < 5) e.prevGovtProjects = 'Enter at least 5 characters.'

    if (!val('technicalQual')) e.technicalQual = 'Technical qualification is required.'
    else if (val('technicalQual').length < 5) e.technicalQual = 'Enter at least 5 characters.'

    if (!val('financialCapacity')) e.financialCapacity = 'Financial capacity is required.'
    else if (val('financialCapacity').length < 5) e.financialCapacity = 'Enter at least 5 characters.'

    REQUIRED_DOCUMENTS.forEach((doc) => {
      if (!hasDocument(doc)) {
        e[`doc:${doc}`] = `${doc} is required.`
      }
    })

    if (!hasSignatureUpload()) {
      e.digitalSignature = 'Digital Signature file upload is required.'
    }

    if (!val('applicantSignature')) e.applicantSignature = 'Applicant signature name is required.'
    else if (!NAME_REGEX.test(val('applicantSignature'))) e.applicantSignature = 'Enter a valid full name as signature.'

    if (!val('declarationDate')) {
      e.declarationDate = 'Declaration date is required.'
    }

    if (!isEditMode && !isViewMode && !form.acceptTerms) {
      e.acceptTerms = 'You must accept the terms and conditions.'
    }
    return e
  }

  // ── All mandatory fields + formats + uploads valid? (for enabling Next button, apply mode only)
  const validationErrors = validate()
  const isFormComplete = Object.keys(validationErrors).length === 0

  function showToast(msg, type = 'success') {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 3000)
  }

  // ── APPLY MODE: persist the current draft (text fields + any newly-picked
  // files). Uses a raw fetch (not apiFetch) because apiFetch always sets
  // Content-Type: application/json, which breaks multipart/form-data.
  //
  // declarationDate is re-stamped to today right before the payload is
  // built, so a save always records the current date even if the tab was
  // left open across a day boundary.
  async function persistDraft(applicationStatus = 'Pending') {
    const token = localStorage.getItem('token')
    const idForDraft = tender._id
    const payloadForm = { ...form, declarationDate: todayLocalISODate() }

    const body = new FormData()
    body.append('formData', JSON.stringify(payloadForm))
    body.append('applicationStatus', applicationStatus)
    if (removedDocLabels.length) {
      body.append('removedDocLabels', JSON.stringify(removedDocLabels))
    }
    if (signatureRemoved) {
      body.append('signatureRemoved', 'true')
    }
    Object.entries(documentFiles).forEach(([label, file]) => {
      if (file) body.append(label, file)
    })
    if (signatureFile) body.append('signature', signatureFile)

    const res = await fetch(
      `${API_BASE}/temp-applications/${encodeURIComponent(idForDraft)}`,
      {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body,
      }
    )

    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.message || `Save failed: ${res.status}`)
    }
    return res.json()
  }

  // ── APPLY MODE: validate draft on backend (kept Pending until ₹500 paid)
  async function submitDraft() {
    const token = localStorage.getItem('token')
    const res = await fetch(
      `${API_BASE}/temp-applications/${encodeURIComponent(tender._id)}/submit`,
      {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    )
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.message || `Submit failed: ${res.status}`)
    }
    return res.json()
  }

  // ── EDIT MODE: save changes back onto the existing permanent record ─────
  // PUT /api/applied-tenders/:applicationId — same multipart convention as
  // persistDraft() above (formData JSON + one field per replaced document +
  // optional signature), so ImageUploadBox needs no changes to work here.
  //
  // declarationDate is re-stamped to today right before the payload is
  // built, same as persistDraft().
  async function persistAppliedEdit() {
    const token = localStorage.getItem('token')
    const payloadForm = { ...form, declarationDate: todayLocalISODate() }

    const body = new FormData()
    body.append('formData', JSON.stringify(payloadForm))
    Object.entries(documentFiles).forEach(([label, file]) => {
      if (file) body.append(label, file)
    })
    if (signatureFile) body.append('signature', signatureFile)

    const res = await fetch(
      `${API_BASE}/applied-tenders/${encodeURIComponent(applicationId)}`,
      {
        method: 'PUT',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body,
      }
    )

    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err.message || `Save failed: ${res.status}`)
    }
    return res.json()
  }

  // ── Save (both modes — Apply mode saves as Pending even partially so user can resume)
  async function handleSave() {
    if (isEditMode) {
      const e = validate()
      if (Object.keys(e).length) {
        setErrors(e)
        showToast('Please fill and validate all mandatory fields.', 'error')
        return
      }
    }
    setSaving(true)
    try {
      if (isEditMode) {
        await persistAppliedEdit()
        showToast('Application updated successfully!')
        setTimeout(() => navigate(cancelPath, { replace: true }), 1000)
      } else {
        await persistDraft('Pending')
        showToast('Entered details saved as Pending!')

        if (tender?._id) {
          apiFetch('/temp-applications/' + encodeURIComponent(tender._id))
            .then((res) => {
              if (res.data) {
                setSavedDocuments(res.data.documents || [])
                setSavedSignatureUrl(res.data.signatureUrl || null)
                setSavedSignatureContentType(res.data.signatureContentType || null)
                setDocumentFiles({})
                setRemovedDocLabels([])
                setSignatureFile(null)
                setSignatureRemoved(false)
              }
            })
            .catch(() => {})
        }
      }
      setForm((p) => ({ ...p, declarationDate: todayLocalISODate() }))
    } catch (err) {
      showToast(err.message || 'Failed to save application.', 'error')
    } finally {
      setSaving(false)
    }
  }

  // ── Next (APPLY MODE only) → validate all mandatory fields & uploads, save Pending draft,
  // then show Terms & Conditions + ₹500 Fee modal. (Moved to Applied ONLY after payment!)
  async function handleNext() {
    const e = validate()
    if (Object.keys(e).length) {
      setErrors(e)
      showToast('Please fill and validate all highlighted fields and required documents below.', 'error')
      requestAnimationFrame(() => {
        const firstErr = document.querySelector('[data-field-error="true"]')
        if (firstErr) firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
      return
    }
    setSaving(true)
    try {
      await persistDraft('Pending')
      const submitRes = await submitDraft()
      sessionStorage.removeItem('lastTenderCode')
      setPaymentTermsAccepted(false)
      setTermsModal({
        applicationId: submitRes?.data?.applicationId || null,
      })
      showToast('Details validated! Review terms to pay ₹500 and apply.')
    } catch (err) {
      showToast(err.message || 'Failed to prepare application for payment.', 'error')
    } finally {
      setSaving(false)
    }
  }

  function handleProceedToPayment() {
    if (!paymentTermsAccepted || !tender?._id) return
    setTermsModal(null)
    navigate('/apply-tenders/payment/' + encodeURIComponent(tender._id), {
      state: {
        fromPath: '/apply-tenders',
        tenderCode: tender.tenderCode || tender.id,
        applicationId: termsModal?.applicationId || null,
      },
    })
  }

  async function handlePayLater() {
    if (tender?._id) {
      try {
        await apiFetch('/temp-applications/' + encodeURIComponent(tender._id) + '/pay-later', {
          method: 'POST',
        })
      } catch {
        // draft is already saved as Pending
      }
    }
    setTermsModal(null)
    navigate('/apply-tenders', { replace: true })
  }

  function handleCancelOrBack() {
    if (isEditMode || isViewMode || isClosed) {
      navigate(cancelPath)
      return
    }
    setLeaveModalOpen(true)
  }

  async function handleLeaveSaveDetails() {
    if (!tender?._id || leavingAction) return
    setLeavingAction('save')
    try {
      await persistDraft('Pending')
      setLeaveModalOpen(false)
      navigate(cancelPath, { replace: true })
    } catch (err) {
      showToast(err.message || 'Could not save entered details.', 'error')
    } finally {
      setLeavingAction(null)
    }
  }

  async function handleLeaveDiscard() {
    if (!tender?._id || leavingAction) return
    setLeavingAction('discard')
    try {
      await apiFetch('/temp-applications/' + encodeURIComponent(tender._id), {
        method: 'DELETE',
      })
      sessionStorage.removeItem('lastTenderCode')
      setLeaveModalOpen(false)
      navigate(cancelPath, { replace: true })
    } catch (err) {
      showToast(err.message || 'Could not discard details.', 'error')
    } finally {
      setLeavingAction(null)
    }
  }

  // Where Cancel goes back to — the page the user came from in edit mode,
  // or the Apply Tenders list otherwise.
  const cancelPath = location.state?.fromPath || (isEditMode || isViewMode ? '/applied-tenders' : '/apply-tenders')
  const backButtonPath = cancelPath

  // ── Input class ───────────────────────────────────────────────────────────
  function inputCls(errKey, readOnly = false) {
    const isReadOnly = readOnly || isClosed
    return [
      'w-full px-4 py-2.5 text-sm rounded-xl border transition-all',
      isReadOnly
        ? 'bg-[#FFF2DB] text-[#6B7A8D] border-[#FFE5BF] cursor-not-allowed select-none'
        : errors[errKey]
          ? 'border-[#F62440] bg-white text-[#0A2240] focus:outline-none focus:ring-2 focus:ring-[#F62440]/30'
          : 'border-[#FFE5BF] bg-white text-[#0A2240] placeholder-[#6B7A8D] focus:outline-none focus:ring-2 focus:ring-[#1A4A8C]/30 focus:border-[#1A4A8C]',
    ].join(' ')
  }

  // ── Loading state ─────────────────────────────────────────────────────────
  if (tenderLoading) {
    return (
      <div className="p-6 flex flex-col items-center justify-center min-h-[60vh] text-center">
        <div className="w-10 h-10 border-4 border-[#FFE5BF] border-t-[#1A4A8C] rounded-full animate-spin mb-4" />
        <p className="text-sm text-[#6B7A8D]">
          {isEditMode || isViewMode ? 'Loading application…' : 'Loading tender details…'}
        </p>
      </div>
    )
  }

  // ── Error / not found state ──────────────────────────────────────────────
  if (tenderError || (!isEditMode && !isViewMode && !tender)) {
    return (
      <div className="p-6 flex flex-col items-center justify-center min-h-[60vh] text-center">
        <p className="font-bold text-[#0A2240] mb-2 text-lg">
          {isEditMode || isViewMode ? 'Application not found.' : 'Tender not found.'}
        </p>
        <p className="text-sm text-[#6B7A8D] mb-4">
          {tenderError || 'The tender you are looking for does not exist.'}
        </p>
        <button
          onClick={() => navigate('/apply-tenders')}
          className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-[#0A2240] text-white hover:bg-[#1A4A8C] transition-colors"
        >
          Back to Apply Tenders
        </button>
      </div>
    )
  }

  return (
    <div className="p-4 lg:p-6 space-y-5">
      <Toast toast={toast} />

      {/* ── Page Header ────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#FFE5BF]">
        <div className="flex items-center gap-3">
          <button
            onClick={handleCancelOrBack}
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#FFE5BF] bg-white text-[#6B7A8D] hover:bg-[#FFF2DB] transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <div>
            <h1 className="text-xl font-display font-bold text-tn-navy">
              {isViewMode ? 'View Application' : isEditMode ? 'Edit Application' : 'Apply Tender'}
            </h1>
            <p className="text-sm text-tn-muted mt-0.5 line-clamp-1">
              {tender?.projectName || tender?.title}
            </p>
          </div>
        </div>

        {/* Status pills */}
        <div className="flex items-center gap-2 flex-wrap">
          {(isEditMode || isViewMode) && (
            <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#E9F1FF] text-[#1A4A8C] border border-[#FFE5BF]">
              Application ID: {applicationId}
            </span>
          )}
          {!isEditMode && !isViewMode && isClosed && (
            <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-gray-100 text-gray-500 border border-gray-200">
              Application Closed
            </span>
          )}
          {!isEditMode && !isViewMode && !isClosed && tender?.applicationDeadline && (
            <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-[#FFF2DB] text-[#0A2240] border border-[#FFE5BF]">
              Deadline: {new Date(tender.applicationDeadline).toLocaleDateString('en-IN', {
                day: '2-digit', month: 'short', year: 'numeric',
              })}
            </span>
          )}
        </div>
      </div>

      {/* ── Closed warning (apply mode only) ───────────────────────────── */}
      {!isEditMode && !isViewMode && isClosed && (
        <div className="flex items-start gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
          <svg className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          <div>
            <p className="text-sm font-bold text-red-700">Application period has expired.</p>
            <p className="text-xs text-red-600 mt-0.5">This application can no longer be modified.</p>
          </div>
        </div>
      )}

      {/* ── Section 1: Applicant Information ──────────────────────────── */}
      <Section title="Applicant Information" icon={
        <svg {...iconProps}>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
        </svg>
      }>
        <Field label="Applicant Name" required error={errors.applicantName}>
          <input value={form.applicantName} onChange={(e) => set('applicantName', e.target.value)}
                 readOnly={isClosed} placeholder="Full name"
                 className={inputCls('applicantName')} />
        </Field>
        <Field label="Father Name" required error={errors.fatherName}>
          <input value={form.fatherName} onChange={(e) => set('fatherName', e.target.value)}
                 readOnly={isClosed} placeholder="Father's full name"
                 className={inputCls('fatherName')} />
        </Field>
        <Field label="Company Name" required error={errors.companyName}>
          <input value={form.companyName} onChange={(e) => set('companyName', e.target.value)}
                 readOnly={isClosed} placeholder="Registered company name"
                 className={inputCls('companyName')} />
        </Field>
        <Field label="Company Registration No." required error={errors.companyRegNo}>
          <input value={form.companyRegNo} onChange={(e) => set('companyRegNo', e.target.value.toUpperCase())}
                 readOnly={isClosed} placeholder="e.g. U12345TN2020PTC123456"
                 className={inputCls('companyRegNo')} />
        </Field>
        <Field label="GST Number" required error={errors.gstNumber}>
          <input value={form.gstNumber} onChange={(e) => set('gstNumber', e.target.value.toUpperCase())}
                 maxLength={15} readOnly={isClosed} placeholder="e.g. 33AABCU9603R1ZT"
                 className={inputCls('gstNumber')} />
        </Field>
        <Field label="PAN Number" required error={errors.panNumber}>
          <input value={form.panNumber} onChange={(e) => set('panNumber', e.target.value.toUpperCase())}
                 maxLength={10} readOnly={isClosed} placeholder="e.g. ABCDE1234F"
                 className={inputCls('panNumber')} />
        </Field>
        <Field label="Email" required error={errors.email}>
          <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)}
                 readOnly={isClosed} placeholder="company@email.com"
                 className={inputCls('email')} />
        </Field>
        <Field label="Mobile Number" required error={errors.mobile}>
          <input value={form.mobile} onChange={(e) => set('mobile', e.target.value)}
                 maxLength={10} readOnly={isClosed} placeholder="10-digit mobile number"
                 className={inputCls('mobile')} />
        </Field>
        <Field label="Alternate Mobile" required error={errors.alternateMobile}>
          <input value={form.alternateMobile} onChange={(e) => set('alternateMobile', e.target.value)}
                 maxLength={10} readOnly={isClosed} placeholder="Different 10-digit mobile number"
                 className={inputCls('alternateMobile')} />
        </Field>
        <Field label="User ID" required error={errors.userId}>
          <input value={form.userId} onChange={(e) => set('userId', e.target.value)}
                 readOnly={isClosed} placeholder="Portal user ID"
                 className={inputCls('userId')} />
        </Field>
        <Field label="Address" required error={errors.address} full>
          <textarea value={form.address} onChange={(e) => set('address', e.target.value)}
                    readOnly={isClosed} rows={3}
                    placeholder="Registered office address"
                    className={inputCls('address') + ' resize-none'} />
        </Field>
        <Field label="District" required error={errors.district}>
          <select
            value={form.district}
            onChange={(e) => set('district', e.target.value)}
            disabled={isClosed}
            className={inputCls('district') + (isClosed ? '' : ' cursor-pointer')}
          >
            <option value="">Select district</option>
            {districts.map((d) => (
              <option key={d._id || d} value={d.name || d}>{d.name || d}</option>
            ))}
          </select>
        </Field>
        <Field label="State">
          <input value={form.state} readOnly className={inputCls('', true)} />
        </Field>
        <Field label="PIN Code" required error={errors.pinCode}>
          <input value={form.pinCode} onChange={(e) => set('pinCode', e.target.value)}
                 readOnly={isClosed} placeholder="6-digit PIN code"
                 className={inputCls('pinCode')} />
        </Field>
      </Section>

      {/* ── Section 2: Tender Details ──────────────────────────────────── */}
      <Section title="Tender Details" icon={
        <svg {...iconProps}>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
        </svg>
      }>
        <Field label="Tender ID">
          <input value={form.tenderId} readOnly className={inputCls('', true)} />
        </Field>
        <Field label="Tender Name">
          <input value={form.tenderName} readOnly className={inputCls('', true)} />
        </Field>
        <Field label="Department">
          <input value={form.department} readOnly className={inputCls('', true)} />
        </Field>
        <Field label="Tender Category">
          <input value={form.tenderCategory} readOnly className={inputCls('', true)} />
        </Field>
        <Field label="Project Location">
          <input value={form.projectLocation} readOnly className={inputCls('', true)} />
        </Field>
        <Field label="Project Duration (Days)">
          <input value={form.projectDuration} readOnly className={inputCls('', true)} />
        </Field>
        <Field label="Bid Amount (₹)" required error={errors.bidAmount}>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#0A2240]">₹</span>
            <input value={form.bidAmount} onChange={(e) => set('bidAmount', e.target.value)}
                   readOnly={isClosed} placeholder="e.g. 4,50,00,000"
                   className={inputCls('bidAmount') + ' pl-8'} />
          </div>
        </Field>
        <Field label="EMD Amount (₹)" required error={errors.emdAmount}>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#0A2240]">₹</span>
            <input value={form.emdAmount} onChange={(e) => set('emdAmount', e.target.value)}
                   readOnly={isClosed} placeholder="Earnest money deposit"
                   className={inputCls('emdAmount') + ' pl-8'} />
          </div>
        </Field>
        <Field label="Security Deposit (₹)" required error={errors.securityDeposit}>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-[#0A2240]">₹</span>
            <input value={form.securityDeposit} onChange={(e) => set('securityDeposit', e.target.value)}
                   readOnly={isClosed} placeholder="Security deposit amount"
                   className={inputCls('securityDeposit') + ' pl-8'} />
          </div>
        </Field>
        <Field label="Experience (Years)" required error={errors.experienceYears}>
          <input type="number" min={0} max={100} value={form.experienceYears}
                 onChange={(e) => set('experienceYears', e.target.value)}
                 readOnly={isClosed} placeholder="Years of relevant experience"
                 className={inputCls('experienceYears')} />
        </Field>
        <Field label="Previous Govt Projects" required error={errors.prevGovtProjects} full>
          <textarea value={form.prevGovtProjects} onChange={(e) => set('prevGovtProjects', e.target.value)}
                    readOnly={isClosed} rows={3}
                    placeholder="List previous government projects with values..."
                    className={inputCls('prevGovtProjects') + ' resize-none'} />
        </Field>
        <Field label="Technical Qualification" required error={errors.technicalQual} full>
          <textarea value={form.technicalQual} onChange={(e) => set('technicalQual', e.target.value)}
                    readOnly={isClosed} rows={3}
                    placeholder="Describe technical qualifications and certifications..."
                    className={inputCls('technicalQual') + ' resize-none'} />
        </Field>
        <Field label="Financial Capacity" required error={errors.financialCapacity} full>
          <textarea value={form.financialCapacity} onChange={(e) => set('financialCapacity', e.target.value)}
                    readOnly={isClosed} rows={3}
                    placeholder="Describe financial capacity and turnover..."
                    className={inputCls('financialCapacity') + ' resize-none'} />
        </Field>
      </Section>

      {/* ── Section 3: Documents ───────────────────────────────────────── */}
      <Section title="Documents" icon={
        <svg {...iconProps}>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
        </svg>
      }>
        {[
          'PAN Card Upload',
          'GST Certificate Upload',
          'Registration Certificate',
          'Experience Certificate',
          'Financial Statement',
          'Technical Proposal',
          'Commercial Proposal',
          'Additional Documents',
        ].map((doc) => {
          const saved = savedDocuments.find((d) => d.label === doc)
          const isOptional = doc === 'Additional Documents'
          return (
            <Field
              key={doc}
              label={isOptional ? `${doc} (Optional)` : doc}
              required={!isOptional}
              error={errors[`doc:${doc}`]}
            >
              <ImageUploadBox
                label={doc}
                file={documentFiles[doc] || null}
                existingUrl={saved?.url}
                existingName={saved?.originalName}
                existingContentType={saved?.contentType}
                removed={removedDocLabels.includes(doc)}
                onChange={(file) => setDocumentFile(doc, file)}
                disabled={isClosed}
              />
            </Field>
          )
        })}
      </Section>

      {/* ── Section 4: Declaration ─────────────────────────────────────── */}
      <Section title="Declaration" icon={
        <svg {...iconProps}>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      }>
        {/* Terms checkbox only re-shown in apply mode — already accepted at
            original submission time, so edit and view modes skip re-asking. */}
        {!isEditMode && !isViewMode && (
          <Field label="Accept Terms & Conditions" required error={errors.acceptTerms} full>
            <label className={['flex items-start gap-3', isClosed ? 'cursor-not-allowed' : 'cursor-pointer'].join(' ')}>
              <input
                type="checkbox"
                checked={form.acceptTerms}
                onChange={(e) => !isClosed && set('acceptTerms', e.target.checked)}
                disabled={isClosed}
                className="mt-0.5 w-4 h-4 accent-[#0A2240]"
              />
              <span className="text-xs text-[#6B7A8D] leading-relaxed">
                I hereby declare that all information provided is true and correct to the best of my knowledge.
                I accept all terms and conditions of this tender application and agree to abide by the rules.
              </span>
            </label>
          </Field>
        )}
        <Field label="Digital Signature" required error={errors.digitalSignature}>
          <ImageUploadBox
            label="Digital Signature"
            file={signatureFile}
            existingUrl={savedSignatureUrl}
            existingContentType={savedSignatureContentType}
            removed={signatureRemoved}
            onChange={handleSignatureChange}
            disabled={isClosed}
            capture="user"
          />
        </Field>
        <Field label="Applicant Signature" required error={errors.applicantSignature}>
          <input value={form.applicantSignature} onChange={(e) => set('applicantSignature', e.target.value)}
                 readOnly={isClosed} placeholder="Full name as signature"
                 className={inputCls('applicantSignature')} />
        </Field>
        {/*
          Date is always locked to today: readOnly + disabled in every
          mode (apply, edit, view), regardless of isClosed. The value
          itself is force-set to today's date whenever the tender/draft
          loads and again immediately before every save, so it can never
          display or persist a stale date.
        */}
        <Field label="Date" required error={errors.declarationDate}>
          <input
            type="date"
            value={form.declarationDate}
            readOnly
            disabled
            className={inputCls('declarationDate', true)}
          />
        </Field>
        <Field label="Remarks (Optional)" full>
          <textarea value={form.remarks} onChange={(e) => set('remarks', e.target.value)}
                    readOnly={isClosed} rows={3}
                    placeholder="Any additional remarks or notes..."
                    className={inputCls('') + ' resize-none'} />
        </Field>
      </Section>

      {/* ── Sticky Bottom Action Bar ───────────────────────────────────── */}
      <div className="mt-8 bg-white border border-[#FFE5BF] rounded-2xl shadow-sm px-4 py-3 lg:px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">

          {/* Left — form completion hint (apply mode only — edit/view modes
              have no gated "Next" step to hint about) */}
          <div className="flex items-center gap-2">
            {!isEditMode && !isViewMode && !isFormComplete && !isClosed && (
              <p className="text-xs text-[#6B7A8D]">
                Click <span className="font-semibold text-[#F62440]">Next</span> after filling all mandatory fields and uploads.
              </p>
            )}
            {!isEditMode && !isViewMode && isFormComplete && !isClosed && (
              <p className="text-xs text-emerald-600 font-medium flex items-center gap-1">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
                All mandatory fields validated. Ready to proceed.
              </p>
            )}
            {isEditMode && (
              <p className="text-xs text-[#6B7A8D]">
                Editing a submitted application. Save your changes below.
              </p>
            )}
            {isViewMode && (
              <p className="text-xs text-[#6B7A8D]">
                Viewing the submitted application details in read-only mode.
              </p>
            )}
          </div>

          {/* Right — action buttons: EDIT MODE shows Cancel + Save only */}
          <div className="flex items-center gap-2 w-auto">

            {/* Cancel */}
            <button
              type="button"
              onClick={handleCancelOrBack}
              className="px-5 py-2 rounded-xl text-sm font-semibold border border-[#FFE5BF] text-[#0A2240] bg-white hover:bg-[#FFF2DB] transition-colors"
            >
              Cancel
            </button>

            {/* Save — hidden in view mode. */}
            {!isViewMode && (
              <button
                onClick={handleSave}
                disabled={isClosed || saving}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-2 px-8 py-2.5 rounded-xl text-sm font-semibold bg-[#1A4A8C] text-white hover:bg-[#0A2240] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {saving ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    Saving...
                  </>
                ) : 'Save'}
              </button>
            )}

            {/* Next → enabled whenever form is open & not saving; validates on click and shows inline errors below each field */}
            {!isEditMode && !isViewMode && (
              <button
                type="button"
                onClick={handleNext}
                disabled={isClosed || saving}
                title={isClosed ? 'Application window is closed' : 'Validate & proceed to payment'}
                className={[
                  'btn-danger flex-1 sm:flex-initial flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-sm font-semibold transition-all',
                  isClosed
                    ? 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed opacity-60'
                    : 'bg-[#F62440] text-white hover:bg-red-600 disabled:opacity-50',
                ].join(' ')}
              >
                {saving ? (
                  <>
                    <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                    </svg>
                    Processing...
                  </>
                ) : (
                  <>
                    Next
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── Terms & Conditions + ₹500 Registration Fee Modal ───────────── */}
      {termsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg border border-[#FFE5BF] overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 bg-[#0A2240] text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center flex-shrink-0">
                  <svg className="w-4 h-4 text-[#FFE5BF]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                          d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-sm font-bold leading-tight">Complete ₹500 Registration Fee to Apply</h3>
                  <p className="text-[11px] text-white/75">Review Terms &amp; Conditions to pay via Razorpay or save as Pending</p>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-4">
              {/* Summary Card */}
              <div className="bg-[#FFFAF3] border border-[#FFE5BF] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-[#6B7A8D] uppercase tracking-wider">
                    {tender?.tenderCode || tender?.id}
                  </p>
                  <p className="text-sm font-bold text-[#0A2240] truncate">
                    {tender?.projectName || tender?.title}
                  </p>
                  {termsModal.applicationId && (
                    <p className="text-[11px] text-[#1A4A8C] font-mono mt-0.5">
                      Application ID: {termsModal.applicationId}
                    </p>
                  )}
                </div>
                <div className="text-left sm:text-right flex-shrink-0 bg-white border border-[#FFE5BF] rounded-xl px-3.5 py-2">
                  <p className="text-[10px] font-semibold text-[#6B7A8D] uppercase">Application Fee</p>
                  <p className="text-lg font-extrabold text-[#0A2240]">₹500</p>
                </div>
              </div>

              {/* Terms & Conditions Box */}
              <div className="border border-[#FFE5BF] rounded-xl bg-slate-50/70 p-4 max-h-48 overflow-y-auto space-y-2 text-xs text-[#0A2240] leading-relaxed">
                <p className="font-bold text-[#0A2240]">Terms &amp; Conditions for Tender Registration Payment</p>
                <ol className="list-decimal pl-4 space-y-1.5 text-[11.5px] text-slate-700">
                  <li>
                    <strong>Applied Only After Payment:</strong> Your tender details for <span className="font-mono font-semibold">{tender?.tenderCode || tender?.id}</span> are currently held as <strong>Pending</strong>. Your application becomes officially <strong>Applied</strong> only after the ₹500 fee payment succeeds.
                  </li>
                  <li>
                    <strong>Pay Later Option:</strong> Clicking <strong>Pay Later</strong> stores your entered details and keeps the tender visible under <strong>Open Tenders</strong> with <strong>Pending</strong> status until you finish payment (before the deadline).
                  </li>
                  <li>
                    <strong>Fixed Fee (₹500):</strong> A mandatory, non-refundable Tender Application &amp; Processing Fee of <strong>₹500.00 (INR)</strong> is required to complete submission.
                  </li>
                  <li>
                    <strong>Secure Gateway Processing:</strong> Payments are processed exclusively via Razorpay Checkout (UPI / QR / Cards / NetBanking) with HMAC-SHA256 verification and webhook reconciliation.
                  </li>
                  <li>
                    <strong>Post-Payment Redirection &amp; Email Confirmation:</strong> Upon successful payment verification, a confirmation email will be sent to your entered email address, and you will be redirected cleanly to Apply Tenders with browser history cleared.
                  </li>
                </ol>
              </div>

              {/* Acceptance Checkbox */}
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-[#FFE5BF] bg-[#FFF2DB]/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={paymentTermsAccepted}
                  onChange={(e) => setPaymentTermsAccepted(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#0A2240] flex-shrink-0"
                />
                <span className="text-xs font-medium text-[#0A2240] leading-snug">
                  I have read and accept the Payment Terms &amp; Conditions and agree to pay the <strong>₹500</strong> tender application fee via Razorpay.
                </span>
              </label>

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#FFE5BF]">
                <button
                  type="button"
                  onClick={handlePayLater}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold border border-[#FFE5BF] text-[#0A2240] bg-white hover:bg-[#FFF2DB] transition-colors"
                >
                  Pay Later
                </button>
                <button
                  type="button"
                  onClick={handleProceedToPayment}
                  disabled={!paymentTermsAccepted}
                  className="flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-xs font-bold bg-[#1A4A8C] text-white hover:bg-[#0A2240] transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-sm"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                          d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  Pay ₹500
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Leave / Cancel Confirmation Modal: Save Details vs Don't Save ── */}
      {leaveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md border border-[#FFE5BF] overflow-hidden">
            <div className="px-6 py-4 bg-[#0A2240] text-white">
              <h3 className="text-sm font-bold">Leave Tender Application Form?</h3>
              <p className="text-[11px] text-white/75 mt-0.5">
                Choose whether to keep your entered details as Pending or discard them.
              </p>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-xs text-[#6B7A8D] leading-relaxed">
                If you choose <strong className="text-[#0A2240]">Save Details</strong>, this tender will stay in your{' '}
                <strong className="text-[#0A2240]">Open</strong> list with <strong className="text-amber-700">Pending</strong>{' '}
                status and prefill your details next time. Selecting <strong className="text-[#F62440]">Don&apos;t Save</strong>{' '}
                clears all saved progress and leaves the form blank like other open tenders.
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#FFE5BF]">
                <button
                  type="button"
                  onClick={() => setLeaveModalOpen(false)}
                  disabled={Boolean(leavingAction)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-[#FFE5BF] text-[#0A2240] bg-white hover:bg-[#FFF2DB] transition-colors disabled:opacity-50"
                >
                  Continue Editing
                </button>
                <button
                  type="button"
                  onClick={handleLeaveDiscard}
                  disabled={Boolean(leavingAction)}
                  className="btn-danger px-4 py-2 rounded-xl text-xs font-semibold bg-[#F62440] text-white hover:bg-red-600 transition-colors disabled:opacity-50"
                >
                  {leavingAction === 'discard' ? 'Discarding...' : "Don't Save"}
                </button>
                <button
                  type="button"
                  onClick={handleLeaveSaveDetails}
                  disabled={Boolean(leavingAction)}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-[#1A4A8C] text-white hover:bg-[#0A2240] transition-colors disabled:opacity-50"
                >
                  {leavingAction === 'save' ? 'Saving...' : 'Save Details'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}