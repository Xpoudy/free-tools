import {InputError,modelResult,requiredText,csvDownload,showNumber} from './common.js';
import {brief,check,count,integer,numeric,spreadsheet,column,tabular,key,list,toRatio,dateOnly,iso,day,file} from './toolbox-data.js';
const round=x=>Math.round(x*100)/100;
export function warmup(v){
  const start=integer(v,'start_per_day',0,5000), ceiling=integer(v,'ceiling_per_day',1,5000), increment=integer(v,'increase_per_step',0,5000), step=integer(v,'days_per_step',1,60), days=integer(v,'days',1,180);
  check(start<=ceiling,'The starting volume must be at or below the ceiling.');
  const from=dateOnly(v.start_date,'a start date'), weekdays=v.weekdays==='business';
  const rows=[];let active=0;let total=0;
  for(let i=0;i<days;i++){
    const date=new Date(+from+i*day);
    const on=!weekdays||![0,6].includes(date.getUTCDay());
    const planned=on?Math.min(ceiling,start+Math.floor(active++/step)*increment):0;
    total+=planned;rows.push([iso(date),planned,on?'Active day':'Weekend',total]);
  }
  return tabular([['Total planned',count(total)],['Sending days',count(active)],['Peak planned per day',count(Math.max(...rows.map(r=>r[1])))]],['Date','Planned limit','Schedule','Running total'],rows,'mailbox-ramp-plan.csv',['The plan uses your limits. Provider policies and actual mailbox feedback determine whether to continue or pause.']);
}
function countNumber(raw,note){
  if(!/^\d+$/.test(String(raw??'').trim())||!Number.isSafeInteger(Number(raw))||Number(raw)>1e9)throw new InputError('Use a whole count from 0 to 1 billion in '+note+'.');
  return Number(raw);
}
const col=(sheet,name)=>column(sheet.columns,name);
export function warmupReport(v){
  const a=spreadsheet(v.csv);
  const date=col(a,v.date_column),mail=col(a,v.mailbox_column),sent=col(a,v.sent_column),bounced=col(a,v.bounce_column);
  const groups=new Map();
  for(const r of a.rows){
    const stamp=dateOnly(r[date],'an export date');const box=key(r[mail]);
    if(!box)continue;
    const sentCount=countNumber(r[sent],v.sent_column),bounceCount=countNumber(r[bounced],v.bounce_column);
    check(bounceCount<=sentCount,'Each bounce count must be no larger than its sent count.');
    const old=groups.get(box)??{sent:0,bounce:0,dates:new Set()};
    old.sent+=sentCount;old.bounce+=bounceCount;old.dates.add(+stamp);groups.set(box,old);
  }
  const rows=[...groups].map(([box,x])=>{const sorted=[...x.dates].sort((a,b)=>a-b);const span=1+(sorted.at(-1)-sorted[0])/day;return [box,x.sent,x.bounce,toRatio(x.bounce,x.sent),sorted.length,span-sorted.length];}).sort((a,b)=>b[2]-a[2]);
  return tabular([['Mailboxes',count(rows.length)],['Bounces',count(rows.reduce((sum,x)=>sum+x[2],0))]],['Mailbox','Sent','Bounced','Bounce rate','Observed days','Dates missing inside range'],rows,'warmup-summary.csv',['Missing dates can include days you planned to pause. Check the schedule before interpreting missing data as a problem.']);
}
function tzFormatter(zone){
  try{return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});}
  catch{throw new InputError('Use an IANA time zone, such as America/New_York or Europe/London.');}
}
const components=(format,date)=>Object.fromEntries(format.formatToParts(date).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
const showTime=(fmt,date)=>{const x=components(fmt,date);return `${x.year}-${x.month}-${x.day} ${x.hour}:${x.minute}`;};
function utcOf(parts){return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`);}
export function timeZone(v){
  const value=String(v.local_time??'').trim();
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value),'Enter a local time such as 2026-12-01T09:30.');
  dateOnly(value.slice(0,10));
  const candidate=Date.parse(value+'Z');check(Number.isFinite(candidate),'Enter a valid hour and minute.');
  const source=tzFormatter(v.source_zone),dest=tzFormatter(v.destination_zone);
  const options=new Set();
  for(const distance of [-36,-18,0,18,36]){
    const start=candidate+distance*3600000;
    const offset=utcOf(components(source,new Date(start)))-start;
    const actual=candidate-offset;
    if(showTime(source,new Date(actual))===value.replace('T',' '))options.add(actual);
  }
  const rows=[...options].sort((a,b)=>a-b).map(x=>[showTime(source,new Date(x)),showTime(dest,new Date(x)),new Date(x).toISOString().slice(0,16)+'Z']);
  const status=rows.length===0?'This local time was skipped':rows.length===2?'This local time occurs twice':'Conversion found';
  return tabular([['Result',status],['Destination',v.destination_zone]],['Source time','Destination time','UTC'],rows,null,['Daylight-saving transitions can skip or repeat local times. When a time repeats, both options are shown.']);
}
export function followUp(v){
  const start=dateOnly(v.start_date,'a start date');
  const delays=list(requiredText(v.delays,'one or more delays')).map(x=>countNumber(x,'follow-up delays'));
  check(delays.length>0&&delays.length<=20&&delays.every(x=>x<=90),'Use up to 20 delays from 0 to 90 days.');
  const closed=new Set(list(v.blackouts).map(x=>iso(dateOnly(x,'a blackout date'))));
  let current=+start;
  const skip=v.calendar==='business';
  const shift=()=>{let attempts=0;while(closed.has(iso(new Date(current)))||(skip&&[0,6].includes(new Date(current).getUTCDay()))){current+=day;if(++attempts>500)throw new InputError('Too many consecutive blocked days.');}};
  shift();
  const rows=[['Initial message',iso(new Date(current)),0]];
  for(const [i,delay] of delays.entries()){current+=delay*day;shift();rows.push(['Follow-up '+(i+1),iso(new Date(current)),delay]);}
  const calendar=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Xpoudy//Follow-up Calendar//EN'];
  const generated=new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'Z';
  const uid=`${generated}-${Math.random().toString(36).slice(2,10)}`;
  for(const [i,[name,date]] of rows.entries())calendar.push('BEGIN:VEVENT',`UID:${uid}-${i}@xpoudy.com`,`DTSTAMP:${generated}`,`DTSTART;VALUE=DATE:${date.replaceAll('-','')}`,`SUMMARY:${name}`,'END:VEVENT');
  calendar.push('END:VCALENDAR','');
  return modelResult([['Steps',count(rows.length)],['Last step',rows.at(-1)[1]]],{table:{columns:['Step','Planned date','Delay after previous step'],rows},downloads:[csvDownload('follow-up-calendar.csv',['Step','Date','Delay'],rows),file('follow-up-calendar.ics',calendar.join('\r\n'),'text/calendar;charset=utf-8')],notes:['Each delay uses calendar days from the previous scheduled step, then moves forward past blocked days if needed.']});
}
export function allocation(v){
  const leads=spreadsheet(v.leads), boxes=spreadsheet(v.mailboxes);
  const name=col(boxes,v.mailbox_column), cap=col(boxes,v.limit_column);
  const states=boxes.rows.map(row=>({name:row[name].trim(),capacity:countNumber(row[cap],v.limit_column),used:0}));
  check(states.length>0&&states.length<=500&&states.every(x=>x.name)&&new Set(states.map(x=>key(x.name))).size===states.length,'Supply 1 to 500 unique mailbox labels.');
  let cursor=0,assigned=0;
  const available=states.filter(x=>x.capacity>0);
  const rows=leads.rows.map(row=>{
    if(!available.length)return [...row,'','Unassigned'];
    if(cursor>=available.length)cursor=0;
    const mailbox=available[cursor];assigned++;mailbox.used++;
    if(mailbox.used>=mailbox.capacity)available.splice(cursor,1);else cursor++;
    return [...row,mailbox.name,'Assigned'];
  });
  return modelResult([['Leads assigned',count(assigned)],['Unassigned',count(rows.length-assigned)]],{table:{columns:['Mailbox','Assigned','Capacity'],rows:states.map(x=>[x.name,x.used,x.capacity]).slice(0,100),total:states.length},downloads:[csvDownload('mailbox-allocation.csv',[...leads.columns,'Assigned mailbox','Allocation status'],rows)],notes:['This spreads contacts in input order using supplied limits. It does not connect to mailboxes or schedule sends.']});
}
export function frequency(v){
  const input=spreadsheet(v.csv),person=col(input,v.contact_column),when=col(input,v.date_column);
  const limit=integer(v,'maximum_messages',1,10000),window=integer(v,'window_days',1,365);
  const entries=input.rows.map((row,i)=>({i,person:key(row[person]),date:+dateOnly(row[when],'a scheduled date'),row})).sort((a,b)=>a.date-b.date||a.i-b.i);
  const groups=new Map();const output=[];let exceeded=0;
  for(const item of entries){
    if(!item.person){output[item.i]=[...item.row,'','Missing key'];continue;}
    const state=groups.get(item.person)??{left:0,dates:[]};
    while(state.left<state.dates.length&&state.dates[state.left]<=item.date-window*day)state.left++;
    state.dates.push(item.date);groups.set(item.person,state);
    const count=state.dates.length-state.left;if(count>limit)exceeded++;
    output[item.i]=[...item.row,count,count>limit?'Above cap':'Within cap'];
  }
  return tabular([['Scheduled rows',count(output.length)],['Above cap',count(exceeded)]],[...input.columns,'Window count','Pacing check'],output,'contact-frequency-review.csv',['Rows on the same day count in the source order. The rolling window includes the scheduled day.']);
}
function eventCounts(v){
  const s=spreadsheet(v.csv);
  const grouping=col(s,v.group_column),status=col(s,v.status_column);
  const groups=new Map();
  for(const row of s.rows){
    const name=row[grouping].trim()||'Unspecified', code=row[status].trim()||'No status';
    const className=/^5(?:\d\d|\.)/.test(code)?'Hard or permanent':/^4(?:\d\d|\.)/.test(code)?'Temporary':'Other or unspecified';
    const id=JSON.stringify([name,className,code]);const old=groups.get(id)??[name,className,code,0];old[3]++;groups.set(id,old);
  }
  return {total:s.rows.length,rows:[...groups.values()].sort((a,b)=>b[3]-a[3])};
}
export function bounceReport(v){
  const {rows,total}=eventCounts(v);
  return tabular([['Events',count(total)],['Unique group and status pairs',count(rows.length)]],['Group','SMTP class','Status text','Events'],rows,'grouped-bounce-report.csv',['Supply one bounce event per row. Group by mailbox, campaign, or recipient domain and rerun to compare.']);
}
export function incident(v){
  const changes=spreadsheet(v.changes),metrics=spreadsheet(v.metrics);
  const cd=col(changes,'date'),ce=col(changes,'change'),md=col(metrics,'date'),ms=col(metrics,'sent'),mb=col(metrics,'bounced');
  const list=[];let total=0;
  for(const row of changes.rows)list.push([iso(dateOnly(row[cd])), 'Configuration',row[ce],'','']);
  for(const row of metrics.rows){const sent=countNumber(row[ms],'sent'),bounce=countNumber(row[mb],'bounced');check(bounce<=sent,'Bounces cannot exceed sends for a measurement.');total+=bounce;list.push([iso(dateOnly(row[md])),'Measurement','Recorded bounce rate',sent,toRatio(bounce,sent)]);}
  list.sort((a,b)=>a[0].localeCompare(b[0])||a[1].localeCompare(b[1]));
  return tabular([['Changes recorded',count(changes.rows.length)],['Bounces recorded',count(total)]],['Date','Type','Event','Sent','Bounce rate'],list,'deliverability-timeline.csv',['Timing can point to what to inspect. It cannot establish that a DNS or sending change caused a particular failure.']);
}
export function sequence(v){
  const audience=requiredText(v.audience,'who the message is for',160).trim();
  const observation=requiredText(v.context,'a specific reason for reaching out',450).trim();
  const offer=requiredText(v.offer,'what you can offer',450).trim();
  const ask=requiredText(v.next_step,'a next step',250).trim();
  const evidence=String(v.evidence??'').slice(0,450).trim();
  const countSteps=integer(v,'steps',1,3);
  const blocks=[['First email',`Hi ${audience},\n\n${observation}\n\n${offer}${evidence?'\n\n'+evidence:''}\n\n${ask}`],['First follow-up',`Hi ${audience},\n\nI wanted to follow up on this. ${offer}${evidence?'\n\n'+evidence:''}\n\n${ask}`],['Final follow-up',`Hi ${audience},\n\nI’ll close the loop for now. If this becomes relevant, feel free to reply.\n\nThanks`]].slice(0,countSteps);
  return modelResult([['Editable drafts',count(blocks.length)]],{blocks,downloads:[file('cold-email-sequence.txt',blocks.map(x=>x.join('\n\n')).join('\n\n---\n\n'))],notes:['The tool assembles editable text. Review every draft for relevance and add your signature and any required opt-out details.']});
}
export function sendTime(v){
  const data=spreadsheet(v.csv), time=col(data,v.sent_at), timezone=col(data,v.time_zone), result=col(data,v.replied);
  const hours=Array.from({length:24},()=>({sent:0,replies:0}));const formats=new Map();let skipped=0;
  for(const row of data.rows){
    const when=row[time], outcome=key(row[result]), zone=row[timezone].trim();
    if(!/(?:Z|[+-]\d{2}:\d{2})$/i.test(when)||!Number.isFinite(Date.parse(when))||!['yes','no','1','0','true','false'].includes(outcome)){skipped++;continue;}
    try{if(!formats.has(zone))formats.set(zone,tzFormatter(zone));const hour=Number(components(formats.get(zone),new Date(when)).hour);hours[hour].sent++;hours[hour].replies+=['yes','1','true'].includes(outcome)?1:0;}catch{skipped++;}
  }
  const rows=hours.flatMap((x,i)=>x.sent?[[String(i).padStart(2,'0')+':00',x.sent,x.replies,toRatio(x.replies,x.sent)]]:[]);
  return tabular([['Rows analyzed',count(data.rows.length-skipped)],['Rows skipped',count(skipped)]],['Local hour','Sends','Replies','Reply rate'],rows,'send-time-performance.csv',['Use one recorded message per row with a reliable reply outcome. Small samples should be interpreted cautiously.']);
}
