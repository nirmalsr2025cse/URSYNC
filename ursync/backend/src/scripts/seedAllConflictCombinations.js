// src/scripts/seedAllConflictCombinations.js
/**
 * Master Conflict Combinations Seeder
 * ==================================
 * Seeds all required combinations of conflicts and tenders into MongoDB:
 *   1. Inter-Department Conflicts (Two Different Departments)
 *   2. Intra-Department Conflicts (Two Same Department Tenders)
 *   3. Multi-Tender Conflicts (3 and 4 Tenders in Chained, Nested, and Sub-interval patterns)
 *   4. Conflicts with Ongoing Tenders
 *   5. Compound / Related Conflicts with Transferred Tenders
 *   6. Various workflow statuses (Active, Pending, Requested, Resolved, Rechecking)
 *   7. Both AI Plan mode and Manual Plan mode
 *
 * Usage:
 *   node src/scripts/seedAllConflictCombinations.js
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') })
const mongoose = require('mongoose')
const crypto = require('crypto')
const connectDB = require('../config/db')
const Tender = require('../models/Tender')
const Conflict = require('../models/Conflict')
const { resolveCategoryInfo } = require('../config/conflictCategoryConfig')
const { generateResolutionPlans, evaluateRiskAndImpact } = require('../services/conflictPlanService')

// Standard ObjectIds from database collections
const DEPTS = {
  PWD: new mongoose.Types.ObjectId('650000000000000000000001'),
  HWD: new mongoose.Types.ObjectId('650000000000000000000002'),
  RDPR: new mongoose.Types.ObjectId('650000000000000000000003'),
  MAWS: new mongoose.Types.ObjectId('650000000000000000000004'),
  TWAD: new mongoose.Types.ObjectId('650000000000000000000005'),
  WRD: new mongoose.Types.ObjectId('650000000000000000000006'),
  TANGEDCO: new mongoose.Types.ObjectId('650000000000000000000007'),
  IT: new mongoose.Types.ObjectId('650000000000000000000011'),
}

const DEPT_NAMES = {
  PWD: 'Public Works Department',
  HWD: 'Highways Department',
  RDPR: 'Rural Development and Panchayat Raj Department',
  MAWS: 'Municipal Administration and Water Supply Department',
  TWAD: 'Tamil Nadu Water Supply and Drainage Board',
  WRD: 'Water Resources Department',
  TANGEDCO: 'Tamil Nadu Generation and Distribution Corporation',
  IT: 'Information Technology Department',
}

const CATS = {
  ROAD: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b24ff'),
  ROAD_MAINT: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2500'),
  HIGHWAY: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2501'),
  BRIDGE: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2502'),
  FLYOVER: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2503'),
  WATER_PIPE: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2506'),
  CANAL: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2508'),
  BUILDING: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2509'),
  POWER: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2510'),
  IT_INFRA: new mongoose.Types.ObjectId('6a9d8e87c7fad34f810b2513'),
  INFRA_GEN: new mongoose.Types.ObjectId('650000000000000000000201'),
}

const DISTRICT_COIMBATORE = new mongoose.Types.ObjectId('650000000000000000000101')

function computeSignature(t1, t2, distM, overlapDays) {
  const payload = [
    t1.tenderCode,
    t2.tenderCode,
    t1.startDate.toISOString(),
    t1.closingDate.toISOString(),
    t2.startDate.toISOString(),
    t2.closingDate.toISOString(),
    t1.latitude,
    t1.longitude,
    t2.latitude,
    t2.longitude,
    Math.round(distM),
    overlapDays,
  ].join('|')
  return crypto.createHash('md5').update(payload).digest('hex')
}

// ── Tenders Definitions ────────────────────────────────────────────────────────
const TENDERS_DATA = [
  // Pair 1: Inter-Department (HWD + TWAD) - Pending (Future: Dec 2026 - Jun 2027)
  {
    tenderCode: 'TN/HWD/2026/050',
    title: 'Arterial Road Widening & Storm Drain System',
    description: 'Six-lane widening and dual RCC storm water drains along Sulur Main Arterial Corridor.',
    departmentKey: 'HWD',
    categoryKey: 'HIGHWAY',
    categoryName: 'Highway Development',
    location: 'Sulur Main Road',
    taluk: 'Sulur',
    village: 'Sulur Town',
    latitude: 10.9824,
    longitude: 77.0612,
    startDate: new Date('2026-12-10T00:00:00.000Z'),
    closingDate: new Date('2027-06-30T00:00:00.000Z'),
    duration: '202',
    estimatedValue: 48500000,
  },
  {
    tenderCode: 'TN/TWAD/2026/051',
    title: 'Underground Drinking Water Pipeline Trunk Main',
    description: 'High-pressure 1200mm MS pipeline installation under Sulur Road to augment bulk municipal water supply.',
    departmentKey: 'TWAD',
    categoryKey: 'WATER_PIPE',
    categoryName: 'Water Pipeline Construction',
    location: 'Sulur Main Road',
    taluk: 'Sulur',
    village: 'Sulur Town',
    latitude: 10.9825,
    longitude: 77.0614,
    startDate: new Date('2026-12-20T00:00:00.000Z'),
    closingDate: new Date('2027-05-15T00:00:00.000Z'),
    duration: '146',
    estimatedValue: 32000000,
  },

  // Pair 3: Inter-Department Manual Plan (IT + TANGEDCO) - Requested (Future: Jan 2027 - Jul 2027)
  {
    tenderCode: 'TN/IT/2026/060',
    title: 'State Optical Fiber Underground Duct Network',
    description: 'BharatNet backbone fiber optic duct trenching and chamber assembly along central commercial avenue.',
    departmentKey: 'IT',
    categoryKey: 'IT_INFRA',
    categoryName: 'IT Infrastructure Services',
    location: 'DB Road, RS Puram',
    taluk: 'Coimbatore South',
    village: 'RS Puram',
    latitude: 11.0168,
    longitude: 76.9558,
    startDate: new Date('2027-01-05T00:00:00.000Z'),
    closingDate: new Date('2027-07-15T00:00:00.000Z'),
    duration: '191',
    estimatedValue: 18500000,
  },
  {
    tenderCode: 'TN/TNEB/2026/061',
    title: '33kV Substation Feeder Underground Power Line',
    description: 'Underground high-tension electrical cabling and transformer integration along RS Puram grid.',
    departmentKey: 'TANGEDCO',
    categoryKey: 'POWER',
    categoryName: 'Power Transmission Line Construction',
    location: 'DB Road, RS Puram',
    taluk: 'Coimbatore South',
    village: 'RS Puram',
    latitude: 11.0170,
    longitude: 76.9560,
    startDate: new Date('2027-01-15T00:00:00.000Z'),
    closingDate: new Date('2027-06-30T00:00:00.000Z'),
    duration: '166',
    estimatedValue: 27800000,
  },

  // Pair 4: Intra-Department Resolved (HWD + HWD) - Past execution resolved
  {
    tenderCode: 'TN/HWD/2026/080',
    title: 'Avinashi Road Surface Milling & Asphalt Overlay',
    description: 'Cold milling of distressed asphalt and dense bituminous macadam overlay on Avinashi Corridor.',
    departmentKey: 'HWD',
    categoryKey: 'ROAD_MAINT',
    categoryName: 'Road Repair and Maintenance',
    location: 'Avinashi Road Junction',
    taluk: 'Coimbatore North',
    village: 'Peelamedu',
    latitude: 11.0250,
    longitude: 76.9650,
    startDate: new Date('2026-08-20T00:00:00.000Z'),
    closingDate: new Date('2026-11-20T00:00:00.000Z'),
    duration: '92',
    estimatedValue: 15400000,
  },
  {
    tenderCode: 'TN/HWD/2026/081',
    title: 'Avinashi Highway Flyover Approach Ramp Repair',
    description: 'Structural ramp bearing replacement and crash barrier expansion on Avinashi elevated corridor.',
    departmentKey: 'HWD',
    categoryKey: 'FLYOVER',
    categoryName: 'Flyover Construction',
    location: 'Avinashi Road Junction',
    taluk: 'Coimbatore North',
    village: 'Peelamedu',
    latitude: 11.0252,
    longitude: 76.9652,
    startDate: new Date('2026-09-01T00:00:00.000Z'),
    closingDate: new Date('2026-12-15T00:00:00.000Z'),
    duration: '105',
    estimatedValue: 22000000,
  },

  // Pair 5: Inter-Department Rechecking (HWD + WRD) - Future: Dec 2026 - May 2027
  {
    tenderCode: 'TN/HWD/2026/070',
    title: 'Bhavani River Bridge Approach Road Expansion',
    description: 'Four-lane approach embankment stabilization and abutment widening near Bhavani river crossing.',
    departmentKey: 'HWD',
    categoryKey: 'BRIDGE',
    categoryName: 'Bridge Construction',
    location: 'Bhavani River Crossing',
    taluk: 'Pollachi',
    village: 'Anaimalai',
    latitude: 10.6620,
    longitude: 77.0080,
    startDate: new Date('2026-12-15T00:00:00.000Z'),
    closingDate: new Date('2027-05-15T00:00:00.000Z'),
    duration: '151',
    estimatedValue: 39500000,
  },
  {
    tenderCode: 'TN/WRD/2026/071',
    title: 'Canal Revetment & Discharge Sluice Deepening',
    description: 'Stone pitching canal bed revetment and hydraulic shutter repair upstream of bridge pier.',
    departmentKey: 'WRD',
    categoryKey: 'CANAL',
    categoryName: 'Canal Lining Work',
    location: 'Bhavani River Crossing',
    taluk: 'Pollachi',
    village: 'Anaimalai',
    latitude: 10.6622,
    longitude: 77.0082,
    startDate: new Date('2026-12-20T00:00:00.000Z'),
    closingDate: new Date('2027-04-30T00:00:00.000Z'),
    duration: '131',
    estimatedValue: 19800000,
  },

  // Multi-Tender Combo 6: Chained Domino Overlap (3 Tenders, Different Depts: HWD -> TWAD -> TANGEDCO) - Future: Dec 2026 - May 2027
  {
    tenderCode: 'TN/HWD/2026/310',
    title: 'Sulur Expressway Lane Expansion Phase 1',
    description: 'Corridor clearing, earthworks and primary sub-base laying along Sulur arterial stretch.',
    departmentKey: 'HWD',
    categoryKey: 'HIGHWAY',
    categoryName: 'Highway Development',
    location: 'Sulur Expressway',
    taluk: 'Sulur',
    village: 'Sulur Rural',
    latitude: 10.9850,
    longitude: 77.0650,
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    closingDate: new Date('2027-02-28T00:00:00.000Z'),
    duration: '89',
    estimatedValue: 41000000,
  },
  {
    tenderCode: 'TN/TWAD/2026/311',
    title: 'Deep Water Trunk Pipeline Alignment',
    description: 'Heavy trenching and conduit assembly along Sulur Expressway south shoulder.',
    departmentKey: 'TWAD',
    categoryKey: 'WATER_PIPE',
    categoryName: 'Water Pipeline Construction',
    location: 'Sulur Expressway',
    taluk: 'Sulur',
    village: 'Sulur Rural',
    latitude: 10.9852,
    longitude: 77.0652,
    startDate: new Date('2027-01-15T00:00:00.000Z'),
    closingDate: new Date('2027-03-31T00:00:00.000Z'),
    duration: '75',
    estimatedValue: 33500000,
  },
  {
    tenderCode: 'TN/TNEB/2026/312',
    title: '33kV High Voltage Underground Cable Duct',
    description: 'Underground conduit duct installation along expressway utility reserve.',
    departmentKey: 'TANGEDCO',
    categoryKey: 'POWER',
    categoryName: 'Power Transmission Line Construction',
    location: 'Sulur Expressway',
    taluk: 'Sulur',
    village: 'Sulur Rural',
    latitude: 10.9853,
    longitude: 77.0654,
    startDate: new Date('2027-03-15T00:00:00.000Z'),
    closingDate: new Date('2027-05-31T00:00:00.000Z'),
    duration: '77',
    estimatedValue: 24500000,
  },

  // Multi-Tender Combo 7: Triple Full Nested (3 Tenders, Same Dept: PWD, PWD, PWD) - Future: Dec 2026 - Nov 2027
  {
    tenderCode: 'TN/PWD/2026/320',
    title: 'Integrated District Collectorate Master Complex',
    description: 'Comprehensive 8-story administrative complex with multi-level parking and civic plaza.',
    departmentKey: 'PWD',
    categoryKey: 'BUILDING',
    categoryName: 'Building Construction',
    location: 'State Administrative Grounds',
    taluk: 'Coimbatore South',
    village: 'Collectorate Zone',
    latitude: 11.0180,
    longitude: 76.9600,
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    closingDate: new Date('2027-11-30T00:00:00.000Z'),
    duration: '364',
    estimatedValue: 125000000,
  },
  {
    tenderCode: 'TN/PWD/2026/321',
    title: 'Administrative Block Structural Foundation & Piling',
    description: 'Heavy bored cast-in-situ piling and foundation ground anchor construction for Wing A.',
    departmentKey: 'PWD',
    categoryKey: 'BUILDING',
    categoryName: 'Building Construction',
    location: 'State Administrative Grounds',
    taluk: 'Coimbatore South',
    village: 'Collectorate Zone',
    latitude: 11.0181,
    longitude: 76.9601,
    startDate: new Date('2027-01-01T00:00:00.000Z'),
    closingDate: new Date('2027-05-31T00:00:00.000Z'),
    duration: '150',
    estimatedValue: 42000000,
  },
  {
    tenderCode: 'TN/PWD/2026/322',
    title: 'Sub-Basement Reinforced Concrete Vault & Retaining Wall',
    description: 'Diaphragm retaining wall and subterranean reinforced water-retaining basement structure.',
    departmentKey: 'PWD',
    categoryKey: 'BUILDING',
    categoryName: 'Building Construction',
    location: 'State Administrative Grounds',
    taluk: 'Coimbatore South',
    village: 'Collectorate Zone',
    latitude: 11.0182,
    longitude: 76.9602,
    startDate: new Date('2027-02-01T00:00:00.000Z'),
    closingDate: new Date('2027-04-30T00:00:00.000Z'),
    duration: '88',
    estimatedValue: 28000000,
  },

  // Multi-Tender Combo 8: Nested Non-Overlapping Sub-Intervals (3 Tenders, Different Depts: MAWS, HWD, IT) - Future: Dec 2026 - Sep 2027
  {
    tenderCode: 'TN/MAWS/2026/330',
    title: 'Smart City Corridor Urban Renewal & Streetscaping',
    description: 'Comprehensive civic renewal, underground drainage, pedestrian walkways, and median greenscape.',
    departmentKey: 'MAWS',
    categoryKey: 'INFRA_GEN',
    categoryName: 'Infrastructure',
    location: 'Smart City Boulevard',
    taluk: 'Coimbatore South',
    village: 'Race Course',
    latitude: 10.9950,
    longitude: 76.9650,
    startDate: new Date('2026-12-01T00:00:00.000Z'),
    closingDate: new Date('2027-09-30T00:00:00.000Z'),
    duration: '303',
    estimatedValue: 88000000,
  },
  {
    tenderCode: 'TN/HWD/2026/331',
    title: 'Carriageway Bituminous Surface Paving',
    description: 'Road milling and heavy-duty dense graded asphalt paving along boulevard carriageway.',
    departmentKey: 'HWD',
    categoryKey: 'ROAD',
    categoryName: 'Road Construction',
    location: 'Smart City Boulevard',
    taluk: 'Coimbatore South',
    village: 'Race Course',
    latitude: 10.9952,
    longitude: 76.9652,
    startDate: new Date('2026-12-15T00:00:00.000Z'),
    closingDate: new Date('2027-03-15T00:00:00.000Z'),
    duration: '90',
    estimatedValue: 26000000,
  },
  {
    tenderCode: 'TN/IT/2026/332',
    title: 'Smart Street Sensors & Optical Hub Deployment',
    description: 'Deployment of environmental IoT monitoring, automated street lighting, and smart traffic sensors.',
    departmentKey: 'IT',
    categoryKey: 'IT_INFRA',
    categoryName: 'IT Infrastructure Services',
    location: 'Smart City Boulevard',
    taluk: 'Coimbatore South',
    village: 'Race Course',
    latitude: 10.9953,
    longitude: 76.9653,
    startDate: new Date('2027-04-01T00:00:00.000Z'),
    closingDate: new Date('2027-07-15T00:00:00.000Z'),
    duration: '105',
    estimatedValue: 19500000,
  },

  // Multi-Tender Combo 9: Quad Clash with Ongoing Tender (4 Tenders, Mixed Depts: PWD, HWD, TWAD, TANGEDCO)
  {
    tenderCode: 'TN/PWD/2026/340',
    title: 'Sultanpet Drainage Culvert & Abutment Bridge Works',
    description: 'Heavy civil foundation, stream diversion and precast culvert positioning across Sultanpet highway.',
    departmentKey: 'PWD',
    categoryKey: 'BUILDING',
    categoryName: 'Building Construction',
    location: 'Sultanpet Industrial Highway',
    taluk: 'Sulur',
    village: 'Sultanpet',
    latitude: 10.8900,
    longitude: 77.2350,
    startDate: new Date('2026-08-10T00:00:00.000Z'),
    closingDate: new Date('2026-11-30T00:00:00.000Z'),
    duration: '112',
    estimatedValue: 31000000,
    isStarted: true, // Ongoing on site
    status: 'Ongoing',
  },
  {
    tenderCode: 'TN/HWD/2026/341',
    title: 'Four-Lane Heavy Vehicle Concrete Expressway',
    description: 'Rigid pavement concrete carriageway construction designed for industrial corridor logistics.',
    departmentKey: 'HWD',
    categoryKey: 'HIGHWAY',
    categoryName: 'Highway Development',
    location: 'Sultanpet Industrial Highway',
    taluk: 'Sulur',
    village: 'Sultanpet',
    latitude: 10.8902,
    longitude: 77.2352,
    startDate: new Date('2026-12-05T00:00:00.000Z'),
    closingDate: new Date('2027-05-15T00:00:00.000Z'),
    duration: '161',
    estimatedValue: 56000000,
  },
  {
    tenderCode: 'TN/TWAD/2026/342',
    title: 'Industrial Feeder Water Trunk Pipeline',
    description: 'Raw water feed pipe trenching along highway median to supply manufacturing clusters.',
    departmentKey: 'TWAD',
    categoryKey: 'WATER_PIPE',
    categoryName: 'Water Pipeline Construction',
    location: 'Sultanpet Industrial Highway',
    taluk: 'Sulur',
    village: 'Sultanpet',
    latitude: 10.8903,
    longitude: 77.2353,
    startDate: new Date('2027-01-10T00:00:00.000Z'),
    closingDate: new Date('2027-06-20T00:00:00.000Z'),
    duration: '161',
    estimatedValue: 38000000,
  },
  {
    tenderCode: 'TN/TNEB/2026/343',
    title: 'Substation Feeder Underground Cables',
    description: '110kV high-capacity transmission conduit and substation interconnection works.',
    departmentKey: 'TANGEDCO',
    categoryKey: 'POWER',
    categoryName: 'Power Transmission Line Construction',
    location: 'Sultanpet Industrial Highway',
    taluk: 'Sulur',
    village: 'Sultanpet',
    latitude: 10.8904,
    longitude: 77.2354,
    startDate: new Date('2027-02-15T00:00:00.000Z'),
    closingDate: new Date('2027-07-31T00:00:00.000Z'),
    duration: '166',
    estimatedValue: 44000000,
  },

  // Combo 10: Compound / Related Conflict (HWD + RDPR + Transferred TWAD) - Future: Dec 2026 - Jun 2027
  {
    tenderCode: 'TN/HWD/2026/350',
    title: 'Trichy Road Elevated Flyover Substructure',
    description: 'Deep foundation drilling and pier cap erection along Trichy Road - Sulur junction.',
    departmentKey: 'HWD',
    categoryKey: 'FLYOVER',
    categoryName: 'Flyover Construction',
    location: 'Trichy Road - Sulur Junction',
    taluk: 'Sulur',
    village: 'Sulur Town',
    latitude: 10.9830,
    longitude: 77.0620,
    startDate: new Date('2026-12-10T00:00:00.000Z'),
    closingDate: new Date('2027-06-30T00:00:00.000Z'),
    duration: '202',
    estimatedValue: 62000000,
  },
  {
    tenderCode: 'TN/RDPR/2026/351',
    title: 'Panchayat Rural Feeder Road Linkage',
    description: 'Rural connectivity road surfacing connecting surrounding village panchayats to Trichy Road junction.',
    departmentKey: 'RDPR',
    categoryKey: 'ROAD',
    categoryName: 'Road Construction',
    location: 'Trichy Road - Sulur Junction',
    taluk: 'Sulur',
    village: 'Sulur Town',
    latitude: 10.9832,
    longitude: 77.0622,
    startDate: new Date('2026-12-20T00:00:00.000Z'),
    closingDate: new Date('2027-05-31T00:00:00.000Z'),
    duration: '162',
    estimatedValue: 18500000,
  },
]

async function upsertTenders() {
  console.log('Upserting tender documents...')
  const tenderMap = {}

  for (const t of TENDERS_DATA) {
    const doc = await Tender.findOneAndUpdate(
      { tenderCode: t.tenderCode },
      {
        $set: {
          tenderCode: t.tenderCode,
          title: t.title,
          description: t.description,
          departmentId: DEPTS[t.departmentKey],
          categoryId: CATS[t.categoryKey],
          districtId: DISTRICT_COIMBATORE,
          procurementType: 'Works',
          productCategory: t.categoryName,
          location: t.location,
          taluk: t.taluk,
          village: t.village,
          latitude: t.latitude,
          longitude: t.longitude,
          startDate: t.startDate,
          closingDate: t.closingDate,
          duration: t.duration,
          estimatedValue: t.estimatedValue,
          currency: 'INR',
          status: t.status || (t.isStarted ? 'Ongoing' : 'Upcoming'),
          isDocumentVerified: true,
          application: 'Completed',
          applicationDeadline: new Date(t.startDate.getTime() - 7 * 86400000),
          isDeleted: false,
        },
      },
      { upsert: true, new: true }
    )
    tenderMap[t.tenderCode] = {
      ...t,
      _id: doc._id,
      departmentName: DEPT_NAMES[t.departmentKey],
    }
  }

  // Also ensure existing PWD tenders 014 and 015 are mapped
  const existing014 = await Tender.findOne({ tenderCode: 'TN/PWD/2026/014' }).lean()
  if (existing014) {
    tenderMap['TN/PWD/2026/014'] = {
      tenderCode: 'TN/PWD/2026/014',
      title: existing014.title || 'Water Pipeline',
      _id: existing014._id,
      departmentKey: 'PWD',
      departmentName: 'Public Works Department',
      location: existing014.location || 'Sultanpet',
      taluk: existing014.taluk || 'Sulur',
      village: existing014.village || 'Vadambacheri',
      latitude: existing014.latitude || 10.887928,
      longitude: existing014.longitude || 77.233443,
      startDate: existing014.startDate || new Date('2026-08-12T00:00:00.000Z'),
      closingDate: existing014.closingDate || new Date('2027-06-08T00:00:00.000Z'),
      duration: '300',
      estimatedValue: existing014.estimatedValue || 12345677,
      isStarted: true,
    }
  }

  const existing015 = await Tender.findOne({ tenderCode: 'TN/PWD/2026/015' }).lean()
  if (existing015) {
    tenderMap['TN/PWD/2026/015'] = {
      tenderCode: 'TN/PWD/2026/015',
      title: existing015.title || 'Administrative Sub-center Building',
      _id: existing015._id,
      departmentKey: 'PWD',
      departmentName: 'Public Works Department',
      location: existing015.location || 'Sultanpet',
      taluk: existing015.taluk || 'Sulur',
      village: existing015.village || 'Vadambacheri',
      latitude: existing015.latitude || 10.8880,
      longitude: existing015.longitude || 77.2336,
      startDate: existing015.startDate || new Date('2026-09-01T00:00:00.000Z'),
      closingDate: existing015.closingDate || new Date('2027-04-30T00:00:00.000Z'),
      duration: '241',
      estimatedValue: existing015.estimatedValue || 18500000,
      isStarted: false,
    }
  }

  console.log(`Mapped ${Object.keys(tenderMap).length} tenders successfully.`)
  return tenderMap
}

function createTenderSnapshot(t) {
  return {
    tenderId: t._id,
    tenderCode: t.tenderCode,
    name: t.title,
    department: t.departmentName,
    departmentId: DEPTS[t.departmentKey] || null,
    category: t.categoryName || 'Works',
    categoryId: CATS[t.categoryKey] || null,
    district: 'Coimbatore',
    districtId: DISTRICT_COIMBATORE,
    location: t.location,
    taluk: t.taluk || '',
    village: t.village || '',
    latitude: t.latitude,
    longitude: t.longitude,
    startDate: t.startDate,
    closingDate: t.closingDate,
    duration: `${t.duration || '60'} Days`,
    estimatedValue: t.estimatedValue,
    isStarted: Boolean(t.isStarted || (t.startDate && new Date(t.startDate) <= new Date())),
  }
}

async function seedConflicts(tenders) {
  console.log('\nSeeding comprehensive conflict combinations...')

  const conflictsToSeed = [
    // ── 1. Inter-Department Conflict (HWD vs TWAD) - Pending, AI Plan ──────────
    {
      conflictId: 'CNF-1001',
      tenderA: tenders['TN/HWD/2026/050'],
      tenderB: tenders['TN/TWAD/2026/051'],
      title: 'High-Impact Arterial Corridor & Water Pipeline Clash',
      overview: 'Spatial and timeline clash along Sulur Main Road between Highway Widening and High-Pressure Drinking Water Trunk Main.',
      reason: 'Physical corridor alignment overlap with simultaneous heavy trenching and road excavation within 25 meters.',
      level: 'High',
      priority: 'Critical',
      riskScore: 88,
      conflictProbability: 0.94,
      distanceKm: 0.025,
      distanceMeters: 25,
      overlapDays: 153,
      timeDifferenceDays: 14,
      trafficDelayImpact: 'High',
      constructionDelayImpact: 'High',
      overallImpact: 'High',
      impact: ['Heavy equipment contention on single arterial road', 'Severe public transit diversion required', 'Utility rupture hazard during simultaneous trenching'],
      status: 'Pending',
      planCreationMode: 'AI',
    },

    // ── 2. Intra-Department Conflict with Ongoing Tender (PWD vs PWD) ──────────
    {
      conflictId: 'CNF-1002',
      tenderA: tenders['TN/PWD/2026/014'],
      tenderB: tenders['TN/PWD/2026/015'],
      title: 'Sultanpet Co-located Works & Ongoing Project Interference',
      overview: 'Active ongoing Water Pipeline project overlaps with upcoming PWD Administrative Building excavation in Sultanpet.',
      reason: 'Shared vehicular access route and common utility perimeter in Sultanpet.',
      level: 'High',
      priority: 'High',
      riskScore: 82,
      conflictProbability: 0.89,
      distanceKm: 0.022,
      distanceMeters: 22,
      overlapDays: 241,
      timeDifferenceDays: 20,
      trafficDelayImpact: 'Medium',
      constructionDelayImpact: 'High',
      overallImpact: 'High',
      impact: ['Access blockage for heavy earthmovers', 'Site compound storage collision'],
      status: 'Active',
      planCreationMode: 'AI',
      hasOngoingTender: true,
      ongoingTenderCodes: ['TN/PWD/2026/014'],
      ongoingWarningSlide: 'TN/PWD/2026/014 is ongoing now . So , The Tenders in this conflict will start in Newly created Date .',
    },

    // ── 3. Inter-Department Manual Plan Conflict (IT vs TANGEDCO) - Requested ──
    {
      conflictId: 'CNF-1003',
      tenderA: tenders['TN/IT/2026/060'],
      tenderB: tenders['TN/TNEB/2026/061'],
      title: 'Parallel Optical Duct and 33kV Power Line Alignment Clash',
      overview: 'Subsurface trenching clash between BharatNet optical fiber duct and 33kV electrical transmission corridor along RS Puram avenue.',
      reason: 'Parallel linear alignment along commercial corridor with mutual clearance constraints.',
      level: 'High',
      priority: 'High',
      riskScore: 78,
      conflictProbability: 0.84,
      distanceKm: 0.030,
      distanceMeters: 30,
      overlapDays: 167,
      timeDifferenceDays: 14,
      trafficDelayImpact: 'High',
      constructionDelayImpact: 'Medium',
      overallImpact: 'High',
      impact: ['Electro-magnetic induction proximity rules apply', 'Restricted commercial sidewalk excavation window'],
      status: 'Requested',
      planCreationMode: 'Manual',
      isManuallyCreatedPlan: true,
      manualPlanType: 'Date range & Time range allocation',
      manualPlanDetails: [
        {
          tenderCode: 'TN/IT/2026/060',
          startDate: '2026-10-01',
          timeRange: '06:00 AM – 02:00 PM',
          shift: 'Morning Shift (06:00 AM – 02:00 PM)',
          reason: 'Time range allocation: Dedicated Morning Shift for fiber duct micro-trenching.',
        },
        {
          tenderCode: 'TN/TNEB/2026/061',
          startDate: '2026-10-15',
          timeRange: '02:30 PM – 10:30 PM',
          shift: 'Evening Shift (02:30 PM – 10:30 PM)',
          reason: 'Time range allocation: Dedicated Evening Shift for 33kV cabling assembly.',
        },
      ],
      appliedPlan: {
        id: 'manual-1003',
        title: 'Date range & Time range allocation',
        proposedBy: 'K. Balaji (Information Technology Department)',
        proposedDepartment: 'Information Technology Department',
        proposedAt: new Date('2026-08-23T14:30:00.000Z'),
      },
      departmentApprovals: [
        { department: 'Information Technology Department', approved: true, approvedBy: 'K. Balaji', approvedAt: new Date('2026-08-23T14:30:00.000Z') },
        { department: 'Tamil Nadu Generation and Distribution Corporation', approved: true, approvedBy: 'R. Senthil', approvedAt: new Date('2026-08-24T11:15:00.000Z') },
      ],
      interDeptApprovalStatus: 'AllDeptsApproved',
    },

    // ── 4. Intra-Department Resolved Conflict (HWD vs HWD) ─────────────────────
    {
      conflictId: 'CNF-1004',
      tenderA: tenders['TN/HWD/2026/080'],
      tenderB: tenders['TN/HWD/2026/081'],
      title: 'Avinashi Highway Milling and Flyover Ramp Dual Execution',
      overview: 'Highway surface milling and elevated flyover ramp bearing maintenance along Avinashi arterial corridor.',
      reason: 'Simultaneous lane closures along the same 100-meter approach corridor.',
      level: 'Medium',
      priority: 'Medium',
      riskScore: 64,
      conflictProbability: 0.69,
      distanceKm: 0.028,
      distanceMeters: 28,
      overlapDays: 80,
      timeDifferenceDays: 12,
      trafficDelayImpact: 'High',
      constructionDelayImpact: 'Medium',
      overallImpact: 'Medium',
      impact: ['Heavy commuter traffic bottleneck on Avinashi corridor'],
      status: 'Resolved',
      resolvedAt: new Date('2026-08-24T16:00:00.000Z'),
      resolvedReason: 'Approved by Administrator (Sequential - Day Allocation for Tenders)',
      planCreationMode: 'AI',
      appliedPlan: {
        id: 'PLAN-1',
        title: 'Sequential - Day Allocation for Tenders',
        proposedBy: 'M. Selvam (Highways Department)',
        proposedDepartment: 'Highways Department',
        proposedAt: new Date('2026-08-24T10:00:00.000Z'),
      },
    },

    // ── 5. Inter-Department Rechecking Conflict (HWD vs WRD) ───────────────────
    {
      conflictId: 'CNF-1005',
      tenderA: tenders['TN/HWD/2026/070'],
      tenderB: tenders['TN/WRD/2026/071'],
      title: 'Bhavani River Bridge Approach and Canal Sluice Clash',
      overview: 'Bridge approach four-lane expansion coincides with upstream canal revetment and sluice shutter repairs.',
      reason: 'Proximity to hydraulic discharge structure with mutual heavy machinery access limitations.',
      level: 'High',
      priority: 'High',
      riskScore: 76,
      conflictProbability: 0.81,
      distanceKm: 0.032,
      distanceMeters: 32,
      overlapDays: 187,
      timeDifferenceDays: 15,
      trafficDelayImpact: 'Medium',
      constructionDelayImpact: 'High',
      overallImpact: 'High',
      impact: ['Risk of canal embankment collapse during deep piling', 'Monsoon discharge safety restriction'],
      status: 'Rechecking',
      recheckRequestedAt: new Date('2026-08-25T09:30:00.000Z'),
      recheckReason: 'Water release scheduled from dam in November. Revise execution sequence with Water Resources Dept.',
      planCreationMode: 'AI',
    },

    // ── 6. Multi-Tender Chained Domino Overlap (3 Tenders: HWD -> TWAD -> TANGEDCO) ──
    {
      conflictId: 'CNF-1006',
      tenderA: tenders['TN/HWD/2026/310'],
      tenderB: tenders['TN/TWAD/2026/311'],
      title: 'Tri-Department Chained Expressway Corridor Conflict',
      overview: 'Chained sequential corridor clash: T1 Expressway Expansion overlaps midway with T2 Water Pipeline; T3 Underground Power Cable commences during T2 tail-end without overlapping T1.',
      reason: 'Continuous linear corridor utilization where successive department tenders roll into the site sequentially.',
      level: 'High',
      priority: 'Critical',
      riskScore: 92,
      conflictProbability: 0.96,
      distanceKm: 0.024,
      distanceMeters: 24,
      overlapDays: 46,
      timeDifferenceDays: 44,
      trafficDelayImpact: 'High',
      constructionDelayImpact: 'High',
      overallImpact: 'High',
      impact: ['Chained triple-department machinery congestion', 'Continuous roadway disruption over 7-month window'],
      status: 'Pending',
      planCreationMode: 'AI',
      hasMultiTenderChain: true,
      chainDescription: 'Chained sequential corridor clash: T2 (TWAD) enters midway through T1 (HWD); T3 (TANGEDCO) commences during T2 tail-end without overlapping T1. Automated multi-phase zone swapping prevents equipment clash across all 3 departments.',
      chainTenders: [
        tenders['TN/HWD/2026/310'],
        tenders['TN/TWAD/2026/311'],
        tenders['TN/TNEB/2026/312'],
      ],
    },

    // ── 7. Multi-Tender Triple Nested (3 Tenders, Same Dept: PWD, PWD, PWD) ───
    {
      conflictId: 'CNF-1007',
      tenderA: tenders['TN/PWD/2026/320'],
      tenderB: tenders['TN/PWD/2026/321'],
      title: 'District Collectorate Complex Triple Nested Construction Clash',
      overview: 'Triple concurrent nesting: Foundation excavation (T2) and Sub-basement vault (T3) both coincide entirely within the Master Collectorate timeline (T1).',
      reason: 'Deep structural excavation, tower cranes, and concrete staging contending for the same perimeter footprint.',
      level: 'High',
      priority: 'High',
      riskScore: 84,
      conflictProbability: 0.88,
      distanceKm: 0.015,
      distanceMeters: 15,
      overlapDays: 181,
      timeDifferenceDays: 30,
      trafficDelayImpact: 'Medium',
      constructionDelayImpact: 'High',
      overallImpact: 'High',
      impact: ['Cranes and concrete mixer contention inside civic compound', 'Perimeter structural stabilization risk'],
      status: 'Pending',
      planCreationMode: 'AI',
      hasMultiTenderChain: true,
      chainDescription: 'Triple concurrent nesting: Wing Foundation (T2) and Sub-basement vault (T3) both coincide entirely within Master Collectorate Phase (T1). Dynamic zone allocation isolates perimeter work zones from core excavation.',
      chainTenders: [
        tenders['TN/PWD/2026/320'],
        tenders['TN/PWD/2026/321'],
        tenders['TN/PWD/2026/322'],
      ],
    },

    // ── 8. Multi-Tender Sub-Intervals (3 Tenders: MAWS, HWD, IT) ──────────────
    {
      conflictId: 'CNF-1008',
      tenderA: tenders['TN/MAWS/2026/330'],
      tenderB: tenders['TN/HWD/2026/331'],
      title: 'Smart City Urban Boulevard Multi-Phase Staging Conflict',
      overview: 'Sequential sub-interval execution within umbrella project: Road Paving (T2) and Smart Sensor Hub (T3) are staggered chronologically inside the master Smart City timeline (T1) without colliding with each other.',
      reason: 'Civic redevelopment boundary where specialized contractors execute consecutive stages under master contract.',
      level: 'Medium',
      priority: 'Medium',
      riskScore: 68,
      conflictProbability: 0.72,
      distanceKm: 0.022,
      distanceMeters: 22,
      overlapDays: 91,
      timeDifferenceDays: 14,
      trafficDelayImpact: 'Medium',
      constructionDelayImpact: 'Medium',
      overallImpact: 'Medium',
      impact: ['Sequential milestone handover requirement', 'Public access management along boulevard'],
      status: 'Pending',
      planCreationMode: 'AI',
      hasMultiTenderChain: true,
      chainDescription: 'Sequential sub-interval execution within umbrella project: Road Paving (T2) and Smart Sensor Hub (T3) are staggered chronologically inside the master Smart City timeline (T1) without colliding with each other.',
      chainTenders: [
        tenders['TN/MAWS/2026/330'],
        tenders['TN/HWD/2026/331'],
        tenders['TN/IT/2026/332'],
      ],
    },

    // ── 9. Multi-Tender Quad Clash with Ongoing Tender (4 Tenders: PWD, HWD, TWAD, TANGEDCO) ──
    {
      conflictId: 'CNF-1009',
      tenderA: tenders['TN/PWD/2026/340'],
      tenderB: tenders['TN/HWD/2026/341'],
      title: 'Sultanpet State Expressway Quadruple Multi-Agency Corridor Clash',
      overview: 'Quadruple corridor clash with ongoing anchor project: PWD culvert construction is active on site. Three upcoming utility and highway projects require staged sequential shifts and corridor sector division.',
      reason: 'Four distinct departments contending for 2.5km state highway corridor with ongoing active culvert operations.',
      level: 'High',
      priority: 'Critical',
      riskScore: 95,
      conflictProbability: 0.98,
      distanceKm: 0.020,
      distanceMeters: 20,
      overlapDays: 76,
      timeDifferenceDays: 36,
      trafficDelayImpact: 'High',
      constructionDelayImpact: 'High',
      overallImpact: 'High',
      impact: ['Complete corridor saturation across 4 department contractors', 'Heavy earthmoving equipment gridlock', 'Ongoing culvert diversion safety protocol required'],
      status: 'Active',
      planCreationMode: 'AI',
      hasOngoingTender: true,
      ongoingTenderCodes: ['TN/PWD/2026/340'],
      ongoingWarningSlide: 'TN/PWD/2026/340 is ongoing now . So , The Tenders in this conflict will start in Newly created Date .',
      hasMultiTenderChain: true,
      chainDescription: 'Quadruple corridor clash with ongoing anchor project: PWD culvert construction is active on site. Three upcoming utility and highway projects require staged sequential shifts and corridor sector division.',
      chainTenders: [
        tenders['TN/PWD/2026/340'],
        tenders['TN/HWD/2026/341'],
        tenders['TN/TWAD/2026/342'],
        tenders['TN/TNEB/2026/343'],
      ],
    },

    // ── 10. Flyover Expansion & Village Feeder Road Intersection (HWD + RDPR) ──
    {
      conflictId: 'CNF-1010',
      tenderA: tenders['TN/HWD/2026/350'],
      tenderB: tenders['TN/RDPR/2026/351'],
      title: 'Flyover Expansion & Village Feeder Road Intersection Clash',
      overview: 'Elevated flyover substructure overlaps with incoming Panchayat rural feeder road linkage along Trichy Road junction.',
      reason: 'Physical intersection along Trichy Road corridor alignment with concurrent road excavation.',
      level: 'High',
      priority: 'High',
      riskScore: 80,
      conflictProbability: 0.85,
      distanceKm: 0.025,
      distanceMeters: 25,
      overlapDays: 176,
      timeDifferenceDays: 10,
      trafficDelayImpact: 'High',
      constructionDelayImpact: 'Medium',
      overallImpact: 'High',
      impact: ['Intersection access management', 'Traffic detour required during flyover pier erection'],
      status: 'Pending',
      planCreationMode: 'AI',
      isRelatedConflict: false,
      relatedConflictId: null,
      relatedConflictReason: null,
      transferredTenders: [],
    },
  ]

  for (const c of conflictsToSeed) {
    const tA = c.tenderA
    const tB = c.tenderB

    const pairKey = `${tA.tenderCode}__${tB.tenderCode}`
    const signature = computeSignature(tA, tB, c.distanceMeters, c.overlapDays)

    const catInfoA = resolveCategoryInfo(tA.categoryName || 'Works', CATS[tA.categoryKey], 'Works')
    const catInfoB = resolveCategoryInfo(tB.categoryName || 'Works', CATS[tB.categoryKey], 'Works')

    const riskData = {
      riskScore: c.riskScore,
      conflictProbability: c.conflictProbability,
      level: c.level,
      priority: c.priority,
      trafficDelayImpact: c.trafficDelayImpact,
      constructionDelayImpact: c.constructionDelayImpact,
      overallImpact: c.overallImpact,
      impact: c.impact,
      reason: c.reason,
    }

    // Prepare chain tenders if applicable
    const chainTendersInput = (c.chainTenders || []).map((ct) => ({
      tenderCode: ct.tenderCode,
      title: ct.title,
      name: ct.title,
      departmentName: ct.departmentName,
      department: ct.departmentName,
      startDate: ct.startDate,
      closingDate: ct.closingDate,
      latitude: ct.latitude,
      longitude: ct.longitude,
    }))

    // Build multiTenderChain snapshot objects
    const multiTenderChainDocs = (c.chainTenders || []).map((ct, idx) => {
      let rel = `${ct.startDate.toISOString().slice(0, 10)} to ${ct.closingDate.toISOString().slice(0, 10)}`
      if (idx === 0) rel = 'Primary Anchor Contractor'
      else if (idx === 1) rel = 'Phase 2 Coexistent Contractor'
      else if (idx === 2) rel = 'Phase 3 Downstream Contractor'
      else rel = 'Phase 4 Terminal Contractor'
      return {
        tenderCode: ct.tenderCode,
        name: ct.title,
        department: ct.departmentName,
        startDate: ct.startDate,
        closingDate: ct.closingDate,
        overlapRelation: rel,
      }
    })

    console.log(`Generating AI resolution plans for ${c.conflictId} (${c.title})...`)
    const relatedInfo = c.isRelatedConflict ? { relatedConflictId: c.relatedConflictId, isRelatedConflict: true } : null

    let plans = []
    try {
      plans = await generateResolutionPlans(
        {
          tenderCode: tA.tenderCode,
          title: tA.title,
          departmentName: tA.departmentName,
          startDate: tA.startDate,
          closingDate: tA.closingDate,
          latitude: tA.latitude,
          longitude: tA.longitude,
        },
        {
          tenderCode: tB.tenderCode,
          title: tB.title,
          departmentName: tB.departmentName,
          startDate: tB.startDate,
          closingDate: tB.closingDate,
          latitude: tB.latitude,
          longitude: tB.longitude,
        },
        c.distanceMeters,
        c.overlapDays,
        catInfoA,
        catInfoB,
        riskData,
        relatedInfo,
        chainTendersInput
      )
    } catch (planErr) {
      console.warn(`Plan generation fallback for ${c.conflictId}: ${planErr.message}`)
    }

    const conflictDocData = {
      conflictId: c.conflictId,
      pairKey,
      signature,
      status: c.status,
      level: c.level,
      priority: c.priority,
      title: c.title,
      overview: c.overview,
      reason: c.reason,
      riskScore: c.riskScore,
      conflictProbability: c.conflictProbability,
      method: 'model',
      distanceKm: c.distanceKm,
      distanceMeters: c.distanceMeters,
      overlapDays: c.overlapDays,
      timeDifferenceDays: c.timeDifferenceDays,
      trafficDelayImpact: c.trafficDelayImpact,
      constructionDelayImpact: c.constructionDelayImpact,
      overallImpact: c.overallImpact,
      impact: c.impact,
      summary: {
        locationMatch: true,
        timelineMatch: true,
        resourceConflict: tA.departmentKey === tB.departmentKey,
        departmentConflict: tA.departmentKey !== tB.departmentKey,
      },
      location: {
        district: 'Coimbatore',
        taluk: tA.taluk || 'Sulur',
        village: tA.village || '',
      },
      tender1: createTenderSnapshot(tA),
      tender2: createTenderSnapshot(tB),
      plans,
      planCount: plans.length,
      planCreationMode: c.planCreationMode || 'AI',
      isManuallyCreatedPlan: Boolean(c.isManuallyCreatedPlan),
      manualPlanType: c.manualPlanType || null,
      manualPlanDetails: c.manualPlanDetails || null,
      appliedPlan: c.appliedPlan || (c.status === 'Resolved' && plans[0] ? { id: plans[0].id, title: plans[0].title } : null),
      departmentApprovals: c.departmentApprovals || [],
      interDeptApprovalStatus: c.interDeptApprovalStatus || 'None',
      hasOngoingTender: Boolean(c.hasOngoingTender),
      ongoingTenderCodes: c.ongoingTenderCodes || [],
      ongoingWarningSlide: c.ongoingWarningSlide || null,
      hasMultiTenderChain: Boolean(c.hasMultiTenderChain),
      chainDescription: c.chainDescription || null,
      multiTenderChain: multiTenderChainDocs,
      isRelatedConflict: Boolean(c.isRelatedConflict),
      relatedConflictId: c.relatedConflictId || null,
      relatedConflictReason: c.relatedConflictReason || null,
      transferredTenders: c.transferredTenders || [],
      resolvedAt: c.resolvedAt || null,
      resolvedReason: c.resolvedReason || null,
      recheckRequestedAt: c.recheckRequestedAt || null,
      recheckReason: c.recheckReason || null,
      lastUpdated: new Date(),
      lastSeenAt: new Date(),
    }

    const savedDoc = await Conflict.findOneAndUpdate(
      { conflictId: c.conflictId },
      { $set: conflictDocData },
      { upsert: true, new: true }
    )

    console.log(`✓ Saved ${savedDoc.conflictId}: "${savedDoc.title}" | Status: ${savedDoc.status} | Mode: ${savedDoc.planCreationMode} | Chain: ${savedDoc.hasMultiTenderChain ? `${savedDoc.multiTenderChain.length} Tenders` : 'No'} | Plans: ${savedDoc.plans.length}`)
  }
}

async function run() {
  try {
    await connectDB()
    console.log('Connected to MongoDB: URSYNC')

    const tenders = await upsertTenders()
    await seedConflicts(tenders)

    console.log('\n======================================================')
    console.log('ALL CONFLICT COMBINATIONS SUCCESSFULLY SEEDED TO DB!')
    console.log('======================================================')

    const finalCounts = await Conflict.aggregate([
      { $group: { _id: { status: '$status', planMode: '$planCreationMode', isMulti: '$hasMultiTenderChain' }, count: { $sum: 1 } } },
    ])
    console.log('Database Conflict Composition:', JSON.stringify(finalCounts, null, 2))
  } catch (err) {
    console.error('Fatal error seeding conflict combinations:', err)
    process.exitCode = 1
  } finally {
    await mongoose.connection.close()
    console.log('Database connection closed.')
  }
}

if (require.main === module) {
  run()
}
