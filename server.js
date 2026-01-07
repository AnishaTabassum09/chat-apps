require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const db = require('./db');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');

const app = express();
const server = http.createServer(app);

// Configurable frontend origin (development default: Live Server on 5500)
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || 'http://localhost:5500';
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-prod';

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, '..', 'frontend', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + '-' + file.originalname);
  }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } }); // 50MB limit

// Email transporter for password reset (Gmail with TLS)
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT) || 587,
  secure: false, // Use TLS (not SSL)
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

// Allow Socket.IO CORS (for different frontend port)
const io = new Server(server, {
	cors: {
		origin: FRONTEND_ORIGIN,
		methods: ["GET", "POST"]
	}
});

// Middleware
// Enable CORS for HTTP API endpoints (adjust `FRONTEND_ORIGIN` for production)
app.use(cors({ origin: FRONTEND_ORIGIN }));
app.use(express.json());

// Serve static files (optional if you open frontend via Live Server)
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// Serve uploaded files with proper headers
app.use('/uploads', (req, res, next) => {
  res.header('Access-Control-Allow-Origin', FRONTEND_ORIGIN);
  res.header('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.header('Content-Disposition', 'attachment');
  next();
}, express.static(path.join(__dirname, '..', 'frontend', 'uploads'), {
  setHeaders: (res, path) => {
    res.setHeader('Content-Disposition', `attachment; filename="${require('path').basename(path)}"`);
  }
}));

// File upload endpoint
app.post('/api/upload', verifyToken, upload.single('file'), async (req, res) => {
	if (!req.file) return res.status(400).json({ ok: false, error: 'No file uploaded' });
	
	const fileUrl = `/uploads/${req.file.filename}`;
	const fileName = req.file.originalname;
	console.log(`✅ File uploaded: ${fileName} -> ${fileUrl}`);
	res.json({ ok: true, fileUrl, fileName });
});

// Simple API to save message into DB
app.post('/api/message', async (req, res) => {
	// Accepts: { recipient_id, text, file_url } and requires authentication
	const token = req.headers.authorization && req.headers.authorization.split(' ')[1];
	if (!token) return res.status(401).json({ ok: false, error: 'No token' });
	try {
		const decoded = jwt.verify(token, JWT_SECRET);
		const sender_id = decoded.id;
		const { recipient_id, text, file_url } = req.body || {};
		if (!text) return res.status(400).json({ ok: false, error: 'text required' });

		const saved = await db.saveMessageTo(sender_id, text, recipient_id || null, file_url || null);

		// Emit via Socket.IO to both parties
		const out = {
			id: saved.id,
			sender_id: sender_id,
			recipient_id: recipient_id || null,
			message: text,
			file_url: saved.file_url || null,
			text: text,
			sent_at: saved.sent_at,
			username: decoded.username
		};
		io.to(`user_${sender_id}`).emit('privateMessage', out);
		if (recipient_id) io.to(`user_${recipient_id}`).emit('privateMessage', out);

		res.json({ ok: true, message: saved });
	} catch (err) {
		console.error('Error saving message:', err);
		res.status(500).json({ ok: false, error: 'Database or auth error' });
	}
});

// Signup endpoint
app.post('/api/signup', async (req, res) => {
	const { username, email, password } = req.body || {};
	if (!username || !email || !password) {
		return res.status(400).json({ ok: false, error: 'username, email and password required' });
	}

	try {
		// Hash password
		const saltRounds = 10;
		const hash = await bcrypt.hash(password, saltRounds);

		// Ensure database configured
		if (!process.env.DATABASE_URL) {
			console.error('Signup attempted but DATABASE_URL not set');
			return res.status(500).json({ ok: false, error: 'Server misconfiguration: database not set' });
		}

		// Save user
		const user = await db.saveUser(username, email, hash);
		// Do not return password_hash to client
		res.json({ ok: true, user: { id: user.id, username: user.username, email: user.email } });
	} catch (err) {
		console.error('Signup error:', err && err.stack ? err.stack : err);
		// Postgres unique violation (duplicate email/username)
		if (err && err.code === '23505') {
			return res.status(409).json({ ok: false, error: 'User already exists' });
		}
		res.status(500).json({ ok: false, error: 'Signup failed' });
	}
});

// Simple forgot-reset endpoint: accept identifier (username or email) and new password (no OTP)
app.post('/api/forgot-reset', async (req, res) => {
	const { identifier, newPassword } = req.body || {};
	if (!identifier || !newPassword) {
		return res.status(400).json({ ok: false, error: 'identifier and newPassword required' });
	}
	if (newPassword.length < 6) {
		return res.status(400).json({ ok: false, error: 'Password must be at least 6 characters' });
	}

	try {
		const user = await db.findUserByIdentifier(identifier);
		if (!user) return res.status(400).json({ ok: false, error: 'User not found' });

		const hash = await bcrypt.hash(newPassword, 10);
		await db.updatePassword(user.id, hash);

		res.json({ ok: true, message: 'Password reset successful' });
	} catch (err) {
		console.error('Forgot-reset error:', err);
		res.status(500).json({ ok: false, error: 'Failed to reset password' });
	}
});

// Login endpoint
app.post('/api/login', async (req, res) => {
	const { identifier, password } = req.body || {};
	if (!identifier || !password) return res.status(400).json({ ok: false, error: 'identifier and password required' });

	try {
		if (!process.env.DATABASE_URL) {
			console.error('Login attempted but DATABASE_URL not set');
			return res.status(500).json({ ok: false, error: 'Server misconfiguration: database not set' });
		}
		const user = await db.findUserByIdentifier(identifier);
		if (!user) return res.status(400).json({ ok: false, error: 'Invalid credentials' });

		const match = await bcrypt.compare(password, user.password_hash);
		if (!match) return res.status(401).json({ ok: false, error: 'Invalid credentials' });

		// Generate JWT token
		const token = jwt.sign({ id: user.id, username: user.username, email: user.email }, JWT_SECRET, { expiresIn: '24h' });
		res.json({ ok: true, user: { id: user.id, username: user.username, email: user.email, profile_picture_url: user.profile_picture_url }, token });
	} catch (err) {
		console.error('Login error:', err);
		res.status(500).json({ ok: false, error: 'Login failed' });
	}
});

// Forgot password endpoint - send OTP
app.post('/api/forgot-password', async (req, res) => {
	const { email } = req.body || {};
	if (!email) return res.status(400).json({ ok: false, error: 'email required' });

	try {
		const user = await db.findUserByIdentifier(email);
		if (!user) return res.status(400).json({ ok: false, error: 'User not found' });

		// Generate 6-digit OTP
		const otp = Math.floor(100000 + Math.random() * 900000).toString();
		await db.saveResetOTP(user.id, otp);

		// Send OTP via email
		const mailOptions = {
			from: 'noreply@chatapp.com',
			to: email,
			subject: 'Password Reset OTP - ChatApp',
			html: `
				<h2>Password Reset Request</h2>
				<p>Your password reset OTP is:</p>
				<h1 style="color:#15b0ff; font-family:monospace; letter-spacing:5px;">${otp}</h1>
				<p>This code expires in 15 minutes.</p>
				<p>If you did not request this, please ignore this email.</p>
			`
		};

		await transporter.sendMail(mailOptions);
		console.log(`✅ OTP sent to ${email}: ${otp}`);
		res.json({ ok: true, message: 'OTP sent to email' });
	} catch (err) {
		console.error('Forgot password error:', err);
		res.status(500).json({ ok: false, error: 'Failed to send OTP. Check SMTP settings.' });
	}
});

// Reset password endpoint - verify OTP and update password
app.post('/api/reset-password', async (req, res) => {
	const { email, otp, newPassword } = req.body || {};
	if (!email || !otp || !newPassword) return res.status(400).json({ ok: false, error: 'email, otp, newPassword required' });

	try {
		const user = await db.verifyResetOTP(email, otp);
		if (!user) return res.status(400).json({ ok: false, error: 'Invalid or expired OTP' });

		// Hash new password
		const hash = await bcrypt.hash(newPassword, 10);
		await db.updatePassword(user.id, hash);

		res.json({ ok: true, message: 'Password reset successful' });
	} catch (err) {
		console.error('Reset password error:', err);
		res.status(500).json({ ok: false, error: 'Failed to reset password' });
	}
});

// Protected route example - get user profile
app.get('/api/profile', verifyToken, async (req, res) => {
	res.json({ ok: true, user: req.user });
});

// Update user profile
app.put('/api/profile', verifyToken, async (req, res) => {
	const { username, email } = req.body || {};
	if (!username || !email) {
		return res.status(400).json({ ok: false, error: 'username and email required' });
	}

	try {
		const updated = await db.updateUserProfile(req.user.id, username, email);
		res.json({ ok: true, user: updated });
	} catch (err) {
		console.error('Update profile error:', err);
		if (err.code === '23505') {
			return res.status(409).json({ ok: false, error: 'Username or email already exists' });
		}
		res.status(500).json({ ok: false, error: 'Failed to update profile' });
	}
});

// Upload profile picture
app.post('/api/upload-profile-picture', verifyToken, upload.single('file'), async (req, res) => {
	if (!req.file) {
		console.error('No file in upload request');
		return res.status(400).json({ ok: false, error: 'No file uploaded' });
	}
	
	const fileUrl = `/uploads/${req.file.filename}`;
	console.log(`✅ Profile picture uploaded: ${req.file.originalname} -> ${fileUrl}, userId: ${req.user.id}`);
	
	try {
		const updated = await db.updateProfilePicture(req.user.id, fileUrl);
		if (!updated) {
			console.error('updateProfilePicture returned no rows');
			return res.status(500).json({ ok: false, error: 'User not found or update failed' });
		}
		res.json({ ok: true, user: updated });
	} catch (err) {
		console.error('Upload profile picture error:', err);
		res.status(500).json({ ok: false, error: 'Failed to update profile picture: ' + err.message });
	}
});

// Change password
app.post('/api/change-password', verifyToken, async (req, res) => {
	const { currentPassword, newPassword } = req.body || {};
	if (!currentPassword || !newPassword) {
		return res.status(400).json({ ok: false, error: 'currentPassword and newPassword required' });
	}

	if (newPassword.length < 6) {
		return res.status(400).json({ ok: false, error: 'Password must be at least 6 characters' });
	}

	try {
		const user = await db.verifyPassword(req.user.id);
		if (!user) {
			return res.status(404).json({ ok: false, error: 'User not found' });
		}

		// Verify current password
		const isValid = await bcrypt.compare(currentPassword, user.password_hash);
		if (!isValid) {
			return res.status(401).json({ ok: false, error: 'Current password is incorrect' });
		}

		// Hash new password
		const hash = await bcrypt.hash(newPassword, 10);
		await db.updatePassword(req.user.id, hash);

		res.json({ ok: true, message: 'Password changed successfully' });
	} catch (err) {
		console.error('Change password error:', err);
		res.status(500).json({ ok: false, error: 'Failed to change password' });
	}
});

// Get user preferences
app.get('/api/preferences', verifyToken, async (req, res) => {
	try {
		const prefs = await db.getUserPreferences(req.user.id);
		if (!prefs) {
			// Create default preferences if not exists
			const defaults = {
				notifications: true,
				appearance: 'dark',
				language: 'en',
				online_status: true,
				read_receipts: true
			};
			const created = await db.saveUserPreferences(req.user.id, defaults);
			return res.json({ ok: true, preferences: created });
		}
		res.json({ ok: true, preferences: prefs });
	} catch (err) {
		console.error('Get preferences error:', err);
		res.status(500).json({ ok: false, error: 'Failed to fetch preferences' });
	}
});

// Update user preferences
app.put('/api/preferences', verifyToken, async (req, res) => {
	try {
		const updated = await db.saveUserPreferences(req.user.id, req.body);
		res.json({ ok: true, preferences: updated });
	} catch (err) {
		console.error('Update preferences error:', err);
		res.status(500).json({ ok: false, error: 'Failed to update preferences' });
	}
});

// Update single preference
app.patch('/api/preferences/:key', verifyToken, async (req, res) => {
	const { key } = req.params;
	const { value } = req.body;

	const allowedKeys = ['notifications', 'appearance', 'language', 'online_status', 'read_receipts'];
	if (!allowedKeys.includes(key)) {
		return res.status(400).json({ ok: false, error: 'Invalid preference key' });
	}

	try {
		const updated = await db.updatePreference(req.user.id, key, value);
		res.json({ ok: true, preferences: updated });
	} catch (err) {
		console.error('Update preference error:', err);
		res.status(500).json({ ok: false, error: 'Failed to update preference' });
	}
});

// Get conversations for logged-in user
app.get('/api/conversations', verifyToken, async (req, res) => {
	try {
		const userId = req.user.id;
		const convs = await db.getConversations(userId);
		res.json({ ok: true, conversations: convs });
	} catch (e) {
		console.error('Get conversations error:', e);
		res.status(500).json({ ok: false, error: 'Failed to fetch conversations' });
	}
});

// Get messages between logged-in user and another user
app.get('/api/messages', verifyToken, async (req, res) => {
	const withId = parseInt(req.query.with, 10);
	if (!withId) return res.status(400).json({ ok: false, error: 'with query param required' });
	try {
		const userId = req.user.id;
		const msgs = await db.getMessagesBetween(userId, withId, 1000);
		res.json({ ok: true, messages: msgs });
	} catch (e) {
		console.error('Get messages error:', e);
		res.status(500).json({ ok: false, error: 'Failed to fetch messages' });
	}
});

// Serve forgot-password page
app.get('/forgot-password', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'frontend', 'forgot-password.html'));
});

// Serve chat page
app.get('/chat', (req, res) => {
	res.sendFile(path.join(__dirname, '..', 'frontend', 'chat.html'));
});

// Middleware to verify JWT token
function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(' ')[1]; // Bearer <token>

  if (!token) return res.status(401).json({ ok: false, error: 'No token' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ ok: false, error: 'Invalid token' });
		req.user = user;
		// convenience: set userId for older code that expects req.userId
		req.userId = user.id;
    next();
  });
}

// Serve login page at /login (so users can open /login in browser)
app.get('/login', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'frontend', 'login.html'));
});// Real-time chat with Socket.IO
// Map of socket.id -> userId handled via auth event
io.on('connection', (socket) => {
	console.log(`Socket connected: ${socket.id}`);

	// Client should authenticate by sending token after connecting
	socket.on('authenticate', async (token) => {
		try {
			const decoded = jwt.verify(token, JWT_SECRET);
			// Fetch full user data including profile_picture_url
			const user = await db.getUserById(decoded.id);
			socket.user = { id: user.id, username: user.username, email: user.email, profile_picture_url: user.profile_picture_url };
			// join personal room
			socket.join(`user_${decoded.id}`);
			console.log(`Socket ${socket.id} authenticated as user ${decoded.id}`);
		} catch (e) {
			console.log('Socket auth failed:', e);
		}
	});

	// Join a group room for group messaging
	socket.on('joinGroup', (payload) => {
		if (!socket.user) return;
		const { group_id } = payload || {};
		if (!group_id) return;
		socket.join(`group_${group_id}`);
		console.log(`Socket ${socket.id} (user ${socket.user.id}) joined group ${group_id}`);
	});

	// Listen for sending private messages via socket
	socket.on('privateMessage', async (payload) => {
		// payload: { recipient_id, text, file_url }
		if (!socket.user) return;
		const senderId = socket.user.id;
		const { recipient_id, text, file_url } = payload || {};
		if (!text) return;

		// Save to DB
		try {
			const saved = await db.saveMessageTo(senderId, text, recipient_id || null, file_url || null);

			const out = {
				id: saved.id,
				sender_id: senderId,
				recipient_id: recipient_id || null,
				message: text,
				file_url: saved.file_url || null,
				text: text,
				sent_at: saved.sent_at,
				username: socket.user.username,
				profile_picture_url: socket.user.profile_picture_url
			};

			// Emit to sender and recipient rooms
			io.to(`user_${senderId}`).emit('privateMessage', out);
			if (recipient_id) io.to(`user_${recipient_id}`).emit('privateMessage', out);

			// Increment unread count for recipient and emit updated counts
			if (recipient_id && recipient_id !== senderId) {
				try {
					await db.incrementUnreadCount(recipient_id, senderId);
					const counts = await db.getUnreadCounts(recipient_id);
					io.to(`user_${recipient_id}`).emit('unreadUpdated', counts);
				} catch (e) {
					console.error('Error updating unread counts:', e);
				}
			}
		} catch (e) {
			console.error('DB save error:', e);
		}
	});

	// Listen for group messages via socket
	socket.on('groupMessage', async (payload) => {
		// payload: { group_id, text, file_url }
		if (!socket.user) return;
		const senderId = socket.user.id;
		const { group_id, text, file_url } = payload || {};
		if (!text || !group_id) return;

		try {
			const saved = await db.saveGroupMessage(group_id, senderId, text, file_url || null);
			const out = {
				id: saved.id,
				group_id: saved.group_id,
				sender_id: senderId,
				message: text,
				file_url: saved.file_url || null,
				text: text,
				sent_at: saved.sent_at,
				username: socket.user.username,
				profile_picture_url: socket.user.profile_picture_url
			};
			// Emit to all members in the group room
			io.to(`group_${group_id}`).emit('groupMessage', out);
		} catch (e) {
			console.error('Group message save error:', e);
		}
	});

	socket.on('disconnect', () => {
		console.log(`Socket disconnected: ${socket.id}`);
	});
});

// API endpoint: Get unread counts for current user
app.get('/api/unread-counts', verifyToken, async (req, res) => {
	try {
		const counts = await db.getUnreadCounts(req.userId);
		res.json(counts);
	} catch (e) {
		console.error('Error getting unread counts:', e);
		res.status(500).json({ error: 'Failed to get unread counts' });
	}
});

// Create group: { name: string, members: [identifier...] }
app.post('/api/groups', verifyToken, async (req, res) => {
	try {
		const { name, members } = req.body || {};
		console.log('POST /api/groups by user', req.userId, 'body:', req.body);
		if (!name) return res.status(400).json({ ok: false, error: 'name required' });

		// Resolve identifiers (usernames/emails) to ids
		const memberIdentifiers = Array.isArray(members) ? members : (typeof members === 'string' ? members.split(',') : []);
		const resolved = await db.resolveUserIdentifiers(memberIdentifiers.map(s => s.trim()).filter(Boolean));
		console.log('Resolved member identifiers to IDs:', resolved);

		// Ensure owner is included
		if (!resolved.includes(req.userId)) resolved.push(req.userId);

		const group = await db.createGroup(name, req.userId);
		console.log('Group created:', group);
		const added = await db.addGroupMembers(group.id, resolved);
		console.log('addGroupMembers result, attempted:', resolved, 'added:', added);

		res.json({ ok: true, group: { id: group.id, name: group.name, owner_id: group.owner_id, members: added } });
	} catch (e) {
		console.error('Create group error:', e);
		res.status(500).json({ ok: false, error: 'Failed to create group' });
	}
});

// Get group details with members
app.get('/api/groups/:groupId', verifyToken, async (req, res) => {
	try {
		const groupId = parseInt(req.params.groupId);
		const group = await db.getGroup(groupId);
		if (!group) return res.status(404).json({ ok: false, error: 'Group not found' });
		res.json({ ok: true, group });
	} catch (e) {
		console.error('Error getting group:', e);
		res.status(500).json({ ok: false, error: 'Failed to get group' });
	}
});

// Get messages for a group
app.get('/api/groups/:groupId/messages', verifyToken, async (req, res) => {
	try {
		const groupId = parseInt(req.params.groupId);
		const messages = await db.getGroupMessages(groupId);
		res.json({ ok: true, messages });
	} catch (e) {
		console.error('Error getting group messages:', e);
		res.status(500).json({ ok: false, error: 'Failed to get group messages' });
	}
});

// API endpoint: Clear unread count for a specific conversation
app.post('/api/unread-counts/:conversationUserId/clear', verifyToken, async (req, res) => {
	try {
		const conversationUserId = parseInt(req.params.conversationUserId);
		await db.clearUnreadCount(req.userId, conversationUserId);
		res.json({ success: true });
	} catch (e) {
		console.error('Error clearing unread count:', e);
		res.status(500).json({ error: 'Failed to clear unread count' });
	}
});

// Delete message endpoint
app.delete('/api/messages/:messageId', verifyToken, async (req, res) => {
	try {
		console.log('DELETE /api/messages/', req.params.messageId, 'by user', req.userId);
		const messageId = parseInt(req.params.messageId);
		const deleted = await db.deleteMessage(messageId, req.userId);
		if (deleted) {
			// Emit messageDeleted event to all connected clients
			io.emit('messageDeleted', { messageId });
			res.json({ ok: true, messageId });
		} else {
			console.log('Delete not authorized for message', messageId, 'user', req.userId);
			res.status(403).json({ error: 'Not authorized to delete this message' });
		}
	} catch (e) {
		console.error('Error deleting message:', e);
		res.status(500).json({ error: 'Failed to delete message' });
	}
});

// Mark message as deleted for the current user (delete for me)
app.post('/api/messages/:messageId/delete-for-me', verifyToken, async (req, res) => {
	try {
		const messageId = parseInt(req.params.messageId, 10);
		if (!messageId) return res.status(400).json({ ok: false, error: 'Invalid messageId' });
		const userId = req.userId;
		const ok = await db.markMessageDeletedForUser(messageId, userId);
		if (ok) {
			// Respond success; no global emit needed since this only affects the requesting user's view
			res.json({ ok: true, messageId });
		} else {
			// If nothing changed, still return ok
			res.json({ ok: true, messageId });
		}
	} catch (e) {
		console.error('Error marking message deleted for user:', e);
		res.status(500).json({ ok: false, error: 'Failed to delete message for user' });
	}
});

// Add reaction to message
app.post('/api/messages/:messageId/reactions', verifyToken, async (req, res) => {
	try {
		console.log('POST /api/messages/' + req.params.messageId + '/reactions by', req.userId, 'body', req.body);
		const messageId = parseInt(req.params.messageId);
		const { emoji } = req.body;
		if (!emoji) return res.status(400).json({ error: 'emoji required' });
		
		await db.addReaction(messageId, req.userId, emoji);
		const reactions = await db.getMessageReactions(messageId);
		io.emit('reactionsUpdated', { messageId, reactions });
		res.json({ ok: true, reactions });
	} catch (e) {
		console.error('Error adding reaction:', e);
		res.status(500).json({ error: 'Failed to add reaction' });
	}
});

// Remove reaction from message
app.delete('/api/messages/:messageId/reactions/:emoji', verifyToken, async (req, res) => {
	try {
		console.log('DELETE /api/messages/' + req.params.messageId + '/reactions/' + req.params.emoji + ' by', req.userId);
		const messageId = parseInt(req.params.messageId);
		const emoji = decodeURIComponent(req.params.emoji);
		
		const removed = await db.removeReaction(messageId, req.userId, emoji);
		if (removed) {
			const reactions = await db.getMessageReactions(messageId);
			io.emit('reactionsUpdated', { messageId, reactions });
			res.json({ ok: true, reactions });
		} else {
			console.log('Reaction not found for', messageId, 'emoji', emoji, 'user', req.userId);
			res.status(404).json({ error: 'Reaction not found' });
		}
	} catch (e) {
		console.error('Error removing reaction:', e);
		res.status(500).json({ error: 'Failed to remove reaction' });
	}
});

// Get reactions for a message
app.get('/api/messages/:messageId/reactions', async (req, res) => {
	try {
		const messageId = parseInt(req.params.messageId);
		const reactions = await db.getMessageReactions(messageId);
		res.json({ ok: true, reactions });
	} catch (e) {
		console.error('Error fetching reactions:', e);
		res.status(500).json({ error: 'Failed to fetch reactions' });
	}
});

// Start server
const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`✅ Server running on http://localhost:${PORT}`));

// SPA fallback: serve `index.html` for non-API GET requests without
// registering a wildcard route pattern (avoids path-to-regexp '*' errors).
app.use((req, res, next) => {
	// Only handle GET requests (static assets are already served by express.static)
	if (req.method !== 'GET') return next();

	const requestedPath = req.path || req.url;

	// Skip API and socket routes
	if (requestedPath.startsWith('/api') || requestedPath.startsWith('/socket.io')) {
		return next();
	}

	// Check if requested file exists as an HTML file
	const filePath = path.join(__dirname, '..', 'frontend', requestedPath === '/' ? 'index.html' : requestedPath + '.html');
	if (fs.existsSync(filePath)) {
		return res.sendFile(filePath);
	}

	// Default to index.html for root path
	const indexPath = path.join(__dirname, '..', 'frontend', 'index.html');
	res.sendFile(indexPath, (err) => {
		if (err) return next();
	});
});

