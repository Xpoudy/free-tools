export class InputError extends Error {}

export const MAX_FILE_SIZE = 4 * 1024 * 1024;
export const MAX_ROWS = 25000;
const MAX_COLUMNS = 200;
const numberDisplay = new Intl.NumberFormat('en-US', {maximumFractionDigits:2});
const integerDisplay = new Intl.NumberFormat('en-US', {maximumFractionDigits:0});
const currencies = new Set(['USD','EUR','GBP','MYR','INR','CAD','AUD']);

export const showNumber = value => Number.isFinite(value) ? numberDisplay.format(value) : '—';
export const showInteger = value => Number.isFinite(value) ? integerDisplay.format(value) : '—';
export const showPercent = value => Number.isFinite(value) ? showNumber(value*100)+'%' : '—';
export const showMoney = (value,currency='USD') => Number.isFinite(value)
  ? new Intl.NumberFormat('en-US',{style:'currency',currency:currencies.has(currency) ? currency : 'USD'}).format(value) : '—';
export const ratio = (numerator,denominator) => denominator ? numerator/denominator : null;

export function readNumber(values,key,min,max,options={}) {
  const {integer=false,optional=false} = options;
  const raw = values[key];
  if ((raw===undefined || raw===null || String(raw).trim()==='') && optional) return null;
  const label = key.replaceAll('_',' ');
  if (raw===undefined || raw===null || String(raw).trim()==='') throw new InputError('Enter '+label+'.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(String(raw).trim())) {
    throw new InputError('Enter a number for '+label+'.');
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new InputError('Enter '+(integer?'a whole number':'a number')+' from '+min+' to '+max+' for '+label+'.');
  }
  return n;
}

export function requiredText(value,label,limit=MAX_FILE_SIZE) {
  if (typeof value!=='string' || !value.trim()) throw new InputError('Enter '+label+'.');
  if (value.length>limit) throw new InputError(label+' is too large. Reduce the size and try again.');
  return value;
}

function delimiterFor(text) {
  text=text.replace(/^(?:[ \t]*\r?\n)+/,"");
  const separators = [',','\t',';'];
  const counts = [0,0,0];
  let quote = false;
  for (let i=0; i<text.length; i++) {
    const c=text[i];
    if (c==='"') {
      if (quote && text[i+1]==='"') i++;
      else quote=!quote;
    } else if (!quote) {
      if (c==='\n'||c==='\r') break;
      const position=separators.indexOf(c);
      if (position>=0) counts[position]++;
    }
  }
  return separators[counts.indexOf(Math.max(...counts))];
}

export function parseCSV(input,{delimiter,loose=false}={}) {
  let text=requiredText(input,'a CSV or TSV file').replace(/^\uFEFF/,'');
  if (text.includes('\0')) throw new InputError('This file contains binary data. Export it as UTF-8 CSV or TSV.');
  const sep=delimiter || delimiterFor(text);
  if (![',','\t',';'].includes(sep)) throw new InputError('Choose comma, tab, or semicolon as the delimiter.');
  const records=[];
  let values=[], value='', inQuotes=false, closed=false;
  let line=1, startLine=1;

  function pushValue() {
    values.push(value);
    if (values.length>MAX_COLUMNS) throw new InputError('Keep files to '+MAX_COLUMNS+' columns or fewer.');
    value='';
    closed=false;
  }
  function pushRecord() {
    pushValue();
    if (values.some(cell=>cell.trim()!=='')) records.push({line:startLine,cells:values});
    if (records.length>MAX_ROWS+1) throw new InputError('Keep files to '+showInteger(MAX_ROWS)+' data rows or fewer.');
    values=[];
  }

  for (let i=0; i<text.length; i++) {
    const c=text[i];
    if (inQuotes) {
      if (c==='"') {
        if (text[i+1]==='"') { value+='"'; i++; }
        else {inQuotes=false; closed=true;}
      } else if (c==='\r'||c==='\n') {
        if (c==='\r' && text[i+1]==='\n') i++;
        value+='\n';
        line++;
      } else value+=c;
      continue;
    }
    if (c===sep) pushValue();
    else if (c==='\r'||c==='\n') {
      if (c==='\r'&&text[i+1]==='\n') i++;
      pushRecord();
      startLine=++line;
    } else if (c==='"' && !value && !closed) inQuotes=true;
    else if (closed || c==='"') throw new InputError('Unexpected quote or text after a closing quote on line '+line+'.');
    else value+=c;
  }
  if (inQuotes) throw new InputError('A quoted cell starting on or after line '+startLine+' is missing its closing quote.');
  if (values.length || value || closed) pushRecord();
  if (!records.length) throw new InputError('The file is empty. Include a header row.');

  const columns=records.shift().cells.map(cell=>cell.trim());
  if (columns.some(name=>!name)) throw new InputError('Give every column a name in the header row.');
  if (new Set(columns.map(name=>name.toLowerCase())).size!==columns.length) {
    throw new InputError('The header row contains duplicate column names. Rename them first.');
  }
  const widthIssues=records.filter(row=>row.cells.length!==columns.length);
  if (widthIssues.length && !loose) {
    const row=widthIssues[0];
    throw new InputError('Line '+row.line+' has '+row.cells.length+' cells. The header has '+columns.length+'. Use preflight to see row errors.');
  }
  return {columns,records,widthIssues,delimiter:sep};
}

export function columnIndex(columns,name,optional=false) {
  const key=String(name??'').trim().toLowerCase();
  if (!key && optional) return -1;
  if (!key) throw new InputError('Enter a column name.');
  const i=columns.findIndex(c=>c.toLowerCase()===key);
  if (i<0) throw new InputError('Column "'+String(name).slice(0,100)+'" was not found. Available columns include '+columns.slice(0,8).join(', ')+'.');
  return i;
}
export function keyFor(value,matchCase=false) {
  const key=String(value??'').trim();
  return matchCase ? key : key.toLowerCase();
}

function csvCell(input) {
  let value=String(input??'');
  const inspected=value.replace(/^[\s\u00a0\uFEFF]+/u,'');
  const numeric=/^-\d+(?:\.\d+)?$/.test(inspected);
  if (!numeric && /^[=+@\-\t\r\n]/.test(inspected||value)) value="'"+value;
  return /[",\r\n]/.test(value) ? '"'+value.replaceAll('"','""')+'"' : value;
}
export function toCSV(columns,rows) {
  return [columns,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
export const csvDownload=(name,columns,rows)=>({name,type:'text/csv;charset=utf-8',text:toCSV(columns,rows)});

export function asciiDomain(input) {
  const domain=String(input??'').trim();
  if (!domain || /[\s/@:#?\\%<>\[\]+]/u.test(domain) || domain.endsWith('.') || !domain.includes('.')) return null;
  let ascii;
  try { ascii=new URL('https://'+domain).hostname.toLowerCase(); } catch { return null; }
  if (/^\d+(?:\.\d+)+$/.test(ascii) || ascii.length>253) return null;
  const labels=ascii.split('.');
  if (!labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return ascii;
}

export function emailFormat(input) {
  const raw=String(input??'').trim();
  const lastAt=raw.lastIndexOf('@');
  if (!raw || lastAt<1 || lastAt===raw.length-1) return {status:'Invalid',note:'Include an address name and domain separated by @.'};
  if (raw.length>254 || lastAt>64) return {status:'Invalid',note:'The address or address name is longer than the supported limit.'};
  const local=raw.slice(0,lastAt), host=raw.slice(lastAt+1);
  if (local.startsWith('"') || /[^\x00-\x7f]/u.test(local) || host.startsWith('[')) {
    return {status:'Review',note:'Quoted, internationalized address names and domain literals need a mail-system-specific check.'};
  }
  if (!/^[a-z0-9!#$%&'*+/=?^_\x60{|}~\-]+(?:\.[a-z0-9!#$%&'*+/=?^_\x60{|}~\-]+)*$/i.test(local)) {
    return {status:'Invalid',note:'Check the address name for spaces, invalid characters, or consecutive dots.'};
  }
  if (!host.includes('.') && /^[a-z0-9-]+$/i.test(host)) return {status:'Review',note:'The domain has no public suffix.'};
  const domain=asciiDomain(host);
  if (!domain || local.length+domain.length+1>254) return {status:'Invalid',note:'Check the domain format or length.'};
  return {status:'Format looks valid',note:'Syntax only.',domain,key:local.toLowerCase()+'@'+domain};
}

export function textList(value) {
  return String(value??'').split(/[\r\n,;]+/).map(item=>item.trim()).filter(Boolean);
}
export function modelResult(metrics=[],rest={}) { return {metrics,...rest}; }
