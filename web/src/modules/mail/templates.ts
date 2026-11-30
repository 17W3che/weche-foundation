/** Plain-text messages. Each ends with the sign-off. No template ever contains a password. */
export interface Message {
  subject: string;
  text: string;
}

const SIGN_OFF = 'Weche Foundation';

function compose(subject: string, lines: string[]): Message {
  return { subject, text: [...lines, '', SIGN_OFF].join('\n') };
}

export function emailCodeEmail(input: { code: string; purpose?: 'signin' | 'onboarding' }): Message {
  const onboarding = input.purpose === 'onboarding';
  return compose(onboarding ? 'Confirm your email for Weche' : 'Your Weche sign-in code', [
    onboarding
      ? `Your code to confirm this email address is ${input.code}.`
      : `Your Weche Foundation sign-in code is ${input.code}.`,
    '',
    'It works once and expires in 10 minutes.',
    onboarding
      ? 'Nobody from Weche will ever ask you for this code. If you did not ask for it, ignore this email.'
      : 'Nobody from Weche will ever ask you for this code. If you did not try to sign in, ignore this email.',
  ]);
}

export function inviteEmail(input: { inviterName: string; familyLabel: string; link: string; validUntil: string }): Message {
  return compose(`${input.inviterName} invited you to join Weche`, [
    `${input.inviterName} has invited you to join Weche as part of the ${input.familyLabel}.`,
    '',
    'Open this link to get started:',
    input.link,
    '',
    `The link works until ${input.validUntil} and can be used once.`,
    'If you were not expecting this, you can ignore this email.',
  ]);
}

export function resetEmail(input: { link: string }): Message {
  return compose('Reset your Weche password', [
    'Someone asked to reset the password for your Weche account.',
    '',
    'Open this link to choose a new one:',
    input.link,
    '',
    'The link works for 30 minutes and can be used once.',
    'If you did not ask for this, ignore this email. Your password stays as it is.',
  ]);
}

export function resumeEmail(input: { link: string }): Message {
  return compose('Carry on joining Weche', [
    'You saved your Weche request to finish later.',
    '',
    'Open this link to carry on where you stopped:',
    input.link,
    '',
    'The link works for 14 days and can be used once.',
  ]);
}

export function membershipQuestionEmail(input: { link: string }): Message {
  return compose('The Weche committee has a question for you', [
    'The committee has a question about your membership request.',
    '',
    'Open this link to read it and reply:',
    input.link,
  ]);
}

export function membershipDecisionEmail(input: { approved: boolean; link: string }): Message {
  return input.approved
    ? compose('Welcome to Weche', [
        'The committee has approved your membership request. Welcome.',
        '',
        'Sign in here:',
        input.link,
      ])
    : compose('About your Weche membership request', [
        'The committee has looked at your membership request and has not approved it.',
        '',
        'You can read more here:',
        input.link,
      ]);
}
