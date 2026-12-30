/* ---------------------------------------------------------------
   load.js - getting data in, and checking it.

   Nothing here works out what the numbers mean. This file only:
     - fetches / reads / parses JSON
     - checks the shape is usable
     - turns dates, financial years and units into a known form
     - records anything it could not understand

   It never drops a filing. A filing it cannot fully read is kept,
   with the trouble written down in filing.problems, so calc.js and
   render.js can show it to the reader.
   --------------------------------------------------------------- */

var Load = (function () {
  'use strict';

  /* Unit names we accept, in any case, singular or plural. */
  var UNIT_ALIASES = {
    rupee: 'rupees', rupees: 'rupees', inr: 'rupees', rs: 'rupees', r: 'rupees',
    lakh: 'lakhs', lakhs: 'lakhs', lac: 'lakhs', lacs: 'lakhs', lakhrupees: 'lakhs',
    crore: 'crores', crores: 'crores', cr: 'crores', crorerupees: 'crores'
  };

  var DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  function isLeap(y) {
    return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  }

  function daysInMonth(y, m) {
    return m === 2 && isLeap(y) ? 29 : DAYS_IN_MONTH[m - 1];
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  /* -------------------------------------------------------------
     Dates. We accept YYYY-MM-DD and DD/MM/YYYY.

     DD/MM/YYYY is ambiguous when the day is 12 or less, because it
     could be read as MM/DD/YYYY. We follow the stated rule and read
     it as day-first, but we flag it so the page can say so.
     ------------------------------------------------------------- */
  function parseDate(value) {
    if (typeof value !== 'string' || value.trim() === '') {
      return { ok: false, reason: 'the filing date is missing' };
    }

    var s = value.trim();
    var y, m, d, ambiguous = false;

    var iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    var dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);

    if (iso) {
      y = +iso[1]; m = +iso[2]; d = +iso[3];
    } else if (dmy) {
      d = +dmy[1]; m = +dmy[2]; y = +dmy[3];
      ambiguous = d <= 12 && d !== m;
    } else {
      return { ok: false, reason: 'the filing date "' + s + '" is not a date we recognise' };
    }

    if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) {
      return { ok: false, reason: 'the filing date "' + s + '" is not a real calendar date' };
    }

    return {
      ok: true,
      iso: y + '-' + pad2(m) + '-' + pad2(d),
      year: y,
      month: m,
      day: d,
      ambiguous: ambiguous,
      raw: s
    };
  }

  /* Days between two ISO dates, treating both as UTC midnight. */
  function daysBetween(isoA, isoB) {
    var a = Date.parse(isoA + 'T00:00:00Z');
    var b = Date.parse(isoB + 'T00:00:00Z');
    return Math.round((b - a) / 86400000);
  }

  /* -------------------------------------------------------------
     Financial years. "2016-17" or "2016-2017".
     We keep the start year as the sort key: an Indian financial
     year runs 1 April to 31 March, so FY 2016-17 starts in 2016.
     ------------------------------------------------------------- */
  function parseFinancialYear(value) {
    if (value === null || value === undefined || value === '') {
      return { ok: false, absent: true };
    }
    if (typeof value !== 'string') {
      return { ok: false, reason: 'the financial year is not written as text' };
    }

    var m = /^(\d{4})\s*[-\/]\s*(\d{2}|\d{4})$/.exec(value.trim());
    if (!m) {
      return { ok: false, reason: 'the financial year "' + value + '" is not in a form we recognise' };
    }

    var start = +m[1];
    var endGiven = +m[2];
    var endExpected = m[2].length === 2 ? (start + 1) % 100 : start + 1;

    if (endGiven !== endExpected) {
      return {
        ok: false,
        reason: 'the financial year "' + value + '" does not cover two consecutive years'
      };
    }

    return { ok: true, startYear: start, label: fyLabel(start) };
  }

  function fyLabel(startYear) {
    return startYear + '-' + pad2((startYear + 1) % 100);
  }

  /* The financial year a calendar date falls in. April starts a new one. */
  function fyStartYearOf(isoDate) {
    var y = +isoDate.slice(0, 4);
    var m = +isoDate.slice(5, 7);
    return m >= 4 ? y : y - 1;
  }

  function parseUnit(value) {
    if (value === null || value === undefined || value === '') {
      return { ok: false, absent: true };
    }
    if (typeof value !== 'string') {
      return { ok: false, reason: 'the unit is not written as text' };
    }
    var key = value.toLowerCase().replace(/[^a-z]/g, '');
    if (UNIT_ALIASES[key]) {
      return { ok: true, unit: UNIT_ALIASES[key], raw: value };
    }
    return { ok: false, reason: 'the unit "' + value + '" is not one we know' };
  }

  function parseAmount(value) {
    if (value === null || value === undefined || value === '') {
      return { ok: false, absent: true };
    }
    if (typeof value === 'number' && isFinite(value)) {
      return { ok: true, value: value };
    }
    /* A number written as text is still a number, but we say we read it that way. */
    if (typeof value === 'string' && value.trim() !== '' && isFinite(Number(value))) {
      return { ok: true, value: Number(value), wasText: true };
    }
    return { ok: false, reason: 'the figure "' + String(value) + '" is not a number' };
  }

  /* A filing that reports money for a financial year. */
  function isAccountsForm(form) {
    return /account/i.test(form);
  }

  /* -------------------------------------------------------------
     Reading one filing.
     ------------------------------------------------------------- */
  function readFiling(raw, index) {
    var problems = [];

    var id = raw && (typeof raw.id === 'string' || typeof raw.id === 'number')
      ? String(raw.id)
      : null;
    if (id === null) {
      problems.push('this filing has no id');
      id = '(filing ' + (index + 1) + ', no id)';
    }

    var form = raw && typeof raw.form === 'string' && raw.form.trim() !== ''
      ? raw.form.trim()
      : null;
    if (form === null) {
      problems.push('this filing does not say what form it is');
      form = 'Unnamed filing';
    }

    var date = parseDate(raw ? raw.filed : null);
    if (!date.ok) problems.push(date.reason);

    var fy = parseFinancialYear(raw ? raw.financial_year : null);
    if (!fy.ok && !fy.absent) problems.push(fy.reason);

    var filing = {
      index: index,
      raw: raw,
      id: id,
      form: form,
      isAccounts: isAccountsForm(form),
      filedISO: date.ok ? date.iso : null,
      filedRaw: raw && typeof raw.filed === 'string' ? raw.filed.trim() : null,
      dateAmbiguous: date.ok ? date.ambiguous : false,
      dateFormat: date.ok ? (/\//.test(date.raw) ? 'DD/MM/YYYY' : 'YYYY-MM-DD') : null,
      fyStartYear: fy.ok ? fy.startYear : null,
      fyLabel: fy.ok ? fy.label : null,
      unit: null,
      unitRaw: null,
      revenue: null,
      profit: null,
      note: raw && typeof raw.note === 'string' ? raw.note.trim() : null,
      problems: problems,
      usable: false
    };

    if (filing.isAccounts) {
      var unit = parseUnit(raw ? raw.unit : null);
      var revenue = parseAmount(raw ? raw.revenue : null);
      var profit = parseAmount(raw ? raw.profit : null);

      if (unit.ok) {
        filing.unit = unit.unit;
        filing.unitRaw = unit.raw;
      } else {
        problems.push(unit.absent ? 'the unit is missing, so the figures cannot be converted' : unit.reason);
      }

      if (revenue.ok) {
        filing.revenue = revenue.value;
        if (revenue.wasText) problems.push('revenue was written as text, read as a number');
      } else {
        problems.push(revenue.absent ? 'revenue is missing' : revenue.reason);
      }

      if (profit.ok) {
        filing.profit = profit.value;
        if (profit.wasText) problems.push('profit was written as text, read as a number');
      } else {
        problems.push(profit.absent ? 'profit is missing' : profit.reason);
      }

      if (fy.absent) problems.push('these accounts do not say which financial year they cover');

      filing.usable = unit.ok && revenue.ok && profit.ok && fy.ok && date.ok;
    } else {
      filing.usable = date.ok;
    }

    return filing;
  }

  /* -------------------------------------------------------------
     Reading the whole file.

     Returns { ok, fatal, company, companyGiven, filings, notes }.
     ok === false means there is nothing to draw; fatal says why,
     in words meant for the reader.
     ------------------------------------------------------------- */
  function readData(raw, sourceLabel) {
    var notes = [];

    if (raw === null || raw === undefined) {
      return fatal('This file is empty. There is nothing to read.');
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      if (Array.isArray(raw)) {
        /* A bare array of filings is a reasonable thing to paste, so accept it. */
        notes.push('The file is a plain list of filings, with no company name in it.');
        raw = { filings: raw };
      } else {
        return fatal('This file should be a JSON object with a "filings" list. It is a ' +
          (typeof raw) + ' instead.');
      }
    }

    if (!('filings' in raw)) {
      return fatal('This file has no "filings" list, so there are no filings to show.');
    }
    if (!Array.isArray(raw.filings)) {
      return fatal('"filings" is in this file but it is not a list, so it cannot be read.');
    }
    if (raw.filings.length === 0) {
      return fatal('This file has a "filings" list, but it is empty. There is nothing to show.');
    }

    var company = typeof raw.company === 'string' && raw.company.trim() !== ''
      ? raw.company.trim()
      : null;
    if (company === null) {
      notes.push('This data does not give a company name.');
    }

    var filings = [];
    var skipped = 0;
    for (var i = 0; i < raw.filings.length; i++) {
      var entry = raw.filings[i];
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        skipped++;
        continue;
      }
      filings.push(readFiling(entry, i));
    }

    if (skipped > 0) {
      notes.push(skipped + (skipped === 1 ? ' entry in' : ' entries in') +
        ' the filings list ' + (skipped === 1 ? 'is' : 'are') +
        ' not a filing record, so ' + (skipped === 1 ? 'it has' : 'they have') +
        ' nothing that can be read.');
    }

    if (filings.length === 0) {
      return fatal('The "filings" list has entries, but none of them is a filing record.');
    }

    return {
      ok: true,
      fatal: null,
      company: company,
      companyGiven: company !== null,
      recordCount: raw.filings.length,
      fileNote: typeof raw.note === 'string' ? raw.note.trim() : null,
      source: sourceLabel || 'data',
      filings: filings,
      notes: notes
    };

    function fatal(message) {
      return {
        ok: false,
        fatal: message,
        company: null,
        companyGiven: false,
        fileNote: null,
        source: sourceLabel || 'data',
        filings: [],
        notes: notes
      };
    }
  }

  /* Parse text, then read it. Invalid JSON gets a readable message. */
  function readText(text, sourceLabel) {
    if (typeof text !== 'string' || text.trim() === '') {
      return {
        ok: false,
        fatal: 'This file is empty. There is nothing to read.',
        company: null, companyGiven: false, fileNote: null,
        source: sourceLabel || 'data', filings: [], notes: []
      };
    }

    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return {
        ok: false,
        fatal: 'This is not valid JSON, so none of it can be read. ' +
               'The reader stopped here: ' + err.message,
        company: null, companyGiven: false, fileNote: null,
        source: sourceLabel || 'data', filings: [], notes: []
      };
    }

    return readData(parsed, sourceLabel);
  }

  /* Fetch the default file that sits next to this page. */
  function loadDefault() {
    return fetch('filings.json', { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) {
          throw new Error('the server answered ' + response.status);
        }
        return response.text();
      })
      .then(function (text) {
        return readText(text, 'filings.json');
      })
      .catch(function (err) {
        return {
          ok: false,
          fatal: 'filings.json could not be opened (' + err.message + '). ' +
                 'If you opened this page straight from your disk, your browser blocks ' +
                 'reading files that way - choose the file or paste the JSON below instead.',
          company: null, companyGiven: false, fileNote: null,
          source: 'filings.json', filings: [], notes: []
        };
      });
  }

  function loadFile(file) {
    return file.text().then(function (text) {
      return readText(text, file.name);
    });
  }

  return {
    readData: readData,
    readText: readText,
    loadDefault: loadDefault,
    loadFile: loadFile,
    parseDate: parseDate,
    parseFinancialYear: parseFinancialYear,
    parseUnit: parseUnit,
    fyLabel: fyLabel,
    fyStartYearOf: fyStartYearOf,
    daysBetween: daysBetween,
    isAccountsForm: isAccountsForm
  };
}());
