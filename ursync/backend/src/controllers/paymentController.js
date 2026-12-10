// src/controllers/paymentController.js
//
// Razorpay Standard Checkout & UPI QR (Orders/QR + Signature Verification + Webhooks)
// Strict DB Rules:
//   - Shared `Tender` status/application fields are NEVER modified by bidder payment/cancel actions.
//   - Failed, cancelled, or incomplete payment attempts are NEVER stored in MongoDB.
//   - ONLY upon verified payment success (`captured`):
//       1. Creates the `Payment` record in `payments` mapped by `applicationId`.
//       2. Syncs any updated Razorpay Checkout contact/email onto that application's formData.
//       3. Migrates the application cleanly from `tempbidderapplications` to `bidderlists` (isPaid: true).
//       4. Fires confirmation email to the applicant's email.

const mongoose = require('mongoose')
const Tender = require('../models/Tender')
const User = require('../models/User')
const BiddersList = require('../models/BiddersList')
const TempBidderApplication = require('../models/TempBidderApplication')
const Payment = require('../models/Payment')
const Debarment = require('../models/Debarment')
const PaymentEvent = require('../models/PaymentEvent')
const { notifyPaymentConfirmed } = require('../services/applicantNotificationService')
const { validateApplicationEntry } = require('../utils/applicationValidation')
const {
  createOrder,
  fetchOrder,
  fetchOrderPayments,
  fetchPayment,
  capturePayment,
  verifyCheckoutSignature,
  createFixedAmountQr,
  fetchQr,
  fetchQrPayments,
  closeQr,
  verifyWebhookSignature,
  QR_TTL_MINUTES,
  MOCK_MODE,
} = require('../services/razorpayService')

const REGISTRATION_FEE_PAISE = 500 * 100 // ₹500 (fixed server-side)
const REGISTRATION_CURRENCY = 'INR'

// ── In-memory active attempt tracker (per tender+user session; NOT persisted to DB on failure)
const activeAttempts = new Map()
const ATTEMPT_TTL_MS = 30 * 60 * 1000

function attemptKey(tenderId, userId) {
  return `${String(tenderId)}:${String(userId)}`
}

function getAttempt(tenderId, userId) {
  const rec = activeAttempts.get(attemptKey(tenderId, userId))
  if (!rec) return null
  if (Date.now() - rec.updatedAt > ATTEMPT_TTL_MS) {
    activeAttempts.delete(attemptKey(tenderId, userId))
    return null
  }
  return rec
}

function setAttempt(tenderId, userId, patch) {
  const key = attemptKey(tenderId, userId)
  const prev = getAttempt(tenderId, userId) || {}
  activeAttempts.set(key, { ...prev, ...patch, updatedAt: Date.now() })
}

function clearAttempt(tenderId, userId) {
  activeAttempts.delete(attemptKey(tenderId, userId))
}

// ── Simple sliding-window in-memory rate limiter (per user) ──────────────────
const PAYMENT_RATE_WINDOW_MS = 60 * 1000
const PAYMENT_RATE_MAX_REQUESTS = 15
const paymentRateBuckets = new Map()

function checkRateLimit(userId) {
  const key = String(userId)
  const now = Date.now()
  const history = (paymentRateBuckets.get(key) || []).filter(
    (ts) => now - ts < PAYMENT_RATE_WINDOW_MS
  )
  if (history.length >= PAYMENT_RATE_MAX_REQUESTS) {
    paymentRateBuckets.set(key, history)
    return false
  }
  history.push(now)
  paymentRateBuckets.set(key, history)
  return true
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for']
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim()
  }
  return req.ip || req.socket?.remoteAddress || null
}

// Normalizes Indian phone from Razorpay format (e.g. "+919791521777" -> "9791521777")
function normalizeRazorpayMobile(contact) {
  if (!contact) return null
  const digits = String(contact).replace(/\D+/g, '')
  const last10 = digits.length >= 10 ? digits.slice(-10) : digits
  return /^[6-9]\d{9}$/.test(last10) ? last10 : null
}

function normalizeRazorpayEmail(email) {
  if (!email) return null
  const trimmed = String(email).trim().toLowerCase()
  if (!trimmed || trimmed === 'void@razorpay.com') return null
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : null
}

// ── Shared eligibility checks ────────────────────────────────────────────────
async function getEligibleTenderOrReason(tenderId) {
  if (!mongoose.Types.ObjectId.isValid(tenderId)) {
    return { ok: false, reason: 'Invalid tender identifier.' }
  }
  const tender = await Tender.findById(tenderId)
  if (!tender || tender.isDeleted) {
    return { ok: false, reason: 'Tender not found.' }
  }
  if (tender.isCancelled) {
    return { ok: false, reason: 'This tender has been cancelled.' }
  }
  if (tender.status && String(tender.status).toLowerCase() === 'closed') {
    return { ok: false, reason: 'This tender is closed.' }
  }
  const now = new Date()
  if (tender.applicationDeadline && new Date(tender.applicationDeadline) < now) {
    return { ok: false, reason: 'The application deadline for this tender has passed.' }
  }
  if (tender.applicationEndDate && new Date(tender.applicationEndDate) < now) {
    return { ok: false, reason: 'The application window for this tender has closed.' }
  }
  return { ok: true, tender }
}

async function getUserEligibilityReason(req) {
  const user = req.user
  if (!user) return 'User account not found.'
  if (req.role !== 'tender_person') {
    return 'Only registered Tender Person accounts can submit tender fee payments.'
  }
  if (user.isDeleted) return 'User account no longer exists.'
  if (user.status === 'Suspended') return 'Your account is currently suspended.'
  if (user.status !== 'Active') return 'Your account is not active.'
  if (user.isDebarment) return 'Your account is debarred from applying to tenders.'

  const activeDebarment = await Debarment.findOne({
    userId: user._id,
    isActive: true,
    endDate: { $gte: new Date() },
  })
    .select('_id debarmentCode')
    .lean()

  if (activeDebarment) {
    return 'Your account currently has an active debarment and cannot submit tender payments.'
  }
  return null
}

// Finds ONLY this user's application entry for this tender. Checks `tempbidderapplications`
// first (Pending unpaid drafts), then `bidderlists` (Applied or legacy).
async function findApplicationEntry(tenderId, userId) {
  const tempDoc = await TempBidderApplication.findOne({
    tenderId,
    'applications.userId': userId,
  })
  if (tempDoc) {
    const entry = tempDoc.applications.find((a) => String(a.userId) === String(userId))
    if (entry) return { source: 'temp', doc: tempDoc, entry }
  }

  const bidderDoc = await BiddersList.findOne({
    tenderId,
    'applications.userId': userId,
  })
  if (bidderDoc) {
    const entry = bidderDoc.applications.find((a) => String(a.userId) === String(userId))
    if (entry) return { source: 'bidderlists', doc: bidderDoc, entry }
  }

  return { source: null, doc: null, entry: null }
}

function validateSavedEntryForPayment(entry) {
  return validateApplicationEntry({
    formData: entry?.formData || {},
    documents: entry?.documents || [],
    hasSignature: Boolean(entry?.signatureFileId),
    isEditMode: false,
  })
}

async function sendConfirmedPaymentNotification({ tenderId, userId, entry }) {
  try {
    const [tenderDoc, userDoc] = await Promise.all([
      Tender.findById(tenderId).select('title tenderCode').lean(),
      User.findById(userId).select('fullName email email_to_send phone').lean(),
    ])
    if (tenderDoc && entry) {
      await notifyPaymentConfirmed(tenderDoc, entry, userDoc)
    }
  } catch (err) {
    console.error('sendConfirmedPaymentNotification error:', err)
  }
}

// ── Shared atomic mark-as-paid helper ────────────────────────────────────────
// Executed ONLY when a payment is confirmed as captured/paid.
// Maps all payment details cleanly to `applicationId` inside `payments` collection,
// syncs any Checkout-updated email/contact back onto formData, migrates the user's
// application into `bidderlists`, removes their draft from `tempbidderapplications`,
// and fires confirmation email. Never touches other users' entries or shared Tender status.
async function markApplicationPaid({
  tenderId,
  userId,
  orderId = null,
  paymentId,
  signature = null,
  paymentMethod = 'razorpay_checkout',
  amountPaid = REGISTRATION_FEE_PAISE,
  qrId = null,
  rzpPayment = null,
  ipAddress = null,
}) {
  // Replay protection across both Payment and BiddersList collections
  if (paymentId) {
    const existingPayDoc = await Payment.findOne({ razorpayPaymentId: paymentId }).lean()
    if (
      existingPayDoc &&
      (String(existingPayDoc.tenderId) !== String(tenderId) ||
        String(existingPayDoc.userId) !== String(userId))
    ) {
      throw new Error('Payment ID is already associated with another tender application.')
    }

    const reusedElsewhere = await BiddersList.findOne({
      applications: {
        $elemMatch: {
          razorpayPaymentId: paymentId,
          userId: { $ne: new mongoose.Types.ObjectId(String(userId)) },
        },
      },
    })
      .select('tenderId')
      .lean()

    if (reusedElsewhere && String(reusedElsewhere.tenderId) !== String(tenderId)) {
      throw new Error('Payment ID is already associated with another tender application.')
    }
  }

  // Idempotency check
  const alreadyPaidDoc = await BiddersList.findOne({
    tenderId,
    applications: { $elemMatch: { userId, isPaid: true } },
  })
  if (alreadyPaidDoc) {
    clearAttempt(tenderId, userId)
    return alreadyPaidDoc.applications.find((a) => String(a.userId) === String(userId))
  }

  const now = new Date()
  const tenderDocMeta = await Tender.findById(tenderId).select('tenderCode departmentId').lean()

  // Extract Razorpay payer details (in case user updated contact/email during Checkout)
  const capturedEmail = normalizeRazorpayEmail(rzpPayment?.email)
  const capturedContactRaw = rzpPayment?.contact ? String(rzpPayment.contact).trim() : null
  const capturedMobile10 = normalizeRazorpayMobile(capturedContactRaw)

  function syncFormDataWithCheckoutDetails(existingFormData = {}) {
    const synced = { ...existingFormData }
    if (capturedEmail) synced.email = capturedEmail
    if (capturedMobile10) synced.mobile = capturedMobile10
    return synced
  }

  async function upsertPaymentRecord(applicationId) {
    const paymentPayload = {
      applicationId,
      tenderId,
      userId,
      tenderCode: tenderDocMeta?.tenderCode || '',
      razorpayPaymentId: paymentId,
      razorpayOrderId: orderId || rzpPayment?.order_id || null,
      razorpayQrId: qrId || null,
      razorpaySignature: signature || null,
      amount: Number(amountPaid) || REGISTRATION_FEE_PAISE,
      currency: rzpPayment?.currency || REGISTRATION_CURRENCY,
      method: rzpPayment?.method || paymentMethod || 'razorpay',
      status: 'Paid',
      payerEmail: capturedEmail || null,
      payerContact: capturedContactRaw || null,
      vpa: rzpPayment?.vpa || null,
      bank: rzpPayment?.bank || null,
      wallet: rzpPayment?.wallet || null,
      cardLast4: rzpPayment?.card?.last4 || null,
      cardNetwork: rzpPayment?.card?.network || null,
      acquirerData: rzpPayment?.acquirer_data || null,
      fee: typeof rzpPayment?.fee === 'number' ? rzpPayment.fee : null,
      tax: typeof rzpPayment?.tax === 'number' ? rzpPayment.tax : null,
      paidAt: now,
      verifiedAt: now,
      ipAddress,
    }

    return Payment.findOneAndUpdate(
      { applicationId },
      { $setOnInsert: paymentPayload },
      { upsert: true, new: true }
    )
  }

  // Primary path: migrate this user's TempBidderApplication draft -> BiddersList
  const tempDoc = await TempBidderApplication.findOne({
    tenderId,
    'applications.userId': userId,
  })
  const tempEntry = tempDoc?.applications?.find((a) => String(a.userId) === String(userId))

  if (tempDoc && tempEntry) {
    const paymentDoc = await upsertPaymentRecord(tempEntry.applicationId)
    const syncedFormData = syncFormDataWithCheckoutDetails(tempEntry.formData || {})

    const paidEntryPayload = {
      applicationId: tempEntry.applicationId,
      userId,
      formData: syncedFormData,
      documents: tempEntry.documents || [],
      signatureFileId: tempEntry.signatureFileId || null,
      signatureContentType: tempEntry.signatureContentType || null,
      signatureOriginalName: tempEntry.signatureOriginalName || null,
      isPaid: true,
      paymentId,
      razorpayPaymentId: paymentId,
      razorpayOrderId: orderId || rzpPayment?.order_id || null,
      razorpaySignature: signature || null,
      razorpayQrId: qrId || null,
      paymentMethod: rzpPayment?.method || paymentMethod || 'razorpay',
      amountPaid: Number(amountPaid) || REGISTRATION_FEE_PAISE,
      currency: REGISTRATION_CURRENCY,
      paymentStatus: 'Paid',
      paidAt: now,
      paymentVerifiedAt: now,
      paymentRecordId: paymentDoc._id,
      applicationDate: tempEntry.applicationDate,
      applicationTime: tempEntry.applicationTime,
      applicationSubmissionDateTime: now,
      isDocumentApproved: false,
      isBidderApproved: false,
    }

    let bidderDoc = await BiddersList.findOne({ tenderId })
    if (!bidderDoc) {
      bidderDoc = new BiddersList({
        tenderId,
        departmentId: tempDoc.departmentId || tenderDocMeta?.departmentId,
        applications: [paidEntryPayload],
      })
    } else {
      const idx = bidderDoc.applications.findIndex((a) => String(a.userId) === String(userId))
      if (idx >= 0) {
        bidderDoc.applications[idx] = {
          ...bidderDoc.applications[idx].toObject?.(),
          ...paidEntryPayload,
        }
      } else {
        bidderDoc.applications.push(paidEntryPayload)
      }
    }
    await bidderDoc.save()

    // Delete ONLY this user's draft (never affects other users' drafts)
    tempDoc.applications = tempDoc.applications.filter(
      (a) => String(a.userId) !== String(userId)
    )
    if (tempDoc.applications.length === 0) {
      await TempBidderApplication.deleteOne({ _id: tempDoc._id })
    } else {
      await tempDoc.save()
    }

    clearAttempt(tenderId, userId)

    await PaymentEvent.log('payment_marked_paid', {
      tenderId,
      userId,
      razorpayOrderId: paidEntryPayload.razorpayOrderId || undefined,
      razorpayPaymentId: paymentId,
      razorpayQrId: qrId || undefined,
      amount: paidEntryPayload.amountPaid,
      ipAddress,
    })

    const savedEntry = bidderDoc.applications.find((a) => String(a.userId) === String(userId))
    await sendConfirmedPaymentNotification({ tenderId, userId, entry: savedEntry })
    return savedEntry
  }

  // Fallback path for any legacy unpaid BiddersList entry
  const legacyDoc = await BiddersList.findOne({
    tenderId,
    applications: { $elemMatch: { userId, isPaid: { $ne: true } } },
  })
  const legacyEntry = legacyDoc?.applications?.find(
    (a) => String(a.userId) === String(userId) && !a.isPaid
  )

  if (legacyDoc && legacyEntry) {
    const paymentDoc = await upsertPaymentRecord(legacyEntry.applicationId)
    const syncedFormData = syncFormDataWithCheckoutDetails(legacyEntry.formData || {})

    const updateSet = {
      'applications.$.formData': syncedFormData,
      'applications.$.isPaid': true,
      'applications.$.paymentId': paymentId,
      'applications.$.razorpayPaymentId': paymentId,
      'applications.$.paymentMethod': rzpPayment?.method || paymentMethod || 'razorpay',
      'applications.$.amountPaid': Number(amountPaid) || REGISTRATION_FEE_PAISE,
      'applications.$.currency': REGISTRATION_CURRENCY,
      'applications.$.paymentStatus': 'Paid',
      'applications.$.paidAt': now,
      'applications.$.paymentVerifiedAt': now,
      'applications.$.paymentRecordId': paymentDoc._id,
    }
    if (orderId || rzpPayment?.order_id) updateSet['applications.$.razorpayOrderId'] = orderId || rzpPayment.order_id
    if (signature) updateSet['applications.$.razorpaySignature'] = signature
    if (qrId) updateSet['applications.$.razorpayQrId'] = qrId

    const updatedBidder = await BiddersList.findOneAndUpdate(
      {
        tenderId,
        applications: { $elemMatch: { userId, isPaid: { $ne: true } } },
      },
      { $set: updateSet },
      { new: true }
    )

    clearAttempt(tenderId, userId)

    if (updatedBidder) {
      await PaymentEvent.log('payment_marked_paid', {
        tenderId,
        userId,
        razorpayOrderId: orderId || undefined,
        razorpayPaymentId: paymentId,
        razorpayQrId: qrId || undefined,
        amount: Number(amountPaid) || REGISTRATION_FEE_PAISE,
        ipAddress,
      })
      const savedEntry = updatedBidder.applications.find((a) => String(a.userId) === String(userId))
      await sendConfirmedPaymentNotification({ tenderId, userId, entry: savedEntry })
      return savedEntry
    }
  }

  const existing = await findApplicationEntry(tenderId, userId)
  return existing.entry
}

// ── GET /api/payments/application/:tenderId ─────────────────────────────────
exports.getApplicationSummary = async (req, res) => {
  try {
    const { tenderId } = req.params
    const userId = req.user._id

    const ineligibleReason = await getUserEligibilityReason(req)
    if (ineligibleReason) {
      return res.status(403).json({ success: false, message: ineligibleReason })
    }

    const { ok, reason, tender } = await getEligibleTenderOrReason(tenderId)
    if (!ok) {
      return res.status(404).json({ success: false, message: reason })
    }

    const { entry } = await findApplicationEntry(tenderId, userId)
    if (!entry) {
      return res.status(404).json({
        success: false,
        message: 'No pending tender application found for your account. Please complete the application form first.',
      })
    }

    if (entry.isPaid) {
      return res.status(409).json({
        success: false,
        message: 'This application has already been paid for.',
        alreadyPaid: true,
        paymentId: entry.razorpayPaymentId || entry.paymentId,
      })
    }

    const validation = validateSavedEntryForPayment(entry)
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        incompleteApplication: true,
        tenderCode: tender.tenderCode,
        errors: validation.errors,
        message: validation.message,
      })
    }

    const active = getAttempt(tenderId, userId)

    return res.status(200).json({
      success: true,
      data: {
        tenderId: tender._id,
        tenderCode: tender.tenderCode,
        tenderName: tender.projectName || tender.title,
        applicationId: entry.applicationId,
        applicantName: entry.formData?.applicantName || req.user.fullName || '',
        applicantEmail: entry.formData?.email || req.user.email || '',
        applicantPhone: entry.formData?.mobile || req.user.phone || '',
        companyName: entry.formData?.companyName || '',
        amount: REGISTRATION_FEE_PAISE,
        currency: REGISTRATION_CURRENCY,
        keyId: process.env.RAZORPAY_KEY_ID || '',
        isTestMode: String(process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_test_'),
        mockMode: MOCK_MODE,
        razorpayOrderId: active?.orderId || null,
        existingQrId: active?.qrId || null,
        qrTtlMinutes: QR_TTL_MINUTES,
      },
    })
  } catch (err) {
    console.error('getApplicationSummary error:', err)
    return res.status(500).json({ success: false, message: 'Failed to load payment summary. Please try again.' })
  }
}

// ── POST /api/payments/order/:tenderId ──────────────────────────────────────
// Creates a fixed ₹500 Razorpay Order bound via Razorpay notes to user+tender+applicationId.
// Does NOT write pre-payment or failed payment fields into MongoDB.
exports.createCheckoutOrder = async (req, res) => {
  const { tenderId } = req.params
  const userId = req.user._id

  try {
    if (!checkRateLimit(userId)) {
      return res.status(429).json({
        success: false,
        message: 'Too many payment attempts. Please wait a minute and try again.',
      })
    }

    const ineligibleReason = await getUserEligibilityReason(req)
    if (ineligibleReason) {
      return res.status(403).json({ success: false, message: ineligibleReason })
    }

    const { ok, reason, tender } = await getEligibleTenderOrReason(tenderId)
    if (!ok) {
      return res.status(409).json({ success: false, message: reason })
    }

    const { doc, entry } = await findApplicationEntry(tenderId, userId)
    if (!doc || !entry) {
      return res.status(404).json({
        success: false,
        message: 'No tender application found. Please fill the application form first.',
      })
    }

    if (entry.isPaid) {
      return res.status(409).json({
        success: false,
        alreadyPaid: true,
        message: 'This tender application is already paid.',
      })
    }

    const validation = validateSavedEntryForPayment(entry)
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        incompleteApplication: true,
        errors: validation.errors,
        message: validation.message,
      })
    }

    if (!MOCK_MODE && (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET)) {
      return res.status(503).json({
        success: false,
        message: 'Razorpay API credentials are not configured on the server.',
      })
    }

    const prev = getAttempt(tenderId, userId)
    if (prev?.orderId) {
      const existingOrder = await fetchOrder(prev.orderId).catch(() => null)
      if (
        existingOrder &&
        existingOrder.status === 'created' &&
        Number(existingOrder.amount) === REGISTRATION_FEE_PAISE &&
        existingOrder.notes?.applicationId === String(entry.applicationId)
      ) {
        return res.status(200).json({
          success: true,
          data: {
            orderId: existingOrder.id,
            amount: existingOrder.amount,
            currency: existingOrder.currency || REGISTRATION_CURRENCY,
            keyId: process.env.RAZORPAY_KEY_ID || '',
            tenderId: String(tender._id),
            tenderCode: tender.tenderCode,
            tenderName: tender.projectName || tender.title,
            applicationId: String(entry.applicationId),
            prefill: {
              name: entry.formData?.applicantName || req.user.fullName || '',
              email: entry.formData?.email || req.user.email || '',
              contact: entry.formData?.mobile || req.user.phone || '',
            },
          },
        })
      }
    }

    const receipt = `URSYNC_${String(entry.applicationId).slice(-12)}_${Date.now().toString().slice(-8)}`
    const order = await createOrder({
      amountInPaise: REGISTRATION_FEE_PAISE,
      currency: REGISTRATION_CURRENCY,
      receipt,
      notes: {
        tenderId: String(tender._id),
        tenderCode: String(tender.tenderCode || ''),
        userId: String(userId),
        applicationId: String(entry.applicationId),
      },
    })

    // Hold ONLY in memory while Checkout modal is open (never persisted to DB unless paid)
    setAttempt(tenderId, userId, {
      orderId: order.id,
      applicationId: String(entry.applicationId),
    })

    return res.status(200).json({
      success: true,
      data: {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency || REGISTRATION_CURRENCY,
        keyId: process.env.RAZORPAY_KEY_ID || '',
        tenderId: String(tender._id),
        tenderCode: tender.tenderCode,
        tenderName: tender.projectName || tender.title,
        applicationId: String(entry.applicationId),
        prefill: {
          name: entry.formData?.applicantName || req.user.fullName || '',
          email: entry.formData?.email || req.user.email || '',
          contact: entry.formData?.mobile || req.user.phone || '',
        },
      },
    })
  } catch (err) {
    console.error('createCheckoutOrder error:', err)
    return res.status(502).json({
      success: false,
      message: err?.error?.description || 'Failed to initiate Razorpay payment order. Please try again.',
    })
  }
}

// ── POST /api/payments/verify/:tenderId ─────────────────────────────────────
// Cryptographically verifies Razorpay checkout signature + fetches Razorpay
// order & payment entities to verify amount, binding to applicationId, and capture.
// Writes to DB ONLY if payment actually succeeded!
exports.verifyCheckoutPayment = async (req, res) => {
  const { tenderId } = req.params
  const userId = req.user._id
  const ipAddress = getClientIp(req)

  try {
    if (!checkRateLimit(userId)) {
      return res.status(429).json({
        success: false,
        message: 'Too many verification requests. Please try again in a moment.',
      })
    }

    const ineligibleReason = await getUserEligibilityReason(req)
    if (ineligibleReason) {
      return res.status(403).json({ success: false, message: ineligibleReason })
    }

    if (!mongoose.Types.ObjectId.isValid(tenderId)) {
      return res.status(400).json({ success: false, message: 'Invalid tender identifier.' })
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {}

    if (
      typeof razorpay_order_id !== 'string' ||
      typeof razorpay_payment_id !== 'string' ||
      typeof razorpay_signature !== 'string' ||
      !razorpay_order_id.trim() ||
      !razorpay_payment_id.trim() ||
      !razorpay_signature.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: 'Missing payment verification parameters.',
      })
    }

    const { entry } = await findApplicationEntry(tenderId, userId)
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Application not found.' })
    }

    if (entry.isPaid) {
      return res.status(200).json({
        success: true,
        message: 'Payment already verified.',
        data: {
          paymentId: entry.razorpayPaymentId || entry.paymentId,
          orderId: entry.razorpayOrderId,
          amount: REGISTRATION_FEE_PAISE,
        },
      })
    }

    const signatureValid = verifyCheckoutSignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    })

    if (!signatureValid) {
      clearAttempt(tenderId, userId)
      return res.status(400).json({
        success: false,
        message: 'Invalid payment signature. Verification failed.',
      })
    }

    let rzpOrder
    let rzpPayment
    try {
      ;[rzpOrder, rzpPayment] = await Promise.all([
        fetchOrder(razorpay_order_id),
        fetchPayment(razorpay_payment_id),
      ])
    } catch (fetchErr) {
      return res.status(502).json({
        success: false,
        message: 'Unable to confirm payment with Razorpay right now. Please try verifying again.',
      })
    }

    const active = getAttempt(tenderId, userId)
    const orderTenderId = rzpOrder?.notes?.tenderId || (MOCK_MODE && active?.orderId === razorpay_order_id ? String(tenderId) : null)
    const orderUserId = rzpOrder?.notes?.userId || (MOCK_MODE && active?.orderId === razorpay_order_id ? String(userId) : null)
    const orderAppId = rzpOrder?.notes?.applicationId || (MOCK_MODE && active?.orderId === razorpay_order_id ? String(entry.applicationId) : null)

    if (
      orderTenderId !== String(tenderId) ||
      orderUserId !== String(userId) ||
      orderAppId !== String(entry.applicationId) ||
      Number(rzpOrder?.amount) !== REGISTRATION_FEE_PAISE
    ) {
      clearAttempt(tenderId, userId)
      return res.status(400).json({
        success: false,
        message: 'Order mismatch detected for this application. Payment could not be verified.',
      })
    }

    if (!rzpPayment || (rzpPayment.order_id && rzpPayment.order_id !== razorpay_order_id)) {
      return res.status(400).json({
        success: false,
        message: 'Payment does not belong to this order.',
      })
    }

    if (Number(rzpPayment.amount) !== REGISTRATION_FEE_PAISE || (rzpPayment.currency && rzpPayment.currency !== REGISTRATION_CURRENCY)) {
      return res.status(400).json({
        success: false,
        message: 'Paid amount does not match the ₹500 registration fee.',
      })
    }

    if (rzpPayment.status === 'authorized') {
      rzpPayment = await capturePayment(razorpay_payment_id, REGISTRATION_FEE_PAISE, REGISTRATION_CURRENCY)
    }

    if (rzpPayment.status !== 'captured') {
      clearAttempt(tenderId, userId)
      return res.status(400).json({
        success: false,
        message: `Payment not completed (status: ${rzpPayment.status}). No payment details stored.`,
      })
    }

    const updatedEntry = await markApplicationPaid({
      tenderId,
      userId,
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
      paymentMethod: rzpPayment.method || 'razorpay_checkout',
      amountPaid: Number(rzpPayment.amount),
      rzpPayment,
      ipAddress,
    })

    await PaymentEvent.log('payment_verified', {
      tenderId,
      userId,
      razorpayOrderId: razorpay_order_id,
      razorpayPaymentId: razorpay_payment_id,
      amount: Number(rzpPayment.amount),
      ipAddress,
      message: `Verified via ${rzpPayment.method || 'razorpay'}`,
    })

    return res.status(200).json({
      success: true,
      message: 'Payment verified and recorded successfully.',
      data: {
        paymentId: updatedEntry?.razorpayPaymentId || razorpay_payment_id,
        orderId: razorpay_order_id,
        applicationId: String(entry.applicationId),
        amount: REGISTRATION_FEE_PAISE,
        method: rzpPayment.method || 'razorpay_checkout',
        syncedEmail: updatedEntry?.formData?.email || null,
        syncedMobile: updatedEntry?.formData?.mobile || null,
      },
    })
  } catch (err) {
    console.error('verifyCheckoutPayment error:', err)
    return res.status(500).json({
      success: false,
      message: err.message || 'Payment verification failed.',
    })
  }
}

// ── GET /api/payments/status/:tenderId ──────────────────────────────────────
// Checks live payment status (using active orderId/qrId verified against Razorpay notes).
// Stores nothing in DB if pending or failed.
exports.getPaymentStatus = async (req, res) => {
  const { tenderId } = req.params
  const userId = req.user._id
  const ipAddress = getClientIp(req)

  try {
    const ineligibleReason = await getUserEligibilityReason(req)
    if (ineligibleReason) {
      return res.status(403).json({ success: false, message: ineligibleReason })
    }

    const { entry } = await findApplicationEntry(tenderId, userId)
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Application not found.' })
    }

    if (entry.isPaid) {
      return res.status(200).json({
        success: true,
        data: {
          status: 'paid',
          paymentId: entry.razorpayPaymentId || entry.paymentId,
          orderId: entry.razorpayOrderId || null,
          amount: entry.amountPaid || REGISTRATION_FEE_PAISE,
        },
      })
    }

    const active = getAttempt(tenderId, userId)
    const orderIdToCheck = (req.query.orderId && String(req.query.orderId).trim()) || active?.orderId
    const qrIdToCheck = (req.query.qrId && String(req.query.qrId).trim()) || active?.qrId

    if (orderIdToCheck && !MOCK_MODE) {
      const rzpOrder = await fetchOrder(orderIdToCheck).catch(() => null)
      if (
        rzpOrder &&
        rzpOrder.notes?.tenderId === String(tenderId) &&
        rzpOrder.notes?.userId === String(userId) &&
        rzpOrder.notes?.applicationId === String(entry.applicationId)
      ) {
        const payments = await fetchOrderPayments(orderIdToCheck).catch(() => [])
        const captured = payments.find(
          (p) => p.status === 'captured' && Number(p.amount) === REGISTRATION_FEE_PAISE
        )
        if (captured) {
          const updated = await markApplicationPaid({
            tenderId,
            userId,
            orderId: orderIdToCheck,
            paymentId: captured.id,
            paymentMethod: captured.method || 'razorpay_checkout',
            amountPaid: Number(captured.amount),
            rzpPayment: captured,
            ipAddress,
          })
          return res.status(200).json({
            success: true,
            data: {
              status: 'paid',
              paymentId: updated?.razorpayPaymentId || captured.id,
              orderId: orderIdToCheck,
              amount: REGISTRATION_FEE_PAISE,
            },
          })
        }
      }
    }

    if (qrIdToCheck) {
      const rzpQr = await fetchQr(qrIdToCheck).catch(() => null)
      const ownsQr =
        MOCK_MODE ||
        (rzpQr &&
          rzpQr.notes?.tenderId === String(tenderId) &&
          rzpQr.notes?.userId === String(userId) &&
          rzpQr.notes?.applicationId === String(entry.applicationId))

      if (ownsQr) {
        const qrPayments = await fetchQrPayments(qrIdToCheck).catch(() => [])
        const qrCaptured = qrPayments.find(
          (p) => p.status === 'captured' && Number(p.amount) === REGISTRATION_FEE_PAISE
        )
        if (qrCaptured) {
          const updated = await markApplicationPaid({
            tenderId,
            userId,
            paymentId: qrCaptured.id,
            qrId: qrIdToCheck,
            paymentMethod: qrCaptured.method || 'upi_qr',
            amountPaid: Number(qrCaptured.amount),
            rzpPayment: qrCaptured,
            ipAddress,
          })
          await closeQr(qrIdToCheck).catch(() => {})
          return res.status(200).json({
            success: true,
            data: {
              status: 'paid',
              paymentId: updated?.razorpayPaymentId || qrCaptured.id,
              orderId: qrIdToCheck,
              amount: REGISTRATION_FEE_PAISE,
            },
          })
        }
      }
    }

    return res.status(200).json({
      success: true,
      data: {
        status: 'pending',
        orderId: orderIdToCheck || null,
      },
    })
  } catch (err) {
    console.error('getPaymentStatus error:', err)
    return res.status(500).json({ success: false, message: 'Failed to check payment status.' })
  }
}

// ── POST /api/payments/qr/:tenderId ──────────────────────────────────────────
exports.createQr = async (req, res) => {
  const { tenderId } = req.params
  const userId = req.user._id
  try {
    const { ok, reason, tender } = await getEligibleTenderOrReason(tenderId)
    if (!ok) {
      return res.status(409).json({ success: false, message: reason })
    }

    const ineligibleReason = await getUserEligibilityReason(req)
    if (ineligibleReason) {
      return res.status(403).json({ success: false, message: ineligibleReason })
    }

    const { doc, entry } = await findApplicationEntry(tenderId, userId)
    if (!doc || !entry) {
      return res.status(404).json({ success: false, message: 'No saved application found. Please fill the form first.' })
    }

    if (entry.isPaid) {
      return res.status(409).json({ success: false, message: 'This application has already been paid for.' })
    }

    const validation = validateSavedEntryForPayment(entry)
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        incompleteApplication: true,
        errors: validation.errors,
        message: validation.message,
      })
    }

    const prev = getAttempt(tenderId, userId)
    if (prev?.qrId) {
      const existing = await fetchQr(prev.qrId).catch(() => null)
      if (
        existing &&
        existing.status === 'active' &&
        (MOCK_MODE || existing.notes?.applicationId === String(entry.applicationId))
      ) {
        return res.status(200).json({
          success: true,
          data: {
            qrId: existing.id,
            imageUrl: existing.image_url,
            amount: REGISTRATION_FEE_PAISE,
            ttlMinutes: QR_TTL_MINUTES,
            closeBy: existing.close_by || null,
            isTestMode: String(process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_test_'),
            mockMode: MOCK_MODE,
          },
        })
      }
    }

    const qr = await createFixedAmountQr({
      amountInPaise: REGISTRATION_FEE_PAISE,
      description: `Tender registration fee — ${tender?.tenderCode || tenderId}`,
      notes: {
        tenderId: String(tenderId),
        tenderCode: String(tender?.tenderCode || ''),
        userId: String(userId),
        applicationId: String(entry.applicationId),
      },
    })

    // Hold ONLY in memory — do not persist unpaid QR fields to MongoDB
    setAttempt(tenderId, userId, {
      qrId: qr.id,
      applicationId: String(entry.applicationId),
    })

    return res.status(200).json({
      success: true,
      data: {
        qrId: qr.id,
        imageUrl: qr.image_url,
        amount: REGISTRATION_FEE_PAISE,
        ttlMinutes: QR_TTL_MINUTES,
        closeBy: qr.close_by || null,
        isTestMode: String(process.env.RAZORPAY_KEY_ID || '').startsWith('rzp_test_'),
        mockMode: MOCK_MODE,
      },
    })
  } catch (err) {
    console.error('createQr error:', err)
    return res.status(502).json({ success: false, message: 'Could not generate the payment QR right now. Please try again.' })
  }
}

// ── GET /api/payments/qr/:tenderId/status ───────────────────────────────────
exports.checkQrStatus = async (req, res) => {
  const { tenderId } = req.params
  const userId = req.user._id
  const ipAddress = getClientIp(req)
  try {
    const { entry } = await findApplicationEntry(tenderId, userId)
    if (!entry) {
      return res.status(404).json({ success: false, message: 'No saved application found.' })
    }

    if (entry.isPaid) {
      return res.status(200).json({ success: true, data: { status: 'paid', paymentId: entry.razorpayPaymentId || entry.paymentId } })
    }

    const active = getAttempt(tenderId, userId)
    const qrId = (req.query.qrId && String(req.query.qrId).trim()) || active?.qrId
    if (!qrId) {
      return res.status(200).json({ success: true, data: { status: 'no_qr' } })
    }

    const qrDoc = await fetchQr(qrId).catch(() => null)
    const ownsQr =
      MOCK_MODE ||
      (qrDoc &&
        qrDoc.notes?.tenderId === String(tenderId) &&
        qrDoc.notes?.userId === String(userId) &&
        qrDoc.notes?.applicationId === String(entry.applicationId))

    if (!ownsQr) {
      return res.status(200).json({ success: true, data: { status: 'pending' } })
    }

    const payments = await fetchQrPayments(qrId).catch(() => [])
    const captured = payments.find((p) => p.status === 'captured')

    if (!captured) {
      if (qrDoc && qrDoc.status === 'closed') {
        clearAttempt(tenderId, userId)
        return res.status(200).json({ success: true, data: { status: 'expired' } })
      }
      return res.status(200).json({ success: true, data: { status: 'pending' } })
    }

    if (Number(captured.amount) !== REGISTRATION_FEE_PAISE) {
      return res.status(200).json({
        success: true,
        data: { status: 'amount_mismatch', message: 'Payment amount does not match the required fee.' },
      })
    }

    const marked = await markApplicationPaid({
      tenderId,
      userId,
      paymentId: captured.id,
      qrId,
      paymentMethod: captured.method || 'upi_qr',
      amountPaid: Number(captured.amount),
      rzpPayment: captured,
      ipAddress,
    })

    await closeQr(qrId).catch(() => {})

    return res.status(200).json({ success: true, data: { status: 'paid', paymentId: marked?.razorpayPaymentId || captured.id } })
  } catch (err) {
    console.error('checkQrStatus error:', err)
    return res.status(200).json({ success: true, data: { status: 'pending' } })
  }
}

// ── POST /api/payments/webhook ──────────────────────────────────────────────
// Razorpay server-to-server webhook callback.
// Strictly ignores/does NOT persist failed payments in DB.
// Stores payment & marks application Applied ONLY on verified capture events.
exports.handleWebhook = async (req, res) => {
  const ipAddress = getClientIp(req)
  try {
    const signature = req.headers['x-razorpay-signature']
    const valid = verifyWebhookSignature(req.rawBody, signature)
    if (!valid) {
      return res.status(400).json({ success: false, message: 'Invalid webhook signature.' })
    }

    const payloadBody = Buffer.isBuffer(req.body)
      ? JSON.parse(req.rawBody.toString('utf8'))
      : req.body

    const event = payloadBody?.event
    const payload = payloadBody?.payload || {}

    if (event === 'payment.captured' || event === 'order.paid' || event === 'qr_code.credited') {
      const payment = payload.payment?.entity
      const order = payload.order?.entity
      const qrCode = payload.qr_code?.entity

      if (!payment) {
        return res.status(200).json({ success: true })
      }

      const orderId = payment.order_id || order?.id || null
      let tenderId = payment.notes?.tenderId || order?.notes?.tenderId || qrCode?.notes?.tenderId
      let userId = payment.notes?.userId || order?.notes?.userId || qrCode?.notes?.userId

      // Fallback reconciliation via Razorpay API order/qr notes (if notes missing from payment entity)
      if ((!tenderId || !userId) && orderId && !MOCK_MODE) {
        const fetchedOrder = await fetchOrder(orderId).catch(() => null)
        tenderId = tenderId || fetchedOrder?.notes?.tenderId
        userId = userId || fetchedOrder?.notes?.userId
      }
      if ((!tenderId || !userId) && qrCode?.id && !MOCK_MODE) {
        const fetchedQr = await fetchQr(qrCode.id).catch(() => null)
        tenderId = tenderId || fetchedQr?.notes?.tenderId
        userId = userId || fetchedQr?.notes?.userId
      }

      if (!tenderId || !userId) {
        return res.status(200).json({ success: true })
      }

      const { entry } = await findApplicationEntry(tenderId, userId)
      if (!entry || entry.isPaid) {
        return res.status(200).json({ success: true })
      }

      if (Number(payment.amount) !== REGISTRATION_FEE_PAISE) {
        return res.status(200).json({ success: true })
      }

      await markApplicationPaid({
        tenderId,
        userId,
        orderId,
        paymentId: payment.id,
        qrId: qrCode?.id || null,
        paymentMethod: payment.method || 'razorpay_webhook',
        amountPaid: Number(payment.amount),
        rzpPayment: payment,
        ipAddress,
      })

      if (qrCode?.id) {
        await closeQr(qrCode.id).catch(() => {})
      }

      await PaymentEvent.log(
        event === 'order.paid' ? 'order_paid_webhook' : 'payment_captured_webhook',
        {
          tenderId,
          userId,
          razorpayOrderId: orderId || undefined,
          razorpayPaymentId: payment.id,
          amount: Number(payment.amount),
          ipAddress,
        }
      )

      return res.status(200).json({ success: true })
    }

    if (event === 'payment.failed') {
      // Clear any in-memory pending attempt — do NOT store failed payment details in DB!
      const payment = payload.payment?.entity
      const tenderId = payment?.notes?.tenderId
      const userId = payment?.notes?.userId
      if (tenderId && userId) {
        clearAttempt(tenderId, userId)
      }
      return res.status(200).json({ success: true })
    }

    return res.status(200).json({ success: true })
  } catch (err) {
    console.error('Razorpay webhook error:', err.message)
    return res.status(500).json({ success: false })
  }
}
