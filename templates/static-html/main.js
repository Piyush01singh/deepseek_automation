document.getElementById('cta')?.addEventListener('click', () => {
  document.querySelector('.hero p')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
