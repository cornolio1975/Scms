import { randomBytes } from 'node:crypto';

export function generateTemporaryMemberNumber(branchId: string): string {
  const code = randomBytes(7).toString('base64url').slice(0, 9);
  return `TMP-${code}-${branchId}`;
}
