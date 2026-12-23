import { useEffect, useState } from 'react';

import { authenticatedFetch } from '../../utils/api';
import { useAuth } from '../auth';

/** Kdo je přihlášený: jméno z týmu (s diakritikou), jinak přihlašovací jméno. */

const cache = new Map<string, string>();

export function useMe(): { name: string; username: string } {
  const { user } = useAuth();
  const username = user?.username || '';
  const [name, setName] = useState(() => cache.get(username) || '');

  useEffect(() => {
    if (!username) return undefined;
    let alive = true;
    const known = cache.get(username);
    if (known) {
      setName(known);
      return undefined;
    }
    authenticatedFetch('/api/auth/user')
      .then(async (res) => (res.ok ? ((await res.json()) as { person?: { displayName?: string } | null }) : null))
      .then((body) => {
        const found = body?.person?.displayName;
        if (!found) return;
        cache.set(username, found);
        if (alive) setName(found);
      })
      .catch(() => { /* zůstane přihlašovací jméno */ });
    return () => { alive = false; };
  }, [username]);

  return { name: name || (username ? username.charAt(0).toUpperCase() + username.slice(1) : 'Beyond'), username };
}
