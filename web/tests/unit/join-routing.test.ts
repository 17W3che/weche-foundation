import { describe, expect, it } from 'vitest';
import { joinPathFor, type Membership } from '@/modules/identity/membership';

/**
 * /join sends a signed-in applicant to joinPathFor(request). The target page must accept that same applicant,
 * otherwise it redirects back to /join and the browser loops. Pages and what they accept (requireApplicant):
 */
const ACCEPTS: Record<string, readonly Membership[]> = {
  '/join/family': ['draft'],
  '/join/household': ['draft'], // Task 9
  '/join/preferences': ['draft'], // Task 9
  '/join/review': ['draft'], // Task 10
  '/join/waiting': ['submitted', 'question', 'rejected'],
};

describe('joinPathFor', () => {
  it('never sends a signed-in applicant back to /join, to step 1 or 2, or to a page that refuses them', () => {
    for (const status of ['draft', 'submitted', 'question', 'rejected'] as const) {
      for (const currentStep of [1, 2, 3, 4, 5]) {
        for (const preferencesSaved of [false, true]) {
          const path = joinPathFor({ status, currentStep, preferencesSaved });
          expect(['/join', '/join/account', '/join/email']).not.toContain(path);
          expect(ACCEPTS[path], `${status} step ${currentStep} -> ${path}`).toContain(status);
        }
      }
    }
  });

  it('sends a draft to its first unfinished step from 3 on', () => {
    expect(joinPathFor({ status: 'draft', currentStep: 2 })).toBe('/join/family');
    expect(joinPathFor({ status: 'draft', currentStep: 3 })).toBe('/join/family');
    expect(joinPathFor({ status: 'draft', currentStep: 4 })).toBe('/join/household');
    expect(joinPathFor({ status: 'draft', currentStep: 5 })).toBe('/join/preferences');
    expect(joinPathFor({ status: 'draft', currentStep: 5, preferencesSaved: false })).toBe('/join/preferences');
  });

  it('sends a draft whose preferences are saved to the review, and everyone with the committee to the waiting page', () => {
    expect(joinPathFor({ status: 'draft', currentStep: 5, preferencesSaved: true })).toBe('/join/review');
    for (const status of ['submitted', 'question', 'rejected'] as const) expect(joinPathFor({ status, currentStep: 5 })).toBe('/join/waiting');
  });
});
