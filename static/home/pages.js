/* Copy buttons on code, and the contents list starts closed on phones. */
if (innerWidth < 1000) document.querySelector('.toc')?.removeAttribute('open');
for (const pre of document.querySelectorAll('.prose pre')) {
  const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Copy'; b.className = 'copy';
  b.onclick = async () => {
    try { await navigator.clipboard.writeText(pre.querySelector('code')?.textContent ?? pre.textContent); b.textContent = 'Copied'; } catch { b.textContent = 'Press Ctrl+C'; }
    setTimeout(() => { b.textContent = 'Copy'; }, 1800);
  };
  const box = pre.closest('.highlight') ?? pre; box.classList.add('code'); box.append(b);
}
