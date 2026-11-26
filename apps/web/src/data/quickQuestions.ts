export interface QuickQuestionPreset {
  id: string;
  label: string;
  question: string;
}

export const QUICK_QUESTION_PRESETS: QuickQuestionPreset[] = [
  {
    id: 'ops-checklist',
    label: '1. Ops Checklist (v3 vs v4)',
    question: 'What is the current operations onboarding checklist?',
  },
  {
    id: 'vendor-form',
    label: '2. Vendor Onboarding Form',
    question: 'Which vendor onboarding form should we use?',
  },
  {
    id: 'cleaning-vendor',
    label: '3. Cleaning Vendor Switch',
    question: 'Who did we switch to as our new cleaning vendor?',
  },
  {
    id: 'vendor-z-terms',
    label: '4-6. Vendor Z Payment Terms',
    question: 'What are the payment terms for Vendor Z?',
  },
  {
    id: 'hvac-runbook',
    label: '5. Emergency HVAC Escalation',
    question: 'How do we escalate emergency HVAC chiller failures?',
  },
  {
    id: 'unknown-crypto',
    label: '6. Unknown Policy Check',
    question: 'What is Cedarline policy on cryptocurrency reimbursements?',
  },
];
