require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({ connectionString: (process.env.DATABASE_URL || '').trim() });

async function run() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS message_deletions (
      message_id bigint NOT NULL,
      user_id bigint NOT NULL,
      deleted_at timestamptz NOT NULL DEFAULT NOW(),
      PRIMARY KEY (message_id, user_id),
      CONSTRAINT fk_message FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      CONSTRAINT fk_userdel FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  console.log('✅ Migration complete: message_deletions table created/verified');
  await pool.end();
}

if (require.main === module) {
  run().catch(err => { console.error(err); process.exit(1); });
}

module.exports = run;
