// Copies the shared booking rules from index.html into apps-script/Pravila.gs,
// so the Google backend and the local preview always use the same rules.
// Usage: node tools/build-pravila.js          (write)
//        node tools/build-pravila.js --check  (fail if Pravila.gs is out of date)
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const start = html.indexOf('// ==== PRAVILA START');
const end = html.indexOf('// ==== PRAVILA END ====');
if (start < 0 || end < 0) throw new Error('PRAVILA markers not found in index.html');
const body = html.slice(html.indexOf('\n', start) + 1, end);
const out = '// GENERATED from index.html by tools/build-pravila.js. Edit index.html, then run the tool.\n' +
  '// Booking rules shared by the website (preview) and the Apps Script backend.\n\n' + body;
const file = path.join(root, 'apps-script', 'Pravila.gs');
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (cur !== out) { console.error('apps-script/Pravila.gs is out of date: run node tools/build-pravila.js'); process.exit(1); }
  console.log('Pravila.gs is in sync with index.html');
} else {
  fs.writeFileSync(file, out);
  console.log('Wrote apps-script/Pravila.gs (' + out.split('\n').length + ' lines)');
}
