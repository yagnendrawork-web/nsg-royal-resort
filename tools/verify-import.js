/**
 * NSG ROYAL RESORT — staff import parser check (no browser): runs src/js/staff-import.js's paste parser,
 * column auto-guess and normaliser on a TSV with messy headers, prints the mapping and the first 3 parsed rows,
 * and exits 1 if the mapping or values are wrong. Usage: node tools/verify-import.js
 */
const path = require('path');
const P = require(path.join(__dirname, '..', 'src', 'js', 'staff-import.js'));

// As copied from Google Sheets: tab-separated, a quoted cell with "" and a comma, several phone formats
const TSV = [
  'Name\tMobile No\tDate\tTo\tAmt\tAdv\tStatus\tRemarks',
  'Ravi Kumar\t+91 98765 43210\t05/01/2026\t07/01/2026\t₹42,000\t10000\tconfirmed\tRepeat guest',
  'Priya Nair\t09876522220\t13-02-26\t15-02-26\t35k\tRs. 5,000/-\tPaid\t"Wants ""pool"" side, late check-in"',
  'Meena Rao\t98765 44444 / 9123456789\t5 Mar 2026\t3 Mar 2026\t80000\t90000\tcancelled\t',
  'No Phone\t12345\t01/02/2026\t03/02/2026\t20000\t\t\t'
].join('\n') + '\n';
const TODAY = '2026-12-23';

const table = P.parsePaste(TSV);
const mapping = P.guessMapping('bookings', table.headers, null);
const rows = P.normalizeRows('bookings', table, mapping, 'auto', TODAY);

console.log(`Headers: ${table.headers.join(' | ')}  (${table.rows.length} rows)`);
console.log('Mapping:');
P.FIELDS.bookings.forEach(([f, , req]) => console.log(`  ${(f + (req ? '*' : '')).padEnd(13)} <- ${mapping[f] >= 0 ? table.headers[mapping[f]] : '(not in sheet)'}`));
console.log('First 3 parsed rows:');
rows.slice(0, 3).forEach((r) => {
  const n = r.norm;
  console.log(`  row ${r.row} [${P.rowStatus(r)}] ${n.name} · ${n.phone} · ${n.checkIn} → ${n.checkOut} · total ${n.totalAmount} · adv ${n.advancePaid} · ${n.status} · notes ${JSON.stringify(n.notes)}`);
  if (r.fixes.length) console.log(`      fixes: ${r.fixes.map((x) => x.code + JSON.stringify(Object.assign({}, x, { code: undefined }))).join('; ')}`);
  if (r.problems.length) console.log(`      problems: ${r.problems.map((x) => x.code).join(', ')}`);
});

const errors = [];
const want = { name: 'Name', phone: 'Mobile No', checkIn: 'Date', checkOut: 'To', totalAmount: 'Amt', advancePaid: 'Adv', status: 'Status', notes: 'Remarks' };
Object.keys(want).forEach((f) => { if (table.headers[mapping[f]] !== want[f]) errors.push(`mapping ${f} = ${table.headers[mapping[f]]}, expected ${want[f]}`); });
const eq = (label, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) errors.push(`${label}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
eq('row 2', [rows[0].norm.phone, rows[0].norm.checkIn, rows[0].norm.checkOut, rows[0].norm.totalAmount, P.rowStatus(rows[0])], ['9876543210', '2026-01-05', '2026-01-07', 42000, 'ready']);
eq('row 3', [rows[1].norm.phone, rows[1].norm.checkIn, rows[1].norm.totalAmount, rows[1].norm.advancePaid, rows[1].norm.notes, P.rowStatus(rows[1])], ['9876522220', '2026-02-13', 35000, 5000, 'Wants "pool" side, late check-in', 'fixed']);
eq('row 4', [rows[2].norm.phone, rows[2].norm.status, rows[2].problems.map((p) => p.code)], ['9876544444', 'CANCELLED', ['INVALID_RANGE', 'PAID_MORE']]);
eq('row 5', rows[3].problems.map((p) => p.code), ['INVALID_PHONE']);
// Same paste as CSV, an MM-DD column, and value parsers
eq('csv', P.parseCSV('Name,Phone\n"Rao, Meena","98765 44444"\n').rows, [['Rao, Meena', '98765 44444']]);
eq('mm-dd auto', P.detectDateOrder(['01/13/2026', '02/03/2026']), 'mdy');
eq('dates', ['2026-01-05', '5th January 2026', 'Jan 5, 2026', '05-Jan-26', '46027'].map((v) => P.parseDate(v, 'dmy', TODAY).date), ['2026-01-05', '2026-01-05', '2026-01-05', '2026-01-05', '2026-01-05']);
eq('bad date', P.parseDate('31/02/2026', 'dmy', TODAY).error, true);
eq('amounts', ['₹1,20,000', '1.5 lakh', '12k', 'abc'].map((v) => P.parseAmount(v).value), [120000, 150000, 12000, null]);
// Leads headers
const leads = P.parsePaste('Customer\tPh No\tEnquiry Date\tFor\tEvent Date\tPax\tBudget\tFollow up\tStage\tVia\tComments\n');
const lm = P.guessMapping('leads', leads.headers, null);
eq('leads mapping', P.FIELDS.leads.filter(([f]) => f !== 'email').map(([f]) => leads.headers[lm[f]]), ['Customer', 'Ph No', 'Enquiry Date', 'For', 'Event Date', 'Pax', 'Budget', 'Follow up', 'Stage', 'Via', 'Comments']);

if (errors.length) {
  console.error('IMPORT PARSER CHECK FAILED:\n  - ' + errors.join('\n  - '));
  process.exit(1);
}
console.log('IMPORT PARSER CHECK PASSED');
