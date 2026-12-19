export type StoryId = 'northwind' | 'northpeak' | 'coolbreeze';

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
    lesson: 'Two searches share the word “free” and mean different things. One is worth blocking. The other is your best customer.',
    cta: 'Open the Northwind audit',
  },
  {
    id: 'northpeak',
    businessId: 'northpeak_bags',
    name: 'Northpeak Bags',
    trade: 'Backpacks and carry gear',
    hook: 'The shop stopped selling laptop sleeves, but tablet sleeves still sell.',
    short: 'Laptop sleeves gone, tablet sleeves not',
    searches: '2 searches',
    lesson: 'One search is for a product that is gone. A near match is still a sale. Spot should tell them apart.',
    cta: 'Open the Northpeak audit',
  },
  {
    id: 'coolbreeze',
    businessId: 'coolbreeze_hvac',
    name: 'CoolBreeze HVAC',
    trade: 'Home cooling repair and installs',
    hook: 'Someone with a broken AC clicks an urgent repair ad and lands on a replacement financing page.',
    short: 'Urgent repair click, financing page',
    searches: '2 searches',
    lesson: 'The search is right for the business. The page is the problem, and blocking the search would hide that.',
    cta: 'Open the CoolBreeze audit',
  },
];

export const DEFAULT_STORY: StoryId = 'northwind';

export function storyByBusiness(businessId: string): Story | undefined {
  return STORIES.find((s) => s.businessId === businessId);
}
