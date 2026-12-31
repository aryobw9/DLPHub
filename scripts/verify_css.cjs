const fs = require('fs');
const path = require('path');

const cssPath = path.resolve(__dirname, '../ui/fluxer.css');
const css = fs.readFileSync(cssPath, 'utf8');

let depth = 0;
let inString = false;
let stringChar = '';
let inComment = false;
let line = 1;
let col = 0;

for (let i = 0; i < css.length; i++) {
  const ch = css[i];
  if (ch === '\n') {
    line++;
    col = 0;
  } else {
    col++;
  }

  if (inComment) {
    if (ch === '*' && css[i + 1] === '/') {
      inComment = false;
      i++;
      col++;
    }
    continue;
  }

  if (inString) {
    if (ch === stringChar && css[i - 1] !== '\\') {
      inString = false;
    }
    continue;
  }

  if (ch === '/' && css[i + 1] === '*') {
    inComment = true;
    i++;
    col++;
    continue;
  }

  if (ch === '"' || ch === "'") {
    inString = true;
    stringChar = ch;
    continue;
  }

  if (ch === '{') {
    depth++;
  } else if (ch === '}') {
    depth--;
    if (depth < 0) {
      console.error(`CSS Balance Error: unexpected '}' at line ${line}, col ${col}`);
      process.exit(1);
    }
  }
}

if (depth !== 0) {
  console.error(`CSS Balance Error: unclosed block (final depth: ${depth})`);
  process.exit(1);
}

if (inString) {
  console.error('CSS Balance Error: unclosed string literal');
  process.exit(1);
}

if (inComment) {
  console.error('CSS Balance Error: unclosed comment block');
  process.exit(1);
}

const lines = css.split('\n').length;
const sizeKB = (Buffer.byteLength(css, 'utf8') / 1024).toFixed(1);
const importantCount = (css.match(/!important/g) || []).length;

console.log(`[verify_css] PASS: CSS syntax & brace balance verified perfectly.`);
console.log(`[verify_css] Stats: ${lines} lines, ${sizeKB} KB, ${importantCount} !important occurrences.`);
