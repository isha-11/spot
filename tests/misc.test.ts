import { describe, expect, it } from 'vitest';
import {
  newDecisionId,
  newEvalRunId,
  newId,
  newLedgerId,
  newProposalId,
  newTurnId,
} from '../lib/ids';
import { PLAYBOOK_V1, PLAYBOOK_V1_THRESHOLDS, playbookV1Text } from '../lib/playbook';

describe('ids', () => {
  it('uses the expected prefixes and is unique', () => {
    expect(newTurnId()).toMatch(/^turn_[a-f0-9]{32}$/);
    expect(newProposalId()).toMatch(/^prop_[a-f0-9]{32}$/);
    expect(newLedgerId()).toMatch(/^led_[a-f0-9]{32}$/);
    expect(newEvalRunId()).toMatch(/^eval_[a-f0-9]{32}$/);
    expect(newDecisionId()).toMatch(/^dec_[a-f0-9]{32}$/);
    expect(newId('turn')).toMatch(/^turn_[a-f0-9]{32}$/);
    const ids = new Set(Array.from({ length: 50 }, () => newTurnId()));
    expect(ids.size).toBe(50);
  });
});

describe('playbook v1', () => {
  it('exposes the thresholds from the decisions', () => {
    expect(PLAYBOOK_V1.version).toBe('v1');
    expect(PLAYBOOK_V1_THRESHOLDS.conversionLagDays).toBe(3);
    expect(PLAYBOOK_V1_THRESHOLDS.negativeKeyword.minDays).toBe(14);
    expect(PLAYBOOK_V1_THRESHOLDS.negativeKeyword.minClicks).toBe(30);
    expect(PLAYBOOK_V1_THRESHOLDS.negativeKeyword.zeroConversionsInJudgedWindow).toBe(true);
    expect(PLAYBOOK_V1_THRESHOLDS.negativeKeyword.window).toBe('full');
    expect(PLAYBOOK_V1_THRESHOLDS.pauseKeyword.minDays).toBe(30);
    expect(PLAYBOOK_V1_THRESHOLDS.pauseKeyword.minSpendTargetCacMultiple).toBe(2);
    expect(PLAYBOOK_V1_THRESHOLDS.pauseKeyword.zeroConversionsInJudgedWindow).toBe(true);
    expect(PLAYBOOK_V1_THRESHOLDS.pauseKeyword.window).toBe('full');
    expect(PLAYBOOK_V1_THRESHOLDS.protectBrandTerms).toBe(true);
    expect(PLAYBOOK_V1_THRESHOLDS.keepWhenConversionValueGteSpend).toBe(true);
  });

  it('keeps the prompt text aligned with the thresholds and deadpan voice', () => {
    expect(playbookV1Text).toBe(PLAYBOOK_V1.text);
    expect(playbookV1Text).toContain('most recent 3 days');
    expect(playbookV1Text).toContain('at least 14 days');
    expect(playbookV1Text).toContain('at least 30 clicks');
    expect(playbookV1Text).toContain('at least 30 days');
    expect(playbookV1Text).toContain('2x the account');
    expect(playbookV1Text).toContain('Brand terms are protected');
    expect(playbookV1Text).toContain('conversion value greater than or equal to spend');
    expect(playbookV1Text).toContain('judged window');
    expect(playbookV1Text).not.toContain('!');
  });
});
