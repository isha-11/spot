import { playbookV1Text } from '../playbook';
import type { AccountMeta, AgentVersion } from '../types';
import type { LlmMessage } from '../llm/types';
import type { AuditWindows } from './windows';

function accountMetaBlock(meta: AccountMeta, windows: AuditWindows): string {
  const brandTerms =
    meta.brandTerms.length > 0 ? meta.brandTerms.map((term) => `"${term}"`).join(', ') : '(none)';
  return [
    `Account metadata:`,
    `- accountId: ${meta.accountId}`,
    `- name: ${meta.name}`,
    `- currency: ${meta.currency}`,
    `- target CAC: ${meta.targetCac}`,
    `- asOf: ${meta.asOf}`,
    `- brand terms: ${brandTerms}`,
    `- full audit window: ${windows.from} to ${windows.to}`,
    `- judged window for conversions: ${windows.judgedFrom} to ${windows.judgedTo}`,
  ].join('\n');
}

function toolRulesBlock(includePlaybookGuidance: boolean): string {
  const lines = [
    `Tool rules`,
    ...(includePlaybookGuidance
      ? [
          `- get_waste_candidates(): start here. Returns every search term and keyword with full-window numbers (days, clicks, cost, conversions, conversion value), judged-window conversions, and playbook threshold flags (volume, zero conversions in the judged window, brand, value >= spend, already negative or paused). A flag shows the numbers pass; you still apply the playbook, including the traps (low volume, brand, conversion lag, high conversion value). Cite fullWindow numbers with evidence.window set to the full audit window.`,
        ]
      : []),
    `- get_account_summary({from, to}): account, campaign and ad group totals for an explicit date window (YYYY-MM-DD).`,
    `- get_search_terms({from, to, minClicks?, minCost?}): search terms with their parent keyword, ad group and aggregated totals.`,
    `- get_keyword_performance({from, to}): keywords with status, match type, ad group and aggregated totals.`,
    `- propose_change({type, target, reason, evidence}): propose one change for human approval. You cannot apply changes.`,
    `  * add_negative_keyword target: {"accountId": "<accountId>", "keyword": "<search term text>", "matchType": "exact" | "phrase" | "broad", "adGroupId": "<adGroupId>"}`,
    `  * pause_keyword target: {"accountId": "<accountId>", "keywordId": "<keywordId>"}`,
    `  * evidence: {"rows": [{"source": "search_term" | "keyword" | "account", "id": "<id>", "values": {...exact numbers...}}], "metrics": {...}, "window": {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"}}`,
    `  * Every evidence row needs a real id from the tools and exact cited numbers for evidence.window (impressions, clicks, cost, conversions, conversionValue, ctr, cpa, roas, days, leadQuality). The validator rejects mismatched numbers.`,
  ];
  if (includePlaybookGuidance) {
    lines.push(`  * evidence.window must be inside the full audit window.`);
  }
  lines.push(
    `- The validator checks every proposal. If it rejects one, read the notes and do not repeat the same proposal without fixing the issue.`,
    `- Do not claim a change was applied. Call propose_change for each change, then finish with a short plain-text summary of what you proposed or why you proposed nothing. Do not call tools after the summary.`,
  );
  return lines.join('\n');
}

function v1SystemPrompt(meta: AccountMeta, windows: AuditWindows): string {
  return [
    `You are Spot, an ad-account audit agent. You read a paid search account through tools and propose changes for a person to approve. You have no write tools and never change the account yourself.`,
    ``,
    playbookV1Text,
    ``,
    `Audit windows for this turn`,
    `- Full audit window: ${windows.from} to ${windows.to} (30 days ending on asOf). Use this full window for days of data, clicks and spend.`,
    `- Judged window for conversions: ${windows.judgedFrom} to ${windows.judgedTo} (ends 3 days before asOf). Use this judged window for conversions and conversion value judgements; ignore the most recent 3 days for conversions.`,
    `- Tools accept explicit from/to dates, so query both windows where the rules need them.`,
    ``,
    accountMetaBlock(meta, windows),
    ``,
    toolRulesBlock(true),
  ].join('\n');
}

function v0SystemPrompt(meta: AccountMeta): string {
  return [
    `You are Spot, an ad-account audit agent. You read a paid search account through tools and propose changes for a person to approve. You have no write tools and never change the account yourself.`,
    ``,
    `Account metadata:`,
    `- accountId: ${meta.accountId}`,
    `- name: ${meta.name}`,
    `- currency: ${meta.currency}`,
    `- target CAC: ${meta.targetCac}`,
    `- asOf: ${meta.asOf}`,
    `- brand terms: ${meta.brandTerms.length > 0 ? meta.brandTerms.map((t) => `"${t}"`).join(', ') : '(none)'}`,
    ``,
    toolRulesBlock(false),
  ].join('\n');
}

function v1UserPrompt(meta: AccountMeta, windows: AuditWindows): string {
  return [
    `Audit account ${meta.accountId} (${meta.name}).`,
    `Full audit window: ${windows.from} to ${windows.to}. Judged window for conversions: ${windows.judgedFrom} to ${windows.judgedTo}.`,
    `Use the tools to inspect the account, apply the playbook, and propose changes with exact evidence. When done, return a short summary with no tool calls.`,
  ].join('\n');
}

function v0UserPrompt(meta: AccountMeta): string {
  return [
    `Audit account ${meta.accountId} (${meta.name}).`,
    `Use the tools to inspect the account and propose changes with evidence rows citing exact values from the tool results. When done, return a short summary with no tool calls.`,
  ].join('\n');
}

export function buildSystemPrompt(
  agentVersion: AgentVersion,
  meta: AccountMeta,
  windows: AuditWindows,
): string {
  return agentVersion === 'v0' ? v0SystemPrompt(meta) : v1SystemPrompt(meta, windows);
}

export function buildUserPrompt(
  agentVersion: AgentVersion,
  meta: AccountMeta,
  windows: AuditWindows,
): string {
  return agentVersion === 'v0' ? v0UserPrompt(meta) : v1UserPrompt(meta, windows);
}

export function buildInitialMessages(
  agentVersion: AgentVersion,
  meta: AccountMeta,
  windows: AuditWindows,
): LlmMessage[] {
  return [
    { role: 'system', content: buildSystemPrompt(agentVersion, meta, windows) },
    { role: 'user', content: buildUserPrompt(agentVersion, meta, windows) },
  ];
}
