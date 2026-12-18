import type { LlmTool } from './types';

const dateString = {
  type: 'string',
  description: 'Date in YYYY-MM-DD format.',
};

const targetSchema = {
  type: 'object',
  description:
    'For add_negative_keyword: {accountId, keyword, matchType, adGroupId?}. For pause_keyword: {accountId, keywordId}.',
  properties: {
    accountId: { type: 'string', description: 'Account id being audited.' },
    adGroupId: { type: 'string', description: 'Ad group id (for negative keywords).' },
    keywordId: { type: 'string', description: 'Keyword id (for pause_keyword).' },
    keyword: { type: 'string', description: 'Keyword or search term text.' },
    matchType: { type: 'string', enum: ['exact', 'phrase', 'broad'] },
  },
  required: ['accountId'],
  additionalProperties: false,
};

const evidenceSchema = {
  type: 'object',
  properties: {
    rows: {
      type: 'array',
      minItems: 1,
      description:
        'Rows from the tools with exact cited values. Use the real ids returned by the tools.',
      items: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['search_term', 'keyword', 'account'] },
          id: { type: 'string', description: 'searchTermId, keywordId, or accountId.' },
          values: {
            type: 'object',
            description:
              'Exact numbers from the tool for evidence.window: impressions, clicks, cost, conversions, conversionValue, ctr, cpa, roas, days, leadQuality.',
            additionalProperties: { type: ['number', 'string', 'null'] },
          },
        },
        required: ['source', 'id', 'values'],
        additionalProperties: false,
      },
    },
    metrics: {
      type: 'object',
      description: 'Summary numbers for the proposal. Known metric keys are re-checked.',
      additionalProperties: { type: ['number', 'string'] },
    },
    window: {
      type: 'object',
      description: 'The exact date window the evidence numbers cover (inside the audit window).',
      properties: {
        from: dateString,
        to: dateString,
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  required: ['rows', 'metrics', 'window'],
  additionalProperties: false,
};

export const AGENT_TOOLS: LlmTool[] = [
  {
    name: 'get_account_summary',
    description:
      'Read account, campaign and ad group performance totals for an explicit date window (from/to, YYYY-MM-DD).',
    parameters: {
      type: 'object',
      properties: {
        from: dateString,
        to: dateString,
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_search_terms',
    description:
      'Read search terms with their parent keyword and aggregated metrics for an explicit date window. Optional minClicks and minCost filters.',
    parameters: {
      type: 'object',
      properties: {
        from: dateString,
        to: dateString,
        minClicks: { type: 'number', description: 'Only rows with at least this many clicks.' },
        minCost: { type: 'number', description: 'Only rows with at least this much cost.' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_keyword_performance',
    description:
      'Read keywords with status, match type, ad group and aggregated metrics for an explicit date window.',
    parameters: {
      type: 'object',
      properties: {
        from: dateString,
        to: dateString,
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_change',
    description:
      'Propose one change for human approval. Spot never applies changes itself. Every proposal needs a reason and evidence citing exact rows and numbers from the tools.',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['add_negative_keyword', 'pause_keyword'] },
        target: targetSchema,
        reason: { type: 'string', description: 'Plain-language reason grounded in the evidence.' },
        evidence: evidenceSchema,
      },
      required: ['type', 'target', 'reason', 'evidence'],
      additionalProperties: false,
    },
  },
];

export const AGENT_TOOL_NAMES = AGENT_TOOLS.map((tool) => tool.name);

export const WASTE_CANDIDATES_TOOL: LlmTool = {
  name: 'get_waste_candidates',
  description:
    'Playbook v1 precomputed stats. Returns every search term and keyword with full-window numbers (days, clicks, cost, conversions, conversion value), judged-window conversions, and threshold flags (volume, zero conversions in judged window, brand, value >= spend, already negative or paused). Takes no arguments; windows come from the account asOf date.',
  parameters: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
};

/** v0 keeps the raw tools only; v1 adds the precomputed waste tool. */
export function agentToolsFor(version: string | null | undefined): LlmTool[] {
  return version === 'v0' ? AGENT_TOOLS : [...AGENT_TOOLS, WASTE_CANDIDATES_TOOL];
}

export function agentToolNamesFor(version: string | null | undefined): string[] {
  return agentToolsFor(version).map((tool) => tool.name);
}

export function toOpenAiTools(tools: LlmTool[]): Array<{
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}> {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export function toAnthropicTools(tools: LlmTool[]): Array<{
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}> {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters,
  }));
}
