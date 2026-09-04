import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), 'utf8');
}

test('single Gmail draft UI keeps approval and immediate-send safeguards wired', async () => {
  const [section, form] = await Promise.all([
    source('./components/gmail-draft-section.tsx'),
    source('./components/records-request-form.tsx'),
  ]);

  assert.match(section, /useApproveRecordsRequestGmailDraft/);
  assert.match(section, /useSendRecordsRequestGmailDraft/);
  assert.match(section, /button-approve-gmail-draft/);
  assert.match(section, /request\.status === 'Draft'/);
  assert.match(section, /button-open-send-gmail-confirmation/);
  assert.match(section, /request\.status === 'Ready to send'/);
  assert.match(section, /data: \{ confirmed: true \}/);
  assert.match(section, /This sends the email immediately and cannot be undone\./);
  assert.match(section, /text-send-confirmation-entity/);
  assert.match(section, /text-send-confirmation-recipient/);
  assert.match(section, /text-send-confirmation-subject/);
  assert.match(section, /text-send-confirmation-body/);
  assert.match(section, /confirmation-gmail-sent/);
  assert.match(section, /request\.gmailSentMessageId/);
  assert.match(section, /request\.gmailThreadId/);
  assert.match(
    section,
    /Gmail may have sent this email\. Check Gmail Sent before trying again\./,
  );

  assert.match(form, /hasUnsentGmailDraft/);
  assert.match(form, /status !== 'Sent'/);
  assert.match(form, /status !== 'Ready to send'/);
  assert.match(form, /disabled=\{hasUnsentGmailDraft\}/);
});