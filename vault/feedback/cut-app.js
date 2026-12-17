  // ---------- Feedback (bottom of the sidebar) ----------
  const feedback = { text: '', status: null, busy: false };
  function viewFeedback() {
    const box = h('textarea', { class: 'fb-text', rows: '8', maxlength: '4000', placeholder: 'What should be better, what broke, what would you like? (Don’t paste passwords or anything private.)', 'aria-label': 'Your feedback', 'data-focus': 'feedback' });
    box.value = feedback.text;
    box.addEventListener('input', () => {
      feedback.text = box.value;
      feedback.status = null;
      sendBtn.disabled = !box.value.trim() || feedback.busy;
      copyBtn.disabled = !box.value.trim() || feedback.busy;
    });
    const act = async (name, okText) => {
      if (typeof api[name] !== 'function') return;
      feedback.busy = true;
      let r;
      try {
        r = await api[name](feedback.text);
      } catch {
        r = { ok: false, message: 'Something went wrong. Try Copy instead.' };
      }
      feedback.busy = false;
      feedback.status = r && r.ok ? ['ok', okText] : ['bad', (r && r.message) || 'Something went wrong.'];
      if (view === 'feedback') render();
    };
    const sendBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'Send', disabled: !feedback.text.trim() || feedback.busy, onclick: () => act('feedbackOpen', 'Opened a new GitHub issue in your browser. Check it and press “Create”.') });
    const copyBtn = h('button', { class: 'btn btn-quiet', type: 'button', text: 'Copy', disabled: !feedback.text.trim() || feedback.busy, onclick: () => act('feedbackCopy', 'Copied, with the link to open a GitHub issue.') });
    return [
      h('div', { class: 'section-head' }, h('h2', { text: 'Feedback' })),
      h('p', { class: 'muted fb-lead', text: 'Send opens a new issue on GitHub (Paul1xxz/entry) in your browser with your text filled in. Nothing else is added except the app version, and nothing is sent until you press Create on GitHub.' }),
      box,
      h('div', { class: 'fb-actions' }, sendBtn, copyBtn, feedback.status ? h('span', { class: 'fb-status fb-' + feedback.status[0], role: 'status', text: feedback.status[1] }) : null),
    ];
  }


// in render(): const body = view === 'feedback' ? viewFeedback() : view === 'store' ? ...
// at the end, with the other nav wiring:
  const $feedbackNav = document.getElementById('feedbackNav');
  if ($feedbackNav) $feedbackNav.addEventListener('click', () => go('feedback'));
