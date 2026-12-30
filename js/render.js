/* ---------------------------------------------------------------
   render.js - putting it on the page.

   Every piece of text from the data goes in with textContent, and
   every element is made with createElement. There is no innerHTML
   anywhere in this file, so nothing in a filings file can inject
   markup into the page.

   The charts are hand-written SVG. Two charts, one for revenue and
   one for profit, each with its own scale - never two scales on one
   plot, which would invent a relationship the data does not have.
   --------------------------------------------------------------- */

var Render = (function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* Chart geometry.

     The viewBox is set to the width the chart actually occupies, so one
     SVG unit is one CSS pixel and an 11px label really is 11px. With a
     fixed viewBox the SVG scales to fit instead, and on a 375px phone a
     720-unit box shrinks every label to under 5px. The charts are drawn
     again when the window changes width. */
  function layout(width) {
    var W = Math.max(300, Math.round(width));
    var narrow = W < 480;

    var padL = narrow ? 58 : 76;   /* room for "₹11.25 cr" at 11px */
    var padR = narrow ? 14 : 22;
    var padT = narrow ? 16 : 22;
    var padB = narrow ? 38 : 46;
    var H = narrow ? 240 : 300;

    return {
      W: W, H: H,
      padL: padL, padR: padR, padT: padT, padB: padB,
      plotW: W - padL - padR,
      plotH: H - padT - padB,
      narrow: narrow
    };
  }

  /* ---------- tiny DOM helpers ---------- */

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function svg(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    for (var key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key)) {
        node.setAttribute(key, attrs[key]);
      }
    }
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function badge(kind, text) {
    return el('span', 'badge badge-' + kind, text);
  }

  /* ---------- status band ---------- */

  function showStatus(heading, detail, tone) {
    var band = document.getElementById('status');
    clear(band);
    band.hidden = false;
    band.dataset.tone = tone || 'info';
    band.appendChild(el('h3', null, heading));
    if (detail) band.appendChild(el('p', null, detail));
  }

  function hideStatus() {
    var band = document.getElementById('status');
    band.hidden = true;
    clear(band);
  }

  function hideResults() {
    ['section-chart', 'section-story', 'section-issues'].forEach(function (id) {
      document.getElementById(id).hidden = true;
    });
  }

  /* ---------- axis maths ---------- */

  /* A round step: 1, 2, 2.5 or 5 times a power of ten. */
  function niceStep(rough) {
    if (!(rough > 0)) return 1;
    var power = Math.pow(10, Math.floor(Math.log(rough) / Math.LN10));
    var f = rough / power;
    var mult = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return mult * power;
  }

  function axisRange(lo, hi, wanted) {
    if (lo === hi) {
      /* A flat series still needs a scale with height to it. */
      var pad = Math.abs(lo) || 1;
      lo -= pad; hi += pad;
    }
    var step = niceStep((hi - lo) / wanted);
    var from = Math.floor(lo / step) * step;
    var to = Math.ceil(hi / step) * step;
    var ticks = [];
    for (var v = from; v <= to + step / 2; v += step) ticks.push(Math.round(v));
    return { from: from, to: to, ticks: ticks };
  }

  /* ---------- one chart ---------- */

  /* points: [{ label, hasValue, value, assumed, filedValue }] */
  function drawChart(opts) {
    var points = opts.points;
    var n = points.length;
    var L = opts.layout;
    var PAD_T = L.padT, PAD_L = L.padL, PLOT_W = L.plotW, PLOT_H = L.plotH;

    var figure = el('figure', 'chart');
    figure.appendChild(el('h3', 'chart-title', opts.title));
    if (opts.note) figure.appendChild(el('p', 'chart-note', opts.note));

    var present = points.filter(function (p) { return p.hasValue; });
    if (present.length === 0) {
      figure.appendChild(el('p', 'chart-note', 'No figures to draw.'));
      return figure;
    }

    var values = present.map(function (p) { return p.value; });
    var lo = Math.min.apply(null, values);
    var hi = Math.max.apply(null, values);
    if (opts.includeZero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }

    var scale = axisRange(lo, hi, 4);
    var span = scale.to - scale.from || 1;

    function xOf(i) {
      return n === 1 ? PAD_L + PLOT_W / 2 : PAD_L + (i * PLOT_W) / (n - 1);
    }
    function yOf(v) {
      return PAD_T + PLOT_H * ((scale.to - v) / span);
    }

    var root = svg('svg', {
      viewBox: '0 0 ' + L.W + ' ' + L.H,
      preserveAspectRatio: 'xMidYMid meet'
    });

    var title = svg('title', {});
    title.textContent = opts.title + '. ' + opts.ariaSummary;
    root.appendChild(title);

    /* --- bands for the years with no accounts --- */
    var slot = n > 1 ? PLOT_W / (n - 1) : PLOT_W;
    eachMissingRun(points, function (from, to) {
      var left = xOf(from) - slot / 2;
      var right = xOf(to) + slot / 2;
      root.appendChild(svg('rect', {
        'class': 'gap-band',
        x: left, y: PAD_T, width: Math.max(right - left, 2), height: PLOT_H
      }));
      if (right - left > 64) {
        var label = svg('text', {
          'class': 'gap-text',
          x: (left + right) / 2, y: PAD_T + PLOT_H / 2,
          'text-anchor': 'middle'
        });
        label.textContent = 'no accounts';
        root.appendChild(label);
      }
    });

    /* --- gridlines and the y axis --- */
    scale.ticks.forEach(function (v) {
      var y = yOf(v);
      root.appendChild(svg('line', {
        'class': v === 0 && scale.from < 0 ? 'zero-line' : 'grid-line',
        x1: PAD_L, y1: y, x2: PAD_L + PLOT_W, y2: y
      }));
      var text = svg('text', {
        'class': 'tick-text',
        x: PAD_L - 10, y: y + 4, 'text-anchor': 'end'
      });
      text.textContent = Calc.formatShort(v);
      root.appendChild(text);
    });

    /* --- the line, broken wherever a year is missing --- */
    eachPresentRun(points, function (indices) {
      if (indices.length < 2) return;
      var d = indices.map(function (i) {
        return xOf(i) + ',' + yOf(points[i].value);
      }).join(' ');
      root.appendChild(svg('polyline', { 'class': 'series-line', points: d }));
    });

    /* --- markers --- */
    points.forEach(function (p, i) {
      if (!p.hasValue) return;
      var x = xOf(i), y = yOf(p.value);
      if (p.assumed) {
        root.appendChild(svg('polygon', {
          'class': 'marker marker-assumed',
          points: [x, y - 6, x + 6, y, x, y + 6, x - 6, y].join(' ')
        }));
      } else if (p.value < 0) {
        root.appendChild(svg('rect', {
          'class': 'marker marker-loss',
          x: x - 4.5, y: y - 4.5, width: 9, height: 9
        }));
      } else {
        root.appendChild(svg('circle', { 'class': 'marker', cx: x, cy: y, r: 4.5 }));
      }
    });

    /* --- labels on the points that matter, not on every point --- */
    placeLabels(points, xOf, PLOT_W).forEach(function (i) {
      var p = points[i];
      var x = xOf(i), y = yOf(p.value);
      var above = y > PAD_T + 24;
      var anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
      var text = svg('text', {
        'class': 'point-label',
        x: x, y: above ? y - 11 : y + 18,
        'text-anchor': anchor
      });
      text.textContent = pointLabelText(p);
      root.appendChild(text);
    });

    /* --- x axis --- */
    root.appendChild(svg('line', {
      'class': 'axis-line',
      x1: PAD_L, y1: PAD_T + PLOT_H, x2: PAD_L + PLOT_W, y2: PAD_T + PLOT_H
    }));

    /* Print as many year labels as will fit without touching, always
       including the first and the last, spread evenly between. */
    spreadIndices(n, Math.max(2, Math.floor(PLOT_W / 52))).forEach(function (i) {
      var text = svg('text', {
        'class': 'x-text',
        x: xOf(i), y: PAD_T + PLOT_H + (L.narrow ? 16 : 18),
        'text-anchor': i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'
      });
      text.textContent = points[i].label;
      root.appendChild(text);
    });

    /* --- hover and keyboard targets, one per year --- */
    points.forEach(function (p, i) {
      var group = svg('g', { 'class': 'hit', tabindex: '0' });
      var hitTitle = svg('title', {});
      hitTitle.textContent = p.tooltipPlain;
      group.appendChild(hitTitle);
      group.appendChild(svg('rect', {
        x: xOf(i) - slot / 2, y: PAD_T,
        width: Math.max(slot, 24), height: PLOT_H
      }));
      attachTooltip(group, p);
      root.appendChild(group);
    });

    figure.appendChild(root);
    figure.appendChild(tableTwin(opts));
    return figure;
  }

  /* Pick up to `count` indices out of n, always including the first and
     the last, spread evenly in between. */
  function spreadIndices(n, count) {
    if (n <= count) {
      var all = [];
      for (var i = 0; i < n; i++) all.push(i);
      return all;
    }
    var out = [];
    for (var k = 0; k < count; k++) {
      out.push(Math.round((k * (n - 1)) / (count - 1)));
    }
    return out;
  }

  /* A point label carries the figure to two decimals - "₹11.25 cr", not
     "₹11 cr" - because a rounded headline figure is the one thing a
     reader is most likely to quote. */
  function pointLabelText(p) {
    return Calc.formatCompact(p.value) + (p.assumed ? ' *' : '');
  }

  /* Which points get a number beside them, and which have to give way.

     Labels are offered in order of importance and placed only where they
     will not touch one already placed, so a narrow screen loses the
     least useful label rather than overlapping two. The latest year goes
     first: it is the figure a reader quotes. */
  function placeLabels(points, xOf, plotW) {
    var first = null, last = null, maxAt = null, minAt = null, assumed = [];

    points.forEach(function (p, i) {
      if (!p.hasValue) return;
      if (first === null) first = i;
      last = i;
      if (maxAt === null || p.value > points[maxAt].value) maxAt = i;
      if (minAt === null || p.value < points[minAt].value) minAt = i;
      if (p.assumed) assumed.push(i);
    });
    if (first === null) return [];

    var order = [last, first].concat(assumed);
    if (maxAt !== null) order.push(maxAt);
    if (minAt !== null && points[minAt].value < 0) order.push(minAt);

    var placed = [];
    order.forEach(function (i) {
      if (i === null || placed.indexOf(i) !== -1) return;
      /* Roughly 6.3px a character at 11px, plus breathing room. */
      var half = (pointLabelText(points[i]).length * 6.3) / 2 + 6;
      var x = xOf(i);
      var clashes = placed.some(function (j) {
        var otherHalf = (pointLabelText(points[j]).length * 6.3) / 2 + 6;
        return Math.abs(xOf(j) - x) < half + otherHalf;
      });
      if (!clashes) placed.push(i);
    });

    return placed.sort(function (a, b) { return a - b; });
  }

  function eachPresentRun(points, fn) {
    var run = [];
    points.forEach(function (p, i) {
      if (p.hasValue) {
        run.push(i);
      } else if (run.length) {
        fn(run); run = [];
      }
    });
    if (run.length) fn(run);
  }

  function eachMissingRun(points, fn) {
    var start = null;
    points.forEach(function (p, i) {
      if (!p.hasValue) {
        if (start === null) start = i;
      } else if (start !== null) {
        fn(start, i - 1); start = null;
      }
    });
    if (start !== null) fn(start, points.length - 1);
  }

  /* The same numbers as a table, for anyone who would rather read
     them, and for anything that cannot read a chart. */
  function tableTwin(opts) {
    var details = el('details', 'table-twin');
    details.appendChild(el('summary', null, 'See these figures as a table'));

    var table = el('table');
    var thead = el('thead');
    var headRow = el('tr');
    ['Financial year', opts.columnName, 'To the rupee'].forEach(function (name, i) {
      var th = el('th', i === 0 ? null : 'num', name);
      th.scope = 'col';
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    var tbody = el('tbody');
    opts.points.forEach(function (p) {
      var row = el('tr');
      var th = el('th', null, p.label);
      th.scope = 'row';
      row.appendChild(th);
      row.appendChild(el('td', 'num', p.hasValue
        ? Calc.formatMoney(p.value) + (p.assumed ? ' (our assumption)' : '')
        : 'not in this data'));
      row.appendChild(el('td', 'num', p.hasValue ? Calc.formatExact(p.value) : '\u2014'));
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    details.appendChild(table);
    return details;
  }

  /* ---------- tooltip ---------- */

  var tooltipNode = null;

  function attachTooltip(group, point) {
    function show() {
      if (!tooltipNode) tooltipNode = document.getElementById('tooltip');
      clear(tooltipNode);
      tooltipNode.appendChild(el('strong', null, point.label));
      point.tooltipLines.forEach(function (line) {
        tooltipNode.appendChild(el('div', null, line));
      });
      tooltipNode.hidden = false;

      var box = group.getBoundingClientRect();
      var tip = tooltipNode.getBoundingClientRect();
      var left = box.left + box.width / 2 - tip.width / 2 + window.scrollX;
      left = Math.max(8, Math.min(left, window.innerWidth - tip.width - 8));
      tooltipNode.style.left = left + 'px';
      tooltipNode.style.top = (box.top + window.scrollY - tip.height - 8) + 'px';
    }

    function hide() {
      if (tooltipNode) tooltipNode.hidden = true;
    }

    group.addEventListener('mouseenter', show);
    group.addEventListener('mouseleave', hide);
    group.addEventListener('focus', show);
    group.addEventListener('blur', hide);
  }

  /* ---------- section 1 ---------- */

  function renderCharts(result) {
    var host = document.getElementById('charts');
    clear(host);

    document.getElementById('summary').textContent = result.summary;

    if (result.noChart) return;

    var revenuePoints = result.chartYears.map(function (y) {
      return pointFor(y, 'revenue');
    });
    var profitPoints = result.chartYears.map(function (y) {
      return pointFor(y, 'profit');
    });

    var anyAssumed = result.chartYears.some(function (y) {
      return y.hasAccounts && y.accounts.assumption;
    });
    var anyGap = result.chartYears.some(function (y) { return y.isGap; });

    var note = [];
    if (anyGap) note.push('A shaded band is a year with no accounts in this data; the line stops there.');
    if (anyAssumed) note.push('A hollow diamond marked * is our corrected figure, explained below.');

    /* One SVG unit per CSS pixel, so the labels are the size they say. */
    var L = layout(host.clientWidth || 720);

    host.appendChild(drawChart({
      title: 'Revenue by year',
      note: note.join(' '),
      columnName: 'Revenue',
      points: revenuePoints,
      includeZero: true,
      layout: L,
      ariaSummary: chartSummary(revenuePoints, 'Revenue')
    }));

    host.appendChild(drawChart({
      title: 'Profit by year',
      note: 'The thicker line across the middle is zero. A square marker is a year with a loss.',
      columnName: 'Profit',
      points: profitPoints,
      includeZero: true,
      layout: L,
      ariaSummary: chartSummary(profitPoints, 'Profit')
    }));
  }

  /* Draw the charts again at the new width. The page's own data has not
     changed, so only the charts are rebuilt. */
  function redrawCharts() {
    if (lastResult && lastResult.ok) renderCharts(lastResult);
  }

  function pointFor(year, which) {
    var accounts = year.accounts;
    var point = {
      label: year.label,
      hasValue: year.hasAccounts,
      value: 0,
      assumed: false,
      tooltipLines: [],
      tooltipPlain: ''
    };

    if (!year.hasAccounts) {
      point.tooltipLines = ['No accounts for this year in this data.'];
      point.tooltipPlain = year.label + ': no accounts for this year in this data.';
      return point;
    }

    var paise = which === 'revenue' ? accounts.revenuePaise : accounts.profitPaise;
    var filed = which === 'revenue' ? accounts.filedRevenuePaise : accounts.filedProfitPaise;

    point.value = paise;
    point.assumed = accounts.assumption !== null;

    var lines = [];
    if (which === 'profit') {
      lines.push(Calc.formatProfit(paise));
    } else {
      lines.push(Calc.formatMoney(paise));
    }
    lines.push(Calc.formatExact(paise));

    if (accounts.assumption) {
      lines.push('Our assumption: read as ' + accounts.assumption.assumedUnit +
        ', not ' + accounts.assumption.filedUnit + '.');
      lines.push('Filed figure: ' + Calc.formatMoney(filed) + '.');
      lines.push('Check against the original document.');
    }
    if (accounts.warning) {
      lines.push('Shown as filed. Flagged: ' + accounts.warning.times + ' ' +
        accounts.warning.direction + ' than the years either side.');
    }
    if (accounts.superseded.length > 0) {
      lines.push('Revised figure. The first filing is shown below.');
    }

    point.tooltipLines = lines;
    point.tooltipPlain = year.label + ': ' + lines.join(' ');
    return point;
  }

  function chartSummary(points, what) {
    var present = points.filter(function (p) { return p.hasValue; });
    if (present.length === 0) return 'No figures.';
    var first = present[0], last = present[present.length - 1];
    var missing = points.length - present.length;
    return what + ' from ' + Calc.formatMoney(first.value) + ' in ' + first.label +
      ' to ' + Calc.formatMoney(last.value) + ' in ' + last.label + '. ' +
      (missing > 0 ? missing + ' year' + (missing === 1 ? '' : 's') +
        ' in between have no accounts in this data. ' : '') +
      'The same figures are in the table below the chart.';
  }

  /* ---------- section 2 ---------- */

  function renderStory(result) {
    var host = document.getElementById('story');
    clear(host);

    result.years.forEach(function (year) {
      host.appendChild(yearBlock(year));
    });

    result.absentRecentYears.forEach(function (label) {
      var block = el('div', 'year');
      var head = el('div', 'year-head');
      head.appendChild(el('span', 'year-label', label));
      head.appendChild(badge('noted', 'Not in this data'));
      block.appendChild(head);
      block.appendChild(el('p', 'year-missing',
        'This financial year has ended, and there are no accounts for it in this data. ' +
        'That is all this page can say about it.'));
      host.appendChild(block);
    });
  }

  function yearBlock(year) {
    var block = el('div', 'year');

    var head = el('div', 'year-head');
    head.appendChild(el('span', 'year-label', year.label));

    if (year.hasAccounts) {
      var accounts = year.accounts;
      if (accounts.superseded.length > 0) head.appendChild(badge('changed', 'Revised'));
      if (accounts.assumption) head.appendChild(badge('changed', 'Our assumption'));
      if (accounts.warning) head.appendChild(badge('flagged', 'Flagged, shown as filed'));
    } else if (year.isGap) {
      head.appendChild(badge('noted', 'No accounts in this data'));
    }
    block.appendChild(head);

    if (year.hasAccounts) {
      var a = year.accounts;
      block.appendChild(el('p', 'year-figures',
        'Revenue ' + Calc.formatMoney(a.revenuePaise) + ', and ' +
        Calc.formatProfit(a.profitPaise) + '.'));

      if (a.assumption) {
        block.appendChild(el('p', 'year-growth',
          'The filing says ' + a.filedRevenue + ' ' + a.assumption.filedUnit + ' revenue and ' +
          a.filedProfit + ' ' + a.assumption.filedUnit + ' profit, which would be ' +
          Calc.formatMoney(a.filedRevenuePaise) + ' and ' + Calc.formatMoney(a.filedProfitPaise) +
          ' - ' + a.assumption.times + ' ' + a.assumption.direction + ' than the years either ' +
          'side. We have read the same numbers as ' + a.assumption.assumedUnit +
          ' instead. That is our best reading and our assumption, not something the filing ' +
          'says, so check this year against the original document before relying on it.'));
      }

      if (a.warning) {
        block.appendChild(el('p', 'year-growth',
          'This is far out of line with the years either side - ' + a.warning.times + ' ' +
          a.warning.direction + '. No unit explains it, so the figure above is exactly as filed.'));
      }

      a.superseded.forEach(function (old) {
        block.appendChild(el('p', 'year-growth',
          'First filed on ' + old.filedISO + ' as revenue ' +
          Calc.formatMoney(Calc.toPaise(old.revenue, old.unit)) + ' and profit ' +
          Calc.formatMoney(Calc.toPaise(old.profit, old.unit)) +
          ', then revised on ' + a.filing.filedISO + '. The revised figures are the ones above.'));
      });

      if (year.growth) {
        block.appendChild(el('p', 'year-growth', growthSentence(year.growth)));
      } else if (year.startYear !== null) {
        block.appendChild(el('p', 'year-growth', noGrowthSentence(year)));
      }

      block.appendChild(el('p', 'year-growth',
        'Accounts filed ' + a.filing.filedISO + ' (' + a.filing.id + ').'));

    } else if (year.isGap) {
      block.appendChild(el('p', 'year-missing',
        'There are no accounts for this year in this data, so there is no revenue or profit to ' +
        'show, and no comparison with the year before or after.'));
    }

    if (year.events.length > 0) {
      var list = el('ul', 'events');
      year.events.forEach(function (event) {
        var item = el('li');
        item.appendChild(el('span', 'event-date', (event.date || 'date unreadable') + ' \u2014 '));
        item.appendChild(document.createTextNode(event.form));
        if (event.filing.loanStatusUnclear) {
          item.appendChild(document.createTextNode(' '));
          item.appendChild(badge('flagged', 'Status unclear'));
        }
        if (event.details.length > 0) {
          var detail = event.details.map(function (d) {
            return d.term + ': ' + d.value;
          }).join('. ');
          item.appendChild(el('div', 'event-date', detail));
        }
        list.appendChild(item);
      });
      block.appendChild(list);
    }

    return block;
  }

  function growthSentence(growth) {
    var parts = [];
    if (growth.revenuePercent === null) {
      parts.push('Revenue went from nothing to ' + Calc.formatMoney(growth.revenueTo) +
        ', so there is no percentage to give.');
    } else {
      var pct = growth.revenuePercent;
      var size = Math.abs(pct) >= 10 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1);
      var direction = pct > 0 ? 'up' : pct < 0 ? 'down' : 'level';
      parts.push(pct === 0
        ? 'Revenue was level with ' + growth.comparedWith + '.'
        : 'Revenue ' + direction + ' ' + size + '% on ' + growth.comparedWith + '.');
    }

    var from = growth.profitFrom, to = growth.profitTo;
    if (from < 0 && to >= 0) parts.push('The loss of the year before turned into a profit.');
    else if (from >= 0 && to < 0) parts.push('A profit the year before turned into a loss.');
    else if (to < from) parts.push('Profit was lower than the year before.');
    else if (to > from) parts.push('Profit was higher than the year before.');

    return parts.join(' ');
  }

  function noGrowthSentence(year) {
    return 'No comparison with the year before: there are no accounts for ' +
      Load.fyLabel(year.startYear - 1) + ' in this data, so a year-on-year change ' +
      'cannot be worked out.';
  }

  /* ---------- section 3 ---------- */

  var GROUPS = [
    {
      key: 'changed',
      heading: 'Changed - the page differs from the file here',
      blurb: 'Some of these change a figure and some only change how the data was read. ' +
             'Each one says which, and the filed values are always given.'
    },
    {
      key: 'flagged',
      heading: 'Flagged - shown as filed, but treat with care',
      blurb: 'Nothing here has been altered. These are things the data does not settle.'
    },
    {
      key: 'noted',
      heading: 'Noted - nothing changed',
      blurb: 'Things worth knowing that needed no change, including what is simply absent from the file.'
    }
  ];

  function renderIssues(result) {
    var host = document.getElementById('issues');
    clear(host);

    var intro = document.getElementById('issues-intro');
    if (result.issues.length === 0) {
      intro.textContent = 'Nothing needed changing, and nothing looked odd.';
      return;
    }

    var changed = result.issues.filter(function (i) { return i.changesFigure; }).length;
    intro.textContent = result.issues.length + ' ' +
      (result.issues.length === 1 ? 'thing was' : 'things were') + ' found. ' +
      (changed === 0
        ? 'None of them changed a figure on this page.'
        : (changed === 1
            ? 'One of them changed a figure on this page, and it is listed first.'
            : changed + ' of them changed a figure on this page, and they are listed first.'));

    GROUPS.forEach(function (group) {
      var list = result.issues.filter(function (i) { return i.severity === group.key; });
      if (list.length === 0) return;

      var section = el('div', 'issue-group');
      section.appendChild(el('h3', null, group.heading));
      section.appendChild(el('p', 'sub', group.blurb));

      /* One line each, with the explanation and the figures behind a tap.
         A figure change starts open: it is the one kind the reader
         should not have to go looking for. */
      list.forEach(function (item) {
        var node = el('details', 'issue');
        if (item.changesFigure) node.open = true;

        var head = el('summary', 'issue-head');
        head.appendChild(badge(group.key, labelFor(group.key, item.changesFigure)));
        head.appendChild(el('span', 'issue-title', item.title));
        node.appendChild(head);

        node.appendChild(el('p', null, item.body));

        if (item.facts.length > 0) {
          var dl = el('dl');
          item.facts.forEach(function (fact) {
            dl.appendChild(el('dt', null, fact.term));
            dl.appendChild(el('dd', null, fact.value));
          });
          node.appendChild(dl);
        }

        section.appendChild(node);
      });

      host.appendChild(section);
    });
  }

  function labelFor(key, changesFigure) {
    if (key === 'flagged') return 'Flagged';
    if (key === 'noted') return 'Noted';
    return changesFigure ? 'Figure changed' : 'Reading changed';
  }

  /* ---------- the whole page ---------- */

  var lastResult = null;

  function renderAll(result) {
    lastResult = result;

    var name = document.getElementById('company-name');
    var sub = document.getElementById('company-sub');

    if (!result.ok) {
      name.textContent = 'This data could not be read';
      sub.textContent = '';
      document.getElementById('company-counts').hidden = true;
      hideResults();
      showStatus('Nothing could be read from ' + result.sourceLabel, result.fatal, 'error');
      return;
    }

    name.textContent = result.companyGiven ? result.company : 'Company name not given in this data';

    /* Each item counts one kind of thing. Filings are counted as
       filings and years as years; they are never added together. */
    var bits = [];
    bits.push(result.filingCount + ' ' +
      (result.filingCount === 1 ? 'filing' : 'filings'));
    if (result.accountYears.length > 0) {
      bits.push(result.accountYears.length + ' ' +
        (result.accountYears.length === 1 ? 'year' : 'years') + ' of accounts, ' +
        result.accountYears[0].label + ' to ' +
        result.accountYears[result.accountYears.length - 1].label);
    }
    bits.push('read from ' + result.source);
    sub.textContent = bits.join(' \u00B7 ');

    var countsNote = document.getElementById('company-counts');
    countsNote.textContent = result.countsNote;
    countsNote.hidden = result.countsNote === '';

    if (result.loadNotes.length > 0) {
      showStatus('Note on this file', result.loadNotes.join(' '), 'warning');
    } else {
      hideStatus();
    }

    renderCharts(result);
    renderStory(result);
    renderIssues(result);

    document.getElementById('section-chart').hidden = false;
    document.getElementById('section-story').hidden = false;
    document.getElementById('section-issues').hidden = false;
  }

  return {
    renderAll: renderAll,
    redrawCharts: redrawCharts,
    showStatus: showStatus,
    hideStatus: hideStatus,
    hideResults: hideResults,
    niceStep: niceStep,
    axisRange: axisRange,
    layout: layout,
    spreadIndices: spreadIndices,
    placeLabels: placeLabels
  };
}());
