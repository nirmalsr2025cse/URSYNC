// src/utils/applicationValidation.js
//
// Strict mandatory field, format, and document validation shared across
// draft submission, Razorpay Order/QR creation, and final verification.
// Only "Additional Documents" and "Remarks" are optional; every other
// text field, numeric field, required upload, and digital signature must
// be valid before the user can proceed to ₹500 payment.

const REQUIRED_DOCUMENT_LABELS = [
  'PAN Card Upload',
  'GST Certificate Upload',
  'Registration Certificate',
  'Experience Certificate',
  'Financial Statement',
  'Technical Proposal',
  'Commercial Proposal',
]

const NAME_REGEX = /^[A-Za-z][A-Za-z .'-]{1,99}$/
const REG_NO_REGEX = /^[A-Za-z0-9/-]{6,25}$/
const GST_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MOBILE_REGEX = /^[6-9]\d{9}$/
const PORTAL_USER_ID_REGEX = /^[A-Za-z0-9._@-]{3,64}$/
const PIN_REGEX = /^[1-9][0-9]{5}$/
const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/

function cleanStr(val) {
  return val === null || val === undefined ? '' : String(val).trim()
}

function parsePositiveAmount(raw) {
  const cleaned = cleanStr(raw).replace(/,/g, '')
  if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) return NaN
  return parseFloat(cleaned)
}

function validateApplicationEntry({
  formData = {},
  documents = [],
  hasSignature = false,
  isEditMode = false,
} = {}) {
  const errors = {}

  const applicantName = cleanStr(formData.applicantName)
  if (!applicantName) errors.applicantName = 'Applicant name is required.'
  else if (!NAME_REGEX.test(applicantName)) errors.applicantName = 'Enter a valid applicant name (letters, spaces, ., \', -).'

  const fatherName = cleanStr(formData.fatherName)
  if (!fatherName) errors.fatherName = 'Father name is required.'
  else if (!NAME_REGEX.test(fatherName)) errors.fatherName = 'Enter a valid father name (letters, spaces, ., \', -).'

  const companyName = cleanStr(formData.companyName)
  if (!companyName) errors.companyName = 'Company name is required.'
  else if (companyName.length < 2 || companyName.length > 150) errors.companyName = 'Company name must be 2 to 150 characters.'

  const companyRegNo = cleanStr(formData.companyRegNo).toUpperCase()
  if (!companyRegNo) errors.companyRegNo = 'Company registration number is required.'
  else if (!REG_NO_REGEX.test(companyRegNo)) errors.companyRegNo = 'Enter a valid registration number (6-25 chars: letters, digits, -, /).'

  const gstNumber = cleanStr(formData.gstNumber).toUpperCase()
  if (!gstNumber) errors.gstNumber = 'GST number is required.'
  else if (!GST_REGEX.test(gstNumber)) errors.gstNumber = 'Enter a valid 15-character GSTIN (e.g. 33AABCU9603R1ZT).'

  const panNumber = cleanStr(formData.panNumber).toUpperCase()
  if (!panNumber) errors.panNumber = 'PAN number is required.'
  else if (!PAN_REGEX.test(panNumber)) errors.panNumber = 'Enter a valid 10-character PAN (e.g. ABCDE1234F).'

  const email = cleanStr(formData.email)
  if (!email) errors.email = 'Email address is required.'
  else if (!EMAIL_REGEX.test(email)) errors.email = 'Enter a valid email address.'

  const mobile = cleanStr(formData.mobile).replace(/\s+/g, '')
  if (!mobile) errors.mobile = 'Mobile number is required.'
  else if (!MOBILE_REGEX.test(mobile)) errors.mobile = 'Enter a valid 10-digit Indian mobile number starting with 6-9.'

  const alternateMobile = cleanStr(formData.alternateMobile).replace(/\s+/g, '')
  if (!alternateMobile) errors.alternateMobile = 'Alternate mobile number is required.'
  else if (!MOBILE_REGEX.test(alternateMobile)) errors.alternateMobile = 'Enter a valid 10-digit alternate mobile number starting with 6-9.'
  else if (mobile && alternateMobile === mobile) errors.alternateMobile = 'Alternate mobile number must be different from primary mobile.'

  const portalUserId = cleanStr(formData.userId)
  if (!portalUserId) errors.userId = 'Portal User ID is required.'
  else if (!PORTAL_USER_ID_REGEX.test(portalUserId)) errors.userId = 'User ID must be 3-64 characters (letters, digits, ., _, @, -).'

  const address = cleanStr(formData.address)
  if (!address) errors.address = 'Registered office address is required.'
  else if (address.length < 10) errors.address = 'Address must be at least 10 characters long.'

  const district = cleanStr(formData.district)
  if (!district) errors.district = 'District is required.'

  const state = cleanStr(formData.state)
  if (!state) errors.state = 'State is required.'

  const pinCode = cleanStr(formData.pinCode).replace(/\s+/g, '')
  if (!pinCode) errors.pinCode = 'PIN code is required.'
  else if (!PIN_REGEX.test(pinCode)) errors.pinCode = 'Enter a valid 6-digit Indian PIN code.'

  const bidAmountNum = parsePositiveAmount(formData.bidAmount)
  if (!cleanStr(formData.bidAmount)) errors.bidAmount = 'Bid amount is required.'
  else if (Number.isNaN(bidAmountNum) || bidAmountNum <= 0) errors.bidAmount = 'Enter a valid bid amount greater than 0.'

  const emdAmountNum = parsePositiveAmount(formData.emdAmount)
  if (!cleanStr(formData.emdAmount)) errors.emdAmount = 'EMD amount is required.'
  else if (Number.isNaN(emdAmountNum) || emdAmountNum <= 0) errors.emdAmount = 'Enter a valid EMD amount greater than 0.'

  const securityDepositNum = parsePositiveAmount(formData.securityDeposit)
  if (!cleanStr(formData.securityDeposit)) errors.securityDeposit = 'Security deposit amount is required.'
  else if (Number.isNaN(securityDepositNum) || securityDepositNum <= 0) errors.securityDeposit = 'Enter a valid security deposit amount greater than 0.'

  const expStr = cleanStr(formData.experienceYears)
  if (!expStr) errors.experienceYears = 'Experience (years) is required.'
  else if (!/^\d+$/.test(expStr) || Number(expStr) < 0 || Number(expStr) > 100) {
    errors.experienceYears = 'Enter valid experience years (whole number 0 to 100).'
  }

  const prevGovtProjects = cleanStr(formData.prevGovtProjects)
  if (!prevGovtProjects) errors.prevGovtProjects = 'Previous government projects detail is required.'
  else if (prevGovtProjects.length < 5) errors.prevGovtProjects = 'Enter at least 5 characters describing previous projects.'

  const technicalQual = cleanStr(formData.technicalQual)
  if (!technicalQual) errors.technicalQual = 'Technical qualification is required.'
  else if (technicalQual.length < 5) errors.technicalQual = 'Enter at least 5 characters describing technical qualifications.'

  const financialCapacity = cleanStr(formData.financialCapacity)
  if (!financialCapacity) errors.financialCapacity = 'Financial capacity is required.'
  else if (financialCapacity.length < 5) errors.financialCapacity = 'Enter at least 5 characters describing financial capacity.'

  if (!isEditMode && !formData.acceptTerms) {
    errors.acceptTerms = 'You must accept the terms and conditions.'
  }

  const uploadedLabels = new Set((documents || []).map((d) => d?.label).filter(Boolean))
  REQUIRED_DOCUMENT_LABELS.forEach((label) => {
    if (!uploadedLabels.has(label)) {
      errors[`doc:${label}`] = `${label} is required.`
    }
  })

  if (!hasSignature) {
    errors.digitalSignature = 'Digital Signature file upload is required.'
  }

  const applicantSignature = cleanStr(formData.applicantSignature)
  if (!applicantSignature) errors.applicantSignature = 'Applicant signature name is required.'
  else if (!NAME_REGEX.test(applicantSignature)) errors.applicantSignature = 'Enter a valid applicant signature full name.'

  const declarationDate = cleanStr(formData.declarationDate)
  if (!declarationDate || !DATE_YMD_REGEX.test(declarationDate)) {
    errors.declarationDate = 'Declaration date is required.'
  }

  const errorKeys = Object.keys(errors)
  return {
    valid: errorKeys.length === 0,
    errors,
    message: errorKeys.length
      ? 'Please complete and validate all mandatory application fields and required uploads before proceeding.'
      : null,
  }
}

module.exports = {
  REQUIRED_DOCUMENT_LABELS,
  validateApplicationEntry,
}
