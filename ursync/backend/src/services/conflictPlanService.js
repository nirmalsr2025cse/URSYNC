// src/services/conflictPlanService.js
/**
 * Conflict Plan Generation & Multi-Model Scoring Service
 * -------------------------------------------------------
 * Generates comprehensive, adaptive AI Resolution Plans tailored to each conflict:
 *   1. Sequential Handover & Milestone Execution (complete one after another in order)
 *   2. Day-Wise Alternating & Combined Schedule (dedicated days + joint combined days)
 *   3. Time-Slot Daily Shift Splitting (intra-day hour allocation per project)
 *   4. Plus complementary plans: Split Work Zones, Reschedule, Duct Sharing, etc.
 *
 * All candidate plans are scored and ranked using Model 2 (GradientBoosting ML Ranker)
 * via the Python prediction service (/predict-plans), with a high-fidelity deterministic
 * ML fallback if the microservice is offline.
 *
 * No artificial cap is placed on the number of plans generated.
 */

const ONE_DAY_MS = 24 * 60 * 60 * 1000
const PREDICTION_SERVICE_URL = process.env.PREDICTION_SERVICE_URL || 'http://127.0.0.1:5001'

function addDays(date, days) {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

function diffDays(d1, d2) {
  return Math.round(Math.abs(new Date(d1).getTime() - new Date(d2).getTime()) / ONE_DAY_MS)
}

function formatDateISO(d) {
  if (!d) return null
  return new Date(d).toISOString()
}

/**
 * Builds chronological multi-phase epochs and automated zone-swapping schedule.
 * Handover strictly enforces that no contractor enters the opposite zone until certified turnover.
 */
function buildDynamicMultiPhaseSchedule(earlyTender, laterTender, earlyStart, earlyClose, laterStart, laterClose, chainTenders = []) {
  const ONE_DAY = 86400000
  const phases = []
  const chainList = [
    {
      tenderCode: earlyTender.tenderCode,
      name: earlyTender.title || earlyTender.name,
      department: earlyTender.departmentName || earlyTender.department || 'Department',
      startDate: earlyStart,
      closingDate: earlyClose,
      roleInChain: 'Primary Initial Contractor',
    },
    {
      tenderCode: laterTender.tenderCode,
      name: laterTender.title || laterTender.name,
      department: laterTender.departmentName || laterTender.department || 'Department',
      startDate: laterStart,
      closingDate: laterClose,
      roleInChain: 'Secondary Coexistent / Chain Contractor',
    },
  ]

  // Add any additional chain tenders (e.g., Tender 3)
  for (const ct of (chainTenders || [])) {
    if (ct && ct.tenderCode !== earlyTender.tenderCode && ct.tenderCode !== laterTender.tenderCode) {
      const cStart = new Date(ct.startDate)
      const cClose = new Date(ct.closingDate)
      const overlapsWithEarly = (cStart <= earlyClose && cClose >= earlyStart)
      const overlapsWithLater = (cStart <= laterClose && cClose >= laterStart)

      let relation = 'Independent Corridor Phase'
      if (overlapsWithLater && !overlapsWithEarly) {
        relation = `Chain Sequence: Overlaps with ${laterTender.tenderCode} after ${earlyTender.tenderCode} finishes`
      } else if (overlapsWithEarly && overlapsWithLater) {
        relation = `Nested Overlap: Coexists concurrently across both ${earlyTender.tenderCode} and ${laterTender.tenderCode}`
      } else if (overlapsWithEarly && !overlapsWithLater) {
        relation = `Early Overlap: Concludes before ${laterTender.tenderCode} mobilizes`
      }

      chainList.push({
        tenderCode: ct.tenderCode,
        name: ct.title || ct.name,
        department: ct.departmentName || ct.department || 'Department',
        startDate: cStart,
        closingDate: cClose,
        overlapRelation: relation,
      })
    }
  }

  let phaseCounter = 1

  // PHASE 1: Solo Advance Window for Early Tender (before Later Tender mobilizes)
  if (laterStart.getTime() > earlyStart.getTime()) {
    const soloEnd = new Date(Math.min(laterStart.getTime() - ONE_DAY, earlyClose.getTime()))
    if (soloEnd.getTime() >= earlyStart.getTime()) {
      const duration = Math.max(1, Math.ceil((soloEnd.getTime() - earlyStart.getTime()) / ONE_DAY) + 1)
      phases.push({
        phaseIndex: phaseCounter++,
        phaseTitle: `Phase 1: Solo Advance Window (${earlyTender.title || earlyTender.name})`,
        phaseBadge: 'Solo Advance',
        startDate: earlyStart,
        endDate: soloEnd,
        durationDays: duration,
        executionMode: 'Solo Execution (100% Corridor Possession)',
        description: `Project "${earlyTender.title || earlyTender.name}" works in isolation across the entire site stretch with zero interference before "${laterTender.title || laterTender.name}" mobilizes.`,
        sectorAllocations: [
          {
            tenderCode: earlyTender.tenderCode,
            name: earlyTender.title || earlyTender.name,
            department: earlyTender.departmentName || earlyTender.department || 'Department',
            sectorName: 'Entire Corridor (100% Exclusive)',
            workingWindow: 'Full Daily Window (06:00 AM – 06:00 PM)',
            dailyHours: '12 Hours',
            activity: 'Initial excavation, deep trenching, and mainline pipe/cable alignment.',
          },
        ],
        isZoneSwap: false,
        swapMilestoneNote: null,
      })
    }
  }

  // PHASE 2 & 3: Place Dividing & Dynamic Zone Swapping during concurrent overlap
  const overlapStartTime = Math.max(earlyStart.getTime(), laterStart.getTime())
  const overlapEndTime = Math.min(earlyClose.getTime(), laterClose.getTime())

  if (overlapEndTime > overlapStartTime) {
    const totalOverlapDays = Math.max(2, Math.ceil((overlapEndTime - overlapStartTime) / ONE_DAY))
    const swapMidDays = Math.max(1, Math.floor(totalOverlapDays / 2))
    const swapDate = new Date(overlapStartTime + swapMidDays * ONE_DAY)
    const swapNextDate = new Date(swapDate.getTime() + ONE_DAY)

    // Phase 2: Place Dividing (Initial Sector Demarcation)
    phases.push({
      phaseIndex: phaseCounter++,
      phaseTitle: 'Phase 2: Place Dividing (Initial Sector Demarcation)',
      phaseBadge: 'Place Dividing',
      startDate: new Date(overlapStartTime),
      endDate: swapDate,
      durationDays: swapMidDays,
      executionMode: 'Concurrent Place Dividing (Physical Demarcation)',
      description: `Both projects operate concurrently on site. The corridor is divided by safety cordons into Sector A (West/North Flank) and Sector B (East/South Flank) with allocated intra-day time windows to prevent clashing.`,
      sectorAllocations: [
        {
          tenderCode: earlyTender.tenderCode,
          name: earlyTender.title || earlyTender.name,
          department: earlyTender.departmentName || earlyTender.department || 'Department',
          sectorName: 'Sector A (West/North Corridor)',
          workingWindow: 'Morning Shift (06:00 AM – 02:00 PM)',
          dailyHours: '8 Hours',
          activity: 'Deep trenching and primary infrastructure installation.',
        },
        {
          tenderCode: laterTender.tenderCode,
          name: laterTender.title || laterTender.name,
          department: laterTender.departmentName || laterTender.department || 'Department',
          sectorName: 'Sector B (East/South Corridor)',
          workingWindow: 'Evening Shift (02:30 PM – 10:30 PM)',
          dailyHours: '8 Hours',
          activity: 'Secondary cabling, localized conduit assembly, and foundation setup.',
        },
      ],
      isZoneSwap: false,
      swapMilestoneNote: null,
    })

    // Phase 3: Automated Place Swapping (Cross-Sector Handover)
    if (overlapEndTime > swapDate.getTime()) {
      const remainingOverlapDays = Math.max(1, Math.ceil((overlapEndTime - swapNextDate.getTime()) / ONE_DAY) + 1)
      phases.push({
        phaseIndex: phaseCounter++,
        phaseTitle: 'Phase 3: Automated Zone Swapping & Certified Turnover',
        phaseBadge: 'Zone Swap',
        startDate: swapNextDate,
        endDate: new Date(overlapEndTime),
        durationDays: remainingOverlapDays,
        executionMode: 'Automated Place Swapping (Cross-Sector Handover)',
        description: `Engineers perform certified milestone turnover and swap work borders. "${earlyTender.title || earlyTender.name}" transfers to Sector B, while "${laterTender.title || laterTender.name}" moves into Sector A. Strict restriction: No tender is permitted to enter previously allocated zones until prior trenching is compacted and signed off.`,
        sectorAllocations: [
          {
            tenderCode: earlyTender.tenderCode,
            name: earlyTender.title || earlyTender.name,
            department: earlyTender.departmentName || earlyTender.department || 'Department',
            sectorName: 'Sector B (East/South Corridor - Swapped)',
            workingWindow: 'Morning Shift (06:00 AM – 02:00 PM)',
            dailyHours: '8 Hours',
            activity: 'Secondary backfilling, utility cross-connections, and lateral ties.',
          },
          {
            tenderCode: laterTender.tenderCode,
            name: laterTender.title || laterTender.name,
            department: laterTender.departmentName || laterTender.department || 'Department',
            sectorName: 'Sector A (West/North Corridor - Swapped)',
            workingWindow: 'Evening Shift (02:30 PM – 10:30 PM)',
            dailyHours: '8 Hours',
            activity: 'Opposite flank cabling, chamber construction, and surface preparation.',
          },
        ],
        isZoneSwap: true,
        swapMilestoneNote: `Milestone Handover & Safety Cordon Sign-Off on ${swapDate.toISOString().split('T')[0]}: Mutual site inspection and certified turnover before swapping sector borders.`,
      })
    }
  }

  // PHASE 4: Concluding Single Execution / Chain Handoff Window
  const latestClose = Math.max(earlyClose.getTime(), laterClose.getTime())
  if (latestClose > overlapEndTime) {
    const concludingTender = (laterClose.getTime() > earlyClose.getTime()) ? laterTender : earlyTender
    const departingTender = (laterClose.getTime() > earlyClose.getTime()) ? earlyTender : laterTender
    const postOverlapStart = new Date(overlapEndTime + ONE_DAY)
    const duration = Math.max(1, Math.ceil((latestClose - postOverlapStart.getTime()) / ONE_DAY) + 1)

    // Check if there is an incoming chain tender (Tender 3) in this concluding window
    const incomingChainTender = chainList.find(c => {
      if (c.tenderCode === earlyTender.tenderCode || c.tenderCode === laterTender.tenderCode) return false
      return c.startDate.getTime() >= overlapEndTime && c.startDate.getTime() <= latestClose
    })

    if (incomingChainTender) {
      phases.push({
        phaseIndex: phaseCounter++,
        phaseTitle: `Phase 4: Chain Transition & Zone Allocation (${concludingTender.title || concludingTender.name} + ${incomingChainTender.name})`,
        phaseBadge: 'Chain Transition',
        startDate: postOverlapStart,
        endDate: new Date(latestClose),
        durationDays: duration,
        executionMode: 'Sequential Chain Handoff (Incoming Project)',
        description: `Project "${departingTender.title || departingTender.name}" has completed and completely vacated the site. Incoming project "${incomingChainTender.name}" (${incomingChainTender.tenderCode}) now overlaps with ongoing project "${concludingTender.title || concludingTender.name}", transitioning into a secondary zone-swapping schedule. Notice: "${incomingChainTender.name}" has ZERO interaction with departed project "${departingTender.title || departingTender.name}".`,
        sectorAllocations: [
          {
            tenderCode: concludingTender.tenderCode,
            name: concludingTender.title || concludingTender.name,
            department: concludingTender.departmentName || concludingTender.department || 'Department',
            sectorName: 'Sector A (Primary Alignment)',
            workingWindow: 'Morning Shift (06:00 AM – 02:00 PM)',
            dailyHours: '8 Hours',
            activity: 'Concluding segment works and preparation for final handoff.',
          },
          {
            tenderCode: incomingChainTender.tenderCode,
            name: incomingChainTender.name,
            department: incomingChainTender.department || 'Department',
            sectorName: 'Sector B (Secondary Alignment)',
            workingWindow: 'Evening Shift (02:30 PM – 10:30 PM)',
            dailyHours: '8 Hours',
            activity: 'Initial chain trenching & secondary conduit assembly.',
          },
        ],
        isZoneSwap: false,
        swapMilestoneNote: `Corridor Vacancy Clearance on ${new Date(overlapEndTime).toISOString().split('T')[0]}: ${departingTender.tenderCode} vacates corridor, enabling ${incomingChainTender.tenderCode} to mobilize without cross-clash.`,
      })
    } else {
      phases.push({
        phaseIndex: phaseCounter++,
        phaseTitle: `Phase 4: Exclusive Corridor Restoration (${concludingTender.title || concludingTender.name})`,
        phaseBadge: 'Final Restoration',
        startDate: postOverlapStart,
        endDate: new Date(latestClose),
        durationDays: duration,
        executionMode: 'Solo Completion & Road Restoration',
        description: `Project "${departingTender.title || departingTender.name}" has completed and vacated the corridor. Project "${concludingTender.title || concludingTender.name}" assumes 100% exclusive possession to complete final restoration, road resurfacing, and permanent commissioning.`,
        sectorAllocations: [
          {
            tenderCode: concludingTender.tenderCode,
            name: concludingTender.title || concludingTender.name,
            department: concludingTender.departmentName || concludingTender.department || 'Department',
            sectorName: 'Full Corridor (100% Exclusive)',
            workingWindow: 'Full Daily Window (07:00 AM – 06:00 PM)',
            dailyHours: '11 Hours',
            activity: 'Final road resurfacing, compaction verification, and certified commissioning.',
          },
        ],
        isZoneSwap: false,
        swapMilestoneNote: null,
      })
    }
  }

  return { phases, chainList }
}

/**
 * Calculates deterministic Risk Score (0-100), Level, Priority, and Impacts.
 */
function evaluateRiskAndImpact(tenderA, tenderB, distanceMeters, overlapDays, catInfoA, catInfoB, catConflict) {
  const distM = Math.max(0, distanceMeters)
  const overlap = Math.max(0, overlapDays)
  const catScore = catConflict.score || 0
  const combinedVal = (tenderA.estimatedValue || 0) + (tenderB.estimatedValue || 0)

  // 1. Proximity score (0 to 35 pts)
  let proximityScore = 10
  if (distM < 500) proximityScore = 35
  else if (distM < 1500) proximityScore = 25
  else if (distM < 3000) proximityScore = 18
  else if (distM < 5000) proximityScore = 12

  // 2. Overlap score (0 to 30 pts)
  let overlapScore = 10
  if (overlap >= 30) overlapScore = 30
  else if (overlap >= 15) overlapScore = 22
  else if (overlap >= 7) overlapScore = 16
  else if (overlap >= 1) overlapScore = 10

  // 3. Category clash score (0 to 25 pts)
  const categoryClashPts = Math.round((catScore / 100.0) * 25.0)

  // 4. Combined value scale (0 to 10 pts)
  let valuePts = 3
  if (combinedVal >= 100000000) valuePts = 10 // >= 10 Cr
  else if (combinedVal >= 20000000) valuePts = 7 // >= 2 Cr
  else if (combinedVal >= 5000000) valuePts = 5  // >= 50 L

  const riskScore = Math.min(100, Math.max(15, proximityScore + overlapScore + categoryClashPts + valuePts))

  // Risk Level
  let level = 'Low'
  if (riskScore >= 68) level = 'High'
  else if (riskScore >= 40) level = 'Medium'

  // Priority
  let priority = 'Low'
  if (riskScore >= 78) priority = 'Critical'
  else if (riskScore >= 58) priority = 'High'
  else if (riskScore >= 38) priority = 'Medium'

  // Traffic impact
  let trafficDelayImpact = 'No Impact'
  if (catInfoA.flags.blocksRoad && catInfoB.flags.blocksRoad) {
    trafficDelayImpact = 'High'
  } else if ((catInfoA.flags.blocksRoad || catInfoB.flags.blocksRoad) && distM < 2000) {
    trafficDelayImpact = 'Medium'
  } else if (catInfoA.flags.blocksRoad || catInfoB.flags.blocksRoad) {
    trafficDelayImpact = 'Low'
  }

  // Construction delay impact
  let constructionDelayImpact = 'Low'
  if (catInfoA.flags.digs && catInfoB.flags.digs && overlap >= 14) {
    constructionDelayImpact = 'High'
  } else if ((catInfoA.flags.digs || catInfoB.flags.digs) && overlap >= 7) {
    constructionDelayImpact = 'Medium'
  } else if (catInfoA.flags.heavyMachinery && catInfoB.flags.heavyMachinery) {
    constructionDelayImpact = 'Medium'
  }

  // Overall impact
  let overallImpact = 'Low'
  if (trafficDelayImpact === 'High' || constructionDelayImpact === 'High' || riskScore >= 68) {
    overallImpact = 'High'
  } else if (trafficDelayImpact === 'Medium' || constructionDelayImpact === 'Medium' || riskScore >= 40) {
    overallImpact = 'Medium'
  }

  // Additional impact tags list (Note: Traffic Delay and Construction Delay are already recorded in dedicated top-level fields)
  const impactList = []
  if (combinedVal >= 30000000) {
    impactList.push('Budget Delay')
  }
  if (catInfoA.flags.heavyMachinery && catInfoB.flags.heavyMachinery) {
    impactList.push('Resource Allocation Issue')
  }
  if (catInfoA.flags.blocksRoad || catInfoB.flags.blocksRoad) {
    impactList.push('Public Inconvenience')
  }
  if (impactList.length === 0) {
    impactList.push('Utility Interference')
  }

  // Summary flags
  const locationMatch = distM <= 5000
  const timelineMatch = overlap >= 1
  const resourceConflict = Boolean(catInfoA.flags.heavyMachinery && catInfoB.flags.heavyMachinery)
  const departmentConflict = tenderA.departmentId !== tenderB.departmentId

  // Primary Reason
  let reason = 'Timeline Overlap'
  if (distM < 1000 && catInfoA.flags.blocksRoad && catInfoB.flags.blocksRoad) {
    reason = 'Same Construction Area'
  } else if (catInfoA.flags.digs && catInfoB.flags.blocksRoad) {
    reason = 'Utility Interference'
  } else if (catInfoA.flags.blocksRoad || catInfoB.flags.blocksRoad) {
    reason = 'Road Closure Conflict'
  } else if (resourceConflict) {
    reason = 'Resource Clash'
  }

  // Narrative title and overview
  const locName = tenderA.location || tenderB.location || tenderA.taluk || tenderB.taluk || 'Common Zone'
  const title = `Overlapping Works in ${locName}`
  const overview = `Tenders "${tenderA.title}" and "${tenderB.title}" are scheduled in close proximity (${(distM / 1000).toFixed(2)} km) with an active ${overlap}-day timeline overlap, risking public disruption and site clashes.`

  return {
    riskScore,
    level,
    priority,
    trafficDelayImpact,
    constructionDelayImpact,
    overallImpact,
    impact: impactList.slice(0, 3),
    reason,
    title,
    overview,
    summary: {
      locationMatch,
      timelineMatch,
      resourceConflict,
      departmentConflict,
    },
  }
}

/**
 * Builds all candidate resolution plans for the conflicting pair.
 */
function buildCandidatePlans(tenderA, tenderB, distanceMeters, overlapDays, catInfoA, catInfoB, riskData, relatedConflictInfo = null, chainTenders = []) {
  const now = new Date()
  const startA = new Date(tenderA.startDate)
  const closeA = new Date(tenderA.closingDate)
  const startB = new Date(tenderB.startDate)
  const closeB = new Date(tenderB.closingDate)
  const distM = Math.max(0, distanceMeters)

  // Determine chronological order
  const isAFirst = startA.getTime() <= startB.getTime()
  const earlyTender = isAFirst ? tenderA : tenderB
  const laterTender = isAFirst ? tenderB : tenderA
  const earlyClose = isAFirst ? closeA : closeB
  const laterStart = isAFirst ? startB : startA
  const laterClose = isAFirst ? closeB : closeA

  const earlyStart = earlyTender.startDate ? new Date(earlyTender.startDate) : startA
  const earlyLabel = isAFirst ? 'Project 1' : 'Project 2'
  const laterLabel = isAFirst ? 'Project 2' : 'Project 1'

  const valA = tenderA.estimatedValue || 0
  const valB = tenderB.estimatedValue || 0

  const plans = []

  // Dynamic Multi-Phase Timeline with Place Dividing & Automated Zone Swapping
  const { phases: dynamicPhases, chainList: dynamicChain } = buildDynamicMultiPhaseSchedule(
    earlyTender,
    laterTender,
    earlyStart,
    earlyClose,
    laterStart,
    laterClose,
    chainTenders
  )

  plans.push({
    planType: 'Dynamic Zone-Swapping & Multi-Phase Allocation',
    title: 'Dynamic Zone-Swapping & Multi-Phase Timeline',
    description: `Staggered multi-phase corridor execution: Early advance, physical sector division (Sector A & Sector B) with time windows, midpoint zone swap with formal handover, and concluding exclusive restoration. No contractor enters previously allocated zone without turnover certification.`,
    scheduleType: 'DynamicPhased',
    effortLevel: 'Low',
    riskReduction: '-95%',
    delayDays: 0,
    costImpact: 'Low',
    resourceImpact: 'Medium',
    targetProject: 'Both',
    currentStartDate: earlyTender.startDate,
    proposedStartDate: earlyTender.startDate,
    proposedClosingDate: laterClose,
    multiPhaseSchedule: dynamicPhases,
    multiTenderChain: dynamicChain,
    reasons: [
      `Enables ${earlyTender.tenderCode} to commence solo advance without waiting`,
      'Divides physical right-of-way into dedicated Sector A and Sector B with shift windows upon second contractor arrival',
      'Orchestrates automated midpoint zone swap: contractors swap sectors with certified site handoff',
      'Strictly prevents any contractor from entering previously occupied zone without turnover sign-off',
      'Eliminates machinery collisions and integrates multi-tender chain dependencies',
    ],
  })

  const isAOngoing = startA.getTime() <= now.getTime()
  const isBOngoing = startB.getTime() <= now.getTime()
  const hasOngoing = isAOngoing || isBOngoing

  let ongoingTender = null
  let remainingTender = null
  let ongoingStart = null
  let ongoingClose = null
  let remainingStart = null
  let remainingClose = null
  let bufferGapDays = 7
  let whyPostponed = null
  let proposedRemainingStart = null
  let proposedRemainingClose = null
  let remainingDelayDays = 0

  if (isAOngoing && !isBOngoing) {
    ongoingTender = tenderA
    remainingTender = tenderB
    ongoingStart = startA
    ongoingClose = closeA
    remainingStart = startB
    remainingClose = closeB
  } else if (isBOngoing && !isAOngoing) {
    ongoingTender = tenderB
    remainingTender = tenderA
    ongoingStart = startB
    ongoingClose = closeB
    remainingStart = startA
    remainingClose = closeA
  }

  // 0. ONGOING PROJECT CLEARANCE & POSTPONEMENT PLAN
  // "check any tenders are ongoing if yes according to that plan the date and time for all the tenders in the conflict
  // ... tell what are the tenders are ongoing now and why we posponded or give a gap"
  if (ongoingTender && remainingTender) {
    const remainingDuration = diffDays(remainingStart, remainingClose)
    proposedRemainingStart = addDays(ongoingClose, bufferGapDays)
    proposedRemainingClose = addDays(proposedRemainingStart, remainingDuration)
    remainingDelayDays = Math.max(1, Math.ceil((proposedRemainingStart.getTime() - remainingStart.getTime()) / ONE_DAY_MS))

    const ongoingName = ongoingTender.title || ongoingTender.name || ongoingTender.tenderCode
    const remainingName = remainingTender.title || remainingTender.name || remainingTender.tenderCode

    whyPostponed = `Project "${ongoingName}" (${ongoingTender.tenderCode}) is currently actively ONGOING on site (Started: ${ongoingStart.toISOString().split('T')[0]}, Expected completion: ${ongoingClose.toISOString().split('T')[0]}). Because civil works are already underway, remaining project "${remainingName}" (${remainingTender.tenderCode}) has been postponed by +${remainingDelayDays} days to start on ${proposedRemainingStart.toISOString().split('T')[0]}. A mandatory ${bufferGapDays}-day buffer gap is allocated after ${ongoingClose.toISOString().split('T')[0]} for corridor backfilling, debris clearance, and safety turnover.`

    plans.push({
      planType: 'Ongoing Project Clearance & Postponement',
      title: `Postpone ${remainingTender.tenderCode} (+${bufferGapDays}d Gap after Ongoing ${ongoingTender.tenderCode})`,
      description: `Reschedule unstarted project "${remainingName}" to start on ${proposedRemainingStart.toISOString().split('T')[0]} (+${bufferGapDays} days clearance buffer after ongoing project "${ongoingName}" concludes on site).`,
      scheduleType: 'Standard',
      effortLevel: 'Low',
      riskReduction: '-95%',
      delayDays: remainingDelayDays,
      costImpact: 'None',
      resourceImpact: 'Low',
      targetProject: remainingTender.tenderCode,
      currentStartDate: remainingStart,
      proposedStartDate: proposedRemainingStart,
      proposedClosingDate: proposedRemainingClose,
      bufferGapDays,
      ongoingTenders: [
        {
          tenderCode: ongoingTender.tenderCode,
          name: ongoingName,
          department: ongoingTender.departmentName || ongoingTender.department,
          startDate: ongoingStart,
          closingDate: ongoingClose,
          status: 'Ongoing on Site',
        },
      ],
      remainingTenders: [
        {
          tenderCode: remainingTender.tenderCode,
          name: remainingName,
          department: remainingTender.departmentName || remainingTender.department,
          originalStartDate: remainingStart,
          proposedStartDate: proposedRemainingStart,
          proposedClosingDate: proposedRemainingClose,
          postponedDays: remainingDelayDays,
          gapDays: bufferGapDays,
          reason: whyPostponed,
        },
      ],
      ongoingAnalysis: {
        hasOngoing: true,
        ongoingTendersList: [
          {
            tenderCode: ongoingTender.tenderCode,
            name: ongoingTender.title || ongoingTender.name,
            department: ongoingTender.departmentName || ongoingTender.department || 'Department',
            startDate: ongoingStart,
            closingDate: ongoingClose,
            label: `${ongoingTender.tenderCode} (${ongoingTender.title || ongoingTender.name}) — Started: ${ongoingStart.toISOString().split('T')[0]}, Expected Finish: ${ongoingClose.toISOString().split('T')[0]}`,
          },
        ],
        whyPostponed,
        bufferGapDays,
      },
      reasons: [
        `Project ${ongoingTender.tenderCode} is actively ONGOING on site (Started ${ongoingStart.toISOString().split('T')[0]}) and cannot be shifted`,
        `Mandatory ${bufferGapDays}-day clearance gap provided after ${ongoingClose.toISOString().split('T')[0]} for site compaction & utility sign-off`,
        `Postpones unstarted project ${remainingTender.tenderCode} by +${remainingDelayDays} days to start safely on ${proposedRemainingStart.toISOString().split('T')[0]}`,
        `Guarantees single-contractor corridor occupancy and eliminates 100% of spatial machinery collisions`,
      ],
    })
  } else if (isAOngoing && isBOngoing) {
    whyPostponed = `Both "${tenderA.title}" (${tenderA.tenderCode}) and "${tenderB.title}" (${tenderB.tenderCode}) have already commenced works on site. Retrospective postponement is not possible. Physical sector cordon and shift separation are required immediately.`
    plans.push({
      planType: 'Ongoing Project Clearance & Postponement',
      title: `Dual Ongoing Works: Physical Zone Cordon & Shift Demarcation`,
      description: `Both projects are currently active on site. Enforce mandatory physical zone demarcation and separate working shifts immediately.`,
      scheduleType: 'Standard',
      effortLevel: 'High',
      riskReduction: '-65%',
      delayDays: 0,
      costImpact: 'Low',
      resourceImpact: 'Medium',
      targetProject: 'Both',
      currentStartDate: startA,
      proposedStartDate: startA,
      proposedClosingDate: closeB,
      bufferGapDays: 0,
      ongoingTenders: [
        {
          tenderCode: tenderA.tenderCode,
          name: tenderA.title,
          department: tenderA.departmentName || tenderA.department,
          startDate: startA,
          closingDate: closeA,
          status: 'Ongoing on Site',
        },
        {
          tenderCode: tenderB.tenderCode,
          name: tenderB.title,
          department: tenderB.departmentName || tenderB.department,
          startDate: startB,
          closingDate: closeB,
          status: 'Ongoing on Site',
        },
      ],
      remainingTenders: [],
      ongoingAnalysis: {
        hasOngoing: true,
        ongoingTendersList: [
          {
            tenderCode: tenderA.tenderCode,
            name: tenderA.title || tenderA.name,
            department: tenderA.departmentName || tenderA.department || 'Department',
            startDate: startA,
            closingDate: closeA,
            label: `${tenderA.tenderCode} (${tenderA.title || tenderA.name}) — Started: ${startA.toISOString().split('T')[0]}`,
          },
          {
            tenderCode: tenderB.tenderCode,
            name: tenderB.title || tenderB.name,
            department: tenderB.departmentName || tenderB.department || 'Department',
            startDate: startB,
            closingDate: closeB,
            label: `${tenderB.tenderCode} (${tenderB.title || tenderB.name}) — Started: ${startB.toISOString().split('T')[0]}`,
          },
        ],
        whyPostponed,
        bufferGapDays: 0,
      },
      reasons: [
        `Both contractors have already mobilized and are actively executing works on site`,
        `Requires physical cordon barriers between work zones`,
        `Coordination officers to oversee site coexistence`,
      ],
    })
  }

  // Standalone New Tender Shift Plan (when related to a previously resolved/pending conflict)
  // "In this situation i need to create a new separate plan only for the newly occured tender . So , If the user accept that plan previous plan not going to delete . If not means , It will delete ."
  if (relatedConflictInfo) {
    const newTender = relatedConflictInfo.newTender || laterTender
    const prevConflictId = relatedConflictInfo.conflictId
    const shiftDays = Math.max(7, overlapDays + 5)
    const proposedNewDate = new Date(new Date(newTender.startDate).getTime() + shiftDays * ONE_DAY_MS)

    plans.push({
      planType: 'Standalone New Tender Shift',
      title: `Shift ${newTender.tenderCode} Only (Preserves ${prevConflictId})`,
      description: `Reschedule only incoming tender "${newTender.title}" by +${shiftDays} days to start on ${proposedNewDate.toISOString().split('T')[0]}, completely avoiding overlap while preserving previously resolved conflict ${prevConflictId}.`,
      scheduleType: 'Standard',
      effortLevel: 'Low',
      riskReduction: '-85%',
      delayDays: shiftDays,
      costImpact: 'Low',
      resourceImpact: 'Low',
      targetProject: newTender.tenderCode,
      currentStartDate: newTender.startDate,
      proposedStartDate: proposedNewDate,
      proposedClosingDate: newTender.closingDate ? new Date(new Date(newTender.closingDate).getTime() + shiftDays * ONE_DAY_MS) : undefined,
      reasons: [
        `Preserves the agreed-upon resolution plan of previous conflict ${prevConflictId}`,
        `Isolates schedule changes strictly to incoming tender ${newTender.tenderCode}`,
        'Does not disrupt ongoing or previously scheduled contractor mobilizations',
      ],
      preservesPreviousConflict: true,
      supersedesPreviousConflict: false,
      relatedConflictId: prevConflictId,
    })
  }

  // -------------------------------------------------------------
  // 1. Plan: Sequential Handover & Milestone Execution
  // (Strict requirement: Complete projects one after another in order)
  // -------------------------------------------------------------
  const seqP2Start = addDays(earlyClose, 1)
  const p2DurationDays = diffDays(laterStart, laterClose)
  const seqP2Close = addDays(seqP2Start, p2DurationDays)

  plans.push({
    planType: 'Sequential Handover & Milestone Execution',
    title: 'Sequential Handover: Staged Execution Order',
    description: `Complete projects strictly one after another in sequential order. "${earlyTender.title}" executes and concludes on the site first, followed by certified milestone handover to "${laterTender.title}".`,
    scheduleType: 'Sequential',
    effortLevel: 'Low',
    riskReduction: '-95%',
    delayDays: Math.max(0, Math.ceil((seqP2Start.getTime() - laterStart.getTime()) / ONE_DAY_MS)),
    costImpact: 'None',
    resourceImpact: 'Low',
    targetProject: laterLabel,
    currentStartDate: laterTender.startDate,
    proposedStartDate: seqP2Start,
    proposedClosingDate: seqP2Close,
    sequentialSteps: [
      {
        step: 1,
        project: earlyTender.title,
        task: `Phase 1 Civil Works: Execution & Initial Utility Clearance`,
        startDate: earlyTender.startDate,
        endDate: earlyClose,
        note: `Project 1 has full exclusive site possession. No other contractor permitted on corridor.`,
      },
      {
        step: 2,
        project: 'Joint Milestone Inspection',
        task: `Milestone Handover & Safety Cordon Transfer`,
        startDate: earlyClose,
        endDate: seqP2Start,
        note: `Engineers from both departments verify road compaction and issue Right-of-Way clearance.`,
      },
      {
        step: 3,
        project: laterTender.title,
        task: `Phase 2 Civil Works: Secondary Construction & Final Restoration`,
        startDate: seqP2Start,
        endDate: seqP2Close,
        note: `Project 2 mobilizes onto clear stretch and executes to completion without overlap.`,
      },
    ],
    reasons: [
      'Eliminates 100% of concurrent on-site contractor collisions',
      'Provides guaranteed single-contractor right-of-way throughout construction',
      'Enforces formal milestone handoff ensuring prior trenching is properly cleared',
      'Zero risk of freshly laid utilities being damaged by competing heavy machinery',
    ],
  })

  // -------------------------------------------------------------
  // 2. Plan: Day-Wise Alternating & Combined Schedule
  // (Strict requirement: Some days P1, some days P2, combined work windows)
  // -------------------------------------------------------------
  plans.push({
    planType: 'Day-Wise Alternating & Combined Schedule',
    title: 'Day-Wise Alternating & Combined Schedule',
    description: `Allocate dedicated workdays alternately to each project, followed by scheduled combined work windows where both contractors join forces on shared site segments.`,
    scheduleType: 'DaySplitting',
    effortLevel: 'Medium',
    riskReduction: '-75%',
    delayDays: 0,
    costImpact: 'Low',
    resourceImpact: 'Medium',
    targetProject: 'Both',
    currentStartDate: earlyTender.startDate,
    proposedStartDate: earlyTender.startDate,
    proposedClosingDate: laterClose,
    daySchedule: [
      {
        dayLabel: 'Days 1 & 2 (Mon - Tue)',
        project: earlyTender.title,
        mode: 'Exclusive',
        activity: 'Heavy civil trenching, excavation, and structural base preparation.',
        color: 'border-l-4 border-blue-500 bg-blue-50/60',
      },
      {
        dayLabel: 'Days 3 & 4 (Wed - Thu)',
        project: laterTender.title,
        mode: 'Exclusive',
        activity: 'Utility pipe/cable laying, conduit alignment, and sensor installations.',
        color: 'border-l-4 border-indigo-500 bg-indigo-50/60',
      },
      {
        dayLabel: 'Days 5 & 6 (Fri - Sat)',
        project: 'Combined Work (Both Projects)',
        mode: 'Combined',
        activity: 'Joint backfilling, shared mechanical compaction, and dual site alignment.',
        color: 'border-l-4 border-emerald-500 bg-emerald-50/60',
      },
      {
        dayLabel: 'Day 7 (Sunday)',
        project: 'Combined Work (Both Projects)',
        mode: 'Combined',
        activity: 'Joint road resurfacing, debris removal, quality audits, and weekly sign-off.',
        color: 'border-l-4 border-purple-500 bg-purple-50/60',
      },
    ],
    reasons: [
      'Separates deep excavation days from delicate cabling/pipe-laying days',
      'Combines joint operational manpower during backfilling and resurfacing',
      'Fosters inter-agency synergy with scheduled collaborative milestones',
      'Prevents daily bottlenecking by giving each crew dedicated exclusive windows',
    ],
  })

  // -------------------------------------------------------------
  // 3. Plan: Time-Slot Daily Shift Splitting (Intra-Day)
  // (Strict requirement: Split the time in a day and show hours for each)
  // -------------------------------------------------------------
  const timewiseRemainingStart = hasOngoing ? addDays(now, 2) : laterStart
  const timewiseRemainingDuration = diffDays(remainingStart || laterStart, remainingClose || laterClose)
  const timewiseRemainingClose = addDays(timewiseRemainingStart, timewiseRemainingDuration)

  const isEarlyTheOngoing = ongoingTender && earlyTender.tenderCode === ongoingTender.tenderCode
  const timeSlot1Project = isEarlyTheOngoing
    ? `${earlyTender.title} (Ongoing on Site)`
    : earlyTender.title
  const timeSlot2Project = hasOngoing && remainingTender
    ? `${remainingTender.title || remainingTender.name} (Newly Created Date: ${timewiseRemainingStart.toISOString().split('T')[0]})`
    : laterTender.title

  plans.push({
    planType: 'Time-Slot Daily Shift Splitting',
    title: 'Time-Slot Daily Shift Splitting (Intra-Day)',
    description: hasOngoing && ongoingTender && remainingTender
      ? `Project "${ongoingTender.title || ongoingTender.name}" is currently ONGOING on site. Remaining project "${remainingTender.title || remainingTender.name}" will start on newly created date ${timewiseRemainingStart.toISOString().split('T')[0]} under an Evening Shift window (02:30 PM – 10:30 PM), ensuring collision-free daily progress alongside ongoing morning works.`
      : `Split each 24-hour day into dedicated operational time windows, showing the specific working hours allocated to each project.`,
    scheduleType: 'TimeSplitting',
    effortLevel: 'Medium',
    riskReduction: '-80%',
    delayDays: hasOngoing ? Math.max(0, Math.ceil((timewiseRemainingStart.getTime() - (remainingStart || laterStart).getTime()) / ONE_DAY_MS)) : 0,
    costImpact: 'Low',
    resourceImpact: 'Medium',
    targetProject: hasOngoing && remainingTender ? remainingTender.tenderCode : 'Both',
    currentStartDate: earlyTender.startDate,
    proposedStartDate: hasOngoing ? timewiseRemainingStart : earlyTender.startDate,
    proposedClosingDate: hasOngoing ? timewiseRemainingClose : laterClose,
    timeSchedule: [
      {
        slot: 'Morning Shift',
        timeRange: '06:00 AM – 02:00 PM',
        project: timeSlot1Project,
        activity: 'Heavy earthmoving, trench excavation, and structural civil works.',
      },
      {
        slot: 'Evening Shift',
        timeRange: '02:30 PM – 10:30 PM',
        project: timeSlot2Project,
        activity: 'Conduit laying, underground utility alignment, and precision installation.',
      },
      {
        slot: 'Handover & Cordon Window',
        timeRange: '10:30 PM – 11:30 PM',
        project: 'Joint Handover (Both Projects)',
        activity: 'Machinery parking, safety barricade inspection, and daily log sign-off.',
      },
      {
        slot: 'Night Transit & Curing Window',
        timeRange: '11:30 PM – 06:00 AM',
        project: 'Public Transit / Structural Curing',
        activity: 'Unrestricted corridor transit, concrete settling, and site settling.',
      },
    ],
    reasons: [
      ongoingTender ? `Checks ongoing project ${ongoingTender.tenderCode} and schedules remaining tender on newly created date ${timewiseRemainingStart.toISOString().split('T')[0]}` : 'Allows both projects to advance simultaneously on every single calendar day',
      'Shows precise, non-overlapping shift hours to prevent equipment gridlock',
      'Maintains active transit flow during peak morning and night hours',
      'Includes mandatory 1-hour joint handover window for site cleanliness',
    ],
  })

  // -------------------------------------------------------------
  // 4. Plan: Split Work Zones
  // -------------------------------------------------------------
  if (distM >= 100 || catInfoA?.flags?.linearCorridor || catInfoB?.flags?.linearCorridor) {
    plans.push({
      planType: 'Split Work Zones',
      title: 'Split Work Zones: Sector Demarcation',
      description: `Divide the shared stretch into two non-overlapping physical sectors so both crews proceed concurrently on separate flanks.`,
      scheduleType: 'Standard',
      effortLevel: 'Medium',
      riskReduction: '-60%',
      delayDays: 0,
      costImpact: 'Low',
      resourceImpact: 'Medium',
      targetProject: 'Both',
      currentStartDate: earlyTender.startDate,
      proposedStartDate: earlyTender.startDate,
      proposedClosingDate: laterClose,
      reasons: [
        'Divides linear right-of-way into dedicated sector zones',
        'Both contractors mobilize without crossing operational machinery',
        'Requires clear physical safety cordoning between sectors',
      ],
    })
  }

  // -------------------------------------------------------------
  // 5. Plan: Phase-wise Execution
  // -------------------------------------------------------------
  plans.push({
    planType: 'Phase-wise Execution',
    title: 'Phase-wise Execution',
    description: `Execute both projects in staggered phases by splitting the timeline and critical work windows.`,
    scheduleType: 'Standard',
    effortLevel: 'Medium',
    riskReduction: '-65%',
    delayDays: 0,
    costImpact: 'Low',
    resourceImpact: 'Medium',
    targetProject: 'Both',
    currentStartDate: earlyTender.startDate,
    proposedStartDate: earlyTender.startDate,
    proposedClosingDate: laterClose,
    reasons: [
      'Allows both projects to proceed concurrently in scheduled segments',
      'Minimizes peak construction congestion',
      'Ensures continuous utility delivery during construction',
    ],
  })

  // -------------------------------------------------------------
  // 6. Plan: Reschedule Later Project
  // -------------------------------------------------------------
  if (laterStart > now) {
    const proposedLaterStart = addDays(earlyClose, 1)
    const requiredDelayDays = Math.max(1, Math.ceil((proposedLaterStart.getTime() - laterStart.getTime()) / ONE_DAY_MS))
    const proposedLaterClose = addDays(proposedLaterStart, diffDays(laterStart, laterClose))

    if (proposedLaterStart.getTime() > earlyClose.getTime()) {
      plans.push({
        planType: 'Reschedule Later Project',
        title: `Reschedule ${laterLabel} (Full Timeline Shift)`,
        description: `Delay the start date of "${laterTender.title}" by ${requiredDelayDays} days until ${earlyTender.title} concludes.`,
        scheduleType: 'Standard',
        effortLevel: 'Low',
        riskReduction: '-85%',
        delayDays: requiredDelayDays,
        costImpact: 'None',
        resourceImpact: 'Low',
        targetProject: laterLabel,
        currentStartDate: laterStart,
        proposedStartDate: proposedLaterStart,
        proposedClosingDate: proposedLaterClose,
        changes: {
          overlapReductionDays: overlapDays,
        },
        reasons: [
          'Eliminates timeline overlap completely',
          'Minimal impact on overall project completion',
          'No additional contractor or re-tender cost involved',
          'Corridor remains optimally utilized without duplicate mobilization',
        ],
      })
    }
  }

  // -------------------------------------------------------------
  // 7. Plan: Temporary Traffic Diversion
  // -------------------------------------------------------------
  if (catInfoA?.flags?.blocksRoad || catInfoB?.flags?.blocksRoad) {
    plans.push({
      planType: 'Temporary Traffic Diversion',
      title: 'Temporary Traffic Diversion & Arterial Bypass',
      description: `Establish a temporary bypass diversion in coordination with local traffic police to isolate the construction stretch.`,
      scheduleType: 'Standard',
      effortLevel: 'High',
      riskReduction: '-55%',
      delayDays: 0,
      costImpact: 'Medium',
      resourceImpact: 'Medium',
      targetProject: 'Both',
      currentStartDate: earlyTender.startDate,
      proposedStartDate: earlyTender.startDate,
      proposedClosingDate: laterClose,
      reasons: [
        'Maintains uninterrupted regional transit during civil works',
        'Improves on-site worker safety by cordoning off vehicles',
        'Requires traffic police approval and electronic diversion signs',
      ],
    })
  }

  // -------------------------------------------------------------
  // 8. Plan: Coordinated Trenching & Common Utility Duct
  // -------------------------------------------------------------
  if (catInfoA?.flags?.digs && catInfoB?.flags?.digs) {
    plans.push({
      planType: 'Coordinated Trenching & Duct Sharing',
      title: 'Coordinated Trenching & Common Utility Duct',
      description: `Dig a single shared multi-compartment utility trench to house both water and electrical pipelines together.`,
      scheduleType: 'Standard',
      effortLevel: 'Medium',
      riskReduction: '-90%',
      delayDays: 0,
      costImpact: 'Low',
      resourceImpact: 'Medium',
      targetProject: 'Both',
      currentStartDate: earlyTender.startDate,
      proposedStartDate: earlyTender.startDate,
      proposedClosingDate: laterClose,
      reasons: [
        'Excavates the road surface only once instead of twice',
        'Reduces overall digging and backfilling costs by up to 40%',
        'Permanently organizes underground utility conduits for future maintenance',
      ],
    })
  }

  // -------------------------------------------------------------
  // 9. Plan: Night-Shift Execution
  // -------------------------------------------------------------
  if (catInfoA?.flags?.blocksRoad || catInfoB?.flags?.blocksRoad || riskData?.trafficDelayImpact !== 'No Impact') {
    plans.push({
      planType: 'Night-Shift Execution',
      title: 'Night-Shift Execution & Off-Peak Mobilization',
      description: `Shift heavy excavation and resurfacing works to night hours (10:00 PM – 5:00 AM) to maintain daytime transit.`,
      scheduleType: 'TimeSplitting',
      effortLevel: 'Medium',
      riskReduction: '-60%',
      delayDays: 0,
      costImpact: 'Medium',
      resourceImpact: 'Medium',
      targetProject: 'Both',
      currentStartDate: earlyTender.startDate,
      proposedStartDate: earlyTender.startDate,
      proposedClosingDate: laterClose,
      reasons: [
        'Eliminates daylight vehicular traffic bottlenecks',
        'Enables unhindered heavy vehicle and roller movement',
        'Requires night safety lighting and civic noise compliance',
      ],
    })
  }

  // -------------------------------------------------------------
  // 10. Plan: Resource Reallocation
  // -------------------------------------------------------------
  plans.push({
    planType: 'Resource Reallocation',
    title: 'Resource Reallocation & Accelerated Gang Shifts',
    description: `Allocate additional manpower and dedicated machinery to compress overlapping schedules.`,
    scheduleType: 'Standard',
    effortLevel: 'Medium',
    riskReduction: '-50%',
    delayDays: 0,
    costImpact: 'Medium',
    resourceImpact: 'High',
    targetProject: 'Both',
    currentStartDate: earlyTender.startDate,
    proposedStartDate: earlyTender.startDate,
    proposedClosingDate: laterClose,
    reasons: [
      'Compresses on-site activity by boosting shift manpower',
      'Reduces total days required inside the conflict radius',
      'Requires contractor agreement on escalated resource targets',
    ],
  })

  // -------------------------------------------------------------
  // 11. Plan: Merge Duplicate Tenders (if eligible)
  // -------------------------------------------------------------
  const isDuplicate = Boolean(catInfoA?.group && catInfoB?.group && catInfoA.group === catInfoB.group && distM < 200 && Math.abs(valA - valB) / Math.max(valA, valB, 1) < 0.35)
  if (isDuplicate) {
    plans.push({
      planType: 'Merge Duplicate Tenders',
      title: 'Merge Duplicate Tenders into Single Package',
      description: `Merge "${tenderA.title}" and "${tenderB.title}" into one unified tender package to save procurement overhead and eliminate competition.`,
      scheduleType: 'Standard',
      effortLevel: 'High',
      riskReduction: '-100%',
      delayDays: 0,
      costImpact: 'None',
      resourceImpact: 'Low',
      targetProject: 'Both',
      currentStartDate: earlyTender.startDate,
      proposedStartDate: earlyTender.startDate,
      proposedClosingDate: laterClose,
      reasons: [
        'Eliminates duplicate contractor mobilization on identical stretch',
        'Consolidates public expenditure into a single tender contract',
        'Substantially improves economies of scale',
      ],
    })
  }

  const mappedPlans = plans.map((p) => {
    const copy = { ...p }
    if (hasOngoing && !copy.ongoingAnalysis) {
      copy.ongoingAnalysis = {
        hasOngoing: true,
        ongoingTendersList: ongoingTender
          ? [
              {
                tenderCode: ongoingTender.tenderCode,
                name: ongoingTender.title || ongoingTender.name,
                department: ongoingTender.departmentName || ongoingTender.department || 'Department',
                startDate: ongoingStart,
                closingDate: ongoingClose,
                label: `${ongoingTender.tenderCode} (${ongoingTender.title || ongoingTender.name}) — Started: ${ongoingStart.toISOString().split('T')[0]}, Ends: ${ongoingClose.toISOString().split('T')[0]}`,
              },
            ]
          : [
              {
                tenderCode: tenderA.tenderCode,
                name: tenderA.title || tenderA.name,
                department: tenderA.departmentName || tenderA.department || 'Department',
                startDate: startA,
                closingDate: closeA,
                label: `${tenderA.tenderCode} (${tenderA.title || tenderA.name}) — Started: ${startA.toISOString().split('T')[0]}`,
              },
              {
                tenderCode: tenderB.tenderCode,
                name: tenderB.title || tenderB.name,
                department: tenderB.departmentName || tenderB.department || 'Department',
                startDate: startB,
                closingDate: closeB,
                label: `${tenderB.tenderCode} (${tenderB.title || tenderB.name}) — Started: ${startB.toISOString().split('T')[0]}`,
              },
            ],
        whyPostponed: whyPostponed || 'Ongoing project detected.',
        bufferGapDays: bufferGapDays || 0,
      }
      copy.ongoingTenders = ongoingTender
        ? [
            {
              tenderCode: ongoingTender.tenderCode,
              name: ongoingTender.title || ongoingTender.name || ongoingTender.tenderCode,
              department: ongoingTender.departmentName || ongoingTender.department,
              startDate: ongoingStart,
              closingDate: ongoingClose,
              status: 'Ongoing on Site',
            },
          ]
        : [
            { tenderCode: tenderA.tenderCode, name: tenderA.title || tenderA.name || tenderA.tenderCode, startDate: startA, closingDate: closeA, status: 'Ongoing on Site' },
            { tenderCode: tenderB.tenderCode, name: tenderB.title || tenderB.name || tenderB.tenderCode, startDate: startB, closingDate: closeB, status: 'Ongoing on Site' },
          ]
      copy.remainingTenders = remainingTender
        ? [
            {
              tenderCode: remainingTender.tenderCode,
              name: remainingTender.title || remainingTender.name || remainingTender.tenderCode,
              department: remainingTender.departmentName || remainingTender.department,
              originalStartDate: remainingStart,
              proposedStartDate: proposedRemainingStart,
              proposedClosingDate: proposedRemainingClose,
              postponedDays: remainingDelayDays,
              gapDays: bufferGapDays,
              reason: whyPostponed,
            },
          ]
        : []
    }

    // Explicit per-tender schedule dates for all resolution plans
    let pT1Start = startA
    let pT1Close = closeA
    let pT2Start = startB
    let pT2Close = closeB

    if (p.planType.includes('Ongoing Project Clearance') && remainingTender && proposedRemainingStart) {
      if (tenderA.tenderCode === remainingTender.tenderCode) {
        pT1Start = proposedRemainingStart
        pT1Close = proposedRemainingClose
      } else {
        pT2Start = proposedRemainingStart
        pT2Close = proposedRemainingClose
      }
    } else if (p.scheduleType === 'Sequential' || p.planType.includes('Sequential Handover')) {
      if (isAFirst) {
        pT2Start = seqP2Start
        pT2Close = seqP2Close
      } else {
        pT1Start = seqP2Start
        pT1Close = seqP2Close
      }
    } else if (p.scheduleType === 'TimeSplitting' && hasOngoing && remainingTender) {
      if (tenderA.tenderCode === remainingTender.tenderCode) {
        pT1Start = timewiseRemainingStart
        pT1Close = timewiseRemainingClose
      } else {
        pT2Start = timewiseRemainingStart
        pT2Close = timewiseRemainingClose
      }
    } else if (p.proposedStartDate && p.targetProject) {
      if (p.targetProject === tenderA.tenderCode) {
        pT1Start = p.proposedStartDate
        pT1Close = p.proposedClosingDate || closeA
      } else if (p.targetProject === tenderB.tenderCode) {
        pT2Start = p.proposedStartDate
        pT2Close = p.proposedClosingDate || closeB
      }
    }

    copy.tender1Schedule = {
      tenderCode: tenderA.tenderCode,
      name: tenderA.title || tenderA.name || tenderA.tenderCode,
      department: tenderA.departmentName || tenderA.department || 'Department',
      startDate: pT1Start,
      closingDate: pT1Close,
      isOngoing: Boolean(isAOngoing),
      status: isAOngoing ? 'Ongoing on Site' : (hasOngoing ? 'Newly Created Date' : 'Scheduled'),
      shiftWindow: p.scheduleType === 'TimeSplitting' ? (isAOngoing ? 'Morning Shift (06:00 AM – 02:00 PM)' : (isBOngoing ? 'Evening Shift (02:30 PM – 10:30 PM)' : (isAFirst ? 'Morning Shift (06:00 AM – 02:00 PM)' : 'Evening Shift (02:30 PM – 10:30 PM)'))) : null,
    }

    copy.tender2Schedule = {
      tenderCode: tenderB.tenderCode,
      name: tenderB.title || tenderB.name || tenderB.tenderCode,
      department: tenderB.departmentName || tenderB.department || 'Department',
      startDate: pT2Start,
      closingDate: pT2Close,
      isOngoing: Boolean(isBOngoing),
      status: isBOngoing ? 'Ongoing on Site' : (hasOngoing ? 'Newly Created Date' : 'Scheduled'),
      shiftWindow: p.scheduleType === 'TimeSplitting' ? (isBOngoing ? 'Morning Shift (06:00 AM – 02:00 PM)' : (isAOngoing ? 'Evening Shift (02:30 PM – 10:30 PM)' : (isAFirst ? 'Evening Shift (02:30 PM – 10:30 PM)' : 'Morning Shift (06:00 AM – 02:00 PM)'))) : null,
    }

    copy.ongoingWarningSlide = ongoingTender
      ? `${ongoingTender.tenderCode} is ongoing now . So , The Tenders in this conflict will start in Newly created Date .`
      : (hasOngoing ? `Tender is ongoing now . So , The Tenders in this conflict will start in Newly created Date .` : null)

    return copy
  })

  if (relatedConflictInfo) {
    const prevConflictId = relatedConflictInfo.conflictId
    return mappedPlans.map((p) => ({
      ...p,
      preservesPreviousConflict: Boolean(p.preservesPreviousConflict),
      supersedesPreviousConflict: p.preservesPreviousConflict ? false : true,
      relatedConflictId: prevConflictId,
    }))
  }

  return mappedPlans
}

/**
 * Deterministic fallback scoring function aligned with Model 2.
 */
function scoreAndRankPlansFallback(conflictContext, candidatePlans) {
  const scored = candidatePlans.map((p) => {
    let s = 70.0
    const pType = p.planType || ''

    if (pType.includes('Ongoing Project Clearance')) {
      s = 96.0
    } else if (pType.includes('Dynamic Zone-Swapping')) {
      s = 98.0
      if (conflictContext.overlapDays > 14) s += 1
    } else if (pType.includes('Standalone New Tender Shift')) {
      s = 90.0
    } else if (pType.includes('Sequential Handover')) {
      s = 91.0
      if (conflictContext.distanceMeters < 100) s += 4
    } else if (pType.includes('Day-Wise Alternating')) {
      s = 88.0
      if (conflictContext.overlapDays > 30) s += 3
    } else if (pType.includes('Time-Slot Daily')) {
      s = 85.0
      if (conflictContext.blocksRoadBoth) s += 4
    } else if (pType.includes('Duct Sharing')) {
      s = 86.0
    } else if (pType.includes('Reschedule Later')) {
      s = 84.0
    } else if (pType.includes('Split Work Zones')) {
      s = 78.0
    } else if (pType.includes('Phase-wise')) {
      s = 75.0
    } else if (pType.includes('Night-Shift')) {
      s = 72.0
    } else if (pType.includes('Traffic Diversion')) {
      s = 68.0
    } else if (pType.includes('Resource Reallocation')) {
      s = 64.0
    } else {
      s = 60.0
    }

    if (p.effortLevel === 'Low') s += 3
    if (p.effortLevel === 'High') s -= 4
    if (p.costImpact === 'None') s += 3
    if (p.costImpact === 'High') s -= 5

    const finalScore = Math.min(99, Math.max(35, Math.round(s)))
    return {
      ...p,
      score: finalScore,
      effectiveness: finalScore,
    }
  })

  scored.sort((a, b) => b.score - a.score)

  return scored.map((p, idx) => {
    const rank = idx + 1
    let tag = 'Low'
    let tagColor = 'bg-gray-100 text-gray-600'
    let rankColor = 'bg-tn-navy'

    if (p.score >= 82) {
      tag = 'Best'
      tagColor = 'bg-emerald-100 text-emerald-700'
      rankColor = 'bg-emerald-500'
    } else if (p.score >= 68) {
      tag = 'Good'
      tagColor = 'bg-amber-100 text-amber-700'
      rankColor = 'bg-amber-500'
    } else if (p.score >= 48) {
      tag = 'Fair'
      tagColor = 'bg-blue-100 text-blue-700'
      rankColor = 'bg-blue-500'
    }

    return {
      ...p,
      id: `PLAN-${rank}`,
      rank,
      tag,
      tagColor,
      rankColor,
      isTopPlan: rank <= 5,
      isTop5: rank <= 5,
    }
  })
}

/**
 * Generates and ranks all AI Resolution Plans using Model 2.
 * Returns ALL generated plans without truncation.
 */
async function generateResolutionPlans(tenderA, tenderB, distanceMeters, overlapDays, catInfoA, catInfoB, riskData, relatedConflictInfo = null, chainTenders = []) {
  const candidatePlans = buildCandidatePlans(tenderA, tenderB, distanceMeters, overlapDays, catInfoA, catInfoB, riskData, relatedConflictInfo, chainTenders)

  const safeCatA = catInfoA || { group: 'general', flags: { digs: false, blocksRoad: false } }
  const safeCatB = catInfoB || { group: 'general', flags: { digs: false, blocksRoad: false } }

  const conflictContext = {
    distanceMeters: Math.max(0, distanceMeters),
    overlapDays: Math.max(1, overlapDays),
    categoryGroupA: safeCatA.group || 'general',
    categoryGroupB: safeCatB.group || 'general',
    categoryClashScore: riskData?.riskScore || 70,
    combinedEstimatedValue: (tenderA.estimatedValue || 0) + (tenderB.estimatedValue || 0),
    sameDepartment: tenderA.departmentId === tenderB.departmentId ? 1 : 0,
    digsBoth: safeCatA.flags?.digs && safeCatB.flags?.digs ? 1 : 0,
    blocksRoadBoth: safeCatA.flags?.blocksRoad && safeCatB.flags?.blocksRoad ? 1 : 0,
  }

  // 1. Attempt Model 2 scoring via Python Microservice (/predict-plans)
  try {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), 3000)

    const res = await fetch(`${PREDICTION_SERVICE_URL}/predict-plans`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conflict: conflictContext,
        plans: candidatePlans,
      }),
      signal: controller.signal,
    })

    clearTimeout(timeoutId)

    if (res.ok) {
      const data = await res.json()
      if (data && Array.isArray(data.plans) && data.plans.length > 0) {
        return data.plans // Returns all plans scored and ranked by Model 2
      }
    }
  } catch (err) {
    // Model 2 call timed out or service offline — gracefully use deterministic ML fallback
  }

  // 2. High-precision fallback scoring
  return scoreAndRankPlansFallback(conflictContext, candidatePlans)
}

module.exports = {
  evaluateRiskAndImpact,
  generateResolutionPlans,
  buildCandidatePlans,
  scoreAndRankPlansFallback,
}
