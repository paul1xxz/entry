  // Feedback tab: opens a pre-filled GitHub issue (or copies the text). { ok, code?, message? }
  feedbackOpen: (text) => ipcRenderer.invoke('feedback:open', text),
  feedbackCopy: (text) => ipcRenderer.invoke('feedback:copy', text),
