// src/services/conflictDetectionService.js
/**
 * Tender Conflict Detection Engine
 * --------------------------------
 * High-performance nightly job that:
 *  1. Loads live, non-cancelled, non-deleted tenders with valid future closing dates.
 *  2. Validates coordinates and dates (Tamil Nadu bounds: lat 8.0-13.6, lon 76.0-80.4).
 *  3. Employs a 2D spatial grid (0.05° buckets) to prune comparisons to O(N) nearby pairs.
 *  4. Evaluates timeline overlap (>= 1 day) and category clash flags.
 *  5. Scores candidates in batches using the LightGBM microservice (or rules fallback).
 *  6. Generates adaptive resolution plans for detected conflicts.
 *  7. Persists results to the 'conflicts' collection with atomic counter IDs (CNF-1001...).
 *  8. Enforces duplicate deduplication, in-place signature refreshes, and auto-resolution.
 *  9. Emits a comprehensive run summary with timings and counts.
 */

const crypto = require('crypto')
const path = require('path')
const fs = require('fs')
const { spawn } = require('child_process')
const Tender = require('../models/Tender')
const Department = require('../models/Department')
const Category = require('../models/Category')
const District = require('../models/District')
const Conflict = require('../models/Conflict')
const { getNextSequence } = require('../models/Counter')
const { resolveCategoryInfo, computeCategoryConflictScore } = require('../config/conflictCategoryConfig')
const { evaluateRiskAndImpact, generateResolutionPlans } = require('./conflictPlanService')

// Configuration values with robust environment variable overrides
const CONFLICT_RADIUS_METERS = Number(process.env.CONFLICT_RADIUS_METERS) || 5000
const PREDICTION_SERVICE_URL = process.env.PREDICTION_SERVICE_URL || 'http://127.0.0.1:5001'
const PREDICTION_SERVICE_TIMEOUT_MS = Number(process.env.PREDICTION_SERVICE_TIMEOUT_MS) || 5000
const PREDICTION_BATCH_SIZE = Number(process.env.PREDICTION_BATCH_SIZE) || 100
const GRID_CELL_SIZE = 0.05 // ~5.5 km grid cell for spatial pruning
const ONE_DAY_MS = 24 * 60 * 60 * 1000

// Concurrency lock: Only one detection run may be active at any time
let _isRunActive = false

/**
 * Standard Haversine distance in meters
 */
function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000.0 // Earth radius in meters
  const toRad = Math.PI / 180.0
  const dLat = (lat2 - lat1) * toRad
  const dLon = (lon2 - lon1) * toRad
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

function diffDays(d1, d2) {
  return Math.round(Math.abs(new Date(d1).getTime() - new Date(d2).getTime()) / ONE_DAY_MS)
}

/**
 * Validates coordinate bounds against the geographical boundary of Tamil Nadu.
 * Lat: 8.0° to 13.6° N, Lon: 76.0° to 80.4° E.
 */
function isValidTamilNaduCoordinates(lat, lon) {
  if (lat == null || lon == null) return false
  const numLat = Number(lat)
  const numLon = Number(lon)
  if (isNaN(numLat) || isNaN(numLon)) return false
  return numLat >= 8.0 && numLat <= 13.6 && numLon >= 76.0 && numLon <= 80.4
}

/**
 * Generates an MD5 signature hash representing all inputs that drive the conflict analysis.
 */
function computeConflictSignature(t1, t2, distM, overlapDays) {
  const payload = [
    t1.tenderCode,
    t1.title,
    t1.department,
    t1.category,
    t1.startDate.toISOString(),
    t1.closingDate.toISOString(),
    t1.estimatedValue,
    t1.latitude,
    t1.longitude,
    t2.tenderCode,
    t2.title,
    t2.department,
    t2.category,
    t2.startDate.toISOString(),
    t2.closingDate.toISOString(),
    t2.estimatedValue,
    t2.latitude,
    t2.longitude,
    Math.round(distM),
    overlapDays,
  ].join('|')

  return crypto.createHash('md5').update(payload).digest('hex')
}

/**
 * Ensures the Python Dual-Model Prediction Service is online on port 5001.
 * If offline, attempts to auto-launch it using the project virtualenv.
 */
async function ensurePredictionServiceRunning() {
  try {
    const res = await fetch(`${PREDICTION_SERVICE_URL}/health`, { signal: AbortSignal.timeout(1500) })
    if (res.ok) return true
  } catch (_) {
    // Service offline
  }

  try {
    const py = path.resolve(__dirname, '../../../mlmodels/venv/Scripts/python.exe')
    const script = path.resolve(__dirname, '../../../mlmodels/predict_service.py')

    if (fs.existsSync(py) && fs.existsSync(script)) {
      console.log('[ConflictDetection] Auto-starting Python ML prediction service on port 5001...')
      const child = spawn(py, [script], {
        detached: true,
        stdio: 'ignore',
        cwd: path.dirname(script),
      })
      child.unref()

      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 500))
        try {
          const res = await fetch(`${PREDICTION_SERVICE_URL}/health`, { signal: AbortSignal.timeout(1000) })
          if (res.ok) {
            console.log('[ConflictDetection] Python ML prediction service ready.')
            return true
          }
        } catch (_) {}
      }
    }
  } catch (err) {
    console.warn('[ConflictDetection] Could not auto-launch prediction service:', err.message)
  }
  return false
}

/**
 * Calls the Python LightGBM Prediction Service via HTTP POST /predict.
 * Returns null if service is unreachable or errors.
 */
async function callPredictionService(batchPairs) {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), PREDICTION_SERVICE_TIMEOUT_MS)

  try {
    const payload = batchPairs.map((p) => ({
      pairId: p.pairKey,
      tenderA: {
        tenderCode: p.tenderA.tenderCode,
        title: p.tenderA.title,
        description: p.tenderA.description || '',
        department: p.tenderA.departmentName,
        category: p.tenderA.categoryName,
        categoryGroup: p.catInfoA.group,
        district: p.tenderA.districtName,
        latitude: p.tenderA.latitude,
        longitude: p.tenderA.longitude,
        year: p.tenderA.startDate.getFullYear(),
      },
      tenderB: {
        tenderCode: p.tenderB.tenderCode,
        title: p.tenderB.title,
        description: p.tenderB.description || '',
        department: p.tenderB.departmentName,
        category: p.tenderB.categoryName,
        categoryGroup: p.catInfoB.group,
        district: p.tenderB.districtName,
        latitude: p.tenderB.latitude,
        longitude: p.tenderB.longitude,
        year: p.tenderB.startDate.getFullYear(),
      },
      distanceKm: p.distKm,
      distanceMeters: p.distM,
      conflictRadiusMeters: CONFLICT_RADIUS_METERS,
      categoryGroupA: p.catInfoA.group,
      categoryGroupB: p.catInfoB.group,
      categorySimilarity: Number((p.catConflict.score / 100.0).toFixed(3)),
    }))

    const res = await fetch(`${PREDICTION_SERVICE_URL}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairs: payload }),
      signal: controller.signal,
    })

    clearTimeout(timeoutId)

    if (!res.ok) {
      console.warn(`[ConflictDetection] Prediction service returned HTTP ${res.status}`)
      return null
    }

    const data = await res.json()
    return data.results || null
  } catch (err) {
    clearTimeout(timeoutId)
    console.warn(`[ConflictDetection] Prediction service call failed (${err.message}). Falling back to rule-based evaluation.`)
    return null
  }
}

/**
 * Detects 3+ tender chains along the corridor (e.g. T1 -> T2 -> T3).
 */
function findChainTendersForPair(t1, t2, allTenders, maxDistM = 5000) {
  const ONE_DAY = 86400000
  const s1 = new Date(t1.startDate).getTime()
  const c1 = new Date(t1.closingDate).getTime()
  const s2 = new Date(t2.startDate).getTime()
  const c2 = new Date(t2.closingDate).getTime()

  const minWindow = Math.min(s1, s2)
  const maxWindow = Math.max(c1, c2)

  const chain = []

  for (const t of allTenders) {
    if (t.tenderCode === t1.tenderCode || t.tenderCode === t2.tenderCode) continue
    if (!t.catInfo?.flags?.physicalWorks) continue

    const distToT1 = haversineDistanceMeters(t.latitude, t.longitude, t1.latitude, t1.longitude)
    const distToT2 = haversineDistanceMeters(t.latitude, t.longitude, t2.latitude, t2.longitude)
    if (distToT1 > maxDistM && distToT2 > maxDistM) continue

    const tStart = new Date(t.startDate).getTime()
    const tClose = new Date(t.closingDate).getTime()

    // Check relationship with t1 and t2
    const overlapsWindow = (tStart <= maxWindow + 30 * ONE_DAY) && (tClose >= minWindow - 30 * ONE_DAY)
    if (!overlapsWindow) continue

    let overlapRelation = 'Corridor Chain Project'
    const overlapsT1 = tStart <= c1 && tClose >= s1
    const overlapsT2 = tStart <= c2 && tClose >= s2

    if (overlapsT1 && overlapsT2) {
      overlapRelation = `Compound overlap with both ${t1.tenderCode} and ${t2.tenderCode}`
    } else if (overlapsT1 && !overlapsT2) {
      overlapRelation = `Overlaps with ${t1.tenderCode} during early stage; precedes ${t2.tenderCode}`
    } else if (overlapsT2 && !overlapsT1) {
      overlapRelation = `Overlaps with ${t2.tenderCode} (${new Date(tStart).toISOString().split('T')[0]}); no date clash with departed ${t1.tenderCode}`
    } else if (tStart > maxWindow) {
      overlapRelation = `Scheduled post-turnover (+${Math.ceil((tStart - maxWindow) / ONE_DAY)}d)`
    }

    chain.push({
      tenderCode: t.tenderCode,
      name: t.title || t.name,
      department: t.departmentName || t.department || 'Department',
      startDate: new Date(tStart),
      closingDate: new Date(tClose),
      overlapRelation,
    })
  }

  return chain
}

/**
 * Main detection routine
 */
async function runConflictDetection(options = {}) {
  const startTime = Date.now()

  // Concurrency check
  if (_isRunActive) {
    console.warn('[ConflictDetection] A detection run is already in progress. Skipping this invocation.')
    return { skipped: true, reason: 'Already in progress' }
  }

  _isRunActive = true
  const now = new Date()

  const summary = {
    tendersLoaded: 0,
    tendersUsed: 0,
    tendersSkipped: 0,
    skipReasons: {},
    candidatePairs: 0,
    pairsSentToModel: 0,
    conflictsDetected: 0,
    conflictsInserted: 0,
    conflictsRefreshed: 0,
    duplicatesSkipped: 0,
    conflictsAutoResolved: 0,
    method: 'model',
    durationMs: 0,
  }

  function recordSkip(reason) {
    summary.tendersSkipped++
    summary.skipReasons[reason] = (summary.skipReasons[reason] || 0) + 1
  }

  try {
    console.log(`[ConflictDetection] Starting run at ${now.toISOString()}`)

    // 1. Load active tenders that are not completed, cancelled, or deleted
    // Must populate Department, Category, and District to resolve names
    const rawTenders = await Tender.find({
      isCancelled: { $ne: true },
      isDeleted: { $ne: true },
      status: { $ne: 'Completed' },
      closingDate: { $gt: now },
    })
      .populate('departmentId', 'name code')
      .populate('categoryId', 'name type')
      .populate('districtId', 'name')
      .lean()

    summary.tendersLoaded = rawTenders.length
    console.log(`[ConflictDetection] Loaded ${rawTenders.length} candidate tender documents from database.`)

    // 2. Normalize and validate tender coordinates and dates
    const validTenders = []
    for (const t of rawTenders) {
      const code = t.tenderCode || t._id.toString()
      const lat = t.startLatitude != null ? t.startLatitude : t.latitude
      const lon = t.startLongitude != null ? t.startLongitude : t.longitude

      if (!isValidTamilNaduCoordinates(lat, lon)) {
        recordSkip('invalid_or_out_of_bounds_coordinates')
        console.warn(`[ConflictDetection] Skipping tender ${code}: coordinates (${lat}, ${lon}) out of Tamil Nadu bounds.`)
        continue
      }

      if (!t.startDate || isNaN(new Date(t.startDate).getTime())) {
        recordSkip('missing_or_invalid_startDate')
        console.warn(`[ConflictDetection] Skipping tender ${code}: missing or invalid startDate.`)
        continue
      }

      if (!t.closingDate || isNaN(new Date(t.closingDate).getTime())) {
        recordSkip('missing_or_invalid_closingDate')
        console.warn(`[ConflictDetection] Skipping tender ${code}: missing or invalid closingDate.`)
        continue
      }

      const sDate = new Date(t.startDate)
      const cDate = new Date(t.closingDate)
      if (cDate <= sDate) {
        recordSkip('closingDate_before_startDate')
        console.warn(`[ConflictDetection] Skipping tender ${code}: closingDate (${cDate.toISOString()}) <= startDate (${sDate.toISOString()}).`)
        continue
      }

      const deptName = t.departmentId?.name || 'Unknown Department'
      const deptCode = t.departmentId?.code || 'DEPT'
      const catName = t.categoryId?.name || t.productCategory || 'Civil Works'
      const distName = t.districtId?.name || t.district || 'Tamil Nadu'

      const catInfo = resolveCategoryInfo(catName, t.categoryId?._id, t.procurementType)

      validTenders.push({
        _id: t._id,
        tenderCode: code,
        title: t.title || 'Untitled Tender',
        description: t.description || '',
        departmentName: deptName,
        departmentCode: deptCode,
        departmentId: t.departmentId?._id || t.departmentId,
        categoryName: catName,
        categoryId: t.categoryId?._id || t.categoryId,
        catInfo,
        districtName: distName,
        districtId: t.districtId?._id || t.districtId,
        location: t.location || '',
        taluk: t.taluk || '',
        village: t.village || '',
        latitude: Number(lat),
        longitude: Number(lon),
        startDate: sDate,
        closingDate: cDate,
        duration: t.duration || String(Math.round((cDate - sDate) / ONE_DAY_MS)),
        estimatedValue: Number(t.estimatedValue) || 0,
      })
    }

    summary.tendersUsed = validTenders.length
    console.log(`[ConflictDetection] Validated ${validTenders.length} tenders for spatial pairing.`)

    // 3. Build 2D Spatial Grid Index
    const spatialGrid = new Map()
    for (const t of validTenders) {
      const gx = Math.floor(t.latitude / GRID_CELL_SIZE)
      const gy = Math.floor(t.longitude / GRID_CELL_SIZE)
      const key = `${gx}_${gy}`
      if (!spatialGrid.has(key)) {
        spatialGrid.set(key, [])
      }
      spatialGrid.get(key).push(t)
    }

    // 4. Find Candidate Pairs
    const candidatePairsMap = new Map()

    for (const tA of validTenders) {
      const gx = Math.floor(tA.latitude / GRID_CELL_SIZE)
      const gy = Math.floor(tA.longitude / GRID_CELL_SIZE)

      // Query 3x3 neighboring cells
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const neighborKey = `${gx + dx}_${gy + dy}`
          const cellTenders = spatialGrid.get(neighborKey)
          if (!cellTenders) continue

          for (const tB of cellTenders) {
            // Uniquely order pairs by tenderCode
            if (tA.tenderCode >= tB.tenderCode) continue

            const pairKey = `${tA.tenderCode}__${tB.tenderCode}`
            if (candidatePairsMap.has(pairKey)) continue

            // A. Proximity Check
            const distM = haversineDistanceMeters(tA.latitude, tA.longitude, tB.latitude, tB.longitude)
            if (distM > CONFLICT_RADIUS_METERS) continue

            // B. Timeline Overlap Check (>= 1 day overlap)
            const overlapStart = Math.max(tA.startDate.getTime(), tB.startDate.getTime())
            const overlapEnd = Math.min(tA.closingDate.getTime(), tB.closingDate.getTime())

            if (overlapEnd < overlapStart) {
              // Non-overlapping project windows never clash
              continue
            }

            const overlapDays = Math.max(1, Math.ceil((overlapEnd - overlapStart) / ONE_DAY_MS))

            // C. Category Conflict Check
            const catConflict = computeCategoryConflictScore(tA.catInfo, tB.catInfo)
            if (!tA.catInfo.flags.physicalWorks || !tB.catInfo.flags.physicalWorks) {
              // Goods / non-works tenders do not conflict with civil construction
              continue
            }

            candidatePairsMap.set(pairKey, {
              pairKey,
              tenderA: tA,
              tenderB: tB,
              distM,
              distKm: Number((distM / 1000.0).toFixed(3)),
              overlapDays,
              catInfoA: tA.catInfo,
              catInfoB: tB.catInfo,
              catConflict,
            })
          }
        }
      }
    }

    const candidatePairs = Array.from(candidatePairsMap.values())
    summary.candidatePairs = candidatePairs.length
    summary.pairsSentToModel = candidatePairs.length
    console.log(`[ConflictDetection] Filtered ${candidatePairs.length} candidate pairs meeting distance and date overlap preconditions.`)

    // 5. Score Pairs in Batches with Model (with graceful Rules fallback)
    await ensurePredictionServiceRunning()
    const scoredPairs = []
    let usedRuleFallback = false

    for (let i = 0; i < candidatePairs.length; i += PREDICTION_BATCH_SIZE) {
      const batch = candidatePairs.slice(i, i + PREDICTION_BATCH_SIZE)
      const modelResults = await callPredictionService(batch)

      if (modelResults && modelResults.length === batch.length) {
        for (let j = 0; j < batch.length; j++) {
          const item = batch[j]
          const res = modelResults[j]
          scoredPairs.push({
            ...item,
            conflictLabel: res.conflictLabel,
            conflictProbability: res.conflictProbability,
            method: 'model',
          })
        }
      } else {
        usedRuleFallback = true
        for (const item of batch) {
          // Rule-based decision
          const isConflict = item.distM <= CONFLICT_RADIUS_METERS && item.overlapDays >= 1 && item.catConflict.clashes
          const approxProb = isConflict
            ? Math.min(0.99, Math.max(0.40, item.catConflict.score / 100.0))
            : Math.max(0.01, item.catConflict.score / 200.0)

          scoredPairs.push({
            ...item,
            conflictLabel: isConflict ? 1 : 0,
            conflictProbability: Number(approxProb.toFixed(4)),
            method: 'rules',
          })
        }
      }
    }

    summary.method = usedRuleFallback ? (candidatePairs.length > 0 && !scoredPairs.some(p => p.method === 'model') ? 'rules' : 'hybrid') : 'model'

    // Filter to positive conflicts
    const detectedConflicts = scoredPairs.filter((p) => p.conflictLabel === 1)
    summary.conflictsDetected = detectedConflicts.length
    console.log(`[ConflictDetection] Predicted ${detectedConflicts.length} active conflicts out of ${scoredPairs.length} scored candidates.`)

    // 6. Cluster Detected Conflicts into Connected Corridors & Synchronize with MongoDB
    // Tenders that mutually clash form a connected cluster along the civic corridor
    const tenderCodeToObj = new Map()
    const tenderAdj = new Map()

    for (const item of detectedConflicts) {
      const codeA = item.tenderA.tenderCode
      const codeB = item.tenderB.tenderCode
      if (!tenderCodeToObj.has(codeA)) tenderCodeToObj.set(codeA, item.tenderA)
      if (!tenderCodeToObj.has(codeB)) tenderCodeToObj.set(codeB, item.tenderB)

      if (!tenderAdj.has(codeA)) tenderAdj.set(codeA, new Set())
      if (!tenderAdj.has(codeB)) tenderAdj.set(codeB, new Set())
      tenderAdj.get(codeA).add(codeB)
      tenderAdj.get(codeB).add(codeA)
    }

    const visitedTenders = new Set()
    const clusters = []

    for (const code of tenderAdj.keys()) {
      if (visitedTenders.has(code)) continue

      const componentTenderCodes = []
      const queue = [code]
      visitedTenders.add(code)

      while (queue.length > 0) {
        const curr = queue.shift()
        componentTenderCodes.push(curr)
        const neighbors = tenderAdj.get(curr) || []
        for (const nbr of neighbors) {
          if (!visitedTenders.has(nbr)) {
            visitedTenders.add(nbr)
            queue.push(nbr)
          }
        }
      }

      const clusterTenders = componentTenderCodes.map((c) => tenderCodeToObj.get(c)).filter(Boolean)
      const tenderCodeSet = new Set(componentTenderCodes)
      const clusterPairs = detectedConflicts.filter(
        (p) => tenderCodeSet.has(p.tenderA.tenderCode) && tenderCodeSet.has(p.tenderB.tenderCode)
      )

      clusters.push({
        tenders: clusterTenders,
        pairs: clusterPairs,
      })
    }

    function toTenderSnapshot(t, isStarted = false) {
      const sDate = t.startDate ? new Date(t.startDate) : new Date()
      const cDate = t.closingDate ? new Date(t.closingDate) : new Date(sDate.getTime() + 30 * 86400000)
      return {
        tenderId: t._id || t.tenderId,
        tenderCode: t.tenderCode,
        name: t.name || t.title || 'Civic Infrastructure Project',
        department: t.departmentName || t.department || 'Unknown Department',
        departmentId: t.departmentId,
        category: t.categoryName || t.category || 'Civil Works',
        categoryId: t.categoryId,
        district: t.districtName || t.district || 'Tamil Nadu',
        districtId: t.districtId,
        location: t.location || '',
        taluk: t.taluk || '',
        village: t.village || '',
        latitude: t.latitude,
        longitude: t.longitude,
        startDate: sDate,
        closingDate: cDate,
        duration: t.duration || String(Math.round((cDate - sDate) / 86400000)),
        estimatedValue: t.estimatedValue || 0,
        isStarted: Boolean(isStarted),
        canReschedule: !isStarted,
        lockedReason: isStarted ? `Project commenced on site (${sDate.toISOString().split('T')[0]}). Cannot be rescheduled.` : null,
      }
    }

    const activePairKeys = new Set()

    for (const cluster of clusters) {
      // Sort cluster tenders chronologically by startDate
      const sortedTenders = [...cluster.tenders].sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
      const anyTenderStarted = sortedTenders.some((t) => t.startDate && new Date(t.startDate) <= now)
      const targetStatus = anyTenderStarted ? 'Rejected' : 'Pending'

      if (cluster.pairs.length === 1) {
        // ── Case A: Standalone 2-Tender Conflict ──
        const item = cluster.pairs[0]
        activePairKeys.add(item.pairKey)

        const t1 = item.tenderA
        const t2 = item.tenderB
        const t1Started = t1.startDate && new Date(t1.startDate) <= now
        const t2Started = t2.startDate && new Date(t2.startDate) <= now

        const snap1 = toTenderSnapshot(t1, t1Started)
        const snap2 = toTenderSnapshot(t2, t2Started)

        const riskData = evaluateRiskAndImpact(t1, t2, item.distM, item.overlapDays, item.catInfoA, item.catInfoB, item.catConflict)
        const signature = computeConflictSignature(t1, t2, item.distM, item.overlapDays)
        const timeDiffDays = diffDays(t1.startDate, t2.startDate)

        const existing = await Conflict.findOne({ pairKey: item.pairKey })
        if (existing) {
          summary.duplicatesSkipped++
          await Conflict.updateOne({ _id: existing._id }, { $set: { lastSeenAt: now } })
          continue
        }

        const seq = await getNextSequence('conflict')
        const conflictId = `CNF-${1000 + seq}`
        summary.conflictsInserted++

        const plans = await generateResolutionPlans(t1, t2, item.distM, item.overlapDays, item.catInfoA, item.catInfoB, riskData, null, [])

        await Conflict.create({
          conflictId,
          pairKey: item.pairKey,
          signature,
          status: targetStatus,
          rejectedAt: anyTenderStarted ? now : null,
          rejectedReason: anyTenderStarted ? 'Automatically Rejected: One or more tenders commenced on site.' : null,
          autoRejectedDueToOngoing: anyTenderStarted,
          ongoingTenderCodes: [t1Started ? t1.tenderCode : null, t2Started ? t2.tenderCode : null].filter(Boolean),
          level: riskData.level,
          priority: riskData.priority,
          title: riskData.title,
          overview: riskData.overview,
          reason: riskData.reason,
          riskScore: riskData.riskScore,
          conflictProbability: item.conflictProbability,
          method: item.method,
          distanceKm: item.distKm,
          distanceMeters: Math.round(item.distM),
          overlapDays: item.overlapDays,
          timeDifferenceDays: timeDiffDays,
          trafficDelayImpact: riskData.trafficDelayImpact,
          constructionDelayImpact: riskData.constructionDelayImpact,
          overallImpact: riskData.overallImpact,
          impact: riskData.impact,
          summary: riskData.summary,
          isRelatedConflict: false,
          relatedConflictId: null,
          isCombinedConflict: false,
          combinedFromConflictIds: [],
          location: {
            district: t1.districtName || t2.districtName || 'Tamil Nadu',
            taluk: t1.taluk || t2.taluk || '',
            village: t1.village || t2.village || '',
          },
          tender1: snap1,
          tender2: snap2,
          tenders: [snap1, snap2],
          plans,
          planCount: plans.length,
          lastUpdated: now,
          lastSeenAt: now,
        })
      } else {
        // ── Case B: Multi-Tender Corridor Conflict (3+ Projects) ──
        // Consolidate directly into ONE unified corridor conflict.
        // Do NOT create or save intermediate deleted pairwise conflicts to avoid wasted IDs and DB clutter.
        const sortedCodes = sortedTenders.map((t) => t.tenderCode.replace(/[^a-zA-Z0-9]/g, '_')).sort()
        const combinedPairKey = `COMBINED__${sortedCodes.join('__')}`
        const combinedSignature = crypto.createHash('sha256').update(combinedPairKey).digest('hex')
        activePairKeys.add(combinedPairKey)

        const existingCombined = await Conflict.findOne({ pairKey: combinedPairKey })
        if (existingCombined) {
          summary.duplicatesSkipped++
          await Conflict.updateOne({ _id: existingCombined._id }, { $set: { lastSeenAt: now } })
          continue
        }

        const combSeq = await getNextSequence('conflict')
        const combinedConflictId = `CNF-${1000 + combSeq}`
        summary.conflictsInserted++

        const t1 = sortedTenders[0]
        const t2 = sortedTenders[1]
        const remainingChain = sortedTenders.slice(2).map((t, idx) => ({
          tenderCode: t.tenderCode,
          name: t.title || t.name,
          department: t.departmentName || t.department,
          startDate: t.startDate,
          closingDate: t.closingDate,
          overlapRelation: `Phase ${idx + 3} Corridor Contractor`,
        }))

        const maxDistM = Math.max(...cluster.pairs.map((p) => p.distM))
        const maxOverlapDays = Math.max(...cluster.pairs.map((p) => p.overlapDays))
        const catInfoA = resolveCategoryInfo(t1.categoryName || t1.category || 'Civil Works')
        const catInfoB = resolveCategoryInfo(t2.categoryName || t2.category || 'Civil Works')
        const catConflict = computeCategoryConflictScore(catInfoA, catInfoB)
        const riskData = evaluateRiskAndImpact(t1, t2, maxDistM, maxOverlapDays, catInfoA, catInfoB, catConflict)

        const plans = await generateResolutionPlans(t1, t2, maxDistM, maxOverlapDays, catInfoA, catInfoB, riskData, null, remainingChain)

        const ongoingCodes = sortedTenders
          .filter((t) => t.startDate && new Date(t.startDate) <= now)
          .map((t) => t.tenderCode)

        const snapshots = sortedTenders.map((t) => toTenderSnapshot(t, t.startDate && new Date(t.startDate) <= now))

        await Conflict.create({
          conflictId: combinedConflictId,
          pairKey: combinedPairKey,
          signature: combinedSignature,
          status: targetStatus,
          rejectedAt: anyTenderStarted ? now : null,
          rejectedReason: anyTenderStarted ? 'Automatically Rejected: One or more participating tenders have already commenced on site.' : null,
          autoRejectedDueToOngoing: anyTenderStarted,
          ongoingTenderCodes: ongoingCodes,
          hasOngoingTender: anyTenderStarted,
          level: 'High',
          priority: 'Critical',
          title: `Corridor Contention: ${sortedTenders.map((t) => t.departmentName || t.department).filter((v, i, a) => a.indexOf(v) === i).join(' ↔ ')} (${sortedTenders.length} Projects)`,
          overview: `Consolidated corridor conflict across ${sortedTenders.length} participating projects (${sortedTenders.map((t) => t.tenderCode).join(', ')}) clashing along this civic infrastructure stretch.`,
          reason: `Simultaneous spatial overlap and timeline collision across ${sortedTenders.length} inter-departmental projects on the same civic corridor stretch.`,
          riskScore: 90,
          conflictProbability: 0.95,
          method: 'model',
          distanceKm: Number((maxDistM / 1000.0).toFixed(3)),
          distanceMeters: Math.round(maxDistM),
          overlapDays: maxOverlapDays,
          timeDifferenceDays: diffDays(t1.startDate, t2.startDate),
          trafficDelayImpact: 'High',
          constructionDelayImpact: 'High',
          overallImpact: 'High',
          impact: [
            'Severe corridor traffic disruption across multiple arterial road sections',
            'Multiple contractors scheduled concurrently on the same roadway reservation',
            'High risk of heavy machinery striking concurrent utility pipelines and cable conduits',
            'Cumulative public inconvenience and vehicular gridlock over project durations',
          ],
          summary: {
            locationMatch: true,
            timelineMatch: true,
            resourceConflict: true,
            departmentConflict: true,
          },
          isRelatedConflict: false,
          relatedConflictId: null,
          isCombinedConflict: false,
          combinedFromConflictIds: [],
          combinedTenderCount: sortedTenders.length,
          combinationNote: null,
          location: {
            district: t1.districtName || 'Tamil Nadu',
            taluk: t1.taluk || '',
            village: t1.village || '',
          },
          tender1: snapshots[0],
          tender2: snapshots[1],
          tenders: snapshots,
          plans,
          planCount: plans.length,
          hasMultiTenderChain: true,
          chainDescription: `Multi-tender corridor contention across ${sortedTenders.length} state infrastructure projects.`,
          multiTenderChain: sortedTenders.map((t, idx) => ({
            tenderCode: t.tenderCode,
            name: t.title || t.name,
            department: t.departmentName || t.department,
            startDate: t.startDate,
            closingDate: t.closingDate,
            overlapRelation: idx === 0 ? 'Corridor Anchor Project' : idx === 1 ? 'Primary Overlap Project' : `Phase ${idx + 1} Corridor Contractor`,
          })),
          lastUpdated: now,
          lastSeenAt: now,
        })
      }
    }

    // 7. Auto-Resolve prior Active conflicts that were not detected in tonight's run
    const autoResolvedResult = await Conflict.updateMany(
      {
        status: 'Active',
        pairKey: { $nin: Array.from(activePairKeys) },
      },
      {
        $set: {
          status: 'Resolved',
          resolvedAt: now,
          resolvedReason: 'Tenders were rescheduled, cancelled, completed or distance/timeline cleared',
          lastUpdated: now,
        },
      }
    )

    summary.conflictsAutoResolved = autoResolvedResult.modifiedCount || 0

    // 8. Auto-Reject any active, pending, requested, or rechecking conflict whose tender has started or exceeded
    await autoRejectOngoingConflicts(now)
  } catch (err) {
    console.error('[ConflictDetection] Run encountered error:', err)
    throw err
  } finally {
    _isRunActive = false
    summary.durationMs = Date.now() - startTime
    console.log('[ConflictDetection] Run Summary:', JSON.stringify(summary, null, 2))
  }

  return summary
}

/**
 * Automatically rejects any unresolved conflicts (Active, Pending, Requested, Recheck, Rechecking)
 * whose tender(s) have already started or exceeded their start date.
 * For conflicts where one tender started and other(s) have not, creates a successor conflict
 * for the remaining tender(s) with dates planned according to the ongoing tender.
 */
async function autoRejectOngoingConflicts(now = new Date()) {
  const mongoose = require('mongoose')
  if (mongoose.connection?.readyState !== 1) {
    return { rejectedCount: 0, rejectedIds: [] }
  }

  const unresolvedStatuses = ['Active', 'Pending', 'Requested', 'Recheck', 'Rechecking']
  const docs = await Conflict.find({
    status: { $in: unresolvedStatuses },
    $or: [
      { 'tender1.startDate': { $lte: now } },
      { 'tender2.startDate': { $lte: now } },
    ],
  })

  let count = 0
  for (const doc of docs) {
    const t1Started = doc.tender1?.startDate && new Date(doc.tender1.startDate) <= now
    const t2Started = doc.tender2?.startDate && new Date(doc.tender2.startDate) <= now

    if (t1Started || t2Started) {
      const code = t1Started ? doc.tender1.tenderCode : doc.tender2.tenderCode
      const sDate = t1Started ? doc.tender1.startDate : doc.tender2.startDate
      const sDateStr = new Date(sDate).toISOString().split('T')[0]

      doc.status = 'Rejected'
      doc.rejectedAt = doc.rejectedAt || now
      doc.rejectedReason = `Automatically Rejected: Project ${code} commenced on site (${sDateStr}) before conflict was resolved. Manual resolution, approval, and schedule editing are permanently locked.`
      doc.autoRejectedDueToOngoing = true
      doc.ongoingTenderCodes = [t1Started ? doc.tender1.tenderCode : null, t2Started ? doc.tender2.tenderCode : null].filter(Boolean)

      if (doc.tender1) {
        doc.tender1.isStarted = Boolean(t1Started)
        doc.tender1.canReschedule = !t1Started
        if (t1Started) doc.tender1.lockedReason = `Project commenced on site (${sDateStr}). Cannot be rescheduled.`
      }
      if (doc.tender2) {
        doc.tender2.isStarted = Boolean(t2Started)
        doc.tender2.canReschedule = !t2Started
        if (t2Started) doc.tender2.lockedReason = `Project commenced on site (${sDateStr}). Cannot be rescheduled.`
      }

      await doc.save()
      count++

      // Neglect the started tender and create another conflict for remaining tender
      if ((t1Started && !t2Started) || (t2Started && !t1Started)) {
        const startedTender = t1Started ? doc.tender1 : doc.tender2
        const remainingTender = t1Started ? doc.tender2 : doc.tender1

        try {
          // Check if a successor conflict already exists
          const existingSuccessor = await Conflict.findOne({
            relatedConflictId: doc.conflictId,
            status: { $in: ['Active', 'Pending', 'Requested', 'Recheck', 'Rechecking'] },
          })

          if (!existingSuccessor) {
            const seq = await getNextSequence('conflict')
            const newConflictId = `CNF-${1000 + seq}`
            const startedCode = startedTender.tenderCode
            const warningSlide = `${startedCode} is ongoing now . So , The Tenders in this conflict will start in Newly created Date .`

            // Re-generate resolution plans with ongoing tender awareness
            const { generateResolutionPlans } = require('./conflictPlanService')
            const tenderAForPlan = {
              _id: doc.tender1.tenderId,
              tenderCode: doc.tender1.tenderCode,
              title: doc.tender1.name,
              departmentName: doc.tender1.department,
              department: doc.tender1.department,
              startDate: new Date(doc.tender1.startDate),
              closingDate: new Date(doc.tender1.closingDate),
              estimatedValue: doc.tender1.estimatedValue,
            }
            const tenderBForPlan = {
              _id: doc.tender2.tenderId,
              tenderCode: doc.tender2.tenderCode,
              title: doc.tender2.name,
              departmentName: doc.tender2.department,
              department: doc.tender2.department,
              startDate: new Date(doc.tender2.startDate),
              closingDate: new Date(doc.tender2.closingDate),
              estimatedValue: doc.tender2.estimatedValue,
            }

            let successorPlans = []
            try {
              successorPlans = await generateResolutionPlans(
                tenderAForPlan,
                tenderBForPlan,
                doc.distanceMeters || 0,
                doc.overlapDays || 30,
                null,
                null,
                {
                  level: doc.level,
                  priority: doc.priority,
                  trafficDelayImpact: doc.trafficDelayImpact,
                  constructionDelayImpact: doc.constructionDelayImpact,
                  overallImpact: doc.overallImpact,
                  impact: doc.impact || [],
                  summary: doc.summary || {},
                  locationMatch: true,
                  timelineMatch: true,
                  resourceConflict: true,
                  departmentConflict: true,
                },
                { conflictId: doc.conflictId, newTender: remainingTender, existingTender: startedTender }
              )
            } catch (planErr) {
              console.error('Error generating successor plans in autoRejectOngoingConflicts:', planErr)
              successorPlans = doc.plans || []
            }

            await Conflict.create({
              conflictId: newConflictId,
              pairKey: `${doc.pairKey}__REL_${newConflictId}`,
              signature: `${doc.signature}__REL_${newConflictId}`,
              status: 'Pending',
              isRelatedConflict: true,
              relatedConflictId: doc.conflictId,
              relatedConflictReason: `Project ${startedCode} is ongoing now on site. Previous conflict ${doc.conflictId} was rejected. Newly scheduled plan created for remaining project ${remainingTender.tenderCode}.`,
              autoRejectedDueToOngoing: false,
              hasOngoingTender: true,
              ongoingTenderCodes: [startedCode],
              ongoingWarningSlide: warningSlide,
              level: doc.level,
              priority: doc.priority,
              title: `Rescheduled Works: ${remainingTender.name} (Avoids ongoing ${startedCode})`,
              overview: `Project ${startedCode} is actively executing on site. Unstarted tender ${remainingTender.name} (${remainingTender.tenderCode}) has been rescheduled with newly created dates to avoid site clashing.`,
              reason: `Direct site overlap with active ongoing works of ${startedCode}.`,
              riskScore: doc.riskScore,
              conflictProbability: doc.conflictProbability,
              method: doc.method || 'model',
              distanceKm: doc.distanceKm,
              distanceMeters: doc.distanceMeters,
              overlapDays: doc.overlapDays,
              timeDifferenceDays: doc.timeDifferenceDays,
              trafficDelayImpact: doc.trafficDelayImpact,
              constructionDelayImpact: doc.constructionDelayImpact,
              overallImpact: doc.overallImpact,
              impact: doc.impact,
              summary: doc.summary,
              location: doc.location,
              transferredTenders: [
                {
                  tenderCode: remainingTender.tenderCode,
                  tenderName: remainingTender.name,
                  fromConflictId: doc.conflictId,
                  transferredAt: now,
                  reason: `Transferred from rejected conflict ${doc.conflictId} because ${startedCode} commenced works on site.`,
                },
              ],
              tender1: {
                ...(doc.tender1?.toObject ? doc.tender1.toObject() : doc.tender1),
                isStarted: Boolean(t1Started),
                canReschedule: !t1Started,
                lockedReason: t1Started ? `Project commenced on site (${sDateStr}). Cannot be rescheduled.` : null,
              },
              tender2: {
                ...(doc.tender2?.toObject ? doc.tender2?.toObject() : doc.tender2),
                isStarted: Boolean(t2Started),
                canReschedule: !t2Started,
                lockedReason: t2Started ? `Project commenced on site (${sDateStr}). Cannot be rescheduled.` : null,
              },
              plans: successorPlans,
              planCount: successorPlans.length,
              lastUpdated: now,
              lastSeenAt: now,
            })

            try {
              const conflictNotificationService = require('./conflictNotificationService')
              if (typeof conflictNotificationService.notifyConflictDetected === 'function') {
                await conflictNotificationService.notifyConflictDetected({
                  conflictId: newConflictId,
                  title: `New Conflict Plan Generated for ${remainingTender.tenderCode}`,
                  level: doc.level,
                  tender1: doc.tender1,
                  tender2: doc.tender2,
                })
              }
            } catch (notifErr) {
              console.error('Error sending notification for successor conflict:', notifErr)
            }
          }
        } catch (succErr) {
          console.error('Error creating successor conflict for ongoing tender:', succErr)
        }
      }
    }
  }

  return count
}

module.exports = {
  runConflictDetection,
  autoRejectOngoingConflicts,
  haversineDistanceMeters,
  isValidTamilNaduCoordinates,
  computeConflictSignature,
}
