'use strict';
// Standalone preview: no app, no bridge, relay off. ?theme=dark for the dark theme.
if (/theme=dark/.test(location.search)) document.documentElement.dataset.theme = 'dark';
window.ScoutMinigames.mount(document.getElementById('root'), {});
