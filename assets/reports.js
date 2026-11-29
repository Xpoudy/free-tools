import {InputError,requiredText,MAX_FILE_SIZE,MAX_ROWS,showInteger as whole,
  showPercent as percent,ratio,csvDownload,modelResult as result} from './common.js';

const MAX_EXPANDED=8*1024*1024;
const MAX_REPORTS=20;
const decoder=new TextDecoder('utf-8',{fatal:true});

function decode(bytes) {
  try { return decoder.decode(bytes); }
  catch {throw new InputError('Use UTF-8 encoded DMARC reports.');}
}

async function expand(bytes,format,expected=MAX_EXPANDED) {
  if(typeof DecompressionStream!=='function') throw new InputError('This browser cannot decompress that format. Open the XML file directly.');
  let reader;
  try {
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    reader=stream.getReader();
  }catch{throw new InputError('This browser cannot decompress that format. Open the XML file directly.');}
  let total=0;
  const chunks=[];
  try{
    while(true){
      const next=await reader.read();
      if(next.done) break;
      total+=next.value.byteLength;
      if(total>MAX_EXPANDED||total>expected){
        await reader.cancel();
        throw new InputError('The archive expands beyond the report size limit.');
      }
      chunks.push(next.value);
    }
  }catch(error){
    if(error instanceof InputError) throw error;
    throw new InputError('The compressed report is incomplete or invalid.');
  }finally{reader.releaseLock();}
  const out=new Uint8Array(total);
  let offset=0;
  for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.byteLength;}
  return out;
}

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let x=i;
  for(let p=0;p<8;p++) x=(x&1)?(0xedb88320^(x>>>1)):(x>>>1);
  return x>>>0;
});
function crc32(bytes) {
  let crc=0xffffffff;
  for(const b of bytes) crc=crcTable[(crc^b)&255]^(crc>>>8);
  return (crc^0xffffffff)>>>0;
}

async function xmlFromZip(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=p=>view.getUint16(p,true), u32=p=>view.getUint32(p,true);
  const fail=()=>{throw new InputError('Use a regular ZIP archive with unencrypted XML files, or extract the XML and open it directly.');};
  let end=-1;
  for(let p=bytes.byteLength-22;p>=Math.max(0,bytes.byteLength-65557);p--){
    if(u32(p)===0x06054b50 && p+22+u16(p+20)===bytes.byteLength){end=p;break;}
  }
  if(end<0 || u16(end+4) || u16(end+6) || u16(end+8)!==u16(end+10)) fail();
  const count=u16(end+10), size=u32(end+12), start=u32(end+16);
  if(count>200 || start+size>end) fail();
  let cursor=start, sum=0;
  const reports=[];
  for(let i=0;i<count;i++){
    if(cursor+46>start+size || u32(cursor)!==0x02014b50) fail();
    const flag=u16(cursor+8), method=u16(cursor+10), checksum=u32(cursor+16);
    const compressed=u32(cursor+20), expanded=u32(cursor+24);
    const length=u16(cursor+28), extra=u16(cursor+30), comment=u16(cursor+32);
    const local=u32(cursor+42), next=cursor+46+length+extra+comment;
    if(next>start+size) fail();
    const name=new TextDecoder().decode(bytes.subarray(cursor+46,cursor+46+length));
    cursor=next;
    if(!/\.xml$/i.test(name) || name.startsWith('__MACOSX/')) continue;
    if((flag&1) || ![0,8].includes(method) || local+30>start || u32(local)!==0x04034b50
      || u16(local+8)!==method || (u16(local+6)&1)) fail();
    const body=local+30+u16(local+26)+u16(local+28);
    if(body+compressed>start || expanded>MAX_EXPANDED || sum+expanded>MAX_EXPANDED
      || reports.length>=MAX_REPORTS) fail();
    const raw=bytes.subarray(body,body+compressed);
    const data=method===0 ? raw : await expand(raw,'deflate-raw',expanded);
    if(data.byteLength!==expanded || crc32(data)!==checksum) fail();
    sum+=expanded;
    reports.push(decode(data));
  }
  if(!reports.length) throw new InputError('No XML reports were found inside the ZIP.');
  return reports;
}

async function readReportFile(file) {
  if(file.size>MAX_FILE_SIZE) throw new InputError('Use files up to 4 MB each.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(bytes[0]===0x1f&&bytes[1]===0x8b) return [decode(await expand(bytes,'gzip'))];
  if(bytes[0]===0x50&&bytes[1]===0x4b) return xmlFromZip(bytes);
  if(/\.(?:zip|gz)$/i.test(file.name)) throw new InputError('The file contents do not match its ZIP or GZIP extension.');
  return [decode(bytes)];
}

const direct=(element,name)=>Array.from(element?.children??[]).find(child=>child.localName===name);
const val=(element,name)=>direct(element,name)?.textContent.trim()??'';

function parseReport(input,DOM=globalThis.DOMParser) {
  const xml=requiredText(input,'DMARC report XML',MAX_EXPANDED);
  if(/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new InputError('XML declarations that define a document type or entities are not accepted.');
  const doc=new DOM().parseFromString(xml,'application/xml');
  if(doc.getElementsByTagName('parsererror').length||doc.documentElement.localName!=='feedback'){
    throw new InputError('That is not a readable DMARC aggregate report. Use an XML report with a feedback root.');
  }
  const root=doc.documentElement;
  const meta=direct(root,'report_metadata'), identity=direct(root,'policy_published');
  const reportId=val(meta,'report_id'), org=val(meta,'org_name')||'Unspecified';
  const domain=val(identity,'domain')||'Unspecified';
  const range=direct(meta,'date_range');
  const key=reportId ? JSON.stringify([org,reportId,domain,val(range,'begin'),val(range,'end')]) : null;
  const records=Array.from(root.children).filter(child=>child.localName==='record');
  if(!records.length) throw new InputError('The report contains no DMARC records.');
  if(records.length>MAX_ROWS) throw new InputError('Keep reports to 25,000 result rows or fewer.');
  const entries=records.map(record=>{
    const row=direct(record,'row'), ids=direct(record,'identifiers'), evaluated=direct(row,'policy_evaluated');
    const source=val(row,'source_ip');
    const count=val(row,'count');
    if(!source || !/^\d{1,9}$/.test(count) || Number(count)<1) throw new InputError('A report record is missing its source IP or a valid message count.');
    const readCheck=key=>['pass','fail'].includes(val(evaluated,key).toLowerCase()) ? val(evaluated,key).toLowerCase():'unknown';
    return [org,domain,source,val(ids,'header_from')||'Unspecified',Number(count),readCheck('spf'),readCheck('dkim'),
      val(evaluated,'disposition')||'Unspecified'];
  });
  return {key,entries};
}

export async function dmarcReports(input,{files={},DOM}={}) {
  const incoming=files.reports??[];
  if(incoming.length>MAX_REPORTS) throw new InputError('Open up to 20 report files.');
  const xml=[];
  if(String(input.xml??'').trim()) xml.push(input.xml);
  for(const file of incoming){
    xml.push(...await readReportFile(file));
    if(xml.length>MAX_REPORTS || xml.reduce((n,s)=>n+s.length,0)>MAX_EXPANDED){
      throw new InputError('Open up to 20 reports and 8 MB of unpacked XML per run.');
    }
  }
  if(!xml.length) throw new InputError('Open a DMARC XML, GZIP, or ZIP file, or paste report XML.');
  const seen=new Set(), rows=[];
  let duplicates=0, pass=0, fail=0, unknown=0;
  for(const text of xml){
    const parsed=parseReport(text,DOM);
    if(parsed.key&&seen.has(parsed.key)){duplicates++;continue;}
    if(parsed.key) seen.add(parsed.key);
    if(rows.length+parsed.entries.length>MAX_ROWS) throw new InputError('Keep the selected reports to 25,000 total result rows.');
    for(const entry of parsed.entries){
      rows.push(entry);
      if(entry[5]==='pass'||entry[6]==='pass') pass+=entry[4];
      else if(entry[5]==='fail'&&entry[6]==='fail') fail+=entry[4];
      else unknown+=entry[4];
    }
  }
  const bySource=new Map();
  for(const row of rows){
    const [,,ip,,count,spf,dkim]=row;
    if(!bySource.has(ip)) bySource.set(ip,[ip,0,0,0,0]);
    const source=bySource.get(ip);
    source[1]+=count;
    if(spf==='pass'||dkim==='pass') source[2]+=count;
    else if(spf==='fail'&&dkim==='fail') source[3]+=count;
    else source[4]+=count;
  }
  const sources=[...bySource.values()].sort((a,b)=>b[1]-a[1]);
  const columns=['Source IP','Messages','Aligned pass','Aligned fail','Unknown'];
  const columnsRaw=['Reporter','Published domain','Source IP','Header From','Messages','SPF alignment','DKIM alignment','Disposition'];
  return result([['Reports analyzed',whole(xml.length-duplicates)],['Messages',whole(pass+fail+unknown)],
    ['Aligned pass',whole(pass)],['Aligned fail',whole(fail)],['Aligned pass, known results',percent(ratio(pass,pass+fail))],
    ['Unknown alignment',whole(unknown)]],{
    table:{columns,rows:sources.slice(0,40),total:sources.length},
    downloads:[csvDownload('dmarc-sending-sources.csv',columns,sources),csvDownload('dmarc-report-records.csv',columnsRaw,rows)],
    notes:[duplicates?whole(duplicates)+' repeated report(s) skipped by reporter, report ID, published domain, and date range.':
      'These results summarize what reporting providers recorded.',
      'An aligned SPF or DKIM pass counts as a DMARC pass. Missing results are kept separate. Policy disposition is included in the raw record export.']});
}
