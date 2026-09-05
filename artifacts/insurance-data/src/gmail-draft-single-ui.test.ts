import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  approvedGmailDraftFeedback,
  gmailDraftSuccessMessages,
  queuedGmailDraftFeedback,
} from './components/gmail-draft-section-helpers';

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), 'utf8');
}

test('single Gmail draft UI keeps approval and controlled queue safeguards wired', async () => {
  const [section, form, detail] = await Promise.all([
    source('./components/gmail-draft-section.tsx'),
    source('./components/records-request-form.tsx'),
    source('./pages/records-request-detail.tsx'),
  ]);

  assert.match(section, /useApproveRecordsRequestGmailDraft/);
  assert.match(section, /useQueueStageOneGmailSends/);
  assert.match(section, /button-approve-gmail-draft/);
  assert.match(section, /request\.status === 'Draft'/);
  assert.match(section, /button-open-queue-gmail-confirmation/);
  assert.match(section, /request\.status === 'Ready to send'/);
  assert.match(section, /confirmed: true/);
  assert.match(section, /does not send immediately/);
  assert.match(section, /text-queue-confirmation-entity/);
  assert.match(section, /text-queue-confirmation-recipient/);
  assert.match(section, /text-queue-confirmation-subject/);
  assert.match(section, /text-queue-confirmation-body/);
  assert.match(section, /confirmation-gmail-queued/);
  assert.match(section, /request\.gmailSentMessageId/);
  assert.match(section, /request\.gmailThreadId/);
  assert.match(section, /queuedGmailDraftFeedback\(\)/);
  assert.match(section, /\{successMessages\.approval && \(/);

  assert.match(form, /hasUnsentGmailDraft/);
  assert.match(form, /hasGmailSentEvidence/);
  assert.match(form, /status !== 'Sent'/);
  assert.match(form, /status !== 'Ready to send'/);
  assert.match(form, /disabled=\{hasUnsentGmailDraft \|\| hasGmailSentEvidence\}/);
  assert.match(detail, /formatPublicEntityLocation\(request\.publicEntity\)/);
});

test('Approve then Queue leaves only the queued success message visible', () => {
  const approved = approvedGmailDraftFeedback();
  assert.deepEqual(
    gmailDraftSuccessMessages({ canSend: true, sent: false }, approved),
    { draft: false, approval: true, sent: false, queued: undefined },
  );

  const sent = queuedGmailDraftFeedback();
  assert.deepEqual(
    gmailDraftSuccessMessages({ canSend: false, sent: true }, sent),
    { draft: false, approval: false, sent: true, queued: true },
  );
});