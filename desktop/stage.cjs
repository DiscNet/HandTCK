const fs = require('node:fs');
const path = require('node:path');
const { files } = require('./server.cjs');
const root = path.resolve(__dirname, '..');
const dest = path.join(__dirname, 'web');
fs.mkdirSync(dest, {recursive:true});
for (const name of files) fs.copyFileSync(path.join(root,name),path.join(dest,name));
console.log('HandTCK: copied original web engine.');
