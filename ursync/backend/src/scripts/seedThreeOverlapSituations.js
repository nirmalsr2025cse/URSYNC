// backend/src/scripts/seedThreeOverlapSituations.js
const mongoose = require('mongoose')
const dotenv = require('dotenv')
const path = require('path')

dotenv.config({ path: path.join(__dirname, '../../.env') })

const Conflict = require('../models/Conflict')

async function seed() {
  const mongoUri = process.env.MONGODB_URI || 'mongodb://localhost:27017/URSYNC'
  console.log(`Connecting to MongoDB at: ${mongoUri}`)
  await mongoose.connect(mongoUri)

  // 1. Remove previous test records
  const targetIds = ['CNF-1031', 'CNF-1032', 'CNF-1033']
  await Conflict.deleteMany({ conflictId: { $in: targetIds } })

  console.log('Cleared existing test conflicts:', targetIds)

  // =========================================================================
  // SITUATION 1: T2 in T1 range, T3 in T2 range, T3 in T1 range (Fully Nested)
  // =========================================================================
  const s1_t1 = {
    tenderCode: 'TN/HWD/2027/901',
    name: 'Coimbatore Outer Ring Road Six-Lane Expansion',
    department: 'Highways Department',
    category: 'Highway Development',
    district: 'Coimbatore',
    location: 'Peelamedu Arterial Corridor',
    startDate: new Date('2027-01-01T00:00:00.000Z'),
    closingDate: new Date('2027-06-30T00:00:00.000Z'),
    duration: '181',
    estimatedValue: 65000000,
    isStarted: false,
    canReschedule: true,
  }

  const s1_t2 = {
    tenderCode: 'TN/TWAD/2027/902',
    name: 'Trunk Water Main Feeder Pipeline Alignment',
    department: 'TWAD Board',
    category: 'Water Pipeline Construction',
    district: 'Coimbatore',
    location: 'Peelamedu Arterial Corridor',
    startDate: new Date('2027-01-15T00:00:00.000Z'),
    closingDate: new Date('2027-05-15T00:00:00.000Z'),
    duration: '121',
    estimatedValue: 42000000,
    isStarted: false,
    canReschedule: true,
  }

  const s1_t3 = {
    tenderCode: 'TN/TNEB/2027/903',
    name: '110kV Underground High-Tension Transmission Grid',
    department: 'TANGEDCO (Electricity)',
    category: 'Electricity & Power Infrastructure',
    district: 'Coimbatore',
    location: 'Peelamedu Arterial Corridor',
    startDate: new Date('2027-02-01T00:00:00.000Z'),
    closingDate: new Date('2027-04-15T00:00:00.000Z'),
    duration: '74',
    estimatedValue: 39000000,
    isStarted: false,
    canReschedule: true,
  }

  await Conflict.create({
    conflictId: 'CNF-1031',
    pairKey: 'TN/HWD/2027/901__TN/TWAD/2027/902__TN/TNEB/2027/903',
    signature: 'sig_sit1_nested_all_3',
    status: 'Pending',
    level: 'High',
    priority: 'Critical',
    title: 'Situation 1: Multi-Utility Nested Overlap (T2 in T1, T3 in T2, T3 in T1)',
    overview: 'Mutual Tri-Party Overlap: T2 falls within T1 schedule, and T3 falls within T2 schedule (and inherently inside T1 schedule). All three projects clash simultaneously.',
    reason: 'Shared Peelamedu corridor road reservation with simultaneous excavation by Highways, TWAD, and TANGEDCO.',
    riskScore: 92,
    conflictProbability: 0.96,
    method: 'model',
    distanceKm: 0.10,
    distanceMeters: 100,
    overlapDays: 74,
    timeDifferenceDays: 14,
    trafficDelayImpact: 'High',
    constructionDelayImpact: 'High',
    overallImpact: 'High',
    impact: [
      'Simultaneous triple excavation blocks arterial road lanes entirely.',
      'High risk of heavy machinery striking fresh pipeline and cable conduits.',
      'All 3 contractors scheduled on site concurrently between Feb and Apr 2027.',
    ],
    summary: {
      locationMatch: true,
      timelineMatch: true,
      resourceConflict: true,
      departmentConflict: true,
    },
    location: { district: 'Coimbatore', taluk: 'Coimbatore North', village: 'Peelamedu' },
    tender1: s1_t1,
    tender2: s1_t2,
    tenders: [s1_t1, s1_t2, s1_t3],
    isCombinedConflict: false,
    combinedFromConflictIds: [],
    combinedTenderCount: 3,
    combinationNote: 'Tri-party corridor conflict: T2 nested inside T1, T3 nested inside T2 & T1.',
    plans: [
      {
        id: 'PLAN-1',
        rank: 1,
        title: 'Sequential Handover: Staged Multi-Tender Execution',
        description: 'Complete lower utility trenching first, followed by power conduits, and finally asphalt road expansion.',
        effectiveness: 96,
        score: 96,
        tag: 'Best',
        planType: 'Sequential Handover',
        scheduleType: 'Sequential',
        effortLevel: 'Low',
        delayDays: 20,
      },
    ],
    planCount: 1,
  })

  // =========================================================================
  // SITUATION 2: T2 in T1 range, T3 in T1 range, T3 NOT in T2 range (Disjoint T2/T3)
  // =========================================================================
  const s2_t1 = {
    tenderCode: 'TN/HWD/2027/911',
    name: 'Madurai Ring Road Four-Lane Strengthening',
    department: 'Highways Department',
    category: 'Highway Development',
    district: 'Madurai',
    location: 'Mattuthavani Corridor',
    startDate: new Date('2027-01-01T00:00:00.000Z'),
    closingDate: new Date('2027-08-31T00:00:00.000Z'),
    duration: '243',
    estimatedValue: 58000000,
    isStarted: false,
    canReschedule: true,
  }

  const s2_t2 = {
    tenderCode: 'TN/TWAD/2027/912',
    name: 'Subsurface Stormwater Drainage Channel Phase A',
    department: 'TWAD Board',
    category: 'Water Pipeline Construction',
    district: 'Madurai',
    location: 'Mattuthavani Corridor',
    startDate: new Date('2027-01-10T00:00:00.000Z'),
    closingDate: new Date('2027-02-28T00:00:00.000Z'),
    duration: '50',
    estimatedValue: 28000000,
    isStarted: false,
    canReschedule: true,
  }

  const s2_t3 = {
    tenderCode: 'TN/TNEB/2027/913',
    name: 'Optical Fiber Duct & Substation Tie-In Phase B',
    department: 'TANGEDCO (Electricity)',
    category: 'Electricity & Power Infrastructure',
    district: 'Madurai',
    location: 'Mattuthavani Corridor',
    startDate: new Date('2027-04-15T00:00:00.000Z'),
    closingDate: new Date('2027-06-30T00:00:00.000Z'),
    duration: '77',
    estimatedValue: 31000000,
    isStarted: false,
    canReschedule: true,
  }

  await Conflict.create({
    conflictId: 'CNF-1032',
    pairKey: 'TN/HWD/2027/911__TN/TWAD/2027/912__TN/TNEB/2027/913',
    signature: 'sig_sit2_disjoint_t2_t3',
    status: 'Pending',
    level: 'High',
    priority: 'High',
    title: 'Situation 2: Disjoint Sub-Phase Conflict (T2 in T1, T3 in T1, T3 NOT in T2)',
    overview: 'Independent Utility Clashes: Both T2 and T3 fall inside T1 date range, but T2 and T3 do not overlap with each other (46-day gap between them).',
    reason: 'Both utilities share the Highways right-of-way during separate quarters of T1 execution window.',
    riskScore: 84,
    conflictProbability: 0.88,
    method: 'model',
    distanceKm: 0.12,
    distanceMeters: 120,
    overlapDays: 127,
    timeDifferenceDays: 9,
    trafficDelayImpact: 'Medium',
    constructionDelayImpact: 'High',
    overallImpact: 'High',
    impact: [
      'Highways project T1 is disrupted at two distinct stages: Jan-Feb by TWAD and Apr-Jun by TNEB.',
      'TWAD (T2) and TNEB (T3) have 0 timeline clash between themselves.',
    ],
    summary: {
      locationMatch: true,
      timelineMatch: true,
      resourceConflict: true,
      departmentConflict: true,
    },
    location: { district: 'Madurai', taluk: 'Madurai North', village: 'Mattuthavani' },
    tender1: s2_t1,
    tender2: s2_t2,
    tenders: [s2_t1, s2_t2, s2_t3],
    isCombinedConflict: false,
    combinedFromConflictIds: [],
    combinedTenderCount: 3,
    combinationNote: 'T2 inside T1, T3 inside T1, but T3 does not belong to T2 range (Disjoint schedules between T2 and T3).',
    plans: [
      {
        id: 'PLAN-1',
        rank: 1,
        title: 'Dual-Window Milestone Coordination',
        description: 'Coordinate highway paving around the two distinct non-overlapping utility windows.',
        effectiveness: 92,
        score: 92,
        tag: 'Best',
        planType: 'Sequential Handover',
        scheduleType: 'Sequential',
        effortLevel: 'Low',
        delayDays: 15,
      },
    ],
    planCount: 1,
  })

  // =========================================================================
  // SITUATION 3: T2 in T1 range, T3 in T2 range, T3 NOT in T1 range (Chained Relay)
  // =========================================================================
  const s3_t1 = {
    tenderCode: 'TN/HWD/2027/921',
    name: 'Salem Bypass Grade Separator Phase 1',
    department: 'Highways Department',
    category: 'Highway Development',
    district: 'Salem',
    location: 'Kondalampatti Junction',
    startDate: new Date('2027-01-01T00:00:00.000Z'),
    closingDate: new Date('2027-03-31T00:00:00.000Z'),
    duration: '90',
    estimatedValue: 48000000,
    isStarted: false,
    canReschedule: true,
  }

  const s3_t2 = {
    tenderCode: 'TN/TWAD/2027/922',
    name: 'Cross-Corridor Bulk Water Supply Link',
    department: 'TWAD Board',
    category: 'Water Pipeline Construction',
    district: 'Salem',
    location: 'Kondalampatti Junction',
    startDate: new Date('2027-02-15T00:00:00.000Z'),
    closingDate: new Date('2027-06-30T00:00:00.000Z'),
    duration: '136',
    estimatedValue: 35000000,
    isStarted: false,
    canReschedule: true,
  }

  const s3_t3 = {
    tenderCode: 'TN/TNEB/2027/923',
    name: '33kV Underground Power Feeder Extension',
    department: 'TANGEDCO (Electricity)',
    category: 'Electricity & Power Infrastructure',
    district: 'Salem',
    location: 'Kondalampatti Junction',
    startDate: new Date('2027-04-10T00:00:00.000Z'),
    closingDate: new Date('2027-05-31T00:00:00.000Z'),
    duration: '52',
    estimatedValue: 26000000,
    isStarted: false,
    canReschedule: true,
  }

  await Conflict.create({
    conflictId: 'CNF-1033',
    pairKey: 'TN/HWD/2027/921__TN/TWAD/2027/922__TN/TNEB/2027/923',
    signature: 'sig_sit3_chain_t1_t2_t3',
    status: 'Pending',
    level: 'High',
    priority: 'Critical',
    title: 'Situation 3: Chained Relay Conflict (T2 in T1, T3 in T2, T3 NOT in T1)',
    overview: 'Corridor Chain Relay: T2 overlaps with T1 (Feb 15 – Mar 31) and extends to Jun 30. T3 falls inside T2 (Apr 10 – May 31), but T3 starts after T1 closes (T3 does not overlap T1).',
    reason: 'Sequential transmission chain along Kondalampatti junction where T2 acts as the intermediary corridor bridge between T1 and T3.',
    riskScore: 89,
    conflictProbability: 0.91,
    method: 'model',
    distanceKm: 0.14,
    distanceMeters: 140,
    overlapDays: 45,
    timeDifferenceDays: 45,
    trafficDelayImpact: 'High',
    constructionDelayImpact: 'High',
    overallImpact: 'High',
    impact: [
      'T1 and T2 clash during Feb 15 – Mar 31 (45 days overlap).',
      'T2 and T3 clash during Apr 10 – May 31 (52 days overlap).',
      'T1 and T3 have 0 days direct overlap since T1 finishes on Mar 31 before T3 starts on Apr 10.',
    ],
    summary: {
      locationMatch: true,
      timelineMatch: true,
      resourceConflict: true,
      departmentConflict: true,
    },
    location: { district: 'Salem', taluk: 'Salem South', village: 'Kondalampatti' },
    tender1: s3_t1,
    tender2: s3_t2,
    tenders: [s3_t1, s3_t2, s3_t3],
    isCombinedConflict: false,
    combinedFromConflictIds: [],
    combinedTenderCount: 3,
    combinationNote: 'T2 belongs to T1 range, T3 belongs to T2 range, but T3 does not belong to T1 range (Chained corridor relay).',
    plans: [
      {
        id: 'PLAN-1',
        rank: 1,
        title: 'Chained Handover: Sequential Milestone Pipeline',
        description: 'Complete Highways earthwork by March 31, allowing uninterrupted water pipelaying and subsequent electrical work.',
        effectiveness: 95,
        score: 95,
        tag: 'Best',
        planType: 'Sequential Handover',
        scheduleType: 'Sequential',
        effortLevel: 'Low',
        delayDays: 12,
      },
    ],
    planCount: 1,
  })

  console.log('Successfully seeded all 3 situations:')
  console.log('1. CNF-1031: T2 in T1, T3 in T2, T3 in T1 (Mutual Tri-Party Nested)')
  console.log('2. CNF-1032: T2 in T1, T3 in T1, T3 not in T2 (Disjoint T2 & T3)')
  console.log('3. CNF-1033: T2 in T1, T3 in T2, T3 not in T1 (Chained Corridor Relay)')

  await mongoose.disconnect()
}

seed().catch(err => {
  console.error('Seed error:', err)
  process.exit(1)
})
