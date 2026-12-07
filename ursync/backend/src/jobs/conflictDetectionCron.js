// src/jobs/conflictDetectionCron.js
/**
 * Nightly Conflict Detection Cron Job
 * -----------------------------------
 * Schedules the automated Tender Conflict Detection routine at 12:00 AM every night
 * (timezone: Asia/Kolkata by default, configurable by CONFLICT_TIMEZONE).
 *
 * Also checks RUN_CONFLICT_DETECTION_ON_START=true to run once on server start for testing.
 */

const cron = require('node-cron')
const { runConflictDetection } = require('../services/conflictDetectionService')

const CRON_SCHEDULE = process.env.CONFLICT_CRON_SCHEDULE || '0 0 * * *' // 12:00 AM daily
const TIMEZONE = process.env.CONFLICT_TIMEZONE || 'Asia/Kolkata'

function startConflictDetectionCron() {
  console.log(`[Cron] Initializing Tender Conflict Detection schedule: "${CRON_SCHEDULE}" (Timezone: ${TIMEZONE})`)

  cron.schedule(
    CRON_SCHEDULE,
    async () => {
      console.log('[Cron] Triggering nightly Tender Conflict Detection job...')
      try {
        await runConflictDetection()
      } catch (err) {
        console.error('[Cron] Error during scheduled conflict detection:', err)
      }
    },
    {
      timezone: TIMEZONE,
    }
  )

  // Optional on-start trigger for testing and development verification
  if (process.env.RUN_CONFLICT_DETECTION_ON_START === 'true') {
    console.log('[Cron] RUN_CONFLICT_DETECTION_ON_START is true. Triggering on-start conflict detection run in 5s...')
    setTimeout(async () => {
      try {
        await runConflictDetection()
      } catch (err) {
        console.error('[Cron] Error during on-start conflict detection:', err)
      }
    }, 5000)
  }
}

module.exports = startConflictDetectionCron
