'use strict';
// Understanding receipts: turns lines of text (from a PDF or a photo) into a purchase,
// and works out which receipt lines are the same thing as items already in Basket.
// No page or network access in here, so it can be tested on its own (see test/).

const Receipt = (() => {
  const UNIT = 'lbs?|kgs?|g|oz|ea|each|pk|ct|l|ml';
  const AMOUNT = String.raw`(?:\d{1,3}(?:[, ]\d{3})+|\d+)[.,]\d{2}`;
  const CUR = String.raw`(?:[A-Z]{0,3}[$€£₹]|Rs\.?|CAD|USD|EUR|GBP)?\s*`;
  // an amount at the end of a line, maybe negative, maybe followed by a tax flag ("3.99 H")
  const END_PRICE = new RegExp(String.raw`(?:^|\s|[$€£₹:])(-\s*)?${CUR}(-\s*)?(${AMOUNT})\s*(-)?\s*(?:CAD|USD|EUR|GBP|€)?(?:\s*[A-Z*#]{1,2})?$`);
  // "2 @ 1.99", "1 x $3.99 $3.99", "0.780 kg @ $1.72/kg 1.34", "2.46 lb @ 1 lb /0.58"
  const QTY_LINE = new RegExp(String.raw`^(?:qty:?\s*)?(\d+(?:[.,]\d+)?)[.,]?\s*(${UNIT})?\s*(?:[x×@]|at)\s*(?:1\s*(?:${UNIT})\s*/\s*)?${CUR}(${AMOUNT})(?:\s*/?\s*(?:${UNIT}))?(?:\s+${CUR}(${AMOUNT})(?:\s*[A-Z*#]{1,3})?)?$`, 'i');
  const SIZE = new RegExp(String.raw`\s*\(((?:\d+\s*[x×]\s*)?\d+(?:[.,]\d+)?\s*(?:${UNIT}|pack|count|rolls?|sheets?|litres?|liters?)\.?)\)`, 'i');

  const SUBTOTAL = /\b(sub\s*-?\s*total|items?\s*total|merchandise)\b/i;
  const NOT_TOTAL = /\b(sub\s*-?\s*total|items?|tax|hst|gst|pst|qst|vat|saved|savings?|discounts?|points|before|number|fees?)\b/i;
  const EXTRA = /\b(tax(es)?|hst|gst|pst|qst|tvh|tvq|tps|vat|fees?|shipping|postage|handling|surcharge|deposit|gratuity)\b|^(driver\s+)?tips?\b|^(standard |express |free )?delivery\b/i;
  const PAYMENT = /\b(visa|master\s?card|amex|american express|debit|credit|cash|change(\s+due)?|tender(ed)?|payment|paid|approved|auth|card|charged?|gift card|balance|rounding|refund(ed)?)\b/i;
  const INFO = /\b(you saved|savings|points|reward|member since|reg(ular)? price|was|list price)\b|^(price|unit price|amount)\b/i;
  const DISCOUNT = /\b(discount|coupon|promo(tion)?|instant savings|tpd|price match|% off)\b/i;
  const NOT_BOUGHT = /\b(not charged|refunded|out of stock|unavailable|cancell?ed)\b/i;
  const BOUGHT = /\b(items?\s+(found|ordered|delivered|purchased)|replacements?|shipped)\b/i;
  const NOISE = /https?:|www\.|@\S+\.\w|^(to|from|cc|reply-to|subject|tel|phone|fax|page)\b\s*:?|\bgmail\b|\b(cashier|register|terminal|invoice\s*(no|#)|order\s*(no|number|#|id)|receipt\s*(no|#)|store\s*#|thank you|customer copy)\b|^(item|description|product|qty|quantity)\b.*\b(price|amount|total|qty)\b/i;

  const CATEGORY_HEADS = [
    [/^(produce|fruits?|vegetables?|fresh (produce|fruits?|vegetables?)|fruits? (&|and) veg\w*)$/i, 'Fruits & Veg'],
    [/^(dairy|dairy (&|and) eggs?|eggs?)$/i, 'Dairy & Eggs'],
    [/^(meats?|seafood|fish|poultry|meats? (&|and) (seafood|fish))$/i, 'Meat & Fish'],
    [/^(bakery|bread|bakery (&|and) \w+)$/i, 'Bakery'],
    [/^(frozen( foods?)?)$/i, 'Frozen'],
    [/^(snacks?|beverages?|drinks?|snacks? (&|and) \w+)$/i, 'Drinks & Snacks'],
    [/^(breakfast|canned goods?|pantry|grocery|groceries|dry goods( & pasta)?|condiments( & sauces)?|international|baking( essentials)?)$/i, 'Pantry'],
    [/^(household|cleaning|laundry|paper goods?|kitchen( supplies)?)$/i, 'Household'],
    [/^(personal care|beauty|hba|toiletries)$/i, 'Personal Care'],
    [/^(health( care)?|pharmacy|vitamins.*)$/i, 'Health'],
    [/^(baby|babies|kids|toys)$/i, 'Baby & Kids'],
    [/^(pets?( care)?|pet food)$/i, 'Pets'],
    [/^(electronics)$/i, 'Electronics'],
    [/^(clothing|apparel)$/i, 'Clothing'],
    [/^(deli|prepared( foods?)?|alcohol|other( goods)?|miscellaneous|misc|floral)$/i, 'Other'],
  ];
  // Used when neither your history nor the receipt says what sort of thing it is
  const CATEGORY_WORDS = [
    ['Pets', 'cat dog litter kibble'],
    ['Baby & Kids', 'diaper wipe baby toy'],
    ['Frozen', 'frozen icecream popsicle'],
    ['Household', 'detergent bleach towel tissue foil sponge garbage dish laundry cleaner bulb'],
    ['Personal Care', 'shampoo conditioner toothpaste toothbrush deodorant soap lotion razor'],
    ['Health', 'vitamin tylenol advil ibuprofen bandage medicine'],
    ['Electronics', 'battery batteries cable charger usb hdmi adapter headphone'],
    ['Clothing', 'shirt sock pants jacket shoe glove'],
    ['Drinks & Snacks', 'juice soda coke pepsi water chip cookie chocolate snack candy beer wine cracker'],
    ['Bakery', 'bread bagel bun baguette muffin croissant tortilla cake naan'],
    ['Meat & Fish', 'chicken beef pork turkey ham bacon sausage salmon tuna shrimp fish'],
    ['Dairy & Eggs', 'milk egg cheese yogurt yoghurt butter cream paneer'],
    ['Fruits & Veg', 'banana apple orange grape berry strawberry tomato potato onion carrot lettuce spinach pepper cucumber avocado lemon lime garlic broccoli mushroom mango'],
    ['Pantry', 'rice pasta flour sugar salt oil sauce bean cereal oat coffee tea soup spice honey jam peanut lentil noodle coconut pulp'],
  ].map(([cat, words]) => [cat, new Set(words.split(' '))]);

  const MARKETPLACES = ['Instacart', 'Uber Eats', 'DoorDash'];
  const CHAINS = ['FreshCo', 'No Frills', 'Loblaws', 'Real Canadian Superstore', 'Food Basics', 'Sobeys', 'Metro', 'Farm Boy',
    'Your Independent Grocer', 'Longos', 'Giant Tiger', 'Shoppers Drug Mart', 'Dollarama', 'Canadian Tire', 'Walmart', 'Costco',
    'Aldi', 'Lidl', 'Target', 'Kroger', 'Safeway', 'Whole Foods', "Trader Joe's", 'Publix', 'Wegmans', 'Walgreens', 'CVS',
    'Home Depot', 'Best Buy', 'IKEA', 'Staples', 'Tesco', "Sainsbury's", 'Asda', 'Morrisons', 'Waitrose', 'Amazon', 'eBay', 'Etsy'];

  const round = (n) => Math.round(n * 100) / 100;
  const near = (a, b, tol = 0.021) => Math.abs(a - b) <= tol;
  const amount = (s) => Number(s.slice(0, -3).replace(/\D/g, '') + '.' + s.slice(-2));
  const count = (s) => Number(s.replace(',', '.'));

  function tidy(line) {
    return line
      .replace(/[‐-―−]/g, '-')
      .replace(/[|_~=«»“”]+/g, ' ')
      .replace(/\bfinal item\b|\bfinal item price:?|^\s*price:|\bprice:(?=\s*($|[$€£₹]))/gi, ' ')
      .replace(/(\d)(?:\s[.,]\s?|[.,]\s)(\d{2})(?![\d.,])/g, '$1.$2')   // "3. 99", "3 .99", "3 . 99"
      .replace(/([\d.,])[oO](?=[\d.,]|\b)/g, '$10')             // "1.O9"
      .replace(/(^|\s)[S§](\d+[.,]\d{2})\b/g, '$1$$$2')         // "S3.99"
      .replace(/\s+/g, ' ')
      .trim();
  }

  const letters = (s) => (s.match(/\p{L}/gu) || []).length;

  // Strip product codes and tax flags, and stop the receipt shouting
  function cleanName(s) {
    let name = s
      .replace(/^\(\d+\)(?=\d{5})/, '')                           // "(2)06038..." = two of them
      .replace(/^\W+/, '')
      .replace(/(^|\s)\(?\d{5,}[A-Z]{0,2}\)?(?=\s|$)/g, ' ')
      .replace(/^[A-Z]\s+(?=\S{3})/, '')                         // Costco's tax flag in front
      .replace(/^[349]\d{3}\s+(?=\p{L})/u, '')                      // produce number: "4011 bananas"
      .replace(/\s+(H?MR[JI1\])]|\d*KF|[HFTNX])$/, '')
      .replace(/[\s.:,*$-]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (name.length > 3 && name === name.toUpperCase()) name = name[0] + name.slice(1).toLowerCase();
    return name.slice(0, 100);
  }

  function headCategory(line) {
    const text = line.replace(/^\d+\s*-\s*/, '').replace(/\s+\d+$/, '').trim();
    const hit = CATEGORY_HEADS.find(([re]) => re.test(text));
    return hit ? hit[1] : '';
  }

  function guessCategory(name) {
    const words = tokens(name);
    const hit = CATEGORY_WORDS.find(([, set]) => words.some((w) => set.has(w)));
    return hit ? hit[0] : '';
  }

  // ---------- items & totals ----------

  function parseItems(lines) {
    const items = [];
    let pending = [];        // name lines still waiting for a price
    let freshName = true;    // the next name line starts a new name
    let aheadQty = null;     // a quantity line that belongs to the next item
    let category = '';
    let skipping = false;    // inside a "not charged" section
    let wait = '';           // "Total" on its own line, amount on the next
    let qtyColumn = false;
    let subtotal = null, total = null, extras = 0, discounts = 0;

    const add = (rawName, price, extra = {}) => {
      let raw = rawName.replace(/\s+/g, ' ').trim();
      let qty = extra.qty || '';
      const size = raw.match(SIZE);
      if (size) {
        raw = raw.replace(SIZE, ' ').trim();
        qty = extra.n > 1 ? `${extra.n} × ${size[1]}` : size[1];
      }
      const name = cleanName(raw);
      if (letters(name) < 2 || price <= 0) return null;
      const item = { name, raw: name, qty, price: round(price), category };
      items.push(item);
      pending = [];
      aheadQty = null;
      return item;
    };
    const qtyText = (n, unit) => (unit && !/^(ea|each)$/i.test(unit) ? `${n} ${unit.toLowerCase()}` : n > 1 ? String(n) : '');

    for (const original of lines) {
      const line = tidy(original);
      if (!line) { freshName = true; continue; }
      if (/\bqty\b|\bquantity\b/i.test(line) && /\b(price|amount|total)\b/i.test(line) && !/\d/.test(line)) { qtyColumn = true; pending = []; continue; }
      if (NOT_BOUGHT.test(line)) { skipping = !/\brefunded\b/i.test(line) || skipping; pending = []; continue; }
      if (BOUGHT.test(line)) { skipping = false; pending = []; if (!END_PRICE.test(line)) continue; }
      const cat = headCategory(line);
      if (cat) { category = cat; pending = []; continue; }
      if (NOISE.test(line)) { pending = []; continue; }
      if (skipping && !/\btotal\b/i.test(line)) continue;

      // --- "2 @ 1.99" on its own line ---
      const q = line.match(QTY_LINE);
      if (q) {
        const n = count(q[1]), unit = q[2], each = amount(q[3]);
        const sum = q[4] ? amount(q[4]) : round(n * each);
        const info = { qty: qtyText(n, unit), n };
        const prev = items[items.length - 1];
        if (pending.length) add(pending.join(' '), sum, info);
        else if (prev && !prev.counted && (near(prev.price, sum) || (n > 1 && !unit && near(prev.price, each) && q[4]))) {
          prev.price = sum;
          if (info.qty) prev.qty = prev.qty && !unit ? `${n} × ${prev.qty}` : info.qty;
          prev.counted = true;
        } else aheadQty = { ...info, sum };
        continue;
      }
      const onlyQty = line.match(/^(?:qty|quantity)\s*:?\s*(\d{1,3})$/i);
      if (onlyQty) {
        const prev = items[items.length - 1];
        const n = Number(onlyQty[1]);
        if (pending.length) aheadQty = { qty: qtyText(n), n };
        else if (prev && !prev.qty) prev.qty = qtyText(n);
        continue;
      }

      const m = line.match(END_PRICE);
      if (!m) {
        if (/^(grand |order )?total\b[^\d]*$/i.test(line)) { wait = 'total'; pending = []; continue; }
        if (SUBTOTAL.test(line) || PAYMENT.test(line)) { pending = []; continue; }
        if (letters(line) >= 3) {
          if (freshName) pending = [];
          pending.push(line);
          if (pending.length > 3) pending.shift();
          freshName = false;
        }
        continue;
      }

      const value = amount(m[3]);
      const negative = Boolean(m[1] || m[2] || m[4]);
      const label = line.slice(0, m.index).trim();
      freshName = true;

      if (SUBTOTAL.test(label)) { subtotal = value; pending = []; continue; }
      if ((/\b(total|amount due|balance due|amount paid)\b/i.test(label) && !NOT_TOTAL.test(label)) || (!label && wait === 'total')) {
        wait = '';
        pending = [];
        // the first total after the items is the one; a total above them is only provisional
        total = value;
        if (items.length) break;
        continue;
      }
      wait = '';
      if (INFO.test(label)) continue;
      if (negative || DISCOUNT.test(label)) {
        const prev = items[items.length - 1];
        if (subtotal === null && prev && value < prev.price) prev.price = round(prev.price - value);
        else discounts = round(discounts + value);
        continue;
      }
      if (EXTRA.test(label) || /^(total )?(tax|hst|gst)/i.test(label)) { extras = round(extras + value); pending = []; continue; }
      if (PAYMENT.test(label) || /\btotal\b/i.test(label)) { pending = []; continue; }
      if (subtotal !== null && items.length) { if (label) extras = round(extras + value); continue; }

      // --- an amount with no name: it belongs to the lines above ---
      if (letters(label) < 2) {
        if (pending.length) add(pending.join(' '), value, aheadQty || {});
        continue;
      }

      // --- name and price on one line ---
      let name = label;
      let extra = {};
      let price = value;
      let t;
      if ((t = name.match(/^(\d{1,3})\s+of:?\s+(.+)$/i))) {                 // Amazon: "2 of: Batteries $9.99" (price each)
        extra = { n: Number(t[1]), qty: qtyText(Number(t[1])) }; name = t[2]; price = value * extra.n;
      } else if ((t = name.match(/^(\d{1,3})\s*[x×]\s+(.+)$/i))) {           // "2 x Milk 6.98"
        extra = { n: Number(t[1]), qty: qtyText(Number(t[1])) }; name = t[2];
      } else if ((t = name.match(new RegExp(String.raw`^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(${UNIT})?\s*[x×@]?\s*${CUR}(${AMOUNT})(?:\s*/\s*(?:${UNIT}))?$`, 'i')))
        && near(count(t[2]) * amount(t[4]), value)) {                        // "Blue mug 2 4.50 9.00"
        extra = { n: count(t[2]), qty: qtyText(count(t[2]), t[3]) }; name = t[1];
      } else if (qtyColumn && (t = name.match(/^(.+?)\s+(\d{1,2})$/) || name.match(/^()(\d{1,2})\s+(.+)$/))) {
        extra = { n: Number(t[2]), qty: qtyText(Number(t[2])) }; name = t[1] || t[3];
      } else if (aheadQty && (aheadQty.sum === undefined || near(aheadQty.sum, value))) {
        extra = aheadQty;
      }
      const item = add(name, price, extra);
      if (item && extra.n) item.counted = true;
    }
    items.forEach((i) => { delete i.counted; });
    return { items, subtotal, total, extras, discounts };
  }

  // ---------- date ----------

  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';

  function parseDate(lines, today, dayFirst) {
    const limit = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
    const oldest = `${Number(today.slice(0, 4)) - 10}-01-01`;
    const iso = (y, m, d) => {
      y = Number(y); m = Number(m); d = Number(d);
      if (y < 100) y += 2000;
      const t = new Date(Date.UTC(y, m - 1, d));
      if (m < 1 || m > 12 || t.getUTCDate() !== d) return null;
      const s = t.toISOString().slice(0, 10);
      return s <= limit && s >= oldest ? s : null;
    };
    let best = null;
    lines.forEach((line, i) => {
      // what your browser prints at the top of a page is when you saved it, not when you bought
      const printed = /^\W*\d{1,2}\/\d{1,2}\/\d{2,4},\s*\d{1,2}:\d{2}/.test(line) || /https?:/.test(line);
      const found = [];
      const each = (re, fn) => { for (const m of line.matchAll(re)) { const s = fn(m); if (s) found.push({ s, at: m.index }); } };
      each(/\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/g, (m) => iso(m[1], m[2], m[3]));
      each(new RegExp(String.raw`\b${MON}\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d\d)\b`, 'gi'), (m) => iso(m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, m[2]));
      each(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+${MON}\.?,?[\s-]+(20\d\d|\d\d)\b`, 'gi'), (m) => iso(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]));
      each(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d|\d\d)(?![\d/.-])/g, (m) => {
        const dm = iso(m[3], m[2], m[1]), md = iso(m[3], m[1], m[2]);
        const usual = dayFirst ? dm || md : md || dm;
        const ymd = iso(m[1], m[2], m[3]); // "26/12/20" on many Canadian receipts
        const old = `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`;
        return ymd && ymd > old && (!usual || usual < old) ? ymd : usual;
      });
      if (!found.length) return;
      found.sort((a, b) => a.at - b.at);
      const score = printed ? 0 : /\b(placed|ordered|order date|purchased?|invoice date|date of)\b/i.test(line) ? 3 : /\bdate\b/i.test(line) ? 2 : 1;
      if (/\b(return|expires?|valid|until|before|arriv\w+|member since)\b/i.test(line) && score < 3) return;
      if (!best || score > best.score) best = { score, s: found[0].s, i };
    });
    return best ? best.s : '';
  }

  // ---------- store ----------

  const flat = (s) => (s || '').toLowerCase().replace(/\.(com|ca|co\.uk)\b/g, '').replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  // "Walmart" and "WALMART SUPERCENTRE", "Amazon" and "amazon.ca"
  function sameShop(a, b) {
    const x = flat(a), y = flat(b);
    if (!x || !y) return false;
    return x === y || x.replace(/ /g, '') === y.replace(/ /g, '') || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `);
  }

  function parseStore(lines, knownStores) {
    const text = lines.map(tidy).filter(Boolean);
    const known = (name) => knownStores.find((s) => sameShop(s, name)) || name;
    for (const l of text) {
      const m = l.match(/\border from ([\p{L}\p{N}&'’. -]{2,40}?)\s+(?:was|has|is|placed|on)\b/iu) || l.match(/\bitems? found \(([^)]{2,40})\)/i);
      if (m) {
        const name = m[1].trim();
        const chain = CHAINS.find((c) => sameShop(c, name));
        return known(chain || name);
      }
    }
    const find = (names, where) => {
      for (const l of where) {
        const f = ` ${flat(l)} `, tight = f.replace(/ /g, '');
        const hit = names.find((n) => {
          const k = flat(n);
          return k.length > 1 && (f.includes(` ${k} `) || (k.length > 4 && tight.startsWith(k.replace(/ /g, ''))));
        });
        if (hit) return hit;
      }
      return '';
    };
    const top = text.slice(0, 12);
    const regular = knownStores.filter((s) => !MARKETPLACES.some((m) => sameShop(m, s)));
    const name = find(regular, top) || find(CHAINS, top) || find(CHAINS, text) || find(MARKETPLACES, text);
    if (name) return known(name);
    const first = top.find((l) => letters(l) >= 3 && letters(l) > l.length / 2 && l.length <= 40
      && !NOISE.test(l) && !END_PRICE.test(l)
      && !/\b(receipt|invoice|order|welcome|street|st|ave|avenue|road|rd|blvd|date|hello|hi)\b/i.test(l));
    return first ? cleanName(first) : '';
  }

  function parse(lines, { knownStores = [], today, dayFirst = false }) {
    const r = parseItems(lines);
    const sum = round(r.items.reduce((n, i) => n + i.price, 0));
    const expected = round(sum + r.extras - r.discounts);
    return {
      ...r,
      sum,
      store: parseStore(lines, knownStores),
      via: MARKETPLACES.find((m) => lines.some((l) => ` ${flat(l)} `.includes(` ${flat(m)} `))) || '',
      date: parseDate(lines, today, dayFirst),
      // do the lines we found explain the amounts printed on the receipt?
      balanced: r.items.length > 0 && r.total !== null
        && (near(expected, r.total) || (r.subtotal !== null && near(sum, r.subtotal))),
    };
  }

  // ---------- matching receipt lines with items in Basket ----------

  const singular = (w) => (w.length > 4 && /(oes|ches|shes)$/.test(w) ? w.slice(0, -2) : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
  const FILLER = new Set(['the', 'of', 'and', 'with', 'for', 'a']);

  function tokens(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ'’]/g, '').replace(/ice cream/g, 'icecream')
      .split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !FILLER.has(w) && !/^\d+$/.test(w)).map(singular);
  }

  function oneTypo(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    let j = 0;
    while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    return Math.max(a.length, b.length) - i - j <= 1;
  }

  function wordScore(a, b) {
    if (a === b) return 1;
    const [s, l] = a.length < b.length ? [a, b] : [b, a];
    if (s.length >= 3 && l.startsWith(s)) return 0.85;
    const bones = (w) => w[0] + w.slice(1).replace(/[aeiouy]/g, '');
    if (s.length >= 3 && bones(l) === bones(s) && s === bones(s)) return 0.85;    // "mlk" = "milk"
    if (s.length >= 5 && oneTypo(s, l)) return 0.85;                               // a misread letter
    return 0;
  }

  // 0..1: is this receipt line (a) the thing someone wrote on the list (b)?
  function similarity(a, b) {
    const x = tokens(a), y = tokens(b);
    if (!x.length || !y.length) return flat(a) && flat(a) === flat(b) ? 1 : 0;
    const hits = y.map((w) => Math.max(...x.map((v) => wordScore(v, w))));
    const extra = Math.max(0, x.length - y.length);
    return (hits.reduce((n, h) => n + h, 0) / y.length) * (1 - Math.min(0.2, extra * 0.04));
  }

  // Pair rows with candidates, best pairs first, each used once. Returns Map(row index -> candidate index)
  function pair(rows, candidates, minScore = () => 0.65) {
    const all = [];
    rows.forEach((r, i) => candidates.forEach((c, j) => {
      const score = Math.max(similarity(r.name, c.name), r.raw ? similarity(r.raw, c.name) : 0, c.raw ? similarity(r.name, c.raw) : 0);
      if (score >= minScore(c)) all.push({ i, j, score: score + (c.bonus || 0) });
    }));
    all.sort((a, b) => b.score - a.score || a.i - b.i || a.j - b.j);
    const out = new Map(), used = new Set();
    for (const { i, j } of all) if (!out.has(i) && !used.has(j)) { out.set(i, j); used.add(j); }
    return out;
  }

  const aliasKey = (raw) => tokens(raw).join(' ') || flat(raw);

  return { parse, pair, similarity, sameShop, guessCategory, aliasKey };
})();

if (typeof module !== 'undefined') module.exports = Receipt;
