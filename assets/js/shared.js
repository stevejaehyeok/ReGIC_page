function pointCloudAssetUrl(folder, block) {
  return './assets/' + folder + '/' + encodeURIComponent(block) + '.js';
}

function loadRegicScript(url, precedingNode) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.async = true;
    script.onload = () => { script.remove(); resolve(); };
    script.onerror = () => { script.remove(); reject(new Error('Could not load ' + url)); };
    script.src = url;
    if (precedingNode) document.head.append(precedingNode, script);
    else document.head.append(script);
  });
}

function createPlaybackRetry(video, {
  canPlay,
  play = () => video.play(),
  onError = () => {},
  retryOnAbort = false
}) {
  let timer;
  let pending = false;
  let played = false;

  function cancel() {
    clearTimeout(timer);
  }
  function markPlaying() {
    played = true;
    cancel();
  }
  function start() {
    cancel();
    if (pending || video.error || !canPlay()) return;
    pending = true;
    play().then(() => {
      pending = false;
      markPlaying();
    }, error => {
      pending = false;
      onError(error);
      const shouldRetry = !played || (retryOnAbort && error.name === 'AbortError');
      if (shouldRetry && !video.error && error.name !== 'NotSupportedError' && canPlay()) {
        timer = setTimeout(start, 100);
      }
    });
  }

  video.addEventListener('playing', markPlaying, {once: true});
  video.addEventListener('error', cancel, {once: true});
  return {start, cancel, get played() { return played; }};
}

  

function mountSceneArrows(navigation, count, move) {
  navigation.hidden = count < 2;
  for (const arrow of navigation.querySelectorAll('button')) {
    arrow.addEventListener('click', () => move(Number(arrow.value)));
  }
}

function mountSceneTabs(tabs, entries, initialKey) {
  tabs.setAttribute('role', 'tablist');
  let selected = -1;
  function select(index) {
    if (index === selected) return;
    selected = index;
    entries.forEach(({panel}, i) => {
      const active = i === selected;
      panel.hidden = !active;
      if (panel.replayMetricPanel) panel.replayMetricPanel.hidden = !active;
      buttons[i].tabIndex = active ? 0 : -1;
      buttons[i].setAttribute('aria-selected', String(active));
    });
    document.dispatchEvent(new Event('regic-example-change'));
  }
  const buttons = entries.map(({key, name, panel}, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'scene-tab';
    button.id = tabs.id + '-tab-' + i;
    panel.id = tabs.id + '-panel-' + i;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    const thumbnail = exampleThumbnails[key];
    if (thumbnail) {
      const image = new Image();
      image.alt = '';
      image.decoding = 'async';
      image.loading = 'eager';
      image.fetchPriority = 'low';
      image.src = thumbnail.image;
      if (!thumbnail.input) button.title = 'Replay preview';
      button.append(image);
    }
    const caption = document.createElement('span');
    caption.textContent = name;
    button.append(caption);
    button.addEventListener('click', () => select(i));
    button.addEventListener('keydown', event => {
      const last = buttons.length - 1;
      let next;
      if (event.key === 'ArrowRight') next = i === last ? 0 : i + 1;
      else if (event.key === 'ArrowLeft') next = i === 0 ? last : i - 1;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = last;
      else return;
      event.preventDefault();
      select(next);
      buttons[next].focus({preventScroll: tabs.id === 'physics-choices'});
    });
    tabs.append(button);
    return button;
  });
  if (buttons.length) select(Math.max(0,entries.findIndex(entry => entry.key === initialKey)));
  return offset => {
    if (buttons.length > 1) select((selected + offset + buttons.length) % buttons.length);
  };
}
