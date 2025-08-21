// utils/activityLogger.js
const Activity = require("../models/Activity");

function userFromReq(req) {
  const u = req.user || {};
  return {
    id: u.id || u._id || undefined,
    username: u.username,
    firstName: u.firstName,
    lastName: u.lastName,
    role: u.role,
  };
}

async function logActivity(req, { type, text, entity = {} }) {
  try {
    await Activity.create({
      type,
      text,
      user: userFromReq(req),
      entity,
    });
  } catch (err) {
    console.error("activity log error:", err.message);
  }
}

module.exports = { logActivity };
