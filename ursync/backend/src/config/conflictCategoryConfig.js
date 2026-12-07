// src/config/conflictCategoryConfig.js
/**
 * Category Knowledge & Conflict Interaction Matrix
 * ------------------------------------------------
 * Maps real database Category names and ObjectIds to the 7-group vocabulary
 * used by the trained machine learning model:
 *   ROAD, WATER, POWER, BUILD, IT, SERVICES, AGRI
 *
 * Provides physical works behavior flags:
 *   - digs           : Excavation / trenching involved
 *   - blocksRoad     : Requires lane closures / road access blockage
 *   - heavyMachinery : Deploys cranes, earthmovers, heavy rollers
 *   - linearCorridor : Extends along linear infrastructure (road, pipe, cabling)
 *   - physicalWorks  : Physical on-site civil / construction project
 *
 * Rules:
 *   - First keyword match wins.
 *   - Exact overrides by Category ObjectId are supported via EXACT_CATEGORY_OVERRIDES.
 *   - Categories not recognized are treated as non-conflicting (UNKNOWN group) and logged.
 *   - Goods and Services procurement types never conflict with works.
 */

// Exact overrides by MongoDB Category _id string if needed
const EXACT_CATEGORY_OVERRIDES = {
  // e.g. '650000000000000000000201': { group: 'ROAD', digs: false, blocksRoad: true, heavyMachinery: true, linearCorridor: true, physicalWorks: true }
}

// Keyword pattern definitions (checked top-to-bottom, first match wins)
const KEYWORD_PATTERNS = [
  {
    pattern: /road|highway|bridge|flyover|expressway|corridor|pavement|resurfacing|widening|culvert/i,
    group: 'ROAD',
    flags: {
      digs: true,
      blocksRoad: true,
      heavyMachinery: true,
      linearCorridor: true,
      physicalWorks: true,
    },
  },
  {
    pattern: /drainage|sewerage|sewer|water supply|pipeline|treatment plant|canal|water pipeline|sanitation|ug drainage|storm water/i,
    group: 'WATER',
    flags: {
      digs: true,
      blocksRoad: true,
      heavyMachinery: true,
      linearCorridor: true,
      physicalWorks: true,
    },
  },
  {
    pattern: /\bpower\b|energy|electrical|substation|transformer|transmission|cabling|underground cabling|grid/i,
    group: 'POWER',
    flags: {
      digs: true,
      blocksRoad: false,
      heavyMachinery: true,
      linearCorridor: true,
      physicalWorks: true,
    },
  },
  {
    pattern: /building|school|hospital|housing|community hall|court|quarters|hostel|civil construction|auditorium/i,
    group: 'BUILD',
    flags: {
      digs: true,
      blocksRoad: false,
      heavyMachinery: true,
      linearCorridor: false,
      physicalWorks: true,
    },
  },
  {
    pattern: /irrigation|pond|check dam|godown|warehouse|agriculture|canal lining|barrage/i,
    group: 'AGRI',
    flags: {
      digs: true,
      blocksRoad: false,
      heavyMachinery: true,
      linearCorridor: false,
      physicalWorks: true,
    },
  },
  {
    pattern: /software|it infrastructure|networking|data center|e-governance|web portal|hardware supply|telecom|cctv/i,
    group: 'IT',
    flags: {
      digs: false,
      blocksRoad: false,
      heavyMachinery: false,
      linearCorridor: false,
      physicalWorks: false,
    },
  },
  {
    pattern: /consultancy|security|catering|housekeeping|cleaning|survey|documentation|audit|manpower|printing|vehicle|transport|supply|furniture/i,
    group: 'SERVICES',
    flags: {
      digs: false,
      blocksRoad: false,
      heavyMachinery: false,
      linearCorridor: false,
      physicalWorks: false,
    },
  },
]

// Log tracking for unrecognized categories on first run
const _loggedUnrecognized = new Set()

/**
 * Resolves a category's group and behavior flags from its name, _id, and procurementType.
 */
function resolveCategoryInfo(categoryName, categoryId, procurementType) {
  const normType = String(procurementType || '').trim().toLowerCase()
  if (normType === 'goods' || normType === 'services') {
    return {
      group: normType === 'goods' ? 'SERVICES' : 'SERVICES',
      isRecognized: true,
      isWorksProject: false,
      flags: {
        digs: false,
        blocksRoad: false,
        heavyMachinery: false,
        linearCorridor: false,
        physicalWorks: false,
      },
    }
  }

  // 1. Check exact overrides
  const idStr = String(categoryId || '')
  if (idStr && EXACT_CATEGORY_OVERRIDES[idStr]) {
    const o = EXACT_CATEGORY_OVERRIDES[idStr]
    return {
      group: o.group,
      isRecognized: true,
      isWorksProject: Boolean(o.flags?.physicalWorks),
      flags: { ...o.flags },
    }
  }

  // 2. Keyword pattern matching
  const nameStr = String(categoryName || '').trim()
  for (const entry of KEYWORD_PATTERNS) {
    if (entry.pattern.test(nameStr)) {
      return {
        group: entry.group,
        isRecognized: true,
        isWorksProject: entry.flags.physicalWorks,
        flags: { ...entry.flags },
      }
    }
  }

  // 3. Unrecognized category — treat as non-conflicting
  if (nameStr && !_loggedUnrecognized.has(nameStr)) {
    _loggedUnrecognized.add(nameStr)
    console.info(`[CategoryConfig] Unrecognized category "${nameStr}" (ID: ${idStr || 'N/A'}) treated as non-conflicting.`)
  }

  return {
    group: 'UNKNOWN',
    isRecognized: false,
    isWorksProject: false,
    flags: {
      digs: false,
      blocksRoad: false,
      heavyMachinery: false,
      linearCorridor: false,
      physicalWorks: false,
    },
  }
}

/**
 * Computes category conflict score (0 to 100), relation ('Related' | 'Unrelated'),
 * and whether categories clash (score >= 25).
 */
function computeCategoryConflictScore(catInfoA, catInfoB) {
  // If either project is not a physical works project, they cannot physically clash
  if (!catInfoA.flags.physicalWorks || !catInfoB.flags.physicalWorks) {
    return {
      score: 0,
      clashes: false,
      relation: 'Unrelated',
    }
  }

  let score = 0

  // Two linear corridor excavation works in the same area create severe trenching clash
  if (catInfoA.flags.linearCorridor && catInfoB.flags.linearCorridor && catInfoA.flags.digs && catInfoB.flags.digs) {
    score += 40
  }

  // Excavation against road surface that needs access / usage
  if ((catInfoA.flags.digs && catInfoB.flags.blocksRoad) || (catInfoB.flags.digs && catInfoA.flags.blocksRoad)) {
    score += 35
  }

  // Both projects block or obstruct the road corridor
  if (catInfoA.flags.blocksRoad && catInfoB.flags.blocksRoad) {
    score += 25
  }

  // Both deploy heavy construction machinery (traffic & equipment congestion)
  if (catInfoA.flags.heavyMachinery && catInfoB.flags.heavyMachinery) {
    score += 15
  }

  // Same category group (e.g. ROAD + ROAD, or WATER + WATER)
  if (catInfoA.group === catInfoB.group && catInfoA.group !== 'UNKNOWN') {
    score += 15
  }

  score = Math.min(score, 100)
  const clashes = score >= 25
  const relation = clashes ? 'Related' : 'Unrelated'

  return {
    score,
    clashes,
    relation,
  }
}

module.exports = {
  EXACT_CATEGORY_OVERRIDES,
  KEYWORD_PATTERNS,
  resolveCategoryInfo,
  computeCategoryConflictScore,
}
