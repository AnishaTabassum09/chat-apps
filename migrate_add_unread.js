require('dotenv').config();
const { pool } = require('./db');

async function migrate() {
  try {
    console.log('Starting migration: add unread_messages table...');

    // Create unread_messages table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS unread_messages (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        conversation_user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        unread_count INT DEFAULT 0,
        updated_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, conversation_user_id)
      )
    `);

    console.log('✅ Migration complete: unread_messages table created/verified');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err);
    process.exit(1);
  }
}

migrate();
