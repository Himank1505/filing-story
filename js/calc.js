/* ---------------------------------------------------------------
   calc.js - working out what the filings mean.

   Takes the output of Load.readData / Load.readText and produces
   everything the page needs: one list of years, one list of events,
   one list of problems, and a plain-English summary.

   Two rules run through this file:
     1. Money is held as a whole number of paise, so lakhs, crores
        and rupees can be compared without rounding drift. It is
        turned back into lakh / crore only when it is shown.
     2. Nothing is changed or dropped quietly. Every decision made
        here also pushes an entry onto `issues`, which section 3 of
        the page prints in full.
   --------------------------------------------------------------- */

var Calc = (function () {
  'use strict';

  /* How many paise one of each unit is worth. */
  var PAISE_PER_UNIT = {
    rupees: 100,
    lakhs: 100 * 100000,
    crores: 100 * 10000000
  };

  var UNIT_NAMES = ['rupees', 'lakhs', 'crores'];

  /* A year this far away from its neighbours gets looked at. */
  var ODD_RATIO = 30;

  /* A re-read unit has to bring the year back at least this close. */
  var EXPLAINED_RATIO = 3;

  /* Accounts filed this many days later than usual get a mention. */
  var LATE_DAYS = 60;

  /* ------------------------------------------------------------- */
  /* Money                                                          */
  /* ------------------------------------------------------------- */

  function toPaise(value, unit) {
    return Math.round(value * PAISE_PER_UNIT[unit]);
  }

  /* 12345678 -> "1,23,45,678" (Indian grouping). */
  function groupIndian(n) {
    var s = String(Math.abs(n));
    var last3 = s.slice(-3);
    var rest = s.slice(0, -3);
    if (rest) {
      rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
      last3 = rest + ',' + last3;
    }
    return (n < 0 ? '-' : '') + last3;
  }

  /* Crore from one crore up, lakh below that.

     The unit is chosen from the figure after it has been rounded to two
     decimals, not before. Without that, 99,99,999 rupees would print as
     "100.00 lakh", which reads as a crore anyway. The figure to the
     rupee is always a hover or a table row away. */
  function formatMoney(paise) {
    var rupees = paise / 100;
    var abs = Math.abs(rupees);
    var sign = rupees < 0 ? '-' : '';
    var inLakh = Math.round((abs / 100000) * 100) / 100;
    if (inLakh >= 100) {
      return sign + '\u20B9' + (abs / 10000000).toFixed(2) + ' crore';
    }
    return sign + '\u20B9' + inLakh.toFixed(2) + ' lakh';
  }

  /* Two decimals, short unit: "₹11.25 cr". For labels printed next to a
     point, where the exact figure matters more than brevity. */
  function formatCompact(paise) {
    var rupees = paise / 100;
    var abs = Math.abs(rupees);
    var sign = rupees < 0 ? '-' : '';
    var inLakh = Math.round((abs / 100000) * 100) / 100;
    if (inLakh >= 100) {
      return sign + '\u20B9' + (abs / 10000000).toFixed(2) + ' cr';
    }
    return sign + '\u20B9' + inLakh.toFixed(2) + ' L';
  }

  /* Short form for axis ticks, where the values are round by design. */
  function formatShort(paise) {
    var rupees = paise / 100;
    var abs = Math.abs(rupees);
    var sign = rupees < 0 ? '-' : '';
    if (abs === 0) return '\u20B90';
    if (abs >= 10000000) {
      var cr = abs / 10000000;
      return sign + '\u20B9' + (cr >= 10 ? cr.toFixed(0) : cr.toFixed(1)) + ' cr';
    }
    var l = abs / 100000;
    return sign + '\u20B9' + (l >= 10 ? l.toFixed(0) : l.toFixed(1)) + ' L';
  }

  /* The figure to the rupee, for anyone who needs it exactly. */
  function formatExact(paise) {
    var whole = Math.trunc(paise / 100);
    var rem = Math.abs(paise % 100);
    var out = '\u20B9' + groupIndian(whole);
    if (rem !== 0) out += '.' + (rem < 10 ? '0' + rem : rem);
    return out;
  }

  /* A loss reads better as words than as a minus sign. */
  function formatProfit(paise) {
    if (paise < 0) return 'a loss of ' + formatMoney(-paise);
    if (paise === 0) return 'no profit and no loss';
    return 'a profit of ' + formatMoney(paise);
  }

  /* ------------------------------------------------------------- */
  /* Small helpers                                                  */
  /* ------------------------------------------------------------- */

  function median(values) {
    var s = values.slice().sort(function (a, b) { return a - b; });
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  /* "around 100 times", for a reader who wants the size of a gap and not
     its third decimal place. */
  function roughTimes(n) {
    if (n >= 50) return 'around ' + (Math.round(n / 10) * 10) + ' times';
    if (n >= 10) return 'around ' + Math.round(n) + ' times';
    return 'around ' + (Math.round(n * 10) / 10) + ' times';
  }

  function biggerOrSmaller(value, reference) {
    return value < reference ? 'smaller' : 'bigger';
  }

  /* How many times apart two amounts are. Returns null if either is zero. */
  function apartness(a, b) {
    var x = Math.abs(a), y = Math.abs(b);
    if (x === 0 || y === 0) return null;
    return x > y ? x / y : y / x;
  }

  /* A stable text form of a filing, used to spot exact duplicates.
     The filed date goes in as the parsed date, so the same filing
     written 29/10/2019 and 2019-10-29 matches. */
  function canonicalText(filing) {
    var copy = {};
    var raw = filing.raw;
    for (var key in raw) {
      if (Object.prototype.hasOwnProperty.call(raw, key)) copy[key] = raw[key];
    }
    copy.filed = filing.filedISO === null ? '(unreadable)' : filing.filedISO;
    return stableText(copy);
  }

  function stableText(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
      return '[' + value.map(stableText).join(',') + ']';
    }
    var keys = Object.keys(value).sort();
    return '{' + keys.map(function (k) {
      return JSON.stringify(k) + ':' + stableText(value[k]);
    }).join(',') + '}';
  }

  /* severity groups the entry; changesFigure says whether a number on
     the page actually differs from the filed one. The two are not the
     same thing: reading two date formats into one changes how filings
     are sorted and matched, but it does not change any figure. */
  function issue(severity, title, body, facts, changesFigure) {
    return {
      severity: severity,          /* changed | flagged | noted */
      title: title,
      body: body,
      facts: facts || [],          /* [{ term, value }] */
      changesFigure: changesFigure === true
    };
  }

  function plural(n, one, many) {
    return n === 1 ? one : many;
  }

  function listWords(items) {
    if (items.length === 0) return '';
    if (items.length === 1) return items[0];
    if (items.length === 2) return items[0] + ' and ' + items[1];
    return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
  }

  /* Turn a raw filing key into something a reader can follow. */
  function humanKey(key) {
    var k = key.replace(/_inr$/, '').replace(/_/g, ' ');
    return k.charAt(0).toUpperCase() + k.slice(1);
  }

  var EVENT_KEYS_TO_SKIP = { id: 1, form: 1, filed: 1, financial_year: 1, note: 1 };

  /* The details of an event filing, ready to print. Driven by whatever
     keys the filing happens to carry, so new forms need no new code. */
  function eventDetails(filing) {
    var out = [];
    var raw = filing.raw;
    for (var key in raw) {
      if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
      if (EVENT_KEYS_TO_SKIP[key]) continue;
      var value = raw[key];
      if (value === null || value === undefined || value === '') continue;

      var text;
      if (Array.isArray(value)) {
        text = value.map(String).join(', ');
      } else if (/_inr$/.test(key) && typeof value === 'number' && isFinite(value)) {
        text = formatMoney(toPaise(value, 'rupees')) + ' (' + formatExact(toPaise(value, 'rupees')) + ')';
      } else if (typeof value === 'number' && isFinite(value)) {
        text = groupIndian(value);
      } else {
        text = String(value);
      }
      out.push({ term: humanKey(key), value: text });
    }
    return out;
  }

  /* ------------------------------------------------------------- */
  /* The main job                                                   */
  /* ------------------------------------------------------------- */

  function analyse(data, today) {
    var issues = [];

    if (!data.ok) {
      return {
        ok: false,
        fatal: data.fatal,
        sourceLabel: data.source,
        issues: issues
      };
    }

    var now = today || new Date();

    /* --- anything load.js could not read ------------------------ */
    collectReadProblems(data.filings, issues);

    /* --- exact duplicates --------------------------------------- */
    var deduped = removeExactDuplicates(data.filings, issues);

    /* Counted here, before anything is grouped into years, because a
       filing and a year of accounts are different things and adding
       them together gives a number that means nothing. */
    var counts = {
      records: data.recordCount,
      unreadable: data.recordCount - data.filings.length,
      duplicates: data.filings.length - deduped.length,
      filings: deduped.length,
      accountYears: 0,
      superseded: 0
    };

    /* --- same id used twice for different filings --------------- */
    checkRepeatedIds(deduped, issues);

    /* --- date formats ------------------------------------------- */
    checkDateFormats(deduped, issues);

    /* --- split accounts from everything else -------------------- */
    var accounts = deduped.filter(function (f) { return f.isAccounts && f.usable; });
    var events = deduped.filter(function (f) { return !f.isAccounts; });
    var unusableAccounts = deduped.filter(function (f) { return f.isAccounts && !f.usable; });

    /* --- one set of accounts per year --------------------------- */
    var chosen = resolveRevisions(accounts, issues);

    if (chosen.length === 0) {
      /* No chart is possible, but the events and the problems still are. */
      return assemble(data, yearsFromEvents(events), events, [], counts, issues, now,
        'There are no readable accounts in this data, so there is nothing to chart. ' +
        'The filings listed below are everything this data does contain.');
    }

    /* --- does a unit look wrong? -------------------------------- */
    checkUnits(chosen, issues);

    /* --- build the run of years, with gaps ---------------------- */
    var years = buildYears(chosen, events, issues);

    /* --- year-on-year change, never across a gap ---------------- */
    addGrowth(years);

    /* --- loans that do not line up ------------------------------ */
    checkLoans(events, issues);

    /* --- who holds the shares ----------------------------------- */
    checkShareholders(deduped, issues);

    /* --- accounts filed later than this company's own habit ----- */
    checkTimeliness(chosen, issues);

    /* --- financial years that have ended but are not here ------- */
    checkRecentYears(chosen, now, issues);

    /* --- companion filings that are simply absent --------------- */
    checkCompanionFilings(chosen, deduped, issues);

    if (unusableAccounts.length > 0) {
      issues.push(issue('flagged',
        plural(unusableAccounts.length, 'One set of accounts', unusableAccounts.length + ' sets of accounts') +
        ' could not be put on the chart',
        'Something needed to place these figures - the financial year, the unit, or a figure itself - ' +
        'is missing or unreadable, so they are left off the chart rather than guessed at. ' +
        'They are listed here so they are not lost.',
        unusableAccounts.map(function (f) {
          return { term: f.id + ' (' + f.form + ')', value: f.problems.join('; ') };
        })));
    }

    counts.accountYears = chosen.length;
    chosen.forEach(function (c) { counts.superseded += c.superseded.length; });

    return assemble(data, years, events, chosen, counts, issues, now, null);
  }

  /* ------------------------------------------------------------- */

  function collectReadProblems(filings, issues) {
    var withProblems = filings.filter(function (f) { return f.problems.length > 0; });
    if (withProblems.length === 0) return;

    issues.push(issue('flagged',
      plural(withProblems.length, 'One filing', withProblems.length + ' filings') +
      ' had something that could not be read',
      'These filings are kept and shown. Where a figure could not be read it is left out of ' +
      'the chart rather than replaced with a guess.',
      withProblems.map(function (f) {
        return { term: f.id + ' (' + f.form + ')', value: f.problems.join('; ') };
      })));
  }

  function removeExactDuplicates(filings, issues) {
    var seen = {};
    var kept = [];
    var dupes = [];

    filings.forEach(function (f) {
      var key = canonicalText(f);
      if (Object.prototype.hasOwnProperty.call(seen, key)) {
        seen[key].copies++;
        dupes.push(f);
      } else {
        seen[key] = { filing: f, copies: 1 };
        kept.push(f);
      }
    });

    if (dupes.length > 0) {
      issues.push(issue('changed',
        plural(dupes.length, 'One filing appears twice', dupes.length + ' filings appear more than once') +
        ' and is counted once',
        'These records carry the same id, the same form and the same figures, so they are the ' +
        'same filing entered more than once. The date is compared after it has been read, so ' +
        'the same date written two different ways still matches. Each is counted once.',
        dupes.map(function (f) {
          var how = f.filedRaw && f.filedISO && f.filedRaw !== f.filedISO
            ? 'the copies give the date as "' + f.filedRaw + '" and "' + f.filedISO + '"'
            : 'identical in every field';
          return {
            term: f.id + ' (' + f.form +
              (f.fyLabel ? ', ' + f.fyLabel : '') + ')',
            value: how
          };
        })));
    }

    return kept;
  }

  function checkRepeatedIds(filings, issues) {
    var byId = {};
    filings.forEach(function (f) {
      (byId[f.id] = byId[f.id] || []).push(f);
    });

    var repeated = Object.keys(byId).filter(function (id) { return byId[id].length > 1; });
    if (repeated.length === 0) return;

    issues.push(issue('noted',
      'The same id is used by more than one filing',
      'These are not duplicates - their contents differ - so all of them are kept. ' +
      'It does mean an id does not identify a filing on its own in this data.',
      repeated.map(function (id) {
        return {
          term: id,
          value: byId[id].map(function (f) {
            return f.form + ' filed ' + (f.filedISO || 'on an unreadable date');
          }).join('; ')
        };
      })));
  }

  function checkDateFormats(filings, issues) {
    var formats = {};
    filings.forEach(function (f) {
      if (f.dateFormat) formats[f.dateFormat] = (formats[f.dateFormat] || 0) + 1;
    });

    var names = Object.keys(formats);
    if (names.length > 1) {
      issues.push(issue('changed',
        'Dates are written in more than one format',
        'Both are read and converted to one format before anything is sorted or compared. ' +
        'A date with slashes is read day first, as DD/MM/YYYY.',
        names.map(function (n) {
          return { term: n, value: formats[n] + ' ' + plural(formats[n], 'filing', 'filings') };
        })));
    }

    var ambiguous = filings.filter(function (f) { return f.dateAmbiguous; });
    if (ambiguous.length > 0) {
      issues.push(issue('flagged',
        plural(ambiguous.length, 'One date', ambiguous.length + ' dates') +
        ' could be read two ways',
        'The day is 12 or less, so DD/MM/YYYY and MM/DD/YYYY would both give a real date. ' +
        'It is read day first, which is our assumption, not something the data states.',
        ambiguous.map(function (f) {
          return {
            term: f.id + ' (' + f.form + ')',
            value: 'filed "' + f.filedRaw + '", read as ' + f.filedISO
          };
        })));
    }
  }

  /* One set of accounts per financial year. A later filing marked as a
     revision wins, and the earlier one is still shown. */
  function resolveRevisions(accounts, issues) {
    var byYear = {};
    accounts.forEach(function (f) {
      (byYear[f.fyStartYear] = byYear[f.fyStartYear] || []).push(f);
    });

    var chosen = [];
    var revisions = [];
    var unresolved = [];

    Object.keys(byYear).forEach(function (yearKey) {
      var group = byYear[yearKey].slice().sort(function (a, b) {
        return a.filedISO < b.filedISO ? -1 : a.filedISO > b.filedISO ? 1 : 0;
      });

      if (group.length === 1) {
        chosen.push(makeYearRecord(group[0], null));
        return;
      }

      var marked = group.filter(function (f) { return /revis/i.test(f.note || ''); });

      if (marked.length > 0) {
        var winner = marked[marked.length - 1];
        var others = group.filter(function (f) { return f !== winner; });
        chosen.push(makeYearRecord(winner, others));
        revisions.push({ winner: winner, others: others });
      } else {
        var latest = group[group.length - 1];
        var rest = group.filter(function (f) { return f !== latest; });
        chosen.push(makeYearRecord(latest, rest));
        unresolved.push({ winner: latest, others: rest });
      }
    });

    chosen.sort(function (a, b) { return a.startYear - b.startYear; });

    revisions.forEach(function (r) {
      var facts = [];
      r.others.forEach(function (o) {
        facts.push({ term: 'Originally filed ' + o.filedISO + ' (' + o.id + ')',
          value: asFiledText(o) });
      });
      facts.push({ term: 'Revised filing ' + r.winner.filedISO + ' (' + r.winner.id + ')',
        value: asFiledText(r.winner) });

      issues.push(issue('changed',
        'Accounts for ' + r.winner.fyLabel + ' were filed twice, and the revised set is used',
        'The later filing is marked as a revision, so its figures are the ones on the chart ' +
        'and in the story. The first set is kept here so the change is visible.',
        facts, true));
    });

    unresolved.forEach(function (r) {
      var facts = r.others.concat([r.winner]).map(function (f) {
        return { term: f.id + ', filed ' + f.filedISO, value: asFiledText(f) };
      });
      issues.push(issue('flagged',
        'Accounts for ' + r.winner.fyLabel + ' were filed more than once with different figures',
        'None of them is marked as a revision, so this data does not say which set stands. ' +
        'The chart shows the one filed last, because that is the only ordering the data gives, ' +
        'but treat this year as unsettled.',
        facts));
    });

    return chosen;
  }

  /* The figures exactly as the filing writes them, with the converted
     amount beside them, so the reader can see both. */
  function asFiledText(f) {
    return 'revenue ' + f.revenue + ' ' + f.unit + ' (' + formatMoney(toPaise(f.revenue, f.unit)) +
      '), profit ' + f.profit + ' ' + f.unit + ' (' + formatMoney(toPaise(f.profit, f.unit)) + ')';
  }

  function makeYearRecord(filing, superseded) {
    return {
      startYear: filing.fyStartYear,
      label: filing.fyLabel,
      filing: filing,
      superseded: superseded || [],
      filedUnit: filing.unit,
      filedRevenue: filing.revenue,
      filedProfit: filing.profit,
      filedRevenuePaise: toPaise(filing.revenue, filing.unit),
      filedProfitPaise: toPaise(filing.profit, filing.unit),
      revenuePaise: toPaise(filing.revenue, filing.unit),
      profitPaise: toPaise(filing.profit, filing.unit),
      assumption: null,
      warning: null
    };
  }

  /* ------------------------------------------------------------- */
  /* The unit check                                                 */
  /*                                                                */
  /* Revenue is the test. A year whose revenue sits ODD_RATIO times */
  /* or more away from the years either side of it gets looked at.  */
  /* We then ask whether reading the unit differently would explain */
  /* it. If it would, we use that reading - for revenue and profit  */
  /* together, since the unit belongs to the filing - and say so.   */
  /* If it would not, the filed figure stands, with a warning.      */
  /* A year without a neighbour on both sides is not judged at all. */
  /* ------------------------------------------------------------- */

  function checkUnits(chosen, issues) {
    if (chosen.length < 2) {
      if (chosen.length === 1) {
        issues.push(issue('noted',
          'There is only one year of accounts, so the unit could not be checked',
          'The check for a wrong unit works by comparing a year with the years around it. ' +
          'With a single year there is nothing to compare against, so the figures are shown ' +
          'exactly as filed.',
          [{ term: chosen[0].label, value: 'shown as filed, in ' + chosen[0].filedUnit }]));
      }
      return;
    }

    /* A year is only judged when it has a year on BOTH sides, and those
       two agree with each other. One neighbour is not enough: the first
       and last years of a file each have only one, and if that single
       neighbour is itself the odd one out, comparing against it would
       condemn a perfectly good year. Where the comparison cannot be
       made, the figure stands as filed and the page says so. */

    /* Settle the corrections first. Correcting one year changes what
       its neighbours are measured against, so this repeats until a
       round makes no change. Only then is anything reported as odd or
       as unmeasurable, so no message describes a state we have since
       moved on from. */
    var rounds = 0;
    var changedSomething = true;
    while (changedSomething && rounds < chosen.length) {
      changedSomething = false;
      rounds++;

      chosen.forEach(function (year, i) {
        if (year.assumption) return;

        var view = judge(chosen, i);
        if (!view.checkable || view.gap < ODD_RATIO) return;

        var best = bestExplainingUnit(year, view.reference);
        if (!best) return;

        year.revenuePaise = best.revenuePaise;
        year.profitPaise = toPaise(year.filedProfit, best.unit);
        year.assumption = {
          filedUnit: year.filedUnit,
          assumedUnit: best.unit,
          times: roughTimes(view.gap),
          direction: biggerOrSmaller(year.filedRevenuePaise, view.reference)
        };
        changedSomething = true;

        issues.push(issue('changed',
          'The unit on the ' + year.label + ' accounts looks wrong, and the chart shows our corrected figure',
          'The filing says revenue was ' + year.filedRevenue + ' ' + year.filedUnit +
          ', which comes to ' + formatMoney(year.filedRevenuePaise) + '. That is ' +
          roughTimes(view.gap) + ' ' + biggerOrSmaller(year.filedRevenuePaise, view.reference) +
          ' than the years on either side of it. Read the same number as ' + best.unit +
          ' and it becomes ' + formatMoney(year.revenuePaise) + ', which sits ' +
          (sitsBetween(year.revenuePaise, view.before, view.after) ? 'between those two years' :
            'close to those two years') +
          '. A filing that says ' + year.filedUnit + ' where ' + best.unit +
          ' were meant would explain the difference, so that is what the chart shows. ' +
          'The unit belongs to the whole filing, so profit is read the same way. ' +
          'This is our best reading of it and our assumption, not something the filing says. ' +
          'Other explanations are possible, and this page cannot rule them out, so check this ' +
          'year against the original document before relying on the figure. The filed figures ' +
          'are below, and the chart marks this year with a hollow diamond.',
          [
            { term: 'Filed', value: year.filedRevenue + ' ' + year.filedUnit + ' revenue, ' +
                year.filedProfit + ' ' + year.filedUnit + ' profit ' +
                '(' + formatMoney(year.filedRevenuePaise) + ' and ' + formatMoney(year.filedProfitPaise) + ')' },
            { term: 'Read as', value: year.filedRevenue + ' ' + best.unit + ' revenue, ' +
                year.filedProfit + ' ' + best.unit + ' profit ' +
                '(' + formatMoney(year.revenuePaise) + ' and ' + formatMoney(year.profitPaise) + ')' },
            { term: 'Compared with', value: view.text }
          ], true));
      });
    }

    /* Now report what is still out of line, and what could not be judged. */
    var uncheckable = [];

    chosen.forEach(function (year, i) {
      if (year.assumption) return;

      var view = judge(chosen, i);

      if (!view.checkable) {
        uncheckable.push({ year: year, why: view.why });
        return;
      }
      if (view.gap < ODD_RATIO) return;

      year.warning = {
        times: roughTimes(view.gap),
        direction: biggerOrSmaller(year.filedRevenuePaise, view.reference)
      };

      issues.push(issue('flagged',
        'Revenue for ' + year.label + ' is far out of line with the years around it, and is shown as filed',
        'The filing says revenue was ' + year.filedRevenue + ' ' + year.filedUnit +
        ', which comes to ' + formatMoney(year.filedRevenuePaise) + '. That is ' +
        roughTimes(view.gap) + ' ' + biggerOrSmaller(year.filedRevenuePaise, view.reference) +
        ' than the years on either side of it. Reading the number as rupees, lakhs or crores ' +
        'instead does not bring it near them, so no unit explains it and nothing has been ' +
        'changed: the chart shows the figure exactly as filed. It could be a real jump in the ' +
        'business, or something wrong in the data - this page cannot tell the two apart.',
        [
          { term: 'Filed for ' + year.label, value: year.filedRevenue + ' ' + year.filedUnit +
              ' (' + formatMoney(year.filedRevenuePaise) + ')' },
          { term: 'Compared with', value: view.text }
        ]));
    });

    if (uncheckable.length > 0) {
      issues.push(issue('noted',
        'The unit could not be checked for ' +
        listWords(uncheckable.map(function (u) { return u.year.label; })),
        'The check for a wrong unit compares a year with the year on each side of it, so it ' +
        'needs both. Where it cannot be run the figures are shown exactly as filed, and a wrong ' +
        'unit in one of these years would not be caught. Nothing has been changed.',
        uncheckable.map(function (u) {
          return { term: u.year.label, value: 'shown as filed, in ' + u.year.filedUnit +
            ', because ' + u.why };
        })));
    }
  }

  /* How a year looks against the years either side of it, right now.
     Returns either { checkable: false, why } or { checkable: true,
     reference, gap, text }. */
  function judge(chosen, i) {
    if (i === 0 || i === chosen.length - 1) {
      return {
        checkable: false,
        why: 'it is at ' + (i === 0 ? 'the start' : 'the end') +
             ' of the run, so there is only one year beside it'
      };
    }

    var before = chosen[i - 1], after = chosen[i + 1];

    /* If the two neighbours do not agree with each other, the middle
       ground between them means nothing. */
    if (apartness(before.revenuePaise, after.revenuePaise) >= ODD_RATIO) {
      return {
        checkable: false,
        why: 'the years either side of it, ' + before.label + ' and ' + after.label +
             ', are themselves far apart, so there is nothing steady to compare against'
      };
    }

    var reference = median([before.revenuePaise, after.revenuePaise]);
    var gap = apartness(chosen[i].filedRevenuePaise, reference);

    return {
      checkable: true,
      reference: reference,
      before: before.revenuePaise,
      after: after.revenuePaise,
      gap: gap === null ? 0 : gap,
      text: neighbourText(before, after)
    };
  }

  function sitsBetween(value, a, b) {
    return value >= Math.min(a, b) && value <= Math.max(a, b);
  }

  function neighbourText(before, after) {
    return [before, after].map(function (y) {
      return y.label + ' at ' + formatMoney(y.revenuePaise) +
        (y.assumption ? ' (itself our corrected figure)' : '');
    }).join(' and ');
  }

  /* The unit that, read in place of the filed one, brings the year
     closest to its neighbours - if any gets close enough to count. */
  function bestExplainingUnit(year, reference) {
    var best = null;
    UNIT_NAMES.forEach(function (unit) {
      if (unit === year.filedUnit) return;
      var candidate = toPaise(year.filedRevenue, unit);
      var after = apartness(candidate, reference);
      if (after !== null && after < EXPLAINED_RATIO && (best === null || after < best.after)) {
        best = { unit: unit, after: after, revenuePaise: candidate };
      }
    });
    return best;
  }

  /* ------------------------------------------------------------- */
  /* Years and gaps                                                 */
  /* ------------------------------------------------------------- */

  /* Events, in date order, filed under the financial year they fall in. */
  function groupEventsByYear(events) {
    var byYear = {};
    events.slice().sort(function (a, b) {
      var ai = a.filedISO || '9999-99-99';
      var bi = b.filedISO || '9999-99-99';
      return ai < bi ? -1 : ai > bi ? 1 : (a.id < b.id ? -1 : 1);
    }).forEach(function (f) {
      var y = f.filedISO ? Load.fyStartYearOf(f.filedISO) : null;
      var key = y === null ? 'unknown' : y;
      (byYear[key] = byYear[key] || []).push({
        filing: f,
        date: f.filedISO,
        form: f.form,
        details: eventDetails(f)
      });
    });
    return byYear;
  }

  /* When there are no usable accounts at all, the story is just the events. */
  function yearsFromEvents(events) {
    var byYear = groupEventsByYear(events);
    return Object.keys(byYear).sort(function (a, b) {
      if (a === 'unknown') return 1;
      if (b === 'unknown') return -1;
      return a - b;
    }).map(function (key) {
      return {
        startYear: key === 'unknown' ? null : +key,
        label: key === 'unknown' ? 'Date unreadable' : Load.fyLabel(+key),
        accounts: null,
        hasAccounts: false,
        inAccountsRange: false,
        isGap: false,
        growth: null,
        events: byYear[key]
      };
    });
  }

  function buildYears(chosen, events, issues) {
    var firstAccounts = chosen[0].startYear;
    var lastAccounts = chosen[chosen.length - 1].startYear;

    var lo = firstAccounts, hi = lastAccounts;
    events.forEach(function (f) {
      if (!f.filedISO) return;
      var y = Load.fyStartYearOf(f.filedISO);
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    });

    var byYear = {};
    chosen.forEach(function (c) { byYear[c.startYear] = c; });

    var eventsByYear = groupEventsByYear(events);

    var years = [];
    for (var y = lo; y <= hi; y++) {
      var accounts = byYear[y] || null;
      years.push({
        startYear: y,
        label: Load.fyLabel(y),
        accounts: accounts,
        hasAccounts: accounts !== null,
        inAccountsRange: y >= firstAccounts && y <= lastAccounts,
        isGap: accounts === null && y >= firstAccounts && y <= lastAccounts,
        growth: null,
        events: eventsByYear[y] || []
      });
    }

    var gaps = years.filter(function (y) { return y.isGap; });
    if (gaps.length > 0) {
      issues.push(issue('noted',
        plural(gaps.length, 'One financial year', gaps.length + ' financial years') +
        ' in the middle of the run ' + plural(gaps.length, 'has', 'have') + ' no accounts in this data',
        'The chart leaves a gap for ' + plural(gaps.length, 'this year', 'these years') +
        ' and the line stops on either side of it rather than running through. ' +
        'No year-on-year change is worked out across a gap, because there is nothing to compare. ' +
        'This says only that the accounts are not in this data.',
        gaps.map(function (g) {
          return { term: g.label, value: 'no accounts in this data' };
        })));
    }

    var orphaned = eventsByYear.unknown;
    if (orphaned && orphaned.length > 0) {
      years.push({
        startYear: null,
        label: 'Date unreadable',
        accounts: null,
        hasAccounts: false,
        inAccountsRange: false,
        isGap: false,
        growth: null,
        events: orphaned
      });
    }

    return years;
  }

  /* Year-on-year change, only between two years that sit next to each
     other and both have accounts. Never across a gap. */
  function addGrowth(years) {
    for (var i = 1; i < years.length; i++) {
      var here = years[i], before = years[i - 1];
      if (!here.hasAccounts || !before.hasAccounts) continue;
      if (here.startYear === null || before.startYear === null) continue;
      if (here.startYear !== before.startYear + 1) continue;

      var a = before.accounts.revenuePaise;
      var b = here.accounts.revenuePaise;
      here.growth = {
        comparedWith: before.label,
        revenueFrom: a,
        revenueTo: b,
        revenuePercent: a === 0 ? null : ((b - a) / Math.abs(a)) * 100,
        profitFrom: before.accounts.profitPaise,
        profitTo: here.accounts.profitPaise
      };
    }
  }

  /* ------------------------------------------------------------- */
  /* Loans                                                          */
  /* ------------------------------------------------------------- */

  function checkLoans(events, issues) {
    var registered = [], repaid = [];

    events.forEach(function (f) {
      if (!/loan|charge|borrow/i.test(f.form)) return;
      if (/repaid|repay|satisf|closed|released/i.test(f.form)) repaid.push(f);
      else if (/register|creat|taken/i.test(f.form)) registered.push(f);
    });

    repaid.forEach(function (rep) {
      var match = null;
      for (var i = 0; i < registered.length; i++) {
        var reg = registered[i];
        if (sameLoan(reg, rep)) { match = reg; break; }
      }
      if (!match || !match.filedISO || !rep.filedISO) return;
      if (rep.filedISO >= match.filedISO) return;

      rep.loanStatusUnclear = true;
      match.loanStatusUnclear = true;

      issues.push(issue('flagged',
        'A loan is recorded as repaid before it was registered, so its status is unclear',
        'The repayment is filed ' + Math.abs(Load.daysBetween(rep.filedISO, match.filedISO)) +
        ' days before the registration of the same loan. One of the two dates is probably wrong, ' +
        'but this data does not say which, so this page does not say whether the loan is ' +
        'outstanding or settled. Both filings are shown in the story at the dates they carry.',
        [
          { term: 'Repaid (' + rep.id + ')', value: 'filed ' + rep.filedISO },
          { term: 'Registered (' + match.id + ')', value: 'filed ' + match.filedISO },
          { term: 'Status', value: 'unclear from this data' }
        ]));
    });
  }

  function sameLoan(a, b) {
    var la = a.raw.lender === undefined ? null : a.raw.lender;
    var lb = b.raw.lender === undefined ? null : b.raw.lender;
    var aa = loanAmount(a), ab = loanAmount(b);
    if (la !== null && lb !== null && String(la) !== String(lb)) return false;
    if (aa !== null && ab !== null && aa !== ab) return false;
    return la !== null || aa !== null;
  }

  function loanAmount(f) {
    var v = f.raw.amount_inr !== undefined ? f.raw.amount_inr : f.raw.amount;
    return typeof v === 'number' && isFinite(v) ? v : null;
  }

  /* ------------------------------------------------------------- */
  /* Shareholders                                                   */
  /* ------------------------------------------------------------- */

  function checkShareholders(filings, issues) {
    var counts = filings.filter(function (f) {
      return typeof f.raw.shareholders === 'number' && isFinite(f.raw.shareholders) && f.filedISO;
    }).sort(function (a, b) { return a.filedISO < b.filedISO ? -1 : 1; });

    if (counts.length < 2) return;

    var first = counts[0], last = counts[counts.length - 1];
    if (first.raw.shareholders === last.raw.shareholders) return;

    /* Filings about shares, filed between the two counts. */
    var between = filings.filter(function (f) {
      return f.filedISO &&
        /allot|share|capital/i.test(f.form) &&
        f.filedISO > first.filedISO && f.filedISO < last.filedISO;
    });

    var facts = [
      { term: first.raw.shareholders + ' shareholders', value: 'reported ' + first.filedISO +
          (first.fyLabel ? ', for ' + first.fyLabel : '') },
      { term: last.raw.shareholders + ' shareholders', value: 'reported ' + last.filedISO +
          (last.fyLabel ? ', for ' + last.fyLabel : '') }
    ];

    between.forEach(function (f) {
      var bits = eventDetails(f).map(function (d) { return d.term + ': ' + d.value; });
      facts.push({ term: f.form + ' (' + f.id + ')', value: 'filed ' + f.filedISO +
        (bits.length ? ' - ' + bits.join(', ') : '') });
    });

    issues.push(issue('noted',
      'The number of shareholders changes from ' + first.raw.shareholders +
      ' to ' + last.raw.shareholders + ', with no filing here that records the change',
      'Nothing was changed. The counts come from the annual returns' +
      (between.length
        ? ', and the share filing' + (between.length === 1 ? '' : 's') +
          ' below sat between them. This data does not say whether the two are connected, ' +
          'and this page does not assume they are.'
        : '. This data does not record how or when the change happened.'),
      facts));
  }

  /* ------------------------------------------------------------- */
  /* Filing habits                                                  */
  /* ------------------------------------------------------------- */

  function checkTimeliness(chosen, issues) {
    /* Measured from the end of the financial year, 31 March, to the
       earliest filing for that year - so a later revision does not
       make a year look late. */
    var lags = chosen.map(function (year) {
      var all = [year.filing].concat(year.superseded)
        .filter(function (f) { return f.filedISO; })
        .sort(function (a, b) { return a.filedISO < b.filedISO ? -1 : 1; });
      if (all.length === 0) return null;
      var yearEnd = (year.startYear + 1) + '-03-31';
      return { year: year, days: Load.daysBetween(yearEnd, all[0].filedISO), filedISO: all[0].filedISO };
    }).filter(Boolean);

    if (lags.length < 3) return;

    var usual = median(lags.map(function (l) { return l.days; }));
    var late = lags.filter(function (l) { return l.days > usual + LATE_DAYS; });
    if (late.length === 0) return;

    issues.push(issue('noted',
      plural(late.length, 'One year of accounts was', late.length + ' years of accounts were') +
      ' filed later than this company\'s usual pattern',
      'Nothing was changed, and this is not a judgement about compliance - due dates are not in ' +
      'this data. It is only that this company normally files about ' + Math.round(usual) +
      ' days after a financial year ends, and ' + plural(late.length, 'this year', 'these years') +
      ' sat outside that by more than ' + LATE_DAYS + ' days.',
      late.map(function (l) {
        return { term: l.year.label, value: 'filed ' + l.filedISO + ', ' + l.days +
          ' days after the year ended (usual here: about ' + Math.round(usual) + ')' };
      })));
  }

  /* The financial year a date sits in. April starts a new one. */
  function currentFYStart(now) {
    return now.getUTCMonth() + 1 >= 4 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  }

  /* Financial years that have ended since the last accounts in the file.
     The year now running is left out: it is not over yet. */
  function absentRecentYears(chosen, now) {
    if (chosen.length === 0) return [];
    var lastAccounts = chosen[chosen.length - 1].startYear;
    var out = [];
    for (var y = lastAccounts + 1; y < currentFYStart(now); y++) out.push(Load.fyLabel(y));
    return out;
  }

  /* Financial years that have finished but have no accounts here. */
  function checkRecentYears(chosen, now, issues) {
    var lastAccounts = chosen[chosen.length - 1].startYear;
    var absent = absentRecentYears(chosen, now);
    if (absent.length === 0) return;

    issues.push(issue('noted',
      'Accounts for ' + listWords(absent) + ' are not in this data',
      'The most recent accounts here are for ' + Load.fyLabel(lastAccounts) + '. ' +
      plural(absent.length, 'A later financial year has', 'Later financial years have') +
      ' since ended without accounts appearing in this file. That is a statement about this ' +
      'data and nothing more: this page cannot tell whether those accounts were filed, because ' +
      'what was filed and what is in this file are two different things.',
      absent.map(function (label) {
        return { term: label, value: 'not in this data' };
      })));
  }

  /* Other filings that normally accompany accounts and are absent here. */
  function checkCompanionFilings(chosen, filings, issues) {
    var returnsByYear = {};
    filings.forEach(function (f) {
      if (/return/i.test(f.form) && f.fyStartYear !== null) returnsByYear[f.fyStartYear] = f;
    });

    if (Object.keys(returnsByYear).length === 0) return;

    var missing = chosen.filter(function (c) {
      return !returnsByYear[c.startYear];
    }).map(function (c) { return c.label; });

    if (missing.length === 0) return;

    issues.push(issue('noted',
      'Some years have accounts here but no annual return',
      'Nothing was changed. Annual returns appear for some years and not others, so the set of ' +
      'filings in this data is incomplete. As above, this says what is in the file, not what ' +
      'was or was not filed.',
      [
        { term: 'Years with accounts and a return', value: listWords(chosen.filter(function (c) {
            return returnsByYear[c.startYear];
          }).map(function (c) { return c.label; })) || 'none' },
        { term: 'Years with accounts but no return here', value: listWords(missing) }
      ]));
  }

  /* ------------------------------------------------------------- */
  /* Putting it together                                            */
  /* ------------------------------------------------------------- */

  /* Why the number of records in the file and the number of filings on
     the page are not the same. Empty when they are. */
  function buildCountsNote(counts) {
    if (counts.records === counts.filings && counts.superseded === 0) return '';

    var parts = ['This file has ' + counts.records + ' ' +
      plural(counts.records, 'record', 'records') + '.'];

    if (counts.unreadable > 0) {
      parts.push(plural(counts.unreadable,
        'One is not a filing record',
        counts.unreadable + ' are not filing records') + ' and could not be read.');
    }
    if (counts.duplicates > 0) {
      parts.push(plural(counts.duplicates, 'One is an exact duplicate of another',
        counts.duplicates + ' are exact duplicates of others') + ', counted once here.');
    }
    if (counts.superseded > 0) {
      parts.push(plural(counts.superseded, 'One is an earlier version of accounts',
        counts.superseded + ' are earlier versions of accounts') +
        ' that were filed again, so ' + plural(counts.superseded, 'it adds', 'they add') +
        ' no year of ' + plural(counts.superseded, 'its', 'their') + ' own.');
    }

    return parts.join(' ');
  }

  function assemble(data, years, events, chosen, counts, issues, now, noChartMessage) {
    var chartYears = years.filter(function (y) { return y.inAccountsRange; });

    return {
      ok: true,
      fatal: null,
      company: data.company,
      companyGiven: data.companyGiven,
      source: data.source,
      fileNote: data.fileNote,
      loadNotes: data.notes,
      counts: counts,
      countsNote: buildCountsNote(counts),
      /* Distinct filings, counted as filings. */
      filingCount: counts.filings,
      years: years,
      chartYears: chartYears,
      accountYears: chosen,
      events: events,
      absentRecentYears: absentRecentYears(chosen, now),
      issues: orderIssues(issues),
      summary: noChartMessage || buildSummary(chosen, years, now),
      noChart: chartYears.length === 0
    };
  }

  /* Figure changes first, then the rest of each group in the order found. */
  function orderIssues(issues) {
    var rank = { changed: 0, flagged: 1, noted: 2 };
    return issues.slice().sort(function (a, b) {
      if (rank[a.severity] !== rank[b.severity]) return rank[a.severity] - rank[b.severity];
      return (a.changesFigure ? 0 : 1) - (b.changesFigure ? 0 : 1);
    });
  }

  /* One or two lines, in words a business owner would use. */
  function buildSummary(chosen, years, now) {
    if (chosen.length === 0) return '';

    var first = chosen[0], last = chosen[chosen.length - 1];
    var lines = [];

    /* Short sentences, one idea each. This is read on a phone, and a
       long sentence full of figures is where a reader gives up.
       The filing count and the span of years are in the line under the
       company name already, so they are not repeated here. */

    if (chosen.length === 1) {
      lines.push('The only year of accounts in this data is ' + first.label + '.');
      lines.push('Revenue was ' + formatMoney(first.revenuePaise) + ', with ' +
        formatProfit(first.profitPaise) + '.');
    } else {
      var verb = last.revenuePaise > first.revenuePaise ? 'grew from'
        : last.revenuePaise < first.revenuePaise ? 'fell from'
        : 'was unchanged at';
      lines.push('Revenue ' + verb + ' ' + formatMoney(first.revenuePaise) + ' in ' + first.label +
        ' to ' + formatMoney(last.revenuePaise) + ' in ' + last.label + '.');
      lines.push('The latest year, ' + last.label + ', ended with ' +
        formatProfit(last.profitPaise) + '.');
    }

    var losses = chosen.filter(function (c) { return c.profitPaise < 0; });
    if (chosen.length > 1) {
      if (losses.length === 0) {
        lines.push('Every year here shows a profit.');
      } else if (losses.length === chosen.length) {
        lines.push('Every year here shows a loss.');
      } else {
        lines.push('There ' + plural(losses.length, 'was a loss in', 'were losses in') + ' ' +
          listWords(losses.map(function (c) { return c.label; })) + '.');
      }
    }

    var absent = [];
    years.forEach(function (y) { if (y.isGap) absent.push(y.label); });
    absent = absent.concat(absentRecentYears(chosen, now));

    if (absent.length > 0) {
      lines.push('Accounts for ' + listWords(absent) + ' ' +
        plural(absent.length, 'is', 'are') + ' not in this data.');
      lines.push(plural(absent.length, 'That year is', 'Those years are') + ' left as ' +
        plural(absent.length, 'a gap', 'gaps') + '.');
    }

    return lines.join(' ');
  }

  /* ------------------------------------------------------------- */

  return {
    analyse: analyse,
    toPaise: toPaise,
    formatMoney: formatMoney,
    formatShort: formatShort,
    formatCompact: formatCompact,
    formatExact: formatExact,
    formatProfit: formatProfit,
    groupIndian: groupIndian,
    median: median,
    apartness: apartness,
    listWords: listWords,
    currentFYStart: currentFYStart,
    absentRecentYears: absentRecentYears,
    ODD_RATIO: ODD_RATIO,
    EXPLAINED_RATIO: EXPLAINED_RATIO
  };
}());
