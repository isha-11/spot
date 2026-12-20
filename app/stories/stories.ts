export type StoryId = 'northwind' | 'northpeak' | 'coolbreeze';

/**
 * The one comparison that explains a story. Only ids and prose live here: every number,
 * verdict, ad and page on screen is read from the story's turn data.
 * - pair: two searches that look alike to a word rule and deserve different verdicts.
 * - page: one search that fits the business but reaches the wrong page.
 */
export type Contrast =
  | { kind: 'pair'; ids: readonly [string, string]; mark: string; angle: string }
  | { kind: 'page'; id: string; angle: string };

export type Story = {
  id: StoryId;
  businessId: string;
  name: string;
  trade: string;
  hook: string;
  short: string;
  searches: string;
  lesson: string;
  cta: string;
  contrast: Contrast;
};

export const STORIES: readonly Story[] = [
  {
    id: 'northwind',
    businessId: 'northwind_coffee',
    name: 'Northwind Coffee',
    trade: 'Espresso machines for cafes',
    hook: 'Someone searching for a free espresso machine is not the cafe owner who wants free installation.',
    short: 'Free machine or free installation?',
    searches: '9 searches',
    lesson: 'Two searches share the word “free” and mean different things: a free machine, and free installation of a machine you sell.',
    cta: 'Open the Northwind audit',
    contrast: {
      kind: 'pair',
      ids: ['q_free_espresso_machine_home', 'q_commercial_machine_free_installation'],
      mark: 'free',
      angle: 'Both contain “free”. A rule that blocks the word would also stop the search that brings in the leads.',
    },
  },
  {
    id: 'northpeak',
    businessId: 'northpeak_bags',
    name: 'Northpeak Bags',
    trade: 'Protective sleeves for tablets',
    hook: 'The shop stopped selling laptop sleeves, but tablet sleeves still sell.',
    short: 'Laptop or tablet sleeve?',
    searches: '2 searches',
    lesson: 'One search asks for a product the shop no longer carries. The other asks for one it does. Spot reads the business facts to tell them apart.',
    cta: 'Open the Northpeak audit',
    contrast: {
      kind: 'pair',
      ids: ['q_13_inch_laptop_sleeve', 'q_10_inch_tablet_sleeve'],
      mark: 'sleeve',
      angle: 'Both ask for a sleeve. A rule that blocks the word would also stop the tablet sleeves that still sell.',
    },
  },
  {
    id: 'coolbreeze',
    businessId: 'coolbreeze_hvac',
    name: 'CoolBreeze HVAC',
    trade: 'Home cooling repair and installs',
    hook: 'Someone searches for urgent AC repair, clicks a generic residential AC services ad and lands on a replacement financing page.',
    short: 'Urgent repair search, financing page',
    searches: '2 searches',
    lesson: 'The search fits what the business does. The page it reaches may not, and blocking the search would hide that.',
    cta: 'Open the CoolBreeze audit',
    contrast: {
      kind: 'page',
      id: 'q_emergency_ac_repair_tonight',
      angle: 'A word rule can only block this search or leave it alone. Neither one fixes where the ad sends it.',
    },
  },
];

export const DEFAULT_STORY: StoryId = 'northwind';

export function storyByBusiness(businessId: string): Story | undefined {
  return STORIES.find((s) => s.businessId === businessId);
}

/** Maps a prepared turn id (including the northwind-yes/no follow-ups) to its story. */
export function storyForTurnId(turnId: string): Story | undefined {
  const base = turnId.replace(/-(yes|no)$/, '');
  return STORIES.find((s) => s.id === turnId || s.id === base);
}
