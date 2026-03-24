import requests
import xml.etree.ElementTree as ET
import json
import os
import sys

# Constants
TOP_200_URL = "https://rss.applemarketingtools.com/api/v2/us/podcasts/top/200/podcasts.json"
ITUNES_LOOKUP_URL = "https://itunes.apple.com/lookup?id={id}"
HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache'
}

def fetch_top_200():
    print("Fetching Top 200 Podcasts from Apple (v1 RSS)...")
    headers = {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'application/json'
    }
    try:
        # Try v1 RSS feed first (more stable)
        fallback_url = "https://itunes.apple.com/us/rss/toppodcasts/limit=200/json"
        response = requests.get(fallback_url, headers=headers, timeout=10)
        response.raise_for_status()
        entries = response.json()['feed']['entry']
        return [{
            'id': entry['id']['attributes']['im:id'],
            'name': entry['im:name']['label'],
            'artistName': entry['im:artist']['label']
        } for entry in entries]
    except Exception as e:
        print(f"v1 API failed ({e}), attempting fallback to v2 API...")
        try:
            # Fallback to v2 API
            headers_v2 = {
                **headers,
                'Origin': 'https://rss.applemarketingtools.com',
                'Referer': 'https://rss.applemarketingtools.com/'
            }
            response = requests.get(TOP_200_URL, headers=headers_v2, timeout=10)
            response.raise_for_status()
            return response.json()['feed']['results']
        except Exception as fallback_e:
            print(f"All Apple API endpoints failed: {fallback_e}")
            raise fallback_e

def get_podcast_details(podcast_id):
    response = requests.get(ITUNES_LOOKUP_URL.format(id=podcast_id), headers=HEADERS)
    response.raise_for_status()
    results = response.json().get('results', [])
    if not results:
        return None
    return results[0]

def parse_rss(rss_url):
    try:
        response = requests.get(rss_url, timeout=10, headers=HEADERS)
        response.raise_for_status()
        root = ET.fromstring(response.content)
        channel = root.find('channel')
        episodes = []
        for item in channel.findall('item'):
            title = item.find('title').text if item.find('title') is not None else "No Title"
            enclosure = item.find('enclosure')
            audio_url = enclosure.attrib.get('url') if enclosure is not None else None
            episodes.append({
                "title": title,
                "audio_url": audio_url
            })
        return episodes
    except Exception as e:
        print(f"Error parsing RSS {rss_url}: {e}")
        return []

def run_pipeline():
    podcasts = fetch_top_200()
    results = []
    
    for i, podcast in enumerate(podcasts[:10]): # Limiting to 10 for demo, remove [:10] for full run
        name = podcast['name']
        podcast_id = podcast['id']
        print(f"[{i+1}/200] Processing: {name}")
        
        details = get_podcast_details(podcast_id)
        if not details:
            continue
            
        rss_url = details.get('feedUrl')
        itunes_track_count = details.get('trackCount', 0)
        
        if rss_url:
            rss_episodes = parse_rss(rss_url)
            rss_count = len(rss_episodes)
            audio_files = [ep['audio_url'] for ep in rss_episodes if ep['audio_url']]
            audio_count = len(audio_files)
            
            percentage = (audio_count / itunes_track_count * 100) if itunes_track_count > 0 else 0
            
            results.append({
                "name": name,
                "itunes_id": podcast_id,
                "itunes_episode_count": itunes_track_count,
                "rss_episode_count": rss_count,
                "audio_file_count": audio_count,
                "coverage_percentage": round(percentage, 2),
                "comparison": "More" if rss_count > itunes_track_count else ("Less" if rss_count < itunes_track_count else "Equal"),
                "rss_url": rss_url
            })
            
    # Save results as JSON
    with open('podcast_pipeline_results.json', 'w', encoding='utf-8') as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    
    # Save results as CSV
    import csv
    with open('podcast_pipeline_results.csv', 'w', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=["name", "itunes_id", "itunes_episode_count", "rss_episode_count", "audio_file_count", "coverage_percentage", "comparison", "rss_url"])
        writer.writeheader()
        writer.writerows(results)
    
    print("\nPipeline Complete. Summary:")
    for res in results:
        print(f"- {res['name']}: iTunes({res['itunes_episode_count']}) vs RSS({res['rss_episode_count']}) | Audio: {res['audio_file_count']} ({res['coverage_percentage']}%)")

if __name__ == "__main__":
    run_pipeline()
