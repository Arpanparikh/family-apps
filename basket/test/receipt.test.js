// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

// a plain browser script, so run it the way a browser would
const Receipt = new Function(readFileSync(new URL('../public/receipt.js', import.meta.url), 'utf8') + '\nreturn Receipt;')();

const parse = (text, opts = {}) => Receipt.parse(text.split('\n'), { today: '2026-12-29', ...opts });
const brief = (r) => r.items.map((i) => [i.name, i.qty, i.price]);

test('Instacart email read as a picture: refunds left out, prices on separate lines', () => {
  const r = parse(`11/20/26, 9:00 AM Gmail - Your Instacart order receipt
Instacart <orders@example.com> Sun, Nov 8, 2026 at 4:20 PM
Your order from Green Market was placed on November 7th, 2026 and delivered on
November 8th, 2026 at 4:15 PM
Members save $7 per order on average. Join Instacart+
ADJUSTMENTS (GREEN MARKET)
NOT CHARGED
Some Honey (500 g)
Refunded 1

| ITEMS FOUND (GREEN MARKET) 3
| BREAKFAST
Final item
Corn Flakes (1 kg)
price:
1x $4.25
$4.25

DAIRY & EGGS
Final item
Cottage Cheese (500 g) price:
2 x $3.10 $6.20

FROZEN
Garden Peas (400 g)
price:
$2.75

ORDER TOTALS
Subtotal $13.20
Checkout Bag Fee $0.25
Tip $1.00
Service Fee $3.99
Item HST $0.55
Total CAD $18.99
Original charge $18.99
authorized for $25.40. You should see the hold`);
  assert.deepEqual(brief(r), [['Corn Flakes', '1 kg', 4.25], ['Cottage Cheese', '2 × 500 g', 6.2], ['Garden Peas', '400 g', 2.75]]);
  assert.deepEqual(r.items.map((i) => i.category), ['Pantry', 'Dairy & Eggs', 'Frozen']);
  assert.equal(r.store, 'Green Market');
  assert.equal(r.date, '2026-11-07');
  assert.equal(r.total, 18.99);
  assert.ok(r.balanced);
});

test('Canadian supermarket: codes, tax flags, weights', () => {
  const r = parse(`FRESHCO
123 MAIN STREET
ANYTOWN ON 613-555-0100
21-GROCERY
06038318770 PC ORG OATS MRJ 4.99
(2)06038300001 TOMATO SCE MRJ
2 @ $1.49 2.98
27-PRODUCE
4011 BANANAS MRJ
0.780 kg @ $1.72/kg 1.34
06700012345 DISH SOAP HMRJ 3.49
SUBTOTAL 12.80
H=HST 13% 3.49 @ 13.000% 0.45
TOTAL 13.25
VISA 13.25
DateTime: 26/12/20 14:05:11`);
  assert.deepEqual(r.items.map((i) => [i.qty, i.price]), [['', 4.99], ['2', 2.98], ['0.78 kg', 1.34], ['', 3.49]]);
  assert.deepEqual(r.items.map((i) => i.name), ['PC ORG OATS', 'TOMATO SCE', 'BANANAS', 'DISH SOAP'].map((n) => n[0] + n.slice(1).toLowerCase()));
  assert.equal(r.items[2].category, 'Fruits & Veg');
  assert.equal(r.total, 13.25);
  assert.ok(r.balanced);
  assert.equal(r.date, '2026-12-20');
});

test('Costco: quantity before the item, discount after it', () => {
  const r = parse(`COSTCO WHOLESALE
Anytown #123
E 1234567 ORG MILK 6.99
2 @ 11.99
1357911 PAPER TOWEL 23.98 H
1122334 COFFEE 19.99
TPD/1122334 4.00-
SUBTOTAL 46.96
TAX 3.12
**** TOTAL 50.08
MasterCard 50.08
TOTAL NUMBER OF ITEMS SOLD = 4
12/20/2026 14:22`);
  assert.deepEqual(brief(r), [['Org milk', '', 6.99], ['Paper towel', '2', 23.98], ['Coffee', '', 15.99]]);
  assert.equal(r.store, 'Costco');
  assert.equal(r.total, 50.08);
  assert.equal(r.date, '2026-12-20');
  assert.ok(r.balanced);
});

test('Walmart: barcode between name and price, weight line after the item', () => {
  const r = parse(`Walmart
ST# 01234 OP# 009 TE# 01 TR# 04321
GV WHL MLK 007874235186 F 3.48 N
BANANAS 000000004011KF 1.43 N
2.46 lb @ 1 lb /0.58
SUBTOTAL 4.91
TOTAL 4.91
DEBIT TEND 4.91
CHANGE DUE 0.00
12/05/26 18:11:02`);
  assert.deepEqual(r.items.map((i) => [i.qty, i.price]), [['', 3.48], ['2.46 lb', 1.43]]);
  assert.equal(r.items[0].name, 'Gv whl mlk');
  assert.equal(r.date, '2026-12-05');
  assert.ok(r.balanced);
});

test('Amazon: total at the top, price each', () => {
  const r = parse(`Final Details for Order #701-1234567-1234567
Order Placed: December 5, 2026
Order Total: $36.13
Shipped on December 6, 2026
Items Ordered Price
2 of: AA Batteries, 8 Pack $9.99
Sold by: Amazon.com.ca
1 of: USB Cable $11.99
Item(s) Subtotal: $31.97
Shipping & Handling: $0.00
Estimated GST/HST: $4.16
Grand Total: $36.13`);
  assert.deepEqual(brief(r), [['AA Batteries, 8 Pack', '2', 19.98], ['USB Cable', '', 11.99]]);
  assert.equal(r.store, 'Amazon');
  assert.equal(r.total, 36.13);
  assert.equal(r.date, '2026-12-05');
  assert.ok(r.balanced);
});

test('Shop invoice with a table', () => {
  const r = parse(`Corner Pottery
Invoice date: 2026-11-03
Item Qty Price Amount
Blue mug 2 $4.50 $9.00
Large serving bowl 1 $1,020.00 $1,020.00
Subtotal $1,029.00
Shipping $5.00
Total $1,034.00`);
  assert.deepEqual(brief(r), [['Blue mug', '2', 9], ['Large serving bowl', '', 1020]]);
  assert.equal(r.store, 'Corner Pottery');
  assert.equal(r.date, '2026-11-03');
  assert.ok(r.balanced);
});

test('dates: day first when asked, never in the future', () => {
  assert.equal(parse('05/11/2026', { dayFirst: true }).date, '2026-11-05');
  assert.equal(parse('05/11/2026').date, '2026-05-11');
  assert.equal(parse('03/31/2026', { dayFirst: true }).date, '2026-03-31');
  assert.equal(parse('Date: 01/02/2027').date, '');
});

test('an amount that is wrong is noticed', () => {
  assert.equal(parse('Bread 2.00\nMilk 8.49\nTOTAL 5.49').balanced, false);
});

test('the store uses the spelling the family already uses', () => {
  assert.equal(parse('WALMART SUPERCENTRE\nMilk 3.49', { knownStores: ['walmart'] }).store, 'walmart');
  assert.ok(Receipt.sameShop('Amazon', 'amazon.ca'));
  assert.ok(Receipt.sameShop('Fresh Co', 'FRESHCO'));
  assert.ok(!Receipt.sameShop('Metro', 'Costco'));
});

test('matching receipt lines with the list', () => {
  const match = (rows, list) => [...Receipt.pair(rows.map((name) => ({ name })), list.map((name) => ({ name })))]
    .map(([i, j]) => `${rows[i]}=${list[j]}`).sort();
  assert.deepEqual(match(['GV WHL MLK', 'Org bananas', 'Bravo! Farm Yogurt Plain', 'Paper towel'], ['Milk', 'Banana', 'Yogurt', 'Bread']),
    ['Bravo! Farm Yogurt Plain=Yogurt', 'GV WHL MLK=Milk', 'Org bananas=Banana']);
  assert.deepEqual(match(['Milk', 'Milk'], ['Milk']), ['Milk=Milk']);
  assert.deepEqual(match(['Rice'], ['Dish soap', 'Ice']), []);
  assert.deepEqual(match(['Morning Star Rolled Oats'], ['Oats']), ['Morning Star Rolled Oats=Oats']);
});
