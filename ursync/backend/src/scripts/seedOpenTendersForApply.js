// src/scripts/seedOpenTendersForApply.js
// Seeds realistic Ongoing tenders with currently Open application windows so
// Tender Person users can browse and submit applications on /apply-tenders.
// Safe & idempotent: upserts by tenderCode and runs Tender.syncApplicationStatuses()
// to verify cron compatibility.

require('dotenv').config()
const connectDB = require('../config/db')
const Tender = require('../models/Tender')
const Department = require('../models/Department')
const Category = require('../models/Category')
const District = require('../models/District')

const ONE_DAY_MS = 24 * 60 * 60 * 1000

function daysFromNow(offsetDays) {
  const d = new Date()
  d.setUTCHours(0, 0, 0, 0)
  return new Date(d.getTime() + offsetDays * ONE_DAY_MS)
}

const OPEN_TENDERS = [
  {
    tenderCode: 'TN/HWD/2026/501',
    title: 'Four-Lane Arterial Highway Strengthening — Tambaram Corridor',
    description:
      'Resurfacing, median safety barriers, and storm water drainage enhancement along 6.4 km of the Tambaram arterial stretch.',
    deptCode: 'HWD',
    categoryName: 'Infrastructure',
    districtName: 'Chennai',
    procurementType: 'Works',
    productCategory: 'Highway Development',
    location: 'Tambaram',
    taluk: 'Tambaram',
    village: 'Chromepet',
    latitude: 12.9249,
    longitude: 80.1,
    duration: '180',
    estimatedValue: 84000000,
    startOffset: -6,
    closingOffset: 174,
    appStartOffset: -5,
    appEndOffset: 20,
    appDeadlineOffset: 25,
    image: 'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=400&h=200&fit=crop',
    documentUrl: '/sample-tender.pdf',
    documentFileName: 'sample-tender.pdf',
  },
  {
    tenderCode: 'TN/TWAD/2026/502',
    title: '24x7 Pressurized Drinking Water Distribution Network — Mattuthavani',
    description:
      'Supply, laying, and pressure testing of DI drinking water distribution mains with SCADA flow meters.',
    deptCode: 'TWAD',
    categoryName: 'Water & Sanitation',
    districtName: 'Madurai',
    procurementType: 'Works',
    productCategory: 'Water Pipeline Construction',
    location: 'Mattuthavani',
    taluk: 'Madurai North',
    village: 'Uthangudi',
    latitude: 9.9465,
    longitude: 78.151,
    duration: '150',
    estimatedValue: 62500000,
    startOffset: -4,
    closingOffset: 146,
    appStartOffset: -4,
    appEndOffset: 22,
    appDeadlineOffset: 27,
    image: 'https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400&h=200&fit=crop',
    documentUrl: '/sample-tender.pdf',
    documentFileName: 'sample-tender.pdf',
  },
  {
    tenderCode: 'TN/TANGEDCO/2026/503',
    title: '110/33 kV Smart Grid Substation & Feeder Automation',
    description:
      'Procurement, erection, and commissioning of GIS switchgear bays, power transformers, and feeder protection relays.',
    deptCode: 'TANGEDCO',
    categoryName: 'Energy',
    districtName: 'Tiruchirappalli',
    procurementType: 'Works',
    productCategory: 'Electrical Substation Construction',
    location: 'Srirangam',
    taluk: 'Srirangam',
    village: 'Thiruvanaikoil',
    latitude: 10.8555,
    longitude: 78.693,
    duration: '210',
    estimatedValue: 118000000,
    startOffset: -8,
    closingOffset: 202,
    appStartOffset: -6,
    appEndOffset: 18,
    appDeadlineOffset: 24,
    image: 'https://images.unsplash.com/photo-1473341304170-971dccb5ac1e?w=400&h=200&fit=crop',
    documentUrl: '/sample-tender.pdf',
    documentFileName: 'sample-tender.pdf',
  },
  {
    tenderCode: 'TN/PWD/2026/504',
    title: 'District Hospital Trauma & Diagnostic Block Construction',
    description:
      'Construction of G+3 reinforced concrete medical wing with modular OT HVAC, medical gas piping, and standby DG power.',
    deptCode: 'PWD',
    categoryName: 'Healthcare',
    districtName: 'Coimbatore',
    procurementType: 'Works',
    productCategory: 'Hospital Building Construction',
    location: 'Mettupalayam',
    taluk: 'Mettupalayam',
    village: 'Karamadai',
    latitude: 11.2994,
    longitude: 76.935,
    duration: '240',
    estimatedValue: 95000000,
    startOffset: -5,
    closingOffset: 235,
    appStartOffset: -3,
    appEndOffset: 25,
    appDeadlineOffset: 30,
    image: 'https://images.unsplash.com/photo-1581595220892-b0739db3ba8c?w=400&h=200&fit=crop',
    documentUrl: '/sample-tender.pdf',
    documentFileName: 'sample-tender.pdf',
  },
  {
    tenderCode: 'TN/MAWS/2026/505',
    title: 'Coastal Stormwater Micro-Tunneling & Pump House Modernization',
    description:
      'Upgradation of flood pumping stations, silt traps, and automated telemetry level sensors for the Ennore coastal zone.',
    deptCode: 'MAWS',
    categoryName: 'Water & Sanitation',
    districtName: 'Chennai',
    procurementType: 'Works',
    productCategory: 'Drainage Construction',
    location: 'Ennore',
    taluk: 'Tiruvottiyur',
    village: 'Ennore Creek',
    latitude: 13.2146,
    longitude: 80.3203,
    duration: '165',
    estimatedValue: 73000000,
    startOffset: -3,
    closingOffset: 162,
    appStartOffset: -2,
    appEndOffset: 21,
    appDeadlineOffset: 26,
    image: 'https://images.unsplash.com/photo-1617369120004-4fc70312c5e6?w=400&h=200&fit=crop',
    documentUrl: '/sample-tender.pdf',
    documentFileName: 'sample-tender.pdf',
  },
  {
    tenderCode: 'TN/IT/2026/506',
    title: 'Integrated District e-Governance Fiber & Data Hub Expansion',
    description:
      'Supply and deployment of redundant optical core routers, UPS backup arrays, and district command center workstations.',
    deptCode: 'IT',
    categoryName: 'Infrastructure',
    districtName: 'Tiruchirappalli',
    procurementType: 'Goods',
    productCategory: 'IT Infrastructure Services',
    location: 'Manapparai',
    taluk: 'Manapparai',
    village: 'Sevalur',
    latitude: 10.6075,
    longitude: 78.4235,
    duration: '120',
    estimatedValue: 41000000,
    startOffset: -2,
    closingOffset: 118,
    appStartOffset: -2,
    appEndOffset: 19,
    appDeadlineOffset: 24,
    image: 'https://images.unsplash.com/photo-1580582932707-520aed937b7b?w=400&h=200&fit=crop',
    documentUrl: '/sample-tender.pdf',
    documentFileName: 'sample-tender.pdf',
  },
]

async function seed() {
  await connectDB()

  const departments = await Department.find({}).lean()
  const categories = await Category.find({}).lean()
  const districts = await District.find({}).lean()

  const deptByCode = new Map(departments.map((d) => [d.code, d]))
  const catByName = new Map(categories.map((c) => [c.name, c]))
  const distByName = new Map(districts.map((d) => [d.name, d]))

  let upsertedCount = 0

  for (const item of OPEN_TENDERS) {
    const deptDoc = deptByCode.get(item.deptCode) || departments[0]
    const catDoc = catByName.get(item.productCategory) || catByName.get(item.categoryName) || categories[0]
    const distDoc = distByName.get(item.districtName) || districts[0]

    const docPayload = {
      tenderCode: item.tenderCode,
      title: item.title,
      description: item.description,
      image: item.image,
      documentUrl: item.documentUrl,
      documentFileName: item.documentFileName,
      documentFileSize: 138766,
      departmentId: deptDoc._id,
      categoryId: catDoc._id,
      districtId: distDoc?._id || null,
      procurementType: item.procurementType,
      productCategory: item.productCategory,
      location: item.location,
      taluk: item.taluk,
      village: item.village,
      latitude: item.latitude,
      longitude: item.longitude,
      startLatitude: item.latitude,
      startLongitude: item.longitude,
      duration: item.duration,
      startDate: daysFromNow(item.startOffset),
      closingDate: daysFromNow(item.closingOffset),
      applicationStartDate: daysFromNow(item.appStartOffset),
      applicationEndDate: daysFromNow(item.appEndOffset),
      applicationDeadline: daysFromNow(item.appDeadlineOffset),
      application: 'Open',
      status: 'Ongoing',
      estimatedValue: item.estimatedValue,
      currency: 'INR',
      isDocumentVerified: false,
      isFinalizedBidders: false,
      isCancelled: false,
      isRetendered: false,
      isDeleted: false,
      financialField: false,
      approvedApplicationCount: 0,
      version: 1,
    }

    await Tender.collection.updateOne(
      { tenderCode: item.tenderCode },
      {
        $set: { ...docPayload, updatedAt: new Date() },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    )
    upsertedCount++
  }

  // Run the cron sync to verify that our seeded dates stay 'Open'
  await Tender.syncApplicationStatuses()

  const openTenders = await Tender.find({
    tenderCode: { $in: OPEN_TENDERS.map((t) => t.tenderCode) },
  })
    .select('tenderCode title status application applicationStartDate applicationEndDate applicationDeadline')
    .lean()

  console.log(`Upserted ${upsertedCount} ongoing/open tenders for Tender Person applications:`)
  for (const t of openTenders) {
    console.log(
      ` - ${t.tenderCode} | status=${t.status} | application=${t.application} | deadline=${new Date(t.applicationDeadline).toISOString().slice(0, 10)} | ${t.title}`
    )
  }

  process.exit(0)
}

seed().catch((err) => {
  console.error('Failed to seed open tenders:', err)
  process.exit(1)
})
