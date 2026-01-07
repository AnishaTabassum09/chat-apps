require('dotenv').config();
const { pool } = require('./db');

async function migrate() {
  try {
    console.log('Starting migration: add user preferences...');

    // Create preferences table if it doesn't exist
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_preferences (
        id SERIAL PRIMARY KEY,
        user_id INT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        notifications BOOLEAN DEFAULT true,
        appearance VARCHAR(20) DEFAULT 'dark',
        language VARCHAR(10) DEFAULT 'en',
        online_status BOOLEAN DEFAULT true,
        read_receipts BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      )
    `);

    console.log('✅ Migration complete: user_preferences table created/verified');
    process.exit(0);
  } catch (err) {
    console.error('Migration error:', err);
    process.exit(1);
  }
}

migrate();
