'use strict';

window.rggTeacherCube = function (cube) {
  const multiply = (matrix, xyz) => matrix.map(row => row[0]*xyz[0] + row[1]*xyz[1] + row[2]*xyz[2]);
  function onRays(xyz, matrix) {
    if (!matrix) return xyz;
    const ray = multiply(matrix, xyz);
    const scale = Math.hypot(...xyz) / Math.hypot(...ray);
    return ray.map(value => value*scale);
  }

  function clip(source, erosionCounts = [source.count], objectId = 0) {
    const n = source.objectIds.length;
    const xyz = new Float32Array(source.bytes.buffer, source.bytes.byteOffset, 3*n);
    const positions = new Float32Array(3*n), colors = new Uint8Array(3*n), ids = new Uint8Array(n);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const localLo = [...lo], localHi = [...hi];
    const levels = [];
    let count = 0, erosion = erosionCounts.length - 1;
    function record(i) {
      // Input rays are in decreasing order of erosion radius. Filtering
      // preserves that order, so each slider value is still a prefix.
      while (erosion >= 0 && i === erosionCounts[erosion]) {
        levels[erosion--] = {count, lo:[...lo], hi:[...hi], localLo:[...localLo], localHi:[...localHi]};
      }
    }
    for (let i = 0; i < n; i++) {
      record(i);
      if (objectId && source.objectIds[i] !== objectId) continue;
      const point = xyz.subarray(3*i, 3*i+3);
      const inTeacher = onRays(point, cube.sourceToTeacherRays);
      const local = multiply(cube.teacherToCube, Array.from(inTeacher, (value,k) => value - cube.center[k]));
      if (!local.every(value => Math.abs(value) <= .5 + 1e-6)) continue;
      ids[count] = source.objectIds[i];
      for (let k = 0; k < 3; k++) {
        positions[3*count+k] = point[k];
        colors[3*count+k] = source.colors[3*i+k];
        lo[k] = Math.min(lo[k], point[k]);
        hi[k] = Math.max(hi[k], point[k]);
        localLo[k] = Math.min(localLo[k], local[k]);
        localHi[k] = Math.max(localHi[k], local[k]);
      }
      count++;
    }
    record(n);
    const cloud = {...source, count, bytes:new Uint8Array(positions.buffer, 0, 12*count),
                   colors:colors.subarray(0, 3*count), objectIds:ids.subarray(0, count)};
    return {cloud, levels};
  }

  function orbitBounds(a, b) {
    const axes = [0, 1, 2], hasPoints = a.count + b.count > 0;
    const localMid = axes.map(k => hasPoints ?
      (Math.min(a.localLo[k], b.localLo[k]) + Math.max(a.localHi[k], b.localHi[k]))/2 : 0);
    const center = onRays(multiply(cube.cubeToTeacher, localMid).map((v,k) => v + cube.center[k]),
                          cube.teacherToSourceRays);
    // Fit the retained source-space extent around one common, in-cube pivot
    // for both panels. Playback only replaces the visible point buffer.
    const span = axes.map(k => hasPoints ?
      Math.max(Math.max(a.hi[k], b.hi[k]) - center[k], center[k] - Math.min(a.lo[k], b.lo[k]), 1e-6) :
      Math.hypot(...cube.cubeToTeacher[k])*.5);
    return [center.map((v,k) => v-span[k]), center.map((v,k) => v+span[k])];
  }
  return {clip, orbitBounds};
};

window.rggEndpointCube = function (cube, before, after, erosionCounts) {
  const geometry = window.rggTeacherCube(cube);
  const left = geometry.clip(before, erosionCounts), right = after === before ? left : geometry.clip(after, erosionCounts);
  const clouds = {0:[left.cloud], 10:[right.cloud]};
  return {clouds, select(erosion) {
    const a = left.levels[erosion], b = right.levels[erosion];
    left.cloud.count = a.count;
    right.cloud.count = b.count;
    return {counts:[a.count, b.count], bounds:geometry.orbitBounds(a,b)};
  }};
};
