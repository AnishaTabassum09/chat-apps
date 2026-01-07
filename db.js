const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

// basic helpers
async function saveMessage(sender_id, message) {
  // legacy single-arg: save public/global message
  const result = await pool.query(
    `INSERT INTO messages (sender_id, message, sent_at) VALUES ($1, $2, NOW()) RETURNING id, sender_id, message, sent_at, recipient_id`,
    [sender_id || null, message]
  );
  return result.rows[0];
}

// Save message with optional recipient (private message)
async function saveMessageTo(sender_id, message, recipient_id = null, file_url = null) {
  const result = await pool.query(
    `INSERT INTO messages (sender_id, recipient_id, message, file_url, sent_at) VALUES ($1, $2, $3, $4, NOW()) RETURNING id, sender_id, recipient_id, message, file_url, sent_at`,
    [sender_id || null, recipient_id || null, message, file_url || null]
  );
  return result.rows[0];
}

async function getLastMessages(limit = 50) {
  const r = await pool.query(`SELECT m.id, m.message, m.sent_at, u.username
    FROM messages m LEFT JOIN users u ON u.id = m.sender_id
    ORDER BY m.sent_at DESC LIMIT $1`, [limit]);
  return r.rows.reverse(); // oldest-first
}

// Get messages exchanged between two users (both directions)
// Excludes messages that the requesting user has deleted for themselves (message_deletions)
async function getMessagesBetween(userA, userB, limit = 200) {
  try {
    // Try with deletion filter first (if message_deletions table exists)
    const r = await pool.query(
      `SELECT m.id, m.sender_id, m.recipient_id, m.message, m.file_url, m.sent_at, u.username, u.profile_picture_url
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       LEFT JOIN message_deletions md ON md.message_id = m.id AND md.user_id = $1
       WHERE md.message_id IS NULL
         AND ((m.sender_id = $1 AND m.recipient_id = $2) OR (m.sender_id = $2 AND m.recipient_id = $1))
       ORDER BY m.sent_at ASC
       LIMIT $3`,
      [userA, userB, limit]
    );
    return r.rows;
  } catch (e) {
    // Fallback: if message_deletions table doesn't exist, return messages without deletion filter
    if (e.code === '42P01') {
      console.warn('message_deletions table not found, returning all messages');
      const r = await pool.query(
        `SELECT m.id, m.sender_id, m.recipient_id, m.message, m.file_url, m.sent_at, u.username, u.profile_picture_url
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_id
         WHERE (m.sender_id = $1 AND m.recipient_id = $2) OR (m.sender_id = $2 AND m.recipient_id = $1)
         ORDER BY m.sent_at ASC
         LIMIT $3`,
        [userA, userB, limit]
      );
      return r.rows;
    }
    throw e;
  }
}

// Get conversation list for a user: other users + last message between them + groups they're in
async function getConversations(userId) {
  // Get user conversations (private messages)
  const userConvs = await pool.query(
    `SELECT u.id, u.username, u.email, u.profile_picture_url, lm.message, lm.file_url, lm.sent_at, lm.sender_id, lm.recipient_id, NULL as is_group
     FROM users u
     LEFT JOIN LATERAL (
       SELECT m.message, m.file_url, m.sent_at, m.sender_id, m.recipient_id
       FROM messages m
       WHERE (m.sender_id = $1 AND m.recipient_id = u.id) OR (m.sender_id = u.id AND m.recipient_id = $1)
       ORDER BY m.sent_at DESC
       LIMIT 1
     ) lm ON true
     WHERE u.id != $1
     ORDER BY COALESCE(lm.sent_at, 'epoch') DESC`,
    [userId]
  );
  
  // Get group conversations
  const groupConvs = await pool.query(
    `SELECT g.id, g.name as username, NULL as email, gm.message, gm.file_url, gm.sent_at, gm.sender_id, NULL as recipient_id, true as is_group
     FROM groups g
     JOIN group_members gm_member ON g.id = gm_member.group_id
     LEFT JOIN LATERAL (
       SELECT m.message, m.file_url, m.sent_at, m.sender_id
       FROM group_messages m
       WHERE m.group_id = g.id
       ORDER BY m.sent_at DESC
       LIMIT 1
     ) gm ON true
     WHERE gm_member.user_id = $1
     ORDER BY COALESCE(gm.sent_at, 'epoch') DESC`,
    [userId]
  );
  
  // Combine and sort by most recent
  const allConvs = [...userConvs.rows, ...groupConvs.rows];
  allConvs.sort((a, b) => {
    const timeA = a.sent_at ? new Date(a.sent_at).getTime() : 0;
    const timeB = b.sent_at ? new Date(b.sent_at).getTime() : 0;
    return timeB - timeA;
  });
  
  return allConvs;
}

// Create a new user (returns the created user row). Expects password to be hashed.
async function saveUser(username, email, password_hash) {
  const result = await pool.query(
    `INSERT INTO users (username, email, password_hash, created_at)
     VALUES ($1, $2, $3, NOW()) RETURNING id, username, email, created_at`,
    [username, email, password_hash]
  );
  return result.rows[0];
}

// Find a user by username OR email. Returns password_hash for verification.
async function findUserByIdentifier(identifier) {
  const r = await pool.query(
    `SELECT id, username, email, password_hash, profile_picture_url FROM users WHERE username = $1 OR email = $1 LIMIT 1`,
    [identifier]
  );
  return r.rows[0];
}

// Save password reset OTP (expires in 15 min)
async function saveResetOTP(userId, otp) {
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 min
  await pool.query(
    `UPDATE users SET reset_otp = $1, reset_otp_expires = $2 WHERE id = $3`,
    [otp, expiresAt, userId]
  );
}

// Verify reset OTP
async function verifyResetOTP(email, otp) {
  const r = await pool.query(
    `SELECT id FROM users WHERE email = $1 AND reset_otp = $2 AND reset_otp_expires > NOW()`,
    [email, otp]
  );
  return r.rows[0];
}

// Update password
async function updatePassword(userId, passwordHash) {
  await pool.query(
    `UPDATE users SET password_hash = $1, reset_otp = NULL, reset_otp_expires = NULL WHERE id = $2`,
    [passwordHash, userId]
  );
}

// Get user by ID
async function getUserById(userId) {
  const r = await pool.query(
    `SELECT id, username, email, created_at, profile_picture_url FROM users WHERE id = $1`,
    [userId]
  );
  return r.rows[0];
}

// Update user profile
async function updateUserProfile(userId, username, email) {
  const result = await pool.query(
    `UPDATE users SET username = $1, email = $2 WHERE id = $3 RETURNING id, username, email, profile_picture_url`,
    [username, email, userId]
  );
  return result.rows[0];
}

// Update user profile picture
async function updateProfilePicture(userId, pictureUrl) {
  const result = await pool.query(
    `UPDATE users SET profile_picture_url = $1 WHERE id = $2 RETURNING id, username, email, profile_picture_url`,
    [pictureUrl, userId]
  );
  return result.rows[0];
}

// Verify current password
async function verifyPassword(userId, password) {
  const r = await pool.query(
    `SELECT password_hash FROM users WHERE id = $1`,
    [userId]
  );
  return r.rows[0];
}

// Get user preferences
async function getUserPreferences(userId) {
  const r = await pool.query(
    `SELECT * FROM user_preferences WHERE user_id = $1`,
    [userId]
  );
  return r.rows[0];
}

// Save user preferences (create if not exists, update if exists)
async function saveUserPreferences(userId, preferences) {
  const { notifications, appearance, language, online_status, read_receipts } = preferences;
  
  // Try to insert, if user_id already exists, update instead
  const result = await pool.query(
    `INSERT INTO user_preferences (user_id, notifications, appearance, language, online_status, read_receipts)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id) 
     DO UPDATE SET 
       notifications = $2, 
       appearance = $3, 
       language = $4, 
       online_status = $5, 
       read_receipts = $6,
       updated_at = NOW()
     RETURNING *`,
    [userId, notifications, appearance, language, online_status, read_receipts]
  );
  return result.rows[0];
}

// Update single preference
async function updatePreference(userId, preferenceKey, value) {
  // First, try to get existing preferences
  let prefs = await getUserPreferences(userId);
  
  if (!prefs) {
    // If preferences don't exist, create default with this update
    const defaults = {
      notifications: true,
      appearance: 'dark',
      online_status: true,
      read_receipts: true
    };
    defaults[preferenceKey] = value;
    return await saveUserPreferences(userId, defaults);
  }
  
  // Update existing preference
  const result = await pool.query(
    `UPDATE user_preferences 
     SET ${preferenceKey} = $1, updated_at = NOW() 
     WHERE user_id = $2
     RETURNING *`,
    [value, userId]
  );
  return result.rows[0];
}



// Get all unread counts for a user
async function getUnreadCounts(userId) {
  const r = await pool.query(
    `SELECT conversation_user_id, unread_count FROM unread_messages WHERE user_id = $1 AND unread_count > 0`,
    [userId]
  );
  const counts = {};
  r.rows.forEach(row => { counts[row.conversation_user_id] = row.unread_count; });
  return counts;
}

// Increment unread count
async function incrementUnreadCount(userId, conversationUserId, by = 1) {
  const result = await pool.query(
    `INSERT INTO unread_messages (user_id, conversation_user_id, unread_count, updated_at) VALUES ($1, $2, $3, NOW()) ON CONFLICT (user_id, conversation_user_id) DO UPDATE SET unread_count = unread_messages.unread_count + $3, updated_at = NOW() RETURNING unread_count`,
    [userId, conversationUserId, by]
  );
  return result.rows[0] ? result.rows[0].unread_count : 0;
}

// Clear unread count
async function clearUnreadCount(userId, conversationUserId) {
  await pool.query(
    `DELETE FROM unread_messages WHERE user_id = $1 AND conversation_user_id = $2`,
    [userId, conversationUserId]
  );
}

// Delete a message (only if user is the sender)
async function deleteMessage(messageId, userId) {
  const result = await pool.query(
    `DELETE FROM messages WHERE id = $1 AND sender_id = $2 RETURNING id`,
    [messageId, userId]
  );
  return result.rows[0] ? true : false;
}

// Mark a message as deleted for a specific user (delete for me)
async function markMessageDeletedForUser(messageId, userId) {
  const result = await pool.query(
    `INSERT INTO message_deletions (message_id, user_id, deleted_at) VALUES ($1, $2, NOW()) ON CONFLICT (message_id, user_id) DO NOTHING RETURNING message_id`,
    [messageId, userId]
  );
  return result.rows[0] ? true : false;
}

// Add a reaction to a message
async function addReaction(messageId, userId, emoji) {
  const result = await pool.query(
    `INSERT INTO message_reactions (message_id, user_id, emoji)
     VALUES ($1, $2, $3)
     ON CONFLICT (message_id, user_id, emoji) DO NOTHING
     RETURNING *`,
    [messageId, userId, emoji]
  );
  return result.rows[0];
}

// Remove a reaction from a message
async function removeReaction(messageId, userId, emoji) {
  const result = await pool.query(
    `DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3`,
    [messageId, userId, emoji]
  );
  return result.rowCount > 0;
}

// Get all reactions for a message
async function getMessageReactions(messageId) {
  const r = await pool.query(
    `SELECT emoji, COUNT(*) as count, ARRAY_AGG(user_id) as user_ids FROM message_reactions WHERE message_id = $1 GROUP BY emoji`,
    [messageId]
  );
  return r.rows;
}

// Create a group and return the created row
async function createGroup(name, ownerId) {
  const r = await pool.query(
    `INSERT INTO groups (name, owner_id, created_at) VALUES ($1, $2, NOW()) RETURNING id, name, owner_id, created_at`,
    [name, ownerId]
  );
  return r.rows[0];
}

// Add members to a group (array of user ids)
async function addGroupMembers(groupId, userIds) {
  if (!userIds || userIds.length === 0) return [];
  const results = [];
  for (const uid of userIds) {
    try {
      await pool.query(`INSERT INTO group_members (group_id, user_id, joined_at) VALUES ($1, $2, NOW()) ON CONFLICT (group_id, user_id) DO NOTHING`, [groupId, uid]);
      results.push(uid);
    } catch (e) {
      // ignore individual failures
    }
  }
  return results;
}

// Resolve an array of identifiers (username or email) to user ids
async function resolveUserIdentifiers(identifiers) {
  if (!identifiers || identifiers.length === 0) return [];
  const ids = [];
  for (const ident of identifiers) {
    const r = await pool.query(`SELECT id FROM users WHERE username = $1 OR email = $1 LIMIT 1`, [ident.trim()]);
    if (r.rows[0]) ids.push(r.rows[0].id);
  }
  return ids;
}

// Save a message to a group
async function saveGroupMessage(groupId, senderId, message, fileUrl = null) {
  const r = await pool.query(
    `INSERT INTO group_messages (group_id, sender_id, message, file_url, sent_at) VALUES ($1, $2, $3, $4, NOW()) RETURNING id, group_id, sender_id, message, file_url, sent_at`,
    [groupId, senderId, message, fileUrl || null]
  );
  return r.rows[0];
}

// Get messages for a group (limit 200)
async function getGroupMessages(groupId, limit = 200) {
  const r = await pool.query(
    `SELECT m.id, m.group_id, m.sender_id, m.message, m.file_url, m.sent_at, u.username, u.profile_picture_url
     FROM group_messages m
     LEFT JOIN users u ON u.id = m.sender_id
     WHERE m.group_id = $1
     ORDER BY m.sent_at ASC
     LIMIT $2`,
    [groupId, limit]
  );
  return r.rows;
}

// Get group details including members
async function getGroup(groupId) {
  const group = await pool.query(
    `SELECT id, name, owner_id, created_at FROM groups WHERE id = $1`,
    [groupId]
  );
  if (!group.rows[0]) return null;
  const members = await pool.query(
    `SELECT u.id, u.username, u.email FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = $1`,
    [groupId]
  );
  return { ...group.rows[0], members: members.rows };
}

module.exports = { saveMessage, saveMessageTo, getMessagesBetween, getConversations, getLastMessages, saveUser, findUserByIdentifier, saveResetOTP, verifyResetOTP, updatePassword, getUserById, updateUserProfile, updateProfilePicture, verifyPassword, getUserPreferences, saveUserPreferences, updatePreference, getUnreadCounts, incrementUnreadCount, clearUnreadCount, deleteMessage, markMessageDeletedForUser, addReaction, removeReaction, getMessageReactions, createGroup, addGroupMembers, resolveUserIdentifiers, saveGroupMessage, getGroupMessages, getGroup, pool };