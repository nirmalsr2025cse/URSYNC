// src/routes/paymentRoutes.js
const express = require('express')
const router = express.Router()

const authMiddleware = require('../middleware/authMiddleware')
const {
  getApplicationSummary,
  createCheckoutOrder,
  verifyCheckoutPayment,
  getPaymentStatus,
  createQr,
  checkQrStatus,
  handleWebhook,
} = require('../controllers/paymentController')

// GET /api/payments/application/:tenderId
// Validates eligibility + loads ₹500 registration summary for the application.
router.get('/application/:tenderId', authMiddleware, getApplicationSummary)

// POST /api/payments/order/:tenderId
// Creates (or reuses) a fixed ₹500 Razorpay Order (Standard Checkout).
router.post('/order/:tenderId', authMiddleware, createCheckoutOrder)

// POST /api/payments/verify/:tenderId
// Verifies Razorpay Checkout signature + payment capture via Razorpay API.
router.post('/verify/:tenderId', authMiddleware, verifyCheckoutPayment)

// GET /api/payments/status/:tenderId
// Checks live payment status (also reconciles against Razorpay order payments).
router.get('/status/:tenderId', authMiddleware, getPaymentStatus)

// Legacy UPI QR routes preserved for compatibility
router.post('/qr/:tenderId', authMiddleware, createQr)
router.get('/qr/:tenderId/status', authMiddleware, checkQrStatus)

// POST /api/payments/webhook
// Razorpay server-to-server webhook callback (mounted with express.raw() in app.js).
router.post('/webhook', handleWebhook)

module.exports = router
