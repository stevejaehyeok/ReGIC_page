import {ModelViewerElement} from '../vendor/model-viewer-4.0.0.min.js';

// Keep a screen pixel independent of camera distance and adaptive render resolution.
ModelViewerElement.minimumRenderScale = 1;
ModelViewerElement.modelCacheSize = 3;

export const colors = ['#2679bd','#e27e20','#259e85','#ad59a5','#c39c22','#697ccc','#d55356','#607d50'];
export const defaultFov = 45;
export const defaultPointSize = 1;

export function homeCamera(frame) {
  return {theta:0, phi:frame.phi, radius:frame.extent / Math.sin(defaultFov*Math.PI/360) * 1.08,
          target:[...frame.target], fov:defaultFov};
}
export function readCamera(view) {
  const {theta,phi,radius} = view.getCameraOrbit();
  const {x,y,z} = view.getCameraTarget();
  return {theta,phi,radius,target:[x,y,z],fov:view.getFieldOfView()};
}
function applyCamera(view, camera) {
  view.cameraTarget = camera.target.map(n => n + 'm').join(' ');
  view.cameraOrbit = camera.theta+'rad '+camera.phi+'rad '+camera.radius+'m';
  // The attribute is a framing FOV, while getFieldOfView() returns the actual
  // vertical FOV. Undo the component's aspect correction before restoring it.
  const box=view.getBoundingClientRect();
  const ideal=view.getIdealAspect();
  const scale=box.width>0 && box.height>0 && Number.isFinite(ideal) ?
    Math.max(1,ideal*box.height/box.width) : 1;
  const nominal=360/Math.PI*Math.atan(Math.tan(camera.fov*Math.PI/360)/scale);
  view.fieldOfView = nominal+'deg';
  view.jumpCameraToGoal();
}

// The public camera API drives navigation. Only POINTS material/geometry access
// uses the pinned model-viewer 4.0.0 scene symbol (not exposed by its materials API).
function pointScene(view) {
  const key = Object.getOwnPropertySymbols(view).find(s => s.description === 'scene');
  if (!key || !view[key]?.model) throw new Error('The point material could not be opened in model-viewer 4.0.0.');
  return view[key];
}

function pointPart(node, layerView) {
  const geometry = node.geometry;
  const material = node.material.clone();
  material.sizeAttenuation = false;
  material.size = defaultPointSize;
  material.toneMapped = false;
  material.transparent = false;
  material.opacity = 1;
  material.vertexColors = !layerView;
  material.color.set(layerView ? colors[node.userData.layer % colors.length] : '#ffffff');
  node.material = material;

  // The loader shares buffer geometry across the four panels. Each TRIC
  // panel needs its own index when object/background visibility changes.
  if (geometry.getAttribute('_object_id')) {
    const local = new geometry.constructor();
    for (const [name,attr] of Object.entries(geometry.attributes)) local.setAttribute(name,attr);
    local.boundingBox = geometry.boundingBox;
    local.boundingSphere = geometry.boundingSphere;
    node.geometry = local;
  }
  const indices = new Map();
  let filter = 'all';
  function setFilter(mode) {
    if (filter === mode) return;
    filter = mode;
    const id = node.geometry.getAttribute('_object_id');
    if (!id) return;
    if (mode !== 'all' && !indices.has(mode)) {
      const selected = [];
      for (let i=0;i<id.count;i++) {
        const value=id.getX(i);
        if (mode==='background' ? value===0 : value!==0 && value!==65535) selected.push(i);
      }
      // Build the BufferAttribute once, then reuse it on subsequent toggles.
      node.geometry.setIndex(selected);
      indices.set(mode,node.geometry.index);
    } else node.geometry.setIndex(mode==='all' ? null : indices.get(mode));
  }
  return {node,material,setFilter,dispose() {
    if (node.geometry !== geometry) node.geometry.dispose();
    material.dispose();
  }};
}

export class Comparison {
  constructor(row, frame, sources, camera, style, onInteraction, onStatus) {
    this.camera = camera;
    this.panes = [];
    this.driver = null;
    this.controls = new AbortController();
    this.resizeFrame = 0;
    this.resize = new ResizeObserver(() => {
      cancelAnimationFrame(this.resizeFrame);
      this.resizeFrame=requestAnimationFrame(()=>this.setCamera(this.camera));
    });
    this.style = style;
    this.onInteraction = onInteraction;
    this.onStatus = onStatus;
    this.pending = 0;
    for (const slot of row.querySelectorAll('.point-slot')) {
      const view = document.createElement('model-viewer');
      const side = slot.dataset.method, tint = slot.dataset.pointColors==='layer';
      const pane = {view,side,tint,parts:[],scene:null,ready:false};
      this.panes.push(pane);
      view.setAttribute('camera-controls','');
      view.setAttribute('disable-tap','');
      view.setAttribute('interaction-prompt','none');
      view.setAttribute('shadow-intensity','0');
      view.setAttribute('loading','eager');
      view.setAttribute('touch-action','pan-y');
      view.setAttribute('alt',(row.dataset.label||'Point cloud')+', '+side+(tint?', layer colors':', RGB'));
      view.minCameraOrbit = 'auto 0deg '+Math.min(frame.extent*.025,camera.radius)+'m';
      view.maxCameraOrbit = 'auto 180deg '+Math.max(frame.extent*12,camera.radius)+'m';
      view.zoomSensitivity = 0.4;
      view.minFieldOfView = Math.min(15,camera.fov)+'deg';
      view.maxFieldOfView = Math.max(75,camera.fov)+'deg';
      applyCamera(view,camera);
      const opts={signal:this.controls.signal};
      const interact = () => { this.driver=pane; this.onInteraction?.(); };
      for (const event of ['pointerdown','wheel','keydown']) {
        view.addEventListener(event,interact,{...opts,passive:true,capture:true});
      }
      view.addEventListener('camera-change',event => {
        if (!pane.ready || event.detail?.source!=='user-interaction' || this.driver!==pane) return;
        this.camera = readCamera(view);
        for (const peer of this.panes) if (peer!==pane && peer.ready) applyCamera(peer.view,this.camera);
        this.onInteraction?.();
      },opts);
      view.addEventListener('load',() => {
        try {
          pane.scene=pointScene(view);
          pane.scene.model.traverse(node => { if (node.isPoints) pane.parts.push(pointPart(node,tint)); });
          if (!pane.parts.length) throw new Error('The GLB has no POINTS primitive.');
          pane.ready=true;
          this.update(pane);
          applyCamera(view,this.camera);
          view.classList.add('point-ready');
          this.pending--;
          if (!this.pending && !this.failed) this.onStatus('');
        } catch(error) { this.failed=true; this.onStatus(error.message); }
      },opts);
      view.addEventListener('error',() => {this.failed=true;this.onStatus('Could not load '+sources[side]);},opts);
      slot.replaceChildren(view);
      this.resize.observe(slot);
      if (sources[side]) { this.pending++; view.src=sources[side]; }
    }
    if (this.pending) this.onStatus('Loading point clouds…');
  }
  current() {
    const p=this.driver?.ready ? this.driver : this.panes.find(p => p.ready);
    return p ? readCamera(p.view) : this.camera;
  }
  setCamera(camera) {
    this.camera=camera;
    for (const p of this.panes) if (p.ready) {
      applyCamera(p.view,camera);
    }
  }
  update(single) {
    for (const p of single ? [single] : this.panes) {
      if (!p.ready) continue;
      for (const part of p.parts) this.style(part,p.side);
      p.scene.queueRender();
    }
  }
  dispose() {
    this.controls.abort();
    this.resize.disconnect();
    cancelAnimationFrame(this.resizeFrame);
    for (const p of this.panes) {
      for (const part of p.parts) part.dispose();
      p.view.removeAttribute('src');
      p.view.remove();
      p.parts.length=0;
    }
    this.panes.length=0;
  }
}

export function fullScreen(row) {
  const btn=row.querySelector('.tric-fullscreen');
  btn.hidden=!document.fullscreenEnabled;
  btn.addEventListener('click',()=> (document.fullscreenElement===row ?
    document.exitFullscreen() : row.requestFullscreen()).catch(()=>{}));
  document.addEventListener('fullscreenchange',()=>{
    const yes=document.fullscreenElement===row;
    btn.textContent=yes?'Exit Full Screen':'Full Screen';
    btn.setAttribute('aria-pressed',String(yes));
  });
}
