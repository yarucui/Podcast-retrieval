import { useState, useEffect, useRef } from 'react';
import { 
  Play, 
  Pause, 
  Download, 
  CheckCircle2, 
  AlertCircle, 
  Loader2, 
  FileJson, 
  ExternalLink,
  Search,
  Database,
  Terminal,
  BarChart3
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface Podcast {
  id: string;
  name: string;
  artistName: string;
  artworkUrl100: string;
}

interface ProcessedPodcast {
  id: string;
  name: string;
  artist: string;
  itunesTrackCount: number;
  // Apple Feed
  rssCount: number;
  audioFileCount: number;
  coveragePercentage: number;
  rssUrl: string;
  comparison: 'More' | 'Less' | 'Equal' | '—';
  // RSS.com Feed
  rssComUrl: string;
  rssComCount: number;
  rssComAudioCount: number;
  rssComCoverage: number;
  
  status: 'pending' | 'processing' | 'completed' | 'error';
  error?: string;
}

export default function App() {
  const [podcasts, setPodcasts] = useState<Podcast[]>([]);
  const [processedData, setProcessedData] = useState<Record<string, ProcessedPodcast>>({});
  const [isRunning, setIsRunning] = useState(false);
  const isRunningRef = useRef(false);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [logs, setLogs] = useState<string[]>([]);
  const logEndRef = useRef<HTMLDivElement>(null);

  // Sync ref with state for use in async loops
  useEffect(() => {
    isRunningRef.current = isRunning;
  }, [isRunning]);

  useEffect(() => {
    fetchTop200();
  }, []);

  useEffect(() => {
    if (logEndRef.current) {
      logEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs]);

  const fetchTop200 = async () => {
    addLog("Initializing pipeline: Fetching Top 200 Podcasts from Apple...");
    try {
      const response = await fetch('/api/top200');
      const data = await response.json();
      
      if (response.ok && Array.isArray(data)) {
        setPodcasts(data);
        addLog(`Successfully loaded ${data.length} podcasts into queue.`);
      } else {
        const errorMsg = data.error || "Unknown error";
        addLog(`ERROR: Failed to fetch Top 200 list - ${errorMsg}`);
        setPodcasts([]); // Ensure it's an array
      }
    } catch (error) {
      addLog("ERROR: Failed to fetch Top 200 list.");
      setPodcasts([]);
    }
  };

  const addLog = (msg: string) => {
    setLogs(prev => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
  };

  const processNext = async (index: number) => {
    if (index >= podcasts.length || !isRunningRef.current) {
      if (index >= podcasts.length && isRunningRef.current) {
        setIsRunning(false);
        addLog("PIPELINE COMPLETE: All channels processed.");
      }
      return;
    }

    const podcast = podcasts[index];
    setCurrentIndex(index);
    addLog(`Processing [${index + 1}/200]: ${podcast.name}`);

    setProcessedData(prev => ({
      ...prev,
      [podcast.id]: { 
        id: podcast.id, 
        name: podcast.name, 
        artist: podcast.artistName,
        status: 'processing',
        itunesTrackCount: 0,
        rssCount: 0,
        audioFileCount: 0,
        coveragePercentage: 0,
        rssUrl: '',
        comparison: '—',
        rssComUrl: 'Searching...',
        rssComCount: 0,
        rssComAudioCount: 0,
        rssComCoverage: 0
      }
    }));

    try {
      const response = await fetch(`/api/process/${podcast.id}`);
      const result = await response.json();
      
      if (response.ok) {
        let comparison: 'More' | 'Less' | 'Equal' = 'Equal';
        if (result.rssCount > result.itunesTrackCount) comparison = 'More';
        else if (result.rssCount < result.itunesTrackCount) comparison = 'Less';

        setProcessedData(prev => ({
          ...prev,
          [podcast.id]: { ...result, comparison, status: 'completed' }
        }));
        addLog(`SUCCESS: ${podcast.name} - Apple RSS(${result.rssCount}), RSS.com(${result.rssComCount})`);
      } else {
        throw new Error(result.error || "Unknown error");
      }
    } catch (error: any) {
      setProcessedData(prev => ({
        ...prev,
        [podcast.id]: { ...prev[podcast.id], status: 'error', error: error.message }
      }));
      addLog(`FAILED: ${podcast.name} - ${error.message}`);
    }

    // Small delay to prevent rate limiting and allow UI to breathe
    setTimeout(() => processNext(index + 1), 500);
  };

  const togglePipeline = () => {
    if (isRunning) {
      setIsRunning(false);
      isRunningRef.current = false;
      addLog("Pipeline paused by user.");
    } else {
      if (podcasts.length === 0) {
        addLog("ERROR: No podcasts loaded. Please wait for the initial fetch to complete.");
        return;
      }
      setIsRunning(true);
      isRunningRef.current = true;
      addLog("Pipeline started.");
      // Use a timeout to ensure we don't block the UI thread
      setTimeout(() => {
        processNext(currentIndex === -1 ? 0 : currentIndex);
      }, 0);
    }
  };

  const exportData = (format: 'json' | 'csv') => {
    const data = (Object.values(processedData) as ProcessedPodcast[]).filter(d => d.status === 'completed');
    
    if (format === 'json') {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `podcast_pipeline_export_${new Date().toISOString().split('T')[0]}.json`;
      a.click();
    } else {
      const headers = [
        'ID', 'Name', 'Artist', 'iTunes Count', 
        'Apple RSS Count', 'Apple Audio Files', 'Apple Coverage %', 'Apple Comparison', 'Apple RSS URL',
        'RSS.com URL', 'RSS.com Count', 'RSS.com Audio Count', 'RSS.com Coverage %'
      ];
      const rows = data.map(d => [
        d.id,
        `"${d.name.replace(/"/g, '""')}"`,
        `"${d.artist.replace(/"/g, '""')}"`,
        d.itunesTrackCount,
        d.rssCount,
        d.audioFileCount,
        d.coveragePercentage,
        d.comparison,
        d.rssUrl,
        d.rssComUrl,
        d.rssComCount,
        d.rssComAudioCount,
        d.rssComCoverage
      ]);
      
      const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `podcast_pipeline_export_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
    }
  };

  const stats = {
    total: podcasts.length,
    processed: (Object.values(processedData) as ProcessedPodcast[]).filter(d => d.status === 'completed').length,
    errors: (Object.values(processedData) as ProcessedPodcast[]).filter(d => d.status === 'error').length,
    avgCoverage: (Object.values(processedData) as ProcessedPodcast[])
      .filter(d => d.status === 'completed')
      .reduce((acc, curr) => acc + curr.coveragePercentage, 0) / 
      ((Object.values(processedData) as ProcessedPodcast[]).filter(d => d.status === 'completed').length || 1)
  };

  return (
    <div className="min-h-screen bg-[#E4E3E0] text-[#141414] font-sans selection:bg-[#141414] selection:text-[#E4E3E0]">
      {/* Header / Control Bar */}
      <header className="border-b border-[#141414] p-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-serif italic tracking-tight uppercase">Podcast Data Pipeline</h1>
          <p className="text-xs opacity-50 font-mono uppercase tracking-widest mt-1">Apple iTunes vs RSS Feed Comparison Engine</p>
        </div>
        
        <div className="flex gap-3">
          <button 
            onClick={togglePipeline}
            className={cn(
              "flex items-center gap-2 px-6 py-2 border border-[#141414] text-xs font-mono uppercase tracking-widest transition-all",
              isRunning ? "bg-[#141414] text-[#E4E3E0]" : "hover:bg-[#141414] hover:text-[#E4E3E0]"
            )}
          >
            {isRunning ? <Pause size={14} /> : <Play size={14} />}
            {isRunning ? "Pause Pipeline" : "Run Pipeline"}
          </button>
          
          <button 
            onClick={() => exportData('json')}
            disabled={stats.processed === 0}
            className="flex items-center gap-2 px-6 py-2 border border-[#141414] text-xs font-mono uppercase tracking-widest hover:bg-[#141414] hover:text-[#E4E3E0] disabled:opacity-30 disabled:cursor-not-allowed transition-all"
          >
            <FileJson size={14} />
            JSON
          </button>

          <button 
            onClick={() => exportData('csv')}
            disabled={stats.processed === 0}
            className="flex items-center gap-2 px-6 py-2 border border-[#141414] text-xs font-mono uppercase tracking-widest hover:bg-[#141414] hover:text-[#E4E3E0] disabled:opacity-30 disabled:cursor-not-allowed transition-all"
          >
            <Database size={14} />
            CSV
          </button>
        </div>
      </header>

      <main className="grid grid-cols-1 lg:grid-cols-12 min-h-[calc(100vh-100px)]">
        {/* Left Column: Stats & Logs */}
        <div className="lg:col-span-4 border-r border-[#141414] flex flex-col">
          {/* Stats Grid */}
          <div className="grid grid-cols-2 border-b border-[#141414]">
            <div className="p-6 border-r border-[#141414]">
              <span className="text-[10px] font-serif italic opacity-50 uppercase tracking-widest block mb-2">Processed</span>
              <span className="text-3xl font-mono">{stats.processed}<span className="text-sm opacity-30">/{stats.total}</span></span>
            </div>
            <div className="p-6">
              <span className="text-[10px] font-serif italic opacity-50 uppercase tracking-widest block mb-2">Avg Coverage</span>
              <span className="text-3xl font-mono">{stats.avgCoverage.toFixed(1)}%</span>
            </div>
          </div>

          {/* Terminal Logs */}
          <div className="flex-1 flex flex-col bg-[#1A1A1A] text-[#E4E3E0] p-4 font-mono text-[11px] overflow-hidden">
            <div className="flex items-center gap-2 mb-4 opacity-50 uppercase tracking-widest border-b border-[#E4E3E0]/10 pb-2">
              <Terminal size={12} />
              <span>Pipeline Console Output</span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 custom-scrollbar">
              {logs.map((log, i) => (
                <div key={i} className={cn(
                  "opacity-80 hover:opacity-100 transition-opacity",
                  log.includes("ERROR") && "text-red-400",
                  log.includes("SUCCESS") && "text-green-400"
                )}>
                  {log}
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>

        {/* Right Column: Data Grid */}
        <div className="lg:col-span-8 flex flex-col overflow-hidden">
          {/* Grid Header */}
          <div className="grid grid-cols-[40px_1.5fr_0.8fr_0.8fr_0.8fr_0.8fr_0.8fr_0.8fr_0.8fr_1fr] p-4 border-b border-[#141414] bg-[#D9D8D5] text-[10px] font-serif italic uppercase tracking-widest opacity-50">
            <span>#</span>
            <span>Podcast Channel</span>
            <span>iTunes</span>
            <span>Apple RSS</span>
            <span>Apple Audio</span>
            <span>Apple Cov</span>
            <span>Compare</span>
            <span>RSS.com RSS</span>
            <span>RSS.com Audio</span>
            <span>RSS.com Cov</span>
          </div>

          {/* Grid Body */}
          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {podcasts.map((podcast, index) => {
              const data = processedData[podcast.id];
              return (
                <div 
                  key={podcast.id} 
                  className={cn(
                    "grid grid-cols-[40px_1.5fr_0.8fr_0.8fr_0.8fr_0.8fr_0.8fr_0.8fr_0.8fr_1fr] p-4 border-b border-[#141414]/10 items-center transition-all group",
                    currentIndex === index && "bg-[#141414] text-[#E4E3E0]",
                    data?.status === 'completed' && "hover:bg-[#141414] hover:text-[#E4E3E0] cursor-pointer"
                  )}
                >
                  <span className="font-mono text-[11px] opacity-40">{index + 1}</span>
                  <div className="flex flex-col overflow-hidden pr-4">
                    <span className="text-xs font-medium truncate">{podcast.name}</span>
                    <span className="text-[10px] opacity-50 truncate uppercase tracking-tight">{podcast.artistName}</span>
                  </div>
                  
                  <div className="font-mono text-xs">
                    {data?.status === 'completed' ? data.itunesTrackCount : "—"}
                  </div>
                  
                  <div className="font-mono text-xs">
                    {data?.status === 'completed' ? data.rssCount : "—"}
                  </div>

                  <div className="font-mono text-xs flex items-center gap-2">
                    {data?.status === 'completed' ? (
                      <>
                        <span>{data.audioFileCount}</span>
                        {data.audioFileCount > 0 && <CheckCircle2 size={10} className="text-green-500" />}
                      </>
                    ) : data?.status === 'processing' ? (
                      <Loader2 size={12} className="animate-spin opacity-40" />
                    ) : "—"}
                  </div>

                  <div className="font-mono text-xs">
                    {data?.status === 'completed' ? (
                      <span className={cn(
                        data.coveragePercentage < 90 ? "text-orange-500" : "text-green-500"
                      )}>
                        {data.coveragePercentage}%
                      </span>
                    ) : "—"}
                  </div>

                  <div className="font-mono text-[10px] uppercase tracking-tighter">
                    {data?.status === 'completed' ? (
                      <span className={cn(
                        "px-1.5 py-0.5 border",
                        data.comparison === 'More' && "border-green-500 text-green-500",
                        data.comparison === 'Less' && "border-red-500 text-red-500",
                        data.comparison === 'Equal' && "border-[#141414]/20 opacity-50"
                      )}>
                        {data.comparison}
                      </span>
                    ) : "—"}
                  </div>

                  <div className="font-mono text-xs">
                    {data?.status === 'completed' ? (
                      data.rssComUrl !== 'Not Found' ? (
                        <a href={data.rssComUrl} target="_blank" rel="noreferrer" className="hover:underline flex items-center gap-1 truncate max-w-[100px]" title={data.rssComUrl}>
                          {data.rssComCount}
                          <ExternalLink size={8} />
                        </a>
                      ) : "N/A"
                    ) : "—"}
                  </div>

                  <div className="font-mono text-xs">
                    {data?.status === 'completed' ? (
                      data.rssComUrl !== 'Not Found' ? data.rssComAudioCount : "N/A"
                    ) : "—"}
                  </div>

                  <div className="font-mono text-xs">
                    {data?.status === 'completed' ? (
                      data.rssComUrl !== 'Not Found' ? (
                        <span className={cn(
                          data.rssComCoverage < 90 ? "text-orange-500" : "text-green-500"
                        )}>
                          {data.rssComCoverage}%
                        </span>
                      ) : "N/A"
                    ) : "—"}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </main>

      <style dangerouslySetInnerHTML={{ __html: `
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(20, 20, 20, 0.2);
        }
        .custom-scrollbar:hover::-webkit-scrollbar-thumb {
          background: rgba(20, 20, 20, 0.4);
        }
      `}} />
    </div>
  );
}
