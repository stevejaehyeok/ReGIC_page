import {Comparison, homeCamera, defaultPointSize, fullScreen} from './fixed-point-views.js?v=b5a642461b0e';

const gallery=document.getElementById('rgg-scenes');
const strip=document.getElementById('rgg-choices');
const row=document.getElementById('rgg-object-template').content.firstElementChild.cloneNode(true);
gallery.append(row);
fullScreen(row);
const seek=row.querySelector('.rgg-step'),play=row.querySelector('.rgg-play'),heading=row.querySelector('.rgg-step-count');
const note=row.querySelector('.rgg-status'),debug=row.querySelector('.rgg-debug-tools');
const debugNote=debug.querySelector('[role=status]'), save=debug.querySelector('[data-save]'), restore=debug.querySelector('[data-restore]');
const file=debug.querySelector('[type=file]');
debug.hidden=new URLSearchParams(location.search).get('rggDebug')!=='1';
const storageKey='regic-rgg-object-views-v2';
const known=new Set(rggCatalog.map(item=>item.label));
const validSize=v=>Number.isFinite(v) && v>=0.25 && v<=128;
function validate(doc) {
  if (doc?.version!==1 || !doc.objects || typeof doc.objects!=='object' || Array.isArray(doc.objects))
    throw new Error('Expected a version 1 RGG camera preset file.');
  // Earlier exports include the retired gallery object. Keep the other views.
  const objects={...doc.objects};
  delete objects['Scene 007 #1'];
  for (const [key,record] of Object.entries(objects)) {
    const c=record?.camera;
    if (!known.has(key) || !validSize(record?.pointSize) || !c || !Number.isFinite(c.theta) ||
        !(Number.isFinite(c.phi) && c.phi>=0 && c.phi<=Math.PI) || !(Number.isFinite(c.radius) && c.radius>0) ||
        !(Number.isFinite(c.fov) && c.fov>0 && c.fov<180) ||
        !Array.isArray(c.target) || c.target.length!==3 || !c.target.every(Number.isFinite)) {
      throw new Error('Invalid object or camera settings for '+key+'.');
    }
  }
  return objects;
}
let pageDefaults={},saved={}, defaultsSignature='';
let active=-1, item, model, comparison, step=0, playing=true, ready=false, visible=true, timer;
const thumbs=[];
function message(t) { note.textContent=t;note.hidden=!t; }
function openingCamera() {
  return (saved[item.label] || pageDefaults[item.label])?.camera ?? homeCamera(model.frame);
}
function presetSize(label) {
  return pageDefaults[label]?.pointSize ?? defaultPointSize;
}
function cameraOverrides(doc) {
  // Keep camera files compatible while using the published point sizes.
  return Object.fromEntries(Object.entries(validate(doc)).map(([label,{camera}])=>[
    label,{camera,pointSize:presetSize(label)}
  ]));
}
function setStep(k) {
  step=k; seek.value=k;
  const label=k+(k===1?' step':' steps');
  heading.textContent=' ('+label+')';
  seek.setAttribute('aria-valuetext',label);
  comparison?.update();
  if (ready) message(model.counts[k] && model.counts[0] ? '' : 'No points at K='+
    [...new Set([0,k])].filter(i=>!model.counts[i]).join(' and K=')+'.');
}
function playback() {
  clearTimeout(timer);play.textContent=playing?'Stop':'Play';play.setAttribute('aria-pressed',String(playing));
  if (playing && ready && visible && !document.hidden) {
    timer=setTimeout(()=>{setStep((step+1)%11);playback();},step===10?900:180);
  }
}
seek.addEventListener('input',()=>{playing=false;setStep(seek.valueAsNumber);playback();});
play.addEventListener('click',()=>{playing=!playing;playback();});
function persist() {
  try {localStorage.setItem(storageKey,JSON.stringify({version:1,defaultsSignature,objects:saved}));return true;}
  catch {return false;}
}
save.addEventListener('click',()=>{
  if (!ready) return;
  const record={camera:comparison.current(),pointSize:presetSize(item.label)};
  validate({version:1,objects:{[item.label]:record}});
  saved={...saved,[item.label]:record};
  debugNote.textContent=persist()?'Saved '+item.label+'.':'Saved for this session. Download presets to keep a copy.';
});
restore.addEventListener('click',()=>{
  if(!ready) return;
  comparison.setCamera(openingCamera());
  debugNote.textContent='Restored '+item.label+'.';
});
debug.querySelector('[data-download]').addEventListener('click',()=>{
  const blob=new Blob([JSON.stringify({version:1,objects:{...pageDefaults,...saved}},null,2)+'\n'],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='rgg-camera-presets.json';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
});
debug.querySelector('[data-import]').addEventListener('click',()=>file.click());
file.addEventListener('change',async ()=>{
  try {
    if (!file.files.length) return;
    const records=cameraOverrides(JSON.parse(await file.files[0].text()));
    saved={...saved,...records};const persisted=persist();
    comparison?.setCamera(openingCamera());
    debugNote.textContent='Imported '+Object.keys(records).length+' object presets'+(persisted?'.':' for this session.');
  } catch(error){debugNote.textContent=error.message;}
  finally {file.value='';}
});

function select(index) {
  if (index===active) return;
  clearTimeout(timer);ready=false;comparison?.dispose();comparison=null;
  if (active>=0) thumbs[active].setAttribute('aria-pressed','false');
  active=index;item=rggCatalog[index];model=rggModelCatalog.objects[item.block];
  thumbs[active].setAttribute('aria-pressed','true');
  row.dataset.label=item.label;
  row.dataset.objectBlock=item.block;
  const pointSize=presetSize(item.label);
  setStep(0);debugNote.textContent='';
  save.disabled=restore.disabled=seek.disabled=play.disabled=true;
  comparison=new Comparison(row,model.frame,{independent:model.model,tric:model.model},openingCamera(),(part,side)=>{
    part.material.size=pointSize;
    part.node.visible=part.node.userData.step===model.frames[side==='independent'?0:step];
  },null,t=>{
    message(t);
    if (!t) {
      ready=true;
      save.disabled=restore.disabled=seek.disabled=play.disabled=false;
      setStep(step);playback();
    }
  });
  if (!model.model) message('This object has no valid points in any checkpoint.');
  playback();
}
async function init() {
  const response=await fetch('./assets/data/rgg-camera-presets.json',{cache:'no-store'});
  if (!response.ok) throw new Error('Could not load the RGG camera defaults.');
  pageDefaults=validate(await response.json());
  defaultsSignature=JSON.stringify(pageDefaults);
  try {
    const local=localStorage.getItem(storageKey);
    const overrides=local && JSON.parse(local);
    if (overrides?.defaultsSignature) {
      const oldDefaults=validate({version:1,objects:JSON.parse(overrides.defaultsSignature)});
      if (JSON.stringify(oldDefaults)===defaultsSignature) saved=cameraOverrides(overrides);
    }
  } catch {debugNote.textContent='Could not read the saved camera overrides in this browser.';}
  for (const [index,entry] of rggCatalog.entries()) {
    const button=document.createElement('button');
    button.type='button';button.className='rgg-object';button.setAttribute('aria-pressed','false');button.setAttribute('aria-label',entry.label);
    const img=new Image();img.alt='';img.loading='eager';img.fetchPriority='low';img.src=entry.crop;
    if(entry.mask) {
      const span=document.createElement('span');span.className='rgg-thumbnail';
      span.style.setProperty('--crop-mask','url("'+new URL(entry.mask,document.baseURI).href+'")');
      span.append(img);button.append(span);
    } else button.append(img);
    button.addEventListener('click',()=>select(index));
    thumbs.push(button);strip.append(button);
  }
  if (thumbs.length) {
    select(0);
    mountSceneArrows(document.getElementById('rgg-scene-navigation'),thumbs.length,
      offset=>select((active+offset+thumbs.length)%thumbs.length));
  }
}
document.addEventListener('visibilitychange',playback);
if ('IntersectionObserver' in window) new IntersectionObserver(entries=>{
  visible=entries[0].isIntersecting;playback();
}).observe(gallery);
init().catch(error=>message(error.message));
