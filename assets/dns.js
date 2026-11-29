import {InputError, asciiDomain, modelResult, requiredText} from './common.js';

const providers = {
  Google: 'https://dns.google/resolve',
  Cloudflare: 'https://cloudflare-dns.com/dns-query'
};
const types = new Map(Object.entries({A:1,NS:2,CNAME:5,SOA:6,PTR:12,MX:15,TXT:16,AAAA:28,SRV:33,DS:43,RRSIG:46,DNSKEY:48,TLSA:52,HTTPS:65,CAA:257}));
const typeNames = new Map([...types].map(([name,id])=>[id,name]));
const statuses = new Map([[0,'OK'],[1,'Format error'],[2,'Resolver failure'],[3,'Name does not exist'],[4,'Unsupported query'],[5,'Query refused']]);
const shown = set => set.length ? String(set.length) : '0';
const flag = value => value ? 'Yes' : 'No';

export function hostname(input, attributes=false){
  const raw=String(input??'').trim().replace(/\.$/,'');
  const normal=asciiDomain(raw);
  if(normal) return normal;
  if(attributes && raw.length<=253 && raw.includes('.') && raw.split('.').every(x=>/^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(x))) return raw.toLowerCase();
  throw new InputError('Enter a valid domain or hostname, such as example.com.');
}

export function ipv4(value){
  const parts=String(value??'').split('.');
  if(parts.length!==4 || parts.some(x=>!(/^(0|[1-9]\d{0,2})$/.test(x)) || Number(x)>255)) return null;
  return parts.map(Number);
}
export function ipv6(value){
  let raw=String(value??'').toLowerCase();
  if(raw.includes('.')){
    const index=raw.lastIndexOf(':');
    const mapped=ipv4(raw.slice(index+1));
    if(index<0||!mapped) return null;
    raw=raw.slice(0,index+1)+((mapped[0]<<8)+mapped[1]).toString(16)+':'+((mapped[2]<<8)+mapped[3]).toString(16);
  }
  const halves=raw.split('::');
  if(halves.length>2)return null;
  const left=halves[0]?halves[0].split(':'):[];
  const right=halves[1]?halves[1].split(':'):[];
  const count=left.length+right.length;
  if((halves.length===1&&count!==8)||(halves.length===2&&count>=8)||[...left,...right].some(x=>!/^[a-f0-9]{1,4}$/.test(x))) return null;
  return [...left,...Array(8-count).fill('0'),...right].map(x=>x.padStart(4,'0'));
}
export function reverseName(value){
  const ip=String(value??'').trim();
  const v4=ipv4(ip);
  if(v4) return v4.slice().reverse().join('.')+'.in-addr.arpa';
  const v6=ipv6(ip);
  if(v6) return v6.join('').split('').reverse().join('.')+'.ip6.arpa';
  throw new InputError('Enter a valid IPv4 or IPv6 address.');
}

export function unquoteTxt(value){
  const raw=String(value).trim();
  if(!raw.startsWith('"'))return raw;
  return [...raw.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m=>m[1].replace(/\\([0-9]{3}|.)/g,(_,x)=>x.length===3?String.fromCharCode(Number(x)):x)).join('');
}

export function createDns(fetcher=fetch){
  const cached=new Map();
  return async function query(name,type,provider='Google',wantDnssec=false){
    const key=[name,type,provider,wantDnssec].join('|');
    if(cached.has(key))return cached.get(key);
    if(cached.size>=45)throw new InputError('The lookup reached its query budget. Try a smaller set of records.');
    const url=new URL(providers[provider]);
    url.searchParams.set('name',name);
    url.searchParams.set('type',String(types.get(type)));
    if(wantDnssec) url.searchParams.set('do','1');
    if(provider==='Google')url.searchParams.set('edns_client_subnet','0.0.0.0/0');
    const operation=(async()=>{
      let payload;
      try{
        const res=await fetcher(url,{headers:{Accept:'application/dns-json'},credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(6500)});
        if(!res.ok)throw new Error('DNS HTTP '+res.status);
        payload=await res.json();
        if(!Number.isInteger(payload.Status))throw new Error('Invalid DNS response');
      }catch{
        throw new InputError(provider+' did not return a usable DNS response. Try again in a moment.');
      }
      const answers=Array.isArray(payload.Answer)?payload.Answer.filter(x=>typeof x.data==='string'&&typeof x.name==='string').slice(0,150):[];
      return {status:payload.Status, ad:payload.AD===true, truncated:payload.TC===true, all:answers, records:answers.filter(x=>x.type===types.get(type))};
    })();
    cached.set(key,operation);
    return operation;
  };
}
function recordsTable(answers){
  return {columns:['Record name','Type','TTL (seconds)','Value'],rows:answers.map(x=>[x.name,typeNames.get(x.type)??x.type,x.TTL??'—',x.type===16?unquoteTxt(x.data):x.data])};
}
function reliable(reply){
  if(reply.status!==0&&reply.status!==3)throw new InputError('DNS returned '+(statuses.get(reply.status)??`status ${reply.status}`)+'. Try again before changing records.');
  if(reply.truncated)throw new InputError('The resolver truncated this response. The record set may be incomplete.');
  return reply;
}
function dnsStatus(reply){return statuses.get(reply.status)??`DNS status ${reply.status}`;}
function lookupResult(name,type,reply){
  reliable(reply);
  const message=reply.status===3?'Name does not exist':reply.records.length?'Records found':'No records of this type';
  return modelResult([['Query',type],['Result',message],['Matching records',shown(reply.records)],['Resolver validated DNSSEC',flag(reply.ad)]],{table:recordsTable(reply.all),notes:[`Queried ${name}. Results may be affected by cached DNS records.`]});
}

export async function dnsLookup(values,{query=createDns()}={}){
  const type=String(values.record_type??'A');
  if(!types.has(type))throw new InputError('Choose a supported record type.');
  const name=type==='PTR'?reverseName(values.name):hostname(values.name,true);
  return lookupResult(name,type,await query(name,type));
}
export async function mxLookup(values,{query=createDns()}={}){
  const name=hostname(values.domain);
  const reply=reliable(await query(name,'MX'));
  const parsed=reply.records.map(r=>{const [priority,host]=r.data.trim().split(/\s+/);return {priority:Number(priority),host,ttl:r.TTL};}).filter(x=>Number.isInteger(x.priority)&&x.host).sort((a,b)=>a.priority-b.priority);
  const nullMx=parsed.some(x=>x.host==='.');
  const status=reply.status===3?'Domain does not exist':nullMx?(parsed.length===1&&parsed[0].priority===0?'This domain rejects incoming mail':'Null MX conflicts with other records'):parsed.length?'Mail exchangers found':'No explicit MX';
  return modelResult([['Domain',name],['Routing status',status],['MX records',shown(parsed)]],{table:{columns:['Priority','Mail exchanger','TTL (seconds)'],rows:parsed.map(x=>[x.priority,x.host,x.ttl??'—'])},notes:['Lowest numeric priority is preferred. A missing MX record may fall back to address records when SMTP routing rules allow it.','Published records describe routing. They do not test whether a server accepts connections.']});
}
export async function ptrLookup(values,{query=createDns()}={}){
  const ip=String(values.ip??'').trim();
  const reverse=reverseName(ip);
  const reply=reliable(await query(reverse,'PTR'));
  const names=[...new Set(reply.records.map(x=>x.data.replace(/\.$/,'')))].slice(0,8);
  const family=ipv4(ip)?'A':'AAAA';
  const normalize=family==='A'?x=>ipv4(x)?.join('.'):x=>ipv6(x)?.join(':');
  const rows=await Promise.all(names.map(async name=>{
    try{
      const result=reliable(await query(hostname(name),family));
      const ips=result.records.map(x=>x.data);
      return [name,ips.join(', ')||'No address record',ips.some(x=>normalize(x)===normalize(ip))?'Matches':'Does not match'];
    }catch{return [name,'Unavailable','Could not verify'];}
  }));
  return modelResult([['IP address',ip],['PTR hosts checked',shown(names)],['Forward matches',shown(rows.filter(x=>x[2]==='Matches'))]],{table:{columns:['PTR hostname','Forward addresses','Forward check'],rows},notes:['Forward-confirmed reverse DNS requires at least one PTR hostname to resolve back to the original IP.',...(reply.records.length>8?['Only the first eight unique PTR targets were checked.']:[])]});
}
export async function propagation(values,{query=createDns()}={}){
  const record=String(values.record_type??'A');
  if(!types.has(record))throw new InputError('Choose a supported record type.');
  const name=record==='PTR'?reverseName(values.name):hostname(values.name,true);
  const runs=await Promise.allSettled(Object.keys(providers).map(provider=>query(name,record,provider)));
  const rows=runs.map((item,i)=>{
    const provider=Object.keys(providers)[i];
    if(item.status==='rejected')return [provider,'Unavailable','—','—'];
    const reply=item.value;
    const content=reply.records.map(x=>record==='TXT'?unquoteTxt(x.data):x.data).sort().join('\n')||'—';
    return [provider,reply.truncated?'Truncated':dnsStatus(reply),content,reply.records.map(x=>x.TTL).join(', ')||'—'];
  });
  const complete=rows.every(x=>x[1]==='OK'||x[1]==='Name does not exist');
  const status=complete?(rows[0][1]===rows[1][1]&&rows[0][2]===rows[1][2]?'Resolvers agree':'Resolvers differ'):'Incomplete comparison';
  return modelResult([['Comparison',status],['Resolvers sampled','2'],['Query',record+' '+name]],{table:{columns:['Resolver','DNS status','Record values','TTL (seconds)'],rows},notes:['This compares two public resolvers from this browser. It does not sample particular countries or predict when every cache will update.']});
}

export function tags(record){
  const output=new Map();
  const duplicates=[];
  const malformed=[];
  for(const term of String(record).split(';').map(x=>x.trim()).filter(Boolean)){
    const match=/^([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(.*)$/s.exec(term);
    if(!match)malformed.push(term);
    else if(output.has(match[1].toLowerCase()))duplicates.push(match[1]);
    else output.set(match[1].toLowerCase(),match[2]);
  }
  return {output,duplicates,malformed};
}
const txtRecords=(reply,pattern)=>reply.records.map(r=>unquoteTxt(r.data)).filter(t=>pattern.test(t));
export async function spfCheck(values,{query=createDns()}={}){
  const domain=hostname(values.domain);
  let budget=0;
  let incomplete=false;
  const rows=[];
  const findings=[];
  const active=new Set();
  async function visit(name,depth){
    if(active.has(name)){findings.push('Circular SPF include or redirect at '+name+'.');return;}
    if(depth>12||rows.length>=36){incomplete=true;return;}
    let list;
    try{list=txtRecords(reliable(await query(name,'TXT')), /^v=spf1(?:\s|$)/i);}
    catch(error){if(!depth)throw error;incomplete=true;findings.push('Could not resolve '+name+'.');return;}
    rows.push([name,list.length===1?list[0]:`${list.length} SPF records found`]);
    if(list.length!==1){findings.push(list.length?'Multiple SPF records at '+name+'.':'No SPF record at '+name+'.');return;}
    active.add(name);
    let redirect;
    let terminal=false;
    for(const token of list[0].split(/\s+/).slice(1)){
      if(terminal)break;
      const raw=token.replace(/^[+?~-]/,'');
      if(/^redirect=/i.test(raw)){if(redirect) findings.push('More than one redirect at '+name+'.');redirect=raw.slice(9);continue;}
      const match=/^(include|a|mx|ptr|exists)(?=[:/]|$)/i.exec(raw);
      if(raw.toLowerCase()==='all'){terminal=true;continue;}
      if(!match){if(!/^(?:ip[46]:|[\w.-]+=)/i.test(raw)) findings.push('Unrecognized SPF term '+raw+' at '+name+'.');continue;}
      budget++;
      if(match[1].toLowerCase()==='include') await follow(raw.slice(8),depth);
      if(budget>=32){incomplete=true;break;}
    }
    if(redirect&&!terminal&&budget<32){budget++;await follow(redirect,depth);}
    active.delete(name);
  }
  async function follow(target,depth){
    if(target.includes('%')){incomplete=true;findings.push('A dynamic SPF macro needs an actual sender context.');return;}
    try{await visit(hostname(target,true),depth+1);}catch{findings.push('Invalid or unavailable SPF target '+target+'.');incomplete=true;}
  }
  await visit(domain,0);
  const state=budget>10?'Possible lookup limit issue':findings.length?'Review SPF findings':incomplete?'Trace incomplete':'No issue in this trace';
  return modelResult([['Domain',domain],['Finding',state],['Potential lookup terms',String(budget)]],{table:{columns:['Policy domain','Published SPF record'],rows},notes:[...new Set(findings),...(incomplete?['The trace could not evaluate every branch.']:[]),'This counts possible DNS-triggering terms along the inspected branches. A real SPF evaluation can stop earlier when a mechanism matches.']});
}

async function dmarcPolicy(domain,query){
  const labels=domain.split('.');
  let next=labels;
  let first=true;
  const checked=[];
  while(next.length){
    const suffix=next.join('.');
    const name='_dmarc.'+suffix;
    const reply=reliable(await query(name,'TXT'));
    const records=txtRecords(reply,/^v\s*=\s*DMARC1\s*(?:;|$)/i);
    checked.push([name,records.length?`${records.length} candidate record${records.length===1?'':'s'}`:'No candidate record']);
    if(records.length>1)return {status:'Multiple DMARC records',record:records.join('\n'),source:name,checked};
    if(records.length===1){
      const parsed=tags(records[0]);
      const usesPublicSuffix=suffix.split('.').length===1;
      if(!usesPublicSuffix||parsed.output.get('psd')==='y'){
        const policy=parsed.output.get('p');
        let status='Policy found';
        if(parsed.duplicates.length||parsed.malformed.length||!['none','quarantine','reject'].includes(policy))status='Review DMARC record';
        return {status,record:records[0],source:name,checked,policy,exact:first};
      }
    }
    next=next.slice(next.length>=8?next.length-7:1);
    first=false;
  }
  return {status:'No DMARC policy found',checked};
}
export async function dmarcCheck(values,{query=createDns()}={}){
  const domain=hostname(values.domain);
  const inspected=await dmarcPolicy(domain,query);
  return modelResult([['Finding',inspected.status],['Published at',inspected.source??'—'],['Published p= policy',inspected.policy??'—']],{text:inspected.record,table:{columns:['DNS name checked','Observation'],rows:inspected.checked},notes:['A published policy does not prove that a particular message passed DMARC. Review message authentication and alignment separately.',...(inspected.exact===false?['This record was located above the exact domain. Subdomain policy tags and receiver behavior can affect the effective action.']:[])]});
}
function dkimName(domain,selector){
  const raw=requiredText(selector,'a DKIM selector',128).trim().toLowerCase();
  if(!raw.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))) throw new InputError('Enter a DKIM selector using DNS label letters, digits, or hyphens.');
  return hostname(raw+'._domainkey.'+domain,true);
}
export async function dkimCheck(values,{query=createDns()}={}){
  const name=dkimName(hostname(values.domain),values.selector);
  const found=reliable(await query(name,'TXT'));
  const list=txtRecords(found,/(?:^|;)\s*(?:v\s*=\s*DKIM1\s*(?:;|$)|p\s*=)/i);
  let status='No DKIM key found', kind='—';
  if(list.length>1)status='Multiple DKIM keys';
  if(list.length===1){
    const {output,duplicates,malformed}=tags(list[0]);
    kind=output.get('k')??'rsa';
    let key=output.get('p');
    if(duplicates.length||malformed.length||key===undefined||(output.has('v')&&output.get('v')!=='DKIM1'))status='Malformed DKIM key record';
    else if(!key.trim())status='Key revoked';
    else {
      key=key.replace(/\s/g,'');
      try{
        const bytes=Uint8Array.from(atob(key),x=>x.charCodeAt(0));
        if(kind==='ed25519'&&bytes.length===32)status='Ed25519 key found';
        else if(kind==='rsa'){
          const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
          const imported=await crypto.subtle.importKey('spki',bytes,algorithm,false,['verify']);
          status=imported.algorithm.modulusLength<1024?'RSA key is shorter than 1024 bits':`RSA ${imported.algorithm.modulusLength}-bit key found`;
        }else status='Unsupported or invalid key type';
      }catch{status='Public key could not be parsed';}
    }
  }
  return modelResult([['Finding',status],['Public key type',kind],['DNS name',name]],{text:list.length===1?list[0]:undefined,table:recordsTable(found.all),notes:['This reads the public DNS key. A valid key alone does not verify that an email was signed by the matching private key.']});
}

export async function domainHealth(values,{query=createDns()}={}){
  const domain=hostname(values.domain);
  const selector=String(values.selector??'').trim();
  if(selector)dkimName(domain,selector);
  const runs=[['MX routing',()=>mxLookup({domain},{query})],['SPF policy',()=>spfCheck({domain},{query})],['DMARC policy',()=>dmarcCheck({domain},{query})]];
  if(selector)runs.push(['DKIM selector',()=>dkimCheck({domain,selector},{query})]);
  const results=await Promise.allSettled(runs.map(([,run])=>run()));
  const rows=results.map((item,i)=>{
    const response=item.status==='fulfilled'?item.value:null;
    const metrics=new Map(response?.metrics??[]);
    return [runs[i][0],metrics.get('Finding')??metrics.get('Routing status')??'Unavailable',metrics.get('Published at')??metrics.get('DNS name')??response?.notes?.[0]??'Try the individual checker.'];
  });
  if(!selector)rows.push(['DKIM selector','Not checked','Enter the selector from your email provider or the s= value in a DKIM-Signature header.']);
  return modelResult([['Domain',domain],['Checks completed',String(results.filter(x=>x.status==='fulfilled').length)],['Checks unavailable',String(results.filter(x=>x.status==='rejected').length)]],{table:{columns:['Check','Finding','Next detail'],rows},notes:['These are public configuration checks. A sample email header is needed to see what a receiving server actually reported.']});
}
