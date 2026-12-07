// src/tests/conflictMessages.test.js
/**
 * Test Suite: Tender Conflict Discussion / Chat System
 * ===================================================
 * Validates all core requirements:
 *   1. Department Head of an involved department can read and post
 *   2. Administrator can read and post in any conflict
 *   3. Department Head of an uninvolved department gets 403
 *   4. Conflict between two departments includes both heads and the Administrator
 *   5. Conflict inside one department includes only that head and the Administrator
 *   6. Sender email and tag always come from authenticated user (body forged values ignored)
 *   7. Empty and over-long (> 1000 chars) messages are rejected with 400
 *   8. Unread counts drop to zero after markAsRead call
 *   9. Resolved conflict rejects new messages with clear error but still returns history
 *  10. Rate limit returns 429 when exceeding 20 messages per minute
 */

const assert = require('assert')
const mongoose = require('mongoose')

const Conflict = require('../models/Conflict')
const ConflictMessage = require('../models/ConflictMessage')
const User = require('../models/User')
const Role = require('../models/Role')
const Department = require('../models/Department')

const {
  resolveInvolvedDepartmentIds,
  getConflictParticipants,
  checkUserAccess,
} = require('../services/conflictParticipantService')

const {
  getMessages,
  postMessage,
  markAsRead,
  getUnreadCount,
  getParticipants,
  resetRateLimiter,
} = require('../controllers/conflictMessageController')

let testsPassed = 0
let testsFailed = 0

function runTest(name, fn) {
  try {
    fn()
    console.log(`  [PASS] ${name}`)
    testsPassed++
  } catch (err) {
    console.error(`  [FAIL] ${name}:`, err.message)
    testsFailed++
  }
}

async function runTestAsync(name, fn) {
  try {
    await fn()
    console.log(`  [PASS] ${name}`)
    testsPassed++
  } catch (err) {
    console.error(`  [FAIL] ${name}:`, err.message)
    testsFailed++
  }
}

function createMockRes() {
  const res = {
    statusCode: 200,
    data: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(payload) {
      this.data = payload
      return this
    },
  }
  return res
}

async function main() {
  console.log('\n======================================================')
  console.log('  RUNNING CONFLICT CHAT & MESSAGES TEST SUITE')
  console.log('======================================================\n')

  const deptHighwaysId = new mongoose.Types.ObjectId()
  const deptTwadId = new mongoose.Types.ObjectId()
  const deptHealthId = new mongoose.Types.ObjectId()

  const adminRoleId = new mongoose.Types.ObjectId()
  const deptHeadRoleId = new mongoose.Types.ObjectId()
  const deptEmployeeRoleId = new mongoose.Types.ObjectId()

  // ------------------------------------------------------------------
  // SCENARIO 1: Participant Resolution & Department Scope
  // ------------------------------------------------------------------
  console.log('Scenario 1: Participant resolution across 1 or 2+ departments')

  await runTestAsync('1.1 Conflict between two departments includes both heads and Administrator', async () => {
    const mockConflict2Depts = {
      conflictId: 'CNF-2001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId, department: 'Highways Department' },
      tender2: { departmentId: deptTwadId, department: 'TWAD Board' },
    }

    const origRoleFindOne = Role.findOne
    const origUserFind = User.find

    try {
      Role.findOne = ({ name }) => ({
        lean: async () => ({
          _id: name === 'administrator' ? adminRoleId : deptHeadRoleId,
          name,
        }),
      })

      User.find = (filter) => ({
        select: () => ({
          populate: () => ({
            lean: async () => {
              if (filter.roleId === adminRoleId) {
                return [
                  {
                    _id: new mongoose.Types.ObjectId(),
                    fullName: 'State Admin',
                    email: 'admin@tn.gov.in',
                    departmentId: null,
                  },
                ]
              }
              return [
                {
                  _id: new mongoose.Types.ObjectId(),
                  fullName: 'Highways Head',
                  email: 'head.highways@tn.gov.in',
                  departmentId: { _id: deptHighwaysId, name: 'Highways Department' },
                },
                {
                  _id: new mongoose.Types.ObjectId(),
                  fullName: 'TWAD Head',
                  email: 'head.twad@tn.gov.in',
                  departmentId: { _id: deptTwadId, name: 'TWAD Board' },
                },
              ]
            },
          }),
        }),
      })

      const result = await getConflictParticipants(mockConflict2Depts)
      assert.strictEqual(result.involvedDepartmentIds.length, 2)
      assert.strictEqual(result.participants.length, 3)

      const emails = result.participants.map((p) => p.email)
      assert.ok(emails.includes('admin@tn.gov.in'), 'Must include Administrator')
      assert.ok(emails.includes('head.highways@tn.gov.in'), 'Must include Highways Dept Head')
      assert.ok(emails.includes('head.twad@tn.gov.in'), 'Must include TWAD Dept Head')
    } finally {
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  await runTestAsync('1.2 Conflict inside one department includes only that head and Administrator', async () => {
    const mockConflict1Dept = {
      conflictId: 'CNF-2002',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId, department: 'Highways Department' },
      tender2: { departmentId: deptHighwaysId, department: 'Highways Department' },
    }

    const origRoleFindOne = Role.findOne
    const origUserFind = User.find

    try {
      Role.findOne = ({ name }) => ({
        lean: async () => ({
          _id: name === 'administrator' ? adminRoleId : deptHeadRoleId,
          name,
        }),
      })

      User.find = (filter) => ({
        select: () => ({
          populate: () => ({
            lean: async () => {
              if (filter.roleId === adminRoleId) {
                return [{ fullName: 'State Admin', email: 'admin@tn.gov.in', departmentId: null }]
              }
              return [
                {
                  fullName: 'Highways Head',
                  email: 'head.highways@tn.gov.in',
                  departmentId: { _id: deptHighwaysId, name: 'Highways Department' },
                },
              ]
            },
          }),
        }),
      })

      const result = await getConflictParticipants(mockConflict1Dept)
      assert.strictEqual(result.involvedDepartmentIds.length, 1)
      assert.strictEqual(result.participants.length, 2)

      const roles = result.participants.map((p) => p.role)
      assert.ok(roles.includes('Administrator'))
      assert.ok(roles.includes('Department Head'))
    } finally {
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  // ------------------------------------------------------------------
  // SCENARIO 2: Access Control & Authorization (403 Enforcement)
  // ------------------------------------------------------------------
  console.log('\nScenario 2: Role-based access control and 403 enforcement')

  await runTestAsync('2.1 Department Head of an involved department can access', async () => {
    const mockConflict = {
      conflictId: 'CNF-2001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    try {
      Role.findOne = () => ({ lean: async () => ({ _id: deptHeadRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      const reqUserHighwaysHead = {
        _id: new mongoose.Types.ObjectId(),
        fullName: 'K. Sivakumar',
        email: 'head.highways@tn.gov.in',
        role: 'department_head',
        roleId: { name: 'department_head' },
        departmentId: { _id: deptHighwaysId, name: 'Highways Department' },
      }

      const access = await checkUserAccess(reqUserHighwaysHead, mockConflict)
      assert.strictEqual(access.allowed, true)
      assert.strictEqual(access.senderInfo.role, 'Department Head')
      assert.strictEqual(access.senderInfo.tag, 'Highways Department · Department Head')
    } finally {
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  await runTestAsync('2.2 Administrator can access any conflict', async () => {
    const mockConflict = {
      conflictId: 'CNF-2001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    try {
      Role.findOne = () => ({ lean: async () => ({ _id: adminRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      const reqUserAdmin = {
        _id: new mongoose.Types.ObjectId(),
        fullName: 'State Admin Officer',
        email: 'admin@tn.gov.in',
        role: 'administrator',
        roleId: { name: 'administrator' },
        departmentId: null,
      }

      const access = await checkUserAccess(reqUserAdmin, mockConflict)
      assert.strictEqual(access.allowed, true)
      assert.strictEqual(access.senderInfo.role, 'Administrator')
      assert.strictEqual(access.senderInfo.tag, 'Administrator')
    } finally {
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  await runTestAsync('2.3 Department Head of an uninvolved department gets 403', async () => {
    const mockConflict = {
      conflictId: 'CNF-2001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    try {
      Role.findOne = () => ({ lean: async () => ({ _id: deptHeadRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      const reqUserHealthHead = {
        _id: new mongoose.Types.ObjectId(),
        fullName: 'Health Director',
        email: 'head.health@tn.gov.in',
        role: 'department_head',
        roleId: { name: 'department_head' },
        departmentId: { _id: deptHealthId, name: 'Health Department' },
      }

      const access = await checkUserAccess(reqUserHealthHead, mockConflict)
      assert.strictEqual(access.allowed, false)
      assert.strictEqual(access.statusCode, 403)
      assert.ok(access.reason.includes('not a Department Head for any department involved'))
    } finally {
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  await runTestAsync('2.4 Department employee or bidder gets 403', async () => {
    const mockConflict = {
      conflictId: 'CNF-2001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    try {
      Role.findOne = () => ({ lean: async () => ({ _id: deptEmployeeRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      const reqUserEmployee = {
        _id: new mongoose.Types.ObjectId(),
        fullName: 'Site Engineer',
        email: 'engineer@highways.tn.gov.in',
        role: 'department_employee',
        roleId: { name: 'department_employee' },
        departmentId: { _id: deptHighwaysId, name: 'Highways Department' },
      }

      const access = await checkUserAccess(reqUserEmployee, mockConflict)
      assert.strictEqual(access.allowed, false)
      assert.strictEqual(access.statusCode, 403)
    } finally {
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  // ------------------------------------------------------------------
  // SCENARIO 3: Sender Identity Immutability
  // ------------------------------------------------------------------
  console.log('\nScenario 3: Sender identity snapshot from server authentication')

  await runTestAsync('3.1 Sender identity always taken from req.user, ignoring forged request body', async () => {
    const mockConflict = {
      conflictId: 'CNF-1001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origConflictFindOne = Conflict.findOne
    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    const origMsgCreate = ConflictMessage.create

    try {
      Conflict.findOne = () => ({ lean: async () => mockConflict })
      Role.findOne = () => ({ lean: async () => ({ _id: deptHeadRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      let capturedPayload = null
      ConflictMessage.create = async (doc) => {
        capturedPayload = doc
        return { ...doc, _id: new mongoose.Types.ObjectId(), createdAt: new Date() }
      }

      const req = {
        params: { conflictId: 'CNF-1001' },
        body: {
          text: 'Proposal: shift starting window by 15 days.',
          // Attempted identity forgery in body:
          senderEmail: 'forged.admin@tn.gov.in',
          senderName: 'Fake Administrator',
          senderRole: 'Administrator',
          senderTag: 'Administrator',
        },
        user: {
          _id: new mongoose.Types.ObjectId(),
          fullName: 'K. Sivakumar',
          email: 'head.highways@tn.gov.in',
          roleId: { name: 'department_head' },
          departmentId: { _id: deptHighwaysId, name: 'Highways Department' },
        },
      }

      const res = createMockRes()
      await postMessage(req, res)

      assert.strictEqual(res.statusCode, 201)
      assert.strictEqual(capturedPayload.senderEmail, 'head.highways@tn.gov.in')
      assert.strictEqual(capturedPayload.senderName, 'K. Sivakumar')
      assert.strictEqual(capturedPayload.senderRole, 'Department Head')
      assert.strictEqual(capturedPayload.senderTag, 'Highways Department · Department Head')
      assert.notStrictEqual(capturedPayload.senderEmail, 'forged.admin@tn.gov.in')
    } finally {
      Conflict.findOne = origConflictFindOne
      Role.findOne = origRoleFindOne
      User.find = origUserFind
      ConflictMessage.create = origMsgCreate
    }
  })

  // ------------------------------------------------------------------
  // SCENARIO 4: Message Content Validation
  // ------------------------------------------------------------------
  console.log('\nScenario 4: Message text validation (empty & over-long)')

  await runTestAsync('4.1 Empty and whitespace-only messages are rejected with 400', async () => {
    const mockConflict = {
      conflictId: 'CNF-1001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origConflictFindOne = Conflict.findOne
    const origRoleFindOne = Role.findOne
    const origUserFind = User.find

    try {
      Conflict.findOne = () => ({ lean: async () => mockConflict })
      Role.findOne = () => ({ lean: async () => ({ _id: adminRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      const reqEmpty = {
        params: { conflictId: 'CNF-1001' },
        body: { text: '   ' },
        user: {
          fullName: 'Admin',
          email: 'admin@tn.gov.in',
          roleId: { name: 'administrator' },
        },
      }

      const res = createMockRes()
      await postMessage(reqEmpty, res)

      assert.strictEqual(res.statusCode, 400)
      assert.strictEqual(res.data.message, 'Message text cannot be empty.')
    } finally {
      Conflict.findOne = origConflictFindOne
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  await runTestAsync('4.2 Messages exceeding 1000 characters are rejected with 400', async () => {
    const mockConflict = {
      conflictId: 'CNF-1001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origConflictFindOne = Conflict.findOne
    const origRoleFindOne = Role.findOne
    const origUserFind = User.find

    try {
      Conflict.findOne = () => ({ lean: async () => mockConflict })
      Role.findOne = () => ({ lean: async () => ({ _id: adminRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      const reqLong = {
        params: { conflictId: 'CNF-1001' },
        body: { text: 'A'.repeat(1001) },
        user: {
          fullName: 'Admin',
          email: 'admin@tn.gov.in',
          roleId: { name: 'administrator' },
        },
      }

      const res = createMockRes()
      await postMessage(reqLong, res)

      assert.strictEqual(res.statusCode, 400)
      assert.ok(res.data.message.includes('cannot exceed 1000 characters'))
    } finally {
      Conflict.findOne = origConflictFindOne
      Role.findOne = origRoleFindOne
      User.find = origUserFind
    }
  })

  // ------------------------------------------------------------------
  // SCENARIO 5: Read Status & Unread Count Tracking
  // ------------------------------------------------------------------
  console.log('\nScenario 5: Read tracking and unread counts')

  await runTestAsync('5.1 Unread count drops to 0 after markAsRead call', async () => {
    const mockConflict = {
      conflictId: 'CNF-1001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origConflictFindOne = Conflict.findOne
    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    const origCount = ConflictMessage.countDocuments
    const origUpdateMany = ConflictMessage.updateMany

    try {
      Conflict.findOne = () => ({ lean: async () => mockConflict })
      Role.findOne = () => ({ lean: async () => ({ _id: adminRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      let unread = 3
      ConflictMessage.countDocuments = async () => unread
      ConflictMessage.updateMany = async () => {
        unread = 0
        return { modifiedCount: 3 }
      }

      const req = {
        params: { conflictId: 'CNF-1001' },
        user: {
          fullName: 'Admin',
          email: 'admin@tn.gov.in',
          roleId: { name: 'administrator' },
        },
      }

      const resCount1 = createMockRes()
      await getUnreadCount(req, resCount1)
      assert.strictEqual(resCount1.data.unreadCount, 3)

      const resRead = createMockRes()
      await markAsRead(req, resRead)
      assert.strictEqual(resRead.data.success, true)
      assert.strictEqual(resRead.data.markedCount, 3)

      const resCount2 = createMockRes()
      await getUnreadCount(req, resCount2)
      assert.strictEqual(resCount2.data.unreadCount, 0)
    } finally {
      Conflict.findOne = origConflictFindOne
      Role.findOne = origRoleFindOne
      User.find = origUserFind
      ConflictMessage.countDocuments = origCount
      ConflictMessage.updateMany = origUpdateMany
    }
  })

  // ------------------------------------------------------------------
  // SCENARIO 6: Resolved Conflict Behavior (Read-Only)
  // ------------------------------------------------------------------
  console.log('\nScenario 6: Resolved conflict is read-only')

  await runTestAsync('6.1 Resolved conflict rejects new message posts but returns history', async () => {
    const mockResolvedConflict = {
      conflictId: 'CNF-1001',
      status: 'Resolved',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origConflictFindOne = Conflict.findOne
    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    const origFind = ConflictMessage.find
    const origCount = ConflictMessage.countDocuments

    try {
      Conflict.findOne = () => ({ lean: async () => mockResolvedConflict })
      Role.findOne = () => ({ lean: async () => ({ _id: adminRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })

      ConflictMessage.countDocuments = async () => 1
      ConflictMessage.find = () => ({
        sort: () => ({
          limit: () => ({
            lean: async () => [
              {
                _id: new mongoose.Types.ObjectId(),
                conflictId: 'CNF-1001',
                senderEmail: 'admin@tn.gov.in',
                senderName: 'State Admin',
                text: 'Earlier coordination note before resolution.',
                createdAt: new Date(),
              },
            ],
          }),
        }),
      })

      const reqPost = {
        params: { conflictId: 'CNF-1001' },
        body: { text: 'New post after resolution' },
        user: {
          fullName: 'Admin',
          email: 'admin@tn.gov.in',
          roleId: { name: 'administrator' },
        },
      }

      const resPost = createMockRes()
      await postMessage(reqPost, resPost)

      assert.strictEqual(resPost.statusCode, 400)
      assert.ok(resPost.data.message.includes('permanently read-only'))

      // But reading messages still succeeds!
      const reqGet = {
        params: { conflictId: 'CNF-1001' },
        query: {},
        user: {
          fullName: 'Admin',
          email: 'admin@tn.gov.in',
          roleId: { name: 'administrator' },
        },
      }

      const resGet = createMockRes()
      await getMessages(reqGet, resGet)
      assert.strictEqual(resGet.statusCode, 200)
      assert.strictEqual(resGet.data.messages.length, 1)
    } finally {
      Conflict.findOne = origConflictFindOne
      Role.findOne = origRoleFindOne
      User.find = origUserFind
      ConflictMessage.find = origFind
      ConflictMessage.countDocuments = origCount
    }
  })

  // ------------------------------------------------------------------
  // SCENARIO 7: Rate Limiting
  // ------------------------------------------------------------------
  console.log('\nScenario 7: Per-user rate limiting (20 messages/minute)')

  await runTestAsync('7.1 Exceeding 20 messages per minute triggers 429 response', async () => {
    resetRateLimiter()

    const mockConflict = {
      conflictId: 'CNF-1001',
      status: 'Active',
      tender1: { departmentId: deptHighwaysId },
      tender2: { departmentId: deptTwadId },
    }

    const origConflictFindOne = Conflict.findOne
    const origRoleFindOne = Role.findOne
    const origUserFind = User.find
    const origCreate = ConflictMessage.create

    try {
      Conflict.findOne = () => ({ lean: async () => mockConflict })
      Role.findOne = () => ({ lean: async () => ({ _id: adminRoleId }) })
      User.find = () => ({ select: () => ({ populate: () => ({ lean: async () => [] }) }) })
      ConflictMessage.create = async (doc) => ({
        ...doc,
        _id: new mongoose.Types.ObjectId(),
        createdAt: new Date(),
      })

      const reqUser = {
        _id: new mongoose.Types.ObjectId(),
        fullName: 'Admin',
        email: 'admin@tn.gov.in',
        roleId: { name: 'administrator' },
      }

      // First 20 messages succeed
      for (let i = 0; i < 20; i++) {
        const req = {
          params: { conflictId: 'CNF-1001' },
          body: { text: `Message number ${i + 1}` },
          user: reqUser,
        }
        const res = createMockRes()
        await postMessage(req, res)
        assert.strictEqual(res.statusCode, 201)
      }

      // 21st message must be blocked with 429
      const req21 = {
        params: { conflictId: 'CNF-1001' },
        body: { text: 'Spam attempt message' },
        user: reqUser,
      }
      const res21 = createMockRes()
      await postMessage(req21, res21)

      assert.strictEqual(res21.statusCode, 429)
      assert.ok(res21.data.message.includes('Rate limit exceeded'))
    } finally {
      Conflict.findOne = origConflictFindOne
      Role.findOne = origRoleFindOne
      User.find = origUserFind
      ConflictMessage.create = origCreate
      resetRateLimiter()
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
