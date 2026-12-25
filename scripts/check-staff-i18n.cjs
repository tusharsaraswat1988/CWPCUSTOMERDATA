const fs=require('node:fs');
const source=fs.readFileSync('staff-react/src/lib/i18n.jsx','utf8');
const bad=source.split(/\r?\n/).filter(line=>/^\s*['"][^'"]+['"]\s*:/.test(line)&&(/\?{2,}/.test(line)||line.includes(String.fromCharCode(65533))));
if(bad.length){console.error('Corrupt staff translations:',bad.join('\n'));process.exit(1);}
console.log('Staff translation encoding check passed');
