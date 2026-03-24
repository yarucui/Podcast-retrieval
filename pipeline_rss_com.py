import requests
import xml.etree.ElementTree as ET
import json
import os
import sys
import re
import csv
from urllib.parse import quote_plus

# Constants
TOP_200_URL = "https://rss.applemarketingtools.com/api/v2/us/podcasts/top/200/podcasts.json"
RSS_COM_SEARCH_URL = "https://rss.com/search/?q={query}"
HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
}

def fetch_top_200():
    print("Fetching Top 200 Podcasts from Apple...")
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

def search_rss_com(query):
    try:
        search_url = RSS_COM_SEARCH_URL.format(query=quote_plus(query))
        response = requests.get(search_url, headers=HEADERS, timeout=10)
        response.raise_for_status()
        
        # Find the first podcast slug in the search results
        # Pattern: href="/podcasts/[slug]/"
        match = re.search(r'href="/podcasts/([^/"]+)/"', response.text)
        if match:
            slug = match.group(1)
            podcast_page_url = f"https://rss.com/podcasts/{slug}/"
            
            # Now fetch the podcast page to find the RSS feed URL
            page_response = requests.get(podcast_page_url, headers=HEADERS, timeout=10)
            page_response.raise_for_status()
            
            # Find the RSS feed URL
            # Try multiple patterns
            rss_match = re.search(r'href="(https://[^"]+feed\.xml)"', page_response.text)
            if not rss_match:
                rss_match = re.search(r'https://feeds\.simplecast\.com/[^"]+', page_response.text)
            if not rss_match:
                rss_match = re.search(r'https://[^"]+\.xml', page_response.text)
                
            if rss_match:
                return rss_match.group(1) if hasattr(rss_match, 'group') else rss_match.group(0)
                
        return None
    except Exception as e:
        print(f"Error searching rss.com for {query}: {e}")
        return None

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

def get_apple_track_count(podcast_id):
    try:
        url = f"https://itunes.apple.com/lookup?id={podcast_id}"
        response = requests.get(url, headers=HEADERS, timeout=10)
        response.raise_for_status()
        results = response.json().get('results', [])
        if results:
            return results[0].get('trackCount', 0)
        return 0
    except:
        return 0

def run_pipeline():
    podcasts = fetch_top_200()
    results = []
    
    # Limiting to 10 for demo, remove [:10] for full run
    for i, podcast in enumerate(podcasts[:10]):
        name = podcast['name']
        podcast_id = podcast['id']
        print(f"[{i+1}/200] Processing: {name}")
        
        # 1. Get Apple's count for comparison
        apple_count = get_apple_track_count(podcast_id)
        
        # 2. Search rss.com for the feed
        rss_url = search_rss_com(name)
        
        if rss_url:
            print(f"   Found RSS on rss.com: {rss_url}")
            rss_episodes = parse_rss(rss_url)
            rss_count = len(rss_episodes)
            audio_files = [ep['audio_url'] for ep in rss_episodes if ep['audio_url']]
            audio_count = len(audio_files)
            
            percentage = (audio_count / apple_count * 100) if apple_count > 0 else 0
            
            results.append({
                "name": name,
                "apple_id": podcast_id,
                "apple_episode_count": apple_count,
                "rss_episode_count": rss_count,
                "audio_file_count": audio_count,
                "coverage_percentage": round(percentage, 2),
                "comparison": "More" if rss_count > apple_count else ("Less" if rss_count < apple_count else "Equal"),
                "rss_url": rss_url
            })
        else:
            print(f"   RSS not found on rss.com for {name}")
            
    # Save results as JSON
    with open('podcast_pipeline_rss_com_results.json', 'w', encoding='utf-8') as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    
    # Save results as CSV
    with open('podcast_pipeline_rss_com_results.csv', 'w', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=["name", "apple_id", "apple_episode_count", "rss_episode_count", "audio_file_count", "coverage_percentage", "comparison", "rss_url"])
        writer.writeheader()
        writer.writerows(results)
    
    print("\nRSS.com Pipeline Complete. Summary:")
    for res in results:
        print(f"- {res['name']}: Apple({res['apple_episode_count']}) vs RSS.com({res['rss_episode_count']}) | Audio: {res['audio_file_count']} ({res['coverage_percentage']}%)")

if __name__ == "__main__":
    run_pipeline()
