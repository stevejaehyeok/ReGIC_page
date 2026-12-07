(() => {
  'use strict';

  const referenceWidth = 1728;
  const referenceHeight = 1117;
  const root = document.documentElement;
  const desktopPointer = window.matchMedia('(hover: hover) and (pointer: fine)');

  function updateLayout() {
    // Use desktop window bounds to keep the site scale independent of Chrome page zoom.
    const windowWidth = window.outerWidth || window.innerWidth;
    const windowHeight = window.outerHeight || window.innerHeight;
    const useReferenceLayout = desktopPointer.matches && windowWidth >= 769;
    root.classList.toggle('regic-reference-layout', useReferenceLayout);
    if (useReferenceLayout) {
      const scale = windowWidth > windowHeight
        ? windowHeight / referenceHeight
        : windowWidth / referenceWidth;
      root.style.setProperty('--regic-layout-scale', String(scale));
    } else {
      root.style.removeProperty('--regic-layout-scale');
    }
  }

  window.addEventListener('resize', updateLayout, {passive: true});
  desktopPointer.addEventListener('change', updateLayout);
  updateLayout();
})();
