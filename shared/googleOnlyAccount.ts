/**
 * Simulates a GOOGLE-OAUTH-ONLY account — one with no password_hash at all — which cannot be
 * produced through the public API in this test environment without a real Google credential.
 * Used only for the "does account deletion's no-password confirmation path work?" class of check
 * (commit 33fea05's self-service account deletion, Section 1.9 of docs/API_DOCUMENTATION.md).
 *
 * The same deliberate exception as shared/legacyAccount.ts: writes straight into QA's OWN
 * throwaway Postgres container (never a dev/shared database). The JWT is signed with
 * shared/jwt.ts's signQaJwt rather than reimplementing the server's own signing — it uses the
 * same JWT_SECRET QA's stack is configured with, so the token is indistinguishable from one
 * `/auth/google` would have issued. Kept in one clearly named helper so the exception is easy to
 * find and audit.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { signQaJwt } from './jwt.js';

export interface GoogleOnlyUser {
  id: string;
  email: string;
  token: string;
}

export function createGoogleOnlyUser(): GoogleOnlyUser {
  const email = `qa-google-only-${randomUUID()}@dayflow-qa.test`;
  const googleId = `qa-fake-google-id-${randomUUID()}`;

  const insertOut = execFileSync(
    'docker',
    [
      'exec', 'dayflow-qa-postgres', 'psql', '-U', 'dayflow_qa', '-d', 'dayflow_qa', '-t', '-c',
      `INSERT INTO users (id, email, display_name, google_id, token_version) VALUES (gen_random_uuid(), '${email}', 'Google Only', '${googleId}', 1) RETURNING id;`,
    ],
    { encoding: 'utf8' },
  );
  // psql -t still prints the "INSERT 0 1" command tag after the returned row — take only the
  // first non-empty line, not the whole trimmed blob.
  const id = insertOut.split('\n').map((l) => l.trim()).find((l) => l.length > 0) ?? '';
  const token = signQaJwt({ userId: id, email, tokenVersion: 1 });

  return { id, email, token };
}
