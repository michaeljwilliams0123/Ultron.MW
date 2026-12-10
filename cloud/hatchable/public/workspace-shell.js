(()=>{'use strict';
 const sections=[
  {
   href:'/council-room.html',title:'Conversation',description:'Primary assistant interface, objective composer & history',icon:'conversation',
   routes:[['/council-room.html','Council Room']],
  },
  {
   href:'/workspace.html',title:'Activity',description:'Objectives, repair operations & local workbooks',icon:'activity',
   routes:[
    ['/workspace.html','Workspace'],
    ['/repair-operations.html','Repair operations'],
    ['/local-workbooks.html','Local workbooks'],
   ],
  },
  {
   href:'/passkey-owner.html',title:'Approvals',description:'Owner passkeys, mobile setup, releases & canaries',icon:'approvals',
   routes:[
    ['/passkey-owner.html','Owner passkeys'],
    ['/owner-mobile.html','Mobile setup'],
    ['/admin-sandbox-owner.html','Admin sandbox proof'],
    ['/release-owner.html','Release verification'],
    ['/github-pr-comment-canary.html','GitHub App canary'],
    ['/execution-canary.html','Execution canary'],
    ['/browser-write-acceptance.html','Browser acceptance'],
   ],
  },
  {
   href:'/monitoring.html',title:'Systems',description:'Monitoring, connections, agent federation & cloud controls',icon:'systems',
   routes:[
    ['/monitoring.html','Monitoring'],
    ['/connectors.html','Connections'],
    ['/agent-federation.html','Agent federation'],
    ['/index.html?controls=1','Cloud controls'],
   ],
  },
 ];
 const paths={
  conversation:'M4 5h16v11H9l-5 4V5Z',
  activity:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  approvals:'M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6l-8-3Zm-3 9 2 2 4-4',
  systems:'M7 18a5 5 0 1 1 1-10 6 6 0 0 1 11 3 4 4 0 0 1-1 7H7',
 };
 function icon(id){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',paths[id]);svg.append(p);return svg;}
 function el(tag,cls,text){const e=document.createElement(tag);e.className=cls;if(text)e.textContent=text;return e;}
 document.body.classList.add('ultron-ui');
 const currentPath=location.pathname==='/'?'/index.html':location.pathname;
 const isCouncil=currentPath==='/council-room.html';
 const selected=sections.find(s=>s.routes.some(r=>r[0].split('?')[0]===currentPath))||sections[1];
 const activeRoute=selected.routes.find(r=>r[0].split('?')[0]===currentPath)||selected.routes[0];
 const nav=el('aside','u-sidebar');nav.id='u-sidebar';nav.setAttribute('aria-label','Ultron navigation');
 const brand=el('a','u-brand');brand.href='/council-room.html';brand.append(el('span','u-mark','U'),el('span','','Ultron'));brand.append(el('small','','Owner workspace'));nav.append(brand);
 const links=el('nav','u-modules');links.setAttribute('aria-label','Modules');
 for(const sec of sections){const a=el('a','u-module');a.href=sec.href;a.title=sec.description;a.append(icon(sec.icon),el('span','',sec.title));if(sec===selected)a.setAttribute('aria-current','page');links.append(a);}
 nav.append(links);
 const threadSlot=el('section','u-conversations');threadSlot.id='u-conversations';nav.append(threadSlot);
 const foot=el('footer','u-sidebar-foot');foot.append(el('span','u-owner-avatar','MW'),el('div','','Michael’s workspace'),el('small','','Owner controls · $0 paid ceiling'));nav.append(foot);
 const header=el('header','u-header');const toggle=el('button','u-menu','☰');toggle.type='button';toggle.setAttribute('aria-label','Open navigation');toggle.setAttribute('aria-controls','u-sidebar');toggle.setAttribute('aria-expanded','false');
 const breadcrumb=el('div','u-breadcrumb');breadcrumb.append(el('span','',selected.title),el('span','','/'),el('strong','',activeRoute[1]));
 const hint=el('a','u-header-help','Owner settings');hint.href='/passkey-owner.html';header.append(toggle,breadcrumb,hint);
 const shade=el('button','u-shade');shade.type='button';shade.setAttribute('aria-label','Close navigation');
 // On mobile this is a modal drawer, not merely an off-screen sidebar.
 const mobile=matchMedia('(max-width:800px)');
 const inerted=new Set();
 const syncDrawer=()=>{
  const open=mobile.matches&&document.body.classList.contains('u-nav-open');
  nav.inert=mobile.matches&&!open;
  toggle.setAttribute('aria-expanded',String(open));
  toggle.setAttribute('aria-label',open?'Close navigation':'Open navigation');
  if(open){
   nav.setAttribute('role','dialog');nav.setAttribute('aria-modal','true');
   for(const node of document.body.children){
    if(node===nav||node===shade||node.inert||['SCRIPT','STYLE','LINK','DIALOG'].includes(node.tagName))continue;
    node.inert=true;inerted.add(node);
   }
  }else{
   nav.removeAttribute('role');nav.removeAttribute('aria-modal');
   for(const node of inerted)node.inert=false;
   inerted.clear();
  }
 };
 const close=(returnFocus=false)=>{const wasOpen=document.body.classList.contains('u-nav-open');document.body.classList.remove('u-nav-open');syncDrawer();if(returnFocus&&wasOpen&&mobile.matches)toggle.focus();};
 shade.tabIndex=-1;
 toggle.addEventListener('click',()=>{if(!mobile.matches)return;const open=document.body.classList.toggle('u-nav-open');syncDrawer();if(open)nav.querySelector('a')?.focus();else toggle.focus();});shade.addEventListener('click',()=>close(true));
 mobile.addEventListener('change',()=>{const focusWasInNav=nav.contains(document.activeElement);close();if(mobile.matches&&focusWasInNav)toggle.focus();});
 document.addEventListener('keydown',e=>{
  if(!document.body.classList.contains('u-nav-open')||!matchMedia('(max-width:800px)').matches)return;
  if(e.key==='Escape'){e.preventDefault();close(true);return;}
  if(e.key==='Tab'){
   const items=[...nav.querySelectorAll('a[href],button:not(:disabled),input:not(:disabled)')].filter(x=>x.getClientRects().length);
   const first=items[0],last=items.at(-1);if(!first)return;
   if(e.shiftKey&&(document.activeElement===first||!nav.contains(document.activeElement))){e.preventDefault();last.focus();}
   else if(!e.shiftKey&&(document.activeElement===last||!nav.contains(document.activeElement))){e.preventDefault();first.focus();}
  }
 });
 document.addEventListener('ultron:close-navigation',()=>close(nav.contains(document.activeElement)));
 const skip=el('a','u-skip','Skip to content');skip.href='#u-main-content';
 const main=document.querySelector('main')||document.querySelector('.main');
 if(main){
  main.id=main.id||'u-main-content';skip.href='#'+main.id;if(!main.hasAttribute('tabindex'))main.tabIndex=-1;
  if(selected.routes.length>1){
   const subnav=el('nav','u-section-subnav');subnav.setAttribute('aria-label',selected.title+' views');
   for(const [href,label] of selected.routes){
    const link=el('a','u-subnav-link',label);link.href=href;
    if(href.split('?')[0]===currentPath)link.setAttribute('aria-current','page');
    subnav.append(link);
   }
   main.prepend(subnav);
  }
 }
 document.body.prepend(skip,nav,header,shade);
 syncDrawer();
 if(!isCouncil)threadSlot.hidden=true;
 document.querySelectorAll('.shared-nav,.unified-nav,.cloud-return').forEach(x=>x.remove());
 const oldTop=document.querySelector('.topbar');if(oldTop){const pill=document.getElementById('system-pill');oldTop.querySelector('nav')?.remove();oldTop.querySelector('.brand')?.remove();if(pill)header.append(pill);oldTop.hidden=true;}
 document.querySelectorAll('body > nav').forEach(n=>n.hidden=true);
 const rail=document.querySelector('.shell > .rail');if(rail){rail.querySelector('.brand')?.remove();rail.querySelector('.rail-end')?.remove();rail.classList.add('u-section-tabs');}
 document.querySelectorAll('h1,h2').forEach(h=>{if(h.textContent==='Ultron is ready to evolve.')h.textContent='Your working space';});
 document.dispatchEvent(new CustomEvent('ultron:shell-ready'));
})();
