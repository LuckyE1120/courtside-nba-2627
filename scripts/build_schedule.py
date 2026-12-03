"""Create a compact 2026-27 schedule snapshot from ESPN public team schedules."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
import json
from pathlib import Path
import time
import subprocess
import sys

TEAMS = ['ATL','BOS','BKN','CHA','CHI','CLE','DAL','DEN','DET','GS','HOU','IND','LAC','LAL','MEM','MIA','MIL','MIN','NO','NY','OKC','ORL','PHI','PHX','POR','SAC','SA','TOR','UTAH','WSH']
BASE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{}/schedule?season=2027'
STANDINGS_URL = 'https://site.api.espn.com/apis/v2/sports/basketball/nba/standings?season=2027&seasontype=2&type=0&level=2'

def fetch_team(abbr):
    last_error = None
    for attempt in range(5):
        try:
            response = subprocess.run(['curl','--http1.1','-fL','-sS','--max-time','35',BASE.format(abbr.lower())], check=True, capture_output=True, timeout=40)
            doc = json.loads(response.stdout)
            if not isinstance(doc.get('events'), list):
                raise ValueError('events missing')
            return abbr, doc['events']
        except Exception as error:
            last_error = error
            time.sleep(attempt + 1)
    raise RuntimeError(f'{abbr}: {last_error}')

def game_view(event):
    competition = event['competitions'][0]
    status = competition.get('status') or event.get('status') or {}
    kind = status.get('type') or {}
    teams = []
    for team in competition.get('competitors', []):
        info = team.get('team') or {}
        score = team.get('score')
        if isinstance(score, dict):
            score = score.get('value', score.get('displayValue'))
        try:
            score = int(float(score)) if score not in (None, '') else None
        except (TypeError, ValueError):
            score = None
        logos = info.get('logos') or []
        logo = info.get('logo') or next((x.get('href') for x in logos if 'scoreboard' in x.get('rel', [])), None) or (logos[0].get('href') if logos else '')
        leaders = []
        for category in team.get('leaders') or []:
            for leader in (category.get('leaders') or [])[:1]:
                athlete = leader.get('athlete') or {}
                image = athlete.get('headshot') or ''
                if isinstance(image, dict):
                    image = image.get('href') or ''
                leaders.append({'name':category.get('name') or '', 'value':leader.get('value') or 0, 'player':athlete.get('displayName') or '', 'image':image})
        teams.append({'id':team.get('id') or info.get('id') or '', 'abbr':info.get('abbreviation') or '', 'english':info.get('displayName') or '', 'logo':logo, 'color':info.get('color') or '64766b', 'score':score, 'home':team.get('homeAway') == 'home', 'record':'', 'quarters':[int(x.get('value') or 0) for x in team.get('linescores') or []], 'leaders':leaders})
    teams.sort(key=lambda x: x['home'])
    return {'id':event['id'],'date':event['date'],'state':kind.get('state') or 'pre','status':kind.get('shortDetail') or kind.get('description') or '','period':status.get('period') or 0,'clock':status.get('displayClock') or '','complete':bool(kind.get('completed')),'venue':(competition.get('venue') or {}).get('fullName') or '场馆待公布','seasonType':(event.get('seasonType') or {}).get('type') or 2,'teams':teams,'link':f"https://www.espn.com/nba/game/_/gameId/{event['id']}"}

def validate_standings(data):
    """Return conference nodes after validating a complete 30-team payload."""
    children = data.get('children') if isinstance(data, dict) else None
    if not isinstance(children, list):
        raise ValueError('ESPN standings payload has no conference list')

    conferences = {}
    team_ids = []
    aliases = {
        'east': 'East', 'eastern': 'East', 'eastern conference': 'East',
        'west': 'West', 'western': 'West', 'western conference': 'West',
    }
    for child in children:
        if not isinstance(child, dict):
            continue
        label_values = [child.get(key) for key in ('abbreviation', 'shortName', 'name', 'displayName')]
        conference = next((aliases.get(str(value).strip().lower()) for value in label_values
                           if value is not None and aliases.get(str(value).strip().lower())), None)
        standings = child.get('standings')
        entries = standings.get('entries') if isinstance(standings, dict) else None
        if conference is None or not isinstance(entries, list):
            continue
        if standings.get('season', 2027) != 2027 or standings.get('seasonType', 2) != 2:
            raise ValueError(f'{conference} standings belongs to a different season or season type')
        if conference in conferences:
            raise ValueError(f'duplicate {conference} conference')
        if len(entries) != 15:
            raise ValueError(f'{conference} standings contains {len(entries)} teams; expected 15')
        for entry in entries:
            team = entry.get('team') if isinstance(entry, dict) else None
            team_id = team.get('id') if isinstance(team, dict) else None
            if not team_id:
                raise ValueError(f'{conference} standings entry has no team id')
            team_ids.append(str(team_id))
        conferences[conference] = child

    if set(conferences) != {'East', 'West'}:
        raise ValueError('ESPN standings must contain East and West conference entries')
    if len(team_ids) != 30 or len(set(team_ids)) != 30:
        raise ValueError('ESPN standings must contain 30 unique teams')
    return conferences

def refresh_standings(public_dir):
    """Refresh the rankings cache; stale valid data survives upstream failures."""
    target = public_dir / 'standings-2026-27.json'
    old_is_valid = False
    if target.exists():
        try:
            old = json.loads(target.read_text())
            old_is_valid = (old.get('season') == 2027 and old.get('seasonType') == 2
                            and isinstance(old.get('generatedAt'), str)
                            and old.get('source') == 'ESPN'
                            and bool(validate_standings(old.get('data'))))
        except (OSError, ValueError, TypeError):
            old_is_valid = False

    last_error = None
    for attempt in range(3):
        try:
            response = subprocess.run(
                ['curl', '--http1.1', '-fL', '-sS', '--max-time', '15', STANDINGS_URL],
                check=True, capture_output=True, timeout=18,
            )
            data = json.loads(response.stdout)
            validate_standings(data)
            payload = {
                'season': 2027,
                'seasonType': 2,
                'generatedAt': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z'),
                'source': 'ESPN',
                'data': data,
            }
            target.write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + '\n')
            print(f'Wrote validated 30-team standings cache to {target}', flush=True)
            return True
        except Exception as error:
            last_error = error
            if attempt < 2:
                time.sleep(attempt + 1)

    state = 'keeping the previous valid cache' if old_is_valid else 'no valid cache is available'
    print(f'WARNING: NBA standings refresh failed ({last_error}); {state}. Schedule refresh will continue.',
          file=sys.stderr, flush=True)
    return False

if __name__ == '__main__':
    games = {}
    with ThreadPoolExecutor(max_workers=7) as executor:
        futures = [executor.submit(fetch_team, team) for team in TEAMS]
        for future in as_completed(futures):
            abbr, events = future.result()
            print(f'{abbr}: {len(events)}', flush=True)
            for event in events:
                if event.get('season', {}).get('year') != 2027 or not event.get('competitions'):
                    continue
                game = game_view(event)
                if len(game['teams']) != 2:
                    continue
                old = games.get(game['id'])
                if old is None or sum(len(t['leaders']) for t in game['teams']) > sum(len(t['leaders']) for t in old['teams']):
                    games[game['id']] = game
    if len(games) < 1000:
        raise RuntimeError(f'Only {len(games)} games found; refusing incomplete snapshot')
    payload = {'generatedAt':datetime.now(timezone.utc).isoformat().replace('+00:00','Z'),'games':sorted(games.values(), key=lambda x:x['date'])}
    target = Path(__file__).resolve().parent.parent / 'public' / 'season-2026-27.json'
    target.write_text(json.dumps(payload, ensure_ascii=False, separators=(',',':'))+'\n')
    print(f'Wrote {len(games)} games to {target}', flush=True)
    refresh_standings(target.parent)
