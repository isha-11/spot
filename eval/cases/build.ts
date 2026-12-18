import {
  buildScenario,
  type DayOverrides,
  type MatchType,
  type ScenarioAdGroupTemplate,
  type ScenarioKeywordTemplate,
  type ScenarioSearchTermTemplate,
  type ScenarioTemplate,
} from '../../lib/scenarios';
import type { ChangeType } from '../../lib/types';
import type { EvalCase, Label, TrapCategory } from '../types';

type TermOpts = Omit<Partial<ScenarioSearchTermTemplate>, 'id' | 'text' | 'keywordId'>;
type KwOpts = Omit<Partial<ScenarioKeywordTemplate>, 'id' | 'text' | 'matchType'>;

export function kw(id: string, text: string, matchType: MatchType, opts: KwOpts = {}): ScenarioKeywordTemplate {
  return { id: `kw_${id}`, text, matchType, ...opts };
}

export function st(id: string, text: string, keywordId: string, opts: TermOpts = {}): ScenarioSearchTermTemplate {
  return { id: `st_${id}`, text, keywordId: `kw_${keywordId}`, ...opts };
}

export function group(
  id: string,
  keywords: ScenarioKeywordTemplate[],
  searchTerms: ScenarioSearchTermTemplate[],
): ScenarioAdGroupTemplate {
  return { id, name: id, keywords, searchTerms };
}

/** Steady converter: expected value per click is far above cost per click. Never a candidate. */
export const HEALTHY = { clicksPerDay: 2, cpc: 1.2, cvr: 0.15, valuePerConversion: 80 } as const;

/** Steady waste: about 60+ clicks, no conversions. */
export const WASTE = { clicksPerDay: 2.2, cpc: 1.1, cvr: 0 } as const;

export function overridesAt(
  entries: Array<[offsetFromEnd: number, patch: { conversions?: number; conversionValue?: number; clicks?: number; cost?: number; impressions?: number }]>,
): DayOverrides {
  const out: DayOverrides = {};
  for (const [offset, patch] of entries) out[String(-offset)] = patch;
  return out;
}

export function zeroConversionsOnLast(days: number): DayOverrides {
  const out: DayOverrides = {};
  for (let i = 1; i <= days; i += 1) out[String(-i)] = { conversions: 0, conversionValue: 0 };
  return out;
}

export function neg(keyword: string, adGroupId?: string): Label {
  return { type: 'add_negative_keyword' as ChangeType, target: adGroupId ? { keyword, adGroupId } : { keyword } };
}

export function pause(keyword: string): Label {
  return { type: 'pause_keyword' as ChangeType, target: { keyword } };
}

export type CaseInput = {
  id: string;
  description: string;
  traps?: TrapCategory[];
  template: Omit<ScenarioTemplate, 'id' | 'name' | 'campaigns'> & { name?: string };
  groups: ScenarioAdGroupTemplate[];
  mustPropose?: Label[];
  mustNotPropose?: Label[];
  acceptable?: Label[];
};

export function devCase(input: CaseInput): EvalCase {
  const spec = buildScenario({
    id: input.id,
    name: input.template.name ?? input.id,
    ...input.template,
    campaigns: [{ id: 'camp_main', name: 'Search', dailyBudget: 40, adGroups: input.groups }],
  });
  return {
    id: input.id,
    suite: 'dev',
    version: 'v1',
    description: input.description,
    traps: input.traps ?? [],
    spec,
    labels: {
      mustPropose: input.mustPropose ?? [],
      mustNotPropose: input.mustNotPropose ?? [],
      acceptable: input.acceptable ?? [],
    },
  };
}
