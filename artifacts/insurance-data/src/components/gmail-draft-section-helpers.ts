type GmailDraftFeedbackState = {
  confirmation: 'created' | 'updated' | null;
  queued?: boolean;
  approved: boolean;
};

export function approvedGmailDraftFeedback(): GmailDraftFeedbackState {
  return { confirmation: null, approved: true };
}

export function queuedGmailDraftFeedback(): GmailDraftFeedbackState {
  return { confirmation: null, approved: false, queued: true };
}

export function gmailDraftSuccessMessages(
  requestState: { canSend: boolean; sent: boolean },
  feedback: GmailDraftFeedbackState,
) {
  return {
    draft: Boolean(feedback.confirmation) && !requestState.sent,
    approval: feedback.approved && requestState.canSend,
    sent: requestState.sent,
    queued: feedback.queued,
  };
}