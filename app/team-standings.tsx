'use client';

import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,RefreshCw,Star,Trophy} from 'lucide-react';
import {TEAMS,teamOptions} from '../lib/nba';
import {SITE_BASE} from '../lib/paths';
import {getStandings,getStandingsSnapshot,streakLabel,type Conference,type Standings,type StandingTeam} from '../lib/standings';

type Scope='all'|Conference;
const labels:Record<Conference,string>={east:'东部',west:'西部'};
const decimal=(value:number|null)=>value===null?'—':new Intl.NumberFormat('en-US',{minimumFractionDigits:1,maximumFractionDigits:1}).format(value);
const formatTime=(value:string)=>new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});

export default function TeamStandings({favorites,onToggleFavorite,onTeamSchedule}:{favorites:string[];onToggleFavorite:(abbr:string)=>void;onTeamSchedule:(abbr:string)=>void}) {
  const [data,setData]=useState<Standings|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [scope,setScope]=useState<Scope>('all'),[onlyFavorites,setOnlyFavorites]=useState(false),[query,setQuery]=useState(''),[refresh,setRefresh]=useState(0);
  const lastRefresh=useRef(0),request=useRef(0);
  useEffect(()=>{
    let active=true;
    const force=lastRefresh.current!==refresh;lastRefresh.current=refresh;
    async function load(manual=false){
      const id=++request.current;setLoading(true);setError('');
      try{
        const preview=await getStandingsSnapshot(manual);
        if(active&&id===request.current&&preview)setData(current=>!current||preview.updatedAt>current.updatedAt?preview:current);
        const latest=await getStandings(manual);
        if(active&&id===request.current)setData(latest);
      }catch(reason){if(active&&id===request.current)setError(reason instanceof Error?reason.message:'球队排名暂不可用。')}
      finally{if(active&&id===request.current)setLoading(false)}
    }
    void load(force);
    const timer=setInterval(()=>{if(!document.hidden)void load()},5*60_000);
    return()=>{active=false;clearInterval(timer)};
  },[refresh]);

  const conferences:Conference[]=scope==='all'?['east','west']:[scope];
  const search=query.trim().toLowerCase();
  const matches=(team:StandingTeam)=>(!onlyFavorites||favorites.includes(team.abbr))&&(!search||`${TEAMS[team.abbr]||''} ${team.english} ${team.abbr}`.toLowerCase().includes(search));
  const aged=!!data&&Date.now()-Date.parse(data.updatedAt)>24*60*60_000;
  return <section className="standings-page" aria-label="2026–27 NBA 球队排名">
    <div className="standings-intro"><div><div className="eyebrow">2026–27 · REGULAR SEASON</div><h2><Trophy size={23}/>每一场胜负，都在改变排名。</h2><p>查看东西部当前战绩、近十场表现和季后赛席位竞争。</p></div><div className="standings-update"><button className="refresh" disabled={loading} onClick={()=>setRefresh(value=>value+1)}><RefreshCw size={15} className={loading?'spin':''}/>{loading?'更新中':'刷新排名'}</button><small>{data?`更新于 ${formatTime(data.updatedAt)} · 北京时间`:'正在连接排名数据'}</small></div></div>
    <div className="standings-toolbar"><div className="standings-tabs" role="group" aria-label="选择排名分区">{([['all','东西部'],['east','东部'],['west','西部']] as const).map(([value,label])=><button key={value} aria-pressed={scope===value} className={scope===value?'active':''} onClick={()=>setScope(value)}>{label}</button>)}</div><div className="standings-search"><input type="search" aria-label="搜索排名中的球队" placeholder="搜索球队" value={query} onChange={event=>setQuery(event.target.value)}/><button className={onlyFavorites?'active':''} aria-pressed={onlyFavorites} onClick={()=>setOnlyFavorites(value=>!value)}><Star size={14} fill={onlyFavorites?'currentColor':'none'}/>只看关注</button></div></div>
    <div className="standings-legend"><span><i className="standings-zone-six"/>1–6 直接晋级区</span><span><i className="standings-zone-playin"/>7–10 附加赛区</span><span>赛季结束时依最终排名确定资格</span></div>
    {(error||data&&data.source!=='live'||aged)&&<div className="notice standings-notice" role="status">{error||`${aged?'当前排名缓存超过 24 小时，等待更新。':'实时排名暂未返回，展示最近同步的数据。'}${data?` 数据截至 ${formatTime(data.updatedAt)}。`:''}`}{data&&error?' 已保留上次成功获取的排名。':''}<button disabled={loading} onClick={()=>setRefresh(value=>value+1)}>重新获取 ↻</button></div>}
    {!data?<div className="standings-empty" role="status"><Trophy size={29}/><h3>{loading?'正在获取东西部排名…':'暂时无法获取球队排名'}</h3><p>{loading?'首次载入可能需要几秒。':'请检查网络并点击“刷新排名”重试。'}</p></div>:<>
      {scope==='all'&&!onlyFavorites&&!search&&<div className="standings-leaders">{(['east','west'] as const).map(conference=>{const leader=data.conferences[conference][0];return <article key={conference}><span>{labels[conference]}领跑</span><strong>{TEAMS[leader.abbr]||leader.english}</strong><b>{leader.wins}<em>胜 /</em>{leader.losses}<em>负</em></b><small>胜率 {(leader.winPercent*100).toFixed(1)}%</small><button onClick={()=>onTeamSchedule(leader.abbr)} aria-label={`查看${TEAMS[leader.abbr]||leader.english}赛程`}>查看赛程 <ArrowUpRight size={14}/></button></article>})}</div>}
      <div className={'standings-grid '+(scope!=='all'?'standings-single':'')}>{conferences.map(conference=>{
        const teams=data.conferences[conference].filter(matches);
        return <section className="conference-card" key={conference} aria-label={`${labels[conference]}球队排名`}><div className="conference-heading"><div><h3>{labels[conference]}排名</h3><span>{conference==='east'?'EASTERN':'WESTERN'} CONFERENCE</span></div><small>{teams.length} 支球队</small></div>
          {teams.length?<div className="standings-table-wrap" tabIndex={0} role="region" aria-label={`${labels[conference]}战绩表，左右滑动查看全部数据`}><table><caption className="standings-caption">{labels[conference]}常规赛排名 · 2026–27 赛季</caption><thead><tr><th scope="col">排名 / 球队</th><th scope="col">胜</th><th scope="col">负</th><th scope="col">胜率</th><th scope="col" title="落后本分区第一名的胜场差">胜场差</th><th scope="col">近十场</th><th scope="col">连胜 / 败</th><th scope="col">主场</th><th scope="col">客场</th><th scope="col">场均得分</th><th scope="col">场均失分</th><th scope="col">净胜分</th></tr></thead><tbody>{teams.map(team=><tr key={team.id} className={(team.rank<=6?'standings-top-six':team.rank<=10?'standings-playin':'')+(favorites.includes(team.abbr)?' standings-favorite':'')}><th scope="row"><div className="standing-team"><span className="standing-rank">{team.rank}</span><button className="standing-team-link" onClick={()=>onTeamSchedule(team.abbr)} title={`查看${TEAMS[team.abbr]||team.english}赛程`}>{teamOptions.includes(team.abbr)&&<img src={`${SITE_BASE}/team-logos/${team.abbr.toLowerCase()}.png`} alt="" loading="lazy" decoding="async" onError={event=>{event.currentTarget.style.visibility='hidden'}}/>}<span>{TEAMS[team.abbr]||team.english}<small>{team.abbr}</small></span></button><button className={'standing-star '+(favorites.includes(team.abbr)?'saved':'')} onClick={()=>onToggleFavorite(team.abbr)} aria-label={`${favorites.includes(team.abbr)?'取消关注':'关注'}${TEAMS[team.abbr]||team.english}`} aria-pressed={favorites.includes(team.abbr)}><Star size={13} fill={favorites.includes(team.abbr)?'currentColor':'none'}/></button></div></th><td className="standing-wins">{team.wins}</td><td>{team.losses}</td><td>{(team.winPercent*100).toFixed(1)}%</td><td>{team.gamesBehind===null?'—':team.gamesBehind===0?'—':team.gamesBehind.toFixed(1).replace(/\.0$/,'')}</td><td>{team.lastTen}</td><td><span className={'standing-streak '+(/^W/i.test(team.streak)?'winning':/^L/i.test(team.streak)?'losing':'')}>{streakLabel(team.streak)}</span></td><td>{team.home}</td><td>{team.away}</td><td>{decimal(team.pointsFor)}</td><td>{decimal(team.pointsAgainst)}</td><td>{team.differential===null?'—':`${team.differential>0?'+':''}${decimal(team.differential)}`}</td></tr>)}</tbody></table></div>:<div className="standings-empty"><Star size={24}/><h3>{onlyFavorites&&!favorites.length?'还没有关注的球队':'没有符合条件的球队'}</h3><p>{onlyFavorites&&!favorites.length?'关闭“只看关注”，点击球队旁的星标即可添加。':'调整搜索词或关闭“只看关注”。'}</p></div>}
        </section>;
      })}</div><p className="standings-method">排名按 ESPN 分区榜单展示，同战绩球队沿用数据源排序。仅统计常规赛；当前排名与赛程页所选日期无关。表格可左右滑动，点击球队名称查看赛程。</p>
    </>}
  </section>;
}
