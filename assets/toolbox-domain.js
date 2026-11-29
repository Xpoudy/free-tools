import {InputError,modelResult,requiredText} from './common.js';
import {hostname,ipv4,ipv6,createDns,unquoteTxt} from './dns.js';
import {brief,check,count,numeric,integer,splitText,lines,list,tabular,file,day} from './toolbox-data.js';

export function ipNumber(input){
  const raw=String(input??'').trim();
  const v4=ipv4(raw), v6=ipv6(raw);
  check(v4||v6,'Enter an IPv4 or IPv6 address.');
  return v4?{bits:32,value:v4.reduce((n,x)=>(n<<8n)+BigInt(x),0n)}:{bits:128,value:BigInt('0x'+v6.join(''))};
}
function ipText(value,bits){
  const s=value.toString(16).padStart(bits/4,'0');
  return bits===32?s.match(/../g).map(x=>parseInt(x,16)).join('.'):s.match(/..../g).map(x=>parseInt(x,16).toString(16)).join(':');
}
export function subnet(v){
  const [address,prefix,...remainder]=String(v.cidr??'').trim().split('/');
  const {value,bits}=ipNumber(address);
  check(!remainder.length&&/^\d{1,3}$/.test(prefix)&&Number(prefix)<=bits,'Write an address and a valid CIDR prefix, such as 192.0.2.14/27.');
  const block=1n<<BigInt(bits-Number(prefix));
  const first=value/block*block;
  const last=first+block-1n;
  const mask=(1n<<BigInt(bits))-block;
  return modelResult([['Network',`${ipText(first,bits)}/${Number(prefix)}`],['Addresses',block.toLocaleString('en-US')],['First address',ipText(first,bits)],['Last address',ipText(last,bits)]],{text:`${ipText(first,bits)}/${Number(prefix)}`,notes:[bits===32?`IPv4 netmask: ${ipText(mask,bits)}. The shown range includes every address, including any network and broadcast addresses.`:'IPv6 does not use IPv4-style broadcast addresses.']});
}

const REGISTRY={com:'https://rdap.verisign.com/com/v1',net:'https://rdap.verisign.com/net/v1',org:'https://rdap.publicinterestregistry.org/rdap',app:'https://pubapi.registry.google/rdap',dev:'https://pubapi.registry.google/rdap',info:'https://rdap.identitydigital.services/rdap'};
async function requestRegistry(origin,path,fetcher=fetch){
  const url=origin+'/'+path;
  try{
    const r=await fetcher(url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(7000),headers:{Accept:'application/rdap+json, application/json'}});
    if(r.status===404)return null;
    if(!r.ok)throw new Error('HTTP '+r.status);
    const data=await r.json();
    if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Invalid response');
    return data;
  }catch{throw new InputError('The registration service did not return a usable result. Try again or check with the registry.');}
}
export async function domainRegistry(v,{fetcher=fetch,now=Date.now()}={}){
  const domain=hostname(v.domain);
  const suffix=domain.split('.').at(-1);
  const registry=REGISTRY[suffix];
  check(registry,'Live lookups currently support .com, .net, .org, .app, .dev, and .info. Use the linked ICANN lookup for other extensions.');
  const data=await requestRegistry(registry,'domain/'+domain,fetcher);
  if(!data)return brief('Registry result','No registration returned',{notes:['Confirm the exact name in the registry. Availability can involve other checks.']});
  const events=Array.isArray(data.events)?data.events:[];
  const date=action=>events.find(x=>x.eventAction===action&&typeof x.eventDate==='string')?.eventDate;
  const registered=date('registration');
  const parsed=Date.parse(registered);
  const registrar=(data.entities??[]).find(e=>e.roles?.includes('registrar'));
  const registrarName=registrar?.vcardArray?.[1]?.find(a=>a[0]==='fn')?.[3]??registrar?.handle;
  return modelResult([['Domain',data.ldhName??domain],['Age',Number.isFinite(parsed)&&parsed<=now?count(Math.floor((now-parsed)/day))+' days':'Unavailable'],['Registered',registered?.slice(0,10)??'Unavailable'],['Expires',date('expiration')?.slice(0,10)??'Unavailable'],['Registrar',registrarName??'Unavailable']],{table:{columns:['Registry event','Date and time'],rows:events.filter(e=>e.eventAction&&e.eventDate).map(e=>[e.eventAction,e.eventDate])},notes:['Age uses the currently returned registration date. It does not establish sender reputation or how long the current owner has held the domain.']});
}
const RIRS={ARIN:'https://rdap.arin.net/registry',RIPE:'https://rdap.db.ripe.net',APNIC:'https://rdap.apnic.net',LACNIC:'https://rdap.lacnic.net/rdap',AFRINIC:'https://rdap.afrinic.net/rdap'};
export async function ipRegistry(v,{fetcher=fetch}={}){
  const input=String(v.address??'').trim().toUpperCase();
  let path;
  if(/^AS\d{1,10}$/.test(input)){check(Number(input.slice(2))<=4294967295,'Enter an ASN within the supported range.');path='autnum/'+input.slice(2);}
  else{ipNumber(input);path='ip/'+input;}
  const registry=RIRS[v.registry];
  check(registry,'Choose a regional public registry.');
  const data=await requestRegistry(registry,path,fetcher);
  if(!data)return brief('Registry result','No record returned',{notes:['Choose the registry that manages this range and retry.']});
  const contact=(data.entities??[]).find(e=>e.roles?.includes('abuse'))?.vcardArray?.[1]?.find(a=>a[0]==='email')?.[3];
  const from=data.startAddress??data.startAutnum;
  const end=data.endAddress??data.endAutnum;
  return modelResult([['Registered network',data.name??data.handle??'Unavailable'],['Range start',from??'Unavailable'],['Range end',end??'Unavailable'],['Published country',data.country??'Unavailable'],['Abuse contact',contact??'Unavailable']],{notes:['This is registry ownership information. It does not indicate geographic location or whether the address is blocklisted.']});
}

const nsSet=value=>new Set(splitText(value,'nameserver answers').map(x=>hostname(x.trim().split(/\s+/).at(-1))));
export function delegation(v){
  const parent=nsSet(v.parent),child=nsSet(v.child);
  const names=[...new Set([...parent,...child])].sort();
  const rows=names.map(x=>[x,parent.has(x)?'Present':'Missing',child.has(x)?'Present':'Missing']);
  return tabular([['Nameservers',count(names.length)],['Mismatches',count(rows.filter(x=>x[1]!==x[2]).length)]],['Nameserver','Parent says','Child says'],rows,null,['Compare answers obtained from the parent delegation and authoritative child zone.']);
}
export async function dnssec(v,{query=createDns()}={}){
  const domain=hostname(v.domain);
  const [ds,dnskey]=await Promise.all([query(domain,'DS','Google',true),query(domain,'DNSKEY','Google',true)]);
  const failure=[ds,dnskey].some(r=>r.truncated||![0,3].includes(r.status));
  const status=failure?'Resolver could not establish status':ds.records.length===0?'No DS record returned':dnskey.ad&&dnskey.records.length?'Resolver validated DNSKEY':'DNSKEY validation not confirmed';
  return modelResult([['DNSSEC observation',status],['DS records',count(ds.records.length)],['DNSKEY records',count(dnskey.records.length)]],{table:{columns:['Type','Record contents'],rows:[...ds.records.map(x=>['DS',x.data]),...dnskey.records.map(x=>['DNSKEY',x.data])]},notes:['A single validating resolver provides this observation. Checking the full trust path independently requires additional validation.']});
}
const mailVendors=[['google.com','Google Workspace'],['googlemail.com','Google Workspace'],['mail.protection.outlook.com','Microsoft 365'],['zoho.com','Zoho'],['zoho.eu','Zoho'],['yahoodns.net','Yahoo'],['messagingengine.com','Fastmail'],['pphosted.com','Proofpoint'],['mimecast.com','Mimecast'],['protonmail.ch','Proton Mail']];
export async function bulkProvider(v,{query=createDns()}={}){
  const names=[...new Set(list(requiredText(v.domains,'one or more mail domains')).map(x=>hostname(x)))];
  check(names.length<=30,'Run up to 30 domains per batch.');
  const rows=[];
  for(let i=0;i<names.length;i+=5){
    const batch=await Promise.all(names.slice(i,i+5).map(async n=>{
      try{
        const r=await query(n,'MX');
        if(![0,3].includes(r.status)||r.truncated)return [n,'Lookup unavailable',''];
        const hosts=r.records.map(x=>x.data.trim().split(/\s+/).at(-1).replace(/\.$/,''));
        const providers=[...new Set(hosts.flatMap(h=>mailVendors.filter(([suffix])=>h===suffix||h.endsWith('.'+suffix)).map(([,label])=>label)))];
        return [n,providers.join(', ')||(hosts.length?(hosts.includes('')?'Null MX':'Other or unknown'):'No MX returned'),hosts.join(', ')];
      }catch{return [n,'Lookup unavailable',''];}
    }));
    rows.push(...batch);
  }
  return tabular([['Domains checked',count(rows.length)],['Unavailable',count(rows.filter(x=>x[1]==='Lookup unavailable').length)]],['Input domain','MX provider','MX hosts'],rows,'mail-provider-results.csv',['The MX host may identify a filtering gateway rather than the underlying mailbox service.']);
}
export function ttlPlan(v){
  const old=integer(v,'old_ttl',1,604800), newer=integer(v,'new_ttl',1,604800);
  const raw=String(v.cutover??'').trim();
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(raw),'Enter an ISO date and time with a time zone, such as 2026-12-01T09:00Z.');
  const at=Date.parse(raw);
  check(Number.isFinite(at),'Enter a valid cutover date and time.');
  const stamp=time=>new Date(time).toISOString().slice(0,16)+'Z';
  return tabular([['Existing TTL',old+' seconds'],['New TTL',newer+' seconds']],['Step','Time (UTC)'],[['Publish lower TTL by',stamp(at-old*1000)],['Apply record change',stamp(at)],['Earliest planned validation window ends',stamp(at+newer*1000)]],null,['The plan assumes resolvers honor TTL and you published the lower setting before cutover.']);
}
export function zoneCheck(v){
  const rows=[];
  const known=new Set(['A','AAAA','ALIAS','CAA','CNAME','DKIM','DNSKEY','DS','HTTPS','MX','NAPTR','NS','PTR','RRSIG','SOA','SRV','SVCB','TLSA','TXT']);
  const owners=new Map();
  let owner='';
  let stanza='';
  let start=0;
  let nesting=0;
  const body=requiredText(v.zone,'DNS zone text');
  const source=body.split(/\r?\n/);
  function record(raw,line){
    const parts=raw.trim().match(/"(?:\\.|[^"\\])*"|\S+/g)??[];
    if(!parts.length||parts[0].startsWith('$'))return;
    if(!/^\s/.test(raw))owner=parts.shift().toLowerCase();
    const type=parts.findIndex(x=>known.has(x.toUpperCase())||/^TYPE\d+$/.test(x));
    if(!owner||type<0||!parts[type+1]){rows.push([line,owner||'—','Missing owner, record type, or data']);return;}
    const kind=parts[type].toUpperCase();
    const previous=owners.get(owner)??new Set();
    if((kind==='CNAME'&&[...previous].some(x=>x!=='CNAME'))||(previous.has('CNAME')&&kind!=='CNAME'))rows.push([line,owner,'CNAME conflicts with another record type']);
    if((kind==='A'&&!ipv4(parts[type+1]))||(kind==='AAAA'&&!ipv6(parts[type+1])))rows.push([line,owner,'Invalid IP address']);
    if(kind==='MX'&&(!/^\d+$/.test(parts[type+1])||!parts[type+2]))rows.push([line,owner,'MX needs a priority and target host']);
    previous.add(kind);owners.set(owner,previous);
  }
  for(const [i,line] of source.entries()){
    const clean=line.match(/^(?:"(?:\\.|[^"\\])*"|[^;"\r\n])*/)?.[0]??'';
    const parentheses=clean.replace(/"(?:\\.|[^"\\])*"/g,'');
    if(!stanza)start=i+1;
    stanza+=stanza?' '+clean.trim():clean;
    nesting+=(parentheses.match(/\(/g)?.length??0)-(parentheses.match(/\)/g)?.length??0);
    if(nesting>0)continue;
    if(nesting<0)rows.push([start,owner||'—','Unexpected closing parenthesis']);
    else record(stanza,start);
    stanza='';nesting=0;
  }
  if(stanza.trim())rows.push([start,owner||'—','Unclosed multiline record']);
  return tabular([['Hostnames inspected',count(owners.size)],['Findings',count(rows.length)]],['Source line','Owner','Finding'],rows,null,['This is a zone lint check. Test the zone in your DNS server before importing.']);
}
export function txtSplit(v){
  const input=requiredText(v.value,'a TXT record value',12000);
  const size=255;
  const chunks=[];
  const utf8=new TextEncoder();
  let part='',length=0;
  for(const char of input){
    const bytes=utf8.encode(char).length;
    if(length+bytes>size){chunks.push(part);part='';length=0;}
    part+=char;length+=bytes;
  }
  if(part)chunks.push(part);
  const quoted=chunks.map(x=>'"'+x.replace(/(["\\])/g,'\\$1').replace(/[\u0000-\u001f\u007f]/g,ch=>'\\'+String(ch.charCodeAt(0)).padStart(3,'0'))+'"').join(' ');
  return modelResult([['TXT chunks',count(chunks.length)],['UTF-8 bytes',count(utf8.encode(input).length)]],{text:quoted,notes:['Publish all chunks as one TXT record. Splitting into separate records changes the meaning for many mail policies.']});
}
function decodeLabel(input){
  let n=128,i=0,bias=72;
  const split=input.lastIndexOf('-');
  const output=split>=0?Array.from(input.slice(0,split),x=>x.charCodeAt(0)):[];
  let pos=split+1;
  function adapt(delta,points,first){
    delta=Math.floor(delta/(first?700:2));delta+=Math.floor(delta/points);
    let k=0;
    while(delta>455){delta=Math.floor(delta/35);k+=36;}
    return k+Math.floor(36*delta/(delta+38));
  }
  while(pos<input.length){
    const old=i;
    let weight=1;
    for(let k=36;;k+=36){
      const ch=input[pos++];
      const digit=ch&&(/[a-z]/.test(ch)?ch.charCodeAt(0)-97:/\d/.test(ch)?ch.charCodeAt(0)-22:36);
      check(digit>=0&&digit<36,'The Punycode label is not valid.');
      i+=digit*weight;
      const t=Math.max(1,Math.min(26,k-bias));
      if(digit<t)break;
      weight*=36-t;
      check(Number.isSafeInteger(i)&&Number.isSafeInteger(weight),'The Punycode label is out of range.');
    }
    bias=adapt(i-old,output.length+1,old===0);
    n+=Math.floor(i/(output.length+1));
    i%=output.length+1;
    check(n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff),'The Punycode label has an invalid Unicode value.');
    output.splice(i,0,n);i++;
  }
  return String.fromCodePoint(...output);
}
export function punycode(v){
  const ascii=hostname(v.domain);
  const human=ascii.split('.').map(x=>x.startsWith('xn--')?decodeLabel(x.slice(4)):x).join('.');
  return modelResult([['DNS form',ascii],['Unicode form',human]],{text:ascii,notes:['Use the DNS form where your provider requires ASCII. Compare both forms closely when names contain visually similar characters.']});
}
