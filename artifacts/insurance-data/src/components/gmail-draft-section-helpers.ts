type GmailDraftFeedbackState = {
  confirmation: 'created' | 'updated' | null;
  approved: boolean;
};

export function approvedGmailDraftFeedback(): GmailDraftFeedbackState {
  return { confirmation: null, approved: true };
}

export function sentGmailDraftFeedback(): GmailDraftFeedbackState {
  return { confirmation: null, approved: false };
}

export function gmailDraftSuccessMessages(
  requestState: { canSend: boolean; sent: boolean },
  feedback: GmailDraftFeedbackState,
) {
  return {
    draft: Boolean(feedback.confirmation) && !requestState.sent,
    approval: feedback.approved && requestState.canSend,
    sent: requestState.sent,
  };
}