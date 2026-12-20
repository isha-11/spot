import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { socialMetadata } from '../lib/seo';
import { storyForTurnId } from '../app/stories/stories';

describe('link preview metadata', () => {
  it('gives every page the full Open Graph and Twitter card fields', () => {
    const meta = socialMetadata({ title: 'Demo stories · Spot', description: 'Pick a business.', path: '/stories' });
    expect(meta.title).toBe('Demo stories · Spot');
    expect(meta.description).toBe('Pick a business.');
    expect(meta.openGraph).toMatchObject({
      type: 'website',
      siteName: 'Spot',
      title: 'Demo stories · Spot',
      description: 'Pick a business.',
      url: '/stories',
      images: [{ url: '/og.png', width: 1200, height: 630 }],
    });
    expect(meta.twitter).toMatchObject({
      card: 'summary_large_image',
      title: 'Demo stories · Spot',
      description: 'Pick a business.',
      images: ['/og.png'],
    });
  });

  it('maps prepared turns, including follow-up variants, to their story', () => {
    expect(storyForTurnId('northwind')?.name).toBe('Northwind Coffee');
    expect(storyForTurnId('northwind-yes')?.name).toBe('Northwind Coffee');
    expect(storyForTurnId('northwind-no')?.name).toBe('Northwind Coffee');
    expect(storyForTurnId('northpeak')?.name).toBe('Northpeak Bags');
    expect(storyForTurnId('coolbreeze')?.name).toBe('CoolBreeze HVAC');
    expect(storyForTurnId('unknown-turn')).toBeUndefined();
  });

  it('ships a 1200x630 og.png under 300KB', () => {
    const png = readFileSync('public/og.png');
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    expect(statSync('public/og.png').size).toBeLessThan(300 * 1024);
  });
});
