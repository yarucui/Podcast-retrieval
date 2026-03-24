import express from "express";
import axios from "axios";
import Parser from "rss-parser";
import path from "path";
import { createServer as createViteServer } from "vite";

const parser = new Parser();

// Helper: Search rss.com for a podcast feed
async function searchRssCom(query: string) {
  try {
    const searchUrl = `https://rss.com/search/?q=${encodeURIComponent(query)}`;
    const response = await axios.get(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
      },
      timeout: 8000
    });

    // Find the first podcast slug
    const slugMatch = response.data.match(/href="\/podcasts\/([^/"]+)\/"/);
    if (slugMatch) {
      const slug = slugMatch[1];
      const podcastPageUrl = `https://rss.com/podcasts/${slug}/`;
      
      const pageResponse = await axios.get(podcastPageUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        },
        timeout: 8000
      });

      // Try to find the RSS feed URL in the page
      // Pattern 1: Direct feed.xml link
      let rssMatch = pageResponse.data.match(/href="(https:\/\/[^"]+feed\.xml)"/);
      if (!rssMatch) {
        // Pattern 2: Simplecast or other common patterns found on the page
        rssMatch = pageResponse.data.match(/https:\/\/feeds\.simplecast\.com\/[^"]+/);
      }
      if (!rssMatch) {
        // Pattern 3: General XML pattern
        rssMatch = pageResponse.data.match(/https:\/\/[^"]+\.xml/);
      }

      return rssMatch ? (Array.isArray(rssMatch) ? rssMatch[0] : rssMatch) : null;
    }
    return null;
  } catch (error) {
    console.warn(`RSS.com search failed for "${query}":`, error instanceof Error ? error.message : error);
    return null;
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API: Get Top 200 Podcasts
  app.get("/api/top200", async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'application/json'
    };

    try {
      // Use the v1 RSS feed as the primary source (more stable)
      const response = await axios.get("https://itunes.apple.com/us/rss/toppodcasts/limit=200/json", { 
        headers,
        timeout: 10000,
        responseType: 'json',
        responseEncoding: 'utf8'
      });
      
      if (response.data?.feed?.entry) {
        // Map v1 structure to a clean format for the frontend
        const results = response.data.feed.entry.map((entry: any) => ({
          id: entry.id.attributes['im:id'],
          name: entry['im:name'].label,
          artistName: entry['im:artist'].label,
          artworkUrl100: entry['im:image'][entry['im:image'].length - 1].label
        }));
        return res.json(results);
      }
      throw new Error("Invalid v1 response structure");
    } catch (error: any) {
      console.warn(`Apple v1 API failed (Error: ${error.message}). Attempting fallback to v2 API...`);
      
      try {
        // Fallback to the newer v2 API
        const fallbackResponse = await axios.get("https://rss.applemarketingtools.com/api/v2/us/podcasts/top/200/podcasts.json", { 
          headers: {
            ...headers,
            'Origin': 'https://rss.applemarketingtools.com',
            'Referer': 'https://rss.applemarketingtools.com/'
          },
          timeout: 10000,
          responseType: 'json',
          responseEncoding: 'utf8'
        });
        
        if (fallbackResponse.data?.feed?.results) {
          return res.json(fallbackResponse.data.feed.results);
        }
        res.status(502).json({ error: "All Apple API endpoints returned invalid data" });
      } catch (fallbackError: any) {
        console.error("All Apple API endpoints failed:", fallbackError.message);
        res.status(500).json({ 
          error: "Failed to fetch top 200 podcasts from all available Apple sources",
          details: fallbackError.message 
        });
      }
    }
  });

  // API: Process a single podcast
  app.get("/api/process/:id", async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const { id } = req.params;
    try {
      // 1. Get iTunes Details
      const itunesResponse = await axios.get(`https://itunes.apple.com/lookup?id=${id}`, {
        responseType: 'json',
        responseEncoding: 'utf8'
      });
      const details = itunesResponse.data.results[0];
      
      if (!details) {
        return res.status(404).json({ error: "Podcast not found in iTunes" });
      }

      const appleRssUrl = details.feedUrl;
      const itunesTrackCount = details.trackCount || 0;

      // 2. Parse Apple RSS Feed
      let appleRssCount = 0;
      let appleAudioCount = 0;

      if (appleRssUrl) {
        try {
          const feed = await parser.parseURL(appleRssUrl);
          appleRssCount = feed.items.length;
          appleAudioCount = feed.items.filter(item => item.enclosure?.url).length;
        } catch (rssError) {
          console.error(`Error parsing Apple RSS for ${id}:`, rssError);
        }
      }

      // 3. Search and Parse RSS.com Feed
      let rssComUrl = await searchRssCom(details.collectionName);
      let rssComCount = 0;
      let rssComAudioCount = 0;

      if (rssComUrl) {
        try {
          const feed = await parser.parseURL(rssComUrl);
          rssComCount = feed.items.length;
          rssComAudioCount = feed.items.filter(item => item.enclosure?.url).length;
        } catch (rssError) {
          console.error(`Error parsing RSS.com feed for ${id}:`, rssError);
        }
      }

      const appleCoverage = itunesTrackCount > 0 ? (appleAudioCount / itunesTrackCount) * 100 : 0;
      const rssComCoverage = itunesTrackCount > 0 ? (rssComAudioCount / itunesTrackCount) * 100 : 0;

      res.json({
        id,
        name: details.collectionName,
        artist: details.artistName,
        itunesTrackCount,
        // Apple Feed Data
        rssCount: appleRssCount,
        audioFileCount: appleAudioCount,
        coveragePercentage: parseFloat(appleCoverage.toFixed(2)),
        rssUrl: appleRssUrl,
        // RSS.com Data
        rssComUrl: rssComUrl || "Not Found",
        rssComCount,
        rssComAudioCount,
        rssComCoverage: parseFloat(rssComCoverage.toFixed(2))
      });
    } catch (error) {
      console.error(`Error processing podcast ${id}:`, error);
      res.status(500).json({ error: "Failed to process podcast" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
