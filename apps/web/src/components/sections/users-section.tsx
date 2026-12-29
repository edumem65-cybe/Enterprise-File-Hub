'use client';

import { useState } from 'react';
import { UsersAdmin, type Actor } from '@/components/users-admin';
import { IssuedPasswordDialog, type IssuedPassword } from '@/components/issued-password-dialog';

// "Users" section of the unified dashboard. The full administration (create, edit quota, enable or disable,
// reset password, change manager, sessions, groups, custom roles, CSV import) lives in UsersAdmin, which the server
// scopes by role. This wrapper only shows the one-time temporary password dialog that UsersAdmin reports.

export function UsersSection({ actor }: { actor: Actor }) {
  const [issued, setIssued] = useState<IssuedPassword | null>(null);
  return (
    <>
      <UsersAdmin actor={actor} onIssued={setIssued} />
      {issued && <IssuedPasswordDialog data={issued} onClose={() => setIssued(null)} />}
    </>
  );
}
