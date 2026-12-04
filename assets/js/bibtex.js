(() => {
  const entry = document.getElementById('bibtex-entry');
  const button = document.getElementById('copy-bibtex');
  const status = document.getElementById('bibtex-status');

  button.addEventListener('click', async () => {
    status.textContent = '';
    try {
      await navigator.clipboard.writeText(entry.textContent);
      status.textContent = 'Copied!';
    } catch {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(entry);
      selection.removeAllRanges();
      selection.addRange(range);
      if (document.execCommand('copy')) {
        selection.removeAllRanges();
        status.textContent = 'Copied!';
      } else {
        status.textContent = 'Text selected. Copy it using your browser’s copy command.';
      }
    }
  });
})();
