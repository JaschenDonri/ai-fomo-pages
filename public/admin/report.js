(() => {
  'use strict';
  const api = 'https://what-remains-ai-archive.closedcity5.chatgpt.site/api/reader-admin';
  const modules = { rules:'收录规则', topics:'核心问题', apps:'热门应用', history:'历史成果', today:'技术进展', updates:'发布动态' };
  const sources = { pages:'GitHub Pages', sites:'原站' };
  const $ = id => document.getElementById(id);
  const number = value => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('zh-CN') : '—';
  const text = (tag, value, cls) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (value != null) node.textContent = String(value);
    return node;
  };
  const message = value => { $('status').textContent = value; };
  let token = null, expires = 0, timer = 0, revision = 0, page = 1;
  const errors = {
    invalid_credentials:'用户名或密码不正确。',
    owner_required:'此账号没有站主报表权限。',
    owner_not_bound:'还没有绑定站主账号。请站主在原站后台完成首次绑定后再登录。',
    rate_limited:'尝试次数过多，请稍后再试。',
    invalid_admin_session:'后台会话已失效，请重新登录。',
  };

  async function call(payload, keepalive = false) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(api, {
        method:'POST', mode:'cors', credentials:'omit', cache:'no-store', redirect:'error',
        referrerPolicy:'no-referrer', headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify(payload), signal:controller.signal, keepalive,
      });
      let body;
      try { body = await response.json(); } catch { throw Error('unavailable'); }
      if (!response.ok || body?.ok !== true) {
        const reason = body?.error || (response.status === 429 ? 'rate_limited' : 'unavailable');
        throw Object.assign(Error(reason), { status:response.status });
      }
      return body;
    } finally { clearTimeout(timeout); }
  }

  function lock(note = '') {
    revision++;
    token = null; expires = 0; clearTimeout(timer);
    $('results').replaceChildren(); $('period').textContent = '';
    $('report').hidden = true; $('logout').hidden = true; $('login').hidden = false;
    $('password').value = ''; $('submit').disabled = false; $('access').reset();
    $('days').value = '7'; $('audience').value = 'all'; page = 1;
    message(note);
  }

  function table(headers, rows) {
    const node = text('table'), head = node.createTHead().insertRow(), body = node.createTBody();
    for (const label of headers) {
      const th = text('th', label); th.scope = 'col'; head.append(th);
    }
    for (const row of rows) {
      const tr = body.insertRow();
      for (const cell of row) tr.insertCell().textContent = cell;
    }
    return node;
  }
  function block(title, ...children) {
    const node = text('section', null, 'block');
    node.append(text('h2', title), ...children);
    return node;
  }
  function metrics(data, pv) {
    const node = text('div', null, 'metrics');
    for (const [label, value] of [['浏览量 PV',pv],['访客数 UV',data.uv],['模块点击 PV',data.clickPV],['点击人数 UV',data.clickUV]]) {
      const item = text('div',label); item.append(text('strong',number(value))); node.append(item);
    }
    return node;
  }
  function svgNode(tag, attrs) {
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,String(value));
    return node;
  }
  function legend(items,bars=false) {
    const list=text('ul',null,bars?'chart-legend bar-legend':'chart-legend');
    for (const [label,series] of items) {
      const item=text('li');
      item.append(text('i',null,'key '+series),document.createTextNode(label));
      list.append(item);
    }
    return list;
  }
  function exactTable(label, headers, rows) {
    const detail=text('details',null,'chart-data');
    const scroll=text('div',null,'table-scroll');
    scroll.append(table(headers,rows));
    detail.append(text('summary',label),scroll);
    return detail;
  }
  function countScale(maximum) {
    if (maximum<1) return {top:1,step:1};
    const rough=Math.max(1,maximum/4), unit=10**Math.floor(Math.log10(rough));
    const step=[1,2,5,10].map(n=>n*unit).find(n=>n>=rough);
    return {step,top:Math.ceil(maximum/step)*step};
  }
  function trendChart(series) {
    const figure=text('figure',null,'report-chart');
    figure.append(legend([['浏览量 PV','pv'],['访客数 UV','uv']]));
    const maximum=Math.max(0,...series.map(day=>Math.max(day.pv,day.uv)));
    if (!maximum) {
      figure.append(text('p','所选时间及访问范围内没有浏览或访客记录。','chart-empty'));
      return figure;
    }
    const grid=text('div',null,'trend-grid'),ticks=text('div',null,'axis-ticks');
    const graph=svgNode('svg',{class:'trend-plot',viewBox:'0 0 1000 176',preserveAspectRatio:'none',
      role:'img','aria-label':'每日浏览量和访客数，精确值见下方每日数据表'});
    const scale=countScale(maximum);
    const x=i=>series.length===1 ? 500 : 4+992*i/(series.length-1);
    const y=v=>168-160*v/scale.top;
    for (let val=scale.top;val>=0;val-=scale.step) {
      ticks.append(text('span',number(val)));
      graph.append(svgNode('line',{class:'grid-line',x1:0,x2:1000,y1:y(val),y2:y(val)}));
    }
    for (const key of ['pv','uv']) {
      const points=series.map((day,i)=>x(i)+','+y(day[key])).join(' ');
      if (series.length>1) graph.append(svgNode('polyline',{class:'series '+key,points}));
      // Round, non-scaling stroke caps also make a single day's value visible.
      series.forEach((day,i)=>{
        graph.append(svgNode('line',{class:'dot '+key,x1:x(i),x2:x(i)+0.01,y1:y(day[key]),y2:y(day[key])}));
      });
    }
    if (series.length>1) graph.append(...series.map((day,i)=>{
      const band=1000/(series.length-1), tick=svgNode('rect',{class:'hover-band',x:Math.max(0,x(i)-band/2),y:0,
        width:i===0||i===series.length-1?band/2+4:band,height:176});
      const title=svgNode('title',{});title.textContent=day.date+'　PV '+number(day.pv)+'　UV '+number(day.uv);
      tick.append(title);return tick;
    }));
    const axis=svgNode('svg',{class:'date-axis','aria-hidden':'true'});
    const positions=new Set([0,Math.floor((series.length-1)/2),series.length-1]);
    for (const i of positions) {
      const anchor=series.length===1?'middle':i===0?'start':i===series.length-1?'end':'middle';
      const label=svgNode('text',{x:(series.length===1?50:100*i/(series.length-1))+'%',y:15,'text-anchor':anchor});
      label.textContent=series[i].date.slice(5);axis.append(label);
    }
    grid.append(ticks,graph,axis);figure.append(grid);
    return figure;
  }
  function moduleChart(sorted) {
    const chart=text('figure',null,'report-chart'),max=Math.max(0,...sorted.map(row=>Math.max(row.pv,row.uv)));
    chart.append(legend([['点击次数 PV','pv'],['点击人数 UV','uv']],true));
    if (!max) chart.append(text('p','所选范围暂无栏目点击。','chart-empty'));
    const {top}=countScale(max), rows=text('div',null,'module-bars');
    const headings=text('div',null,'bar-row bar-head'),axis=text('div',null,'bar-axis');
    axis.append(text('span','0'),text('span',number(top)));
    headings.append(text('span','栏目'),axis,text('span','PV / UV'));rows.append(headings);
    for (const {name,pv,uv} of sorted) {
      const row=text('div',null,'bar-row'),graph=svgNode('svg',{class:'pair-bars','aria-hidden':'true'});
      for (const [index,[value,key]] of [[pv,'pv'],[uv,'uv']].entries()) {
        graph.append(svgNode('rect',{class:'bar-track',x:0,y:index*9+1,width:'100%',height:6,rx:2}));
        graph.append(svgNode('rect',{class:'bar-fill '+key,x:0,y:index*9+1,width:(value*100/top)+'%',height:6,rx:2}));
      }
      row.append(text('span',name),graph,text('span',number(pv)+' / '+number(uv),'bar-values'));rows.append(row);
    }
    chart.append(rows);return chart;
  }
  function sourceChart(amounts) {
    const chart=text('figure',null,'report-chart');
    const total=amounts.reduce((n,row)=>n+row.pv,0);
    if (!total) {chart.append(text('p','本期浏览量为 0，暂无来源占比。','chart-empty'));return chart;}
    const bar=svgNode('svg',{class:'source-bar','aria-hidden':'true'}), list=text('ul',null,'source-labels');
    let position=0;
    for (const item of amounts) {
      const portion=item.pv/total*100;
      bar.append(svgNode('rect',{class:'bar-fill '+item.id,x:position+'%',y:0,width:portion+'%',height:'100%'}));
      position+=portion;
      const label=text('li'),name=text('span',null,'source-name');
      name.append(text('i',null,'key '+item.id),document.createTextNode(item.name));
      const percent=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1}).format(item.pv/total);
      label.append(name,text('strong',percent),text('small',number(item.pv)+' 次浏览'));list.append(label);
    }
    chart.append(bar,list);return chart;
  }
  function ipDetails(details) {
    const group=text('div'), section=block('按 IP 查看访问明细',group);
    section.id='visitor-list'; section.tabIndex=-1;
    group.append(text('p',
      '编号按完整出口 IP 去重，页面仅显示脱敏地址；同一地址段可能有多个编号。多人可以共用一个出口 IP。','note'));
    if (!details || details.dimension!=='ip') {
      group.append(text('p','当前报表尚无 IP 明细。功能上线前的访问无法回溯到出口 IP。','chart-empty'));
      return section;
    }
    group.append(text('p','上线前的访问及未取得可信出口 IP 的事件无法回溯。','note'));
    if (details.uncovered?.events>0) {
      group.append(text('p','所选范围另有 '+number(details.uncovered.pv)+' 次浏览和 '+number(details.uncovered.clickPV)+
        ' 次点击缺少可信出口 IP。','note'));
    }
    for (const row of details.rows) {
      const detail=text('details',null,'person'), label=text('summary');
      const address=text('span',null,'who');
      address.append(text('b',row.masked_ip),text('small','编号 '+row.ip_code,'ip-code'));
      const activeSources=Object.entries(sources).filter(([id])=>row.sources[id].pv || row.sources[id].clickPV)
        .map(([,name])=>name).join('、');
      label.append(address,text('span',number(row.pv)+' 浏览 · '+number(row.clickPV)+' 点击','person-summary'),
        text('span','最近 '+row.last_day+' · '+activeSources,'person-summary'));
      const info=text('div',null,'breakdown');
      info.append(text('p','访问日期　'+row.first_day+' 至 '+row.last_day),
        text('p',Object.entries(sources).map(([id,name])=>name+' '+number(row.sources[id].pv)+' 浏览 / '+
          number(row.sources[id].clickPV)+' 点击').join(' · ')),
        text('p','栏目点击　'+Object.entries(modules).map(([id,name])=>name+' '+number(row.modules[id])).join(' · ')));
      detail.append(label,info);group.append(detail);
    }
    if (!details.rows.length) {
      group.append(text('p','所选时间及访问范围内没有可按 IP 展示的事件。','chart-empty'));
    }
    const pager=text('div',null,'pager');
    const flip=(title,next,enabled)=>{
      const button=text('button',title);button.type='button';button.disabled=!enabled;
      button.onclick=()=>{page=next;void loadReport(true);};return button;
    };
    pager.append(flip('上一页',details.page-1,details.page>1),
      text('span','共 '+number(details.total_rows)+' 个出口 IP'+(details.total_pages ?
        ' · 第 '+number(details.page)+' / '+number(details.total_pages)+' 页':'')),
      flip('下一页',details.page+1,details.page<details.total_pages));
    group.append(pager);return section;
  }
  function paint(data) {
    const includeLegacy = data.audience === 'all', legacy = data.legacy;
    const cols = ['浏览 PV','访客 UV','点击 PV','点击 UV'];
    const pv = (current, old) => current + (includeLegacy ? old : 0);
    const values = (d,old) => [pv(d.pv,old),d.uv,d.clickPV,d.clickUV].map(number);
    const bySource = Object.entries(sources).map(([id,name]) => [name,...values(data.sources[id],legacy.sources[id].pageviews)]);
    const orderedModules=Object.keys(modules).sort((a,b)=>data.totals.modules[b].clickPV-data.totals.modules[a].clickPV);
    const moduleSeries=orderedModules.map(id=>({name:modules[id],pv:data.totals.modules[id].clickPV,uv:data.totals.modules[id].clickUV}));
    const byModule=orderedModules.map((id,i)=>[modules[id],number(moduleSeries[i].pv), number(moduleSeries[i].uv),
      number(data.sources.pages.modules[id].clickPV), number(data.sources.sites.modules[id].clickPV)]);
    const oldByDay=new Map(legacy.daily.map(row=>[row.date,row.pageviews]));
    const daily=[...data.daily].sort((a,b)=>a.date.localeCompare(b.date));
    const series=daily.map(day=>({date:day.date,pv:pv(day.pv,oldByDay.get(day.date)||0),uv:day.uv}));
    const byDay=[...daily].reverse().map(row=>[row.date,...values(row,oldByDay.get(row.date)||0)]);
    const amounts=Object.entries(sources).map(([id,name])=>({id,name,pv:pv(data.sources[id].pv,legacy.sources[id].pageviews)}));
    const explanation = text('details');
    const oldOpens = Object.values(legacy.totals.sections).reduce((sum,n)=>sum+n,0);
    explanation.append(text('summary','统计口径'),text('p',
      '窗口内访客按唯一标识去重。旧版累计 '+number(legacy.totals.pageviews)+' 次浏览和 '+number(oldOpens)+
      ' 次栏目打开，仅历史浏览可并入「全部访问」的浏览量。旧版记录缺少访客和逐次点击标识。','note'));
    const rows=ipDetails(data.visitors);
    $('period').textContent=data.start_date+' 至 '+data.end_date+'（北京时间）';
    $('results').replaceChildren(metrics(data.totals,pv(data.totals.pv,legacy.totals.pageviews)),
      block('每日趋势',trendChart(series),exactTable('查看每日数据',['日期',...cols],byDay)),
      block('模块点击',moduleChart(moduleSeries),exactTable('查看模块数据',['模块','点击 PV','点击 UV','Pages 点击','原站点击'],byModule)),
      block('来源浏览量占比',sourceChart(amounts),exactTable('查看来源数据',['来源',...cols],bySource)),
      explanation,rows);
    page=data.visitors?.dimension==='ip' ? data.visitors.page : 1;
    return rows;
  }

  async function loadReport(jump = false) {
    if (!token || Date.now() >= expires) { lock(errors.invalid_admin_session); return; }
    const run = ++revision;
    const query = {action:'report',token,days:Number($('days').value),audience:$('audience').value,page};
    $('results').replaceChildren(); $('period').textContent=''; message('正在读取…');
    try {
      const {report}=await call(query);
      if (run !== revision) return;
      const rows=paint(report); message('');
      if(jump) rows.focus();
    } catch(e) {
      if(run!==revision) return;
      if(e.status===401||e.status===403) { lock(errors[e.message]||errors.invalid_admin_session); return; }
      message(errors[e.message]||'未能读取报表，请刷新重试。');
    }
  }

  $('access').addEventListener('submit',async event=>{
    event.preventDefault(); if ($('submit').disabled || token) return;
    const username=$('username').value.trim(), password=$('password').value;
    const run=++revision;
    $('password').value=''; $('submit').disabled=true; message('正在验证…');
    try {
      const session=await call({action:'login',username,password});
      if(run!==revision) { if(session.token) void call({action:'logout',token:session.token},true).catch(()=>{}); return; }
      const until=Date.parse(session.expiresAt);
      if(typeof session.token!=='string' || !session.token || session.user?.isOwner!==true || !Number.isFinite(until) || until<=Date.now()) throw Error('invalid_admin_session');
      token=session.token;expires=until;
      timer=setTimeout(()=>lock(errors.invalid_admin_session),Math.min(until-Date.now(),15*60*1000));
      $('access').reset(); $('login').hidden=true; $('report').hidden=false; $('logout').hidden=false;
      await loadReport();
    } catch(e) { if(run===revision) message(errors[e.message]||'未能登录后台，请稍后重试。'); }
    finally { if(!token) $('submit').disabled=false; }
  });
  $('logout').addEventListener('click',async()=>{
    const old=token; lock('已退出后台。');
    const run=revision;
    if(old)try{await call({action:'logout',token:old},true);}
    catch { if(run===revision)message('本页已退出，服务端撤销暂未确认。'); }
  });
  for(const id of ['days','audience'])$(id).onchange=()=>{page=1;void loadReport();};
  $('refresh').onclick=()=>void loadReport();
  window.addEventListener('pagehide',()=>{const old=token;lock();if(old)void call({action:'logout',token:old},true).catch(()=>{});});
  window.addEventListener('pageshow',()=>{if(token&&Date.now()>=expires)lock(errors.invalid_admin_session);});
  $('submit').disabled=false;
})();
