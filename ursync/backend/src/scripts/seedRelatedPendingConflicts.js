// backend/src/scripts/seedRelatedPendingConflicts.js
const mongoose = require('mongoose')
const dotenv = require('dotenv')
const path = require('path')

dotenv.config({ path: path.join(__dirname, '../../.env') })

const Conflict = require('../models/Conflict')
const Tender = require('../models/Tender')
const Department = require('../models/Department')

async function seed() {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/ursync'
  console.log(`Connecting to MongoDB at: ${mongoUri}`)
  await mongoose.connect(mongoUri)

  const now = new Date()

  // Clean up any previous test conflicts with these IDs
  await Conflict.deleteMany({
    conflictId: { $in: ['CNF-1021', 'CNF-1022', 'CNF-1023', 'CNF-1024'] }
  })

  // Ensure mock tenders exist or snapshot them
  const t1 = {
    tenderCode: 'TN/HWD/2026/801',
    name: 'Grand Southern Trunk Road Six-Lane Expansion',
    department: 'Highways Department',
    category: 'Highway Development',
    district: 'Coimbatore',
    location: 'Avinashi Road Corridor',
    startDate: new Date('2026-12-15T00:00:00.000Z'),
    closingDate: new Date('2027-06-30T00:00:00.000Z'),
    duration: '197',
    estimatedValue: 54000000,
    isStarted: false,
    canReschedule: true,
  }

  const t2 = {
    tenderCode: 'TN/TWAD/2026/802',
    name: 'Bulk Drinking Water Transmission Pipeline Trunk',
    department: 'TWAD Board',
    category: 'Water Pipeline Construction',
    district: 'Coimbatore',
    location: 'Avinashi Road Corridor',
    startDate: new Date('2026-12-25T00:00:00.000Z'),
    closingDate: new Date('2027-05-20T00:00:00.000Z'),
    duration: '146',
    estimatedValue: 38000000,
    isStarted: false,
    canReschedule: true,
  }

  const t3 = {
    tenderCode: 'TN/TNEB/2026/803',
    name: '110kV Underground High-Tension Transmission Grid',
    department: 'TANGEDCO (Electricity)',
    category: 'Electricity & Power Infrastructure',
    district: 'Coimbatore',
    location: 'Avinashi Road Corridor',
    startDate: new Date('2027-01-10T00:00:00.000Z'),
    closingDate: new Date('2027-07-15T00:00:00.000Z'),
    duration: '186',
    estimatedValue: 42000000,
    isStarted: false,
    canReschedule: true,
  }

  // 1. Conflict 1 (Pending): HWD 801 vs TWAD 802
  const cnf1 = await Conflict.create({
    conflictId: 'CNF-1021',
    pairKey: 'TN/HWD/2026/801__TN/TWAD/2026/802',
    signature: 'sig_cnf_1021_hwd_twad',
    status: 'Pending',
    level: 'High',
    priority: 'Critical',
    title: 'Avinashi Road Multi-Department Corridor Conflict (Phase 1)',
    overview: 'Spatial alignment and heavy earthwork contention between Highway road widening and TWAD pipeline laying along Avinashi Road.',
    reason: 'Shared road reservation corridor and concurrent trenching operations between HWD and TWAD.',
    riskScore: 88,
    conflictProbability: 0.94,
    method: 'model',
    distanceKm: 0.15,
    distanceMeters: 150,
    overlapDays: 146,
    timeDifferenceDays: 10,
    trafficDelayImpact: 'High',
    constructionDelayImpact: 'High',
    overallImpact: 'High',
    impact: [
      'Simultaneous trenching blocks arterial corridor lanes.',
      'Risk of heavy road-roller compaction damaging unhardened pipeline segments.',
    ],
    summary: {
      locationMatch: true,
      timelineMatch: true,
      resourceConflict: true,
      departmentConflict: true,
    },
    location: { district: 'Coimbatore', taluk: 'Coimbatore North', village: 'Peelamedu' },
    tender1: t1,
    tender2: t2,
    tenders: [t1, t2],
    relatedConflictId: 'CNF-1022',
    relatedConflictReason: 'Overlaps with upcoming Electricity transmission corridor CNF-1022 sharing TWAD project TN/TWAD/2026/802.',
    isRelatedConflict: true,
    plans: [
      {
        id: 'PLAN-1',
        rank: 1,
        title: 'Sequential Handover: Highway Earthwork then Water Trunk',
        description: 'Complete civil road cutting first, certified milestone sign-off, then TWAD pipeline installation.',
        effectiveness: 94,
        score: 94,
        tag: 'Best',
        planType: 'Sequential Handover',
        scheduleType: 'Sequential',
        effortLevel: 'Medium',
        delayDays: 15,
        sequentialSteps: [
          { step: 1, project: t1.name, startDate: t1.startDate, endDate: new Date('2027-02-15') },
          { step: 2, project: t2.name, startDate: new Date('2027-02-16'), endDate: t2.closingDate },
        ],
      },
    ],
    planCount: 1,
  })

  // 2. Conflict 2 (Rechecking): TWAD 802 vs TNEB 803
  const cnf2 = await Conflict.create({
    conflictId: 'CNF-1022',
    pairKey: 'TN/TNEB/2026/803__TN/TWAD/2026/802',
    signature: 'sig_cnf_1022_twad_tneb',
    status: 'Rechecking',
    level: 'High',
    priority: 'High',
    title: 'Avinashi Road Power Cable & Water Main Clearance Clash (Phase 2)',
    overview: 'High-voltage underground electrical conduits cross TWAD deep water trunk pipeline trench.',
    reason: 'Shared utility corridor width requires coordinated depth separation and staged excavation.',
    riskScore: 82,
    conflictProbability: 0.89,
    method: 'model',
    distanceKm: 0.12,
    distanceMeters: 120,
    overlapDays: 130,
    timeDifferenceDays: 16,
    trafficDelayImpact: 'Medium',
    constructionDelayImpact: 'High',
    overallImpact: 'High',
    impact: [
      'Proximity of high-tension cables and pressurized water line violates safety buffer.',
      'Uncoordinated backfilling risks cable puncture.',
    ],
    summary: {
      locationMatch: true,
      timelineMatch: true,
      resourceConflict: true,
      departmentConflict: true,
    },
    location: { district: 'Coimbatore', taluk: 'Coimbatore North', village: 'Peelamedu' },
    tender1: t2,
    tender2: t3,
    tenders: [t2, t3],
    relatedConflictId: 'CNF-1021',
    relatedConflictReason: 'Shares TWAD pipeline project TN/TWAD/2026/802 with Highways conflict CNF-1021.',
    isRelatedConflict: true,
    plans: [
      {
        id: 'PLAN-1',
        rank: 1,
        title: 'Dynamic Zone & Depth Staging',
        description: 'Enforce TWAD lower trench installation followed by TNEB upper cable layer.',
        effectiveness: 91,
        score: 91,
        tag: 'Best',
        planType: 'Zone Staging',
        scheduleType: 'DaySplitting',
        effortLevel: 'Low',
        delayDays: 10,
      },
    ],
    planCount: 1,
  })

  console.log('Seeded CNF-1021 (Pending) and CNF-1022 (Rechecking) successfully.')
  console.log('Both conflicts share project TN/TWAD/2026/802 and are ready to be combined with AI!')
  await mongoose.disconnect()
}

seed().catch(err => {
  console.error('Seed error:', err)
  process.exit(1)
})
