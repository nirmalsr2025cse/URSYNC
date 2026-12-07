// backend/src/controllers/adminUserController.js
const bcrypt = require('bcryptjs')
const User = require('../models/User')
const Role = require('../models/Role')
const Department = require('../models/Department')
const District = require('../models/District')

const SALT_ROUNDS = 10
const PASSWORD_MIN_LEN = 6

/**
 * Strips passwordHash and returns a safe User representation.
 */
function toSafeAdminUser(user) {
  return {
    id: user._id,
    _id: user._id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone || '',
    role: user.roleId?.name || '',
    roleDisplayName: user.roleId?.displayName || user.roleId?.name || '',
    roleId: user.roleId?._id || user.roleId,
    department: user.departmentId?.name || '',
    departmentCode: user.departmentId?.code || '',
    departmentId: user.departmentId?._id || user.departmentId || null,
    district: user.district?.name || '',
    districtId: user.district?._id || user.district || null,
    status: user.status || 'Active',
    accountType: user.accountType || 'Individual',
    panNumber: user.panNumber || '',
    email_to_send: user.email_to_send || '',
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}

/**
 * GET /api/admin/users/stats
 * Returns role-wise user counts and aggregate metrics for the dashboard.
 */
async function getUserStats(req, res) {
  try {
    const allRoles = await Role.find({ isActive: true }).sort({ name: 1 })
    const allUsers = await User.find({ isDeleted: { $ne: true } })

    const totalUsers = allUsers.length
    const activeUsers = allUsers.filter((u) => u.status === 'Active').length
    const inactiveUsers = allUsers.filter((u) => u.status === 'Inactive').length
    const pendingVerification = allUsers.filter((u) => u.status === 'PendingVerification').length

    // Role-wise count breakdown
    const roleCounts = allRoles.map((r) => {
      const usersInRole = allUsers.filter((u) => u.roleId && u.roleId.toString() === r._id.toString())
      return {
        roleId: r._id,
        roleName: r.name,
        displayName: r.displayName,
        description: r.description || '',
        count: usersInRole.length,
        activeCount: usersInRole.filter((u) => u.status === 'Active').length,
        isAdministrator: r.name === 'administrator',
      }
    })

    return res.status(200).json({
      success: true,
      stats: {
        totalUsers,
        activeUsers,
        inactiveUsers,
        pendingVerification,
        roleCounts,
      },
    })
  } catch (err) {
    console.error('getUserStats error:', err)
    return res.status(500).json({ success: false, message: 'Failed to fetch user role statistics.' })
  }
}

/**
 * GET /api/admin/users/meta
 * Returns non-admin roles, active departments, and active districts for form dropdowns.
 */
async function getUserFormMeta(req, res) {
  try {
    // Strictly filter out administrator role — Admin can only create non-admin users
    const assignableRoles = await Role.find({
      isActive: true,
      name: { $ne: 'administrator' },
    }).sort({ displayName: 1 })

    const departments = await Department.find({ isActive: true }).sort({ name: 1 })
    const districts = await District.find({ isActive: true }).sort({ name: 1 })

    return res.status(200).json({
      success: true,
      roles: assignableRoles.map((r) => ({
        id: r._id,
        name: r.name,
        displayName: r.displayName,
        description: r.description || '',
      })),
      departments: departments.map((d) => ({
        id: d._id,
        name: d.name,
        code: d.code,
      })),
      districts: districts.map((d) => ({
        id: d._id,
        name: d.name,
      })),
    })
  } catch (err) {
    console.error('getUserFormMeta error:', err)
    return res.status(500).json({ success: false, message: 'Failed to load form dropdown metadata.' })
  }
}

/**
 * GET /api/admin/users
 * Returns list of users with search, role filter, and pagination.
 */
async function listUsers(req, res) {
  try {
    const { search = '', roleId = '', status = '', page = 1, limit = 20 } = req.query
    const p = Math.max(1, parseInt(page, 10) || 1)
    const l = Math.min(100, Math.max(1, parseInt(limit, 10) || 20))

    const query = { isDeleted: { $ne: true } }

    if (roleId) {
      query.roleId = roleId
    }

    if (status) {
      query.status = status
    }

    if (search && search.trim()) {
      const term = search.trim()
      query.$or = [
        { fullName: { $regex: term, $options: 'i' } },
        { email: { $regex: term, $options: 'i' } },
        { phone: { $regex: term, $options: 'i' } },
      ]
    }

    const total = await User.countDocuments(query)
    const users = await User.find(query)
      .populate('roleId')
      .populate('departmentId')
      .populate('district')
      .sort({ createdAt: -1 })
      .skip((p - 1) * l)
      .limit(l)

    return res.status(200).json({
      success: true,
      users: users.map(toSafeAdminUser),
      total,
      page: p,
      totalPages: Math.ceil(total / l) || 1,
    })
  } catch (err) {
    console.error('listUsers error:', err)
    return res.status(500).json({ success: false, message: 'Failed to list users.' })
  }
}

/**
 * POST /api/admin/users
 * Creates a new user. Strictly prohibits creating accounts with the 'administrator' role.
 */
async function createUser(req, res) {
  try {
    const {
      fullName,
      email,
      phone,
      password,
      roleId,
      departmentId,
      district,
      status = 'Active',
      accountType = 'Individual',
      panNumber = '',
      email_to_send = '',
    } = req.body

    // 1. Presence Validation
    if (!fullName || typeof fullName !== 'string' || !fullName.trim()) {
      return res.status(400).json({ success: false, message: 'Full name is required.' })
    }
    if (!email || typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ success: false, message: 'Valid email address is required.' })
    }
    if (!password || typeof password !== 'string' || password.length < PASSWORD_MIN_LEN) {
      return res.status(400).json({
        success: false,
        message: `Password must be at least ${PASSWORD_MIN_LEN} characters long.`,
      })
    }
    if (!roleId) {
      return res.status(400).json({ success: false, message: 'Role selection is required.' })
    }

    const trimmedEmail = email.trim().toLowerCase()
    const trimmedFullName = fullName.trim()
    const trimmedPhone = (phone || '').trim()

    // 2. Strict Admin Role Creation Restriction
    const roleDoc = await Role.findById(roleId)
    if (!roleDoc) {
      return res.status(400).json({ success: false, message: 'Selected role is invalid.' })
    }

    if (roleDoc.name === 'administrator') {
      return res.status(403).json({
        success: false,
        message: 'Security Restriction: Administrator accounts cannot be created. Admin role creation is strictly prohibited.',
      })
    }

    // 3. Email Uniqueness Check
    const existing = await User.findOne({ email: trimmedEmail, isDeleted: { $ne: true } })
    if (existing) {
      return res.status(409).json({ success: false, message: 'A user with this email address already exists.' })
    }

    // 4. Validate Department if provided or if department role
    let resolvedDeptId = null
    if (departmentId) {
      const deptDoc = await Department.findById(departmentId)
      if (deptDoc) resolvedDeptId = deptDoc._id
    }

    // 5. Validate District if provided
    let resolvedDistrictId = null
    if (district) {
      const distDoc = await District.findById(district)
      if (distDoc) resolvedDistrictId = distDoc._id
    }

    // 6. Hash Password
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS)

    // 7. Create User
    const newUser = await User.create({
      fullName: trimmedFullName,
      email: trimmedEmail,
      phone: trimmedPhone || null,
      passwordHash,
      roleId: roleDoc._id,
      departmentId: resolvedDeptId,
      district: resolvedDistrictId,
      status: ['Active', 'Inactive', 'Suspended', 'PendingVerification'].includes(status) ? status : 'Active',
      emailVerified: true,
      accountType: ['Individual', 'Organization'].includes(accountType) ? accountType : 'Individual',
      panNumber: panNumber ? panNumber.trim().toUpperCase() : null,
      email_to_send: email_to_send ? email_to_send.trim().toLowerCase() : null,
      isDeleted: false,
    })

    const populated = await User.findById(newUser._id)
      .populate('roleId')
      .populate('departmentId')
      .populate('district')

    return res.status(201).json({
      success: true,
      message: `User ${trimmedFullName} created successfully with role ${roleDoc.displayName}.`,
      user: toSafeAdminUser(populated),
    })
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ success: false, message: 'A user with this email address already exists.' })
    }
    console.error('createUser error:', err)
    return res.status(500).json({ success: false, message: 'Failed to create user. Please try again.' })
  }
}

module.exports = {
  getUserStats,
  getUserFormMeta,
  listUsers,
  createUser,
}
