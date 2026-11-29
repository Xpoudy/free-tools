import {InputError,modelResult,requiredText} from './common.js';

const CODES=new Map([
  ['127.0.0.2','SBL listing'],['127.0.0.3','CSS listing'],['127.0.0.4','XBL listing'],['127.0.0.9','DROP listing'],
  ['127.0.0.10','PBL policy listing maintained by the network'],['127.0.0.11','PBL policy listing maintained by Spamhaus'],['127.0.0.30','BCL listing'],
  ['127.0.1.2','Low-reputation domain'],['127.0.1.4','Phishing-related domain'],['127.0.1.5','Malware-related domain'],['127.0.1.6','Botnet control domain'],
  ['127.0.1.102','Abused legitimate domain'],['127.0.1.103','Abused redirector'],['127.0.1.104','Abused domain used in phishing'],['127.0.1.105','Abused domain used by malware'],['127.0.1.106','Abused domain hosting botnet control'],
  ['127.0.1.255','Domain list cannot be queried with an IP address'],['127.255.255.250','Query key disabled'],['127.255.255.251','Invalid use of query key'],['127.255.255.252','Incorrect blocklist query name'],['127.255.255.254','Public resolver rejected'],['127.255.255.255','Query limit exceeded']
]);
const httpMap=new Map([1002,1003,1004,1009,1010,1011,1030,2002,2004,2005,2006,2102,2103,2104,2105,2106,256250,256251].map(n=>[String(n),n<2000?'127.0.0.'+(n-1000):n<3000?'127.0.1.'+(n-2000):'127.255.255.'+(n-256000)]));
const errorCodes=new Set(['127.0.1.255',...Array.from({length:6},(_,i)=>'127.255.255.'+(250+i))]);
export function blocklistDecode(values){
  const input=requiredText(values.codes,'a Spamhaus result or DNS status',3500);
  const codes=[...new Set(input.match(/\b(?:NXDOMAIN|NOERROR|SERVFAIL|REFUSED|TIMEOUT|\d{1,3}(?:\.\d{1,3}){3}|\d{4,6})\b/gi)??[])];
  if(!codes.length)throw new InputError('Paste a DNS code, HTTP result code, or status such as NXDOMAIN.');
  const rows=codes.slice(0,30).map(original=>{
    const code=httpMap.get(original)??original.toUpperCase();
    if(CODES.has(code))return [original,errorCodes.has(code)?'Lookup failed':'Listing reported',CODES.get(code)];
    if(code==='NXDOMAIN')return [original,'No listing returned','Check that the lookup used the correct list and a supported resolver.'];
    if(code==='NOERROR')return [original,'DNS query completed','Read the returned A records before drawing a conclusion.'];
    if(['SERVFAIL','REFUSED','TIMEOUT'].includes(code))return [original,'Lookup failed','The response cannot establish listing status.'];
    return [original,'Unrecognized','Confirm the list and code with the provider.'];
  });
  const count=status=>String(rows.filter(r=>r[1]===status).length);
  return modelResult([['Listing signals',count('Listing reported')],['Lookup errors',count('Lookup failed')],['Inputs interpreted',String(rows.length)]],{table:{columns:['Supplied value','Interpretation','Details'],rows},notes:['This decodes the responses you supply. Open the provider checker for a fresh result. A PBL entry is a sending policy signal and does not by itself show an incident.']});
}

export function emailSpamCheck(values){
  const subject=String(values.subject??'').trim();
  const draft=requiredText(values.message,'message text or HTML',120000);
  const html=/<(?:body|html|div|table|p|a|img)\b/i.test(draft);
  const visible=html?draft.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<!--[^]*?-->/g,' ').replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|amp|lt|gt|quot);/gi,' '):draft;
  const words=visible.match(/[\p{L}\p{N}]+/gu)??[];
  const distinct=new Set((draft.match(/https?:\/\/[^\s"'<>]+/gi)??[]).map(x=>x.replace(/[.,;!?]+$/,'')));
  const images=[...draft.matchAll(/<img\b[^>]*>/gi)];
  const missingAlt=images.filter(i=>!/\balt\s*=/i.test(i[0])).length;
  const issues=[];
  if(!subject)issues.push(['Subject','Add a subject that describes the message.']);
  if(/!{3,}|\?{3,}/.test(subject+' '+visible))issues.push(['Repeated punctuation','Check punctuation where the message looks hard to read.']);
  const allCaps=words.filter(w=>w.length>3&&/^[A-Z]+$/.test(w));
  if(allCaps.length>=3&&allCaps.length/words.length>.2)issues.push(['Capitalization','Many words are uppercase. Review emphasis and readability.']);
  if(distinct.size>=5)issues.push(['Many links','Check that every link is relevant and recognizable.']);
  if(missingAlt)issues.push(['Image alternative text',`${missingAlt} image tag${missingAlt===1?' has':'s have'} no alt attribute.`]);
  if(html&&images.length&&words.length<10)issues.push(['Image-heavy message','Provide readable text for recipients who block images.']);
  if(html&&/(?:<script\b|<iframe\b|\s(?:href|src)\s*=\s*["']?javascript:)/i.test(draft))issues.push(['Unsupported active content','Use standard links and email-compatible HTML.']);
  return modelResult([['Review items',String(issues.length)],['Readable words',String(words.length)],['Links found',String(distinct.size)],['Input',html?'HTML':'Plain text']],{table:{columns:['Finding','What to review'],rows:issues},notes:[issues.length?'Review each item in the context of your message.':'No issues were found by these specific rules.','A message-content check cannot determine sender reputation or predict inbox placement.']});
}
