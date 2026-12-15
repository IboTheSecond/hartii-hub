// Raw stdin chunk -> key events. Pure, so it is unit tested. A paste arrives as many chars in one chunk.
const SEQ = {
  '\x1b[A': 'up', '\x1b[B': 'down', '\x1b[C': 'right', '\x1b[D': 'left', '\x1bOA': 'up', '\x1bOB': 'down', '\x1bOC': 'right', '\x1bOD': 'left',
  '\x1b[Z': 'shift-tab', '\x1b[3~': 'delete', '\x1b[5~': 'pgup', '\x1b[6~': 'pgdn', '\x1b[H': 'home', '\x1b[F': 'end', '\x1b[1~': 'home', '\x1b[4~': 'end', '\x1bOH': 'home', '\x1bOF': 'end',
};
export function parseKeys(chunk) {
  const s = String(chunk), out = [];
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\x1b') {
      let hit = null;
      for (const len of [4, 3]) { const seq = s.slice(i, i + len); if (SEQ[seq]) { hit = seq; break; } }
      if (hit) { out.push({ name: SEQ[hit] }); i += hit.length; continue; }
      if (s[i + 1] === '[' || s[i + 1] === 'O') { const m = s.slice(i).match(/^\x1b[\[O][0-9;?]*[A-Za-z~]/); i += m ? m[0].length : 1; continue; } // unknown sequence: swallow
      out.push({ name: 'esc' }); i++; continue;
    }
    if (c === '\x03') out.push({ name: 'ctrl-c' });
    else if (c === '\r' || c === '\n') { out.push({ name: 'enter' }); if (c === '\r' && s[i + 1] === '\n') i++; }
    else if (c === '\t') out.push({ name: 'tab' });
    else if (c === '\x7f' || c === '\b') out.push({ name: 'backspace' });
    else if (c >= ' ') out.push({ name: 'char', ch: c });
    i++;
  }
  return out;
}
