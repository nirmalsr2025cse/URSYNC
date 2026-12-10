// src/controllers/tempBidderApplicationController.js
const mongoose = require('mongoose')
const TempBidderApplication = require('../models/TempBidderApplication')
const Tender = require('../models/Tender')
const BiddersList = require('../models/BiddersList')
const { getBucket, uploadBufferToGridFS, deleteGridFSFileSafe } = require('../config/gridfs')
const { notifyPaymentConfirmed } = require('../services/applicantNotificationService')
const { validateApplicationEntry } = require('../utils/applicationValidation')

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf']

function checkTenderOpenForDraft(tender) {
  if (!tender || tender.isDeleted) {
    return 'Tender not found.'
  }
  if (tender.isCancelled) {
    return 'This tender has been cancelled.'
  }
  if (tender.status && String(tender.status).toLowerCase() === 'closed') {
    return 'This tender is closed.'
  }
  const now = new Date()
  if (tender.applicationDeadline && new Date(tender.applicationDeadline) < now) {
    return 'The application deadline for this tender has passed.'
  }
  if (tender.applicationEndDate && new Date(tender.applicationEndDate) < now) {
    return 'The application window for this tender has closed.'
  }
  return null
}

// ── Save (create-or-update) the current user's in-progress/pending application
exports.saveApplication = async (req, res) => {
  try {
    const { tenderId } = req.params
    const userId = req.user._id

    if (!mongoose.Types.ObjectId.isValid(tenderId)) {
      return res.status(400).json({ success: false, message: 'Invalid tender identifier.' })
    }

    const tender = await Tender.findById(tenderId)
      .select('_id departmentId isDeleted isCancelled status applicationDeadline applicationEndDate')
    const closedReason = checkTenderOpenForDraft(tender)
    if (closedReason) {
      return res.status(tender ? 409 : 404).json({ success: false, message: closedReason })
    }

    const alreadyPaid = await BiddersList.exists({
      tenderId,
      applications: { $elemMatch: { userId, isPaid: true } },
    })
    if (alreadyPaid) {
      return res.status(409).json({ success: false, message: 'You have already paid and applied for this tender.' })
    }

    let formData = {}
    try {
      formData = req.body.formData ? JSON.parse(req.body.formData) : {}
    } catch {
      return res.status(400).json({ success: false, message: 'Invalid formData JSON.' })
    }

    let removedDocLabels = []
    try {
      removedDocLabels = req.body.removedDocLabels ? JSON.parse(req.body.removedDocLabels) : []
      if (!Array.isArray(removedDocLabels)) removedDocLabels = []
    } catch {
      removedDocLabels = []
    }
    const signatureRemoved = String(req.body.signatureRemoved || '') === 'true'
    const requestedStatus = req.body.applicationStatus === 'Saved' ? 'Saved' : 'Pending'

    let tempDoc = await TempBidderApplication.findOne({ tenderId })
    if (!tempDoc) {
      tempDoc = new TempBidderApplication({
        tenderId,
        departmentId: tender.departmentId,
        applications: [],
      })
    }

    const existingEntry = tempDoc.applications.find(
      (a) => String(a.userId) === String(userId)
    )

    // Migrate fields/files from any legacy unpaid BiddersList entry if user had one
    // from an earlier run so editing/resuming works cleanly in TempBidderApplication.
    let legacyEntry = null
    if (!existingEntry) {
      const legacyDoc = await BiddersList.findOne({
        tenderId,
        applications: { $elemMatch: { userId, isPaid: { $ne: true } } },
      })
      if (legacyDoc) {
        legacyEntry = legacyDoc.applications.find((a) => String(a.userId) === String(userId) && !a.isPaid) || null
      }
    }

    const applicationId = existingEntry
      ? existingEntry.applicationId
      : (legacyEntry ? legacyEntry.applicationId : new mongoose.Types.ObjectId())

    const files = req.files || {}
    const newDocuments = []
    let newSignature = null

    for (const fieldName of Object.keys(files)) {
      const uploaded = files[fieldName] && files[fieldName][0]
      if (!uploaded) continue

      if (!ALLOWED_MIME_TYPES.includes(uploaded.mimetype)) {
        return res.status(400).json({
          success: false,
          message: `Unsupported file type for "${fieldName}". Only JPG, PNG, or PDF allowed.`,
        })
      }

      const fileId = await uploadBufferToGridFS(
        uploaded.buffer,
        `${fieldName}-${userId}-${Date.now()}`,
        uploaded.mimetype,
        {
          userId: String(userId),
          tenderId: String(tenderId),
          applicationId: String(applicationId),
          label: fieldName,
          originalName: uploaded.originalname,
        }
      )

      if (fieldName === 'signature') {
        newSignature = {
          fileId,
          contentType: uploaded.mimetype,
          originalName: uploaded.originalname,
        }
      } else {
        newDocuments.push({
          label: fieldName,
          fileId,
          originalName: uploaded.originalname,
          contentType: uploaded.mimetype,
          size: uploaded.size,
        })
      }
    }

    const now = new Date()
    const applicationDate = now.toISOString().slice(0, 10)

    if (existingEntry) {
      existingEntry.formData = { ...existingEntry.formData, ...formData }

      if (removedDocLabels.length) {
        existingEntry.documents = existingEntry.documents.filter((doc) => {
          if (removedDocLabels.includes(doc.label)) {
            deleteGridFSFileSafe(doc.fileId)
            return false
          }
          return true
        })
      }

      newDocuments.forEach((doc) => {
        const idx = existingEntry.documents.findIndex((d) => d.label === doc.label)
        if (idx >= 0) {
          deleteGridFSFileSafe(existingEntry.documents[idx].fileId)
          existingEntry.documents[idx] = doc
        } else {
          existingEntry.documents.push(doc)
        }
      })

      if (signatureRemoved && !newSignature && existingEntry.signatureFileId) {
        deleteGridFSFileSafe(existingEntry.signatureFileId)
        existingEntry.signatureFileId = null
        existingEntry.signatureContentType = null
        existingEntry.signatureOriginalName = null
      }

      if (newSignature) {
        deleteGridFSFileSafe(existingEntry.signatureFileId)
        existingEntry.signatureFileId = newSignature.fileId
        existingEntry.signatureContentType = newSignature.contentType
        existingEntry.signatureOriginalName = newSignature.originalName
      }

      existingEntry.applicationStatus = requestedStatus
      existingEntry.applicationTime = now
      existingEntry.applicationDate = applicationDate
    } else {
      let mergedDocs = legacyEntry?.documents ? [...legacyEntry.documents] : []
      if (removedDocLabels.length) {
        mergedDocs = mergedDocs.filter((doc) => !removedDocLabels.includes(doc.label))
      }
      newDocuments.forEach((doc) => {
        const idx = mergedDocs.findIndex((d) => d.label === doc.label)
        if (idx >= 0) mergedDocs[idx] = doc
        else mergedDocs.push(doc)
      })

      tempDoc.applications.push({
        applicationId,
        userId,
        formData: legacyEntry ? { ...legacyEntry.formData, ...formData } : formData,
        documents: mergedDocs,
        signatureFileId: newSignature?.fileId || (signatureRemoved ? null : legacyEntry?.signatureFileId || null),
        signatureContentType: newSignature?.contentType || (signatureRemoved ? null : legacyEntry?.signatureContentType || null),
        signatureOriginalName: newSignature?.originalName || (signatureRemoved ? null : legacyEntry?.signatureOriginalName || null),
        isPaid: false,
        paymentId: null,
        applicationStatus: requestedStatus,
        applicationDate,
        applicationTime: now,
      })

      if (legacyEntry) {
        const updatedLegacy = await BiddersList.findOneAndUpdate(
          { tenderId },
          { $pull: { applications: { userId, isPaid: { $ne: true } } } },
          { new: true }
        )
        if (updatedLegacy && (!updatedLegacy.applications || updatedLegacy.applications.length === 0)) {
          await BiddersList.deleteOne({ _id: updatedLegacy._id })
        }
      }
    }

    await tempDoc.save()

    return res.status(200).json({
      success: true,
      message: 'Application saved as Pending.',
      data: { applicationId, applicationStatus: requestedStatus },
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to save application', error: err.message })
  }
}

// ── Load the current user's saved/pending (unpaid) application for this tender
exports.getApplication = async (req, res) => {
  try {
    const { tenderId } = req.params
    const userId = req.user._id

    let entry = null
    const tempDoc = await TempBidderApplication.findOne(
      { tenderId, 'applications.userId': userId },
      { 'applications.$': 1 }
    ).lean()

    if (tempDoc?.applications?.length) {
      entry = tempDoc.applications[0]
    } else {
      // Fallback for legacy unpaid entries still sitting in bidderlists
      const unpaidBidderDoc = await BiddersList.findOne(
        { tenderId, applications: { $elemMatch: { userId, isPaid: { $ne: true } } } },
        { 'applications.$': 1 }
      ).lean()
      if (unpaidBidderDoc?.applications?.length && !unpaidBidderDoc.applications[0].isPaid) {
        entry = unpaidBidderDoc.applications[0]
      }
    }

    if (!entry) {
      return res.status(200).json({ success: true, data: null })
    }

    const toFileMeta = (d) => ({
      label: d.label,
      originalName: d.originalName,
      contentType: d.contentType,
      size: d.size,
      url: `/temp-applications/file/${d.fileId}`,
    })

    return res.status(200).json({
      success: true,
      data: {
        applicationId: entry.applicationId,
        formData: entry.formData || {},
        documents: (entry.documents || []).map(toFileMeta),
        signatureUrl: entry.signatureFileId
          ? `/temp-applications/file/${entry.signatureFileId}`
          : null,
        signatureContentType: entry.signatureContentType || null,
        signatureOriginalName: entry.signatureOriginalName || null,
        isPaid: Boolean(entry.isPaid),
        paymentId: entry.paymentId || null,
        applicationStatus: entry.applicationStatus || 'Pending',
        applicationDate: entry.applicationDate,
        applicationSubmissionDateTime: entry.applicationSubmissionDateTime,
      },
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load application', error: err.message })
  }
}

// ── Stream a single stored file back — used when the user CLICKS a
// document/signature thumbnail to view/open it. Nothing is loaded fully
// into memory; it's piped straight from GridFS to the response.
exports.getFile = async (req, res) => {
  try {
    const { fileId } = req.params
    if (!mongoose.Types.ObjectId.isValid(fileId)) {
      return res.status(400).json({ success: false, message: 'Invalid file id.' })
    }
    const _id = new mongoose.Types.ObjectId(fileId)

    const filesColl = mongoose.connection.db.collection('bidderDocuments.files')
    const fileDoc = await filesColl.findOne({ _id })
    if (!fileDoc) {
      return res.status(404).json({ success: false, message: 'File not found.' })
    }

    // Ownership check using the metadata saved at upload time (userId,
    // tenderId, applicationId, label — see uploadBufferToGridFS call in
    // saveApplication). Only the bidder who uploaded it, or staff/reviewer
    // roles, may view it. 'tender_authority' and 'department_head' are
    // included here because ApplicantDetails.jsx/ApplicationApplicants.jsx
    // let both roles review a bidder's submitted/finalized documents —
    // tender_authority via bidderlists, department_head via the finalbidders
    // snapshot (see approvedController.js's BIDDER_LIST_MODEL_BY_ROLE).
    // Without department_head here, every file request from that role's
    // read-only Bidders-tab review page 403s even though the department
    // head is legitimately supposed to see the finalized bidder's
    // documents. Adjust this list if other roles also need file access.
    const requesterId = String(req.user._id)
    const ownerId = fileDoc.metadata?.userId
    const isOwner = ownerId && ownerId === requesterId
    const isStaff = ['admin', 'tender_authority', 'department_head'].includes(req.role)

    if (!isOwner && !isStaff) {
      return res.status(403).json({ success: false, message: 'You do not have access to this file.' })
    }

    // Fall back to application/pdf (not application/octet-stream) — this
    // endpoint only ever serves jpeg/png/pdf, and octet-stream is exactly
    // what makes browsers force a download instead of rendering inline.
    // If you're hitting the download issue, check this in DevTools →
    // Network → this request's response headers: if Content-Type came
    // back as application/octet-stream, fileDoc.contentType was empty,
    // meaning the file was uploaded before contentType was being set
    // correctly and needs to be re-uploaded.
    const contentType = fileDoc.contentType || 'application/pdf'
    res.set('Content-Type', contentType)

    // "inline" lets images render and PDFs open in-browser instead of
    // forcing a download prompt — matches "show the document on click".
    // A bare `inline` with no filename is unreliable in some browsers;
    // always include one.
    const rawName = fileDoc.filename || fileDoc.metadata?.originalName || 'document'
    const safeFilename = String(rawName).replace(/["\\;]/g, '_')
    res.set('Content-Disposition', `inline; filename="${safeFilename}"`)

    // Make sure nothing upstream (proxy/helmet/CDN) sniffs a different
    // type and rewrites this into an attachment.
    res.set('X-Content-Type-Options', 'nosniff')

    const downloadStream = getBucket().openDownloadStream(_id)
    downloadStream.on('error', () => {
      if (!res.headersSent) res.status(404).json({ success: false, message: 'File not found.' })
    })
    downloadStream.pipe(res)
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to fetch file', error: err.message })
  }
}

// ── Validate & prepare the pending application for ₹500 checkout ─────────
// NOTE: Does NOT move into `bidderlists` or mark Applied!
// Only successful ₹500 payment (via Razorpay verify / QR / webhook) moves
// the application into `bidderlists` and sends the confirmation email.
exports.submitApplication = async (req, res) => {
  try {
    const { tenderId } = req.params
    const userId = req.user._id

    if (!mongoose.Types.ObjectId.isValid(tenderId)) {
      return res.status(400).json({ success: false, message: 'Invalid tender identifier.' })
    }

    const tender = await Tender.findById(tenderId)
      .select('_id isDeleted isCancelled status applicationDeadline applicationEndDate')
    const closedReason = checkTenderOpenForDraft(tender)
    if (closedReason) {
      return res.status(tender ? 409 : 404).json({ success: false, message: closedReason })
    }

    const alreadyPaid = await BiddersList.exists({
      tenderId,
      applications: { $elemMatch: { userId, isPaid: true } },
    })
    if (alreadyPaid) {
      return res.status(409).json({ success: false, message: 'You have already paid and applied for this tender.' })
    }

    const tempDoc = await TempBidderApplication.findOne({ tenderId, 'applications.userId': userId })
    if (!tempDoc) {
      return res.status(404).json({ success: false, message: 'Application not found. Please save your application first.' })
    }
    const entry = tempDoc.applications.find((a) => String(a.userId) === String(userId))
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Application not found. Please save your application first.' })
    }

    const validation = validateApplicationEntry({
      formData: entry.formData || {},
      documents: entry.documents || [],
      hasSignature: Boolean(entry.signatureFileId),
      isEditMode: false,
    })

    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: validation.message,
        errors: validation.errors,
      })
    }

    entry.applicationStatus = 'Pending'
    entry.applicationTime = new Date()
    await tempDoc.save()

    return res.status(200).json({
      success: true,
      message: 'Application validated and ready for ₹500 payment.',
      data: {
        applicationId: entry.applicationId,
        applicationStatus: 'Pending',
      },
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to prepare application', error: err.message })
  }
}

// ── Mark a saved draft explicitly as Pending when user clicks "Pay Later" ─
exports.markPayLater = async (req, res) => {
  try {
    const { tenderId } = req.params
    const userId = req.user._id

    if (!mongoose.Types.ObjectId.isValid(tenderId)) {
      return res.status(400).json({ success: false, message: 'Invalid tender identifier.' })
    }

    const tempDoc = await TempBidderApplication.findOne({ tenderId, 'applications.userId': userId })
    if (tempDoc) {
      const entry = tempDoc.applications.find((a) => String(a.userId) === String(userId))
      if (entry) {
        entry.applicationStatus = 'Pending'
        entry.applicationTime = new Date()
        await tempDoc.save()
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Application stored as Pending in your Open tenders list.',
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to mark Pay Later', error: err.message })
  }
}

// ── Discard an unpaid pending draft + its temporary GridFS files ──────────
// Triggered when the user clicks Cancel / "Cancel & Go Back" -> "Don't Save".
// Never removes paid/applied records.
exports.discardApplication = async (req, res) => {
  try {
    const { tenderId } = req.params
    const userId = req.user._id

    if (!mongoose.Types.ObjectId.isValid(tenderId)) {
      return res.status(400).json({ success: false, message: 'Invalid tender identifier.' })
    }

    const paidExists = await BiddersList.exists({
      tenderId,
      applications: { $elemMatch: { userId, isPaid: true } },
    })
    if (paidExists) {
      return res.status(409).json({
        success: false,
        message: 'Paid applications cannot be discarded.',
      })
    }

    const tempDoc = await TempBidderApplication.findOne({ tenderId, 'applications.userId': userId })
    if (tempDoc) {
      const entry = tempDoc.applications.find((a) => String(a.userId) === String(userId))
      if (entry) {
        ;(entry.documents || []).forEach((doc) => {
          if (doc?.fileId) deleteGridFSFileSafe(doc.fileId)
        })
        if (entry.signatureFileId) {
          deleteGridFSFileSafe(entry.signatureFileId)
        }
      }
      tempDoc.applications = tempDoc.applications.filter(
        (a) => String(a.userId) !== String(userId)
      )
      if (tempDoc.applications.length === 0) {
        await TempBidderApplication.deleteOne({ _id: tempDoc._id })
      } else {
        await tempDoc.save()
      }
    }

    // Also clean up any legacy unpaid row if one existed for this user+tender
    const legacyDoc = await BiddersList.findOne({
      tenderId,
      applications: { $elemMatch: { userId, isPaid: { $ne: true } } },
    })
    if (legacyDoc) {
      const entry = legacyDoc.applications.find((a) => String(a.userId) === String(userId) && !a.isPaid)
      if (entry) {
        ;(entry.documents || []).forEach((doc) => {
          if (doc?.fileId) deleteGridFSFileSafe(doc.fileId)
        })
        if (entry.signatureFileId) {
          deleteGridFSFileSafe(entry.signatureFileId)
        }
        legacyDoc.applications = legacyDoc.applications.filter(
          (a) => !(String(a.userId) === String(userId) && !a.isPaid)
        )
        if (legacyDoc.applications.length === 0) {
          await BiddersList.deleteOne({ _id: legacyDoc._id })
        } else {
          await legacyDoc.save()
        }
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Entered application details discarded.',
    })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to discard application', error: err.message })
  }
}

// ── Mark an application as paid (legacy endpoint, kept compatible) ────────
exports.markPaid = async (req, res) => {
  try {
    const { tenderId } = req.params
    const userId = req.user._id
    const { paymentId } = req.body

    if (!paymentId) {
      return res.status(400).json({ success: false, message: 'paymentId is required.' })
    }

    const updated = await BiddersList.findOneAndUpdate(
      { tenderId, 'applications.userId': userId },
      {
        $set: {
          'applications.$.isPaid': true,
          'applications.$.paymentId': paymentId,
          'applications.$.razorpayPaymentId': paymentId,
          'applications.$.paymentStatus': 'Paid',
          'applications.$.paidAt': new Date(),
        },
      },
      { new: true }
    )

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Submitted application not found for this tender.' })
    }

    try {
      const [tenderDoc, paidEntry] = [
        await Tender.findById(tenderId).select('title tenderCode').lean(),
        updated.applications.find((a) => String(a.userId) === String(userId)),
      ]
      if (tenderDoc && paidEntry) {
        await notifyPaymentConfirmed(tenderDoc, paidEntry, req.user)
      }
    } catch (mailErr) {
      console.error('markPaid notifyPaymentConfirmed error:', mailErr)
    }

    return res.status(200).json({ success: true, message: 'Application marked as paid.' })
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to mark application paid', error: err.message })
  }
}