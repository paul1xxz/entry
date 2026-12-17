const { feedbackUrl, REPO: FEEDBACK_REPO } = require('./feedback');

// inside the IPC setup, before "What's new":
    // Feedback: a pre-filled GitHub issue in the browser (only the typed text and the app version).
    ipcMain.handle('feedback:open', (_e, text) => {
      if (typeof text !== 'string' || text.length > 20000) return { ok: false, code: 'BAD_INPUT', message: 'Write something first.' };
      const r = feedbackUrl({ text, version: app.getVersion() });
      if (!r.ok) return r;
      if (FIXTURES) return { ok: true, opened: false };
      shell.openExternal(r.url);
      return { ok: true, opened: true };
    });
    ipcMain.handle('feedback:copy', (_e, text) => {
      const r = feedbackUrl({ text: typeof text === 'string' ? text.slice(0, 20000) : '', version: app.getVersion() });
      if (!r.ok) return r;
      clipboard.writeText(`${r.title}\n\n${r.body}\n\nhttps://github.com/${FEEDBACK_REPO}/issues/new`);
      return { ok: true };
    });
