// Windows use an exclusive end and an offset from the latest available bar.
let chartOffset = 0;
const defaultRange = () => 250;
function chartWindow(total){
  const unit = tf === 'W' ? 5 : 1;
  const min = Math.min(total, 5);
  const count = Math.min(total, Math.max(min, Math.ceil(range / unit)));
  chartOffset = Math.max(0, Math.min(total - count, chartOffset));
  const end = total - chartOffset;
  return {total, min, unit, count, end, start:end-count};
}
function setRange(n){
  chartOffset = 0;
  range = n;
  chart(cur);
}
function shiftChart(view, count, end){
  const offset = Math.max(0, Math.min(view.total-count, Math.round(view.total-end)));
  if (view.count === count && chartOffset === offset) return;
  if (count !== view.count) range = count * view.unit;
  chartOffset = offset;
  chart(cur);
}
function zoomChart(factor, anchor=1){
  const v = $('#chart').view;
  const count = Math.min(v.total, Math.max(v.min, Math.round(v.count * factor)));
  shiftChart(v, count, v.end + (count-v.count)*(1-anchor));
}
function chartControls(el, view, dates){
  el.view = view;
  const date = d => new Date(d+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'2-digit'});
  $('#chart-dates').textContent = date(dates[view.start]) + ' – ' + date(dates[view.end-1]);
  $('.ctitle span:first-child').hidden = !!chartOffset;
  $('.ctitle span:last-child').hidden = !chartOffset;
  $('#zoom-out').disabled = view.count === view.total;
  $('#zoom-in').disabled = view.count === view.min;
  el.querySelector('#pc').setAttribute('aria-label', (tf==='W'?'Weekly':'Daily')+' candles, '+$('#chart-dates').textContent);
  document.querySelectorAll('[data-range]').forEach(b=>{
    const selected = !chartOffset && range === Number(b.dataset.range);
    b.classList.toggle('on', selected);
    b.setAttribute('aria-pressed', selected);
  });
  const showPair = $('#show-pair');
  if (showPair) showPair.hidden = tf==='D' && layers.rsi &&
    rsiSignals(DATA[cur]).every(q=>q.a>=view.start && q.b<view.end);

  // Capture on the stable container so replacing the SVG cannot interrupt a gesture.
  if (el.onpointerdown) return;
  const points = new Map();
  const relative = x => (x - el.getBoundingClientRect().left) / el.view.width;
  let start, center, distance, dragged;
  function measure(){
    const [a,b] = points.values();
    return b ? [(a.x+b.x)/2, Math.hypot(a.x-b.x,a.y-b.y)] : [a.x,0];
  }
  function begin(){
    start = el.view;
    [center,distance] = measure();
  }
  el.onpointerdown = e=>{
    if (e.button !== 0 || !e.target.closest('#pc') || points.size >= 2) return;
    el.setPointerCapture(e.pointerId);
    points.set(e.pointerId,{x:e.clientX,y:e.clientY});
    dragged = points.size > 1;
    begin();
    if (dragged) $('#pc').onmouseleave();
    else $('#pc').onmousemove(e);
  };
  el.onpointermove = e=>{
    if (!points.has(e.pointerId)) return;
    points.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const [x,d] = measure();
    if (!dragged && Math.abs(x-center)<4) return;
    dragged = true;
    $('#pc').onmouseleave();
    const count = d && distance ? Math.min(start.total,Math.max(start.min,Math.round(start.count*distance/d))) : start.count;
    const bar = start.start + relative(center)*start.count;
    shiftChart(el.view,count,bar+(1-relative(x))*count);
  };
  el.onpointerup = el.onpointercancel = el.onlostpointercapture = e=>{
    if (!points.delete(e.pointerId)) return;
    if (points.size) begin();
    if (dragged || e.type==='pointercancel') $('#pc').onmouseleave();
  };
  el.addEventListener('wheel', e=>{
    // The chart fills most of the screen, so a plain scroll must move the page. A trackpad pinch arrives with ctrlKey.
    if (!e.target.closest('#pc') || !e.deltaY || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const anchor = Math.min(1,Math.max(0,relative(e.clientX)));
    zoomChart(e.deltaY < 0 ? .83 : 1.2,anchor);
  },{passive:false});
  el.onkeydown = e=>{
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const v = el.view, step = Math.max(1,Math.round(v.count/5));
    if (['+','='].includes(e.key)) zoomChart(.75);
    else if (e.key==='-') zoomChart(1.33);
    else if (e.key==='ArrowLeft' || e.key==='ArrowRight')
      shiftChart(v,v.count,v.end+(e.key==='ArrowLeft'?-step:step));
    else if (e.key==='Home') setRange(defaultRange());
    else return;
    e.preventDefault();
  };
}
