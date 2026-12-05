(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const data = rggCatalog;
  const status = byId('rgg-selected-status');
  if (!data.length) {
    status.hidden = false;
    return;
  }
  const engine = window.regicPointViewer;
  const gallery = byId('rgg-scenes');
  const strip = byId('rgg-choices');
  const template = byId('rgg-object-template');
  const defaultPointSize = Number(template.content.querySelector('.tric-point-size input').defaultValue);
  const pointSizes = {normal:defaultPointSize, fullscreen:defaultPointSize};
  const panels = new Map();
  const bytes64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  let playing = true;

  function setPlaying(value) {
    playing = value;
    for (const panel of panels.values()) panel.syncPlayback();
  }
  document.addEventListener('visibilitychange', () => setPlaying(playing));

  function mount(item) {
    const row = template.content.firstElementChild.cloneNode(true);
    const blackBackground = item === data[0];
    row.classList.toggle('rgg-black-background', blackBackground);
    const seek = row.querySelector('.rgg-step');
    const play = row.querySelector('.rgg-play');
    const heading = row.querySelector('.rgg-step-count');
    const note = row.querySelector('.rgg-status');
    const clouds = new Map();
    let packet, controller, colors, visible = false, ready = false, timer, shown = 0, request = 0;

    function message(text) {
      note.textContent = text;
      note.hidden = !text;
    }
    function syncPlayback() {
      clearTimeout(timer);
      if (visible && ready && playing && !document.hidden) {
        const stepInterval = 180;
        const finalStep = packet.frames.length - 1;
        const delay = shown === finalStep ? finalStep * stepInterval / 2 : stepInterval;
        timer = setTimeout(async () => {
          await show((shown + 1) % packet.frames.length, true);
          syncPlayback();
        }, delay);
      }
      play.textContent = playing ? 'Stop' : 'Play';
      play.setAttribute('aria-pressed', String(playing));
    }
    async function decode(step) {
      const frame = packet.frames[step];
      if (frame.reuse !== undefined) {
        if (!Number.isInteger(frame.reuse) || frame.reuse < 0 || frame.reuse >= step) throw new Error('Invalid saved RGG checkpoint reference.');
        return getCloud(frame.reuse);
      }
      const cloud = await engine.decodeCloud(frame);
      if (frame.xor) {
        if (frame.baseStep !== 1 || step <= 1) throw new Error('Invalid saved RGG delta.');
        const base = await getCloud(1);
        if (cloud.bytes.length !== base.bytes.length) throw new Error('Invalid saved RGG delta size.');
        for (let i = 0; i < cloud.bytes.length; i++) cloud.bytes[i] ^= base.bytes[i];
      }
      let rgb = colors;
      if (frame.visible) {
        const flags = bytes64(frame.visible);
        rgb = new Uint8Array(3 * cloud.count);
        let out = 0;
        for (let i = 0; i < colors.length / 3; i++) if ((flags[i >> 3] >> (i & 7)) & 1) {
          rgb[out++] = colors[3*i]; rgb[out++] = colors[3*i+1]; rgb[out++] = colors[3*i+2];
        }
        if (out !== rgb.length) throw new Error('Saved positions and colors differ.');
      }
      if (rgb.length !== 3 * cloud.count) throw new Error('Saved RGB and point count differ.');
      return {...cloud, rgb:true, colors:rgb, objectIds:new Uint8Array(cloud.count).fill(1)};
    }
    function getCloud(step) {
      if (!clouds.has(step)) clouds.set(step, decode(step).catch(error => { clouds.delete(step); throw error; }));
      return clouds.get(step);
    }
    function updateStep(step) {
      shown = step;
      seek.value = step;
      const label = step + (step === 1 ? ' step' : ' steps');
      seek.setAttribute('aria-valuetext', label);
      heading.textContent = ' (' + label + ')';
      const empty = [...new Set([0, step])].filter(i => packet.counts[i] === 0);
      message(empty.length ? 'No points available at K=' + empty.join(' and K=') + '.' : '');
    }
    async function show(step, automatic = false) {
      const token = ++request;
      try {
        const cloud = await getCloud(step);
        if (token !== request || (automatic && (!visible || !playing || document.hidden))) return;
        controller.setRight([cloud]);
        updateStep(step);
      } catch (error) {
        if (token !== request) return;
        setPlaying(false);
        message(error.message);
      }
    }
    play.addEventListener('click', () => { setPlaying(!playing); });
    seek.addEventListener('input', () => {
      const target = seek.valueAsNumber;
      setPlaying(false);
      void show(target);
    });

    const spec = {coordinates:'opencv', groundUp:item.groundUp ?? [0,-1,0],
                  validityMaskApplied:true, layers:[{name:'Object', image:item.crop}]};
    gallery.append(row);
    controller = engine.mount(row, {inline:spec, name:item.label, pointSizes, lockOrbitFraming:true, blackBackground}, {
      async load() {
        packet = await window.regicRGGAssets.trajectory(item.block);
        if (packet.frames.length !== 11 || packet.counts.length !== 11) throw new Error('This object needs all 11 RGG checkpoints.');
        colors = bytes64(packet.colors);
        const before = [await getCloud(0)];
        const {bounds} = packet;
        return {bounds, objectBounds:{1:bounds}, clouds:{independent:before, tric:before}};
      },
      ready() {
        ready = true;
        seek.disabled = play.disabled = false;
        updateStep(0);
        syncPlayback();
      },
      visibility(value) {
        visible = value;
        if (!value) {
          ++request;
          for (const step of clouds.keys()) if (step > 1 && step !== shown) clouds.delete(step);
        }
        syncPlayback();
      }
    });
    controller.setFilter('objects', 1);
    syncPlayback();
    return {row, controller, syncPlayback};
  }

  let active = -1;
  function select(index) {
    if (active === index) return;
    if (panels.has(active)) {
      const {row, controller} = panels.get(active);
      row.hidden = true;
      controller.setVisible(false);
      strip.children[active].setAttribute('aria-pressed', 'false');
    }
    if (!panels.has(index)) panels.set(index, mount(data[index]));
    const {row, controller} = panels.get(index);
    row.hidden = false;
    controller.invalidate();
    strip.children[index].setAttribute('aria-pressed', 'true');
    active = index;
    document.dispatchEvent(new Event('regic-example-change'));
  }
  for (const [index, item] of data.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rgg-object';
    button.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-label', item.label);
    const crop = document.createElement('img');
    crop.alt = '';
    crop.loading = 'eager';
    crop.fetchPriority = 'low';
    crop.src = item.crop;
    const mask = item.mask;
    if (mask) {
      const thumbnail = document.createElement('span');
      thumbnail.className = 'rgg-thumbnail';
      crop.style.setProperty('--crop-mask', `url("${new URL(mask, document.baseURI).href}")`);
      thumbnail.append(crop);
      button.append(thumbnail);
    } else {
      button.append(crop);
    }
    button.addEventListener('click', () => select(index));
    strip.append(button);
  }
  select(0);
  mountSceneArrows(byId('rgg-scene-navigation'), data.length, offset => {
    select((active + offset + data.length) % data.length);
  });
})();
