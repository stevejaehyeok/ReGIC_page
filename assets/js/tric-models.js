import {Comparison, colors, homeCamera, fullScreen} from './fixed-point-views.js?v=b5a642461b0e';
  function showImprovements(row, metrics) {
    const {independent, tric} = metrics || {};
    const valid = pair => Array.isArray(pair) && pair.length === 2 &&
                          pair.every(value => Number.isFinite(value) && value >= 0);
    if (!valid(independent) || !valid(tric)) return;

    const summary = row.querySelector('.tric-improvements');
    for (const [index, key, digits, unit] of [[0, 'fov', 3, '°'], [1, 'surface', 4, '']]) {
      const metric = '[data-metric="' + key + '"]';
      const before = independent[index], after = tric[index];
      summary.querySelector(metric + ' .tric-metric-before').textContent = before.toFixed(digits) + unit;
      summary.querySelector(metric + ' .tric-metric-after').textContent = after.toFixed(digits) + unit;

      const change = summary.querySelector(metric + ' .tric-metric-change');
      if (before === after) {
        change.textContent = '0.0%';
      } else {
        const direction = after < before ? 'lower' : 'higher';
        change.dataset.direction = direction;
        change.textContent = before === 0 ? 'Higher' :
          (100 * Math.abs(before - after) / before).toFixed(1) + '% ' + direction;
      }
    }
    summary.hidden = false;
  }

async function loadCameraPresets() {
  try {
    const url = new URL('../data/tric-camera-presets.json?v=4a29ef9d028a', import.meta.url);
    const response = await fetch(url);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const doc = await response.json();
    return doc.version === 1 ? doc.scenes ?? {} : {};
  } catch (error) {
    console.warn('TRIC camera presets could not be loaded.', error);
    return {};
  }
}
const presets = await loadCameraPresets();
function openingCamera(data) {
  const camera = homeCamera(data.frame);
  const preset = presets[data.id];
  if (!Array.isArray(preset?.target) || preset.target.length !== 3 || !preset.target.every(Number.isFinite) ||
      !Number.isFinite(preset.radius) || preset.radius <= 0 || !Number.isFinite(preset.fov) ||
      preset.fov <= 0 || preset.fov >= 180) return camera;
  return {...camera, target: preset.target, radius: preset.radius, fov: preset.fov};
}

const gallery = document.getElementById('tric-scenes');
const template = document.getElementById('tric-scene-template');
const examples = [], panels = [];
let active = null, auto = true, tick = 0, lastTime = 0, resumeAt = 0, holding = false, inView = false;
function animate(now) {
  tick=0;
  if (!auto || !inView || !active?.group || document.hidden) { lastTime=0; return; }
  if (!holding && now>=resumeAt && lastTime && active.group.panes.some(p => p.ready)) {
    const c=active.group.camera, theta=c.theta+Math.min(60,now-lastTime)*Math.PI/16000;
    // Keep the comparison levelled with this scene's ground-up estimate.
    const phi=active.data.frame.phi - .12*Math.sin(2*theta);
    active.group.setCamera({...c,theta,phi:Math.max(.01,Math.min(Math.PI-.01,phi))});
  }
  lastTime=now;
  tick=requestAnimationFrame(animate);
}
function start() { if (!tick && auto && inView && !document.hidden) tick=requestAnimationFrame(animate); }
function pauseOrbit() { resumeAt=performance.now()+3000; }

for (const data of tricCatalog.scenes) {
  const row=template.content.firstElementChild.cloneNode(true);
  row.dataset.label=data.name;
  row.hidden=true;
  gallery.append(row);
  showImprovements(row,data.alignmentMetrics);
  fullScreen(row);
  const state={data,row,home:openingCamera(data),visible:data.layers.map(()=>true),filter:'all',group:null};
  panels.push(state);
  examples.push({key:data.id,name:data.name,panel:row});
  const choices=row.querySelector('.layer-list');
  data.layers.forEach((layer,i)=>{
    const label=document.createElement('label'), check=document.createElement('input'), img=new Image();
    label.style.setProperty('--layer-color',colors[i%colors.length]);
    check.type='checkbox'; check.checked=true;
    check.addEventListener('change',()=>{state.visible[i]=check.checked; state.group?.update();});
    img.alt=layer.name; img.src=layer.image;
    label.append(check,document.createTextNode(layer.name),img);
    choices.append(label);
  });
  const status=row.querySelector('.tric-status');
  state.message=t=>{status.textContent=t;status.hidden=!t;};
  const buttons=[...row.querySelectorAll('.tric-filter-toggle')];
  for(const btn of buttons) {
    btn.disabled=!data.teacherLabels;
    if(btn.disabled)btn.title='Teacher labels were unavailable for this capture.';
    btn.addEventListener('click',()=>{
      state.filter=state.filter===btn.dataset.filter?'all':btn.dataset.filter;
      buttons.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===state.filter)));
      state.group?.update();
    });
  }
  const rot=row.querySelector('.tric-auto-rotate');
  state.rotation=()=>{rot.textContent=auto?'Camera Auto On':'Camera Auto Off';rot.setAttribute('aria-pressed',String(auto));};
  rot.addEventListener('click',()=>{auto=!auto;panels.forEach(p=>p.rotation());lastTime=0;start();});
  state.rotation();
  row.addEventListener('pointerdown',()=>{holding=true;pauseOrbit();});
  row.addEventListener('dblclick',e=>{if(e.target.closest('.point-slot'))state.group?.setCamera(state.home);});
}
function syncScene() {
  const next=panels.find(p=>!p.row.hidden);
  if (!next || next===active) return;
  active?.group?.dispose();
  if(active)active.group=null;
  active=next;
  active.group=new Comparison(active.row,active.data.frame,active.data.models,active.home,(part)=>{
    const layer=part.node.userData.layer;
    part.node.visible=next.visible[layer];
    part.material.size=1;
    part.setFilter(next.filter);
  },pauseOrbit,next.message);
  holding=false;lastTime=0;start();
}
const move=mountSceneTabs(document.getElementById('tric-choices'),examples);
mountSceneArrows(document.getElementById('tric-scene-navigation'),examples.length,move);
document.addEventListener('regic-example-change',syncScene);
syncScene();
if ('IntersectionObserver' in window) new IntersectionObserver(entries=>{
  inView=entries[0].isIntersecting;lastTime=0;start();
}).observe(gallery);
else {inView=true;start();}
window.addEventListener('pointerup',()=>{if(holding)pauseOrbit();holding=false;});
window.addEventListener('pointercancel',()=>{holding=false;});
document.addEventListener('visibilitychange',()=>{lastTime=0;start();});
document.getElementById('tric-pending').hidden=true;
document.querySelector('.tric-help').hidden=false;
