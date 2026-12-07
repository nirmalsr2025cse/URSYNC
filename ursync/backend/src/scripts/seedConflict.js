// src/scripts/seedConflict.js
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') })
const mongoose = require('mongoose')
const connectDB = require('../config/db')
const Tender = require('../models/Tender')
const Conflict = require('../models/Conflict')
const { runConflictDetection } = require('../services/conflictDetectionService')

async function run() {
  await connectDB()
  console.log('Connected to MongoDB')

  // Extend TN/PWD/2026/015 closing date into 2027 so it overlaps with TN/PWD/2026/014
  const updateRes = await Tender.updateOne(
    { tenderCode: 'TN/PWD/2026/015' },
    { $set: { closingDate: new Date('2027-04-30T00:00:00.000Z') } }
  )
  console.log('Tender TN/PWD/2026/015 updated:', updateRes)

  // Run conflict detection
  const summary = await runConflictDetection({ source: 'seed-script' })
  console.log('\n--- DETECTION SUMMARY ---')
  console.log(JSON.stringify(summary, null, 2))

  // Fetch the created conflict document
  const createdConflicts = await Conflict.find({ status: 'Active' }).lean()
  console.log(`\nFound ${createdConflicts.length} Active conflicts in database:`)
  createdConflicts.forEach((c) => {
    console.log(`- ${c.conflictId}: ${c.title} (${c.level} Risk, Score: ${c.riskScore}, Overlap: ${c.overlapDays}d, Dist: ${c.distanceMeters}m)`)
    console.log(`  Tender 1: ${c.tender1.tenderCode} - "${c.tender1.name}" (${c.tender1.department})`)
    console.log(`  Tender 2: ${c.tender2.tenderCode} - "${c.tender2.name}" (${c.tender2.department})`)
    console.log(`  Plans: ${c.plans.length} plans generated`)
    if (c.plans.length > 0) {
      console.log(`  Top Plan: ${c.plans[0].title} (Score: ${c.plans[0].score}, Tag: ${c.plans[0].tag})`)
    }
  })

  await mongoose.connection.close()
  console.log('\nDatabase connection closed.')
}

run().catch((err) => {
  console.error('Seed error:', err)
  process.exit(1)
})
