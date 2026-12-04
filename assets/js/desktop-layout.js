(() => {
  'use strict';

  const referenceWidth = 1728;
  const root = document.documentElement;
  const desktopPointer = window.matchMedia('(hover: hover) and (pointer: fine)');

  function updateLayout() {
    // Chrome page zoom changes the viewport width, while the desktop window
    // bounds provide the 100% reference for how much the composition should scale.
    const windowWidth = window.outerWidth || window.innerWidth;
    const useReferenceLayout = desktopPointer.matches && windowWidth >= 769;
    root.classList.toggle('regic-reference-layout', useReferenceLayout);
    if (useReferenceLayout) {
      root.style.setProperty('--regic-layout-scale', String(windowWidth / referenceWidth));
    } else {
      root.style.removeProperty('--regic-layout-scale');
    }
  }

  window.addEventListener('resize', updateLayout, {passive: true});
  desktopPointer.addEventListener('change', updateLayout);
  updateLayout();
})();
