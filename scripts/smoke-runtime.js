// Verificación local del contenedor: sin credenciales, conexión a Discord ni API de pago.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

if (process.getuid) assert.notEqual(process.getuid(), 0, 'El contenedor debe ejecutarse sin root.');
const dir = path.resolve(__dirname, '../data');
const probe = path.join(dir, `.smoke-${process.pid}`);
try { fs.writeFileSync(probe, 'ok', { flag: 'wx', mode: 0o600 }); assert.equal(fs.readFileSync(probe, 'utf8'), 'ok'); }
finally { if (fs.existsSync(probe)) fs.unlinkSync(probe); }

// Carga cada módulo (salvo el punto de entrada, que se conectaría a Discord) para detectar
// require rotos tras mover archivos. Ninguno abre conexiones al importarse.
const src = path.resolve(__dirname, '../src');
const walk = folder => fs.readdirSync(folder, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? walk(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);
const modules = walk(src).filter(file => /\.c?js$/.test(file) && file !== path.join(src, 'index.js'));
for (const file of modules) require(file);
console.log(`Contenedor operativo: ${modules.length} módulos cargados y datos escribibles sin privilegios.`);
