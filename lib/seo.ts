import type { Metadata } from 'next';

/** Canonical origin (including the GitHub Pages base path) for absolute link-preview URLs. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://isha-11.github.io/spot-demo').replace(/\/+$/, '');

export const SITE_NAME = 'Spot';

export const OG_IMAGE = {
  url: '/og.png',
  width: 1200,
  height: 630,
  alt: 'Spot: Right customer. Wrong page. A dog who audits ad accounts and shows his evidence.',
} as const;

type PageSocial = {
  title: string;
  description: string;
  /** Route path relative to the site root, e.g. '/stories' or '/t/northwind'. */
  path?: string;
};

/** Title, description, Open Graph and Twitter card fields for one public page. */
export function socialMetadata({ title, description, path = '/' }: PageSocial): Metadata {
  return {
    title,
    description,
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title,
      description,
      url: path,
      images: [{ ...OG_IMAGE }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [OG_IMAGE.url],
    },
  };
}
