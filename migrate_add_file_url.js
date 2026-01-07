require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

async function migrate() {
  try {
    console.log('Using DATABASE_URL:', process.env.DATABASE_URL);
    console.log('Adding file_url column to messages table...');
    await pool.query(`
      ALTER TABLE messages
      ADD COLUMN IF NOT EXISTS file_url VARCHAR(500);
    `);
    console.log('✅ Migration complete: file_url column added');
  } catch (err) {
    console.error('Migration error:', err);
  } finally {
    await pool.end();
  }
}

migrate();
