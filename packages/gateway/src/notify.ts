import { formatDuration, truncate } from '@proctor/core';
import type { CallSummary } from './api-types.js';
import { logger } from './log.js';

const log = logger('notify');

/**
 * Posts a held call to a Slack incoming webhook so the person who decides doesn't have to be
 * watching the dashboard. Failures are logged and never block the call: the approval still
 * waits in the dashboard and times out to a rejection if nobody answers.
 */
export async function notifySlackApproval(webhookUrl: string, call: CallSummary, dashboardUrl: string, timeoutMs: number): Promise<void> {
  const link = `${dashboardUrl}/approvals?call=${encodeURIComponent(call.id)}`;
  const body = {
    text: `${call.agentName} wants to run ${call.toolKey}. Decide within ${formatDuration(timeoutMs)}: ${link}`,
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${call.agentName}* wants to run \`${call.toolKey}\`\n>${truncate(call.argsPreview || '(no arguments)', 280)}\nHeld by rule \`${call.ruleId ?? 'default'}\`. It is rejected automatically in ${formatDuration(timeoutMs)}.`,
        },
      },
      {
        type: 'actions',
        elements: [{ type: 'button', text: { type: 'plain_text', text: 'Review in Proctor' }, url: link, style: 'primary' }],
      },
    ],
  };
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) log.warn('Slack webhook rejected the approval notice', { status: res.status });
  } catch (err) {
    log.warn('Could not reach the Slack webhook', { error: (err as Error).message });
  }
}
