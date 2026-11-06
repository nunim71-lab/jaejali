const { chromium } = require('playwright');
const v = (o) => ':root{' + Object.entries(o).map(([k, x]) => `--${k}:${x};`).join('') + '}';
const themes = {
  'black-gold': v({ navy:'#1c1b22', navy2:'#2b2a33', tb3:'#3d3a48', violet:'#e0a91f', violet2:'#ffd166', pink:'#ffe08a', edge:'#a87a0d', bg:'#f7f6f2', line:'#ebe6d8', text:'#24232b', muted:'#8a8678', soft:'#f3efe2', soft2:'#ece6d3', soft3:'#fbfaf6', 'side-text':'#bdb9c9', body1:'#fff1c7', body2:'#e8e6ef', body3:'#f2f0ea', ph1:'#ffe7a3', ph2:'#dcd9e6', fb1:'#4a4858', ink:'#4a4757' })
    + '.chip.on,.send,.nav.on{color:#24232b}.chip.fb.on{color:#fff}',
  'mint': v({ navy:'#0f3b3a', navy2:'#145250', tb3:'#1d6b66', violet:'#0d9488', violet2:'#5eead4', pink:'#6ee7b7', edge:'#0b6d63', bg:'#f1fbf8', line:'#d7efe8', text:'#123c3a', muted:'#6f8f8b', soft:'#e3f6f1', soft2:'#d6f0e9', soft3:'#f7fdfb', 'side-text':'#b6dcd6', body1:'#d7f7ea', body2:'#dff1ff', body3:'#ecf8f4', ph1:'#bff0e0', ph2:'#cfe8ff', fb1:'#1d6b66', ink:'#2f5a56' }),
  'coral': v({ navy:'#4a2c2a', navy2:'#6b3d36', tb3:'#8f4e42', violet:'#ff7a59', violet2:'#ffa48a', pink:'#ffc27a', edge:'#cf5235', bg:'#fff8f3', line:'#f5e1d6', text:'#3d2622', muted:'#a08378', soft:'#fff0e6', soft2:'#fde6d8', soft3:'#fffbf8', 'side-text':'#f1cfc4', body1:'#ffe2d1', body2:'#fff3c9', body3:'#fff4ec', ph1:'#ffd3c2', ph2:'#ffe9b8', fb1:'#8f4e42', ink:'#6a4a42' }),
  'sky': v({ navy:'#13294b', navy2:'#1d3d6e', tb3:'#2a5aa0', violet:'#3b82f6', violet2:'#7cb3ff', pink:'#67e8f9', edge:'#1d4fbf', bg:'#f3f8ff', line:'#dce8fb', text:'#172b4d', muted:'#7487a6', soft:'#e8f1ff', soft2:'#dde9ff', soft3:'#f8fbff', 'side-text':'#b9cdee', body1:'#d9f3ff', body2:'#e2e5ff', body3:'#edf4ff', ph1:'#c9f0ff', ph2:'#d6dcff', fb1:'#2a5aa0', ink:'#3a4e72' }),
};
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1120, height: 760 }, deviceScaleFactor: 1 });
  for (const [name, css] of Object.entries(themes)) {
    await p.goto('file://' + process.argv[2] + '/mock.html');
    await p.$eval('#theme', (el, c) => { el.textContent = c; }, css);
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${process.argv[2]}/theme-${name}.png` });
  }
  await b.close();
})();
