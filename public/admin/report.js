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
  function visitorRows(visitors) {
    const group = text('div');
    for (const row of visitors.rows) {
      const detail = text('details',null,'person'), label = text('summary');
      label.append(text('span',row.display_name,'who'),
        text('span',number(row.pv)+' 浏览 · '+number(row.clickPV)+' 点击','person-summary'));
      const info = text('div',null,'breakdown');
      info.append(text('p','访问日期 '+row.first_day+' 至 '+row.last_day));
      info.append(text('p',Object.entries(sources).map(([id,name]) =>
        name+' '+number(row.sources[id].pv)+' 浏览 / '+number(row.sources[id].clickPV)+' 点击').join(' · ')));
      info.append(text('p',Object.entries(modules).map(([id,name]) =>
        name+' '+number(row.modules[id])).join(' · ')));
      detail.append(label,info); group.append(detail);
    }
    if (!visitors.rows.length) group.append(text('p','本期没有符合条件的访客记录。','note'));
    const pager = text('div',null,'pager');
    const flip = (title,next,enabled) => {
      const button = text('button',title); button.type='button'; button.disabled=!enabled;
      button.onclick=()=>{page=next; void loadReport(true);};
      return button;
    };
    pager.append(flip('上一页',visitors.page-1,visitors.page>1),
      text('span','共 '+number(visitors.total_rows)+' 条'+(visitors.total_pages ? ' · 第 '+number(visitors.page)+' / '+number(visitors.total_pages)+' 页' : '')),
      flip('下一页',visitors.page+1,visitors.page<visitors.total_pages));
    group.append(pager);
    const section = block('访客明细',group); section.id='visitor-list'; section.tabIndex=-1; return section;
  }
  function paint(data) {
    const includeLegacy = data.audience === 'all', legacy = data.legacy;
    const cols = ['浏览 PV','访客 UV','点击 PV','点击 UV'];
    const pv = (current, old) => current + (includeLegacy ? old : 0);
    const values = (d,old) => [pv(d.pv,old),d.uv,d.clickPV,d.clickUV].map(number);
    const bySource = Object.entries(sources).map(([id,name]) => [name,...values(data.sources[id],legacy.sources[id].pageviews)]);
    const byModule = Object.keys(modules).sort((a,b)=>data.totals.modules[b].clickPV-data.totals.modules[a].clickPV).map(id=>[
      modules[id], number(data.totals.modules[id].clickPV), number(data.totals.modules[id].clickUV),
      number(data.sources.pages.modules[id].clickPV), number(data.sources.sites.modules[id].clickPV),
    ]);
    const oldByDay = new Map(legacy.daily.map(row=>[row.date,row.pageviews]));
    const byDay = [...data.daily].reverse().map(row=>[row.date,...values(row,oldByDay.get(row.date)||0)]);
    const explanation = text('details');
    const oldOpens = Object.values(legacy.totals.sections).reduce((sum,n)=>sum+n,0);
    explanation.append(text('summary','统计口径'),text('p',
      '窗口内访客按唯一标识去重。旧版累计 '+number(legacy.totals.pageviews)+' 次浏览和 '+number(oldOpens)+
      ' 次栏目打开，仅历史浏览可并入「全部访问」的浏览量。旧版记录缺少访客和逐次点击标识。','note'));
    const rows=visitorRows(data.visitors);
    $('period').textContent=data.start_date+' 至 '+data.end_date+'（北京时间）';
    $('results').replaceChildren(metrics(data.totals,pv(data.totals.pv,legacy.totals.pageviews)),
      block('访问来源',table(['来源',...cols],bySource)),
      block('模块点击',table(['模块','点击 PV','点击 UV','Pages 点击','原站点击'],byModule)), rows,
      block('每日趋势',table(['日期',...cols],byDay)),explanation);
    page=data.visitors.page;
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
