/**
 * Runs DayFlow's server-side admin CLI (`server/src/admin/cli.ts`, compiled to
 * `dist/admin/cli.js`) inside QA's own API container — the same way a real operator would run it
 * on the production host via `npm run admin -- <command>`. Used to test account
 * suspend/enable/reset-password/delete-user, none of which have an HTTP route at all by design
 * (see docs/ADMIN_OPERATIONS_ROADMAP.md's "Zero-Attack-Surface" Phase 1).
 */
import { spawnSync } from 'node:child_process';

// The CLI prints its safety warnings and error messages via `console.error` (stderr) and its
// success/info messages via `console.log` (stdout) — merge both so callers can match against
// either without caring which stream a given line landed on.
export function runAdminCli(args: string[]): string {
  const result = spawnSync('docker', ['exec', 'dayflow-qa-api', 'node', 'dist/admin/cli.js', ...args], {
    encoding: 'utf8',
  });
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}
