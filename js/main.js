/* ---------------------------------------------------------------
   main.js - wiring.

   The only job here is: get text from somewhere, hand it to
   Load, hand that to Calc, hand that to Render. No logic about the
   data lives in this file.
   --------------------------------------------------------------- */

(function () {
  'use strict';

  function show(data) {
    var result;
    try {
      result = Calc.analyse(data);
    } catch (err) {
      Render.hideResults();
      Render.showStatus(
        'Something went wrong while working through this data',
        'The file was read, but the page could not finish with it: ' + err.message,
        'error'
      );
      /* Still useful in the console when explaining or fixing this live. */
      if (window.console) console.error(err);
      return;
    }

    if (!result.ok) result.sourceLabel = result.sourceLabel || data.source;
    Render.renderAll(result);
  }

  function loadDefault() {
    Render.showStatus('Reading filings.json\u2026', null, 'info');
    Load.loadDefault().then(function (data) {
      show(data);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {

    document.getElementById('reload-default').addEventListener('click', loadDefault);

    document.getElementById('file-input').addEventListener('change', function (event) {
      var file = event.target.files && event.target.files[0];
      if (!file) return;
      Render.showStatus('Reading ' + file.name + '\u2026', null, 'info');
      Load.loadFile(file).then(function (data) {
        show(data);
      }, function (err) {
        Render.hideResults();
        Render.showStatus('That file could not be opened',
          err.message, 'error');
      });
      /* Let the same file be chosen again after an edit. */
      event.target.value = '';
    });

    document.getElementById('paste-go').addEventListener('click', function () {
      var text = document.getElementById('paste-input').value;
      show(Load.readText(text, 'the JSON you pasted'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    /* The charts are measured in real pixels, so they are drawn again
       when the window changes width. A short wait keeps a drag from
       redrawing on every frame. */
    var resizeTimer = null;
    var lastWidth = window.innerWidth;
    window.addEventListener('resize', function () {
      if (window.innerWidth === lastWidth) return;   /* ignore height-only changes */
      lastWidth = window.innerWidth;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(Render.redrawCharts, 150);
    });

    loadDefault();
  });
}());
