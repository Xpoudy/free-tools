import {InputError,readNumber as n,showNumber as number,showInteger as whole,
  showPercent as percent,showMoney as money,ratio,csvDownload,modelResult as result} from './common.js';

const int={integer:true};
const maxCount=10_000_000;
const maxCash=1_000_000_000;
function probability(input,key) { return n(input,key,0,100)/100; }
function accounts(input,key,min=0) { return n(input,key,min,maxCount,int); }

export function volume(input) {
  const prospects=accounts(input,'prospects',1);
  const steps=n(input,'sequence_steps',1,20,int);
  const stop=probability(input,'stop_rate');
  const days=n(input,'sending_days',1,366,int);
  const mailboxes=accounts(input,'mailboxes',1);
  const capacity=n(input,'daily_mailbox_limit',1,100_000,int);
  const forecast=Array.from({length:steps},(_,i)=>prospects*((1-stop)**i));
  const total=forecast.reduce((a,b)=>a+b,0);
  const average=total/days;
  const dailyCapacity=mailboxes*capacity;
  return result([
    ['Estimated messages',whole(total)],['Estimated follow-ups',whole(total-prospects)],
    ['Average per send day',number(average)],['Average per mailbox per day',number(average/mailboxes)],
    ['Mailboxes for average load',whole(Math.ceil(average/capacity))],
    ['Average capacity used',percent(average/dailyCapacity)]
  ],{table:{columns:['Sequence step','Estimated sends'],rows:forecast.map((count,i)=>[i===0?'First email':'Follow-up '+i,number(count)])},
    notes:['The model removes the same share of remaining prospects after each step. It spreads the estimated total across the sending days you entered.',
      average>dailyCapacity ? 'The estimated average exceeds your stated capacity. Reduce the workload or allow more sending days.' :
        'The estimated average fits your stated capacity. Follow-ups can still create busier days. Your entry is a planning limit.']});
}

export function cost(input) {
  const leads=accounts(input,'monthly_prospects');
  const count=accounts(input,'mailboxes');
  const domainCount=accounts(input,'domains');
  const amount=key=>n(input,key,0,maxCash);
  const m=input.currency;
  const costs=[
    ['Domains, monthly equivalent',domainCount*amount('annual_cost_per_domain')/12],
    ['Mailbox hosting',count*amount('monthly_cost_per_mailbox')],
    ['Sending and warmup software',amount('software_per_month')],
    ['Lead data and verification',amount('data_per_month')+amount('verification_per_month')],
    ['Labor',amount('hours_per_month')*amount('hourly_rate')],
  ];
  const monthly=costs.reduce((total,row)=>total+row[1],0), setup=amount('one_time_setup');
  return result([
    ['Monthly cost',money(monthly,m)],['First-year cost',money(monthly*12+setup,m)],
    ['One-time setup',money(setup,m)],['Monthly cost per prospect',money(ratio(monthly,leads),m)]
  ],{table:{columns:['Cost item','Monthly cost'],rows:costs.map(([k,v])=>[k,money(v,m)])},
    notes:['Domain renewals are spread across 12 months. First-year cost adds the one-time setup to 12 modeled months. Enter amounts in one currency.']});
}

export function roi(input) {
  const spend=n(input,'campaign_spend',0,maxCash);
  const margin=n(input,'gross_profit_per_sale',0.01,maxCash);
  const close=probability(input,'qualified_close_rate');
  const meetings=accounts(input,'qualified_meetings');
  const won=meetings*close;
  const profit=won*margin-spend;
  const breakEvenSales=Math.ceil(spend/margin);
  const breakEvenMeetings=close>0 ? Math.ceil(spend/(margin*close)) : (spend===0 ? 0:null);
  return result([
    ['Modeled won deals',number(won)],['Estimated profit after campaign cost',money(profit,input.currency)],
    ['Break-even sales',whole(breakEvenSales)],['Break-even qualified meetings',whole(breakEvenMeetings)],
    ['Modeled return on spend',percent(ratio(profit,spend))]
  ],{notes:[close===0 ? 'Break-even meetings are undefined at a 0% close rate when spend is positive.' :
    'Break-even meetings use expected profit per qualified meeting. Real outcomes are discrete and can vary.',
    'Use gross profit per won deal after direct fulfillment costs. Zero campaign spend has no defined return-on-spend ratio.']});
}

export function replyRate(input) {
  const contacts=accounts(input,'contacted_prospects');
  const human=accounts(input,'human_replies');
  const positive=accounts(input,'positive_replies');
  const qualified=accounts(input,'qualified_replies');
  const held=accounts(input,'meetings_held');
  if (human>contacts || positive>human || qualified>positive || held>qualified) {
    throw new InputError('Enter counts in this order, from largest to smallest: contacted, human replies, positive replies, qualified replies, and held meetings.');
  }
  const rows=[
    ['Human reply rate',human,contacts],['Positive reply rate',positive,contacts],['Qualified reply rate',qualified,contacts],
    ['Held meeting rate',held,contacts],['Positive share of human replies',positive,human],
  ];
  return result(rows.slice(0,4).map(([label,count,denom])=>[label,percent(ratio(count,denom))]),{
    table:{columns:['Measure','Unique people','Denominator','Rate'],
      rows:rows.map(([label,count,denom])=>[label,whole(count),whole(denom),percent(ratio(count,denom))])},
    notes:['Count each person once per measure. Exclude automatic replies from human replies. This model treats held meetings as a subset of qualified replies.']});
}

function normalCDF(x) {
  const t=1/(1+0.2316419*Math.abs(x));
  const density=Math.exp(-x*x/2)/Math.sqrt(2*Math.PI);
  const tail=density*t*(0.319381530+t*(-0.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
  return x>=0 ? 1-tail : tail;
}
function zFor(p) {
  let left=-10,right=10;
  for(let i=0;i<70;i++){
    const mid=(left+right)/2;
    if(normalCDF(mid)<p) left=mid;
    else right=mid;
  }
  return (left+right)/2;
}
function wilson(success,count,z) {
  const p=success/count, scale=1+z*z/count;
  const center=(p+z*z/(2*count))/scale;
  const radius=z*Math.sqrt((p*(1-p)+z*z/(4*count))/count)/scale;
  return [Math.max(0,center-radius),Math.min(1,center+radius)];
}
function abPlan(input) {
  const p1=n(input,'baseline_rate',0.001,99.999)/100;
  const uplift=n(input,'lift_percentage_points',0.001,99.999)/100;
  const p2=p1+uplift;
  if (p2>=1) throw new InputError('Baseline plus lift must stay below 100%.');
  const confidence=n(input,'confidence',80,99.9)/100;
  const power=n(input,'power',50,99.9)/100;
  const alpha=zFor((1+confidence)/2), beta=zFor(power), pooled=(p1+p2)/2;
  const top=alpha*Math.sqrt(2*pooled*(1-pooled))+beta*Math.sqrt(p1*(1-p1)+p2*(1-p2));
  const size=Math.ceil((top/uplift)**2);
  return result([['Recipients per group',whole(size)],['Total recipients',whole(size*2)],
    ['Baseline rate',percent(p1)],['Rate to detect',percent(p2)]],{
      notes:['This is an approximate, two-sided test with equal-sized groups and independent observations. Plan using unique prospects who can receive the measured outcome.',
        'A lift of 2 percentage points means 5% becomes 7%. When assigning companies as groups, this person-level estimate may be too small.']});
}
function abAnalyze(input) {
  const a=accounts(input,'a_recipients',1), b=accounts(input,'b_recipients',1);
  const successA=accounts(input,'a_outcomes'), successB=accounts(input,'b_outcomes');
  if (successA>a || successB>b) throw new InputError('Outcomes cannot exceed recipients in either group.');
  const conf=n(input,'confidence',80,99.9)/100, z=zFor((1+conf)/2), p=successA/a, q=successB/b;
  const delta=q-p;
  const [al,au]=wilson(successA,a,z), [bl,bu]=wilson(successB,b,z);
  const low=delta-Math.hypot(q-bl,au-p), high=delta+Math.hypot(bu-q,p-al);
  const pooled=(successA+successB)/(a+b);
  const adequate=[a*pooled,a*(1-pooled),b*pooled,b*(1-pooled)].every(x=>x>=5);
  const stdev=Math.sqrt(pooled*(1-pooled)*(1/a+1/b));
  const pValue=adequate ? 2*(1-normalCDF(Math.abs(delta/stdev))) : null;
  return result([
    ['Version A rate',percent(p)],['Version B rate',percent(q)],['B minus A',number(delta*100)+' pp'],
    [percent(conf)+' interval for B − A',number(low*100)+' to '+number(high*100)+' pp'],
    ['Two-sided p-value',pValue===null?'Too few outcomes':(pValue<0.0001?'<0.0001':pValue.toFixed(4))]
  ],{notes:[adequate ? 'The p-value uses a two-proportion normal approximation. The difference interval uses Wilson score intervals.' :
    'The expected cell counts are too small for a normal-approximation p-value. Use the interval and keep the raw counts.',
    'Use the same outcome definition and response window. Group assignments, repeated looks, or testing several variants can change what these results mean.']});
}
export function abTest(input) {
  if (input.mode==='plan') return abPlan(input);
  if (input.mode==='results') return abAnalyze(input);
  throw new InputError('Choose whether to plan a test or analyze results.');
}

export function readiness(input) {
  const checks=[
    ['authentication','SPF, DKIM and DMARC checked on a received message'],
    ['identity','From name and Reply-To identify the sender clearly'],
    ['reply','A test reply reached the right person'],
    ['opt_out','An opt-out stopped the next scheduled step'],
    ['placement','A controlled send was reviewed in relevant providers'],
    ['provider','The account owner reviewed provider rules and limits'],
    ['list','The first group was screened for fit and exclusions'],
    ['owner','Someone can pause sending and investigate failures'],
  ];
  const rows=checks.map(([key,label])=>{
    const state=String(input[key]??'pending');
    if (!['pass','fail','pending'].includes(state)) throw new InputError('Choose a state for each readiness check.');
    return [label,{pass:'Checked',fail:'Needs fixing',pending:'Pending'}[state]];
  });
  const blockers=rows.filter(row=>row[1]==='Needs fixing').length;
  const pending=rows.filter(row=>row[1]==='Pending').length;
  return result([['Checks complete',whole(rows.length-blockers-pending)+' of '+rows.length],
    ['Needs fixing',whole(blockers)],['Awaiting evidence',whole(pending)]],{
      table:{columns:['Check','Status'],rows},
      downloads:[csvDownload('mailbox-readiness.csv',['Check','Status'],rows)],
      notes:['This checklist records the evidence you entered. Completing it does not predict inbox placement or substitute for provider requirements.']});
}
