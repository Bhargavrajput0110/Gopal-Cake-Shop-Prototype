export const HOT_BAKE_GROUPS = [
  'All',
  'Breads',
  'Biscuits',
  'Bun',
  'Pizza',
  'Puff',
  'Khari & Toast',
  'Rolls & Snacks',
] as const;

export type HotBakeGroup = (typeof HOT_BAKE_GROUPS)[number];

export function getHotBakeGroup(name: string, description?: string | null): Exclude<HotBakeGroup, 'All'> {
  const n = (name || '').toLowerCase();
  const d = (description || '').toLowerCase();

  if (n.includes('pizza')) return 'Pizza';
  if (n.includes('puff')) return 'Puff';
  if (n.includes('biscuit') || n.includes('nankhatai') || n.includes('cookie')) return 'Biscuits';
  if (n.includes('khari') || n.includes('toast') || n.includes('makhaniya')) return 'Khari & Toast';
  if (n.includes('bun') || n.includes('pav') || n.includes('muffin')) return 'Bun';
  if (
    n.includes('bread') ||
    n.includes('panini') ||
    n.includes('loaf') ||
    n.includes('kulcha') ||
    n.includes('soupstick') ||
    n.includes('pita')
  ) {
    return 'Breads';
  }
  if (
    n.includes('roll') ||
    n.includes('lavash') ||
    n.includes('vol') ||
    n.includes('falafel') ||
    n.includes('bruschetta') ||
    n.includes('frankie') ||
    n.includes('nachos') ||
    n.includes('paratha') ||
    n.includes('bakery point')
  ) {
    return 'Rolls & Snacks';
  }

  if (d.includes('pizza')) return 'Pizza';
  if (d.includes('puff')) return 'Puff';
  if (d.includes('biscuit')) return 'Biscuits';
  if (d.includes('khari') || d.includes('toast')) return 'Khari & Toast';
  if (d.includes('bun')) return 'Bun';
  if (d.includes('bread')) return 'Breads';
  return 'Rolls & Snacks';
}

export function getHotBakeIcon(name: string): string {
  const group = getHotBakeGroup(name);
  switch (group) {
    case 'Pizza':
      return '🍕';
    case 'Biscuits':
      return '🍪';
    case 'Breads':
      return '🥖';
    case 'Bun':
      return '🍔';
    case 'Khari & Toast':
      return '🥨';
    case 'Rolls & Snacks':
      return '🌯';
    case 'Puff':
    default:
      return '🥐';
  }
}

