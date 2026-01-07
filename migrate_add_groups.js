require('dotenv').config();
const { Pool } = require('pg');

const pool = new Pool({ connectionString: (process.env.DATABASE_URL || '').trim() });

async function run() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS groups (
      id bigserial PRIMARY KEY,
      name text NOT NULL,
      owner_id bigint NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id bigint NOT NULL,
      user_id bigint NOT NULL,
      joined_at timestamptz NOT NULL DEFAULT NOW(),
      PRIMARY KEY (group_id, user_id),
      CONSTRAINT fk_group FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE,
      CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS group_messages (
      id bigserial PRIMARY KEY,
      group_id bigint NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      sender_id bigint REFERENCES users(id) ON DELETE SET NULL,
      message text,
      file_url text,
      sent_at timestamptz NOT NULL DEFAULT NOW()
    );
  `);
  console.log('✅ Migration complete: groups, group_members, group_messages created/verified');
  await pool.end();
}

if (require.main === module) {
  run().catch(err => { console.error(err); process.exit(1); });
}

module.exports = run;
