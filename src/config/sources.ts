/**
 * Candidate anime news feeds.
 *
 * IMPORTANT: these are *candidates*, not trusted endpoints. They are taken from the
 * publishers' own feed pages / public feed directories, but feed URLs change over time.
 * `scripts/seed-sources.ts` (and `/sources add`) fetch and parse each feed and only
 * enable it if it returns valid items. Anything that fails stays disabled in the DB.
 * Add, disable or edit sources at runtime with the `/sources` command - no code change needed.
 */
export interface CandidateSource {
  name: string;
  url: string;
  siteUrl: string;
  notes?: string;
}

export const CANDIDATE_SOURCES: readonly CandidateSource[] = [
  {
    name: "Anime News Network",
    url: "https://www.animenewsnetwork.com/all/rss.xml?ann-edition=us",
    siteUrl: "https://www.animenewsnetwork.com",
    notes: "Official ANN news feed (see https://www.animenewsnetwork.com/newsfeed)",
  },
  {
    name: "MyAnimeList News",
    url: "https://myanimelist.net/rss/news.xml",
    siteUrl: "https://myanimelist.net/news",
  },
  {
    name: "Crunchyroll News",
    url: "https://feeds.feedburner.com/crunchyroll/rss",
    siteUrl: "https://www.crunchyroll.com/news",
    notes: "Legacy Crunchyroll feed; may include non-news items (AI relevance filter handles this)",
  },
  {
    name: "Anime UK News",
    url: "https://animeuknews.net/feed/",
    siteUrl: "https://animeuknews.net",
  },
  {
    name: "Tokyo Otaku Mode News",
    url: "https://otakumode.com/news/feed",
    siteUrl: "https://otakumode.com/news",
    notes: "Broader otaku culture; non-anime items are rejected by AI",
  },
];
