#!/usr/bin/env node
// src/scripts/runConflictDetection.js
/**
 * Standalone On-Demand Conflict Detection Runner
 * ----------------------------------------------
 * Connects directly to MongoDB, triggers the full detection cycle once,
 * logs the summary output, and gracefully exits.
 *
 * Usage:
 *   node src/scripts/runConflictDetection.js
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') })
const connectDB = require('../config/db')
const mongoose = require('mongoose')
const { runConflictDetection } = require('../services/conflictDetectionService')

async function main() {
  console.log('====================================================')
  console.log('URSYNC On-Demand Tender Conflict Detection Execution')
  console.log('====================================================')

  try {
    await connectDB()
    console.log('Database connected successfully. Running conflict detection...')
    const summary = await runConflictDetection({ source: 'manual-cli' })
    console.log('Conflict detection finished with result:')
    console.log(JSON.stringify(summary, null, 2))
  } catch (err) {
    console.error('Fatal execution error:', err)
    process.exitCode = 1
  } finally {
    await mongoose.connection.close()
    console.log('Database connection closed.')
  }
}

if (require.main === module) {
  main()
}
