export const DEVELOPERS_PATH = "/developers";

/**
 * May search engines list /developers? Matt decides (decision 019). To open
 * it, set this to true and remove the `Disallow: /developers` lines from
 * public/robots.txt; page.test.tsx fails if the two disagree.
 */
export const DEVELOPERS_INDEXABLE: boolean = false;
