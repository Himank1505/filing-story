/* Runs the same tests as tests.html, from the command line:
     node tests/run-tests.js

   The browser files are plain scripts that declare one global each,
   so they are simply evaluated in order, exactly as the page does it. */

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..');

['js/load.js', 'js/calc.js', 'js/render.js', 'tests/tests.js'].forEach(function (file) {
  var code = fs.readFileSync(path.join(root, file), 'utf8');
  vm.runInThisContext(code, { filename: file });
});
