// src/models/Notification.js
const mongoose = require('mongoose')
const { Schema } = mongoose

const notificationSchema = new Schema(
  {
    recipientUserId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    recipientDepartment: {
      type: String,
      trim: true,
      index: true,
    },
    recipientRole: {
      type: String,
      trim: true,
      enum: ['department_head', 'administrator', 'all'],
      default: 'department_head',
      index: true,
    },
    conflictId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    type: {
      type: String,
      required: true,
      enum: [
        'PLAN_APPROVAL_REQUEST',
        'PLAN_APPROVED_BY_PEER',
        'PLAN_REJECTED_BY_PEER',
        'ALL_DEPTS_APPROVED',
        'ADMIN_APPROVED',
        'ADMIN_REJECTED',
        'ADMIN_RECHECK',
      ],
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
    },
    planId: {
      type: String,
      trim: true,
    },
    planTitle: {
      type: String,
      trim: true,
    },
    proposedBy: {
      type: String,
      trim: true,
    },
    proposedDepartment: {
      type: String,
      trim: true,
    },
    actionRequired: {
      type: Boolean,
      default: false,
    },
    reason: {
      type: String,
      trim: true,
      default: '',
    },
    status: {
      type: String,
      enum: ['unread', 'read', 'acted'],
      default: 'unread',
      index: true,
    },
    dedupKey: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    metadata: {
      type: Object,
      default: {},
    },
  },
  {
    timestamps: true,
    collection: 'notifications',
  }
)

module.exports = mongoose.model('Notification', notificationSchema)
