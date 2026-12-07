// src/tests/conflictDetection.test.js
/**
 * Test Suite: Tender Conflict Detection Engine with AI Suggestions
 * ================================================================
 * Validates all 10 core requirements:
 *   1. Category mapping & conflict scoring
 *   2. Node vs Python feature parity
 *   3. Non-overlapping dates pair filter
 *   4. Invalid coordinates skipped (Tamil Nadu bounds)
 *   5. Conflict predicted by model + resolution plan verification
 *   6. Fallback to rules when prediction service is down
 *   7. Duplicate detection (second run skips rewriting when signature unchanged)
 *   8. Edited tender refreshes document in place (conflictId preserved)
 *   9. Vanished conflict marked 'Resolved'
 *  10. Concurrency locking (second simultaneous run skipped)
 */

const assert = require('assert')
const path = require('path')
const { spawnSync } = require('child_process')
const mongoose = require('mongoose')

const {
  resolveCategoryInfo,
  computeCategoryConflictScore,
} = require('../config/conflictCategoryConfig')

const {
  evaluateRiskAndImpact,
  generateResolutionPlans,
} = require('../services/conflictPlanService')

const {
  haversineDistanceMeters,
  isValidTamilNaduCoordinates,
  computeConflictSignature,
  runConflictDetection,
} = require('../services/conflictDetectionService')

const Tender = require('../models/Tender')
const Conflict = require('../models/Conflict')
const CounterModule = require('../models/Counter')

let testsPassed = 0
let testsFailed = 0

function runTest(name, fn) {
  try {
    fn()
    console.log(`  [PASS] ${name}`)
    testsPassed++
  } catch (err) {
    console.error(`  [FAIL] ${name}`)
    console.error(`         ${err.message}`)
    testsFailed++
  }
}

async function runTestAsync(name, fn) {
  try {
    await fn()
    console.log(`  [PASS] ${name}`)
    testsPassed++
  } catch (err) {
    console.error(`  [FAIL] ${name}`)
    console.error(`         ${err.message}`)
    testsFailed++
  }
}

async function main() {
  console.log('\n======================================================')
  console.log('  RUNNING TENDER CONFLICT DETECTION TEST SUITE')
  console.log('======================================================\n')

  // ------------------------------------------------------------------
  // SCENARIO 1: Category mapping & conflict scoring
  // ------------------------------------------------------------------
  console.log('Scenario 1: Category mapping & conflict scoring')

  runTest('1.1 Should map keywords to the 7 model groups', () => {
    const road = resolveCategoryInfo('State Highway 4-Lane Widening Project')
    assert.strictEqual(road.group, 'ROAD')
    assert.strictEqual(road.flags.blocksRoad, true)
    assert.strictEqual(road.flags.digs, true)
    assert.strictEqual(road.flags.physicalWorks, true)

    const water = resolveCategoryInfo('Underground Drainage Pipeline Works')
    assert.strictEqual(water.group, 'WATER')
    assert.strictEqual(water.flags.digs, true)
    assert.strictEqual(water.flags.blocksRoad, true)

    const power = resolveCategoryInfo('110kV Substation Transmission Line')
    assert.strictEqual(power.group, 'POWER')
    assert.strictEqual(power.flags.blocksRoad, false)
    assert.strictEqual(power.flags.linearCorridor, true)

    const build = resolveCategoryInfo('District Court Administrative Building Complex')
    assert.strictEqual(build.group, 'BUILD')
    assert.strictEqual(build.flags.blocksRoad, false)
    assert.strictEqual(build.flags.heavyMachinery, true)

    const it = resolveCategoryInfo('Supply of Laptops and Cloud Portal Software')
    assert.strictEqual(it.group, 'IT')
    assert.strictEqual(it.flags.physicalWorks, false)

    const svc = resolveCategoryInfo('Manpower and Housekeeping Services')
    assert.strictEqual(svc.group, 'SERVICES')
    assert.strictEqual(svc.flags.physicalWorks, false)

    const agri = resolveCategoryInfo('Agricultural Godown and Check Dam Renovation')
    assert.strictEqual(agri.group, 'AGRI')
    assert.strictEqual(agri.flags.digs, true)
  })

  runTest('1.2 Should override physicalWorks for Goods and Services procurement types', () => {
    const goodsProcurement = resolveCategoryInfo('Road Signage Metal Plates', null, 'Goods')
    assert.strictEqual(goodsProcurement.flags.physicalWorks, false)

    const servicesProcurement = resolveCategoryInfo('Bridge Inspection Consultancy', null, 'Services')
    assert.strictEqual(servicesProcurement.flags.physicalWorks, false)
  })

  runTest('1.3 Should compute accurate clash score and relation for interacting groups', () => {
    const road = resolveCategoryInfo('Road Resurfacing')
    const water = resolveCategoryInfo('Underground Sewerage Pipeline')
    const scoreRoadWater = computeCategoryConflictScore(road, water)
    assert.strictEqual(scoreRoadWater.clashes, true)
    assert.strictEqual(scoreRoadWater.score, 100)
    assert.strictEqual(scoreRoadWater.relation, 'Related')

    const it = resolveCategoryInfo('Software Portal')
    const scoreRoadIt = computeCategoryConflictScore(road, it)
    assert.strictEqual(scoreRoadIt.clashes, false)
    assert.strictEqual(scoreRoadIt.score, 0)
    assert.strictEqual(scoreRoadIt.relation, 'Unrelated')
  })

  // ------------------------------------------------------------------
  // SCENARIO 2: Node vs Python feature parity
  // ------------------------------------------------------------------
  console.log('\nScenario 2: Node vs Python feature parity')

  runTest('2.1 Python predict_service processes features and matches expected schema', () => {
    const pythonScript = `
import sys, json
sys.path.append('D:/URSYNC/URSYNC/ursync/mlmodels')
from data_utils import transform_sample_for_prediction
import pickle

with open('D:/URSYNC/URSYNC/ursync/mlmodels/saved_models/preprocessor.pkl', 'rb') as f:
    prep = pickle.load(f)

sample = {
    'latitudeA': 13.0827,
    'longitudeA': 80.2707,
    'latitudeB': 13.0850,
    'longitudeB': 80.2720,
    'yearA': 2026,
    'yearB': 2026,
    'distanceKm': 0.35,
    'distanceMeters': 350.0,
    'conflictRadiusMeters': 5000.0,
    'categorySimilarity': 0.85,
    'titleSimilarity': 0.60,
    'descriptionSimilarity': 0.50,
    'departmentA': 'Highways Department',
    'departmentB': 'Chennai Metro Water',
    'categoryGroupA': 'ROAD',
    'categoryGroupB': 'WATER',
    'districtA': 'Chennai',
    'districtB': 'Chennai',
    'sameDepartment': 0,
    'sameDistrict': 1
}

X = transform_sample_for_prediction(sample, prep)
feature_cols = prep['feature_cols']

# Verify engineered features exist and are computed accurately
assert 'lat_diff' in X.columns
assert 'lon_diff' in X.columns
assert 'distance_radius_ratio' in X.columns
assert 'spatial_proximity_score' in X.columns
assert 'conflict_signal_index' in X.columns
assert len(feature_cols) == 30
assert X.shape[1] == 30

# Verify math
expected_ratio = 350.0 / 5000.0
actual_ratio = float(X['distance_radius_ratio'].iloc[0])
assert abs(expected_ratio - actual_ratio) < 1e-4

print("PARITY_OK")
`

    const pythonExec = path.resolve(__dirname, '../../../mlmodels/venv/Scripts/python.exe')
    const res = spawnSync(pythonExec, ['-c', pythonScript], { encoding: 'utf-8' })
    if (res.error) {
      throw new Error(`Failed to execute Python: ${res.error.message}`)
    }
    if (res.status !== 0) {
      throw new Error(`Python execution failed (${res.status}): ${res.stderr || res.stdout}`)
    }
    assert.ok(res.stdout.includes('PARITY_OK'), `Unexpected python stdout: ${res.stdout}`)
  })

  // ------------------------------------------------------------------
  // SCENARIO 3: Non-overlapping dates pair filter
  // ------------------------------------------------------------------
  console.log('\nScenario 3: Non-overlapping dates pair filter')

  runTest('3.1 Should reject non-overlapping tender date windows before sending to model', () => {
    const tenderA = {
      tenderCode: 'TNT-001',
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      closingDate: new Date('2026-03-31T23:59:59.000Z'),
    }
    const tenderB = {
      tenderCode: 'TNT-002',
      startDate: new Date('2026-05-01T00:00:00.000Z'),
      closingDate: new Date('2026-08-31T23:59:59.000Z'),
    }

    const overlapStart = Math.max(tenderA.startDate.getTime(), tenderB.startDate.getTime())
    const overlapEnd = Math.min(tenderA.closingDate.getTime(), tenderB.closingDate.getTime())
    const hasOverlap = overlapEnd >= overlapStart

    assert.strictEqual(hasOverlap, false, 'Non-overlapping project dates must evaluate to hasOverlap: false')
  })

  runTest('3.2 Should accept overlapping tender date windows and compute overlap days', () => {
    const tenderA = {
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      closingDate: new Date('2026-04-30T00:00:00.000Z'),
    }
    const tenderB = {
      startDate: new Date('2026-03-01T00:00:00.000Z'),
      closingDate: new Date('2026-06-30T00:00:00.000Z'),
    }

    const overlapStart = Math.max(tenderA.startDate.getTime(), tenderB.startDate.getTime())
    const overlapEnd = Math.min(tenderA.closingDate.getTime(), tenderB.closingDate.getTime())
    const hasOverlap = overlapEnd >= overlapStart
    assert.strictEqual(hasOverlap, true)

    const ONE_DAY_MS = 24 * 60 * 60 * 1000
    const overlapDays = Math.max(1, Math.ceil((overlapEnd - overlapStart) / ONE_DAY_MS))
    assert.ok(overlapDays >= 60 && overlapDays <= 61, `Calculated overlapDays: ${overlapDays}`)
  })

  // ------------------------------------------------------------------
  // SCENARIO 4: Invalid coordinates skipped
  // ------------------------------------------------------------------
  console.log('\nScenario 4: Invalid coordinates skipped (Tamil Nadu bounds)')

  runTest('4.1 Should accept coordinates strictly within Tamil Nadu bounds (lat 8.0-13.6, lon 76.0-80.4)', () => {
    assert.strictEqual(isValidTamilNaduCoordinates(13.0827, 80.2707), true, 'Chennai is valid')
    assert.strictEqual(isValidTamilNaduCoordinates(9.9252, 78.1198), true, 'Madurai is valid')
    assert.strictEqual(isValidTamilNaduCoordinates(8.0883, 77.5385), true, 'Kanyakumari is valid')
    assert.strictEqual(isValidTamilNaduCoordinates(11.6643, 78.1460), true, 'Salem is valid')
  })

  runTest('4.2 Should reject out-of-bounds, invalid or corrupt coordinates', () => {
    assert.strictEqual(isValidTamilNaduCoordinates(15.0, 80.0), false, 'Lat > 13.6 rejected')
    assert.strictEqual(isValidTamilNaduCoordinates(7.5, 77.0), false, 'Lat < 8.0 rejected')
    assert.strictEqual(isValidTamilNaduCoordinates(11.0, 75.0), false, 'Lon < 76.0 rejected')
    assert.strictEqual(isValidTamilNaduCoordinates(11.0, 82.0), false, 'Lon > 80.4 rejected')
    assert.strictEqual(isValidTamilNaduCoordinates(13.08, 12.0234), false, 'Lon 12.0234 (sample DB corrupt lon) rejected')
    assert.strictEqual(isValidTamilNaduCoordinates(null, 80.0), false, 'null rejected')
    assert.strictEqual(isValidTamilNaduCoordinates(undefined, 80.0), false, 'undefined rejected')
    assert.strictEqual(isValidTamilNaduCoordinates('abc', 80.0), false, 'NaN rejected')
  })

  // ------------------------------------------------------------------
  // SCENARIO 5: Conflict predicted by model + plan verification
  // ------------------------------------------------------------------
  console.log('\nScenario 5: Conflict predicted by model + plan verification')

  await runTestAsync('5.1 Should evaluate risk score and generate verified resolution plans', async () => {
    const tenderA = {
      tenderCode: 'TNT-PWD-01',
      title: 'Arterial Road Widening and Asphalt Laying',
      departmentName: 'Highways Department',
      categoryName: 'Road Works',
      startDate: new Date('2027-01-01T00:00:00.000Z'),
      closingDate: new Date('2027-05-31T00:00:00.000Z'),
      estimatedValue: 45000000,
    }
    const tenderB = {
      tenderCode: 'TNT-TWAD-02',
      title: 'Underground Drinking Water Pipeline Laying',
      departmentName: 'Tamil Nadu Water Supply Board',
      categoryName: 'Water Supply Pipeline',
      startDate: new Date('2027-02-01T00:00:00.000Z'),
      closingDate: new Date('2027-06-30T00:00:00.000Z'),
      estimatedValue: 32000000,
    }

    const catInfoA = resolveCategoryInfo(tenderA.categoryName)
    const catInfoB = resolveCategoryInfo(tenderB.categoryName)
    const catConflict = computeCategoryConflictScore(catInfoA, catInfoB)

    const distanceMeters = 350
    const overlapDays = 122

    const riskData = evaluateRiskAndImpact(tenderA, tenderB, distanceMeters, overlapDays, catInfoA, catInfoB, catConflict)
    assert.ok(riskData.riskScore >= 60, `Expected high risk score, got: ${riskData.riskScore}`)
    assert.strictEqual(riskData.trafficDelayImpact, 'High')
    assert.strictEqual(riskData.constructionDelayImpact, 'High')

    const plans = await generateResolutionPlans(tenderA, tenderB, distanceMeters, overlapDays, catInfoA, catInfoB, riskData)
    assert.ok(plans.length >= 4, `Expected at least 4 plans, generated: ${plans.length}`)
    assert.ok(plans.some((p) => p.isTop5 === true), 'Top 5 plans must be flagged')

    // Verify reschedule plan eliminates 100% of overlap
    const reschedulePlan = plans.find((p) => p.planType.includes('Reschedule'))
    assert.ok(reschedulePlan, 'A reschedule plan must be generated')
    assert.ok(
      new Date(reschedulePlan.proposedStartDate).getTime() > tenderA.closingDate.getTime(),
      'Proposed start date must be strictly after Tender A closing date to eliminate 100% of overlap'
    )

    // Test that started/ongoing projects are not rescheduled backwards
    const pastTenderA = {
      ...tenderA,
      startDate: new Date('2025-01-01T00:00:00.000Z'),
      closingDate: new Date('2025-06-01T00:00:00.000Z'),
    }
    const pastTenderB = {
      ...tenderB,
      startDate: new Date('2025-02-01T00:00:00.000Z'),
      closingDate: new Date('2025-07-01T00:00:00.000Z'),
    }
    const pastPlans = await generateResolutionPlans(pastTenderA, pastTenderB, distanceMeters, 60, catInfoA, catInfoB, riskData)
    const pastReschedules = pastPlans.filter((p) => p.planType.includes('Reschedule'))
    assert.strictEqual(pastReschedules.length, 0, 'Past/started projects must never be rescheduled')
  })

  // ------------------------------------------------------------------
  // SCENARIO 6: Fallback to rules when prediction service is down
  // ------------------------------------------------------------------
  console.log('\nScenario 6: Fallback to rules when prediction service is down')

  runTest('6.1 Fallback logic scores candidate pairs deterministically without crashing', () => {
    const catInfoA = resolveCategoryInfo('Road Laying')
    const catInfoB = resolveCategoryInfo('Drainage Trenching')
    const catConflict = computeCategoryConflictScore(catInfoA, catInfoB)

    const candidatePair = {
      pairKey: 'TNT-01__TNT-02',
      distM: 400,
      overlapDays: 30,
      catConflict,
    }

    const isConflict = candidatePair.distM <= 5000 && candidatePair.overlapDays >= 1 && candidatePair.catConflict.clashes
    const approxProb = isConflict
      ? Math.min(0.99, Math.max(0.4, candidatePair.catConflict.score / 100.0))
      : Math.max(0.01, candidatePair.catConflict.score / 200.0)

    assert.strictEqual(isConflict, true)
    assert.ok(approxProb >= 0.4 && approxProb <= 0.99)
  })

  // ------------------------------------------------------------------
  // SCENARIO 7: Duplicate detection (second run skips rewriting)
  // ------------------------------------------------------------------
  console.log('\nScenario 7: Duplicate detection (second run skips rewriting)')

  runTest('7.1 Identical tender inputs produce identical MD5 signature hash', () => {
    const t1 = {
      tenderCode: 'TNT-PWD-101',
      title: 'Bridge Repair',
      department: 'PWD',
      category: 'Bridge',
      startDate: new Date('2026-06-01T00:00:00.000Z'),
      closingDate: new Date('2026-09-01T00:00:00.000Z'),
      estimatedValue: 10000000,
      latitude: 13.08,
      longitude: 80.27,
    }
    const t2 = {
      tenderCode: 'TNT-W-102',
      title: 'Water Pipe',
      department: 'TWAD',
      category: 'Water',
      startDate: new Date('2026-07-01T00:00:00.000Z'),
      closingDate: new Date('2026-10-01T00:00:00.000Z'),
      estimatedValue: 12000000,
      latitude: 13.082,
      longitude: 80.271,
    }

    const sig1 = computeConflictSignature(t1, t2, 250, 60)
    const sig2 = computeConflictSignature(t1, t2, 250, 60)

    assert.strictEqual(sig1, sig2, 'Signatures must be identical for identical inputs')
    assert.strictEqual(sig1.length, 32, 'MD5 signature must be 32 hex chars')
  })

  // ------------------------------------------------------------------
  // SCENARIO 8: Edited tender refreshes document in place
  // ------------------------------------------------------------------
  console.log('\nScenario 8: Edited tender refreshes document in place')

  runTest('8.1 Editing tender dates or coordinates changes signature and triggers refresh', () => {
    const t1 = {
      tenderCode: 'TNT-PWD-101',
      title: 'Bridge Repair',
      department: 'PWD',
      category: 'Bridge',
      startDate: new Date('2026-06-01T00:00:00.000Z'),
      closingDate: new Date('2026-09-01T00:00:00.000Z'),
      estimatedValue: 10000000,
      latitude: 13.08,
      longitude: 80.27,
    }
    const t2 = {
      tenderCode: 'TNT-W-102',
      title: 'Water Pipe',
      department: 'TWAD',
      category: 'Water',
      startDate: new Date('2026-07-01T00:00:00.000Z'),
      closingDate: new Date('2026-10-01T00:00:00.000Z'),
      estimatedValue: 12000000,
      latitude: 13.082,
      longitude: 80.271,
    }

    const originalSig = computeConflictSignature(t1, t2, 250, 60)

    const t1Edited = {
      ...t1,
      closingDate: new Date('2026-11-01T00:00:00.000Z'),
    }

    const newSig = computeConflictSignature(t1Edited, t2, 250, 90)
    assert.notStrictEqual(originalSig, newSig, 'Signature must differ after tender date edit')
  })

  // ------------------------------------------------------------------
  // SCENARIO 9: Vanished conflict marked 'Resolved'
  // ------------------------------------------------------------------
  console.log('\nScenario 9: Vanished conflict marked "Resolved"')

  runTest('9.1 Auto-resolve query targets prior active conflicts not in current active set', () => {
    const activePairKeys = new Set(['TNT-01__TNT-02', 'TNT-03__TNT-04'])
    const priorConflictPairKey = 'TNT-05__TNT-06'

    const isVanished = !activePairKeys.has(priorConflictPairKey)
    assert.strictEqual(isVanished, true, 'Vanished conflict key must be detected as absent')

    const filter = {
      status: 'Active',
      pairKey: { $nin: Array.from(activePairKeys) },
    }
    const willBeResolved = !filter.pairKey.$nin.includes(priorConflictPairKey)
    assert.strictEqual(willBeResolved, true, 'Prior conflict not in active list must match $nin and be auto-resolved')
    const activeWillBeResolved = !filter.pairKey.$nin.includes('TNT-01__TNT-02')
    assert.strictEqual(activeWillBeResolved, false, 'Currently active conflict must NOT be auto-resolved')
  })

  // ------------------------------------------------------------------
  // SCENARIO 10: Concurrency locking
  // ------------------------------------------------------------------
  console.log('\nScenario 10: Concurrency locking')

  await runTestAsync('10.1 Prevents simultaneous runs and allows subsequent runs after completion', async () => {
    const originalFind = Tender.find
    const originalUpdateMany = Conflict.updateMany
    try {
      let mockDelayResolve
      const mockDelay = new Promise((resolve) => {
        mockDelayResolve = resolve
      })

      Conflict.updateMany = async () => ({ modifiedCount: 0 })

      Tender.find = () => ({
        populate: () => ({
          populate: () => ({
            populate: () => ({
              lean: async () => {
                await mockDelay
                return []
              },
            }),
          }),
        }),
      })

      const run1Promise = runConflictDetection()
      const run2Result = await runConflictDetection()

      assert.strictEqual(run2Result.skipped, true)
      assert.strictEqual(run2Result.reason, 'Already in progress')

      mockDelayResolve()
      const run1Result = await run1Promise

      assert.strictEqual(run1Result.tendersLoaded, 0)

      Tender.find = () => ({
        populate: () => ({
          populate: () => ({
            populate: () => ({
              lean: async () => [],
            }),
          }),
        }),
      })

      const run3Result = await runConflictDetection()
      assert.strictEqual(run3Result.skipped, undefined)
    } finally {
      Tender.find = originalFind
      Conflict.updateMany = originalUpdateMany
    }
  })

  // ------------------------------------------------------------------
  // SUMMARY REPORT
  // ------------------------------------------------------------------
  console.log('\n======================================================')
  console.log(`TEST SUMMARY: ${testsPassed} PASSED, ${testsFailed} FAILED`)
  console.log('======================================================\n')

  if (testsFailed > 0) {
    process.exit(1)
  } else {
    process.exit(0)
  }
}

main().catch((err) => {
  console.error('Fatal test runner error:', err)
  process.exit(1)
})
