// Turns the laptop version's db.json into SQL for the online database

const text = (v) => `'${String(v).replace(/\0/g, '').replace(/'/g, "''")}'`;
const list = (v) => (Array.isArray(v) ? v : []);

export function importSql(data) {
  const stores = list(data.stores).map(String);
  const items = list(data.items).map(({ store, ...item }) => {
    // older versions had one store per item
    const own = (Array.isArray(item.stores) ? item.stores : [store]).filter(Boolean).map((name) => {
      const known = stores.find((s) => s.toLowerCase() === name.toLowerCase());
      if (!known) stores.push(name);
      return known || name;
    });
    return { ...item, stores: [...new Set(own)] };
  });
  const trips = list(data.trips);
  // a single command can't be too long, so keep the newest learned names that fit
  let aliases = list(data.aliases);
  while (JSON.stringify(aliases).length > 60000) aliases = aliases.slice(Math.ceil(aliases.length / 10));

  const rows = (table, all) => all.map((row) => `INSERT INTO ${table} (id, data) VALUES (${text(row.id)}, ${text(JSON.stringify(row))});`);
  const sql = [
    ...rows('items', items),
    ...rows('trips', trips),
    `UPDATE family SET version = version + 1, stores = ${text(JSON.stringify(stores))}, settings = ${text(JSON.stringify(data.settings || {}))}, aliases = ${text(JSON.stringify(aliases))} WHERE id = 1;`,
    'DELETE FROM summary;', // it's made again from these purchases
    'UPDATE trips SET ver = (SELECT version FROM family);', // so phones that joined already get them
  ].join('\n') + '\n';
  return { sql, items: items.length, trips: trips.length };
}
