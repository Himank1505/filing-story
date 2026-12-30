/* ---------------------------------------------------------------
   tests.js - one check per data rule, plus the awkward inputs.

   Runs two ways, with no tooling either way:
     - open tests/tests.html in a browser
     - node tests/run-tests.js

   Everything is synchronous. No fixtures on disk: each test builds
   the smallest filings object that puts the rule under pressure.
   --------------------------------------------------------------- */

(function () {
  'use strict';

  var results = [];

  function test(name, fn) {
    try {
      fn();
      results.push({ name: name, ok: true });
    } catch (err) {
      results.push({ name: name, ok: false, message: err.message });
    }
  }

  function ok(condition, message) {
    if (!condition) throw new Error(message || 'expected true');
  }

  function equal(actual, expected, message) {
    if (actual !== expected) {
      throw new Error((message || 'values differ') +
        ' - got ' + JSON.stringify(actual) + ', wanted ' + JSON.stringify(expected));
    }
  }

  function near(actual, expected, tolerance, message) {
    if (Math.abs(actual - expected) > tolerance) {
      throw new Error((message || 'numbers differ') +
        ' - got ' + actual + ', wanted about ' + expected);
    }
  }

  function contains(haystack, needle, message) {
    if (haystack.indexOf(needle) === -1) {
      throw new Error((message || 'text missing') +
        ' - looked for "' + needle + '" in "' + haystack + '"');
    }
  }

  /* A fixed "today" so the tests do not change meaning over time. */
  var TODAY = new Date(Date.UTC(2026, 11, 31));

  /* ---------- builders ---------- */

  function accounts(id, fy, unit, revenue, profit, filed, note) {
    var f = { id: id, form: 'Accounts', filed: filed, financial_year: fy,
      unit: unit, revenue: revenue, profit: profit };
    if (note) f.note = note;
    return f;
  }

  function run(filings, company) {
    return Calc.analyse(
      Load.readData({ company: company || 'Test Co', filings: filings }, 'test'),
      TODAY
    );
  }

  function runText(text) {
    return Calc.analyse(Load.readText(text, 'test'), TODAY);
  }

  function issueTitles(result) {
    return result.issues.map(function (i) { return i.title; }).join(' | ');
  }

  function allWords(result) {
    return result.issues.map(function (i) {
      return i.title + ' ' + i.body + ' ' +
        i.facts.map(function (f) { return f.term + ' ' + f.value; }).join(' ');
    }).join(' ') + ' ' + result.summary;
  }

  function yearNamed(result, label) {
    var found = null;
    result.years.forEach(function (y) { if (y.label === label) found = y; });
    if (!found) throw new Error('no year ' + label + ' in the result');
    return found;
  }

  /* =============================================================
     Dates
     ============================================================= */

  test('an ISO date is read', function () {
    var d = Load.parseDate('2019-10-29');
    ok(d.ok, 'should parse');
    equal(d.iso, '2019-10-29');
    equal(d.ambiguous, false);
  });

  test('a DD/MM/YYYY date is read day first', function () {
    var d = Load.parseDate('29/10/2019');
    ok(d.ok, 'should parse');
    equal(d.iso, '2019-10-29');
  });

  test('a slashed date that could also be MM/DD is flagged, not silently chosen', function () {
    var d = Load.parseDate('05/06/2019');
    ok(d.ok, 'should parse');
    equal(d.iso, '2019-06-05', 'read day first');
    equal(d.ambiguous, true, 'and flagged as readable two ways');
  });

  test('a date that is not a real day is refused', function () {
    ok(!Load.parseDate('31/02/2020').ok, '31 February is not a date');
    ok(!Load.parseDate('2019-13-01').ok, 'there is no month 13');
    ok(!Load.parseDate('last Tuesday').ok, 'words are not a date');
    ok(!Load.parseDate('').ok, 'empty is not a date');
  });

  test('a leap day is accepted in a leap year and refused otherwise', function () {
    ok(Load.parseDate('2020-02-29').ok, '2020 is a leap year');
    ok(!Load.parseDate('2021-02-29').ok, '2021 is not');
  });

  test('normalising date formats is not counted as changing a figure', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 120, 12, '29/10/2019')
    ]);
    var dateIssue = result.issues.filter(function (i) {
      return i.title.indexOf('more than one format') !== -1;
    })[0];
    ok(dateIssue, 'the format difference is reported');
    equal(dateIssue.changesFigure, false, 'but it changes no figure');
    equal(result.issues.filter(function (i) { return i.changesFigure; }).length, 0,
      'so nothing in this file counts as a figure change');
  });

  test('a revision and a unit correction do count as changing a figure', function () {
    var result = run([
      accounts('A', '2022-23', 'crores', 6.38, 0.54, '2023-10-29'),
      accounts('B', '2023-24', 'lakhs', 8.91, 0.77, '2024-10-30'),
      accounts('C', '2024-25', 'lakhs', 1124.6, 102.3, '2025-10-30'),
      accounts('D', '2024-25', 'lakhs', 1130.0, 101.0, '2025-12-30', 'Revised')
    ]);
    equal(result.issues.filter(function (i) { return i.changesFigure; }).length, 2);
    ok(result.issues[0].changesFigure, 'and they sort to the front');
  });

  test('mixed date formats in one file are reported', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 120, 12, '29/10/2019')
    ]);
    contains(issueTitles(result), 'Dates are written in more than one format');
  });

  /* =============================================================
     Financial years
     ============================================================= */

  test('a financial year is read and keyed on its start year', function () {
    var fy = Load.parseFinancialYear('2016-17');
    ok(fy.ok, 'should parse');
    equal(fy.startYear, 2016);
    equal(fy.label, '2016-17');
  });

  test('a financial year that does not span two consecutive years is refused', function () {
    ok(!Load.parseFinancialYear('2016-19').ok, '2016-19 is not one financial year');
    ok(Load.parseFinancialYear('2016-2017').ok, 'the long form is fine');
  });

  test('a financial year label crossing a century still reads', function () {
    equal(Load.fyLabel(1999), '1999-00');
    equal(Load.fyLabel(2009), '2009-10');
  });

  /* =============================================================
     Units and money
     ============================================================= */

  test('rupees, lakhs and crores all convert to the same base unit', function () {
    equal(Calc.toPaise(1840000, 'rupees'), 184000000);
    equal(Calc.toPaise(18.4, 'lakhs'), 184000000, 'same money, written as lakhs');
    equal(Calc.toPaise(0.184, 'crores'), 184000000, 'same money, written as crores');
  });

  test('unit names are accepted in any case, singular or plural', function () {
    equal(Load.parseUnit('Lakhs').unit, 'lakhs');
    equal(Load.parseUnit('lakh').unit, 'lakhs');
    equal(Load.parseUnit('Lacs').unit, 'lakhs');
    equal(Load.parseUnit('CRORE').unit, 'crores');
    equal(Load.parseUnit('INR').unit, 'rupees');
    ok(!Load.parseUnit('bushels').ok, 'an unknown unit is refused, not guessed');
  });

  test('crore is used from one crore up, lakh below it', function () {
    equal(Calc.formatMoney(Calc.toPaise(99.99, 'lakhs')), '\u20B999.99 lakh');
    equal(Calc.formatMoney(Calc.toPaise(1, 'crores')), '\u20B91.00 crore');
    equal(Calc.formatMoney(Calc.toPaise(9900000, 'rupees')), '\u20B999.00 lakh',
      'well under a crore stays in lakhs');
    equal(Calc.formatMoney(Calc.toPaise(10000000, 'rupees')), '\u20B91.00 crore',
      'exactly one crore is crores');
    equal(Calc.formatMoney(Calc.toPaise(9999999, 'rupees')), '\u20B91.00 crore',
      'a rupee under a crore rounds to 1.00 crore rather than printing "100.00 lakh"');
  });

  test('a loss keeps its sign through conversion and formatting', function () {
    equal(Calc.toPaise(-310000, 'rupees'), -31000000);
    equal(Calc.formatMoney(-31000000), '-\u20B93.10 lakh');
    equal(Calc.formatProfit(-31000000), 'a loss of \u20B93.10 lakh');
    equal(Calc.formatProfit(31000000), 'a profit of \u20B93.10 lakh');
  });

  test('converting through the base unit does not drift', function () {
    equal(Calc.toPaise(6.38, 'crores'), 6380000000, 'no floating point dust');
    equal(Calc.toPaise(6.38, 'crores'), Calc.toPaise(638, 'lakhs'), 'both routes agree');
    equal(Calc.toPaise(1124.6, 'lakhs'), 11246000000, 'and again with an awkward decimal');
    equal(Calc.formatMoney(Calc.toPaise(6.38, 'crores')), '\u20B96.38 crore');
    equal(Calc.formatExact(Calc.toPaise(6.38, 'crores')), '\u20B96,38,00,000',
      'grouped the Indian way');
  });

  /* =============================================================
     Duplicates
     ============================================================= */

  test('the same filing written with two date formats is counted once', function () {
    var result = run([
      accounts('X', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('D', '2018-19', 'lakhs', 214.7, 18.2, '29/10/2019'),
      accounts('D', '2018-19', 'lakhs', 214.7, 18.2, '2019-10-29'),
      accounts('Y', '2019-20', 'lakhs', 250, 20, '2020-10-30')
    ]);
    equal(result.accountYears.length, 3, 'three years, not four filings');
    contains(issueTitles(result), 'appears twice');
  });

  test('two filings that differ are not treated as duplicates', function () {
    var result = run([
      accounts('P', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('P', '2018-19', 'lakhs', 120, 11, '2019-10-30')
    ]);
    equal(result.accountYears.length, 2, 'both kept');
    contains(issueTitles(result), 'The same id is used by more than one filing');
  });

  /* =============================================================
     Counting
     ============================================================= */

  test('filings are counted as filings, never added to years of accounts', function () {
    var result = run([
      /* 9 records: 1 exact duplicate, and one year filed twice. */
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('D', '2018-19', 'lakhs', 120, 12, '29/10/2019'),
      accounts('D', '2018-19', 'lakhs', 120, 12, '2019-10-29'),
      accounts('R1', '2019-20', 'lakhs', 140, 14, '2020-10-30'),
      accounts('R2', '2019-20', 'lakhs', 145, 13, '2020-12-30', 'Revised'),
      { id: 'E1', form: 'Incorporation', filed: '2016-07-11', financial_year: null },
      { id: 'E2', form: 'Annual return', filed: '2018-11-29',
        financial_year: '2017-18', shareholders: 2 },
      { id: 'E3', form: 'Share allotment', filed: '2019-02-15',
        financial_year: null, shares: 100 },
      { id: 'E4', form: 'Director joined', filed: '2020-02-15',
        financial_year: null, name: 'A B' }
    ]);

    equal(result.counts.records, 9, 'nine records in the file');
    equal(result.counts.duplicates, 1, 'one of them is an exact duplicate');
    equal(result.counts.filings, 8, 'so eight distinct filings');
    equal(result.counts.superseded, 1, 'one is a superseded original');
    equal(result.counts.accountYears, 3, 'three years of accounts');

    /* The header number is a count of filings, and nothing else. */
    equal(result.filingCount, 8, 'the header counts distinct filings');
    ok(result.filingCount !== result.events.length + result.accountYears.length,
      'and is not events plus years, which would be ' +
      (result.events.length + result.accountYears.length));

    /* The arithmetic has to close. */
    equal(result.counts.records - result.counts.duplicates - result.counts.unreadable,
      result.counts.filings, 'records minus duplicates and rubbish equals filings');
  });

  test('the header explains why records and filings differ', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('D', '2018-19', 'lakhs', 120, 12, '29/10/2019'),
      accounts('D', '2018-19', 'lakhs', 120, 12, '2019-10-29')
    ]);
    contains(result.countsNote, 'This file has 3 records');
    contains(result.countsNote, 'exact duplicate');
    contains(result.countsNote, 'counted once here');
  });

  test('the header says nothing extra when every record is its own filing', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 120, 12, '2019-10-30')
    ]);
    equal(result.counts.records, 2);
    equal(result.counts.filings, 2);
    equal(result.countsNote, '', 'no note when there is nothing to explain');
  });

  test('unreadable entries are counted and explained, not silently dropped', function () {
    var result = runText(JSON.stringify({
      company: 'X',
      filings: [
        accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
        null, 7,
        accounts('B', '2018-19', 'lakhs', 120, 12, '2019-10-30')
      ]
    }));
    equal(result.counts.records, 4, 'four entries were in the list');
    equal(result.counts.unreadable, 2, 'two of them are not filing records');
    equal(result.counts.filings, 2);
    contains(result.countsNote, '2 are not filing records and could not be read');
  });

  /* =============================================================
     Revisions
     ============================================================= */

  test('a revised set of accounts is used, and the original is still shown', function () {
    var result = run([
      accounts('R1', '2021-22', 'lakhs', 402.9, 31.5, '2022-10-27'),
      accounts('R2', '2021-22', 'lakhs', 412.9, 29.8, '2022-12-15', 'Revised')
    ]);
    equal(result.accountYears.length, 1, 'one year');
    equal(result.accountYears[0].revenuePaise, Calc.toPaise(412.9, 'lakhs'), 'revised used');
    equal(result.accountYears[0].superseded.length, 1, 'original kept');
    equal(result.accountYears[0].superseded[0].revenue, 402.9);
    contains(allWords(result), '402.9 lakhs', 'the original figure is on the page, as filed');
    contains(allWords(result), '412.9 lakhs', 'and so is the revised one');
    contains(issueTitles(result), 'revised set is used');
  });

  test('two sets for one year with no revision marker are flagged, not quietly picked', function () {
    var result = run([
      accounts('U1', '2021-22', 'lakhs', 402.9, 31.5, '2022-10-27'),
      accounts('U2', '2021-22', 'lakhs', 412.9, 29.8, '2022-12-15')
    ]);
    contains(issueTitles(result), 'filed more than once with different figures');
    var flagged = result.issues.filter(function (i) { return i.severity === 'flagged'; });
    ok(flagged.length > 0, 'and it is flagged rather than changed');
    contains(allWords(result), '402.9 lakhs', 'both sets of figures are shown');
    contains(allWords(result), '412.9 lakhs');
  });

  /* =============================================================
     The unit check
     ============================================================= */

  test('a revenue 100 times out is corrected when a unit explains it, with the filed value kept', function () {
    var result = run([
      accounts('A', '2022-23', 'crores', 6.38, 0.54, '2023-10-29'),
      accounts('B', '2023-24', 'lakhs', 8.91, 0.77, '2024-10-30'),
      accounts('C', '2024-25', 'lakhs', 1124.6, 102.3, '2025-10-30')
    ]);

    var year = yearNamed(result, '2023-24').accounts;
    ok(year.assumption !== null, 'an assumption was recorded');
    equal(year.assumption.filedUnit, 'lakhs');
    equal(year.assumption.assumedUnit, 'crores');
    equal(year.revenuePaise, Calc.toPaise(8.91, 'crores'), 'the chart gets the corrected figure');
    equal(year.profitPaise, Calc.toPaise(0.77, 'crores'), 'profit moves with it, same unit');
    equal(year.filedRevenuePaise, Calc.toPaise(8.91, 'lakhs'), 'the filed figure is kept');
    contains(issueTitles(result), 'looks wrong');
    contains(allWords(result), 'assumption', 'and it is labelled an assumption');

    /* Plain English: round numbers and real amounts, no bare ratios. */
    var words = allWords(result);
    contains(words, 'around 100 times smaller');
    contains(words, 'sits between those two years');
    ok(!/within [\d.]+ times/.test(words), 'no "within 1.01 times"');
    ok(!/\d\.\d\d times/.test(words), 'no two-decimal ratios anywhere');
  });

  test('revenue is the test, and profit alone does not trigger a correction', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 104, 0.05, '2019-10-30'),
      accounts('C', '2019-20', 'lakhs', 108, 11, '2020-10-30')
    ]);
    equal(yearNamed(result, '2018-19').accounts.assumption, null,
      'revenue sits with its neighbours, so nothing is changed');
  });

  test('a wild revenue that no unit explains is shown as filed, with a warning', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 7000, 12, '2019-10-30'),
      accounts('C', '2019-20', 'lakhs', 108, 11, '2020-10-30')
    ]);
    var year = yearNamed(result, '2018-19').accounts;
    equal(year.assumption, null, 'no correction invented');
    ok(year.warning !== null, 'but it is flagged');
    equal(year.revenuePaise, year.filedRevenuePaise, 'the filed figure is what is plotted');
    contains(issueTitles(result), 'shown as filed');
    contains(allWords(result), 'bigger than the years on either side');
    contains(allWords(result), 'cannot tell the two apart');
    ok(!/\d\.\d\d times/.test(allWords(result)), 'no bare ratios in the warning either');
  });

  test('a year within 30 times of its neighbours is left alone', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 5, 1, '2019-10-30'),
      accounts('C', '2019-20', 'lakhs', 108, 11, '2020-10-30')
    ]);
    var year = yearNamed(result, '2018-19').accounts;
    equal(year.assumption, null, 'about 20 times out, under the threshold');
    equal(year.warning, null);
  });

  test('the first and last year are never judged, because each has only one neighbour', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 7000, 12, '2019-10-30'),
      accounts('C', '2019-20', 'lakhs', 108, 11, '2020-10-30')
    ]);
    /* B is the odd one out. A and C must not be "corrected" to match it. */
    equal(yearNamed(result, '2017-18').accounts.assumption, null, 'first year untouched');
    equal(yearNamed(result, '2019-20').accounts.assumption, null, 'last year untouched');
    equal(yearNamed(result, '2017-18').accounts.revenuePaise, Calc.toPaise(100, 'lakhs'));
    contains(issueTitles(result), 'could not be checked for 2017-18 and 2019-20');
  });

  test('a wrong unit in the last year is left as filed, and the page admits the check could not run', function () {
    var result = run([
      accounts('A', '2021-22', 'crores', 4.13, 0.29, '2022-10-30'),
      accounts('B', '2022-23', 'crores', 6.38, 0.54, '2023-10-30'),
      accounts('C', '2023-24', 'lakhs', 8.91, 0.77, '2024-10-30')
    ]);
    var last = yearNamed(result, '2023-24').accounts;
    equal(last.assumption, null, 'nothing invented for a year with one neighbour');
    equal(last.revenuePaise, last.filedRevenuePaise, 'it is plotted exactly as filed');
    contains(allWords(result), 'a wrong unit in one of these years would not be caught');
  });

  test('when the two neighbours disagree with each other, the year is not judged', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 1, 0.1, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 50, 5, '2019-10-30'),
      accounts('C', '2019-20', 'lakhs', 4000, 400, '2020-10-30')
    ]);
    var middle = yearNamed(result, '2018-19').accounts;
    equal(middle.assumption, null, 'no correction from a meaningless midpoint');
    equal(middle.warning, null, 'and no warning either');
    contains(allWords(result), 'are themselves far apart');
  });

  test('with one year of accounts the unit check says it cannot be run', function () {
    var result = run([accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30')]);
    contains(issueTitles(result), 'could not be checked');
    equal(result.accountYears[0].assumption, null, 'and nothing is guessed');
  });

  /* =============================================================
     Gaps
     ============================================================= */

  test('a missing year is a gap, and no growth is worked out across it', function () {
    var result = run([
      accounts('A', '2018-19', 'lakhs', 100, 10, '2019-10-30'),
      accounts('B', '2019-20', 'lakhs', 120, 12, '2020-10-30'),
      /* 2020-21 absent */
      accounts('C', '2021-22', 'lakhs', 200, 20, '2022-10-30')
    ]);

    var gap = yearNamed(result, '2020-21');
    equal(gap.hasAccounts, false, 'the year is present as a gap');
    equal(gap.isGap, true);

    equal(yearNamed(result, '2019-20').growth !== null, true, 'growth within the run');
    equal(yearNamed(result, '2021-22').growth, null, 'but never across the gap');

    equal(result.chartYears.length, 4, 'the chart keeps the gap year as a slot');
    contains(allWords(result), 'not in this data');
  });

  test('a gap at the start or end of the file is not invented', function () {
    var result = run([
      accounts('A', '2018-19', 'lakhs', 100, 10, '2019-10-30'),
      accounts('B', '2019-20', 'lakhs', 120, 12, '2020-10-30')
    ]);
    equal(result.chartYears.length, 2, 'only the years the accounts cover');
  });

  /* =============================================================
     Loans
     ============================================================= */

  test('a loan repaid before it was registered is called unclear, not resolved', function () {
    var result = run([
      accounts('A', '2018-19', 'lakhs', 100, 10, '2019-10-30'),
      accounts('B', '2019-20', 'lakhs', 120, 12, '2020-10-30'),
      { id: 'L1', form: 'Loan registered', filed: '2020-01-20',
        financial_year: null, lender: 'Sample Bank', amount_inr: 12000000 },
      { id: 'L2', form: 'Loan repaid', filed: '2019-06-30',
        financial_year: null, lender: 'Sample Bank', amount_inr: 12000000 }
    ]);
    contains(issueTitles(result), 'status is unclear');
    contains(allWords(result), 'unclear from this data');
    var marked = result.events.filter(function (e) { return e.loanStatusUnclear; });
    equal(marked.length, 2, 'both sides of the pair are marked');
  });

  test('a loan repaid after it was registered raises nothing', function () {
    var result = run([
      accounts('A', '2018-19', 'lakhs', 100, 10, '2019-10-30'),
      accounts('B', '2019-20', 'lakhs', 120, 12, '2020-10-30'),
      { id: 'L1', form: 'Loan registered', filed: '2019-01-20',
        financial_year: null, lender: 'Sample Bank', amount_inr: 12000000 },
      { id: 'L2', form: 'Loan repaid', filed: '2020-06-30',
        financial_year: null, lender: 'Sample Bank', amount_inr: 12000000 }
    ]);
    ok(issueTitles(result).indexOf('unclear') === -1, 'nothing to say');
  });

  /* =============================================================
     Absent recent accounts
     ============================================================= */

  test('absent recent accounts are reported as absent from the data, not as a failure to file', function () {
    var result = run([
      accounts('A', '2022-23', 'lakhs', 100, 10, '2023-10-30'),
      accounts('B', '2023-24', 'lakhs', 120, 12, '2024-10-30'),
      accounts('C', '2024-25', 'lakhs', 140, 14, '2025-10-30')
    ]);
    /* "today" is 31 December 2026, so FY2025-26 has ended. */
    equal(result.absentRecentYears.join(','), '2025-26');
    contains(allWords(result), 'not in this data');

    var words = allWords(result).toLowerCase();
    ['failed to file', 'did not file', 'non-compliant', 'noncompliant',
     'default', 'late filing', 'overdue'].forEach(function (phrase) {
      ok(words.indexOf(phrase) === -1, 'must not say "' + phrase + '"');
    });
  });

  test('the financial year still running is not called absent', function () {
    var result = run([
      accounts('A', '2024-25', 'lakhs', 100, 10, '2025-10-30'),
      accounts('B', '2025-26', 'lakhs', 120, 12, '2026-10-30')
    ]);
    equal(result.absentRecentYears.length, 0, '2026-27 has not ended yet');
  });

  /* =============================================================
     Shareholders
     ============================================================= */

  test('a change in shareholders is reported beside the share filing, without claiming a cause', function () {
    var result = run([
      accounts('A', '2016-17', 'lakhs', 18.4, -3.1, '2017-10-28'),
      accounts('B', '2022-23', 'lakhs', 638, 54, '2023-10-29'),
      { id: 'AR1', form: 'Annual return', filed: '2017-11-26',
        financial_year: '2016-17', shareholders: 2 },
      { id: 'SA', form: 'Share allotment', filed: '2019-02-15',
        financial_year: null, shares: 15000, raised_inr: 4500000 },
      { id: 'AR2', form: 'Annual return', filed: '2023-11-28',
        financial_year: '2022-23', shareholders: 5 }
    ]);
    var titles = issueTitles(result);
    contains(titles, 'shareholders changes from 2 to 5');
    var words = allWords(result);
    contains(words, 'Share allotment', 'the allotment is shown next to it');
    contains(words, 'does not say whether the two are connected', 'and no cause is claimed');
  });

  /* =============================================================
     Empty, invalid and incomplete input
     ============================================================= */

  test('an empty file says so', function () {
    var result = runText('');
    equal(result.ok, false);
    contains(result.fatal, 'empty');
  });

  test('a file with nothing in the object says so', function () {
    var result = runText('{}');
    equal(result.ok, false);
    contains(result.fatal, 'no "filings" list');
  });

  test('an empty filings list says so', function () {
    var result = runText('{"company":"X","filings":[]}');
    equal(result.ok, false);
    contains(result.fatal, 'empty');
  });

  test('invalid JSON says so and does not throw', function () {
    var result = runText('{"filings": [ {broken }');
    equal(result.ok, false);
    contains(result.fatal, 'not valid JSON');
  });

  test('JSON that is not an object is refused clearly', function () {
    equal(runText('"just a string"').ok, false);
    equal(runText('42').ok, false);
  });

  test('a bare list of filings is accepted, and the missing company name is mentioned', function () {
    var result = runText(JSON.stringify([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 120, 12, '2019-10-30')
    ]));
    equal(result.ok, true);
    equal(result.companyGiven, false);
    ok(result.loadNotes.length > 0, 'and the page is told to say so');
  });

  test('a filing missing its unit is kept and explained, not dropped and not guessed', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      { id: 'B', form: 'Accounts', filed: '2019-10-30',
        financial_year: '2018-19', revenue: 120, profit: 12 },
      accounts('C', '2019-20', 'lakhs', 140, 14, '2020-10-30')
    ]);
    equal(result.accountYears.length, 2, 'it cannot be charted');
    contains(allWords(result), 'the unit is missing');
    contains(issueTitles(result), 'could not be put on the chart');
  });

  test('a filing missing revenue, profit or the year is handled the same way', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      { id: 'B', form: 'Accounts', filed: '2019-10-30',
        financial_year: '2018-19', unit: 'lakhs', profit: 12 },
      { id: 'C', form: 'Accounts', filed: '2020-10-30',
        financial_year: null, unit: 'lakhs', revenue: 140, profit: 14 },
      accounts('D', '2020-21', 'lakhs', 160, 16, '2021-10-30')
    ]);
    var words = allWords(result);
    contains(words, 'revenue is missing');
    contains(words, 'do not say which financial year');
    equal(result.accountYears.length, 2);
  });

  test('a filing with no id and no form is still kept and described', function () {
    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      { filed: '2019-02-15', financial_year: null, shares: 100 },
      accounts('C', '2018-19', 'lakhs', 120, 12, '2019-10-30')
    ]);
    equal(result.ok, true);
    contains(allWords(result), 'has no id');
    contains(allWords(result), 'does not say what form it is');
  });

  test('rubbish inside the filings list does not stop the rest being read', function () {
    var result = runText(JSON.stringify({
      company: 'X',
      filings: [
        accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
        null, 7, 'nonsense', ['a', 'list'],
        accounts('B', '2018-19', 'lakhs', 120, 12, '2019-10-30')
      ]
    }));
    equal(result.ok, true);
    equal(result.accountYears.length, 2);
    ok(result.loadNotes.join(' ').indexOf('not a filing record') !== -1,
      'and the reader is told some entries were unreadable');
  });

  test('a file with only events and no accounts still produces a story', function () {
    var result = run([
      { id: 'I', form: 'Incorporation', filed: '2016-07-11',
        financial_year: null, capital_inr: 100000 }
    ]);
    equal(result.ok, true);
    equal(result.noChart, true);
    ok(result.years.length > 0, 'the event is still placed in a year');
    contains(result.summary, 'nothing to chart');
  });

  /* =============================================================
     Awkward sizes
     ============================================================= */

  test('a very long company name and very long director names come through whole', function () {
    var longName = 'Shri ' + new Array(20).join('Venkateswara ') +
      'Packaging and Allied Industries Private Limited';
    var longDirector = new Array(12).join('Padmanabhan ') + 'Iyer';
    ok(longName.length > 200, 'the test name really is long');

    var result = run([
      accounts('A', '2017-18', 'lakhs', 100, 10, '2018-10-30'),
      accounts('B', '2018-19', 'lakhs', 120, 12, '2019-10-30'),
      { id: 'I', form: 'Incorporation', filed: '2016-07-11',
        financial_year: null, directors: [longDirector, longDirector] }
    ], longName);

    equal(result.ok, true);
    equal(result.company, longName, 'not cut short');
    contains(allWords(result) + JSON.stringify(result.years), 'Padmanabhan');
  });

  test('thirty years of accounts all come through, with growth for each pair', function () {
    var filings = [];
    var revenue = 12;
    for (var i = 0; i < 30; i++) {
      var start = 1995 + i;
      revenue = revenue * 1.18;
      filings.push(accounts('F' + i, Load.fyLabel(start), 'lakhs',
        Math.round(revenue * 10) / 10,
        Math.round(revenue * 0.08 * 10) / 10,
        (start + 1) + '-10-30'));
    }

    var result = run(filings, 'Thirty Year Test Private Limited');
    equal(result.ok, true);
    equal(result.accountYears.length, 30);
    equal(result.chartYears.length, 30, 'no gaps invented');

    var withGrowth = result.years.filter(function (y) { return y.growth !== null; });
    equal(withGrowth.length, 29, 'one comparison for each consecutive pair');

    var corrected = result.accountYears.filter(function (y) { return y.assumption !== null; });
    equal(corrected.length, 0, 'steady growth is not mistaken for a wrong unit');

    equal(result.accountYears[0].label, '1995-96');
    equal(result.accountYears[29].label, '2024-25');
  });

  test('thirty years with two gaps keeps the gaps and skips those comparisons', function () {
    var filings = [];
    for (var i = 0; i < 30; i++) {
      var start = 1995 + i;
      if (start === 2001 || start === 2015) continue;
      filings.push(accounts('F' + i, Load.fyLabel(start), 'lakhs',
        100 + i * 10, 5 + i, (start + 1) + '-10-30'));
    }
    var result = run(filings);
    equal(result.accountYears.length, 28);
    equal(result.chartYears.length, 30, 'the gap years keep their slot on the chart');
    equal(result.years.filter(function (y) { return y.isGap; }).length, 2);

    /* 28 years of accounts, two gaps: 27 adjacent pairs minus the two
       pairs broken by a gap on their left. */
    equal(result.years.filter(function (y) { return y.growth !== null; }).length, 25);
  });

  /* =============================================================
     Nothing is pinned to this one file
     ============================================================= */

  test('a different company, different years and different ids work the same way', function () {
    var result = run([
      accounts('ZZ-9', '2002-03', 'rupees', 500000, -25000, '03/10/2003'),
      accounts('ZZ-10', '2003-04', 'rupees', 900000, 40000, '2004-10-03'),
      accounts('ZZ-11', '2004-05', 'crores', 0.14, 0.006, '2005-10-03')
    ], 'Entirely Different Traders LLP');

    equal(result.ok, true);
    equal(result.company, 'Entirely Different Traders LLP');
    equal(result.accountYears.length, 3);
    equal(result.accountYears[0].revenuePaise, Calc.toPaise(500000, 'rupees'));
    ok(result.summary.indexOf('2002-03') !== -1, 'the summary uses this file\'s own years');
  });

  /* =============================================================
     The summary line
     ============================================================= */

  test('the summary says where revenue started and ended, and names the loss years', function () {
    var result = run([
      accounts('A', '2016-17', 'rupees', 1840000, -310000, '2017-10-28'),
      accounts('B', '2017-18', 'lakhs', 96.4, 4.1, '2018-10-30')
    ]);
    contains(result.summary, '\u20B918.40 lakh');
    contains(result.summary, '\u20B996.40 lakh');
    contains(result.summary, '2016-17');
    contains(result.summary, 'loss');
  });

  test('the summary gives the latest year\'s profit', function () {
    var result = run([
      accounts('A', '2016-17', 'rupees', 1840000, -310000, '2017-10-28'),
      accounts('B', '2017-18', 'lakhs', 96.4, 4.1, '2018-10-30')
    ]);
    contains(result.summary, 'The latest year, 2017-18, ended with a profit of \u20B94.10 lakh');
  });

  test('the summary is made of short sentences, for reading on a phone', function () {
    var result = run([
      accounts('A', '2016-17', 'rupees', 1840000, -310000, '2017-10-28'),
      accounts('B', '2017-18', 'lakhs', 96.4, 4.1, '2018-10-30'),
      accounts('C', '2018-19', 'lakhs', 214.7, 18.2, '2019-10-29'),
      /* 2019-20 absent */
      accounts('D', '2020-21', 'lakhs', 402.9, -31.5, '2021-10-27'),
      accounts('E', '2021-22', 'lakhs', 638, 54, '2022-10-29')
    ]);

    var sentences = result.summary.split('. ');
    ok(sentences.length >= 4, 'broken into several sentences, got ' + sentences.length);
    sentences.forEach(function (s) {
      ok(s.length <= 95, 'sentence too long for a phone (' + s.length + '): "' + s + '"');
    });
  });

  test('the summary gives the latest year\'s loss when the last year lost money', function () {
    var result = run([
      accounts('A', '2016-17', 'lakhs', 96.4, 4.1, '2017-10-28'),
      accounts('B', '2017-18', 'lakhs', 90, -12.5, '2018-10-30')
    ]);
    contains(result.summary, 'ended with a loss of \u20B912.50 lakh');
  });

  test('a single year of accounts still gets a summary', function () {
    var result = run([accounts('A', '2016-17', 'lakhs', 18.4, 2, '2017-10-28')]);
    contains(result.summary, '2016-17');
    contains(result.summary, 'only year');
  });

  /* =============================================================
     Chart scale helpers
     ============================================================= */

  test('an axis covering a loss includes zero and lands on round steps', function () {
    var range = Render.axisRange(-2260000000, 10230000000, 4);
    ok(range.from <= -2260000000, 'the loss fits');
    ok(range.to >= 10230000000, 'the best year fits');
    ok(range.ticks.indexOf(0) !== -1, 'and zero is a tick, so the line is drawn');
  });

  test('a flat series still gets an axis with height', function () {
    var range = Render.axisRange(500, 500, 4);
    ok(range.to > range.from, 'not a zero-height scale');
  });

  /* =============================================================
     Chart labels on a small screen
     ============================================================= */

  test('on a 375px phone one SVG unit is one pixel, so an 11px label is 11px', function () {
    /* 375px screen, 1rem body padding and 1rem card padding each side. */
    var inner = 375 - 32 - 32;
    var L = Render.layout(inner);
    equal(L.W, inner, 'the viewBox is the width the chart really occupies');
    ok(L.narrow, 'and it uses the narrow padding');
    ok(L.plotW > 220, 'with a usable plot area, got ' + L.plotW);
    ok(L.padL >= 52, 'and room for a y-axis label, got ' + L.padL);
  });

  test('year labels on a phone are spread out, never crammed together', function () {
    var inner = 375 - 32 - 32;
    var L = Render.layout(inner);
    var fits = Math.max(2, Math.floor(L.plotW / 52));

    [8, 30, 2].forEach(function (years) {
      var picked = Render.spreadIndices(years, fits);
      ok(picked.length <= Math.max(fits, Math.min(years, fits)),
        years + ' years: no more labels than fit');
      equal(picked[0], 0, years + ' years: the first year is labelled');
      equal(picked[picked.length - 1], years - 1, years + ' years: so is the last');

      /* Every pair at least 52px apart, so nothing overlaps. */
      var step = years > 1 ? L.plotW / (years - 1) : L.plotW;
      for (var k = 1; k < picked.length; k++) {
        ok((picked[k] - picked[k - 1]) * step >= 50,
          years + ' years: labels ' + picked[k - 1] + ' and ' + picked[k] + ' are too close');
      }
    });
  });

  test('a point label carries two decimals, not a rounded headline figure', function () {
    equal(Calc.formatCompact(Calc.toPaise(1124.6, 'lakhs')), '\u20B911.25 cr',
      'the latest year reads 11.25 cr, never "11 cr"');
    equal(Calc.formatCompact(Calc.toPaise(18.4, 'lakhs')), '\u20B918.40 L');
    equal(Calc.formatCompact(Calc.toPaise(-22.6, 'lakhs')), '-\u20B922.60 L');
  });

  test('the latest year always keeps its label, even when labels have to be dropped', function () {
    /* Eight years on a phone: the last two points are ~34px apart, so
       both cannot be labelled. The latest year must be the one kept. */
    var L = Render.layout(375 - 64);
    var n = 8;
    var points = [];
    for (var i = 0; i < n; i++) {
      points.push({
        label: Load.fyLabel(2016 + i),
        hasValue: true,
        value: Calc.toPaise(100 + i * 150, 'lakhs'),
        assumed: i === n - 2          /* the point right before the last */
      });
    }
    function xOf(i) { return L.padL + (i * L.plotW) / (n - 1); }

    var placed = Render.placeLabels(points, xOf, L.plotW);
    ok(placed.indexOf(n - 1) !== -1, 'the latest year is labelled');
    ok(placed.indexOf(0) !== -1, 'and so is the first');
    ok(placed.indexOf(n - 2) === -1, 'the point that would collide with it gives way');

    /* No two placed labels overlap. */
    for (var k = 1; k < placed.length; k++) {
      ok(xOf(placed[k]) - xOf(placed[k - 1]) >= 50,
        'labels at ' + placed[k - 1] + ' and ' + placed[k] + ' overlap');
    }
  });

  test('on a wide screen there is room for the colliding label after all', function () {
    var L = Render.layout(860);
    var n = 8;
    var points = [];
    for (var i = 0; i < n; i++) {
      points.push({ label: Load.fyLabel(2016 + i), hasValue: true,
        value: Calc.toPaise(100 + i * 150, 'lakhs'), assumed: i === n - 2 });
    }
    function xOf(i) { return L.padL + (i * L.plotW) / (n - 1); }

    var placed = Render.placeLabels(points, xOf, L.plotW);
    ok(placed.indexOf(n - 2) !== -1, 'the corrected point gets its label on a laptop');
    ok(placed.indexOf(n - 1) !== -1, 'and the latest year still has one');
  });

  /* ---------- report ---------- */

  var failed = results.filter(function (r) { return !r.ok; });

  if (typeof document !== 'undefined' && document.getElementById('results')) {
    var host = document.getElementById('results');
    var head = document.createElement('p');
    head.className = failed.length ? 'bad' : 'good';
    head.textContent = failed.length
      ? failed.length + ' of ' + results.length + ' checks failed'
      : 'All ' + results.length + ' checks passed';
    host.appendChild(head);

    var list = document.createElement('ol');
    results.forEach(function (r) {
      var item = document.createElement('li');
      item.className = r.ok ? 'good' : 'bad';
      item.textContent = (r.ok ? 'PASS  ' : 'FAIL  ') + r.name;
      if (!r.ok) {
        var why = document.createElement('div');
        why.className = 'why';
        why.textContent = r.message;
        item.appendChild(why);
      }
      list.appendChild(item);
    });
    host.appendChild(list);
  } else {
    results.forEach(function (r) {
      console.log((r.ok ? 'PASS  ' : 'FAIL  ') + r.name + (r.ok ? '' : '\n        ' + r.message));
    });
    console.log('');
    console.log(failed.length
      ? failed.length + ' of ' + results.length + ' checks failed'
      : 'All ' + results.length + ' checks passed');
    if (typeof process !== 'undefined' && failed.length) process.exitCode = 1;
  }
}());
