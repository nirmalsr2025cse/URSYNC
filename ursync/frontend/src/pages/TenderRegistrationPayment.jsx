// src/pages/TenderRegistrationPayment.jsx
//
// Razorpay Test / Live Standard Checkout payment page for the fixed ₹500
// Tender Application & Processing Fee.
// Flow:
//   1. GET  /api/payments/application/:appId -> validates eligibility + unpaid state
//   2. POST /api/payments/order/:appId       -> creates/reuses server-enforced ₹500 Razorpay Order
//   3. Opens Razorpay Standard Checkout modal (checkout.razorpay.com/v1/checkout.js)
//   4. POST /api/payments/verify/:appId      -> HMAC-SHA256 signature + Razorpay payments.fetch check
//   5. Redirects to /apply-tenders with replace:true + clears/locks browser history

import React, { useState, useEffect, useCallback } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useApi } from '../api/client'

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
      <div className="p-5">{children}</div>
    </div>
  )
}

const iconProps = {
  className: 'w-4 h-4 text-white',
  fill: 'none',
  stroke: 'currentColor',
  viewBox: '0 0 24 24',
}

const ACCEPTED_METHODS = [
  'UPI (GPay, PhonePe, Paytm, BHIM)',
  'Credit / Debit Cards',
  'NetBanking (All Major Banks)',
  'Wallets',
]

const SUCCESS_REDIRECT_SECONDS = 6

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true)
      return
    }
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]')
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), { once: true })
      existing.addEventListener('error', () => resolve(false), { once: true })
      setTimeout(() => resolve(Boolean(window.Razorpay)), 2500)
      return
    }
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

export default function TenderRegistrationPayment() {
  const navigate = useNavigate()
  const { appId: appIdParam } = useParams()
  const { apiFetch } = useApi()

  const appId = appIdParam ? decodeURIComponent(appIdParam) : null

  // 'loading' | 'blocked' | 'ready' | 'paid'
  const [pageState, setPageState] = useState('loading')
  const [blockReason, setBlockReason] = useState('')
  const [incompleteTenderCode, setIncompleteTenderCode] = useState(null)
  const [appInfo, setAppInfo] = useState(null)

  const [activeOrderId, setActiveOrderId] = useState(null)

  const [paying, setPaying] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [checkingStatus, setCheckingStatus] = useState(false)
  const [paymentResult, setPaymentResult] = useState(null) // { paymentId, orderId, method }
  const [errorMsg, setErrorMsg] = useState('')

  const [leaveModalOpen, setLeaveModalOpen] = useState(false)
  const [leavingAction, setLeavingAction] = useState(null) // 'save' | 'discard' | null
  const [redirectSecondsLeft, setRedirectSecondsLeft] = useState(SUCCESS_REDIRECT_SECONDS)
  const [copiedId, setCopiedId] = useState(false)

  const [toast, setToast] = useState(null)
  function showToast(msg, type = 'success') {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 3500)
  }

  // Redirect to Apply Tenders (or optional target) and lock browser history so user cannot go back to payment/form pages
  const completeAndClearHistory = useCallback((result, targetPath = '/apply-tenders') => {
    const guardPayload = {
      paymentCompleted: true,
      paymentId: result?.paymentId || null,
      orderId: result?.orderId || null,
      tenderCode: appInfo?.tenderCode || null,
      amount: 500,
      completedAt: Date.now(),
    }
    try {
      sessionStorage.removeItem('lastTenderCode')
      sessionStorage.setItem('ursync_post_payment_guard', JSON.stringify(guardPayload))
      window.history.replaceState({ postPaymentLocked: true }, '', targetPath)
    } catch {
      // ignore storage errors
    }
    navigate(targetPath, {
      replace: true,
      state: guardPayload,
    })
  }, [navigate, appInfo?.tenderCode])

  const loadSummary = useCallback(() => {
    if (!appId) {
      setBlockReason('No tender application specified.')
      setPageState('blocked')
      return
    }
    setPageState('loading')
    setIncompleteTenderCode(null)
    apiFetch('/payments/application/' + encodeURIComponent(appId))
      .then((res) => {
        setAppInfo(res.data)
        setPageState('ready')
      })
      .catch((err) => {
        if (err.status === 409 && /already been paid/i.test(err.message || '')) {
          try {
            window.history.replaceState({ postPaymentLocked: true }, '', '/apply-tenders')
          } catch {}
          navigate('/apply-tenders', { replace: true })
          return
        }
        if (err.data?.incompleteApplication && err.data?.tenderCode) {
          setIncompleteTenderCode(err.data.tenderCode)
        }
        setBlockReason(err.message || 'This application payment page cannot be accessed.')
        setPageState('blocked')
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId])

  useEffect(() => {
    loadSummary()
  }, [loadSummary])

  async function handleSaveAndLeave() {
    if (!appId || leavingAction) return
    setLeavingAction('save')
    try {
      await apiFetch('/temp-applications/' + encodeURIComponent(appId) + '/pay-later', {
        method: 'POST',
      })
      setLeaveModalOpen(false)
      navigate('/apply-tenders', { replace: true })
    } catch (err) {
      showToast(err.message || 'Failed to save application as Pending.', 'error')
    } finally {
      setLeavingAction(null)
    }
  }

  async function handleDiscardAndLeave() {
    if (!appId || leavingAction) return
    setLeavingAction('discard')
    try {
      await apiFetch('/temp-applications/' + encodeURIComponent(appId), {
        method: 'DELETE',
      })
      sessionStorage.removeItem('lastTenderCode')
      setLeaveModalOpen(false)
      navigate('/apply-tenders', { replace: true })
    } catch (err) {
      showToast(err.message || 'Failed to discard entered details.', 'error')
    } finally {
      setLeavingAction(null)
    }
  }

  // Smooth countdown before auto-redirecting from the receipt screen
  useEffect(() => {
    if (pageState !== 'paid') return
    setRedirectSecondsLeft(SUCCESS_REDIRECT_SECONDS)
    const interval = setInterval(() => {
      setRedirectSecondsLeft((prev) => Math.max(0, prev - 1))
    }, 1000)
    return () => clearInterval(interval)
  }, [pageState])

  useEffect(() => {
    if (pageState !== 'paid' || redirectSecondsLeft > 0) return
    completeAndClearHistory(paymentResult)
  }, [pageState, redirectSecondsLeft, paymentResult, completeAndClearHistory])

  function handleCopyPaymentId(id) {
    if (!id) return
    navigator.clipboard?.writeText(id).then(() => {
      setCopiedId(true)
      setTimeout(() => setCopiedId(false), 2000)
    }).catch(() => {})
  }

  async function handleRazorpayCheckout() {
    if (!appId || paying || verifying) return
    setErrorMsg('')
    setPaying(true)

    try {
      const sdkLoaded = await loadRazorpayScript()
      if (!sdkLoaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout SDK. Please check your internet connection.')
      }

      const orderRes = await apiFetch('/payments/order/' + encodeURIComponent(appId), {
        method: 'POST',
      })

      const orderData = orderRes?.data
      if (!orderData?.orderId || !orderData?.keyId) {
        throw new Error('Invalid payment order received from server.')
      }
      setActiveOrderId(orderData.orderId)

      const options = {
        key: orderData.keyId,
        amount: orderData.amount, // 50000 paise (₹500)
        currency: orderData.currency || 'INR',
        name: 'URSYNC — e-Tender Management System',
        description: `Tender Registration Fee (${orderData.tenderCode || 'Tender'})`,
        order_id: orderData.orderId,
        prefill: {
          name: orderData.prefill?.name || '',
          email: orderData.prefill?.email || '',
          contact: orderData.prefill?.contact || '',
        },
        notes: {
          tenderId: orderData.tenderId,
          tenderCode: orderData.tenderCode,
          applicationId: orderData.applicationId,
        },
        theme: {
          color: '#0A2240',
        },
        modal: {
          ondismiss: () => {
            setPaying(false)
            showToast('Payment window closed before completion.', 'error')
          },
        },
        handler: async (response) => {
          setPaying(false)
          setVerifying(true)
          setErrorMsg('')
          try {
            const verifyRes = await apiFetch('/payments/verify/' + encodeURIComponent(appId), {
              method: 'POST',
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            })
            const verified = verifyRes?.data || {}
            if (verified.syncedEmail || verified.syncedMobile) {
              setAppInfo((prev) => prev ? {
                ...prev,
                applicantEmail: verified.syncedEmail || prev.applicantEmail,
                applicantPhone: verified.syncedMobile || prev.applicantPhone,
              } : prev)
            }
            setPaymentResult({
              paymentId: verified.paymentId || response.razorpay_payment_id,
              orderId: verified.orderId || response.razorpay_order_id,
              method: verified.method || 'razorpay',
            })
            setPageState('paid')
            showToast('Payment verified & application marked Applied!')
          } catch (verifyErr) {
            setActiveOrderId(null)
            const msg = verifyErr.message || 'Payment verification failed. No payment details stored.'
            setErrorMsg(msg)
            showToast(msg, 'error')
          } finally {
            setVerifying(false)
          }
        },
      }

      const rzp = new window.Razorpay(options)
      rzp.on('payment.failed', (failureResp) => {
        setPaying(false)
        setActiveOrderId(null)
        const desc = failureResp?.error?.description || 'Payment failed or was declined.'
        const fullMsg = `${desc} No payment details were stored; your application remains Pending.`
        setErrorMsg(fullMsg)
        showToast(fullMsg, 'error')
      })
      rzp.open()
    } catch (err) {
      setPaying(false)
      const msg = err.message || 'Unable to start Razorpay checkout.'
      setErrorMsg(msg)
      showToast(msg, 'error')
    }
  }

  async function handleCheckStatus() {
    if (!appId || checkingStatus) return
    setCheckingStatus(true)
    setErrorMsg('')
    try {
      const qs = new URLSearchParams()
      if (activeOrderId) qs.set('orderId', activeOrderId)
      const suffix = qs.toString() ? '?' + qs.toString() : ''
      const res = await apiFetch('/payments/status/' + encodeURIComponent(appId) + suffix)
      if (res?.data?.status === 'paid') {
        setPaymentResult({
          paymentId: res.data.paymentId,
          orderId: res.data.orderId,
          method: 'razorpay',
        })
        setPageState('paid')
        showToast('Payment confirmed!')
      } else {
        showToast('Payment is still pending.', 'error')
      }
    } catch (err) {
      showToast(err.message || 'Failed to check status.', 'error')
    } finally {
      setCheckingStatus(false)
    }
  }

  // ── Loading state ──────────────────────────────────────────────────────────
  if (pageState === 'loading') {
    return (
      <div className="p-6 flex flex-col items-center justify-center min-h-[60vh] text-center">
        <div className="w-10 h-10 border-4 border-[#FFE5BF] border-t-[#1A4A8C] rounded-full animate-spin mb-4" />
        <p className="text-sm text-[#6B7A8D]">Verifying application &amp; preparing Razorpay checkout…</p>
      </div>
    )
  }

  // ── Blocked state ──────────────────────────────────────────────────────────
  if (pageState === 'blocked') {
    return (
      <div className="p-6 flex flex-col items-center justify-center min-h-[60vh] text-center">
        <div className="w-14 h-14 rounded-full bg-red-50 flex items-center justify-center mb-4 border border-red-200">
          <svg className="w-6 h-6 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <p className="font-bold text-[#0A2240] mb-2 text-lg">Payment Page Unavailable</p>
        <p className="text-sm text-[#6B7A8D] mb-4 max-w-sm">{blockReason}</p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {incompleteTenderCode && (
            <button
              onClick={() => navigate('/apply-tenders/apply/' + encodeURIComponent(incompleteTenderCode), { replace: true })}
              className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-[#1A4A8C] text-white hover:bg-[#0A2240] transition-colors"
            >
              Complete Mandatory Fields
            </button>
          )}
          <button
            onClick={() => navigate('/apply-tenders', { replace: true })}
            className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-[#0A2240] text-white hover:bg-[#1A4A8C] transition-colors"
          >
            Back to Apply Tenders
          </button>
        </div>
      </div>
    )
  }

  // ── Paid / Success state ───────────────────────────────────────────────────
  if (pageState === 'paid') {
    const paidFeeDisplay = ((appInfo?.amount || 50000) / 100).toLocaleString('en-IN')
    const progressPct = Math.round(((SUCCESS_REDIRECT_SECONDS - redirectSecondsLeft) / SUCCESS_REDIRECT_SECONDS) * 100)
    const paidAtText = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    const methodLabel = String(paymentResult?.method || 'Razorpay')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())

    return (
      <div className="p-4 lg:p-8 flex items-center justify-center min-h-[75vh] animate-fade-in">
        <div className="w-full max-w-2xl bg-white border border-[#FFE5BF] rounded-3xl shadow-xl overflow-hidden">
          {/* Top Navy Header Banner */}
          <div className="bg-[#0A2240] px-6 py-7 sm:px-8 text-white text-center relative overflow-hidden">
            <div className="mx-auto w-16 h-16 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center mb-4 shadow-inner">
              <svg className="w-9 h-9 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider uppercase px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 mb-3">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Verified &amp; Application Submitted
            </span>
            <h2 className="text-2xl font-display font-bold tracking-tight">Payment Successful!</h2>
            <p className="text-xs sm:text-sm text-white/80 mt-1.5 max-w-md mx-auto">
              Your registration fee has been confirmed and your tender application is now officially marked <strong className="text-white">Applied</strong>.
            </p>
          </div>

          {/* Amount & Status Highlight Strip */}
          <div className="bg-[#FFFAF3] border-b border-[#FFE5BF] px-6 py-4 sm:px-8 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7A8D]">Total Fee Paid</p>
              <div className="flex items-baseline gap-2 mt-0.5">
                <span className="text-2xl font-extrabold text-[#0A2240]">₹{paidFeeDisplay}.00</span>
                <span className="text-xs font-semibold text-[#6B7A8D]">INR</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                </svg>
                Paid
              </span>
              <span className="text-xs font-semibold px-3 py-1.5 rounded-full bg-white text-[#1A4A8C] border border-[#FFE5BF]">
                {methodLabel}
              </span>
            </div>
          </div>

          {/* Receipt Details Card */}
          <div className="p-6 sm:px-8 space-y-5">
            <div className="rounded-2xl border border-[#FFE5BF] bg-slate-50/50 p-4 sm:p-5">
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 text-xs">
                <div className="sm:col-span-2">
                  <dt className="text-[#6B7A8D] font-semibold mb-0.5">Tender Name</dt>
                  <dd className="text-sm font-bold text-[#0A2240]">{appInfo?.tenderName || 'Tender Registration'}</dd>
                </div>

                <div>
                  <dt className="text-[#6B7A8D] font-semibold mb-0.5">Tender Code</dt>
                  <dd className="font-mono font-bold text-[#0A2240]">{appInfo?.tenderCode || 'N/A'}</dd>
                </div>

                <div>
                  <dt className="text-[#6B7A8D] font-semibold mb-0.5">Applicant Name</dt>
                  <dd className="font-bold text-[#0A2240]">{appInfo?.applicantName || 'Registered Bidder'}</dd>
                </div>

                <div>
                  <dt className="text-[#6B7A8D] font-semibold mb-0.5">Application ID</dt>
                  <dd className="font-mono text-[11px] font-semibold text-[#1A4A8C] break-all">
                    {appInfo?.applicationId || 'N/A'}
                  </dd>
                </div>

                <div>
                  <dt className="text-[#6B7A8D] font-semibold mb-0.5">Paid On (IST)</dt>
                  <dd className="font-semibold text-[#0A2240]">{paidAtText}</dd>
                </div>

                {paymentResult?.paymentId && (
                  <div>
                    <dt className="text-[#6B7A8D] font-semibold mb-0.5">Razorpay Payment ID</dt>
                    <dd className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#0A2240] break-all">{paymentResult.paymentId}</span>
                      <button
                        type="button"
                        onClick={() => handleCopyPaymentId(paymentResult.paymentId)}
                        className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-[#FFE5BF] text-[#1A4A8C] hover:bg-[#FFF2DB] transition-colors flex-shrink-0"
                      >
                        {copiedId ? 'Copied' : 'Copy'}
                      </button>
                    </dd>
                  </div>
                )}

                {paymentResult?.orderId && (
                  <div>
                    <dt className="text-[#6B7A8D] font-semibold mb-0.5">Razorpay Order ID</dt>
                    <dd className="font-mono font-semibold text-[#1A4A8C] break-all">{paymentResult.orderId}</dd>
                  </div>
                )}
              </dl>
            </div>

            {/* Email Confirmation Notice */}
            {appInfo?.applicantEmail && (
              <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-[#0A2240]">
                <svg className="w-4 h-4 text-[#1A4A8C] flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                        d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
                <span>
                  A payment confirmation receipt has been sent to <strong>{appInfo.applicantEmail}</strong>.
                </span>
              </div>
            )}

            {/* Redirect Countdown Progress */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#6B7A8D]">
                <span>Redirecting to Apply Tenders &amp; clearing navigation history…</span>
                <span className="font-mono font-bold text-[#0A2240]">{redirectSecondsLeft}s</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[#FFF2DB] overflow-hidden">
                <div
                  className="h-full bg-[#1A4A8C] transition-all duration-1000 ease-linear"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => completeAndClearHistory(paymentResult, '/applied-tenders')}
                className="w-full sm:w-auto px-5 py-2.5 text-xs font-semibold rounded-xl border border-[#FFE5BF] bg-white text-[#0A2240] hover:bg-[#FFF2DB] transition-colors"
              >
                View Applied Tenders
              </button>
              <button
                type="button"
                onClick={() => completeAndClearHistory(paymentResult, '/apply-tenders')}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-bold rounded-xl bg-[#1A4A8C] text-white hover:bg-[#0A2240] transition-colors shadow-sm"
              >
                Go to Apply Tenders Now
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const feeInRupees = ((appInfo?.amount || 50000) / 100).toLocaleString('en-IN')

  return (
    <div className="p-4 lg:p-6 space-y-5 animate-fade-in">
      <Toast toast={toast} />

      {/* ── Page Header ──────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#FFE5BF]">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setLeaveModalOpen(true)}
            className="w-8 h-8 flex items-center justify-center rounded-lg border border-[#FFE5BF] bg-white text-[#6B7A8D] hover:bg-[#FFF2DB] transition-colors"
            title="Cancel payment & go back"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <div>
            <h1 className="text-xl font-display font-bold text-tn-navy">Tender Registration Payment</h1>
            <p className="text-sm text-tn-muted mt-0.5">
              Secured Razorpay Test Gateway Checkout for your applied tender.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-blue-50 text-[#1A4A8C] border border-blue-200 self-start sm:self-auto">
          <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
          Razorpay Verified Checkout
        </span>
      </div>

      {/* ── Payment Summary ──────────────────────────────────────────────── */}
      <Section title="Application & Fee Summary" icon={
        <svg {...iconProps}>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414A1 1 0 0119 9.414V19a2 2 0 01-2 2z" />
        </svg>
      }>
        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
          <div>
            <dt className="text-xs font-semibold text-[#6B7A8D] mb-1">Tender Name</dt>
            <dd className="font-bold text-[#0A2240]">{appInfo?.tenderName || 'N/A'}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-[#6B7A8D] mb-1">Tender ID</dt>
            <dd className="font-bold font-mono text-[#0A2240]">{appInfo?.tenderCode || 'N/A'}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-[#6B7A8D] mb-1">Application ID</dt>
            <dd className="font-semibold font-mono text-xs text-[#1A4A8C] break-all">{appInfo?.applicationId || 'N/A'}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-[#6B7A8D] mb-1">Applicant / Bidder</dt>
            <dd className="font-semibold text-[#0A2240]">{appInfo?.applicantName || 'Registered Bidder'}</dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-[#6B7A8D] mb-1">Registration Fee</dt>
            <dd className="font-extrabold text-lg text-[#0A2240]">
              ₹{feeInRupees} <span className="text-xs font-semibold text-[#6B7A8D]">(Fixed Server Fee)</span>
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-[#6B7A8D] mb-1">Payment Status</dt>
            <dd>
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                Pending Payment
              </span>
            </dd>
          </div>
        </dl>
      </Section>

      {/* ── Razorpay Checkout & Security ─────────────────────────────────── */}
      <Section title="Pay via Razorpay Test Gateway" icon={
        <svg {...iconProps}>
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
        </svg>
      }>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {ACCEPTED_METHODS.map((method) => (
              <span
                key={method}
                className="text-xs font-medium px-3 py-1.5 rounded-full bg-[#FFF2DB] text-[#0A2240] border border-[#FFE5BF]"
              >
                {method}
              </span>
            ))}
          </div>

          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 text-xs text-[#0A2240] space-y-1.5">
            <p className="font-bold text-[#1A4A8C]">Protected Payment Controls Active</p>
            <ul className="list-disc pl-4 space-y-1 text-slate-700">
              <li>Server-enforced fixed amount (<strong>₹{feeInRupees} INR</strong>) — cannot be tampered client-side.</li>
              <li>Cryptographic <strong>HMAC-SHA256</strong> signature verification &amp; live Razorpay payment capture check.</li>
              <li>Tender becomes <strong>Applied</strong> &amp; sends confirmation email to <strong>{appInfo?.applicantEmail || 'your email'}</strong> only after payment succeeds.</li>
            </ul>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium flex items-center gap-2">
              <svg className="w-4 h-4 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setLeaveModalOpen(true)}
                className="px-5 py-2.5 rounded-xl text-xs font-semibold border border-[#FFE5BF] text-[#0A2240] bg-white hover:bg-[#FFF2DB] transition-colors"
              >
                Cancel &amp; Go Back
              </button>
              {appInfo?.tenderCode && (
                <button
                  type="button"
                  onClick={() => navigate('/apply-tenders/apply/' + encodeURIComponent(appInfo.tenderCode), {
                    state: { tenderCode: appInfo.tenderCode, fromPath: '/apply-tenders' },
                  })}
                  disabled={paying || verifying}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold border border-[#FFE5BF] text-[#0A2240] bg-white hover:bg-[#FFF2DB] transition-colors disabled:opacity-50"
                >
                  Edit Details
                </button>
              )}
              <button
                type="button"
                onClick={handleCheckStatus}
                disabled={checkingStatus || paying || verifying}
                className="px-4 py-2.5 rounded-xl text-xs font-semibold border border-[#FFE5BF] text-[#1A4A8C] bg-white hover:bg-[#FFF2DB] transition-colors disabled:opacity-50"
              >
                {checkingStatus ? 'Checking…' : 'Refresh Status'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleRazorpayCheckout}
              disabled={paying || verifying}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-8 py-3 rounded-xl text-sm font-bold bg-[#1A4A8C] text-white hover:bg-[#0A2240] transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {(paying || verifying) ? (
                <>
                  <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  {verifying ? 'Verifying Payment…' : 'Opening Razorpay…'}
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                          d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  Pay ₹{feeInRupees} via Razorpay
                </>
              )}
            </button>
          </div>
        </div>
      </Section>

      {/* ── Cancel & Go Back Confirmation Modal: Save vs Don't Save ────── */}
      {leaveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md border border-[#FFE5BF] overflow-hidden">
            <div className="px-6 py-4 bg-[#0A2240] text-white">
              <h3 className="text-sm font-bold">Cancel Payment &amp; Go Back?</h3>
              <p className="text-[11px] text-white/75 mt-0.5">
                Choose whether to save your entered application details or discard them.
              </p>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-xs text-[#6B7A8D] leading-relaxed">
                Selecting <strong className="text-[#0A2240]">Save Details</strong> keeps this tender in your{' '}
                <strong className="text-[#0A2240]">Open</strong> list as <strong className="text-amber-700">Pending</strong>{' '}
                so you can resume and pay before the deadline. Selecting{' '}
                <strong className="text-[#F62440]">Don&apos;t Save</strong> deletes your draft so it opens blank next time.
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#FFE5BF]">
                <button
                  type="button"
                  onClick={() => setLeaveModalOpen(false)}
                  disabled={Boolean(leavingAction)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold border border-[#FFE5BF] text-[#0A2240] bg-white hover:bg-[#FFF2DB] transition-colors disabled:opacity-50"
                >
                  Stay &amp; Pay
                </button>
                <button
                  type="button"
                  onClick={handleDiscardAndLeave}
                  disabled={Boolean(leavingAction)}
                  className="btn-danger px-4 py-2 rounded-xl text-xs font-semibold bg-[#F62440] text-white hover:bg-red-600 transition-colors disabled:opacity-50"
                >
                  {leavingAction === 'discard' ? 'Discarding...' : "Don't Save"}
                </button>
                <button
                  type="button"
                  onClick={handleSaveAndLeave}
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
