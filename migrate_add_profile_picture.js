require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL
});

async function migrate() {
  try {
    console.log('Adding profile_picture_url column to users table...');
    
    await pool.query(`
      ALTER TABLE users
      ADD COLUMN IF NOT EXISTS profile_picture_url VARCHAR(500)
    `);
    
    console.log('✅ Migration successful: profile_picture_url column added');
    process.exit(0);
  } catch (err) {
    console.error('❌ Migration failed:', err);
    process.exit(1);
  }
}

migrate();
