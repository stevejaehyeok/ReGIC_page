(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const index = tricCatalog;
  const scenes = index ? (index.scenes || [{id: 'scene', name: 'Scene', inline: index}]) : [];
  if (!scenes.length && !byId('rgg')?.hasAttribute('data-endpoints')) return;

  const sides = ['independent', 'tric'];
  const objectGallery = byId('rgg')?.dataset.objectsOnly === 'true';
  const pointSizes = {normal: objectGallery ? 1.8 : 1, fullscreen: objectGallery ? 1.8 : 1};
  const autoRotateByViewer = {tric: true, rgg: window.regicRGGAssets?.params.get('rotate') !== '0'};
  const pointSizeMode = element => document.fullscreenElement?.contains(element) ? 'fullscreen' : 'normal';
  const palette = ['#2679bd', '#e27e20', '#259e85', '#ad59a5', '#c39c22', '#697ccc', '#d55356', '#607d50'];
  const tints = palette.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));
  const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  const radians = Math.PI / 180;
  const fullTurn = 2 * Math.PI;
  const turnSpeed = fullTurn / 32;
  const waveHeight = 10 * radians;
  const idleDelay = 3000;
  const referenceAspect = 4 / 3;
  const focal = 1 / Math.tan(22.5 * radians);
  const basePitch = 7 * radians;
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const smoothstep = t => t * t * (3 - 2 * t);
  const wrapYaw = yaw => (yaw % fullTurn + fullTurn) % fullTurn;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
  const unit = v => { const length = Math.hypot(...v); return v.map(value => value / length); };
  function groundFrame(coordinates, groundUp) {
    // The up direction is in the same camera coordinates as the serialized points.
    const signs = coordinates === 'opengl' ? [1, 1, 1] : [1, -1, -1];
    if (!Array.isArray(groundUp) || groundUp.length !== 3 || !groundUp.every(Number.isFinite) || Math.hypot(...groundUp) < 1e-8) {
      return {axes: [[signs[0], 0, 0], [0, signs[1], 0], [0, 0, signs[2]]], pitch: basePitch, aligned: false};
    }
    const up = unit(groundUp.map((value, i) => value * signs[i]));
    let back = [-up[2] * up[0], -up[2] * up[1], 1 - up[2] * up[2]];
    if (Math.hypot(...back) < 1e-6) back = cross([1, 0, 0], up);
    back = unit(back);
    const right = unit(cross(up, back));
    const axes = [right, up, back].map(axis => axis.map((value, i) => value * signs[i]));
    return {axes, pitch: Math.asin(clamp(up[2], -1, 1)), aligned: true};
  }
  function orbitPitch(scene, yaw) {
    const wobble = clamp(scene.ground.pitch + waveHeight * Math.sin(2 * yaw), -Math.PI / 2, Math.PI / 2);
    if (!scene.ground.aligned) return wobble;
    const fromOverhead = Math.abs(wrapYaw(yaw) - Math.PI / 2);
    const approach = clamp((fromOverhead - 10 * radians) / (45 * radians), 0, 1);
    const overhead = 1 - smoothstep(approach);
    return (1 - overhead) * wobble + overhead * (Math.PI / 2);
  }
  const objectOrbitStops = [
    {yaw: 0,             pitch: 90 * radians}, // Top
    {yaw: -90 * radians, pitch: 0},            // Right
    {yaw: 0,             pitch: 0},            // Level front
    {yaw: 90 * radians,  pitch: 0}             // Left
  ];
  const objectOrbitSpeed = 1.5;
  const objectOrbitTravel = 6;
  const objectOrbitHold = 2 * objectOrbitSpeed; // Two seconds between transitions.
  const objectOrbitStartHold = objectOrbitSpeed; // One second at the source view.
  const objectOrbitLeg = objectOrbitHold + objectOrbitTravel;
  function objectOrbitPose(time, sourcePitch) {
    const timelineTime = time + objectOrbitHold - objectOrbitStartHold;
    const leg = Math.floor(timelineTime / objectOrbitLeg);
    const before = leg === 0 ? {yaw: 0, pitch: sourcePitch}
                             : objectOrbitStops[(leg - 1) % objectOrbitStops.length];
    const after = objectOrbitStops[leg % objectOrbitStops.length];
    const legTime = timelineTime - leg * objectOrbitLeg;
    const blend = smoothstep(clamp((legTime - objectOrbitHold) / objectOrbitTravel, 0, 1));
    return {
      yaw: before.yaw + blend * (after.yaw - before.yaw),
      pitch: before.pitch + blend * (after.pitch - before.pitch)
    };
  }
  const lens = aspect => focal * Math.min(1, aspect / referenceAspect);
  const surface = document.createElement('canvas');
  const rows = new Map();
  let renderer = null;
  let contextLost = false;
  let animation = 0;

  function schedule() {
    if (!animation && !document.hidden && !contextLost) animation = requestAnimationFrame(paint);
  }
  function paint(now) {
    animation = 0;
    let running = false;
    for (const row of rows.values()) if (row.paint(now)) running = true;
    if (running) schedule();
  }

  function closestOrbitDistance(scene) {
    // Estimate the framing distance along the original path using bounds from both clouds.
    const size = 32, step = 2 / size;
    const low = new Float32Array(size * size).fill(Infinity);
    const high = new Float32Array(size * size).fill(-Infinity);
    const [cx, cy, cz] = scene.center;
    const [right, up, back] = scene.ground.axes;
    for (const cloud of Object.values(scene.clouds).flat()) {
      const p = new Float32Array(cloud.bytes.buffer, cloud.bytes.byteOffset, cloud.count * 3);
      for (let i = 0; i < p.length; i += 3) {
        const dx = (p[i] - cx) / scene.radius;
        const dy = (p[i + 1] - cy) / scene.radius;
        const dz = (p[i + 2] - cz) / scene.radius;
        const x = right[0]*dx + right[1]*dy + right[2]*dz;
        const y = up[0]*dx + up[1]*dy + up[2]*dz;
        const z = back[0]*dx + back[1]*dy + back[2]*dz;
        const ix = clamp(Math.floor((x + 1) / step), 0, size - 1);
        const iz = clamp(Math.floor((z + 1) / step), 0, size - 1);
        const cell = iz * size + ix;
        low[cell] = Math.min(low[cell], y);
        high[cell] = Math.max(high[cell], y);
      }
    }
    const corners = [];
    for (let cell = 0; cell < low.length; cell++) {
      if (low[cell] > high[cell]) continue;
      const left = (cell % size) * step - 1, back = Math.floor(cell / size) * step - 1;
      for (const x of [left, left + step]) for (const y of [low[cell], high[cell]]) {
        for (const z of [back, back + step]) corners.push(x, y, z);
      }
    }
    const count = 96;
    let closest = Infinity;
    for (let i = 0; i < count; i++) {
      const yaw = i * fullTurn / count, pitch = orbitPitch(scene, yaw);
      const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      let distance = .15;
      for (let j = 0; j < corners.length; j += 3) {
        const x = corners[j], y = corners[j + 1], z = corners[j + 2];
        const q = -s * x + c * z;
        const width = Math.abs(c * x + s * z) / referenceAspect;
        const height = Math.abs(cp * y - sp * q);
        distance = Math.max(distance, sp * y + cp * q + focal * Math.max(width, height) / .93);
      }
      closest = Math.min(closest, distance);
    }
    return closest;
  }

  function bytes64(text) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
    const binary = atob(text);
    const result = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
    return result;
  }
  async function decodeCloud(cloud) {
    if (typeof cloud === 'string') {
      const bytes = bytes64(cloud);
      if (bytes.length % 12) throw new Error('Invalid XYZ data.');
      if (!littleEndian) {
        const raw = new DataView(bytes.buffer);
        for (let i = 0; i < bytes.length; i += 4) raw.setFloat32(i, raw.getFloat32(i, true), false);
      }
      return {bytes, count: bytes.length / 12, rgb: false};
    }
    if (!window.DecompressionStream) throw new Error('Open the viewer in a browser that supports gzip decompression.');
    const compressed = new Blob([bytes64(cloud.data)]);
    const stream = compressed.stream().pipeThrough(new DecompressionStream('gzip'));
    const planes = new Uint8Array(await new Response(stream).arrayBuffer());
    const {count, rgb} = cloud;
    if (!Number.isSafeInteger(count) || count < 0 || (rgb && !count) || planes.length !== count * (rgb ? 15 : 12)) {
      throw new Error('Invalid point-cloud data.');
    }
    const bytes = new Uint8Array(planes.length);
    const posBytes = 12 * count;
    for (let plane = 0; plane < (rgb ? 15 : 12); plane++) {
      const xyz = plane < 12;
      const stride = xyz ? 12 : 3;
      const start = xyz ? (littleEndian ? plane : plane ^ 3) : posBytes + plane - 12;
      let dst = start;
      for (let src = plane * count, end = src + count; src < end; src++, dst += stride) bytes[dst] = planes[src];
    }
    return {bytes, count, rgb};
  }


  const idPalette = [[0,114,178],[213,94,0],[0,150,110],[171,71,157],[214,142,0],[83,83,184],[193,57,68],[30,143,162]];
  async function decodeObjectIds(source, count) {
    if (source == null) return null;
    let result;
    if (source instanceof Uint8Array || source instanceof Uint16Array) result = source;
    else if (typeof source === 'string') result = bytes64(source);
    else {
      const bytes = bytes64(source.data);
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      const buffer = await new Response(stream).arrayBuffer();
      if (source.dtype === 'u16') {
        result = new Uint16Array(count);
        if (buffer.byteLength !== count * 2) throw new Error('Invalid teacher coverage length.');
        const view = new DataView(buffer);
        for (let i = 0; i < count; i++) result[i] = view.getUint16(i * 2, true);
      } else result = new Uint8Array(buffer);
    }
    if (result.length !== count) throw new Error('Teacher coverage does not match the saved point samples.');
    return result;
  }

  // Legacy mixed clouds have an ID for each sampled point. Dense clouds also
  // supply exact hull vertices when they make camera calculations cheaper.
  const focusIndices = new WeakMap();
  function objectIndices(ids, objectId) {
    let byObject = focusIndices.get(ids);
    if (!byObject) { byObject = new Map(); focusIndices.set(ids, byObject); }
    if (!byObject.has(objectId)) {
      let count = 0;
      for (const id of ids) if (id === objectId) count++;
      const indices = new Uint32Array(count);
      for (let i = 0, j = 0; i < ids.length; i++) if (ids[i] === objectId) indices[j++] = i;
      byObject.set(objectId, indices);
    }
    return byObject.get(objectId);
  }
  function setFocusGeometry(scene, side) {
    if (!scene.objectId) return;
    const box = scene.objectBounds?.[scene.objectId];
    if (box && scene.focus.independent?.objectId === scene.objectId && scene.focus.independent.bounds === box) {
      scene.focus[side] = scene.focus.independent;
      return;
    }
    const points = [];
    const lo = box ? box[0] : [Infinity,Infinity,Infinity], hi = box ? box[1] : [-Infinity,-Infinity,-Infinity];
    if (box) {
      for (const x of [lo[0],hi[0]]) for (const y of [lo[1],hi[1]]) for (const z of [lo[2],hi[2]]) points.push(x,y,z);
    }
    const clouds = box ? [] : scene.clouds[side];
    for (let layer=0; layer<clouds.length; layer++) {
      const cloud = clouds[layer];
      if (!scene.visible[cloud.layerIndex ?? layer] || !cloud.objectIds) continue;
      if (cloud.denseObjectId && cloud.denseObjectId !== scene.objectId) continue;
      const xyz = new Float32Array(cloud.bytes.buffer, cloud.bytes.byteOffset, cloud.count * 3);
      for (const i of cloud.hullIndices || objectIndices(cloud.objectIds, scene.objectId)) {
        for (let k = 0; k < 3; k++) {
          const v = xyz[i*3+k];
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
          points.push(v);
        }
      }
    }
    if (!points.length) { scene.focus[side] = null; return; }
    const center = lo.map((v,i) => (v+hi[i])/2);
    const radius = Math.hypot(...hi.map((v,i) => v-lo[i]))/2 || 1;
    const axes = scene.ground.axes;
    const out = new Float32Array(points.length);
    for (let i = 0; i < points.length; i += 3) {
      const x=(points[i]-center[0])/radius, y=(points[i+1]-center[1])/radius, z=(points[i+2]-center[2])/radius;
      for (let k=0; k<3; k++) out[i+k]=axes[k][0]*x+axes[k][1]*y+axes[k][2]*z;
    }
    const delta = center.map((v, i) => (v - scene.center[i]) / scene.radius);
    scene.focus[side] = {center, radius, points:out, objectId:scene.objectId, fixed:!!box, bounds:box,
                         sceneOffset:axes.map(axis => dot(axis,delta)),
                         sceneScale:radius / scene.radius};
  }
  function objectCamera(focus, cam, full, aspect, zoom, lockOrbitFraming) {
    if (lockOrbitFraming) {
      // The normalized object fits inside a unit sphere. Fit its tangent cone
      // once per viewport shape, independently of the current camera angle.
      const distance = Math.hypot(1, lens(aspect) / (.85 * Math.min(1, aspect))) * zoom;
      return {...cam, distance, pointScale:1/zoom, pointView:[1,1,1,0]};
    }
    const c=Math.cos(cam.yaw), s=Math.sin(cam.yaw), cp=Math.cos(cam.pitch), sp=Math.sin(cam.pitch);
    const points=focus.points, near=.005;
    const fy=lens(aspect)/.85, fx=fy/aspect;
    let right=-Infinity, left=-Infinity, top=-Infinity, bottom=-Infinity, front=-Infinity;
    for (let i=0; i<points.length; i+=3) {
      const x=points[i], y=points[i+1], z=points[i+2], q=-s*x+c*z;
      const vx=c*x+s*z, vy=cp*y-sp*q, vz=sp*y+cp*q;
      right=Math.max(right,vz+fx*vx); left=Math.max(left,vz-fx*vx);
      top=Math.max(top,vz+fy*vy); bottom=Math.max(bottom,vz-fy*vy);
      front=Math.max(front,vz);
    }
    // With these offsets the limiting axis touches both edges of the 85% frame.
    const fit=focus.fixed ? Math.max(.15, front+near, right, left, top, bottom) :
                            Math.max(.15, front+near, (right+left)/2, (top+bottom)/2);
    const distance=fit*zoom;
    const panX=cam.panX+(focus.fixed ? 0 : (left-right)/(2*fx)), panY=cam.panY+(focus.fixed ? 0 : (bottom-top)/(2*fy));
    const [ox,oy,oz]=focus.sceneOffset, oq=-s*ox+c*oz;
    const bx=c*ox+s*oz, by=cp*oy-sp*oq, bz=sp*oy+cp*oq, a=focus.sceneScale;
    // Project the same visible-layer object points into both cameras. Focal
    // length and viewport height cancel in the ratio of their pixel extents.
    const bounds=()=>[Infinity,Infinity,-Infinity,-Infinity];
    const objectBox=bounds(), sceneBox=bounds();
    function include(box, x, y) {
      box[0]=Math.min(box[0],x); box[1]=Math.min(box[1],y);
      box[2]=Math.max(box[2],x); box[3]=Math.max(box[3],y);
    }
    const sceneDistance=full.distance-bz;
    let gain=Math.max(near,sceneDistance)/(a*Math.max(near,distance));
    // A footprint crossing the near plane has no finite unclipped projection.
    // In that case use the local magnification at the orbit center.
    if (distance-front > near && sceneDistance-a*front > near) {
      for (let i=0; i<points.length; i+=3) {
        const x=points[i], y=points[i+1], z=points[i+2], q=-s*x+c*z;
        const vx=c*x+s*z, vy=cp*y-sp*q, vz=sp*y+cp*q;
        const od=distance-vz, sd=sceneDistance-a*vz;
        include(objectBox,(vx+panX)/od,(vy+panY)/od);
        include(sceneBox,(a*vx+bx+full.panX)/sd,(a*vy+by+full.panY)/sd);
      }
      const ow=objectBox[2]-objectBox[0], oh=objectBox[3]-objectBox[1];
      const sw=sceneBox[2]-sceneBox[0], sh=sceneBox[3]-sceneBox[1];
      if (Math.min(ow,oh,sw,sh)>1e-10) gain=Math.sqrt((ow/sw)*(oh/sh));
      else if (Math.hypot(sw,sh)>1e-10 && Math.hypot(ow,oh)>1e-10) gain=Math.hypot(ow,oh)/Math.hypot(sw,sh);
    }
    return {...cam,distance,panX,panY,pointScale:gain,pointView:[full.referenceDistance,full.distance,a,bz]};
  }

  function createRenderer() {
    const gl = surface.getContext('webgl', {alpha: false, antialias: false, depth: true});
    if (!gl) throw new Error('WebGL is unavailable in this browser.');
    function shader(type, source) {
      const result = gl.createShader(type);
      gl.shaderSource(result, source);
      gl.compileShader(result);
      if (!gl.getShaderParameter(result, gl.COMPILE_STATUS)) throw new Error('The point shader could not compile.');
      return result;
    }
    const vert = shader(gl.VERTEX_SHADER, `
      precision highp float;
      attribute vec3 xyz, rgb, objectColor;
      attribute float objectId;
      uniform float filterMode, selectedObject;
      uniform vec3 center, axisRight, axisUp, axisBack, tint;
      uniform vec4 turn, pointView;
      uniform vec2 pan, pointSizeRange;
      uniform float radius, distanceFromTarget, aspect, focal, pointSize;
      uniform bool colorByLayer;
      varying lowp vec3 color;
      varying mediump vec2 pointFootprint;
      void main() {
        vec3 delta = (xyz - center) / radius;
        vec3 p = vec3(dot(axisRight, delta), dot(axisUp, delta), dot(axisBack, delta));
        vec3 q = vec3(turn.y*p.x + turn.x*p.z, p.y, -turn.x*p.x + turn.y*p.z);
        vec3 v = vec3(q.x, turn.w*q.y - turn.z*q.z, turn.z*q.y + turn.w*q.z);
        float depth = distanceFromTarget - v.z;
        const float near = 0.005, far = 160.0;
        gl_Position = vec4((v.x + pan.x)*focal/aspect, (v.y + pan.y)*focal,
                           (far+near)/(far-near)*depth - 2.0*far*near/(far-near), depth);
        // Apply the whole-scene depth correction once. pointSize already
        // includes the actual focused/whole-scene projected footprint ratio.
        float sceneZ = pointView.z * v.z + pointView.w;
        float diameter = pointSize * max(near, pointView.x - sceneZ) / max(near, pointView.y - sceneZ);
        float rasterDiameter = clamp(diameter, pointSizeRange.x, pointSizeRange.y);
        gl_PointSize = rasterDiameter;
        // Preserve apparent area when the diameter is below the rasterizer minimum.
        float subpixelScale = min(1.0, diameter / rasterDiameter);
        pointFootprint = vec2(rasterDiameter, subpixelScale * subpixelScale);
        color = colorByLayer ? (dot(objectColor,objectColor)>0.0 ? objectColor : tint) : rgb;
        if ((filterMode != 0.0 && objectId == 65535.0) ||
            (filterMode == 1.0 && (objectId == 0.0 || (selectedObject > 0.0 && objectId != selectedObject))) ||
            (filterMode == 2.0 && objectId != 0.0)) gl_Position = vec4(2.0,2.0,2.0,1.0);
      }`);
    const frag = shader(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying lowp vec3 color;
      varying mediump vec2 pointFootprint;
      void main() {
        float radius = length(gl_PointCoord - vec2(0.5));
        float coverage = clamp((0.5 - radius) * pointFootprint.x + 0.5, 0.0, 1.0);
        if (coverage <= 0.0) discard;
        gl_FragColor = vec4(color, coverage * pointFootprint.y);
      }`);
    const program = gl.createProgram();
    gl.attachShader(program, vert); gl.attachShader(program, frag); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('The point shader could not link.');
    gl.deleteShader(vert); gl.deleteShader(frag);
    gl.useProgram(program);
    const xyz = gl.getAttribLocation(program, 'xyz'), rgb = gl.getAttribLocation(program, 'rgb');
    const objectId = gl.getAttribLocation(program, 'objectId'), objectColor = gl.getAttribLocation(program, 'objectColor');
    const u = {};
    for (const name of ['center', 'axisRight', 'axisUp', 'axisBack', 'radius', 'distanceFromTarget', 'pointView', 'aspect', 'focal', 'pointSize', 'pointSizeRange', 'turn', 'pan', 'tint', 'colorByLayer', 'filterMode', 'selectedObject']) {
      u[name] = gl.getUniformLocation(program, name);
    }
    gl.enableVertexAttribArray(xyz);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const pointSizeRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    const buffers = new WeakMap();
    function bind(bytes) {
      let buffer = buffers.get(bytes);
      if (!buffer) {
        buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW);
        buffers.set(bytes, buffer);
      } else gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    }
    function discard(bytes) {
      if (bytes && buffers.has(bytes)) {
        gl.deleteBuffer(buffers.get(bytes));
        buffers.delete(bytes);
      }
    }
    function dropPositions(oldClouds, nextClouds) {
      const keep = new Set(nextClouds.map(item => item.bytes));
      for (const item of oldClouds) if (!keep.has(item.bytes)) discard(item.bytes);
    }
    function release(scene) {
      for (const side of sides) for (const cloud of scene.clouds[side]) discard(cloud.bytes);
      for (const bytes of scene.attributes) discard(bytes);
      scene.attributes.clear();
    }
    function bindShared(scene, bytes) { bind(bytes); scene.attributes.add(bytes); }
    function colorBytes(scene, ids, layer) {
      let byLayer = scene.objectColors.get(ids);
      if (!byLayer) { byLayer = new Map(); scene.objectColors.set(ids, byLayer); }
      if (!byLayer.has(layer)) {
        const color = new Uint8Array(ids.length * 3);
        for (let i = 0; i < ids.length; i++) {
          const id = ids[i];
          if (id && scene.latestLayers[id] === layer) {
            const tint = idPalette[(id - 1) % idPalette.length];
            color[3*i] = tint[0]; color[3*i+1] = tint[1]; color[3*i+2] = tint[2];
          }
        }
        byLayer.set(layer, color);
      }
      return byLayer.get(layer);
    }
    function draw(scene, side, cam, useTint, display) {
      const canvas = display.canvas;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const box = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(box.width*dpr)), h = Math.max(1, Math.round(box.height*dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      if (surface.width !== w || surface.height !== h) { surface.width = w; surface.height = h; }
      const shade = scene.backgroundShade;
      gl.clearColor(shade, shade, shade, 1);
      gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const frame = scene.focus[side] || scene;
      gl.uniform3fv(u.center, frame.center);
      gl.uniform3fv(u.axisRight, scene.ground.axes[0]);
      gl.uniform3fv(u.axisUp, scene.ground.axes[1]);
      gl.uniform3fv(u.axisBack, scene.ground.axes[2]);
      gl.uniform1f(u.radius, frame.radius);
      gl.uniform1f(u.distanceFromTarget, cam.distance);
      gl.uniform4fv(u.pointView, cam.pointView || [cam.referenceDistance,cam.distance,1,0]);
      const basePointSize = (scene.pointSizes || pointSizes)[pointSizeMode(canvas)];
      gl.uniform1f(u.aspect, w/h); gl.uniform1f(u.focal, lens(w/h));
      gl.uniform1f(u.pointSize, basePointSize * dpr * (cam.pointScale ?? 1));
      gl.uniform2fv(u.pointSizeRange, pointSizeRange);
      gl.uniform2f(u.pan, cam.panX, cam.panY);
      gl.uniform4f(u.turn, Math.sin(cam.yaw), Math.cos(cam.yaw), Math.sin(cam.pitch), Math.cos(cam.pitch));
      gl.uniform1f(u.filterMode, scene.filter === 'objects' ? 1 : scene.filter === 'background' ? 2 : 0);
      gl.uniform1f(u.selectedObject, scene.objectId);
      scene.clouds[side].forEach((item, index) => {
        const i = item.layerIndex ?? index;
        if (!item.count || !scene.visible[i]) return;
        bind(item.bytes);
        gl.vertexAttribPointer(xyz, 3, gl.FLOAT, false, 0, 0);
        if (item.rgb) {
          gl.enableVertexAttribArray(rgb);
          if (item.colors) bindShared(scene, item.colors);
          gl.vertexAttribPointer(rgb, 3, gl.UNSIGNED_BYTE, true, 0, item.colors ? 0 : item.count * 12);
        } else {
          gl.disableVertexAttribArray(rgb);
          gl.vertexAttrib3f(rgb, 1, 1, 1);
        }
        if (item.objectIds && scene.filter !== 'all') {
          bindShared(scene, item.objectIds);
          gl.enableVertexAttribArray(objectId);
          gl.vertexAttribPointer(objectId, 1, item.objectIds.BYTES_PER_ELEMENT === 2 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE, false, 0, 0);
        } else {
          gl.disableVertexAttribArray(objectId); gl.vertexAttrib1f(objectId, 0);
        }
        if (item.objectIds && scene.latestLayers && useTint) {
          bindShared(scene, colorBytes(scene, item.objectIds, i));
          gl.enableVertexAttribArray(objectColor);
          gl.vertexAttribPointer(objectColor, 3, gl.UNSIGNED_BYTE, true, 0, 0);
        } else {
          gl.disableVertexAttribArray(objectColor); gl.vertexAttrib3f(objectColor,0,0,0);
        }
        gl.uniform1i(u.colorByLayer, useTint || !item.rgb ? 1 : 0);
        gl.uniform3fv(u.tint, tints[i % tints.length]);
        gl.drawArrays(gl.POINTS, 0, item.count);
      });
      display.drawImage(surface, 0, 0);
    }
    return {release, draw, dropPositions};
  }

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

  async function loadTricScene(entry) {
    if (entry.inline) return entry.inline;
    // The existing payload files write their JSON into the adjacent element.
    const sink = document.createElement('script');
    sink.type = 'application/json';
    try {
      await loadRegicScript('./assets/tric/' + encodeURIComponent(entry.block) + '.js', sink);
      return JSON.parse(sink.textContent);
    } finally {
      sink.remove();
    }
  }

  function createScene(row, entry, adapter = null) {
    const status = row.querySelector('.tric-status');
    const list = row.querySelector('.layer-list');
    const localPointSizes = entry.pointSizes || (Number.isFinite(entry.pointSize) ?
      {normal:entry.pointSize, fullscreen:entry.pointSize} : pointSizes);
    const full = row.querySelector('.tric-fullscreen');
    const visibleLayers = [];
    const displays = [];
    const home = {yaw: 0, pitch: 0, distance: 2, referenceDistance: 2, panX: 0, panY: 0};
    const camera = {...home};
    const orbitResume = {yaw: home.yaw, pitch: home.pitch, progress: 1};
    const contacts = new Map();
    let current = null;
    let pendingRight = null, mode = 'all', selectedObject = 0, focusZoom = 1, savedView = null;
    let maskPromise = null, filterRequest = 0, filterNotice = '';
    const filterButtons = adapter ? [] : Array.from(row.querySelectorAll('.tric-filter-toggle'));
    function updateButtons() {
      for (const button of filterButtons) button.setAttribute('aria-pressed', String(mode === button.dataset.filter));
    }
    async function attachMasks() {
      if (sides.every(side => current.clouds[side].every(item => item.objectIds))) return true;
      if (!maskPromise) maskPromise = (async () => {
        const inline = document.getElementById('tric-masks');
        const masks = (inline && JSON.parse(inline.textContent)[entry.id]) ||
          window.REGIC_TRIC_MASKS?.[entry.id] || (await window.regicRGGAssets?.meta(entry.id))?.tricMasks;
        if (!masks) return false;
        const pairs = await Promise.all(sides.flatMap(side => current.clouds[side].map(async (item,i) => {
          const ids = await decodeObjectIds(masks[side]?.[i], item.count);
          if (!ids) throw new Error('Teacher coverage is incomplete for this scene.');
          return [item,ids];
        })));
        for (const [item,ids] of pairs) item.objectIds = ids;
        return true;
      })();
      return maskPromise;
    }
    for (const button of filterButtons) button.addEventListener('click', async () => {
      if (!current) return;
      const requested = button.dataset.filter, request = ++filterRequest;
      try {
        if (requested !== mode && !(await attachMasks())) {
          if (request !== filterRequest) return;
          filterNotice = 'Teacher-mesh coverage has not been exported for this scene.';
          message(filterNotice);
          return;
        }
        if (request !== filterRequest) return;
        filterNotice = ''; message('');
        setFilter(mode === requested ? 'all' : requested);
      } catch (error) {
        maskPromise = null;
        if (request !== filterRequest) return;
        filterNotice = 'Point filter: ' + error.message; message(filterNotice);
      }
    });
    let started = false, failed = false, inView = false, dirty = true;
    let previousTime = null, lastPaint = -Infinity, resumeAt = 0;
    const viewer = adapter ? 'rgg' : 'tric';
    const useObjectOrbit = viewer === 'rgg' && entry.lockOrbitFraming === true;
    let objectOrbitTime = 0;
    const rotateButton = row.querySelector('.' + viewer + '-auto-rotate');
    if (rotateButton) {
      const rotateEvent = 'regic-' + viewer + '-rotate';
      function updateRotate() {
        rotateButton.setAttribute('aria-pressed', String(autoRotateByViewer[viewer]));
        rotateButton.textContent = autoRotateByViewer[viewer] ? 'Camera Auto On' : 'Camera Auto Off';
        rotateButton.title = autoRotateByViewer[viewer] ? 'Pause automatic camera rotation' : 'Resume automatic camera rotation';
      }
      updateRotate();
      rotateButton.addEventListener('click', () => {
        autoRotateByViewer[viewer] = !autoRotateByViewer[viewer];
        document.dispatchEvent(new Event(rotateEvent));
      });
      document.addEventListener(rotateEvent, () => {
        updateRotate();
        previousTime = null;
        if (autoRotateByViewer[viewer]) {
          resumeAt = performance.now();
          startOrbitBlend();
        }
        invalidate();
      });
    }

    function message(text) {
      status.textContent = text;
      status.hidden = !text;
    }
    function invalidate() { dirty = true; schedule(); }
    function startOrbitBlend() {
      if (useObjectOrbit) {
        // Choose the equivalent manual yaw nearest the current path position.
        const target = objectOrbitPose(objectOrbitTime, home.pitch).yaw;
        orbitResume.yaw = target + wrapYaw(camera.yaw - target + Math.PI) - Math.PI;
      }
      orbitResume.pitch = camera.pitch;
      orbitResume.progress = 0;
    }
    function deferOrbit() {
      resumeAt = performance.now() + idleDelay;
      startOrbitBlend();
      invalidate();
    }
    function paint(now) {
      if (row.hidden || !inView || !current || failed || document.hidden || contextLost ||
          (document.fullscreenElement && !document.fullscreenElement.contains(row))) {
        previousTime = null;
        return false;
      }
      const dt = previousTime === null ? 0 : Math.min(.25, (now - previousTime) / 1000);
      previousTime = now;
      const autoRotate = Boolean(rotateButton) && autoRotateByViewer[viewer];
      const rotating = autoRotate && !contacts.size && now >= resumeAt;
      if (rotating) {
        const ramp = clamp((now - resumeAt) / 550, 0, 1);
        const elapsed = dt * ramp;
        orbitResume.progress = Math.min(1, orbitResume.progress + elapsed);
        const blend = smoothstep(orbitResume.progress);
        let pitch;
        if (useObjectOrbit) {
          objectOrbitTime += elapsed * objectOrbitSpeed;
          const pose = objectOrbitPose(objectOrbitTime, home.pitch);
          camera.yaw = orbitResume.yaw + blend * (pose.yaw - orbitResume.yaw);
          pitch = pose.pitch;
        } else {
          camera.yaw += turnSpeed * elapsed;
          pitch = orbitPitch(current, camera.yaw);
        }
        camera.pitch = (1 - blend) * orbitResume.pitch + blend * pitch;
        const panDecay = Math.exp(-2.6 * elapsed);
        camera.panX *= panDecay;
        camera.panY *= panDecay;
      }
      if (dirty || (rotating && now - lastPaint >= 1000 / 30 - 1)) {
        try {
          if (!renderer) renderer = createRenderer();
          const viewFits = new Map();
          for (const {side, useTint, display} of displays) {
            let drawCamera = camera;
            const focus = current.focus[side];
            if (focus) {
              const canvas = display.canvas;
              const aspect = Math.max(.1,canvas.clientWidth / Math.max(1,canvas.clientHeight));
              const key = side + '/' + aspect;
              if (!viewFits.has(key)) viewFits.set(key,objectCamera(focus,camera,savedView || home,aspect,focusZoom,
                entry.lockOrbitFraming === true));
              drawCamera = viewFits.get(key);
            }
            renderer.draw(current, side, drawCamera, useTint, display);
          }
        } catch (error) {
          if (!contextLost) { failed = true; message('Point-cloud viewer: ' + error.message); }
          return false;
        }
        dirty = false;
        lastPaint = now;
      }
      return autoRotate;
    }

    function makeLayerList(layers) {
      const fragment = document.createDocumentFragment();
      layers.forEach((layer, i) => {
        const label = document.createElement('label');
        label.style.setProperty('--layer-color', palette[i % palette.length]);
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = true;
        toggle.addEventListener('change', () => {
          visibleLayers[i] = toggle.checked;
          if (current && selectedObject) for (const side of sides) setFocusGeometry(current,side);
          invalidate();
        });
        const img = new Image();
        img.alt = layer.name;
        img.loading = 'eager';
        img.fetchPriority = 'low';
        img.src = layer.image;
        label.append(toggle, document.createTextNode(layer.name), img);
        fragment.append(label);
      });
      list.replaceChildren(fragment);
      list.scrollLeft = 0;
    }

    async function load() {
      started = true;
      row.setAttribute('aria-busy', 'true');
      message('Loading point clouds…');
      try {
        const spec = await loadTricScene(entry);
        const ground = groundFrame(spec.coordinates, spec.groundUp);
        const missing = [];
        if (!ground.aligned) missing.push('ground orientation');
        if (!spec.validityMaskApplied) missing.push('validity masks');
        if (missing.length) {
          const dataNote = row.querySelector('.tric-data-note');
          dataNote.textContent = 'Preview with saved point samples. Export ' + missing.join(' and ') + ' from the source captures.';
          dataNote.hidden = false;
        }
        home.pitch = ground.pitch;
        orbitResume.pitch = home.pitch;
        for (const layer of spec.layers) visibleLayers.push(true);
        makeLayerList(spec.layers);

        let data;
        if (adapter) data = await adapter.load();
        else {
          const clouds = {independent: [], tric: []};
          for (const layer of spec.layers) {
            const pair = await Promise.all(sides.map(async side => {
              const item = await decodeCloud(layer[side]);
              if (layer[side].objectIds) item.objectIds = await decodeObjectIds(layer[side].objectIds,item.count);
              return item;
            }));
            sides.forEach((side, i) => clouds[side].push(pair[i]));
          }
          data = {clouds};
        }
        const clouds = data.clouds;
        if (pendingRight) { clouds.tric = pendingRight; pendingRight = null; }
        const [lo, hi] = data.bounds || spec.bounds;
        const center = lo.map((v, i) => (v + hi[i])/2);
        const radius = Math.hypot(...hi.map((v, i) => v - lo[i]))/2 || 1;
        let latestLayers = adapter && (data.latestLayers || spec.latestLayers);
        if (adapter && !latestLayers) {
          latestLayers = {};
          clouds.independent.forEach((cloud,layer) => {
            if (cloud.objectIds) for (const id of cloud.objectIds) if (id) latestLayers[id] = layer;
          });
        }
        current = {clouds, visible:visibleLayers, center, radius, objectBounds:data.objectBounds, pointSizes:localPointSizes,
          ground, filter:mode, objectId:selectedObject, focus:{}, latestLayers,
          backgroundShade:entry.blackBackground ? 0 : .97,
          objectColors:new WeakMap(), attributes:new Set()};
        home.distance = home.referenceDistance = closestOrbitDistance(current);
        Object.assign(camera, home);
        for (const button of filterButtons) button.disabled = false;
        if (selectedObject) { savedView = {...camera}; for (const side of sides) setFocusGeometry(current,side); }
        orbitResume.progress = 1;
        message(contextLost ? 'Restoring graphics…' : '');
        invalidate();
        adapter?.ready?.();
      } catch (error) {
        failed = true; message('Point-cloud viewer: ' + error.message);
      } finally { row.removeAttribute('aria-busy'); }
    }

    function setRight(clouds) {
      if (!current) { pendingRight = clouds; return; }
      if (renderer) renderer.dropPositions(current.clouds.tric, current.clouds.independent.concat(clouds));
      current.clouds.tric = clouds;
      if (selectedObject) setFocusGeometry(current,'tric');
      invalidate();
    }
    function setClouds(before, after) {
      if (!current) return;
      if (renderer) renderer.release(current);
      current.clouds = {independent: before, tric: after};
      if (selectedObject) for (const side of sides) setFocusGeometry(current, side);
      invalidate();
    }
    function setFilter(nextMode, objectId = 0) {
      if (!['all','objects','background'].includes(nextMode)) throw new Error('Unknown point filter.');
      mode = nextMode;
      const id = mode === 'objects' ? objectId : 0;
      const previous = selectedObject;
      selectedObject = id;
      syncPointSize();
      updateButtons();
      if (!current) return;
      current.filter = mode;
      current.objectId = id;
      if (id !== previous) {
        if (id) {
          if (!previous) savedView = {...camera};
          camera.panX = camera.panY = 0;
          focusZoom = 1;
          for (const side of sides) setFocusGeometry(current,side);
        } else {
          current.focus = {};
          Object.assign(camera, savedView || home);
          savedView = null;
        }
        deferOrbit();
      }
      invalidate();
    }
    function zoom(factor) {
      if (selectedObject) focusZoom = clamp(focusZoom * factor, .08, 25);
      else camera.distance = clamp(camera.distance * factor, .12, 70);
    }
    function reset() {
      Object.assign(camera, home);
      focusZoom = 1;
      objectOrbitTime = 0;
      deferOrbit();
    }
    function navigation(canvas) {
      canvas.tabIndex = 0;
      canvas.classList.add('interactive');
      canvas.setAttribute('aria-description', 'Arrow keys orbit. Plus and minus zoom. Zero resets the shared view.');
      function pan(dx, dy) {
        const box = canvas.getBoundingClientRect();
        const height = Math.max(1, box.height);
        const unit = 2 * camera.distance / (lens(box.width / height) * height);
        camera.panX += dx * unit; camera.panY -= dy * unit;
      }
      function twoTouches() {
        const pair = Array.from(contacts.values()).filter(p => p.canvas === canvas);
        if (pair.length !== 2) return null;
        const [a, b] = pair;
        return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, span:Math.hypot(a.x-b.x,a.y-b.y)};
      }
      canvas.addEventListener('pointerdown', e => {
        if (!current || (e.button !== 0 && e.button !== 2)) return;
        contacts.set(e.pointerId, {canvas, x:e.clientX, y:e.clientY});
        canvas.setPointerCapture(e.pointerId);
        deferOrbit();
      });
      canvas.addEventListener('pointermove', e => {
        const old = contacts.get(e.pointerId);
        if (!old || old.canvas !== canvas) return;
        const before = contacts.size >= 2 ? twoTouches() : null;
        const dx = e.clientX-old.x, dy = e.clientY-old.y;
        old.x = e.clientX; old.y = e.clientY;
        if (before) {
          const after = twoTouches();
          if (after.span > 1 && before.span > 1) zoom(before.span / after.span);
          pan(after.x-before.x, after.y-before.y);
        } else if (e.shiftKey || (e.buttons & 2)) pan(dx,dy);
        else {
          camera.yaw += dx * .009;
          camera.pitch = clamp(camera.pitch + dy*.009, -1.55, 1.55);
        }
        deferOrbit();
      });
      const release = e => { if (contacts.delete(e.pointerId)) deferOrbit(); };
      for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name, release);
      canvas.addEventListener('contextmenu', e => e.preventDefault());
      canvas.addEventListener('wheel', e => {
        if (!current) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? canvas.clientHeight : 1;
        zoom(Math.exp(clamp(e.deltaY*unit*.0015,-1,1))); deferOrbit();
      }, {passive:false});
      canvas.addEventListener('keydown', e => {
        if (!current) return;
        switch (e.key) {
          case 'ArrowLeft': camera.yaw -= .1; break;
          case 'ArrowRight': camera.yaw += .1; break;
          case 'ArrowUp': camera.pitch = clamp(camera.pitch-.1,-1.55,1.55); break;
          case 'ArrowDown': camera.pitch = clamp(camera.pitch+.1,-1.55,1.55); break;
          case '+': case '=': zoom(.9); break;
          case '-': zoom(1/.9); break;
          case '0': reset(); break;
          default: return;
        }
        e.preventDefault(); deferOrbit();
      });
    }

    const sizeSlider = row.querySelector('.tric-point-size input');
    function syncPointSize() {
      const value = localPointSizes[pointSizeMode(row)];
      sizeSlider.value = value;
      sizeSlider.setAttribute('aria-label', 'Full-scene point diameter');
      sizeSlider.setAttribute('aria-valuetext', value + ' px at scene scale');
    }
    sizeSlider.addEventListener('input', () => {
      const value = sizeSlider.valueAsNumber;
      if (entry.pointSizes) {
        localPointSizes.normal = localPointSizes.fullscreen = value;
        document.dispatchEvent(new Event('regic-rgg-point-size'));
        return;
      }
      localPointSizes[pointSizeMode(row)] = value;
      syncPointSize();
      invalidate();
    });
    if (entry.pointSizes) document.addEventListener('regic-rgg-point-size', () => {
      syncPointSize();
      invalidate();
    });
    syncPointSize();

    for (const canvas of row.querySelectorAll('.cloud-grid canvas')) {
      const side = canvas.dataset.method;
      const useTint = canvas.dataset.pointColors === 'layer';
      const heading = row.querySelector('[data-method-heading="' + side + '"]').textContent.trim();
      const coloring = useTint ? 'points colored by layer' : 'RGB points';
      canvas.setAttribute('aria-label', entry.name + ', ' + heading + ', ' + coloring);
      const display = canvas.getContext('2d');
      if (!display) throw new Error('Canvas is unavailable in this browser.');
      displays.push({side, useTint, display});
      navigation(canvas);
    }
    if (document.fullscreenEnabled) {
      full.hidden = false;
      full.addEventListener('click', () => {
        const change = document.fullscreenElement === row ? document.exitFullscreen() : row.requestFullscreen();
        change.catch(() => message('Full screen is unavailable in this window.'));
      });
    }
    function setVisible(value) {
      inView = value;
      previousTime = null;
      adapter?.visibility?.(value);
      if (!inView) { if (current && renderer) renderer.release(current); return; }
      syncPointSize();
      if (!started) void load();
      invalidate();
    }
    function refresh() {
      syncPointSize();
      previousTime = null;
      if (document.hidden || !document.hasFocus()) {
        if (contacts.size) deferOrbit();
        contacts.clear();
      }
      const fullscreen = document.fullscreenElement === row;
      full.textContent = fullscreen ? 'Exit Full Screen' : 'Full Screen';
      full.setAttribute('aria-pressed', String(fullscreen));
      if (!failed && current) message(contextLost ? 'Restoring graphics…' : filterNotice);
      invalidate();
    }
    return {setVisible, invalidate, refresh, paint, setRight, setClouds, setFilter};
  }

  const gallery = byId('tric-scenes');
  const template = byId('tric-scene-template');
  const tricExamples = [];
  for (const [i, entry] of scenes.entries()) {
    const row = template.content.firstElementChild.cloneNode(true);
    row.hidden = i > 0;
    /* TRIC per-scene metrics */
    showImprovements(row, entry.alignmentMetrics);
    gallery.append(row);
    tricExamples.push({key: entry.id, name: entry.name, panel: row});
    try { rows.set(row, createScene(row, entry)); }
    catch (error) {
      const status = row.querySelector('.tric-status');
      status.textContent = 'Point-cloud viewer: ' + error.message;
      status.hidden = false;
    }
  }
  if (gallery) {
    const moveScene = mountSceneTabs(byId('tric-choices'), tricExamples);
    mountSceneArrows(byId('tric-scene-navigation'), tricExamples.length, moveScene);
    byId('tric-pending').hidden = true;
    document.querySelector('.tric-help').hidden = false;
  }

  function refreshAll() { for (const row of rows.values()) row.refresh(); }
  surface.addEventListener('webglcontextlost', event => {
    event.preventDefault(); contextLost = true; renderer = null; refreshAll();
  });
  surface.addEventListener('webglcontextrestored', () => { contextLost = false; refreshAll(); });
  document.addEventListener('visibilitychange', refreshAll);
  document.addEventListener('fullscreenchange', refreshAll);
  window.addEventListener('blur', refreshAll);
  const sizeObserver = 'ResizeObserver' in window ? new ResizeObserver(entries => {
    for (const e of entries) rows.get(e.target)?.invalidate();
  }) : null;
  const visibilityObserver = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const e of entries) rows.get(e.target)?.setVisible(e.isIntersecting && !e.target.hidden);
  }) : null;
  window.addEventListener('resize', refreshAll, {passive: true});
  const observe = row => {
    sizeObserver?.observe(row);
    if (visibilityObserver) visibilityObserver.observe(row);
    else rows.get(row).setVisible(!row.hidden);
  };
  if (!visibilityObserver) document.addEventListener('regic-example-change', () => {
    for (const [el,controller] of rows) controller.setVisible(!el.hidden);
  });
  for (const row of rows.keys()) observe(row);
  window.regicPointViewer = {decodeCloud, mount(row, entry, adapter) {
    const controller = createScene(row, entry, adapter);
    rows.set(row,controller);
    observe(row);
    return controller;
  }};
})();
