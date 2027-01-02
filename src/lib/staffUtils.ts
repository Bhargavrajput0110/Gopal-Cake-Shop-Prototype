export function parseCustomPermissions(raw?: string | null): Record<string, boolean> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, boolean>;
    }
  } catch {
    // ignore malformed customPermissions JSON
  }
  return {};
}

export function setCustomPermissionFlag(
  raw: string | null | undefined,
  key: string,
  value: boolean
): string | null {
  const perms = parseCustomPermissions(raw);
  if (value) {
    perms[key] = true;
  } else {
    delete perms[key];
  }
  return Object.keys(perms).length > 0 ? JSON.stringify(perms) : null;
}

export function isHotBakesChefUser(
  user?: {
    role?: string | null;
    name?: string | null;
    phone?: string | null;
    customPermissions?: string | null;
  } | null
): boolean {
  if (!user) return false;
  const normalizedRole = (user.role || '').toUpperCase();
  if (normalizedRole && normalizedRole !== 'CHEF') return false;

  const perms = parseCustomPermissions(user.customPermissions);
  if (perms.chef_hot_bake === true) return true;

  const nameLower = (user.name || '').toLowerCase();
  const phoneStr = String(user.phone || '');
  return (
    phoneStr === '9054090380' ||
    nameLower.includes('santosh') ||
    nameLower.includes('hot bake') ||
    nameLower.includes('hotbake') ||
    nameLower.includes('hot chef') ||
    nameLower.includes('hotchef')
  );
}

/**
 * Returns true if the user is allowed to switch branches & take POS orders for any branch.
 * Controlled by Admin in /admin/users via the "universal_sales" custom permission flag.
 */
export function isUniversalSalesUser(
  user?: {
    role?: string | null;
    customPermissions?: string | null;
  } | null
): boolean {
  if (!user) return false;
  const normalizedRole = (user.role || '').toUpperCase();
  if (normalizedRole === 'ADMIN') return true;
  const perms = parseCustomPermissions(user.customPermissions);
  return perms.universal_sales === true;
}

