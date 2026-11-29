import {InputError,parseCSV,columnIndex,keyFor,emailFormat,asciiDomain,requiredText,textList,
  showInteger as whole,showPercent as percent,ratio,csvDownload,modelResult as result} from './common.js';

function sampleTable(columns,rows) {
  return {columns,rows:rows.slice(0,40),total:rows.length};
}
const count=(label,list)=>[label,whole(list.length)];
const EMPTY = '—';

export function preflight(input) {
  const file=parseCSV(input.csv,{loose:true});
  const required=[...new Set(textList(input.required_columns).map(x=>x.toLowerCase()))];
  const missing=required.filter(name=>!file.columns.some(column=>column.toLowerCase()===name));
  const requiredIndices=required.filter(name=>!missing.includes(name)).map(name=>columnIndex(file.columns,name));
  const email=columnIndex(file.columns,input.email_column,true);
  const seen=new Set();
  const width=new Set(file.widthIssues.map(row=>row.line));
  const issues=[];
  let fixedWidth=0, blank=0, invalid=0, review=0, duplicates=0;
  for(const row of file.records){
    const list=[];
    if(width.has(row.line)){
      fixedWidth++;
      list.push('Expected '+file.columns.length+' cells; found '+row.cells.length+'.');
    }
    const absent=requiredIndices.filter(i=>!row.cells[i]?.trim()).map(i=>file.columns[i]);
    if(absent.length){blank++;list.push('Missing '+absent.join(', ')+'.');}
    const address=email>=0 ? row.cells[email]?.trim() : '';
    if(address){
      const check=emailFormat(address);
      if(check.status==='Invalid'){invalid++;list.push(check.note);}
      if(check.status==='Review'){review++;list.push(check.note);}
      const key=check.key??keyFor(address);
      if(seen.has(key)){duplicates++;list.push('Repeated address.');}
      seen.add(key);
    }
    if(list.length) issues.push([row.line,address??'',list.join(' ')]);
  }
  const columns=['Source line','Email','What to review'];
  return result([count('Data rows',file.records),count('Rows needing review',issues),count('Missing columns',missing),
    ['Wrong-width rows',whole(fixedWidth)],['Blank required fields',whole(blank)],
    ['Invalid email formats',whole(invalid)],['Emails to review',whole(review)],['Repeated emails',whole(duplicates)]],{
    table:sampleTable(columns,issues),
    downloads:issues.length ? [csvDownload('csv-preflight-issues.csv',columns,issues)] : [],
    notes:[missing.length ? 'Missing required columns: '+missing.join(', ')+'.' : 'All requested column names are present.',
      'Source lines refer to physical lines in the input, including quoted cells that span lines. Address checks cover format only.']});
}

export function deduplicate(input) {
  const {columns,records}=parseCSV(input.csv);
  const key=columnIndex(columns,input.key_column);
  const strategy=input.keep;
  if(!['first','last','complete'].includes(strategy)) throw new InputError('Choose which duplicate record to keep.');
  const grouped=new Map();
  const retained=new Set();
  let blanks=0;
  for(const record of records){
    const value=keyFor(record.cells[key],input.match_case==='yes');
    if(!value){retained.add(record);blanks++;continue;}
    if(!grouped.has(value)) grouped.set(value,[]);
    grouped.get(value).push(record);
  }
  const filled=row=>row.cells.filter(v=>v.trim()).length;
  const log=[];
  for(const [value,group] of grouped){
    let winner=group[0];
    if(strategy==='last') winner=group.at(-1);
    if(strategy==='complete'){
      let best=filled(winner);
      for(const other of group.slice(1)){
        const score=filled(other);
        if(score>best){winner=other;best=score;}
      }
    }
    retained.add(winner);
    for(const item of group) if(item!==winner) log.push([value,item.line,winner.line]);
  }
  const clean=records.filter(record=>retained.has(record)).map(record=>record.cells);
  const audit=['Matched value','Removed source line','Kept source line'];
  return result([count('Rows before',records),count('Rows after',clean),count('Duplicate rows removed',log),['Blank keys kept',whole(blanks)]],{
    table:sampleTable(audit,log),
    downloads:[csvDownload('deduplicated-contacts.csv',columns,clean),csvDownload('duplicate-audit.csv',audit,log)],
    notes:['Blank keys are kept because they may belong to different people. Ties for the most complete row keep the first record.',
      'Review the kept rows before importing when different records hold different owners or contact preferences.']});
}

function indexedRows(file,key,matchCase,side) {
  const index=columnIndex(file.columns,key);
  const mapped=new Map();
  for(const record of file.records){
    const value=keyFor(record.cells[index],matchCase);
    if(!value) throw new InputError(side+' has a blank match key at line '+record.line+'.');
    if(mapped.has(value)) throw new InputError(side+' has duplicate match keys at lines '+mapped.get(value).line+' and '+record.line+'. Deduplicate first.');
    mapped.set(value,record);
  }
  return mapped;
}
export function compareLists(input) {
  const left=parseCSV(input.old_csv), right=parseCSV(input.new_csv);
  const key=input.key_column, matchCase=input.match_case==='yes';
  const before=indexedRows(left,key,matchCase,'Earlier list');
  const after=indexedRows(right,key,matchCase,'Later list');
  const leftByName=new Map(left.columns.map((column,i)=>[column.toLowerCase(),i]));
  const rightByName=new Map(right.columns.map((column,i)=>[column.toLowerCase(),i]));
  const fields=[...new Set([...leftByName.keys(),...rightByName.keys()])].filter(name=>name!==keyFor(key));
  const addedColumns=right.columns.filter(c=>!leftByName.has(c.toLowerCase()));
  const removedColumns=left.columns.filter(c=>!rightByName.has(c.toLowerCase()));
  const changes=[];
  const details=['Match key','Result','Earlier line','Later line','Changed fields'];
  let created=0,removed=0,edited=0,unchanged=0;
  for(const [value,oldRow] of before){
    const newRow=after.get(value);
    if(!newRow){removed++;changes.push([value,'Missing from later list',oldRow.line,EMPTY,'']);continue;}
    const changed=fields.filter(field=>(oldRow.cells[leftByName.get(field)]??'')!==(newRow.cells[rightByName.get(field)]??''));
    if(changed.length){edited++;changes.push([value,'Changed',oldRow.line,newRow.line,changed.join(', ')]);}
    else unchanged++;
  }
  for(const [value,row] of after) if(!before.has(value)){created++;changes.push([value,'Added',EMPTY,row.line,'']);}
  return result([['Added',whole(created)],['Missing',whole(removed)],['Changed',whole(edited)],['Unchanged',whole(unchanged)]],{
    table:sampleTable(details,changes),
    downloads:[csvDownload('lead-list-changes.csv',details,changes)],
    notes:['Added columns: '+(addedColumns.join(', ')||'none')+'. Removed columns: '+(removedColumns.join(', ')||'none')+'.',
      'Cell values are compared as text. A unique key is required in both lists.']});
}

export function syntaxCheck(input) {
  const raw=requiredText(input.addresses,'one or more email addresses');
  const values=raw.split(/\r\n|\n|\r/).map(v=>v.trim()).filter(Boolean);
  if(values.length>25000) throw new InputError('Check up to 25,000 addresses at once.');
  const rows=values.map(address=>{
    const check=emailFormat(address);
    return [address,check.status,check.note];
  });
  const columns=['Address','Format result','Reason'];
  return result([count('Checked',rows),count('Common format passes',rows.filter(r=>r[1]==='Format looks valid')),
    count('Needs review',rows.filter(r=>r[1]==='Review')),count('Invalid format',rows.filter(r=>r[1]==='Invalid'))],{
    table:sampleTable(columns,rows),downloads:[csvDownload('email-format-results.csv',columns,rows)],
    notes:['A valid-looking format does not confirm that the inbox exists, can receive your message, or is eligible for outreach. Paste one address per line.']});
}

function suppressionEntries(value,kind) {
  const lines=String(value??'').replace(/^\uFEFF/,'').split(/\r\n|\n|\r/).map(x=>x.trim()).filter(Boolean);
  if(lines[0] && (kind==='email' ? /^(?:email|email address)$/i : /^domain$/i).test(lines[0])) lines.shift();
  if(lines.length>25000) throw new InputError('Review up to 25,000 '+kind+' exclusions at a time.');
  const set=new Set();
  for(const [i,line] of lines.entries()){
    const candidate=kind==='domain' ? asciiDomain(line) : emailFormat(line).key;
    if(!candidate) throw new InputError('Invalid or unsupported '+kind+' exclusion at entry '+(i+1)+'. Correct it before generating an output.');
    set.add(candidate);
  }
  return set;
}

export function suppress(input) {
  const file=parseCSV(input.csv), i=columnIndex(file.columns,input.email_column);
  const emails=suppressionEntries(input.blocked_emails,'email');
  const domains=suppressionEntries(input.blocked_domains,'domain');
  if(!emails.size && !domains.size) throw new InputError('Enter at least one email address or domain to exclude.');
  const includeChildren=input.subdomains==='yes';
  const eligible=[], removed=[], review=[], audit=[];
  for(const row of file.records){
    const address=row.cells[i], check=emailFormat(address);
    if(!check.key){
      review.push(row.cells);
      audit.push([row.line,address,'Review',check.note]);
      continue;
    }
    let domain=check.domain, domainMatch=domains.has(domain)?domain:'';
    while(includeChildren && !domainMatch && domain.includes('.')){
      domain=domain.slice(domain.indexOf('.')+1);
      if(domains.has(domain)) domainMatch=domain;
    }
    if(emails.has(check.key)||domainMatch){
      removed.push(row.cells);
      audit.push([row.line,address,'Blocked',emails.has(check.key)?'Exact address match':'Excluded domain: '+domainMatch]);
    } else eligible.push(row.cells);
  }
  const auditCols=['Source line','Address','Decision','Why'];
  return result([count('Clear of supplied exclusions',eligible),count('Blocked',removed),count('Needs review',review),
    ['Excluded share',percent(ratio(removed.length,file.records.length))]],{
    table:sampleTable(auditCols,audit),
    downloads:[csvDownload('contacts-clear-of-input-rules.csv',file.columns,eligible),
      csvDownload('blocked-contacts.csv',file.columns,removed),csvDownload('contacts-needing-review.csv',file.columns,review),
      csvDownload('suppression-audit.csv',auditCols,audit)],
    notes:['The clear file passed only the rules supplied here. Apply current restrictions and permissions before use.',
      includeChildren?'Domain exclusions cover the domain and its subdomains.':'Domain exclusions match the exact domain.']});
}
