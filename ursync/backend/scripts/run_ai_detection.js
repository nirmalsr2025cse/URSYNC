const mongoose = require('mongoose')
const path = require('path')
require('dotenv').config({ path: path.join(__dirname, '../.env') })

const { runConflictDetection } = require('../src/services/conflictDetectionService')
const Conflict = require('../src/models/Conflict')

async function run() {
  try {
    const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/URSYNC'
    console.log('[Runner] Connecting to MongoDB at', uri)
    await mongoose.connect(uri)

    const existingCount = await Conflict.countDocuments({})
    console.log(`[Runner] Existing conflicts count: ${existingCount}`)

    // If 0 conflicts exist, ensure counter is set to 0 so new conflicts start at CNF-1001
    if (existingCount === 0) {
      await mongoose.connection.collection('counters').updateOne(
        { _id: 'conflict' },
        { $set: { seq: 0 } },
        { upsert: true }
      )
      console.log('[Runner] Reset counter sequence { _id: "conflict" } to seq: 0')
    }

    // Run conflict detection via the official service (same routine triggered by 12:00 AM cron)
    console.log('[Runner] Starting Tender Conflict Detection routine...')
    const summary = await runConflictDetection({ source: 'nightly-cron' })
    console.log('[Runner] Detection summary:', JSON.stringify(summary, null, 2))

    // Query and verify generated conflicts
    const allConflicts = await Conflict.find({}).sort({ conflictId: 1 }).lean()
    console.log(`\n========================================`)
    console.log(`TOTAL CONFLICTS IN DATABASE: ${allConflicts.length}`)
    console.log(`========================================`)

    const deletedDocs = allConflicts.filter(c => c.status === 'Deleted')
    console.log(`Deleted documents count: ${deletedDocs.length} (Expected: 0)`)

    allConflicts.forEach((c, idx) => {
      console.log(`\n[${idx + 1}] ID: ${c.conflictId} | Status: ${c.status} | Priority: ${c.priority} | Method: ${c.method}`);
      console.log(`    Title: ${c.title}`);
      console.log(`    Location: ${c.location?.district || ''}, ${c.location?.taluk || ''}, ${c.location?.village || ''}`);
      console.log(`    Tenders (${c.tenders?.length || 0}):`);
      for (const t of (c.tenders || [])) {
        console.log(`      - ${t.tenderCode}: ${t.name || t.title} (${t.department}) [${t.startDate ? new Date(t.startDate).toISOString().split('T')[0] : ''} to ${t.closingDate ? new Date(t.closingDate).toISOString().split('T')[0] : ''}]`);
      }
      console.log(`    Plans Generated: ${c.plans?.length || 0}`);
      console.log(`    Is Combined: ${c.isCombinedConflict} | Combined From: ${JSON.stringify(c.combinedFromConflictIds)}`);
    });

    await mongoose.disconnect()
    console.log('\n[Runner] Complete!')
    process.exit(0)
  } catch (err) {
    console.error('[Runner] Error running AI detection:', err)
    process.exit(1)
  }
}

run()
