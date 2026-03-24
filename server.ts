import express from "express";
import axios from "axios";
import Parser from "rss-parser";
import path from "path";
import { createServer as createViteServer } from "vite";

const parser = new Parser();

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API: Get Top 200 Podcasts
  app.get("/api/top200", async (req, res) => {
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept': 'application/json'
    };

    try {
      // Use the v1 RSS feed as the primary source (more stable)
      const response = await axios.get("https://itunes.apple.com/us/rss/toppodcasts/limit=200/json", { 
        headers,
        timeout: 10000 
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
          timeout: 10000 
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
    const { id } = req.params;
    try {
      // 1. Get iTunes Details
      const itunesResponse = await axios.get(`https://itunes.apple.com/lookup?id=${id}`);
      const details = itunesResponse.data.results[0];
      
      if (!details) {
        return res.status(404).json({ error: "Podcast not found in iTunes" });
      }

      const rssUrl = details.feedUrl;
      const itunesTrackCount = details.trackCount || 0;

      // 2. Parse RSS Feed
      let rssEpisodes: any[] = [];
      let rssCount = 0;
      let audioFileCount = 0;

      if (rssUrl) {
        try {
          const feed = await parser.parseURL(rssUrl);
          rssEpisodes = feed.items.map(item => ({
            title: item.title,
            audioUrl: item.enclosure?.url,
            pubDate: item.pubDate
          }));
          rssCount = rssEpisodes.length;
          audioFileCount = rssEpisodes.filter(ep => ep.audioUrl).length;
        } catch (rssError) {
          console.error(`Error parsing RSS for ${id}:`, rssError);
        }
      }

      const coveragePercentage = itunesTrackCount > 0 ? (audioFileCount / itunesTrackCount) * 100 : 0;

      res.json({
        id,
        name: details.collectionName,
        artist: details.artistName,
        itunesTrackCount,
        rssCount,
        audioFileCount,
        coveragePercentage: parseFloat(coveragePercentage.toFixed(2)),
        rssUrl,
        episodes: rssEpisodes.slice(0, 10) // Return first 10 for preview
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
