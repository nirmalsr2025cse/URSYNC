// src/models/Conflict.js
const mongoose = require('mongoose')
const { Schema } = mongoose

const planSubSchema = new Schema(
  {
    id: { type: String, required: true }, // e.g. "PLAN-1"
    rank: { type: Number, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    effectiveness: { type: Number, required: true },
    score: { type: Number, required: true },
    tag: { type: String, default: 'Good' },
    tagColor: { type: String, default: 'bg-emerald-100 text-emerald-700' },
    rankColor: { type: String, default: 'bg-emerald-500' },
    planType: { type: String, required: true },
    effortLevel: { type: String, default: 'Medium' },
    riskReduction: { type: String, default: '-85%' },
    delayDays: { type: Number, default: 0 },
    costImpact: { type: String, default: 'None' },
    resourceImpact: { type: String, default: 'Low' },
    targetProject: { type: String, default: 'Both' },
    currentStartDate: { type: Date },
    proposedStartDate: { type: Date },
    proposedClosingDate: { type: Date },
    reasons: [{ type: String }],
    isTopPlan: { type: Boolean, default: false },
    isTop5: { type: Boolean, default: false },
    preservesPreviousConflict: { type: Boolean, default: false },
    supersedesPreviousConflict: { type: Boolean, default: false },
    relatedConflictId: { type: String, default: null },
    bufferGapDays: { type: Number, default: 0 },
    ongoingAnalysis: {
      hasOngoing: { type: Boolean, default: false },
      ongoingTendersList: [{ type: Schema.Types.Mixed }],
      whyPostponed: { type: String, default: null },
      bufferGapDays: { type: Number, default: 0 },
    },
    ongoingTenders: [
      {
        tenderCode: { type: String },
        name: { type: String },
        department: { type: String },
        startDate: { type: Date },
        closingDate: { type: Date },
        status: { type: String, default: 'Ongoing on Site' },
      },
    ],
    remainingTenders: [
      {
        tenderCode: { type: String },
        name: { type: String },
        department: { type: String },
        originalStartDate: { type: Date },
        proposedStartDate: { type: Date },
        proposedClosingDate: { type: Date },
        postponedDays: { type: Number, default: 0 },
        gapDays: { type: Number, default: 0 },
        reason: { type: String },
      },
    ],
    scheduleType: {
      type: String,
      enum: ['Sequential', 'DaySplitting', 'TimeSplitting', 'Standard', 'DynamicPhased'],
      default: 'Standard',
    },
    sequentialSteps: [
      {
        step: { type: Number },
        project: { type: String },
        task: { type: String },
        startDate: { type: Date },
        endDate: { type: Date },
        note: { type: String },
      },
    ],
    daySchedule: [
      {
        dayLabel: { type: String },
        project: { type: String },
        mode: { type: String, default: 'Exclusive' },
        activity: { type: String },
        color: { type: String },
      },
    ],
    timeSchedule: [
      {
        slot: { type: String },
        timeRange: { type: String },
        project: { type: String },
        activity: { type: String },
      },
    ],
    tender1Schedule: { type: Schema.Types.Mixed },
    tender2Schedule: { type: Schema.Types.Mixed },
    ongoingWarningSlide: { type: String, default: null },
    multiPhaseSchedule: [
      {
        phaseIndex: { type: Number },
        phaseTitle: { type: String },
        phaseBadge: { type: String },
        startDate: { type: Date },
        endDate: { type: Date },
        durationDays: { type: Number },
        executionMode: { type: String },
        description: { type: String },
        sectorAllocations: [
          {
            tenderCode: { type: String },
            name: { type: String },
            department: { type: String },
            sectorName: { type: String },
            workingWindow: { type: String },
            dailyHours: { type: String },
            activity: { type: String },
          },
        ],
        isZoneSwap: { type: Boolean, default: false },
        swapMilestoneNote: { type: String },
      },
    ],
    multiTenderChain: [
      {
        tenderCode: { type: String },
        name: { type: String },
        department: { type: String },
        startDate: { type: Date },
        closingDate: { type: Date },
        overlapRelation: { type: String },
      },
    ],
  },
  { _id: false, strict: false }
)

const tenderSnapshotSchema = new Schema(
  {
    tenderId: { type: Schema.Types.ObjectId, ref: 'Tender' },
    tenderCode: { type: String, required: true },
    name: { type: String, required: true },
    department: { type: String, default: 'Unknown' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    category: { type: String, default: 'Works' },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category' },
    district: { type: String, default: 'Unknown' },
    districtId: { type: Schema.Types.ObjectId, ref: 'District' },
    location: { type: String, default: '' },
    taluk: { type: String, default: '' },
    village: { type: String, default: '' },
    latitude: { type: Number },
    longitude: { type: Number },
    startDate: { type: Date, required: true },
    closingDate: { type: Date, required: true },
    duration: { type: String, default: '' },
    estimatedValue: { type: Number, default: 0 },
    isStarted: { type: Boolean, default: false },
    canReschedule: { type: Boolean, default: true },
    transferredFromConflictId: { type: String, default: null },
    lockedReason: { type: String, default: null },
    workingTimeRange: { type: String, default: null },
    dailyShift: { type: String, default: null },
    workingHoursPerDay: { type: String, default: null },
    workingDays: { type: String, default: null },
    workMode: { type: String, default: null },
    workZone: { type: String, default: null },
    executionPhase: { type: String, default: null },
    bufferGapDays: { type: Number, default: 0 },
  },
  { _id: false, strict: false }
)

const conflictSchema = new Schema(
  {
    conflictId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    }, // e.g. "CNF-1001"
    pairKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    }, // e.g. "TN/HWY/2026/001__TN/TWAD/2026/001"
    signature: {
      type: String,
      required: true,
      trim: true,
    },

    status: {
      type: String,
      enum: ['Active', 'Pending', 'Requested', 'Resolved', 'Rejected', 'Rechecking', 'Deleted'],
      default: 'Active',
      index: true,
    },
    deletedAt: { type: Date, default: null },
    deletedReason: { type: String, default: null },
    supersededByConflictId: { type: String, default: null },

    relatedConflictId: {
      type: String,
      default: null,
      trim: true,
      index: true,
    },
    relatedConflictReason: { type: String, default: null },
    isRelatedConflict: { type: Boolean, default: false },
    autoRejectedDueToOngoing: { type: Boolean, default: false },
    hasOngoingTender: { type: Boolean, default: false },
    ongoingWarningSlide: { type: String, default: null },
    ongoingTenderCodes: [{ type: String }],
    hasMultiTenderChain: { type: Boolean, default: false },
    chainDescription: { type: String, default: null },
    multiTenderChain: [
      {
        tenderCode: { type: String },
        name: { type: String },
        department: { type: String },
        startDate: { type: Date },
        closingDate: { type: Date },
        overlapRelation: { type: String },
      },
    ],

    transferredTenders: [
      {
        tenderCode: { type: String },
        tenderName: { type: String },
        fromConflictId: { type: String },
        transferredAt: { type: Date, default: Date.now },
        reason: { type: String },
      },
    ],
    resolvedAt: { type: Date, default: null },
    resolvedReason: { type: String, default: null },
    rejectedAt: { type: Date, default: null },
    rejectedReason: { type: String, default: null },
    recheckRequestedAt: { type: Date, default: null },
    recheckReason: { type: String, default: null },
    appliedPlan: {
      id: { type: String },
      title: { type: String },
      proposedBy: { type: String },
      proposedDepartment: { type: String },
      proposedAt: { type: Date },
    },
    planCreationMode: {
      type: String,
      enum: ['AI', 'Manual', 'None'],
      default: 'None',
      index: true,
    },
    isManuallyCreatedPlan: { type: Boolean, default: false, index: true },
    manualPlanType: { type: String, default: null },
    manualPlanDetails: { type: Schema.Types.Mixed, default: null },
    departmentApprovals: [
      {
        department: { type: String, required: true },
        approved: { type: Boolean, default: false },
        approvedBy: { type: String },
        approvedAt: { type: Date },
        rejected: { type: Boolean, default: false },
        rejectedReason: { type: String },
      },
    ],
    interDeptApprovalStatus: {
      type: String,
      enum: ['None', 'PendingOtherDepts', 'AllDeptsApproved', 'DeptRejected'],
      default: 'None',
      index: true,
    },
    scheduleChangeHistory: [
      {
        tenderCode: { type: String },
        tenderName: { type: String },
        department: { type: String },
        oldStartDate: { type: Date },
        newStartDate: { type: Date },
        reason: { type: String },
        changedBy: { type: String },
        changedAt: { type: Date, default: Date.now },
      },
    ],

    level: {
      type: String,
      enum: ['High', 'Medium', 'Low'],
      required: true,
      index: true,
    },
    priority: {
      type: String,
      enum: ['Critical', 'High', 'Medium', 'Low'],
      required: true,
    },

    title: { type: String, required: true },
    overview: { type: String, required: true },
    reason: { type: String, required: true },

    riskScore: { type: Number, required: true, min: 0, max: 100, index: true },
    conflictProbability: { type: Number, required: true, min: 0, max: 1 },
    method: { type: String, enum: ['model', 'rules'], default: 'model' },

    distanceKm: { type: Number, required: true },
    distanceMeters: { type: Number, required: true },
    overlapDays: { type: Number, required: true },
    timeDifferenceDays: { type: Number, required: true },

    trafficDelayImpact: {
      type: String,
      enum: ['High', 'Medium', 'Low', 'No Impact'],
      default: 'No Impact',
    },
    constructionDelayImpact: {
      type: String,
      enum: ['High', 'Medium', 'Low', 'No Impact'],
      default: 'Low',
    },
    overallImpact: {
      type: String,
      enum: ['High', 'Medium', 'Low'],
      default: 'Medium',
    },

    impact: [{ type: String }],

    summary: {
      locationMatch: { type: Boolean, default: true },
      timelineMatch: { type: Boolean, default: true },
      resourceConflict: { type: Boolean, default: false },
      departmentConflict: { type: Boolean, default: true },
    },

    location: {
      district: { type: String, default: 'Tamil Nadu' },
      taluk: { type: String, default: '' },
      village: { type: String, default: '' },
    },

    tender1: { type: tenderSnapshotSchema, required: true },
    tender2: { type: tenderSnapshotSchema, required: true },
    tenders: [tenderSnapshotSchema],

    isCombinedConflict: { type: Boolean, default: false, index: true },
    combinedFromConflictIds: [{ type: String }],
    combinedTenderCount: { type: Number, default: 2 },
    combinationNote: { type: String, default: null },
    relatedConflictStatus: { type: String, default: null },
    relatedTenderCode: { type: String, default: null },
    relatedTenderStartedOrEnded: { type: Boolean, default: false },

    plans: [planSubSchema],
    planCount: { type: Number, default: 0 },

    lastUpdated: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
    collection: 'conflicts',
  }
)

module.exports = mongoose.model('Conflict', conflictSchema)
