import { PLAYBOOK_V1_THRESHOLDS } from '../playbook';
import { addDays } from '../scenarios';

export type AuditWindows = {
  asOf: string;
  /** Full audit window: 30 days ending on asOf. */
  from: string;
  to: string;
  /** Judged window for conversions: from through asOf - 3 days. */
  judgedFrom: string;
  judgedTo: string;
};

export function computeAuditWindows(asOf: string): AuditWindows {
  const thresholds = PLAYBOOK_V1_THRESHOLDS;
  const auditDays = thresholds.auditWindowDays;
  const lagDays = thresholds.judgedWindowEndsDaysBeforeAsOf ?? thresholds.conversionLagDays;
  return {
    asOf,
    from: addDays(asOf, -(auditDays - 1)),
    to: asOf,
    judgedFrom: addDays(asOf, -(auditDays - 1)),
    judgedTo: addDays(asOf, -lagDays),
  };
}

export function formatWindow(from: string, to: string): string {
  return `${from} to ${to}`;
}
