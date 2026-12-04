(() => {
  'use strict';
  const metadata = new Map();
  const cubeMetadata = new Map();
  const params = new URLSearchParams(location.search);
  const galleryConfig = document.getElementById('rgg').dataset;
  const releaseFolder = galleryConfig.galleryFolder, compactMode = galleryConfig.compactMode;
  const policies = Array.from(document.querySelectorAll('#rgg-policies button'));
  const policy = releaseFolder ? galleryConfig.releasePolicy :
    (policies.some(b => b.dataset.policy === params.get('pairs')) ? params.get('pairs') : 'native-fixed');
  const stopping = Array.from(document.querySelectorAll('#rgg-stopping button'));
  const stop = stopping.some(b => b.dataset.stop === params.get('stop')) ? params.get('stop') : 'none';
  const bound = (key, fallback) => {
    const n = Number(params.get(key));
    return Number.isInteger(n) && n >= 1 && n <= 100 ? n : fallback;
  };
  const cap = bound('cap', 100), patience = bound('patience', 5);
  let folder = releaseFolder || (policy === 'native-fixed' ? 'rgg_data' : 'rgg_data_' + policy.replace('-', '_'));
  if (stop !== 'none') {
    folder += '_stop_' + stop;
    if (cap !== 100 || patience !== 5) folder += '_k' + cap + '_p' + patience;
  }
  for (const button of [...policies, ...stopping]) {
    const isSelected = button.dataset.policy === policy || button.dataset.stop === stop;
    button.setAttribute('aria-pressed', String(isSelected));
    button.addEventListener('click', () => {
      if (isSelected) return;
      const row = document.querySelector('.rgg-scene:not([hidden])');
      const url = new URL(location.href);
      url.searchParams.set('pairs', button.dataset.policy || policy);
      url.searchParams.set('stop', button.dataset.stop || stop);
      url.searchParams.set('scene', row.dataset.sceneId);
      url.searchParams.set('step', row.querySelector('.rgg-step').value);
      const obj = row.querySelector('[data-rgg-object][aria-pressed="true"]');
      if (obj) url.searchParams.set('object', obj.dataset.rggObject);
      else url.searchParams.delete('object');
      url.searchParams.set('rotate', row.querySelector('.rgg-auto-rotate')?.getAttribute('aria-pressed') === 'true' ? '1' : '0');
      url.hash = 'rgg';
      location.assign(url.href);
    });
  }
  window.RegicRGGMeta = window.RegicRGGMeta || Object.create(null);
  window.RegicRGGFrames = window.RegicRGGFrames || Object.create(null);
  window.RegicRGGTrajectories = Object.create(null);
  window.RegicRGGTeacherCubes = window.RegicRGGTeacherCubes || Object.create(null);

  function directory(id) {
    return './' + folder + '/' + encodeURIComponent(id) + '/';
  }
  function meta(id) {
    if (window.RegicRGGMeta[id]) return Promise.resolve(window.RegicRGGMeta[id]);
    if (!metadata.has(id)) {
      metadata.set(id, loadRegicScript(directory(id) + 'meta.js').then(() => window.RegicRGGMeta[id] || null).catch(() => null));
    }
    return metadata.get(id);
  }
  function teacherCubes(id) {
    if (!cubeMetadata.has(id)) {
      const url = './' + folder + '/teacher-cubes/' + encodeURIComponent(id) + '.js';
      cubeMetadata.set(id, loadRegicScript(url).then(() => window.RegicRGGTeacherCubes[id] || null).catch(() => null));
    }
    return cubeMetadata.get(id);
  }
  const pending = new Map();
  function take(url, registry, key) {
    if (!pending.has(url)) {
      const request = (async () => {
        if (!registry[key]) await loadRegicScript(url);
        const result = registry[key];
        delete registry[key];
        if (!result) throw new Error('Missing data in ' + url);
        return result;
      })();
      pending.set(url, request.finally(() => pending.delete(url)));
    }
    return pending.get(url);
  }
  const filename = step => 'step-' + String(step).padStart(3, '0') + '.js';
  function frame(id, step) {
    return take(directory(id) + filename(step), window.RegicRGGFrames, id + ':' + step);
  }
  function objectMeta(id, objectId) {
    return take(directory(id) + 'objects/' + objectId + '/meta.js', window.RegicRGGMeta, id + ':object-' + objectId);
  }
  function objectFrame(id, objectId, layer, step) {
    const dir = directory(id) + 'objects/' + objectId + '/layer-' + layer + '/';
    return take(dir + filename(step), window.RegicRGGFrames, id + ':object-' + objectId + ':layer-' + layer + ':' + step);
  }
  function trajectory(id) {
    const url = './assets/rgg/trajectories/' + encodeURIComponent(id) + '.js';
    return take(url, window.RegicRGGTrajectories, id);
  }
  window.regicRGGAssets = {directory, meta, frame, objectMeta, objectFrame, trajectory, teacherCubes, policy, stop, cap, patience,
    releaseFolder, compactMode, includeBoundary: galleryConfig.boundary === 'true', params};
})();
