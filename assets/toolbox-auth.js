import {InputError,modelResult,requiredText} from './common.js';
import {hostname,createDns,tags,unquoteTxt,reverseName,spfCheck,dkimCheck,dmarcCheck,ptrLookup} from './dns.js';
import {brief,check,count,integer,lines,tabular,file,jsonInput} from './toolbox-data.js';
const encoder=new TextEncoder();
const b64=bytes=>btoa(Array.from(new Uint8Array(bytes),x=>String.fromCharCode(x)).join(''));
function bytes64(raw){
  try{return Uint8Array.from(atob(String(raw).replace(/\s/g,'')),x=>x.charCodeAt(0));}
  catch{throw new InputError('The supplied Base64 key or signature is malformed.');}
}
function lookupReply(r){
  check(!r.truncated&&[0,3].includes(r.status),'The resolver did not return a complete result. Try again.');
  return r.records.map(x=>unquoteTxt(x.data));
}
function tagDetails(records,tag,version){return records.filter(x=>new RegExp(`^${tag}\\s*=\\s*${version}(?:\\s*;|$)`,'i').test(x));}
function hostList(value){
  return lines(requiredText(value,'one or more MX hostnames',12000)).map(x=>x.startsWith('*.')?'*.'+hostname(x.slice(2)):hostname(x));
}
export function mtaPolicy(v){
  const mode=v.mode;
  check(['testing','enforce','none'].includes(mode),'Choose a policy mode.');
  const max=integer(v,'max_age',0,31557600);
  const pattern=mode==='none'&&!v.mx?[]:hostList(v.mx);
  const checks=[];
  if(v.policy){
    const rows=lines(v.policy).map(line=>line.match(/^([^:]+):\s*(.+)$/));
    const groups=new Map();
    for(const row of rows){if(!row){checks.push(['Policy line','Missing key or value']);continue;}
      const id=row[1].toLowerCase();groups.set(id,[...(groups.get(id)??[]),row[2]]);
    }
    if(rows[0]?.[1]!=='version'||groups.get('version')?.join('')!=='STSv1')checks.push(['Version','The first line must be version: STSv1']);
    const modeFromPolicy=groups.get('mode')??[];
    if(modeFromPolicy.length!==1||!['testing','enforce','none'].includes(modeFromPolicy[0]))checks.push(['Mode','Include one supported mode']);
    const age=groups.get('max_age')??[];
    if(age.length!==1||!/^\d+$/.test(age[0])||Number(age[0])>31557600)checks.push(['Maximum age','Provide one integer from 0 to 31,557,600']);
    const mx=groups.get('mx')??[];
    if(modeFromPolicy[0]!=='none'&&!mx.length)checks.push(['MX patterns','This mode needs at least one MX pattern']);
    const valid=[];
    for(const name of mx){try{valid.push(hostList(name)[0]);}catch{checks.push(['MX pattern','Invalid host '+name]);}}
    for(const host of pattern.filter(x=>!x.startsWith('*.'))){
      if(modeFromPolicy[0]!=='none'&&!valid.some(p=>p.startsWith('*.')?host.endsWith(p.slice(1))&&host.split('.').length===p.split('.').length:host===p))checks.push(['MX coverage',host+' does not match a supplied policy pattern']);
    }
  }
  const policy=['version: STSv1','mode: '+mode,...[...new Set(pattern)].map(x=>'mx: '+x),'max_age: '+max].join('\n')+'\n';
  return modelResult([['Mode',mode],['MX patterns',count(new Set(pattern).size)],['Pasted policy findings',v.policy?count(checks.length):'No policy supplied']],{text:policy,table:{columns:['Area','Finding'],rows:checks},downloads:[file('mta-sts.txt',policy)],notes:['A published policy also requires a corresponding DNS assertion and an HTTPS endpoint. This tool builds the file and reads the text you supply.']});
}
export async function tlsRecord(v,{query=createDns()}={}){
  const domain=hostname(v.domain), name='_smtp._tls.'+domain;
  const records=tagDetails(lookupReply(await query(name,'TXT')),'v','TLSRPTv1');
  const status=records.length===0?'Record missing':records.length>1?'Multiple records':'Record found';
  const parsed=tags(records[0]??'');
  const rows=(parsed.output.get('rua')??'').split(',').map(x=>x.trim()).filter(Boolean).map(url=>[url,/^mailto:[^@\s]+@[^@\s]+$|^https:\/\/[^\s]+$/i.test(url)?'Supported scheme':'Review URI']);
  return modelResult([['DNS name',name],['Status',status],['Report destinations',count(rows.length)]],{text:records.join('\n')||undefined,table:{columns:['URI','Review'],rows},notes:[...(!rows.length&&records.length?['Add at least one destination in rua.']:[]),...(parsed.duplicates.length||parsed.malformed.length?['The record contains duplicate or malformed tags.']:[]),'Destinations are read from public DNS. This tool does not send a test report.']});
}
export async function tlsReport(v,{files={}}={}){
  let raw=v.report;
  const upload=files.upload?.[0];
  if(upload){
    check(upload.size<=4e6,'Use a report smaller than 4 MB.');
    if(/\.gz$/i.test(upload.name)){
      check(globalThis.DecompressionStream,'Your browser cannot open gzip. Unpack the report and select the JSON.');
      const reader=upload.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
      const decoder=new TextDecoder('utf-8',{fatal:true});
      let total=0;
      raw='';
      try{
        for(;;){const {value,done}=await reader.read();if(done)break;total+=value.length;if(total>8e6){await reader.cancel();throw new Error('too large');}raw+=decoder.decode(value,{stream:true});}
        raw+=decoder.decode();
      }catch{throw new InputError('The gzip file is invalid or expands beyond 8 MB.');}
    }else raw=await upload.text();
  }
  const data=jsonInput(raw,'a TLS reporting JSON file');
  check(Array.isArray(data?.policies)&&data.policies.length<=300,'Expected up to 300 entries under policies in a TLS reporting JSON file.');
  let success=0,failed=0;
  const rows=[];
  const amount=x=>Number.isSafeInteger(x)&&x>=0?x:0;
  for(const p of data.policies){
    if(!p||typeof p!=='object')continue;
    success+=amount(p.summary?.['total-successful-session-count']);
    failed+=amount(p.summary?.['total-failure-session-count']);
    for(const entry of (Array.isArray(p['failure-details'])?p['failure-details']:[]).slice(0,300)){
      if(!entry||typeof entry!=='object')continue;
      rows.push([p.policy?.['policy-domain']??'',entry['receiving-mx-hostname']??'',entry['result-type']??'Unspecified',amount(entry['failed-session-count'])]);
      if(rows.length>=12000)throw new InputError('The report contains too many detail entries. Try a smaller file.');
    }
  }
  return tabular([['Reporting organization',String(data['organization-name']??'Unknown')],['Successful sessions',count(success)],['Failed sessions',count(failed)]],['Policy domain','Receiving MX','Failure type','Count'],rows,'smtp-tls-report.csv',['Totals come from the report summary. Detail rows can cover only a subset of failures.']);
}
export async function bimiRecord(v,{query=createDns()}={}){
  const domain=hostname(v.domain);
  const selector=String(v.selector||'default').trim();
  check(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(selector),'Enter a single DNS label as the BIMI selector.');
  const name=hostname(selector+'._bimi.'+domain,true);
  const records=tagDetails(lookupReply(await query(name,'TXT')),'v','BIMI1');
  const {output,duplicates,malformed}=tags(records[0]??'');
  const logo=output.get('l')??'';
  const certainty=records.length!==1?(records.length?'Multiple BIMI records':'No BIMI record'):duplicates.length||malformed.length?'Malformed BIMI record':!logo?'Logo URL empty':!/^https:\/\/\S+$/i.test(logo)?'Review the logo URL':'Logo URL found';
  return modelResult([['DNS name',name],['Status',certainty],['Certificate URL',output.get('a')||'Not supplied']],{text:records.join('\n')||undefined,notes:['This checks the TXT record. The SVG, certificate, and recipient provider requirements can affect whether a logo appears.']});
}
export function bimiSvg(v){
  const svg=requiredText(v.svg,'SVG text',150000);
  check(!/<!DOCTYPE|<!ENTITY/i.test(svg),'Remove the document type and entity declarations before checking the file.');
  const doc=new DOMParser().parseFromString(svg,'image/svg+xml');
  const root=doc.documentElement;
  check(root.localName==='svg'&&!doc.querySelector('parsererror')&&root.namespaceURI==='http://www.w3.org/2000/svg','Enter a valid SVG document.');
  const issues=[];
  if(root.getAttribute('baseProfile')!=='tiny-ps')issues.push(['Profile','Use baseProfile="tiny-ps".']);
  if(root.getAttribute('version')!=='1.2')issues.push(['Version','Use SVG version 1.2.']);
  const view=(root.getAttribute('viewBox')??'').trim().split(/[\s,]+/).map(Number);
  if(view.length!==4||view.some(x=>!Number.isFinite(x))||view[2]<=0||view[3]!==view[2])issues.push(['Canvas','Use a positive square viewBox.']);
  if(!root.querySelector('title')?.textContent.trim())issues.push(['Title','Add a short logo title.']);
  for(const item of root.querySelectorAll('*')){
    if(['script','foreignObject','image','text','animate','animateTransform','set','video','audio'].includes(item.localName))issues.push([item.localName,'Review BIMI support for this element.']);
    for(const attr of item.attributes){if(/^on/i.test(attr.name)||(/^(?:href|xlink:href)$/i.test(attr.name)&&!attr.value.startsWith('#'))||/url\s*\(\s*["']?(?!#)[^)]/i.test(attr.value))issues.push([attr.name,'Remove external resources or active attributes.']);}
    if(issues.length>=100)break;
  }
  return tabular([['Findings',count(issues.length)],['Analyzed bytes',count(encoder.encode(svg).length)]],['Check','Finding'],issues,null,['This checks common BIMI SVG requirements. A provider can also validate certification and branding independently.']);
}
const rsa={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
export async function dkimGenerate(v){
  const domain=hostname(v.domain);
  const selector=String(v.selector??'').trim();
  check(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(selector),'Enter a single DKIM selector label.');
  check(globalThis.crypto?.subtle,'Open this tool over HTTPS in a current browser to generate a key.');
  const pair=await crypto.subtle.generateKey({...rsa,modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
  const publicKey=b64(await crypto.subtle.exportKey('spki',pair.publicKey));
  const privateKey=b64(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).match(/.{1,64}/g).join('\n');
  const record='v=DKIM1; k=rsa; p='+publicKey;
  return modelResult([['DNS hostname',selector+'._domainkey.'+domain],['RSA key','2,048 bits']],{text:record,downloads:[file('dkim-private.pem','-----BEGIN PRIVATE KEY-----\n'+privateKey+'\n-----END PRIVATE KEY-----\n'),file('dkim-public-record.txt',record+'\n')],notes:['Keep the private PEM on the signing system. Publish only the public record. If your email provider manages signing, use the selector and record it assigns instead.']});
}
function messageParts(raw){
  const message=raw.replace(/\r?\n/g,'\r\n');
  const separator=message.indexOf('\r\n\r\n');
  check(separator>0,'Separate the message headers and body with a blank line.');
  const headers=message.slice(0,separator).split(/\r\n(?![ \t])/).map(line=>{
    const index=line.indexOf(':');
    return {name:line.slice(0,index).toLowerCase(),line,index};
  });
  check(headers.every(x=>x.index>0&&/^[!-9;-~]+$/.test(x.name)),'The message contains a malformed header.');
  return {headers,body:message.slice(separator+4)};
}
const canonHeader=(line,mode)=>{
  if(mode==='simple')return line;
  const index=line.indexOf(':');
  return line.slice(0,index).trim().toLowerCase()+':'+line.slice(index+1).replace(/\r\n/g,'').replace(/[ \t]+/g,' ').trim();
};
function canonBody(raw,mode){
  let body=raw;
  if(mode==='relaxed')body=body.split('\r\n').map(s=>s.replace(/[ \t]+$/,'').replace(/[ \t]+/g,' ')).join('\r\n');
  body=body.replace(/(?:\r\n)+$/,'');
  return body?body+'\r\n':mode==='simple'?'\r\n':'';
}
export async function dkimVerify(v){
  const raw=requiredText(v.message,'a complete RFC 5322 email',1000000);
  const {headers,body}=messageParts(raw);
  const signature=headers.find(x=>x.name==='dkim-signature');
  check(signature,'The message does not contain a DKIM-Signature header.');
  const {output,duplicates,malformed}=tags(signature.line.slice(signature.index+1).replace(/\r\n[ \t]+/g,' '));
  check(!duplicates.length&&!malformed.length&&output.get('a')==='rsa-sha256','This version verifies RSA-SHA256 signatures with valid tag syntax.');
  for(const name of ['d','s','h','b','bh'])check(output.get(name),'The signature is missing the '+name+' tag.');
  const [modeHeader,modeBody='simple']=(output.get('c')??'simple/simple').split('/');
  check(['simple','relaxed'].includes(modeHeader)&&['simple','relaxed'].includes(modeBody),'Use a message signed with simple or relaxed canonicalization.');
  const decoded=encoder.encode(canonBody(body,modeBody));
  const size=output.get('l');
  check(size===undefined||(/^\d+$/.test(size)&&Number(size)<=decoded.length),'The signature specifies an invalid body length.');
  const bodyHash=b64(await crypto.subtle.digest('SHA-256',size===undefined?decoded:decoded.slice(0,Number(size))));
  if(bodyHash!==output.get('bh').replace(/\s/g,''))return modelResult([['Signature result','Body hash mismatch'],['Signing domain',output.get('d')],['Selector',output.get('s')]],{notes:['Use the original message file without forwarding it or editing line breaks.']});
  const source=requiredText(v.key,'the corresponding public key',12000).trim();
  const record=source.startsWith('-----')?source.replace(/-----[^-]+-----/g,''):source.includes('p=')?tags(source).output.get('p'):source;
  check(record?.trim(),'The supplied public key is empty.');
  let key;
  try{key=await crypto.subtle.importKey('spki',bytes64(record),rsa,false,['verify']);}
  catch{throw new InputError('Supply the matching RSA public key as a DNS p= value or a public PEM.');}
  const list=output.get('h').split(':').map(x=>x.trim().toLowerCase());
  check(list.includes('from')&&headers.some(x=>x.name==='from'),'The signature must include the message’s From header.');
  const used=new Set([signature]);
  const signed=[];
  for(const name of list){
    const item=headers.findLast(h=>h.name===name&&!used.has(h));
    if(item){used.add(item);signed.push(canonHeader(item.line,modeHeader)+'\r\n');}
  }
  const without=signature.line.replace(/(^|;)\s*b\s*=([^;]*)/i,match=>match.slice(0,match.indexOf('=')+1));
  signed.push(canonHeader(without,modeHeader));
  const okay=await crypto.subtle.verify(rsa,key,bytes64(output.get('b')),encoder.encode(signed.join('')));
  const expired=output.has('x')&&/^\d+$/.test(output.get('x'))&&Number(output.get('x'))*1000<Date.now();
  return modelResult([['Signature result',okay?(expired?'Signature matches, but expired':'Signature matches'):'Signature mismatch'],['Signing domain',output.get('d')],['Selector',output.get('s')]],{notes:[size===undefined?'The full canonicalized body was tested.':'The signature explicitly covers only part of the body.','The supplied key determines the result. Consult DNS to verify that the key is published for this selector.']});
}
export function alignment(v){
  const from=hostname(v.from_domain);
  const parent=hostname(v.from_org);
  const mode=v.mode;
  check(['strict','relaxed'].includes(mode),'Choose an alignment mode.');
  const contains=(domain,org)=>domain===org||domain.endsWith('.'+org);
  check(contains(from,parent),'The From domain must match or be under its supplied organization domain.');
  const rows=[];
  const outcomes=[];
  for(const [label,d,o] of [['SPF',v.spf_domain,v.spf_org],['DKIM',v.dkim_domain,v.dkim_org]]){
    if(!d){rows.push([label,'Not supplied','—']);continue;}
    const domain=hostname(d),org=mode==='strict'?domain:hostname(o);
    check(contains(domain,org),label+' domain does not belong to its supplied organization domain.');
    const match=mode==='strict'?domain===from:org===parent;
    outcomes.push(match);
    rows.push([label,match?'Aligned':'Not aligned',domain]);
  }
  check(outcomes.length>0,'Supply an SPF or DKIM identity that already passed authentication.');
  return tabular([['Simulated DMARC result',outcomes.some(Boolean)?'Passes alignment':'Fails alignment'],['Alignment mode',mode]],['Authenticated identity','Alignment','Domain'],rows,null,['Use the SPF or DKIM identity only if it passed authentication. Organizational domains are supplied by you for the relaxed simulation.']);
}
export async function dane(v,{query=createDns()}={}){
  const host=hostname(v.host);
  const name='_25._tcp.'+host;
  const reply=await query(name,'TLSA','Google',true);
  const records=lookupReply(reply);
  const rows=records.map(x=>{const [usage,selector,matching,...association]=x.trim().split(/\s+/);return [usage??'',selector??'',matching??'',association.join('')];});
  return tabular([['TLSA records',count(rows.length)],['Resolver validated',reply.ad?'Yes':'No']],['Usage','Selector','Matching type','Association data'],rows,null,['This looks up published TLSA records for SMTP on port 25. Checking a mail server’s certificate requires a separate TLS connection.']);
}
export async function providerReadiness(v,{query=createDns()}={}){
  const domain=hostname(v.domain);
  const selector=String(v.selector??'').trim();
  const jobs=[['SPF',()=>spfCheck({domain},{query})],['DKIM',()=>dkimCheck({domain,selector},{query})],['DMARC',()=>dmarcCheck({domain},{query})]];
  if(v.ip){reverseName(v.ip);jobs.push(['PTR',()=>ptrLookup({ip:v.ip},{query})]);}
  const settled=await Promise.allSettled(jobs.map(([,run])=>run()));
  const rows=settled.map((run,i)=>{
    if(run.status==='rejected')return [jobs[i][0],'Could not verify'];
    const m=new Map(run.value.metrics);
    return [jobs[i][0],m.get('Finding')??`${m.get('Forward matches')} forward-confirmed PTR matches`];
  });
  const sample=String(v.header??'');
  rows.push(['One-click unsubscribe',sample?(/(?:^|\n)List-Unsubscribe:\s*<https:\/\//im.test(sample)&&/(?:^|\n)List-Unsubscribe-Post:\s*List-Unsubscribe=One-Click\b/im.test(sample)?'Appears in supplied header':'Review supplied header'):'Supply a header to check']);
  return tabular([['Sending domain',domain],['Checks shown',count(rows.length)]],['Requirement','Observation'],rows,null,['Gmail, Yahoo, and Outlook use their own thresholds and additional rules. These configuration observations do not represent a provider’s compliance verdict.']);
}
