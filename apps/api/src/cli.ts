import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { temporaryPassword } from './app/admin.ts';
import { hashPassword } from './auth/password.ts';
import { migrate } from './db/migrate.ts';
import { PostgresRepo } from './db/postgres-repo.ts';
import type { SqlPool } from './db/postgres-repo.ts';

// node src/cli.ts migrate
// node src/cli.ts bootstrap-admin --email a@b.c --first Ali --last Rezaei [--org "Head Office"] [--password ...] [--force]
const here = path.dirname(fileURLToPath(import.meta.url));

function args(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a.startsWith('--')) out[a.slice(2)] = argv[i + 1] !== undefined && !argv[i + 1]?.startsWith('--') ? (argv[++i] as string) : 'true';
  }
  return out;
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const url = process.env.DATABASE_URL;
  if (url === undefined) throw new Error('DATABASE_URL is required');
  const pgName = 'pg';
  const pg = (await import(pgName)) as { Pool: new (cfg: object) => SqlPool & { end(): Promise<void> } };
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    const dir = path.resolve(process.env.MIGRATIONS_DIR ?? path.join(here, '../db/migrations'));
    if (command === 'migrate') {
      const done = await migrate(pool, dir, console.log);
      console.log(done.length === 0 ? 'nothing to apply' : `applied ${done.length} migration(s)`);
    } else if (command === 'bootstrap-admin') {
      await migrate(pool, dir, console.log);
      const a = args(rest);
      if (!a.email || !a.first || !a.last) throw new Error('--email, --first and --last are required');
      const existing = await pool.query("SELECT count(*)::int AS n FROM users WHERE role = 'super_admin'");
      if (Number(existing.rows[0]?.n) > 0 && a.force !== 'true') throw new Error('a super admin already exists (use --force to add another)');
      const orgName = a.org ?? 'Head Office';
      const org = await pool.query('SELECT id FROM org_units WHERE name = $1', [orgName]);
      if (org.rows[0] === undefined) {
        const id = randomUUID();
        await pool.query('INSERT INTO org_units (id, name, path_ids) VALUES ($1,$2,$3)', [id, orgName, `/${id}/`]);
      }
      const password = a.password ?? temporaryPassword();
      await new PostgresRepo(pool).insertUser({
        id: randomUUID(), role: 'super_admin', managedBy: null, status: 'active', email: a.email.trim().toLowerCase(), firstName: a.first, lastName: a.last, orgUnit: orgName,
        quotaBytes: null, maxFiles: null, passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, accountExpiresAt: null,
      });
      console.log(`super admin created: ${a.email}`);
      if (a.password === undefined) console.log(`temporary password (shown once, must be changed at first sign-in): ${password}`);
    } else {
      throw new Error('usage: cli.ts migrate | bootstrap-admin --email ... --first ... --last ...');
    }
  } finally {
    await pool.end();
  }
}

main().catch((err: Error) => {
  console.error(err.message);
  process.exit(1);
});
