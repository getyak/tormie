const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
function inline(text) {
  return escape(text).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
}
const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(value => value.trim());
const list = line => /^\s*(?:[-*]|\d+[.)])\s+/.test(line);
const heading = line => /^(#{1,6})[ \t]+\S/.test(line);
export function markdown(text, { preserveLineBreaks = false } = {}) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n'); let i = 0; const html = [];
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (/^```/.test(line)) {
      const block = []; i++; while (i < lines.length && !/^```/.test(lines[i])) block.push(lines[i++]); i++;
      html.push('<pre><code>' + escape(block.join('\n')) + '</code></pre>'); continue;
    }
    if (heading(line)) { const match = line.match(/^(#{1,6})\s+(.+)$/); const level = match[1].length === 1 ? 'h2' : 'h3'; html.push('<' + level + '>' + inline(match[2]) + '</' + level + '>'); i++; continue; }
    if (line.includes('|') && lines[i + 1] && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1]) && /^[\s|:\-]+$/.test(lines[i + 1])) {
      const headers = cells(line); i += 2; const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(cells(lines[i++])); }
      html.push('<div class="markdown-table"><table><thead><tr>' + headers.map(cell => '<th>' + inline(cell) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(row => '<tr>' + headers.map((_, index) => '<td>' + inline(row[index] || '') + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>'); continue;
    }
    if (list(line)) {
      const ordered = /^\s*\d/.test(line); const tag = ordered ? 'ol' : 'ul'; const items = [];
      while (i < lines.length && list(lines[i]) && /^\s*\d/.test(lines[i]) === ordered) {
        let item = lines[i++].replace(/^\s*(?:[-*]|\d+[.)])\s+/, '');
        while (i < lines.length && lines[i].trim() && !list(lines[i]) && !heading(lines[i])) item += ' ' + lines[i++].trim();
        items.push('<li>' + inline(item) + '</li>');
      }
      html.push('<' + tag + '>' + items.join('') + '</' + tag + '>'); continue;
    }
    if (/^\s*[-*_]{3,}\s*$/.test(line)) { html.push('<hr>'); i++; continue; }
    const paragraph = [line]; i++;
    while (i < lines.length && lines[i].trim() && !heading(lines[i]) && !list(lines[i]) && !/^```/.test(lines[i])) paragraph.push(lines[i++]);
    html.push('<p>' + paragraph.map(inline).join(preserveLineBreaks ? '<br>' : ' ') + '</p>');
  }
  return html.join('');
}
