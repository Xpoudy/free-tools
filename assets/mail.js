import {InputError,asciiDomain,emailFormat,requiredText,textList,showInteger as whole,
  csvDownload,modelResult as result} from './common.js';

export function parseHeaders(content) {
  const raw=requiredText(content,'message headers',300_000).replace(/^\uFEFF/,'').trimStart();
  const headerBlock=raw.split(/\r?\n\r?\n/,1)[0].trimEnd();
  const headers=new Map();
  let current=null, values=null;
  for(const line of headerBlock.split(/\r?\n/)){
    if(/^[ \t]/.test(line) && current){
      values[values.length-1]+=' '+line.trim();
      continue;
    }
    const match=line.match(/^([!-9;-~]+):[ \t]*(.*)$/);
    if(!match) throw new InputError('Paste raw email headers. A header line is missing its field name or colon.');
    current=match[1].toLowerCase();
    if(!headers.has(current)) headers.set(current,[]);
    values=headers.get(current);
    values.push(match[2].trim());
  }
  return headers;
}
function removeComments(text) {
  let depth=0, quoted=false, output='';
  for(let p=0;p<text.length;p++){
    const ch=text[p];
    if(ch==='\\' && (quoted || depth)){
      if(!depth) output+=ch+(text[p+1]??'');
      p++;
    }else if(!depth && ch==='"'){
      quoted=!quoted; output+=ch;
    }else if(!quoted && ch==='('){if(!depth) output+=' ';depth++;}
    else if(!quoted && ch===')' && depth) depth--;
    else if(!depth) output+=ch;
  }
  return output;
}

export function authentication(input) {
  const headers=parseHeaders(input.headers);
  const found=headers.get('authentication-results')??[];
  const identity=['from','return-path','reply-to'].flatMap(name=>{
    const values=headers.get(name);
    return values?.length ? [[{'from':'Visible From','return-path':'Return-Path','reply-to':'Reply-To'}[name],values.join(' / ')]]:[];
  });
  const rows=[];
  const methods=['spf','dkim','dmarc'];
  for(const raw of found){
    const clean=removeComments(raw);
    const chunks=clean.split(';');
    const server=chunks.shift().trim();
    for(const part of chunks){
      const match=part.match(/^\s*(spf|dkim|dmarc)(?:\/\d+)?\s*=\s*([a-z-]+)/i);
      if(!match) continue;
      const fields=[...part.matchAll(/\b(smtp\.(?:mailfrom|helo)|header\.(?:d|i|from))\s*=\s*("[^"]*"|[^;\s]+)/gi)];
      rows.push([match[1].toUpperCase(),match[2].toUpperCase(),
        fields.map(field=>field[1]+'='+field[2]).join(' ')||'No domain reported',server||'Unspecified']);
    }
  }
  const metrics=methods.map(method=>{
    const statuses=[...new Set(rows.filter(x=>x[0]===method.toUpperCase()).map(x=>x[1]))];
    return [method.toUpperCase(),statuses.join(' / ')||'Not reported'];
  });
  return result(metrics,{
    table:{columns:['Check','Reported result','Identity','Reporting server'],rows:rows.slice(0,100),total:rows.length},
    blocks:identity,
    notes:[found.length?'Use the results added by a receiving system you trust. Messages can contain several authentication reports; these values are not independently verified.' :
      'No Authentication-Results field was found. Open the original received message, then copy the full headers.',
      'A pass in these headers does not establish inbox placement.']});
}

function ipv4(value) {
  const parts=value.split('.');
  return parts.length===4 && parts.every(part=>/^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part)<=255);
}
function ipv6(value) {
  if(!value.includes(':') || !/^[a-f0-9:.]+$/i.test(value)) return false;
  try { return new URL('http://['+value+']/').hostname.startsWith('['); }catch {return false;}
}
function spfName(value) {
  const name=String(value).trim().toLowerCase();
  const normalized=name.endsWith('.')?name.slice(0,-1):name;
  if(asciiDomain(normalized)) return asciiDomain(normalized);
  const labels=normalized.split('.');
  if(normalized.length>253 || labels.length<2 || !/^[a-z0-9-]+$/.test(labels.at(-1))) return null;
  return labels.every(label=>/^(?!-)[a-z0-9_-]{1,63}(?<!-)$/.test(label)) ? normalized : null;
}
function domainSpec(value) {
  if(spfName(value)) return true;
  if(!value.includes('%')) return false;
  const expanded=value.replace(/%(?:\{[slodipvhcrt][0-9]*r?[.\-+,/_=]*\}|[%_\-])/gi,'placeholder');
  return Boolean(spfName(expanded));
}

function stripTXT(line) {
  const clean=line.trim();
  if(!clean.startsWith('"')) return clean;
  const tokens=[...clean.matchAll(/"([^"\\]*)"/g)];
  if(!tokens.length || clean.replace(/"[^"\\]*"/g,'').trim()) throw new InputError('Paste the SPF value or its quoted TXT chunks.');
  return tokens.map(x=>x[1]).join('');
}
function spfMethod(token) {
  const bare=token.replace(/^[+?~-]/,'');
  if(/^all$/i.test(bare)) return 'all';
  const mx=bare.match(/^(a|mx)(?::([^/]+))?(?:\/(\d+))?(?:\/\/(\d+))?$/i);
  if(mx){
    if((mx[2]&&!domainSpec(mx[2])) || (mx[3]&&Number(mx[3])>32) || (mx[4]&&Number(mx[4])>128)) {
      throw new InputError('Check the domain or address mask in '+token+'.');
    }
    return mx[1].toLowerCase();
  }
  const domain=bare.match(/^(include|exists|ptr)(?::(.+))?$/i);
  if(domain){
    const method=domain[1].toLowerCase();
    if((method!=='ptr'&&!domain[2]) || (domain[2]&&!domainSpec(domain[2]))) throw new InputError('Check the domain in '+token+'.');
    return method;
  }
  const ip=bare.match(/^(ip4|ip6):([^/]+)(?:\/(\d+))?$/i);
  if(ip){
    const version=ip[1].toLowerCase();
    if((version==='ip4'?!ipv4(ip[2]):!ipv6(ip[2])) || (ip[3]&&Number(ip[3])>(version==='ip4'?32:128))) {
      throw new InputError('Check the address or prefix in '+token+'.');
    }
    return version;
  }
  const mod=token.match(/^([a-z][\w.-]*)=(\S+)$/i);
  if(mod){
    const term=mod[1].toLowerCase();
    if(['redirect','exp'].includes(term) && !domainSpec(mod[2])) throw new InputError('Check the domain in '+token+'.');
    return term==='redirect' ? term : 'modifier';
  }
  throw new InputError('Unsupported or malformed SPF term: '+token.slice(0,120)+'.');
}

export function spf(input) {
  const raw=String(input.existing??'').trim();
  const lines=raw.split(/\r?\n/).filter(line=>line.trim());
  if(lines.length>1) throw new InputError('Enter one SPF record per DNS name. Merge duplicate SPF records only after reviewing their authorization rules.');
  const existing=lines.length?stripTXT(lines[0]):'';
  if(existing && !/^v=spf1(?:\s|$)/i.test(existing)) throw new InputError('Paste the SPF TXT value beginning with v=spf1.');
  const outside=String(input.final_policy??'keep');
  if(!['keep','~all','-all','?all','+all'].includes(outside)) throw new InputError('Choose a valid SPF final policy.');
  const terms=existing?existing.split(/\s+/).slice(1):[];
  if(terms.length>100) throw new InputError('Keep the draft within 100 SPF terms.');
  const current=terms.map(token=>({token,kind:spfMethod(token)}));
  const terminals=current.filter(row=>row.kind==='all');
  if(terminals.length>1 || (terminals.length && current.slice(current.indexOf(terminals[0])+1).some(row=>!['modifier','redirect'].includes(row.kind)))) {
    throw new InputError('Review the existing all rule. SPF mechanisms after all are never evaluated.');
  }
  for(const name of ['redirect','exp']){
    if(terms.filter(t=>t.toLowerCase().startsWith(name+'=')).length>1) throw new InputError('The SPF value includes more than one '+name+' modifier.');
  }
  const relevant=new Map();
  for(const token of terms){
    const m=token.match(/^([+?~-]?)include:(.+)$/i);
    if(m) relevant.set(spfName(m[2])||m[2].toLowerCase(),m[1]||'+');
  }
  const additions=[];
  for(const item of [...new Set(textList(input.includes).map(v=>v.toLowerCase()))]){
    const domain=spfName(item);
    if(!domain) throw new InputError('Enter a valid provider domain for each include. Do not paste include: or a URL.');
    if(relevant.has(domain)&&relevant.get(domain)!=='+') throw new InputError('The existing include for '+domain+' has a non-pass qualifier. Review it before adding that provider.');
    if(!relevant.has(domain)) additions.push('include:'+domain);
    relevant.set(domain,'+');
  }
  if(additions.length>100) throw new InputError('Keep the draft within 100 include additions.');
  const final=outside==='keep'?(terminals[0]?.token||''):outside;
  const mechanisms=current.filter(row=>!['all','modifier','redirect'].includes(row.kind)).map(row=>row.token);
  const modifiers=terms.filter(t=>/^[a-z][\w.-]*=/i.test(t));
  if(!existing && !additions.length && !final) throw new InputError('Enter an SPF record, an authorized provider domain, or a final policy.');
  const all=['v=spf1',...mechanisms,...additions,...(final?[final]:[]),...modifiers];
  const record=all.join(' ');
  if(record.length>4096) throw new InputError('The draft exceeds 4,096 characters. Review the sending sources.');
  const lookups=all.slice(1).filter(t=>['include','a','mx','ptr','exists','redirect'].includes(spfMethod(t))).length;
  const notes=[
    'This counts DNS-using terms visible in the pasted value. Includes and redirects can contain further DNS lookups. Verify the complete record with your DNS provider.',
    'Publish one SPF policy at a given DNS name. Confirm that every listed source is authorized before publishing.',
  ];
  if(final==='all'||final==='+all') notes.unshift('This final policy authorizes any sender. Review it before publishing.');
  if(final && current.some(row=>row.kind==='redirect')) notes.unshift('A redirect modifier has no effect when the policy contains all.');
  if(lookups>10) notes.unshift('The pasted policy already shows more than 10 DNS-using terms before considering nested records.');
  if(record.length>255) notes.push('This value exceeds one DNS TXT character-string. Use your provider’s instructions to publish it as a single TXT record with joined chunks.');
  return result([['Draft length',whole(record.length)+' characters'],['Visible DNS-using terms',whole(lookups)],['New includes',whole(additions.length)]],
    {text:record,notes});
}

export function dmarc(input) {
  const domain=asciiDomain(input.domain_name);
  if(!domain) throw new InputError('Enter a public domain, such as example.com.');
  const policy=String(input.policy??''), subdomain=String(input.subdomain_policy??'inherit');
  const policies=['none','quarantine','reject'];
  if(!policies.includes(policy)||!['inherit',...policies].includes(subdomain)) throw new InputError('Choose a valid DMARC policy.');
  const spfAlignment=String(input.spf_alignment??'r'), dkimAlignment=String(input.dkim_alignment??'r');
  if(!['r','s'].includes(spfAlignment)||!['r','s'].includes(dkimAlignment)) throw new InputError('Choose relaxed or strict alignment.');
  const recipients=[];
  const seenRecipients=new Set();
  for(const value of textList(input.report_addresses)){
    const email=value.replace(/^mailto:/i,'').trim();
    const verdict=emailFormat(email);
    if(!verdict.key||/[;!,]/.test(email)) throw new InputError('Enter one standard aggregate report email address per line.');
    if(!seenRecipients.has(verdict.key)){
      seenRecipients.add(verdict.key);
      recipients.push(email.slice(0,email.lastIndexOf('@'))+'@'+verdict.domain);
    }
  }
  if(recipients.length>10) throw new InputError('Use up to 10 aggregate report recipients.');
  const tags=['v=DMARC1','p='+policy];
  if(subdomain!=='inherit') tags.push('sp='+subdomain);
  tags.push('aspf='+spfAlignment,'adkim='+dkimAlignment);
  if(recipients.length) tags.push('rua='+recipients.map(email=>{
    const at=email.lastIndexOf('@');
    return 'mailto:'+encodeURIComponent(email.slice(0,at))+email.slice(at);
  }).join(','));
  const record=tags.join('; ')+';';
  const name='_dmarc.'+domain;
  const notes=[
    'Publish as one TXT record at the indicated name. Test SPF, DKIM and DMARC alignment from every legitimate sending service before changing enforcement.',
    'Reporting domains outside your organization may need DNS authorization. Check that the reporting mailbox can accept reports and that sharing is appropriate.',
  ];
  if(record.length>255) notes.push('The value exceeds one DNS TXT character-string. Follow your provider’s instructions for joined chunks in one record.');
  return result([['DNS name',name],['Record type','TXT'],['Policy',policy],['Report recipients',whole(recipients.length)]],
    {text:record,notes});
}

function HTTPSurl(text) {
  try{
    if(/\s/.test(text)) return false;
    const parsed=new URL(text);
    return parsed.protocol==='https:' && !parsed.username && !parsed.password && !parsed.hash && !!parsed.hostname
      && /^https:\/\//i.test(text);
  }catch{return false;}
}

export function unsubscribe(input) {
  const headers=parseHeaders(input.headers);
  const unsubscribeHeaders=headers.get('list-unsubscribe')??[];
  const postHeaders=headers.get('list-unsubscribe-post')??[];
  const all=unsubscribeHeaders.flatMap(value=>[...value.matchAll(/<([^<>]+)>/g)].map(match=>match[1].trim()));
  const https=all.filter(HTTPSurl);
  const mailto=all.filter(value=>/^mailto:/i.test(value));
  const validPost=postHeaders.length===1 && /^List-Unsubscribe=One-Click$/.test(postHeaders[0]);
  const cover=(headers.get('dkim-signature')??[]).some(sig=>{
    const h=sig.match(/(?:^|;)\s*h\s*=\s*([^;]+)/i);
    const fields=new Set((h?.[1]??'').split(':').map(x=>x.trim().toLowerCase()));
    return fields.has('list-unsubscribe') && fields.has('list-unsubscribe-post');
  });
  const plainHttp=all.some(value=>/^http:/i.test(value));
  const complete=unsubscribeHeaders.length===1 && https.length===1 && !plainHttp && validPost && cover;
  return result([['Header review',complete?'Required fields present':'Needs review'],
    ['HTTPS endpoints',whole(https.length)],['Valid one-click POST field',validPost?'Present':'Missing or invalid'],
    ['Both fields listed on a DKIM signature',cover?'Listed':'Not listed']],{
    table:{columns:['Header check','What the paste contains'],rows:[
      ['List-Unsubscribe',unsubscribeHeaders.length===1?(https.length===1&&!plainHttp?'One HTTPS URL is present.':'Use one HTTPS URL and remove any plain HTTP URL.'):
        unsubscribeHeaders.length?'More than one field.':'Missing.'],
      ['List-Unsubscribe-Post',validPost?'List-Unsubscribe=One-Click':(postHeaders.join(' / ')||'Missing.')],
      ['DKIM coverage',cover?'A signature lists both headers. Cryptographic verification is separate.':'No signature lists both headers.'],
      ['Mailto entries',whole(mailto.length)]
    ]},notes:['This tool reads headers without requesting URLs or changing subscriptions. It cannot verify endpoint behavior or DKIM signatures.',
      'Test the receiving inbox action and confirm it prevents later marketing to the test contact.']});
}

function bounceMeaning(smtp,enhanced,line){
  if(enhanced==='5.1.1') return ['Invalid recipient','Confirm the address. Keep confirmed invalid addresses out of later sends.'];
  if(enhanced==='5.7.26'||enhanced==='5.7.515') return ['Authentication or sender policy','Inspect SPF, DKIM and DMARC for the actual message. Read the receiving provider’s explanation.'];
  if(enhanced && /^(?:[45])\.2\.2$/.test(enhanced)) return ['Mailbox capacity','Read the recipient server’s retry guidance and check whether the mailbox can receive mail.'];
  if(enhanced && /^[45]\.7\./.test(enhanced)) return ['Security or provider policy','Read the full provider response. Check sender authentication, permission and any stated restrictions.'];
  if(enhanced && /^[45]\.1\./.test(enhanced)) return ['Address or routing','Check which address or route the full response names before changing the list.'];
  if(smtp===421||enhanced?.startsWith('4.')) return ['Temporary delivery failure','Check queue and provider status. Use bounded retries according to your service’s policy.'];
  if(/\b(?:user unknown|no such (?:user|mailbox)|recipient not found)\b/i.test(line)) return ['Likely invalid recipient','Confirm the recipient address against the provider’s full response.'];
  if(smtp && smtp>=500) return ['Rejected attempt','Read the provider’s reason and correct it before retrying.'];
  if(smtp && smtp>=400) return ['Temporary delivery failure','Check the queue and the provider’s stated retry behavior.'];
  return ['Provider-specific failure','Check the full delivery notice or provider help for the stated reason.'];
}

export function bounce(input) {
  const raw=requiredText(input.response,'an SMTP response',120_000);
  const logs=raw.split(/\r?\n/).filter(line=>line.trim());
  const rows=[];
  let temporary=0, permanent=0;
  const seen=new Set();
  for(const line of logs){
    const enhanced=line.match(/(?<![\d.])([45]\.[0-9]{1,3}\.[0-9]{1,3})(?![\d.])/);
    const regular=line.match(/(?:^|\s|[:=(])([45][0-5]\d)(?=(?:[\s-]|$))/);
    if(!regular&&!enhanced) continue;
    const smtp=regular?Number(regular[1]):null, code=enhanced?.[1];
    const id=String(smtp??'')+' '+String(code??'')+' '+line.trim();
    if(seen.has(id)) continue;
    seen.add(id);
    const mismatch=smtp&&code&&String(smtp)[0]!==code[0];
    const replyClass=smtp?String(smtp)[0]:code[0];
    const permanence=replyClass==='4'?'Temporary':'Permanent';
    if(permanence==='Temporary') temporary++; else permanent++;
    const [meaning,action]=bounceMeaning(smtp,code,line);
    rows.push([smtp??'—',code??'—',mismatch?permanence+' · conflicting codes':permanence,meaning,action]);
  }
  if(!rows.length) throw new InputError('No SMTP 4xx or 5xx code was found. Paste the actual failure line, such as 550 5.1.1.');
  const columns=['SMTP','Enhanced status','Failure class','Likely area','First check'];
  return result([['Failure lines',whole(rows.length)],['Temporary',whole(temporary)],['Permanent',whole(permanent)]],{
    table:{columns,rows:rows.slice(0,60),total:rows.length},
    downloads:[csvDownload('smtp-bounce-explanations.csv',columns,rows)],
    notes:['Codes describe delivery attempts. Provider wording is important, and a permanent policy rejection is different from an invalid recipient.']});
}
