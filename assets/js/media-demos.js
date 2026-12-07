(() => {
  'use strict';
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

  function preloadVideo(video) {
    if (video.dataset.poster && !video.hasAttribute('poster')) video.poster = video.dataset.poster;
    video.preload = 'auto';
    if (video.dataset.src && !video.hasAttribute('src')) video.src = video.dataset.src;
  }

  function watchVisibility(videos, onChange, {minimum = 0.1} = {}) {
    const visible = new Set();
    let active = false;
    function update() {
      const next = !document.hidden && visible.size > 0;
      if (active === next) return;
      active = next;
      onChange(active);
    }
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= minimum) visible.add(entry.target);
          else visible.delete(entry.target);
        }
        update();
      }, {threshold: minimum});
      videos.forEach(video => observer.observe(video));
    } else {
      const measure = () => {
        visible.clear();
        for (const video of videos) {
          const rect = video.getBoundingClientRect();
          const width = Math.min(rect.right, document.documentElement.clientWidth) - Math.max(0, rect.left);
          const height = Math.min(rect.bottom, document.documentElement.clientHeight) - Math.max(0, rect.top);
          const area = rect.width * rect.height;
          if (area > 0 && width >= 0 && height >= 0 && width * height >= minimum * area) visible.add(video);
        }
        update();
      };
      window.addEventListener('scroll', measure, {passive: true});
      window.addEventListener('resize', measure);
      window.addEventListener('load', measure);
      document.addEventListener('regic-example-change', measure);
      measure();
    }
    document.addEventListener('visibilitychange', update);
  }

  const teaser = document.getElementById('project-teaser');
  let resumeTeaser = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  watchVisibility([teaser], visible => {
    if (visible) {
      if (resumeTeaser) teaser.play().catch(() => {});
    } else {
      resumeTeaser = !teaser.paused;
      teaser.pause();
    }
  });

  const editingLabels = {gen_library: 'Library', mountain: 'Mountain', street: 'Street', spinnerf_10: 'SPIn-NeRF #10', 'scannetpp-demo': 'ScanNet++'};
  const editingExamples = Array.from(document.querySelectorAll('[data-editing-scene]'), panel => ({
    key: panel.dataset.editingScene, name: editingLabels[panel.dataset.editingScene], panel
  }));
  const editingStage = document.querySelector('#editing .scene-stage');
  const editingPlayers = editingExamples.map(({key, panel}) => {
    const video = panel.querySelector('.edit-video');
    const isStreet = key === 'street';
    let inView = false;
    const startup = createPlaybackRetry(video, {
      canPlay: () => !panel.hidden && !document.hidden && (!isStreet || inView || startup.played),
      retryOnAbort: true
    });
    if (isStreet) {
      // Wait until the Street video first reaches the viewport.
      watchVisibility([video], visible => {
        inView = visible;
        if (visible && !startup.played) startup.start();
      }, {minimum: 0});
    }
    video.addEventListener('play', () => {
      if (panel.hidden) video.pause();
    });
    return {panel, video, startup};
  });
  let selectedEditingPlayer;
  document.addEventListener('regic-example-change', () => {
    const next = editingPlayers.find(({panel}) => !panel.hidden);
    if (next === selectedEditingPlayer) return;
    if (selectedEditingPlayer) {
      selectedEditingPlayer.startup.cancel();
      selectedEditingPlayer.video.pause();
    }
    selectedEditingPlayer = next;
    if (next) {
      preloadVideo(next.video);
      next.startup.start();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!selectedEditingPlayer?.startup.played) selectedEditingPlayer?.startup.start();
  });
  mountSceneTabs(document.getElementById('editing-choices'), editingExamples);

  const editingVideos = editingPlayers.map(({video}) => video);
  function sizeEditingStage() {
    const aspects = editingVideos.map(video => {
      const width = video.videoWidth || Number(video.getAttribute('width'));
      const height = video.videoHeight || Number(video.getAttribute('height'));
      return width > 0 && height > 0 ? width / height : 1.5;
    });
    editingStage.style.setProperty('--editing-tallest-aspect', String(Math.min(...aspects)));
  }
  for (const video of editingVideos) {
    video.addEventListener('loadedmetadata', sizeEditingStage);
  }
  sizeEditingStage();

  for (const video of document.querySelectorAll('.edit-video, .walkthrough-video')) {
    const report = () => {
      if (video.nextElementSibling?.classList.contains('media-error')) return;
      video.after(make('p', 'media-error', 'Video unavailable: ' + video.getAttribute('src')));
    };
    video.addEventListener('error', report);
    if (video.error) report();
    if (video.classList.contains('edit-video')) continue;

    let visible = false;
    let pausedByUser = false;
    let viewportPause = false;
    let startingWithSound = false;
    let allowMutedFallback = true;
    let lastPositiveVolume = video.volume || 1;
    let mutedAtZeroVolume = video.volume === 0 ? video.muted : null;
    const soundIsOn = () => !video.muted && video.volume > 0;
    const soundButton = document.getElementById('walkthrough-sound');
    const canAutoplay = () => visible && !document.hidden && !pausedByUser && !startingWithSound;
    const startup = createPlaybackRetry(video, {
      canPlay: canAutoplay,
      play: playWalkthrough,
      onError: () => { if (video.error) report(); }
    });

    async function playWalkthrough() {
      try {
        await video.play();
      } catch (error) {
        // Muted fallback is only for initial autoplay, before either sound control has been used.
        if (error.name !== 'NotAllowedError' || !allowMutedFallback || startup.played ||
            !canAutoplay() || !video.paused || !soundIsOn()) throw error;
        allowMutedFallback = false;
        video.muted = true;
        await video.play();
      }
    }

    function updateSoundButton() {
      const on = soundIsOn();
      const label = on ? 'Turn Sound Off' : 'Turn Sound ON';
      soundButton.dataset.sound = on ? 'on' : 'off';
      soundButton.setAttribute('aria-label', label);
      soundButton.textContent = label + (on ? ' 🔇' : ' 🔊');
    }
    function resumeWithSound() {
      if (!video.paused || pausedByUser || startingWithSound || document.hidden) return;
      startingWithSound = true;
      startup.cancel();
      video.play().catch(() => { if (video.error) report(); }).finally(() => {
        startingWithSound = false;
        if (!startup.played && video.paused) startup.start();
      });
    }
    soundButton.addEventListener('click', () => {
      allowMutedFallback = false;
      if (soundIsOn()) {
        video.muted = true;
      } else {
        if (video.volume === 0) video.volume = lastPositiveVolume;
        video.muted = false;
        if (!visible && !pausedByUser) video.scrollIntoView({block: 'nearest'});
        resumeWithSound();
      }
      updateSoundButton();
    });
    video.addEventListener('volumechange', () => {
      allowMutedFallback = false;
      // At volume zero some native speaker buttons only flip the muted flag.
      // Restore the volume on that click, while leaving a slider move to zero silent.
      if (video.volume === 0 && mutedAtZeroVolume !== null && video.muted !== mutedAtZeroVolume) {
        video.volume = lastPositiveVolume;
        video.muted = false;
      }
      mutedAtZeroVolume = video.volume === 0 ? video.muted : null;
      if (video.volume > 0) lastPositiveVolume = video.volume;
      updateSoundButton();
      if (visible && soundIsOn()) resumeWithSound();
    });
    updateSoundButton();

    function pauseOffscreen() {
      if (video.paused) return;
      viewportPause = true;
      video.pause();
    }
    video.addEventListener('pause', () => {
      if (startup.played && !viewportPause && !document.hidden && video.paused && !video.ended) pausedByUser = true;
      viewportPause = false;
    });
    video.addEventListener('play', () => {
      pausedByUser = false;
      if (!visible && !startingWithSound) pauseOffscreen();
    });
    watchVisibility([video], inView => {
      visible = inView;
      if (visible) startup.start();
      else {
        startup.cancel();
        pauseOffscreen();
      }
    });
  }

  function methodLabel(figure, label) {
    const caption = make('figcaption');
    if (label === 'ReGIC (Ours)') {
      caption.append(make('strong', '', label));
    } else {
      label.split('†').forEach((text, index) => {
        if (index) caption.append(make('sup', '', '†'));
        caption.append(document.createTextNode(text));
      });
    }
    figure.append(caption);
  }

  function addReplayMetrics(article, scene, scores) {
    const columns = [
      ['Source IoU ↑', '%', 100, 2, -1],
      ['Collision ↓', '%', 100, 2, 1],
      ['Stable ↑', '%', 100, 2, -1],
      ['Mean drift ↓', scores.driftUnit, 1, 4, 1],
      ['Peak speed ↓', scores.speedUnit, 1, 4, 1],
      ['Peak angular speed ↓', 'rad/s', 1, 4, 1],
    ];
    const names = scene.clips.map(([name]) => name);
    const rows = names.map(name => columns.map(([, , factor, digits], i) => {
      const value = scores.rows[name]?.[i];
      return Number.isFinite(value) ? (value * factor).toFixed(digits) : null;
    }));
    const ranks = columns.map(([, , , , direction], i) =>
      [...new Set(rows.map(row => row[i]).filter(value => value !== null))]
        .sort((a, b) => direction * (Number(a) - Number(b))));

    const wrap = make('div', 'replay-metrics');
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', scene.name + ' quantitative comparison');
    const title = make('h3', 'metric-caption', 'Quantitative Comparison (Per-Scene)');
    const frame = make('div', 'replay-table-frame');
    const table = make('table');
    table.setAttribute('aria-label', title.textContent);
    const header = make('thead'), heading = make('tr'), body = make('tbody');
    const headerColumns = [['Model', null], ...columns];
    for (const [text, unit] of headerColumns) {
      const cell = make('th', '', text);
      cell.scope = 'col';
      if (unit) cell.append(make('span', 'metric-unit', '(' + unit + ')'));
      heading.append(cell);
    }
    header.append(heading);
    rows.forEach((values, rowIndex) => {
      const name = names[rowIndex];
      const row = make('tr', name === 'ReGIC (Ours)' ? 'replay-ours' : '');
      const label = make('th', '', name);
      label.scope = 'row';
      row.append(label);
      values.forEach((value, i) => {
        const cell = make('td', '', value ?? '—');
        const ranked = ranks[i];
        if (value !== null && ranked.length > 1) {
          const place = ranked.indexOf(value);
          if (place === 0) {
            cell.classList.add('metric-best');
            cell.replaceChildren(make('strong', '', value));
          }
          cell.classList.toggle('metric-second-best', place === 1);
        }
        row.append(cell);
      });
      body.append(row);
    });
    table.append(header, body);
    frame.append(table);
    wrap.append(title, frame);
    article.append(wrap);
  }

  const openingReplay = document.querySelector('#front-pending video');
  function addPackedReplay(parent, scene, pack, hidden) {
    const article = make('article', 'example');
    article.hidden = hidden;
    if (scene.note) article.append(make('p', 'replay-note', scene.note));
    const toolbar = make('div', 'replay-controls');
    toolbar.setAttribute('role', 'group');
    toolbar.setAttribute('aria-label', scene.name + ' shared playback');
    function button(text, label) {
      const b = make('button', 'button is-small', text);
      b.type = 'button';
      if (label) b.setAttribute('aria-label', label);
      return b;
    }
    const play = button('Play All');
    const previous = button('−1 frame', 'Previous frame for all methods');
    const next = button('+1 frame', 'Next frame for all methods');
    const range = make('input');
    const output = make('output');
    const last = pack.frames - 1, fps = pack.fps;
    const frameDigits = Math.max(2, String(last).length);
    const frameNumber = value => String(value).padStart(frameDigits, '0');
    range.type = 'range'; range.min = 0; range.max = last; range.step = 1; range.value = 0;
    range.setAttribute('aria-label', scene.name + ' video frame');
    output.setAttribute('aria-live', 'off');
    const actions = make('div', 'replay-actions');
    actions.append(previous, next, play);
    toolbar.append(output, range, actions);
    const grid = make('div', 'replay-grid packed-grid');
    grid.style.setProperty('--method-columns', pack.columns);
    grid.style.setProperty('--movie-gap', (100 * pack.gap / pack.width) + '%');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', scene.name + ' method comparisons');
    function labels(clips) {
      const row = make('div', 'method-labels');
      for (const [name] of clips) {
        const figure = make('figure');
        methodLabel(figure, name);
        row.append(figure);
      }
      return row;
    }
    // Reuse the parser-created player and its buffered media.
    const video = openingReplay?.getAttribute('src') === pack.src
      ? openingReplay : make('video', 'comparison-movie');
    video.controls = false;
    video.width = pack.width; video.height = pack.height;
    // Show the section color through the baked gutters and unused slots.
    const tileWidth = (pack.width - (pack.columns - 1) * pack.gap) / pack.columns;
    const tileHeight = Math.round(tileWidth * scene.size[1] / scene.size[0]);
    const rows = Math.ceil(scene.clips.length / pack.columns);
    const rowStride = rows > 1 ? (pack.height - tileHeight) / (rows - 1) : tileHeight;
    const tiles = scene.clips.map((_, index) => {
      const x = (index % pack.columns) * (tileWidth + pack.gap);
      const y = Math.floor(index / pack.columns) * rowStride;
      return `<rect x="${x}" y="${y}" width="${tileWidth}" height="${tileHeight}"/>`;
    }).join('');
    const mask = `<svg xmlns="http://www.w3.org/2000/svg" width="${pack.width}" height="${pack.height}" viewBox="0 0 ${pack.width} ${pack.height}">${tiles}</svg>`;
    video.style.setProperty('--replay-mask', 'url("data:image/svg+xml,' + encodeURIComponent(mask) + '")');
    video.muted = video.defaultMuted = video.playsInline = video.loop = true;
    if (video !== openingReplay) video.preload = 'none';
    video.disablePictureInPicture = true;
    video.dataset.src = pack.src;
    if (pack.poster) video.dataset.poster = pack.poster;
    video.setAttribute('aria-label', scene.name + ', synchronized physics comparison');
    const area = make('div', 'movie-area');
    area.append(video);
    grid.append(area);
    // Scale captions in the baked vertical gutters with the video.
    const captionSize = Math.min(.82 * (rowStride - tileHeight), tileWidth / 7);
    grid.style.setProperty('--row-caption-size', (100 * captionSize / pack.width) + 'cqi');
    for (let index = 0; index < rows; index++) {
      const start = index * pack.columns;
      const rowLabels = labels(scene.clips.slice(start, start + pack.columns));
      if (index === rows - 1) {
        grid.append(rowLabels);
      } else {
        const rowBottom = index * rowStride + tileHeight;
        rowLabels.style.top = (100 * rowBottom / pack.height) + '%';
        area.append(rowLabels);
      }
    }
    const status = make('p', 'replay-status');
    status.setAttribute('role', 'status'); status.hidden = true;
    const viewport = make('div', 'replay-window');
    viewport.style.setProperty('--movie-aspect', String(pack.width / pack.height));
    viewport.append(grid);
    article.append(viewport, toolbar, status);
    const metricPanel = make('div', 'physics-metric-panel');
    metricPanel.hidden = hidden;
    if (quantitative[scene.folder]) addReplayMetrics(metricPanel, scene, quantitative[scene.folder]);
    document.getElementById('physics-metrics-stage').append(metricPanel);
    article.replayMetricPanel = metricPanel;
    parent.append(article);

    let ready = video.readyState >= HTMLMediaElement.HAVE_METADATA;
    let visible = false, held = false, frame = 0, callback = null;
    let autoplayBlocked = false;
    const canAutoplay = () => video.hasAttribute('src') && visible && !article.hidden && !document.hidden && !held && !autoplayBlocked;
    const startup = createPlaybackRetry(video, {canPlay: canAutoplay, onError: showPlayError});
    const nativeFrames = typeof video.requestVideoFrameCallback === 'function';
    const frameAt = time => clamp(Math.floor(time * fps + .00001), 0, last);
    function update() {
      const active = !video.paused;
      play.disabled = Boolean(video.error);
      range.disabled = !ready;
      previous.disabled = !ready || (!active && frame === 0);
      next.disabled = !ready || (!active && frame === last);
      play.textContent = active ? 'Pause All' : 'Play All';
      play.setAttribute('aria-pressed', String(active));
      range.value = frame;
      range.setAttribute('aria-valuetext', 'Video frame ' + frame + ' of ' + last);
      output.textContent = ready ? 'Frame ' + frameNumber(frame) + '/' + frameNumber(last) : 'Frame —';
      article.dataset.state = video.error ? 'error' : !ready ? 'loading' : active ? 'playing' : video.seeking ? 'seeking' : 'paused';
    }
    function scheduleFrame() {
      if (callback !== null || video.paused || !visible) return;
      function presented(time) {
        callback = null;
        if (video.paused || !visible) return;
        const shown = frameAt(time);
        if (frame !== shown) { frame = shown; update(); }
        scheduleFrame();
      }
      callback = nativeFrames ? video.requestVideoFrameCallback((_, info) => presented(info.mediaTime))
                              : requestAnimationFrame(() => presented(video.currentTime));
    }
    function stopFrame() {
      if (callback === null) return;
      if (nativeFrames) video.cancelVideoFrameCallback(callback); else cancelAnimationFrame(callback);
      callback = null;
    }
    function showPlayError(error) {
      if (error.name === 'AbortError' || video.error || article.hidden || document.hidden || held || !video.paused) return;
      if (error.name === 'NotAllowedError') autoplayBlocked = true;
      status.textContent = 'Press Play All to start this replay.';
      status.title = error.name;
      status.hidden = false;
      update();
    }
    function sync() {
      if (canAutoplay()) {
        startup.start();
      } else {
        startup.cancel();
        video.pause();
        stopFrame();
      }
      update();
    }
    function seek(n) {
      if (!ready) return;
      held = true;
      startup.cancel();
      video.pause();
      stopFrame();
      frame = clamp(Math.round(n), 0, last);
      video.currentTime = frame ? Math.min((frame + .5) / fps, video.duration - .000001) : 0;
      update();
    }
    previous.addEventListener('click', () => seek((video.paused ? frame : frameAt(video.currentTime)) - 1));
    next.addEventListener('click', () => seek((video.paused ? frame : frameAt(video.currentTime)) + 1));
    range.addEventListener('input', () => seek(Number(range.value)));
    play.addEventListener('click', () => {
      held = !video.paused;
      if (held) {
        frame = frameAt(video.currentTime);
        sync();
        return;
      }
      preloadVideo(video);
      if (ready && frame === last) { video.currentTime = 0; frame = 0; }
      startup.cancel();
      autoplayBlocked = false;
      // Keep playback inside the tap handler on browsers that require a gesture.
      video.play().catch(showPlayError);
      update();
    });
    video.addEventListener('playing', () => {
      status.hidden = true;
      status.removeAttribute('title');
      update();
      scheduleFrame();
    });
    video.addEventListener('pause', () => { stopFrame(); update(); });
    video.addEventListener('seeked', () => { if (video.paused) frame = frameAt(video.currentTime); update(); });
    video.addEventListener('loadedmetadata', () => { ready = true; update(); }, {once: true});
    video.addEventListener('error', () => { ready = false; stopFrame(); status.hidden = false; status.textContent = 'Comparison video unavailable.'; update(); });
    watchVisibility([viewport], value => {
      visible = value;
      if (visible) preloadVideo(video);
      sync();
    }, {minimum: 0});
    let wasHidden = hidden;
    document.addEventListener('regic-example-change', () => {
      if (article.hidden) sync();
      else if (wasHidden) preloadVideo(video);
      wasHidden = article.hidden;
    });
    update();
    return article;
  }

  const {movies, quantitative, providedReplays, frontExamples} = regicPhysics;
  const replayGroup = document.getElementById('physics-examples');
  const requested = [
    ['physics_comparisons_videos_spinnerf_10', 'spinnerf_10', 'SPIn-NeRF #10'],
    ['physics_comparisons_videos_spinnerf_12', 'spinnerf_12', 'SPIn-NeRF #12'],
    ['mountain', 'mountain', 'Mountain'],
    ['street', 'street', 'Street'],
    ['physics_comparisons_videos_gen_library', 'gen_library', 'Library'],
    ['physics_3d_front/B', 'physics_3d_front/B', '3D-FRONT A'],
    ['physics_3d_front/A', 'physics_3d_front/A', '3D-FRONT B']
  ];
  const saved = new Map([...providedReplays, ...frontExamples].map(scene => [scene.folder, scene]));
  const physicsExamples = requested.map(([folder, key, name], i) => {
    const scene = saved.get(folder);
    const movie = movies[folder];
    if (movie && scene?.clips?.length) return {key, name, panel: addPackedReplay(replayGroup, scene, movie, i > 0)};
    const panel = make('article', 'example');
    panel.hidden = i > 0;
    panel.append(make('p', 'pending', 'Replay videos pending.'));
    replayGroup.append(panel);
    return {key, name, panel};
  });
  document.getElementById('front-pending').remove();
  // The reference layout uses the normal seven-method replay size. Spend
  // the extra height of the ten-method tables on a smaller replay, not on
  // blank space below the shorter tables. All thumbnails retain their y position.
  const reference = make('div', 'replay-window replay-height-reference');
  reference.setAttribute('aria-hidden', 'true');
  const metricStage = document.getElementById('physics-metrics-stage');
  metricStage.append(reference);
  const replayTableFrames = [...metricStage.querySelectorAll('.replay-table-frame')];
  const replayLayouts = physicsExamples.map(({key, panel}) => ({
    front: key.startsWith('physics_3d_front/'),
    viewport: panel.querySelector('.replay-window'),
    metrics: panel.replayMetricPanel
  })).filter(item => item.viewport && item.metrics);

  function fitReplayTables() {
    const availableWidth = parseFloat(getComputedStyle(metricStage).width);
    if (!availableWidth) return;
    // Measure the untransformed table, then reserve only the scaled height.
    const sizes = replayTableFrames.map(frame => {
      const tableStyle = getComputedStyle(frame.firstElementChild);
      const scale = Math.min(1, availableWidth / parseFloat(tableStyle.width));
      return {frame, scale: String(scale), height: `${parseFloat(tableStyle.height) * scale}px`};
    });
    for (const {frame, scale, height} of sizes) {
      if (frame.style.getPropertyValue('--replay-table-scale') !== scale)
        frame.style.setProperty('--replay-table-scale', scale);
      if (frame.style.getPropertyValue('--replay-table-height') !== height)
        frame.style.setProperty('--replay-table-height', height);
    }
  }

  function balanceReplayHeights() {
    const scale = Number(getComputedStyle(document.body).zoom) || 1;
    const baseline = reference.getBoundingClientRect().height / scale;
    if (!baseline || !replayLayouts.length) return;
    fitReplayTables();
    const sizes = replayLayouts.map(item => ({
      ...item, tableHeight: item.metrics.getBoundingClientRect().height / scale
    }));
    const regular = sizes.filter(item => !item.front);
    const referenceTable = Math.max(0, ...(regular.length ? regular : sizes).map(item => item.tableHeight));
    const tallestTable = Math.max(...sizes.map(item => item.tableHeight));
    // Leave at least 100 CSS pixels for the replay on very short displays.
    const commonHeight = Math.max(baseline + referenceTable, 100 + tallestTable);
    for (const {viewport, tableHeight} of sizes) {
      const height = (commonHeight - tableHeight) + 'px';
      if (viewport.style.getPropertyValue('--replay-balanced-height') !== height)
        viewport.style.setProperty('--replay-balanced-height', height);
    }
  }
  const moveReplay = mountSceneTabs(document.getElementById('physics-choices'), physicsExamples);
  mountSceneArrows(document.getElementById('physics-scene-navigation'), physicsExamples.length, moveReplay);
  balanceReplayHeights();
  if ('ResizeObserver' in window) {
    const layoutObserver = new ResizeObserver(balanceReplayHeights);
    layoutObserver.observe(reference);
    for (const {metrics} of replayLayouts) layoutObserver.observe(metrics);
  }
  window.addEventListener('resize', balanceReplayHeights, {passive: true});
  document.fonts?.ready.then(balanceReplayHeights);

  function firstFrameOrTimeout(video, timeout) {
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA || video.error) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(finish, timeout);
      function finish() {
        clearTimeout(timer);
        video.removeEventListener('loadeddata', finish);
        video.removeEventListener('error', finish);
        resolve();
      }
      video.addEventListener('loadeddata', finish);
      video.addEventListener('error', finish);
    });
  }

  async function preloadDemoAssets() {
    // The markup starts the teaser, Street, the first replay and the TRIC walkthrough.
    // Cap the head start for browsers that limit offscreen video buffering.
    const openers = new Set([teaser, editingVideos[0], openingReplay, document.getElementById('tric-step-video')].filter(Boolean));
    await Promise.all(Array.from(openers, video => firstFrameOrTimeout(video, 1500)));
    const remaining = Array.from(document.querySelectorAll('video')).filter(video => !openers.has(video));
    remaining.forEach(preloadVideo);
    if (remaining.length) await Promise.race(remaining.map(video => firstFrameOrTimeout(video, 1000)));

    const pointClouds = [...tricCatalog.scenes.flatMap(scene => Object.values(scene.models)),
                         ...Object.values(rggModelCatalog.objects).map(obj => obj.model)].filter(Boolean);
    for (const href of new Set(pointClouds)) {
      const link = make('link');
      link.rel = 'preload';
      link.as = 'fetch';
      link.crossOrigin = 'anonymous';
      link.fetchPriority = 'low';
      link.href = href;
      document.head.append(link);
    }
  }
  preloadDemoAssets();
})();
