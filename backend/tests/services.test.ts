import { describe, expect, it } from 'vitest';
import { getScoreBand } from '../src/services/ai.service.js';
import { scheduleToCron } from '../src/services/automation.service.js';
import { getEmailRateLimitReason, interpolateTemplate, sanitizeEmailHtml } from '../src/services/gmail.service.js';
import { assertPublicHttpUrl } from '../src/utils/safe-fetch.js';

describe('AI Scoring, Automation Scheduling & Email Interpolation', () => {
  it('maps AI scores to the correct quality bands', () => {
    expect(getScoreBand(95)).toBe('Excellent Match');
    expect(getScoreBand(80)).toBe('High Potential');
    expect(getScoreBand(65)).toBe('Medium Potential');
    expect(getScoreBand(45)).toBe('Low Potential');
    expect(getScoreBand(20)).toBe('Weak Match');
  });

  it('maps automation schedules to valid cron expressions', () => {
    expect(scheduleToCron('DAILY')).toBe('0 6 * * *');
    expect(scheduleToCron('WEEKLY')).toBe('0 6 * * 1');
    expect(scheduleToCron('MONTHLY')).toBe('0 6 1 * *');
    expect(scheduleToCron('MANUAL')).toBeNull();
  });

  it('enforces configured hourly and rolling 24-hour email limits without sending mail', () => {
    expect(getEmailRateLimitReason(0, 0)).toBeNull();
    expect(getEmailRateLimitReason(15, 0)).toBe('HOURLY');
    expect(getEmailRateLimitReason(14, 50)).toBe('DAILY');
    expect(getEmailRateLimitReason(15, 50)).toBe('HOURLY');
  });

  it('interpolates email template variables safely', () => {
    const rendered = interpolateTemplate('Hello {{contactPerson}} at {{companyName}} in {{country}}', {
      contactPerson: 'Elena',
      companyName: 'Nordic Foods',
      country: 'Germany',
    });
    expect(rendered).toBe('Hello Elena at Nordic Foods in Germany');
  });

  it('escapes interpolated email values and removes unsafe markup and links', () => {
    const rendered = sanitizeEmailHtml('<p>Hello {{name}}</p><script>alert(1)</script><a href="javascript:alert(1)">bad link</a>', {
      name: '<img src=x onerror=alert(1)>',
    });
    expect(rendered).toContain('&lt;img');
    expect(rendered).not.toContain('<script');
    expect(rendered).not.toContain('javascript:');
  });

  it.each(['http://127.0.0.1', 'http://10.1.2.3', 'http://169.254.169.254', 'http://[::1]'])('rejects non-public URL %s', async (url) => {
    await expect(assertPublicHttpUrl(url)).rejects.toThrow();
  });
});
