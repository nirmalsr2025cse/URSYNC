// src/models/Payment.js
//
// Stores verified, SUCCEEDED ₹500 tender registration fee payments mapped strictly
// to `applicationId` (plus tenderId and userId). Failed or unpaid checkout
// attempts are NEVER persisted to this collection.

const mongoose = require('mongoose')
const { Schema } = mongoose

const paymentSchema = new Schema(
  {
    applicationId: {
      type: Schema.Types.ObjectId,
      required: true,
      unique: true,
      index: true,
    },
    tenderId: {
      type: Schema.Types.ObjectId,
      ref: 'Tender',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    tenderCode: { type: String, default: '' },

    razorpayPaymentId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    razorpayOrderId: { type: String, default: null, index: true },
    razorpayQrId: { type: String, default: null, index: true },
    razorpaySignature: { type: String, default: null },

    amount: { type: Number, required: true }, // in paise (50000 for ₹500)
    currency: { type: String, default: 'INR' },
    method: { type: String, default: 'razorpay' },
    status: {
      type: String,
      enum: ['Paid'],
      default: 'Paid',
      required: true,
    },

    // Captured payer details returned by Razorpay (updated if user changed them on Checkout)
    payerEmail: { type: String, default: null },
    payerContact: { type: String, default: null },
    vpa: { type: String, default: null },
    bank: { type: String, default: null },
    wallet: { type: String, default: null },
    cardLast4: { type: String, default: null },
    cardNetwork: { type: String, default: null },
    acquirerData: { type: Schema.Types.Mixed, default: null },
    fee: { type: Number, default: null },
    tax: { type: Number, default: null },

    paidAt: { type: Date, default: Date.now },
    verifiedAt: { type: Date, default: Date.now },
    ipAddress: { type: String, default: null },
  },
  { timestamps: true }
)

module.exports = mongoose.model('Payment', paymentSchema, 'payments')
