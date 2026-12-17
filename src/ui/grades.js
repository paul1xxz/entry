(function (root, factory) {
  'use strict';
  const g = factory();
  if (typeof module === 'object' && module.exports) module.exports = g;
  else root.ScoutGrades = g;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // How good a stat is, for colouring it: 'good' (green ink), 'avg' (neutral) or 'poor' (red ink).
  // Thresholds are for one match in a 5v5 mode, roughly where the middle of the ranked ladder sits.
  // hs and kast are fractions (0.25 = 25%). Unknown or missing numbers are 'avg' (no colour).
  const GRADES = Object.freeze({
    kd: { good: 1.2, poor: 0.9 },
    acs: { good: 245, poor: 180 },
    adr: { good: 150, poor: 120 },
    hs: { good: 0.25, poor: 0.15 },
    kast: { good: 0.75, poor: 0.65 },
  });

  function grade(kind, value) {
    const t = GRADES[kind];
    if (!t || value == null || typeof value !== 'number' || !Number.isFinite(value)) return 'avg';
    if (value >= t.good) return 'good';
    if (value < t.poor) return 'poor';
    return 'avg';
  }

  /** The CSS class for a graded stat. */
  function gradeClass(kind, value) {
    return 'grade-' + grade(kind, value);
  }

  return { GRADES, grade, gradeClass };
});
