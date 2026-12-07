// src/models/ConflictMessage.js
// Stores discussion messages attached to tender conflicts (purely additive).
const mongoose = require('mongoose')
const { Schema } = mongoose

const conflictMessageSchema = new Schema(
  {
    conflictId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    senderEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    senderName: {
      type: String,
      required: true,
      trim: true,
    },
    senderRole: {
      type: String,
      required: true,
      trim: true,
    },
    senderDepartmentId: {
      type: Schema.Types.ObjectId,
      ref: 'Department',
      default: null,
    },
    senderDepartmentName: {
      type: String,
      default: '',
      trim: true,
    },
    senderTag: {
      type: String,
      required: true,
      trim: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    readBy: [
      {
        type: String,
        trim: true,
        lowercase: true,
      },
    ],
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'conflict_messages',
  }
)

// Compound index for fast conflict chat retrieval and cursor pagination
conflictMessageSchema.index({ conflictId: 1, createdAt: 1 })

module.exports = mongoose.model('ConflictMessage', conflictMessageSchema)
